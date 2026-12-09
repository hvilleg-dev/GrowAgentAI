import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import authReducer from '@/store/slices/authSlice'
import sessionsReducer, { setCurrentSession } from '@/store/slices/sessionsSlice'
import chatReducer, { addMessage } from '@/store/slices/chatSlice'
import { apiClient } from '@/services/apiClient'
import { useChat } from '../useChat'
import type { Message, Session } from '@/types'

vi.mock('@/services/apiClient', () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}))

const get = vi.mocked(apiClient.get)
const post = vi.mocked(apiClient.post)

const message = (id: string, sessionId: string, role: Message['role'], content: string): Message => ({
  id,
  sessionId,
  role,
  content,
  timestamp: '2026-12-09T10:00:00.000Z',
})

const session = (id: string, status = 'ACTIVE') => ({ id, status }) as unknown as Session

function setup() {
  const store = configureStore({ reducer: { auth: authReducer, sessions: sessionsReducer, chat: chatReducer } })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 1000 * 60 * 5 } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </Provider>
  )
  return { store, queryClient, wrapper }
}

describe('useChat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it("shows the selected session's own conversation after chatting in another one", async () => {
    const { store, wrapper } = setup()
    // The user chatted in session A during this page's lifetime...
    store.dispatch(addMessage(message('tmp-1', 'A', 'user', 'mensaje en A')))
    store.dispatch(addMessage(message('srv-1', 'A', 'assistant', 'respuesta en A')))
    // ...and now opens an older session B, whose history is on the server.
    get.mockResolvedValue({ data: [message('b1', 'B', 'user', 'hola B'), message('b2', 'B', 'assistant', 'respuesta B')] })

    const { result } = renderHook(() => useChat('B'), { wrapper })

    await waitFor(() => expect(result.current.messages.map((m) => m.content)).toEqual(['hola B', 'respuesta B']))
  })

  it('shows the history of whichever session is selected when switching between them', async () => {
    const { store, wrapper } = setup()
    store.dispatch(addMessage(message('tmp-1', 'A', 'user', 'mensaje en A')))
    get.mockImplementation(async (url: string) => ({
      data: url.endsWith('/A')
        ? [message('a1', 'A', 'user', 'historia de A')]
        : [message('b1', 'B', 'user', 'historia de B')],
    }))

    const { result, rerender } = renderHook(({ id }) => useChat(id), { wrapper, initialProps: { id: 'A' } })
    await waitFor(() => expect(result.current.messages.map((m) => m.content)).toContain('historia de A'))

    rerender({ id: 'B' })
    await waitFor(() => expect(result.current.messages.map((m) => m.content)).toEqual(['historia de B']))
  })

  it('after a send, shows the server copy of the turn once, not the local copy as well', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    const before = [message('s0', 'A', 'user', 'primero'), message('s0b', 'A', 'assistant', 'respuesta primero')]
    const after = [
      ...before,
      message('s1', 'A', 'user', 'segundo'),
      message('srv-reply', 'A', 'assistant', 'respuesta segundo'),
    ]
    get.mockResolvedValueOnce({ data: before }).mockResolvedValue({ data: after })
    post.mockResolvedValue({ data: { id: 'srv-reply', role: 'assistant', content: 'respuesta segundo', timestamp: '2026-12-09T10:01:00.000Z' } })

    const { result } = renderHook(() => useChat('A'), { wrapper })
    await waitFor(() => expect(result.current.messages).toHaveLength(2))

    act(() => result.current.sendMessage('segundo'))

    await waitFor(() => expect(store.getState().chat.messages).toHaveLength(0)) // local copies dropped
    expect(result.current.messages.map((m) => m.content)).toEqual([
      'primero',
      'respuesta primero',
      'segundo',
      'respuesta segundo',
    ])
  })

  it('keeps what the user typed on screen if reloading the history fails', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    get.mockResolvedValueOnce({ data: [] }).mockRejectedValue(new Error('network'))
    post.mockResolvedValue({ data: { id: 'srv-reply', role: 'assistant', content: 'respuesta', timestamp: '2026-12-09T10:01:00.000Z' } })

    const { result } = renderHook(() => useChat('A'), { wrapper })
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))

    act(() => result.current.sendMessage('hola'))

    await waitFor(() => expect(result.current.messages.map((m) => m.content)).toEqual(['hola', 'respuesta']))
    expect(store.getState().chat.messages).toHaveLength(2)
  })
})
