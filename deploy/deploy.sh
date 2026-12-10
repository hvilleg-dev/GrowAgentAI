#!/usr/bin/env bash
# GrowAgentAI backend deployment. Run it ON THE SERVER, as the unprivileged service user.
#
#   git pull --ff-only  ->  install dependencies  ->  build  ->  migrations  ->  restart  ->  health check
#
# Usage:  deploy/deploy.sh [options]
#   --dry-run         print what would run; change nothing (no pull, install, build, migrate, restart)
#   --confirm-backup  allow applying pending database migrations without the interactive question
#                     (you have taken a Neon snapshot/branch first)
#   --install-unit    copy deploy/growagent-backend.service into ~/.config/systemd/user and reload
#   --no-pull         skip git fetch/pull (used to roll back to a commit that is already checked out)
#   --detached        with --no-pull only: accept a detached HEAD (after `git switch --detach <sha>`) instead
#                     of requiring the deploy branch. Rolling back never moves or rewrites the branch.
#   -h, --help        show this help
#
# Environment overrides (defaults in brackets):
#   DEPLOY_BRANCH [main]   DEPLOY_REMOTE [origin]   SERVICE_NAME [growagent-backend.service]
#   HEALTH_URL [http://localhost:3000/health]   HEALTH_TIMEOUT [60 seconds]   PNPM_VERSION [10.34.9]
#
# Nothing here reads or prints secrets: backend/.env is only checked for existence.
# See deploy/README.md for the rationale, the first-deploy switch and rollback.

set -Eeuo pipefail

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BACKEND_DIR="$REPO_DIR/backend"
BRANCH="${DEPLOY_BRANCH:-main}"
REMOTE="${DEPLOY_REMOTE:-origin}"
SERVICE="${SERVICE_NAME:-growagent-backend.service}"
HEALTH_URL="${HEALTH_URL:-http://localhost:3000/health}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"
# The lockfile is pnpm's (the same one CI verifies); production has npm but no pnpm, so pnpm is
# fetched on demand through npx at a pinned version. Bump together with CI.
PNPM_VERSION="${PNPM_VERSION:-10.34.9}"
UNIT_SRC="$REPO_DIR/deploy/growagent-backend.service"
UNIT_DST="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$SERVICE"

DRY_RUN=false
CONFIRM_BACKUP=false
INSTALL_UNIT=false
DO_PULL=true
ALLOW_DETACHED=false
PREV_SHA=""
CHANGES_STARTED=false   # set when the first real change is about to be made; from then on failures print rollback help

log()  { printf '==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() {
  printf 'ERROR: %s\n' "$*" >&2
  if $CHANGES_STARTED; then rollback_help; fi
  exit 1
}

usage() { sed -n '2,/^$/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# Runs a command, or only prints it in --dry-run mode.
run() {
  if $DRY_RUN; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

rollback_help() {
  cat >&2 <<EOF

Rollback (code only; the database is NOT rolled back automatically):
  1. Quick, if dependencies did not change:   mv $BACKEND_DIR/dist $BACKEND_DIR/dist.broken && mv $BACKEND_DIR/dist.prev $BACKEND_DIR/dist && systemctl --user restart $SERVICE
  2. Full, back to the previous commit:        git -C $REPO_DIR switch --detach ${PREV_SHA:-<previous-sha>} && $REPO_DIR/deploy/deploy.sh --no-pull --detached
     (the branch is not touched; to follow $BRANCH again afterwards: git -C $REPO_DIR switch $BRANCH)
  Applied migrations stay applied: see "Rollback" in deploy/README.md before reverting any of them.
  Logs:  journalctl --user -u $SERVICE -n 100 --no-pager
EOF
}

on_error() {
  local code=$? line=$1
  # A failure inside a subshell is reported once, by the main shell.
  (( BASH_SUBSHELL == 0 )) || exit "$code"
  printf 'ERROR: deployment stopped at line %s (exit code %s).\n' "$line" "$code" >&2
  rollback_help
  exit "$code"
}
trap 'on_error $LINENO' ERR

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true ;;
    --confirm-backup) CONFIRM_BACKUP=true ;;
    --install-unit) INSTALL_UNIT=true ;;
    --no-pull) DO_PULL=false ;;
    --detached) ALLOW_DETACHED=true ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

if $ALLOW_DETACHED && $DO_PULL; then die "--detached only makes sense with --no-pull (a pull needs the deploy branch)"; fi

preflight() {
  log "Pre-flight checks"
  [[ ${EUID:-$(id -u)} -ne 0 ]] || die "run as the service user, not as root"
  local tool
  for tool in git node npm curl; do
    command -v "$tool" >/dev/null 2>&1 || die "'$tool' is required but not installed"
  done
  if command -v systemctl >/dev/null 2>&1; then
    # systemctl --user needs the user's runtime dir, which is missing in some non-login shells.
    local runtime_dir
    runtime_dir="/run/user/$(id -u)"
    if [[ -z "${XDG_RUNTIME_DIR:-}" && -d "$runtime_dir" ]]; then
      export XDG_RUNTIME_DIR="$runtime_dir"
    fi
  elif $DRY_RUN; then
    warn "systemctl not found (only tolerated in --dry-run)"
  else
    die "'systemctl' is required but not installed"
  fi

  local node_major
  node_major="$(node -p 'process.versions.node.split(".")[0]')"
  [[ "$node_major" -ge 18 ]] || die "Node 18 or newer is required (found $(node -v))"
  log "Node $(node -v), npm $(npm -v)"

  git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "$REPO_DIR is not a git checkout"
  local current
  current="$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD)"
  if $ALLOW_DETACHED; then
    [[ "$current" == "HEAD" ]] || die "--detached expects a detached HEAD (git -C $REPO_DIR switch --detach <sha>); the checkout is on '$current'"
  else
    [[ "$current" == "$BRANCH" ]] || die "checked-out branch is '$current', expected '$BRANCH' (switch with: git -C $REPO_DIR switch $BRANCH)"
  fi
  [[ -z "$(git -C "$REPO_DIR" status --porcelain --untracked-files=no)" ]] \
    || die "tracked files have local modifications; commit, stash or revert them first"
  [[ -f "$BACKEND_DIR/.env" ]] || die "$BACKEND_DIR/.env is missing (create it from backend/.env.example)"

  PREV_SHA="$(git -C "$REPO_DIR" rev-parse HEAD)"
  log "Current commit: $(git -C "$REPO_DIR" rev-parse --short HEAD) on $($ALLOW_DETACHED && echo 'a detached HEAD' || echo "$BRANCH")"
}

step_pull() {
  log "1/6 Update the code (fast-forward only)"
  if ! $DO_PULL; then
    log "skipped (--no-pull)"
    return
  fi
  CHANGES_STARTED=true
  run git -C "$REPO_DIR" fetch "$REMOTE" "$BRANCH"
  run git -C "$REPO_DIR" pull --ff-only "$REMOTE" "$BRANCH"
}

step_install() {
  log "2/6 Install dependencies (pnpm $PNPM_VERSION, frozen lockfile)"
  CHANGES_STARTED=true
  # An npm-installed node_modules (what production had before) cannot be reused by pnpm.
  # Stop the unit first so nothing runs from a directory that is about to disappear.
  if [[ -f "$BACKEND_DIR/node_modules/.package-lock.json" ]]; then
    warn "backend/node_modules was installed by npm; replacing it with the pnpm layout (one-time)"
    run systemctl --user stop "$SERVICE"
    run rm -rf "$BACKEND_DIR/node_modules"
  fi
  # Development dependencies are needed on purpose: tsc builds the app and ts-node runs migrations.
  (cd "$REPO_DIR" && export CI=true && run npx --yes "pnpm@$PNPM_VERSION" install --frozen-lockfile)
}

step_build() {
  log "3/6 Build (TypeScript -> backend/dist)"
  # Build next to the live directory and swap, so a failed build never leaves a half-written
  # dist/ and no stale compiled files (migrations are discovered by glob) survive.
  (cd "$BACKEND_DIR" && run rm -rf dist.next && run npm run build -- --outDir dist.next)
  if $DRY_RUN; then
    printf '[dry-run] verify dist.next/app.js, then: rm -rf dist.prev; mv dist dist.prev; mv dist.next dist\n'
    return
  fi
  [[ -f "$BACKEND_DIR/dist.next/app.js" ]] || die "build did not produce dist.next/app.js"
  rm -rf "$BACKEND_DIR/dist.prev"
  if [[ -d "$BACKEND_DIR/dist" ]]; then
    mv "$BACKEND_DIR/dist" "$BACKEND_DIR/dist.prev"
  fi
  mv "$BACKEND_DIR/dist.next" "$BACKEND_DIR/dist"
}

step_migrate() {
  log "4/6 Database migrations (the app also applies pending ones at startup unless DB_RUN_MIGRATIONS=false)"
  if $DRY_RUN; then
    printf '[dry-run] (cd backend && npm run --silent migrate:status)  # then, if any are pending: npm run migrate\n'
    return
  fi
  local status pending
  status="$(cd "$BACKEND_DIR" && npm run --silent migrate:status)"
  printf '%s\n' "$status"
  pending="$(printf '%s\n' "$status" | sed -n 's/^Pending (\([0-9][0-9]*\)).*/\1/p' | head -n 1)"
  [[ -n "$pending" ]] || die "could not read the pending-migration count from migrate:status"
  if [[ "$pending" -eq 0 ]]; then
    log "no pending migrations"
    return
  fi
  if ! $CONFIRM_BACKUP; then
    [[ -t 0 ]] || die "$pending pending migration(s): take a Neon snapshot, then rerun with --confirm-backup"
    local answer
    read -r -p "Apply $pending pending migration(s) to the database? Have you taken a Neon snapshot/branch? [yes/N] " answer
    [[ "$answer" == "yes" ]] || die "aborted: nothing was migrated (the previous build keeps running)"
  fi
  (cd "$BACKEND_DIR" && npm run migrate)
}

step_restart() {
  log "5/6 Restart $SERVICE"
  if $INSTALL_UNIT; then
    run mkdir -p "$(dirname "$UNIT_DST")"
    run install -m 0644 "$UNIT_SRC" "$UNIT_DST"
    run systemctl --user daemon-reload
    run systemctl --user enable "$SERVICE"
  elif [[ -f "$UNIT_DST" ]] && ! cmp -s "$UNIT_SRC" "$UNIT_DST"; then
    warn "the installed unit differs from deploy/growagent-backend.service (use --install-unit to update it)"
  fi
  run systemctl --user restart "$SERVICE"
}

step_health() {
  log "6/6 Health check ($HEALTH_URL, up to ${HEALTH_TIMEOUT}s)"
  if $DRY_RUN; then
    printf '[dry-run] poll %s until the body contains "status":"ok"\n' "$HEALTH_URL"
    return
  fi
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) body=""
  while true; do
    if body="$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null)" && grep -q '"status":"ok"' <<<"$body"; then
      log "healthy: $body"
      return
    fi
    if ! systemctl --user is-active --quiet "$SERVICE"; then
      die "$SERVICE is not running"
    fi
    (( SECONDS < deadline )) || die "no healthy response from $HEALTH_URL within ${HEALTH_TIMEOUT}s"
    sleep 2
  done
}

preflight
step_pull
step_install
step_build
step_migrate
step_restart
step_health

if $DRY_RUN; then
  log "Dry run finished: nothing was changed."
else
  log "Deployed $(git -C "$REPO_DIR" rev-parse --short HEAD) (previous: ${PREV_SHA:0:7})."
  log "If something looks wrong, see the rollback steps in deploy/README.md."
fi
