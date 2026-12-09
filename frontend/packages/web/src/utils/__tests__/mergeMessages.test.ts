import { describe, it, expect } from 'vitest'
import { mergeSessionMessages } from '../mergeMessages'
import type { Message } from '@/types'

const msg = (id: string, sessionId: string, role: Message['role'], content: string): Message => ({
  id,
  sessionId,
  role,
  content,
  timestamp: '2026-12-09T10:00:00.000Z',
})

describe('mergeSessionMessages', () => {
  it("shows only the selected session's history when nothing was typed in this tab", () => {
    const history = [msg('h1', 'B', 'user', 'hola B'), msg('h2', 'B', 'assistant', 'respuesta B')]
    expect(mergeSessionMessages('B', history, [])).toEqual(history)
  })

  it('never shows messages typed in another session', () => {
    const history = [msg('h1', 'B', 'user', 'hola B')]
    const typedInA = [msg('tmp-1', 'A', 'user', 'hola A'), msg('srv-1', 'A', 'assistant', 'respuesta A')]
    expect(mergeSessionMessages('B', history, typedInA)).toEqual(history)
  })

  it('appends messages typed in this session that the history does not have yet', () => {
    const history = [msg('h1', 'A', 'user', 'antes'), msg('h2', 'A', 'assistant', 'respuesta antes')]
    const typed = [msg('tmp-1', 'A', 'user', 'ahora'), msg('srv-9', 'A', 'assistant', 'respuesta ahora')]
    expect(mergeSessionMessages('A', history, typed).map((m) => m.content)).toEqual([
      'antes',
      'respuesta antes',
      'ahora',
      'respuesta ahora',
    ])
  })

  it('drops a typed message once the history contains it (same id)', () => {
    const history = [msg('srv-9', 'A', 'assistant', 'respuesta')]
    const typed = [msg('srv-9', 'A', 'assistant', 'respuesta')]
    expect(mergeSessionMessages('A', history, typed)).toEqual(history)
  })

  it('returns nothing when there is no selected session', () => {
    expect(mergeSessionMessages('', [msg('h1', 'A', 'user', 'x')], [msg('t', 'A', 'user', 'y')])).toEqual([])
  })
})
