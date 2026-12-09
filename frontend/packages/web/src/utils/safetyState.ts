import type { CrisisLevel, SafetyInfo } from '@/types'
import type { SessionCrisis } from '@/store/slices/chatSlice'

const LEVELS: readonly CrisisLevel[] = ['ninguno', 'bajo', 'medio', 'alto', 'critico']
const STORAGE_PREFIX = 'safety_'

/** Narrows the `crisisLevel` string the API sends to the levels the interface knows; anything else is ignored. */
export function toCrisisLevel(value: unknown): CrisisLevel | null {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value) ? (value as CrisisLevel) : null
}

/** RISK / IMMINENT replies (the ones that carry help resources and put the session on hold). */
export function isBlockingCrisis(level: CrisisLevel | null | undefined): level is 'alto' | 'critico' {
  return level === 'alto' || level === 'critico'
}

/**
 * Combines what a session already shows with a new turn: the level never goes down within a session,
 * and the help resources of an earlier safety reply stay until a newer one replaces them.
 */
export function mergeCrisis(existing: SessionCrisis | undefined, incoming: SessionCrisis): SessionCrisis {
  if (!existing) return incoming
  const level = LEVELS.indexOf(incoming.level) >= LEVELS.indexOf(existing.level) ? incoming.level : existing.level
  return { level, safety: incoming.safety ?? existing.safety }
}

/** The safety state survives a page reload within the tab (sessionStorage), and is cleared on logout. */
export function saveSessionCrisis(sessionId: string, crisis: SessionCrisis): void {
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${sessionId}`, JSON.stringify(crisis))
  } catch {
    // Storage unavailable: the state still lives in memory for this page.
  }
}

export function loadSessionCrisis(sessionId: string): SessionCrisis | null {
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${sessionId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { level?: unknown; safety?: SafetyInfo }
    const level = toCrisisLevel(parsed.level)
    if (!level) return null
    return { level, safety: parsed.safety && typeof parsed.safety === 'object' ? parsed.safety : undefined }
  } catch {
    return null
  }
}

export function clearStoredSessionCrisis(): void {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith(STORAGE_PREFIX))
      .forEach((key) => sessionStorage.removeItem(key))
  } catch {
    // nothing to clear
  }
}
