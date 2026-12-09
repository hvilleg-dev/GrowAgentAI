import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import authReducer from '@/store/slices/authSlice'
import sessionsReducer, { setCurrentSession } from '@/store/slices/sessionsSlice'
import chatReducer, { addMessage, resetChat } from '@/store/slices/chatSlice'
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

describe('useChat safety replies', () => {
  const safety = (level: 'RISK' | 'IMMINENT', country: string | null = 'PE') => ({
    level,
    category: 'self_harm' as const,
    hold: true,
    resources: {
      country,
      crisisLines: [{ name: 'Línea 113', phone: '113', tel: '113', instructions: 'x', hours: '24/7', channels: ['voice'] }],
      emergency: [{ name: 'SAMU', phone: '106', tel: '106' }],
      directoryUrl: 'https://findahelpline.com/',
      emergencyHint: 'x',
    },
  })
  const reply = (extra: Record<string, unknown>) => ({
    data: { id: 'srv-reply', role: 'assistant', content: 'mensaje de seguridad', timestamp: '2026-12-09T10:01:00.000Z', ...extra },
  })

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    get.mockResolvedValue({ data: [] })
  })

  it('reads crisisLevel and the resources from the 200 response and exposes them for that session', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    post.mockResolvedValue(reply({ crisisLevel: 'alto', safety: safety('RISK') }))

    const { result } = renderHook(() => useChat('A'), { wrapper })
    expect(result.current.crisisLevel).toBeNull()
    expect(result.current.safety).toBeNull()

    act(() => result.current.sendMessage('quiero morir'))

    await waitFor(() => expect(result.current.crisisLevel).toBe('alto'))
    expect(result.current.safety?.resources.country).toBe('PE')
    expect(store.getState().chat.crisisBySession.A.level).toBe('alto')
  })

  it('does not show one session\'s safety state in another session', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    post.mockResolvedValue(reply({ crisisLevel: 'critico', safety: safety('IMMINENT') }))

    const { result, rerender } = renderHook(({ id }) => useChat(id), { wrapper, initialProps: { id: 'A' } })
    act(() => result.current.sendMessage('me voy a matar esta noche'))
    await waitFor(() => expect(result.current.crisisLevel).toBe('critico'))

    rerender({ id: 'B' })
    expect(result.current.crisisLevel).toBeNull()
    expect(result.current.safety).toBeNull()

    rerender({ id: 'A' })
    expect(result.current.crisisLevel).toBe('critico')
  })

  it('files a reply that arrives after switching sessions under the session it was sent from', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    let release: (value: unknown) => void = () => {}
    post.mockReturnValue(new Promise((resolve) => (release = resolve)) as never)

    const { result, rerender } = renderHook(({ id }) => useChat(id), { wrapper, initialProps: { id: 'A' } })
    act(() => result.current.sendMessage('quiero morir'))
    rerender({ id: 'B' })
    await act(async () => release(reply({ crisisLevel: 'alto', safety: safety('RISK') })))

    await waitFor(() => expect(store.getState().chat.crisisBySession.A?.level).toBe('alto'))
    expect(result.current.crisisLevel).toBeNull() // B is on screen and has none
  })

  it('keeps the level and resources when a later reply carries no safety information', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    const { result } = renderHook(() => useChat('A'), { wrapper })

    post.mockResolvedValueOnce(reply({ crisisLevel: 'alto', safety: safety('RISK') }))
    act(() => result.current.sendMessage('quiero morir'))
    await waitFor(() => expect(result.current.crisisLevel).toBe('alto'))

    post.mockResolvedValueOnce(reply({ id: 'srv-2', content: 'seguimos con tu trabajo' }))
    act(() => result.current.sendMessage('hablemos de mi trabajo'))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(store.getState().chat.loading).toBe(false))

    expect(result.current.crisisLevel).toBe('alto')
    expect(result.current.safety?.level).toBe('RISK')
  })

  it('ignores a crisisLevel it does not know', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    post.mockResolvedValue(reply({ crisisLevel: 'SOMETHING_NEW' }))

    const { result } = renderHook(() => useChat('A'), { wrapper })
    act(() => result.current.sendMessage('hola'))
    await waitFor(() => expect(store.getState().chat.loading).toBe(false))

    expect(result.current.crisisLevel).toBeNull()
    expect(store.getState().chat.crisisBySession).toEqual({})
  })

  it('picks the state back up from the tab after a page reload', async () => {
    const first = setup()
    first.store.dispatch(setCurrentSession(session('A')))
    post.mockResolvedValue(reply({ crisisLevel: 'critico', safety: safety('IMMINENT') }))
    const { result } = renderHook(() => useChat('A'), { wrapper: first.wrapper })
    act(() => result.current.sendMessage('me voy a matar esta noche'))
    await waitFor(() => expect(result.current.crisisLevel).toBe('critico'))

    // A new page load: empty store, same tab storage.
    const reloaded = setup()
    const { result: afterReload } = renderHook(() => useChat('A'), { wrapper: reloaded.wrapper })
    await waitFor(() => expect(afterReload.current.crisisLevel).toBe('critico'))
    expect(afterReload.current.safety?.resources.emergency[0].phone).toBe('106')
  })

  it('is cleared with the rest of the chat state', async () => {
    const { store, wrapper } = setup()
    store.dispatch(setCurrentSession(session('A')))
    post.mockResolvedValue(reply({ crisisLevel: 'alto', safety: safety('RISK') }))
    const { result } = renderHook(() => useChat('A'), { wrapper })
    act(() => result.current.sendMessage('quiero morir'))
    await waitFor(() => expect(result.current.crisisLevel).toBe('alto'))

    act(() => {
      store.dispatch(resetChat())
    })
    expect(result.current.crisisLevel).toBeNull()
  })
})
