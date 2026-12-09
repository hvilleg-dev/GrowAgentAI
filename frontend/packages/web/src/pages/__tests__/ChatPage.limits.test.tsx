import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import authReducer from '@/store/slices/authSlice'
import sessionsReducer from '@/store/slices/sessionsSlice'
import { apiClient } from '@/services/apiClient'
import { MAX_CHAT_MESSAGE_LENGTH, LENGTH_HINT_FROM } from '@/utils/chatLimits'
import ChatPage from '../ChatPage'

const chat = vi.hoisted(() => ({ error: null as unknown }))

vi.mock('@/services/apiClient', () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: any) => (typeof options === 'object' && options ? `${key} ${JSON.stringify(options)}` : typeof options === 'string' ? options : key),
    i18n: { language: 'es' },
  }),
}))

const session = {
  id: 's1',
  usuarioId: 'user-1',
  etapaActual: 'goal',
  criadaEn: new Date().toISOString(),
  actualizadaEn: new Date().toISOString(),
  status: 'ACTIVE',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
}

vi.mock('@/hooks/useSessions', () => ({
  useSessions: () => ({ sessions: [session], isLoading: false, createSessionMutation: { mutateAsync: vi.fn() }, isCreating: false }),
}))
vi.mock('@/hooks/useGoals', () => ({ useGoals: () => ({ goals: [], isLoading: false }) }))
vi.mock('@/hooks/useNotification', () => ({ useNotification: () => ({ notifyInfo: vi.fn() }) }))
vi.mock('@/hooks/useSessionTimer', () => ({
  useSessionTimer: () => ({ remainingMs: 3_600_000, timeRemaining: '60:00', isTimerRunning: false, startTimer: vi.fn(), canCreateNewSession: true, updateActivity: vi.fn() }),
}))
vi.mock('@/components/SessionAlerts', () => ({ useSessionAlerts: vi.fn(), default: () => null }))
vi.mock('@/hooks/useChat', () => ({
  useChat: () => ({
    messages: [],
    crisisLevel: 'ninguno',
    isLoading: false,
    sendMessage: vi.fn(),
    error: chat.error,
    saveDraft: vi.fn(),
    getDraftForSession: vi.fn(() => ''),
  }),
}))

function renderPage() {
  const store = configureStore({
    reducer: { auth: authReducer, sessions: sessionsReducer },
    preloadedState: {
      auth: { user: { id: 'user-1', email: 'a@b.c', nombre: 'A' }, token: 't', loading: false, error: null },
      sessions: { items: [], current: session, loading: false, error: null, lastActivityAt: Date.now() },
    } as any,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <ChatPage />
      </QueryClientProvider>
    </Provider>,
  )
}

const input = () => screen.getByPlaceholderText('chat.typeMessage') as HTMLTextAreaElement

describe('ChatPage message limits', () => {
  beforeEach(() => {
    chat.error = null
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.mocked(apiClient.get).mockResolvedValue({ data: { isComplete: true, missingFields: [] } })
  })

  it('caps the text box at the length the server accepts', async () => {
    renderPage()
    await waitFor(() => expect(input().disabled).toBe(false))
    expect(input().maxLength).toBe(MAX_CHAT_MESSAGE_LENGTH)
  })

  it('shows no counter for a short message and one close to the cap', async () => {
    renderPage()
    await waitFor(() => expect(input().disabled).toBe(false))

    fireEvent.change(input(), { target: { value: 'hola' } })
    expect(screen.queryByText(/chat\.charCount/)).toBeNull()

    fireEvent.change(input(), { target: { value: 'a'.repeat(LENGTH_HINT_FROM) } })
    expect(screen.getByText(`chat.charCount {"used":${LENGTH_HINT_FROM},"max":${MAX_CHAT_MESSAGE_LENGTH}}`)).toBeTruthy()
  })

  it('tells the user how long to wait when the server answers 429', async () => {
    chat.error = { isAxiosError: true, response: { status: 429, data: { code: 'RATE_LIMIT_ERROR', retryAfter: 30 } } }
    renderPage()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('chat.rateLimited')
    expect(alert.textContent).toContain('30 segundos')
  })

  it('keeps the generic message for any other failure', async () => {
    chat.error = new Error('network')
    renderPage()

    expect((await screen.findByRole('alert')).textContent).toBe('chat.errorSending')
  })
})
