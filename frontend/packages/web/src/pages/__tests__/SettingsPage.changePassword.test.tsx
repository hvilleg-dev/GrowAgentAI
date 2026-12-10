import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import authReducer from '@/store/slices/authSlice'
import uiReducer from '@/store/slices/uiSlice'
import { apiClient } from '@/services/apiClient'
import SettingsPage from '../SettingsPage'

vi.mock('@/services/apiClient', () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'es', changeLanguage: vi.fn() } }),
}))

const mockedClient = apiClient as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> }

function renderPage() {
  const store = configureStore({
    reducer: { auth: authReducer, ui: uiReducer },
    preloadedState: {
      auth: { user: { id: 'user-1', email: 'a@b.c', name: 'A' }, token: 't', loading: false, error: null },
    } as any,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <SettingsPage />
      </QueryClientProvider>
    </Provider>,
  )
}

/** Opens the change-password form and fills it in. */
async function fillPasswordForm(current: string, next: string) {
  renderPage()
  fireEvent.click(await screen.findByText('profile.changePassword'))
  fireEvent.change(screen.getByPlaceholderText('profile.currentPassword'), { target: { value: current } })
  fireEvent.change(screen.getByPlaceholderText('profile.newPassword'), { target: { value: next } })
  fireEvent.change(screen.getByPlaceholderText('profile.confirmPassword'), { target: { value: next } })
  fireEvent.click(screen.getByRole('button', { name: 'profile.updatePassword' }))
}

describe('SettingsPage: changing the password', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockedClient.get.mockResolvedValue({ data: { twoFactorEnabled: false } })
  })

  it('sends the current and the new password', async () => {
    mockedClient.post.mockResolvedValue({ data: { message: 'Password changed successfully' } })
    await fillPasswordForm('old-password', 'new-password-1')

    await waitFor(() => expect(mockedClient.post).toHaveBeenCalledTimes(1))
    expect(mockedClient.post).toHaveBeenCalledWith('/api/auth/change-password', {
      userId: 'user-1',
      currentPassword: 'old-password',
      newPassword: 'new-password-1',
    })
  })

  it('says the current password is wrong (not the raw HTTP error) when the server answers 401', async () => {
    mockedClient.post.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 401'), { response: { status: 401, data: { error: 'Current password is incorrect' } } }),
    )
    await fillPasswordForm('wrong-password', 'new-password-1')

    expect(await screen.findByText(/profile\.currentPasswordWrong/)).toBeInTheDocument()
    expect(screen.queryByText(/status code 401/)).not.toBeInTheDocument()
  })

  it('keeps the generic message for other errors', async () => {
    mockedClient.post.mockRejectedValue(Object.assign(new Error('Network Error'), { response: undefined }))
    await fillPasswordForm('old-password', 'new-password-1')

    expect(await screen.findByText(/Network Error/)).toBeInTheDocument()
    expect(screen.queryByText(/profile\.currentPasswordWrong/)).not.toBeInTheDocument()
  })
})
