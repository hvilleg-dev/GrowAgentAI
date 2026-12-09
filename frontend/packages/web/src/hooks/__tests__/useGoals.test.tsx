import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { apiClient } from '@/services/apiClient'
import { useGoals } from '../useGoals'

vi.mock('@/services/apiClient', () => ({
  apiClient: { get: vi.fn() },
}))

const get = vi.mocked(apiClient.get)

describe('useGoals', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("asks for the caller's goals at /api/goals, without putting the user id in the path", async () => {
    get.mockResolvedValue({ data: [{ id: 'g1', description: 'mi meta', status: 'not_started' }] })

    const { result } = renderHook(() => useGoals('user-1'))

    await waitFor(() => expect(result.current.goals).toHaveLength(1))
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/api/goals')
  })

  it('does not call the server before the user is known', () => {
    const { result } = renderHook(() => useGoals(null))

    expect(get).not.toHaveBeenCalled()
    expect(result.current.goals).toEqual([])
  })

  it('reports the server error message when the request fails', async () => {
    get.mockRejectedValue({ response: { data: { error: 'No autorizado' } } })

    const { result } = renderHook(() => useGoals('user-1'))

    await waitFor(() => expect(result.current.error).toBe('No autorizado'))
    expect(result.current.goals).toEqual([])
  })
})
