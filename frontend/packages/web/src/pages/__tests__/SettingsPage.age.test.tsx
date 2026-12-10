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

const client = apiClient as unknown as { get: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> }

function renderPage(user: Record<string, unknown>) {
  const store = configureStore({
    reducer: { auth: authReducer, ui: uiReducer },
    preloadedState: { auth: { user: { id: 'user-1', email: 'a@b.c', name: 'A', genero: 'f', ...user }, token: 't', loading: false, error: null } } as any,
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

const ageInput = () => screen.getByPlaceholderText('profile.enterAge') as HTMLInputElement
const save = () => fireEvent.click(screen.getByRole('button', { name: 'profile.saveCoachingProfile' }))

describe('SettingsPage: age in the coaching profile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    client.get.mockResolvedValue({ data: { twoFactorEnabled: false } })
    client.put.mockResolvedValue({ data: { message: 'Profile updated' } })
  })

  it('does not offer ages under 16', async () => {
    renderPage({ edad: 30 })
    expect(await screen.findByPlaceholderText('profile.enterAge')).toHaveAttribute('min', '16')
  })

  it('does not save an age under 16 and says why', async () => {
    renderPage({ edad: 30 })
    fireEvent.change(await screen.findByPlaceholderText('profile.enterAge'), { target: { value: '14' } })
    save()

    expect(await screen.findByText('age.belowMinimum')).toBeInTheDocument()
    expect(client.put).not.toHaveBeenCalled()
  })

  it('asks for the parents\' authorization when the age changes to 16 or 17, and sends it', async () => {
    renderPage({ edad: 30 })
    fireEvent.change(await screen.findByPlaceholderText('profile.enterAge'), { target: { value: '17' } })
    save()
    expect(await screen.findByText('age.parentalConsentRequired')).toBeInTheDocument()
    expect(client.put).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('profile-parental-consent'))
    save()
    await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
    expect(client.put.mock.calls[0][1]).toMatchObject({ edad: 17, parentalConsent: true })
  })

  it('does not ask again when the stored age is already 17', async () => {
    renderPage({ edad: 17 })
    await screen.findByPlaceholderText('profile.enterAge')
    expect(screen.queryByTestId('profile-parental-consent')).not.toBeInTheDocument()
    save()

    await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
    expect(client.put.mock.calls[0][1]).not.toHaveProperty('parentalConsent')
  })

  it('lets an account made before the rule save other changes with its same age, even under 16', async () => {
    renderPage({ edad: 13 })
    await screen.findByPlaceholderText('profile.enterAge')
    expect(ageInput().value).toBe('13')
    save()

    await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
    expect(client.put.mock.calls[0][1]).toMatchObject({ edad: 13 })
  })

  it('shows the server\'s age message instead of the raw HTTP error', async () => {
    client.put.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: 'x', code: 'AGE_BELOW_MINIMUM' } } }),
    )
    renderPage({ edad: 30 })
    await screen.findByPlaceholderText('profile.enterAge')
    fireEvent.change(ageInput(), { target: { value: '40' } })
    save()

    expect(await screen.findByText('age.belowMinimum')).toBeInTheDocument()
    expect(screen.queryByText(/status code 400/)).not.toBeInTheDocument()
  })
})
