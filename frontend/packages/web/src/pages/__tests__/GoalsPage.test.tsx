import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import authReducer from '@/store/slices/authSlice'
import { apiClient } from '@/services/apiClient'
import GoalsPage from '../GoalsPage'

vi.mock('@/services/apiClient', () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const get = vi.mocked(apiClient.get)

function renderPage() {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: { user: { id: 'user-1', email: 'a@b.c', nombre: 'A' }, token: 't', loading: false, error: null },
    } as any,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <GoalsPage />
      </QueryClientProvider>
    </Provider>,
  )
}

describe('GoalsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads the goals from /api/goals (the token decides whose) and shows them', async () => {
    get.mockResolvedValue({ data: [{ id: 'g1', description: 'Aprender inglés', status: 'not_started' }] })

    renderPage()

    await waitFor(() => expect(screen.getByText('Aprender inglés')).toBeTruthy())
    expect(get).toHaveBeenCalledWith('/api/goals')
    expect(get).not.toHaveBeenCalledWith('/api/goals/user-1')
  })
})
