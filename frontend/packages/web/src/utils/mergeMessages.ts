import type { Message } from '@/types'

/**
 * Messages to show for ONE session.
 *
 * - `history` is what the server has stored for that session.
 * - `local` is the app-wide list of messages typed in this browser tab (the user's message is added
 *   optimistically and the coach reply when it arrives). It holds messages of every session the user has
 *   used since the page loaded, so only the ones of `sessionId` may be shown.
 *
 * A local message that the history already contains (same id) is dropped; the rest are appended after it.
 */
export function mergeSessionMessages(sessionId: string, history: Message[], local: Message[]): Message[] {
  if (!sessionId) return []

  const known = new Set(history.map((message) => message.id))
  const pending = local.filter((message) => message.sessionId === sessionId && !known.has(message.id))

  return pending.length === 0 ? history : [...history, ...pending]
}
