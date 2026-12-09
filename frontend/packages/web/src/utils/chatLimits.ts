/** Longest chat message the server accepts (same value as MAX_CHAT_MESSAGE_LENGTH in the backend). */
export const MAX_CHAT_MESSAGE_LENGTH = 5000

/** From this many characters on, the counter shows up so the cap is not a surprise. */
export const LENGTH_HINT_FROM = 4500

/** Shown when a 429 does not say how long to wait: the length of the shortest window. */
const DEFAULT_WAIT_SECONDS = 60

export type SendErrorKind =
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  | { kind: 'too-long' }
  | { kind: 'generic' }

function responseOf(error: unknown): { status?: number; data?: any } | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const response = (error as { response?: unknown }).response
  return typeof response === 'object' && response !== null ? (response as { status?: number; data?: any }) : undefined
}

function waitSeconds(raw: unknown): number {
  const seconds = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : DEFAULT_WAIT_SECONDS
}

/**
 * Tells apart the failures of a chat send that the user can do something about.
 * The wait comes from the body of the 429: the browser cannot read the Retry-After header
 * of a cross-origin response unless the server exposes it, and it does not.
 */
export function describeSendError(error: unknown): SendErrorKind {
  const response = responseOf(error)
  if (response?.status === 429) return { kind: 'rate-limited', retryAfterSeconds: waitSeconds(response.data?.retryAfter) }
  if (response?.status === 400 && response.data?.code === 'VALIDATION_ERROR') return { kind: 'too-long' }
  return { kind: 'generic' }
}

function formatUnit(value: number, unit: 'second' | 'minute' | 'hour', language: string): string {
  const options: Intl.NumberFormatOptions = { style: 'unit', unit, unitDisplay: 'long' }
  try {
    return new Intl.NumberFormat(language, options).format(value)
  } catch {
    return new Intl.NumberFormat('en', options).format(value)
  }
}

/** "45 segundos", "2 minutos", "3 horas": a wait in the unit a person would say it in. */
export function formatWait(seconds: number, language: string): string {
  const total = Math.max(1, Math.ceil(seconds))
  if (total < 90) return formatUnit(total, 'second', language)
  if (total <= 3600) return formatUnit(Math.round(total / 60), 'minute', language)
  return formatUnit(Math.round(total / 3600), 'hour', language)
}
