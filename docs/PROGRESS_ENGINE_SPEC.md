# GrowAgentAI — Progress engine specification

## Current audit finding

The current schema stores goals (`goal`, `reality`, `options`, `will`, `status`) and sessions/messages. This supports basic context and session history, but it is not enough to claim measured behavioral progress. There is no complete goal-milestone ledger, action completion history, baseline/periodic assessment model, or immutable progress snapshot in the current entities.

## Recommended next data model

| Entity | Purpose | Key fields |
|---|---|---|
| `goal_milestones` | Break a goal into verifiable milestones | `id`, `goalId`, `title`, `description`, `weight`, `dueAt`, `status`, `completedAt` |
| `commitments` | Store actions chosen during coaching | `id`, `goalId`, `sessionId`, `description`, `dueAt`, `completionCriteria`, `status` |
| `action_events` | Preserve what happened to each commitment | `id`, `commitmentId`, `eventType`, `notes`, `occurredAt`, `evidenceType` |
| `goal_assessments` | Store user-reported baseline and check-ins | `id`, `goalId`, `dimension`, `score`, `scaleMin`, `scaleMax`, `recordedAt`, `source` |
| `progress_snapshots` | Preserve historical summaries | `id`, `goalId`, `completionPercent`, `completedMilestones`, `totalMilestones`, `snapshotAt`, `calculationVersion` |
| `session_insights` | Store user-confirmed learnings | `id`, `sessionId`, `insight`, `confirmedByUser`, `createdAt` |

## Implemented data model (F3.1)

The tables below exist since the Progress Engine migrations (`AddCommitments`, `AddMilestonesAndCheckIns`, `AddInsightsSnapshotsAndAnalytics`). The names differ slightly from the proposal above; this is the mapping.

| Proposal | Table | Notes |
|---|---|---|
| `goal_milestones` | `goal_milestones` | Integer `weight` (default 1, 1-1000); `completedAt` is set exactly when `status` is `completed` (CHECK). |
| `commitments` | `commitments` | `status`: proposed, accepted, done, partial, skipped, rescheduled, discarded. Also `obstacle`, `ifThenPlan`, `confidence` (1-10). A candidate starts as `proposed`. |
| `action_events` | `commitment_events` | Append-only (see below). `type` is a status or `note`; `evidenceType` is `self_report`, `recorded` or `verified`. |
| `goal_assessments` | `check_ins` | `dimension`: confidence, progress, energy. Stores `scaleMin`, `scaleMax`, `question`, `source` and `recordedAt` with the score (CHECK: score inside the scale). |
| `progress_snapshots` | `progress_snapshots` | `completionPct` 0-100, `commitmentRate` 0-1 or NULL, `calcVersion`. Rows are written, never rewritten. |
| `session_insights` | `session_insights` | `status`: proposed, confirmed, rejected (replaces `confirmedByUser`). |
| (new) | `analytics_events` | `usuarioId`, `name`, `props` (jsonb), `at`; input for the KPIs. |

Behaviour fixed at the database level:

- `commitment_events` rejects every UPDATE and every direct DELETE (trigger). An event disappears only together with its commitment, through the foreign key cascade.
- Deleting a goal deletes its milestones, check-ins, snapshots and commitments (with their events). Deleting a session deletes its insights and keeps its commitments (`sesionId` becomes NULL). Deleting a user deletes all of their progress data.
- Status values, ranges (confidence, weights, scores, percentages) and the milestone completion rule are CHECK constraints, so no code path can store an impossible value.
- Ownership is never stored redundantly: events belong to the owner of their commitment, milestones and snapshots to the owner of their goal, insights to the owner of their session.

## REST API (F3.1)

Every route requires a valid token (`Authorization: Bearer ...`), validates its input with Joi (unknown fields are rejected with 400) and looks resources up together with their owner: a resource that belongs to someone else answers 404, exactly like one that does not exist. A `usuarioId` in a create body is optional and must equal the token's user (403 otherwise); identity never comes from the client. Lists return arrays, accept `limit` (1-100, default 50) and `offset`, and a `goalId` / `sesionId` filter that is not the caller's is a 404.

| Method and path | What it does |
|---|---|
| `POST /api/commitments` | Create. `status` is `accepted` (default, the user's own decision) or `proposed` (a candidate). Optional `goalId`, `sesionId` (a session of another goal is a 400), `dueAt`, `successCriteria`, `obstacle`, `ifThenPlan`, `confidence` 1-10. Writes the first event. |
| `GET /api/commitments` | List, newest first. Filters: `status`, `goalId`, `sesionId`, `dueBefore`, `dueAfter`. |
| `GET /api/commitments/:id` | Read one. |
| `PATCH /api/commitments/:id` | Edit fields and/or change `status` (with optional `note`, `occurredAt`; `dueAt` is required to reschedule). A status change writes one event in the same transaction. |
| `GET /api/commitments/:id/events` | The history, oldest first. |
| `POST /api/commitments/:id/events` | Append an event. `type` is a status (applies the transition) or `note` (adds text only). Returns `{ event, commitment }`. |
| `POST/GET /api/milestones`, `GET/PATCH/DELETE /api/milestones/:id` | Milestones of a goal (`goalId` required on create; filters `goalId`, `status`). Default weight 1, default position last, at most 50 per goal. Moving a milestone to `completed` stamps `completedAt`; moving it out clears it. |
| `POST/GET /api/check-ins`, `GET /api/check-ins/:id` | Self-reported scores. `goalId`, `dimension`, `score`, `question` are required; scale defaults to 1-10; `score` must be inside the scale. Check-ins are not edited or deleted: a correction is a new check-in. Filters: `goalId`, `dimension`, `source`, `from`, `to`. |
| `POST/GET /api/insights`, `GET/PATCH /api/insights/:id` | Learnings of a session. Created as `proposed`; `PATCH` confirms or rejects and/or corrects the text. Filters: `status`, `sesionId`, `goalId`. |
| `GET /api/progress-snapshots`, `GET /api/progress-snapshots/:id` | Read-only. Filters: `goalId`, `from`, `to`. |
| `POST /api/analytics/events` | Record a product event: `name` (snake_case or dotted, 2-64 characters) and optional `props` (an object up to 2 KB; no conversation content). The user and the time come from the server. |

There is no route that edits or deletes a commitment event, deletes a commitment, or writes a snapshot.

Commitment status transitions (anything else is a 409):

| From | To |
|---|---|
| `proposed` | `accepted`, `discarded` |
| `accepted` | `done`, `partial`, `skipped`, `rescheduled`, `discarded` |
| `rescheduled` | `done`, `partial`, `skipped`, `rescheduled`, `discarded` |
| `partial` | `done`, `rescheduled`, `discarded` |
| `skipped` | `rescheduled`, `discarded` |
| `done`, `discarded` | none (closed: fields can no longer be edited; notes can still be added) |

Insight transitions: `proposed` to `confirmed` or `rejected`; `confirmed` to `rejected`; `rejected` is final.

Evidence: the API only records `self_report`. `recorded` and `verified` exist in the data model for trusted server-side workflows and are rejected from clients.

## Measurement rules

1. Calculate completion percentage from milestone weights, not message count or model sentiment.
2. Default to equal milestone weights; allow explicit weights only when the user or program defines them and validate that totals are normalized.
3. Mark a commitment complete only after explicit user confirmation or an explicitly supported evidence workflow.
4. Keep self-reported measures separate from externally verifiable outcomes.
5. Store assessment scale, question, timestamp, and source so scores remain interpretable over time.
6. Never infer a psychological trait or diagnosis from conversation text.
7. Preserve historical snapshots; do not silently rewrite old progress after a goal changes.
8. Give the user edit, correction, export, and deletion controls.

## Suggested dashboard

- Active goal and next milestone.
- Five-step current coaching phase (session progress, not goal completion).
- Commitments due and completed.
- Goal milestone completion percentage with a visible calculation method.
- User-reported assessment trends, clearly labeled as self-reported.
- Session learnings confirmed by the user.
- Cycle summary and next review date.

## Acceptance criteria for a future implementation

- A goal can be created with only a title/description and a desired outcome.
- The coach can propose a commitment, but it is not saved as accepted until the user confirms it.
- Users can mark a commitment complete, partial, skipped, or rescheduled and add a note.
- Milestone percentage is deterministic and reproducible from persisted milestone weights/statuses.
- Progress snapshots can be reconstructed and compared across dates.
- UI labels self-reported, recorded, and verified information distinctly.
- API tests cover ownership, validation, duplicate events, and deletion/export behavior.
