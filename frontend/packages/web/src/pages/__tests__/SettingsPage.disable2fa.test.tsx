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

/** Opens the 2FA modal of an account that has 2FA enabled and starts the disable flow. */
async function openDisableForm() {
  renderPage()
  fireEvent.click(await screen.findByText('✓ Enabled'))
  fireEvent.click(await screen.findByRole('button', { name: 'profile.disable2FA' }))
  return {
    password: screen.getByPlaceholderText('profile.currentPassword'),
    code: screen.getByLabelText('profile.twoFactorCode'),
    submit: screen.getByRole('button', { name: 'profile.disable2FAConfirm' }),
  }
}

describe('SettingsPage: disabling two-factor authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockedClient.get.mockResolvedValue({ data: { twoFactorEnabled: true } })
  })

  it('does not call the API until the password and code are confirmed', async () => {
    const { submit } = await openDisableForm()
    expect(submit).toBeDisabled()
    expect(mockedClient.post).not.toHaveBeenCalled()
  })

  it('sends the current password and the code, and closes the modal on success', async () => {
    mockedClient.post.mockResolvedValue({ data: { message: '2FA disabled' } })
    const { password, code, submit } = await openDisableForm()

    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.change(code, { target: { value: '123456' } })
    fireEvent.click(submit)

    await waitFor(() => expect(mockedClient.post).toHaveBeenCalledTimes(1))
    expect(mockedClient.post).toHaveBeenCalledWith('/api/auth/disable-2fa', { currentPassword: 'my-password', code: '123456' })
    await waitFor(() => expect(screen.queryByText('profile.twoFactorAuthTitle')).not.toBeInTheDocument())
    expect(screen.getByText('profile.addExtraLayerSecurity')).toBeInTheDocument()
  })

  it.each([
    ['a wrong password', 401, 'INVALID_PASSWORD', 'profile.disable2FAWrongPassword'],
    ['a wrong code', 401, 'INVALID_2FA_CODE', 'profile.disable2FAWrongCode'],
    ['too many attempts', 429, 'RATE_LIMITED', 'profile.disable2FATooManyAttempts'],
    ['a server error', 500, undefined, 'profile.disable2FAFailed'],
  ])('keeps 2FA enabled and explains %s', async (_label, status, code, messageKey) => {
    mockedClient.post.mockRejectedValue({ response: { status, data: code ? { code } : {} } })
    const { password, code: codeInput, submit } = await openDisableForm()

    fireEvent.change(password, { target: { value: 'my-password' } })
    fireEvent.change(codeInput, { target: { value: '123456' } })
    fireEvent.click(submit)

    expect(await screen.findByRole('alert')).toHaveTextContent(messageKey)
    expect(screen.getByText('profile.twoFactorAuthTitle')).toBeInTheDocument()
    expect(screen.getByText('✓ Enabled')).toBeInTheDocument()
  })

  it('cancel returns to the enabled state without calling the API', async () => {
    await openDisableForm()
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(screen.getByRole('button', { name: 'profile.disable2FA' })).toBeInTheDocument()
    expect(mockedClient.post).not.toHaveBeenCalled()
  })
})
