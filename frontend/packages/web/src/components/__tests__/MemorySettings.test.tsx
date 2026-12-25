import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import MemorySettings from '../MemorySettings'
import { apiClient } from '@/services/apiClient'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/services/apiClient', () => ({
  apiClient: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

const get = vi.mocked(apiClient.get)
const answers = (data: object) => get.mockResolvedValue({ data } as never)

describe('MemorySettings', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('is off by default and turns on when the person ticks it', async () => {
    answers({ enabled: false, available: true, items: [] })
    render(<MemorySettings />)
    const box = await screen.findByRole('checkbox')
    expect(box).not.toBeChecked()

    fireEvent.click(box)
    await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/api/auth/memory', { enabled: true }))
  })

  it('shows what is saved and erases it', async () => {
    answers({ enabled: true, available: true, items: [{ sessionId: 's1', date: '2026-12-20', step: 'caminar' }] })
    render(<MemorySettings />)
    expect(await screen.findByText('caminar', { exact: false })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'memory.erase' }))
    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/api/auth/memory'))
  })

  it('cannot be turned on under 18', async () => {
    answers({ enabled: false, available: false, items: [] })
    render(<MemorySettings />)
    expect(await screen.findByRole('checkbox')).toBeDisabled()
    expect(screen.getByText('memory.adultsOnly')).toBeInTheDocument()
  })

  it('shows nothing when the server does not have the feature', async () => {
    get.mockRejectedValue(new Error('404'))
    const { container } = render(<MemorySettings />)
    await waitFor(() => expect(get).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
