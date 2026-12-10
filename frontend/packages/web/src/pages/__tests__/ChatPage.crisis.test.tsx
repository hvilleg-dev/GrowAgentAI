import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import authReducer from '@/store/slices/authSlice'
import sessionsReducer from '@/store/slices/sessionsSlice'
import { apiClient } from '@/services/apiClient'
import ChatPage from '../ChatPage'

const chat = vi.hoisted(() => ({ crisisLevel: null as unknown, safety: null as unknown }))

vi.mock('@/services/apiClient', () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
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
    crisisLevel: chat.crisisLevel,
    safety: chat.safety,
    isLoading: false,
    sendMessage: vi.fn(),
    error: null,
    saveDraft: vi.fn(),
    getDraftForSession: vi.fn(() => ''),
  }),
}))

const resources = {
  country: 'PE',
  crisisLines: [{ name: 'Línea 113', phone: '113', tel: '113', instructions: 'x', hours: '24/7', channels: ['voice'] }],
  emergency: [{ name: 'SAMU', phone: '106', tel: '106' }],
  directoryUrl: 'https://findahelpline.com/',
  emergencyHint: 'x',
}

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

describe('ChatPage emotional-safety display', () => {
  beforeEach(() => {
    chat.crisisLevel = null
    chat.safety = null
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.mocked(apiClient.get).mockResolvedValue({ data: { isComplete: true, missingFields: [] } })
  })

  it('shows the fixed emergency block with the numbers for IMMINENT', async () => {
    chat.crisisLevel = 'critico'
    chat.safety = { level: 'IMMINENT', category: 'self_harm', hold: true, resources }
    renderPage()

    const block = await screen.findByTestId('safety-emergency-block')
    expect(block.getAttribute('role')).toBe('alert')
    expect(block.querySelector('a[href="tel:106"]')).not.toBeNull()
    expect(screen.queryByTestId('safety-risk-card')).toBeNull()
    // The risk level is never printed for the person: no "critical risk" label in the header or the bubbles.
    expect(screen.queryByText('crisis.criticalRisk')).toBeNull()
  })

  it('shows the help card for RISK, not the emergency block', async () => {
    chat.crisisLevel = 'alto'
    chat.safety = { level: 'RISK', category: 'self_harm', hold: true, resources }
    renderPage()

    expect(await screen.findByTestId('safety-risk-card')).toBeTruthy()
    expect(screen.queryByTestId('safety-emergency-block')).toBeNull()
    expect(screen.queryByText('crisis.highRisk')).toBeNull() // no "high risk" label for the person
  })

  it('still shows guidance for a blocking level when the resources are not at hand', async () => {
    chat.crisisLevel = 'critico'
    chat.safety = null
    renderPage()

    const block = await screen.findByTestId('safety-emergency-block')
    expect(block.textContent).toContain('safety.contactEmergency')
  })

  it.each([['medio'], ['bajo'], ['ninguno'], [null]])('shows no help block for %p', async (level) => {
    chat.crisisLevel = level
    renderPage()
    await screen.findByPlaceholderText('chat.typeMessage')

    expect(screen.queryByTestId('safety-emergency-block')).toBeNull()
    expect(screen.queryByTestId('safety-risk-card')).toBeNull()
  })

  it('shows no risk label for distress (medio) or "ninguno"', async () => {
    chat.crisisLevel = 'medio'
    const { unmount } = renderPage()
    await screen.findByPlaceholderText('chat.typeMessage')
    expect(screen.queryByText('crisis.mediumRisk')).toBeNull()
    unmount()

    chat.crisisLevel = 'ninguno'
    renderPage()
    await screen.findByPlaceholderText('chat.typeMessage')
    expect(screen.queryByText('crisis.noRisk')).toBeNull()
  })
})
