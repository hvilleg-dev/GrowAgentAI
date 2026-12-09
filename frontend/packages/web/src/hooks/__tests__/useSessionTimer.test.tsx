import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import authReducer from '@/store/slices/authSlice'
import sessionsReducer, { setSessions } from '@/store/slices/sessionsSlice'
import uiReducer from '@/store/slices/uiSlice'
import { apiClient } from '@/services/apiClient'
import { useSessionTimer } from '../useSessionTimer'
import type { Session } from '@/types'

vi.mock('@/services/apiClient', () => ({
  apiClient: { patch: vi.fn(), post: vi.fn() },
}))

const patch = vi.mocked(apiClient.patch)
const post = vi.mocked(apiClient.post)

const MINUTE = 60 * 1000
const SESSION_DURATION = 45 * MINUTE
const INACTIVITY_TIMEOUT = 15 * MINUTE
const T0 = new Date('2026-12-09T10:00:00.000Z').getTime()

const SESSION_ID = 's1'
const timerKey = `timer_${SESSION_ID}`

function setup() {
  const store = configureStore({ reducer: { auth: authReducer, sessions: sessionsReducer, ui: uiReducer } })
  store.dispatch(setSessions([{ id: SESSION_ID, status: 'ACTIVE' } as unknown as Session]))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </Provider>
  )
  return { store, wrapper }
}

const sessionStatus = (store: ReturnType<typeof setup>['store']) =>
  store.getState().sessions.items.find((s) => s.id === SESSION_ID)?.status

const warnings = (store: ReturnType<typeof setup>['store']) =>
  store.getState().ui.notifications.filter((n) => n.type === 'warning')

/** Moves the (fake) clock forward, running every interval tick that falls inside the window. */
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

describe('useSessionTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    vi.clearAllMocks()
    localStorage.clear()
    patch.mockResolvedValue({ data: {} })
    post.mockResolvedValue({ data: {} })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('before a session starts', () => {
    it('shows a full, stopped 45:00 timer that allows creating a session', () => {
      const { wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })

      expect(result.current.isTimerRunning).toBe(false)
      expect(result.current.remainingMs).toBe(SESSION_DURATION)
      expect(result.current.timeRemaining).toBe('45:00')
      expect(result.current.canCreateNewSession).toBe(true)
    })

    it('does not start without a session id', () => {
      const { wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(null), { wrapper })

      act(() => result.current.startTimer())

      expect(result.current.isTimerRunning).toBe(false)
      expect(localStorage.length).toBe(0)
    })
  })

  describe('countdown', () => {
    it('starts on startTimer, persists the start time and counts down every second', () => {
      const { wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })

      act(() => result.current.startTimer())

      expect(result.current.isTimerRunning).toBe(true)
      expect(result.current.canCreateNewSession).toBe(false)
      expect(JSON.parse(localStorage.getItem(timerKey)!)).toEqual({ firstMessageAt: T0, lastActivityAt: T0 })

      advance(61 * 1000)

      expect(result.current.remainingMs).toBe(SESSION_DURATION - 61 * 1000)
      expect(result.current.timeRemaining).toBe('43:59')
    })

    it('accepts the id of a session created a moment ago (no stale closure)', () => {
      const { wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(null), { wrapper })

      act(() => result.current.startTimer('new-session'))

      // Without a session id on the hook the timer cannot tick, but the start is persisted for it.
      expect(JSON.parse(localStorage.getItem('timer_new-session')!)).toEqual({ firstMessageAt: T0, lastActivityAt: T0 })
    })
  })

  describe('two-minute warning', () => {
    it('warns once when 2 minutes remain and not before', () => {
      const { store, wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })
      act(() => result.current.startTimer())

      advance(40 * MINUTE)
      expect(warnings(store)).toHaveLength(0)

      advance(3 * MINUTE) // 43:00 elapsed -> 02:00 left
      expect(warnings(store)).toHaveLength(1)
      expect(warnings(store)[0].message).toBe('Session ending in 02:00. Save your work.')

      advance(60 * 1000)
      expect(warnings(store)).toHaveLength(1)
    })
  })

  describe('45 minute limit', () => {
    it('closes the session locally and on the server, and frees the user to start a new one', () => {
      const { store, wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })
      act(() => result.current.startTimer())

      advance(SESSION_DURATION)

      expect(result.current.isTimerRunning).toBe(false)
      expect(result.current.remainingMs).toBe(0)
      expect(result.current.timeRemaining).toBe('00:00')
      expect(result.current.canCreateNewSession).toBe(true)
      expect(sessionStatus(store)).toBe('CLOSED')
      expect(patch).toHaveBeenCalledTimes(1)
      expect(patch).toHaveBeenCalledWith(`/api/sessions/${SESSION_ID}/status`, { status: 'CLOSED' })
      expect(localStorage.getItem(timerKey)).toBeNull()
    })

    it('stops the timer when the session is closed from elsewhere', () => {
      const { wrapper } = setup()
      const { result, rerender } = renderHook(({ status }) => useSessionTimer(SESSION_ID, status), {
        wrapper,
        initialProps: { status: 'ACTIVE' },
      })
      act(() => result.current.startTimer())
      expect(result.current.isTimerRunning).toBe(true)

      rerender({ status: 'CLOSED' })

      expect(result.current.isTimerRunning).toBe(false)
      expect(result.current.remainingMs).toBe(0)
      expect(localStorage.getItem(timerKey)).toBeNull()
    })
  })

  describe('15 minute inactivity', () => {
    it('does not pause while the user is active', () => {
      const { store, wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })
      act(() => result.current.startTimer())

      advance(INACTIVITY_TIMEOUT - 1000)

      expect(sessionStatus(store)).toBe('ACTIVE')
      expect(post).not.toHaveBeenCalled()
    })

    it('pauses the session (server and store) but keeps the countdown running', () => {
      const { store, wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })
      act(() => result.current.startTimer())

      advance(INACTIVITY_TIMEOUT)

      expect(sessionStatus(store)).toBe('PAUSED')
      expect(post).toHaveBeenCalledTimes(1)
      expect(post).toHaveBeenCalledWith(`/api/sessions/${SESSION_ID}/pause`, {})
      expect(result.current.isTimerRunning).toBe(true)
      expect(result.current.remainingMs).toBe(SESSION_DURATION - INACTIVITY_TIMEOUT)
    })

    it('records activity, which postpones the pause and can trigger it again later', () => {
      const { wrapper } = setup()
      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })
      act(() => result.current.startTimer())

      advance(10 * MINUTE)
      act(() => result.current.updateActivity())
      expect(JSON.parse(localStorage.getItem(timerKey)!)).toEqual({
        firstMessageAt: T0,
        lastActivityAt: T0 + 10 * MINUTE,
      })

      advance(10 * MINUTE) // 20 min after start, 10 min after the activity
      expect(post).not.toHaveBeenCalled()

      advance(5 * MINUTE) // 15 min after the activity
      expect(post).toHaveBeenCalledTimes(1)
    })
  })

  describe('resuming after a page reload', () => {
    it('continues from the stored start time', () => {
      localStorage.setItem(timerKey, JSON.stringify({ firstMessageAt: T0 - 10 * MINUTE, lastActivityAt: T0 - MINUTE }))
      const { wrapper } = setup()

      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })

      expect(result.current.isTimerRunning).toBe(true)
      expect(result.current.remainingMs).toBe(SESSION_DURATION - 10 * MINUTE)
      expect(result.current.timeRemaining).toBe('35:00')
    })

    it('closes a session whose 45 minutes ran out while the page was closed', () => {
      localStorage.setItem(timerKey, JSON.stringify({ firstMessageAt: T0 - 46 * MINUTE, lastActivityAt: T0 - 46 * MINUTE }))
      const { store, wrapper } = setup()

      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })

      expect(result.current.isTimerRunning).toBe(false)
      expect(result.current.remainingMs).toBe(0)
      expect(sessionStatus(store)).toBe('CLOSED')
      expect(patch).toHaveBeenCalledWith(`/api/sessions/${SESSION_ID}/status`, { status: 'CLOSED' })
      expect(localStorage.getItem(timerKey)).toBeNull()
    })

    it('pauses a session that was inactive for 15 minutes while the page was closed', () => {
      localStorage.setItem(
        timerKey,
        JSON.stringify({ firstMessageAt: T0 - 25 * MINUTE, lastActivityAt: T0 - 20 * MINUTE }),
      )
      const { store, wrapper } = setup()

      const { result } = renderHook(() => useSessionTimer(SESSION_ID), { wrapper })

      expect(sessionStatus(store)).toBe('PAUSED')
      expect(result.current.isTimerRunning).toBe(true)
      expect(result.current.remainingMs).toBe(SESSION_DURATION - 25 * MINUTE)
    })
  })

  describe('taking over a session from another device (expiresAt)', () => {
    it('starts from the time the server says is left and persists it', () => {
      const { wrapper } = setup()
      const expiresAt = new Date(T0 + 20 * MINUTE).toISOString()

      const { result } = renderHook(() => useSessionTimer(SESSION_ID, 'ACTIVE', expiresAt), { wrapper })

      expect(result.current.isTimerRunning).toBe(true)
      expect(result.current.timeRemaining).toBe('20:00')
      expect(JSON.parse(localStorage.getItem(timerKey)!)).toEqual({
        firstMessageAt: T0 - 25 * MINUTE,
        lastActivityAt: T0,
      })
    })

    it('never shows more than 45 minutes, whatever the server says', () => {
      const { wrapper } = setup()
      const expiresAt = new Date(T0 + 3 * 60 * MINUTE)

      const { result } = renderHook(() => useSessionTimer(SESSION_ID, 'ACTIVE', expiresAt), { wrapper })

      expect(result.current.remainingMs).toBe(SESSION_DURATION)
    })

    it('does not start for a session that already expired', () => {
      const { wrapper } = setup()
      const expiresAt = new Date(T0 - MINUTE).toISOString()

      const { result } = renderHook(() => useSessionTimer(SESSION_ID, 'ACTIVE', expiresAt), { wrapper })

      expect(result.current.isTimerRunning).toBe(false)
      expect(localStorage.getItem(timerKey)).toBeNull()
    })
  })
})
