import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { MemoryRouter } from 'react-router-dom'
import authReducer from '@/store/slices/authSlice'
import { apiClient } from '@/services/apiClient'
import RegisterPage from '../RegisterPage'

vi.mock('@/services/apiClient', () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'es' },
  }),
}))

const post = vi.mocked(apiClient.post)

function renderPage() {
  const store = configureStore({ reducer: { auth: authReducer } })
  return render(
    <Provider store={store}>
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    </Provider>,
  )
}

function fillRequiredFields() {
  fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Ana Prueba' } })
  fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'ana@example.com' } })
  const passwords = screen.getAllByPlaceholderText('••••••••')
  fireEvent.change(passwords[0], { target: { value: 'correct-horse-battery' } })
  fireEvent.change(passwords[1], { target: { value: 'correct-horse-battery' } })
  fireEvent.change(screen.getByPlaceholderText('age.placeholder'), { target: { value: '30' } })
}

describe('RegisterPage country field', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    post.mockResolvedValue({ data: { token: 'tok', user: { id: 'u1', email: 'ana@example.com', name: 'Ana Prueba' } } })
  })

  it('offers the countries with validated help resources plus "other", with "other" selected', () => {
    renderPage()

    const select = screen.getByLabelText(/country\.label/) as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'PE', 'MX', 'CL', 'ES', 'US'])
    expect(select.value).toBe('')
    expect(select.options[0].textContent).toBe('country.other')
  })

  it('is optional: registering without choosing a country sends none', async () => {
    renderPage()
    fillRequiredFields()
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    const [url, body] = post.mock.calls[0]
    expect(url).toBe('/api/auth/register')
    expect(body).toEqual({ email: 'ana@example.com', password: 'correct-horse-battery', name: 'Ana Prueba', edad: 30 })
    expect(body).not.toHaveProperty('pais')
  })

  it('sends the chosen country as pais', async () => {
    renderPage()
    fillRequiredFields()
    fireEvent.change(screen.getByLabelText(/country\.label/), { target: { value: 'PE' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({ pais: 'PE', name: 'Ana Prueba' })
  })

  it('does not send a country after going back to "other"', async () => {
    renderPage()
    fillRequiredFields()
    const select = screen.getByLabelText(/country\.label/)
    fireEvent.change(select, { target: { value: 'MX' } })
    fireEvent.change(select, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).not.toHaveProperty('pais')
  })
})

describe('RegisterPage age and the authorization of the parents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    post.mockResolvedValue({ data: { token: 'tok', user: { id: 'u1', email: 'ana@example.com', name: 'Ana Prueba', edad: 30 } } })
  })

  const setAge = (value: string) => fireEvent.change(screen.getByPlaceholderText('age.placeholder'), { target: { value } })
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

  it('asks for the age and does not register without it', async () => {
    renderPage()
    fillRequiredFields()
    setAge('')
    submit()

    expect(await screen.findByTestId('register-age-error')).toHaveTextContent('age.invalid')
    expect(post).not.toHaveBeenCalled()
  })

  it.each(['15', '13', '0'])('does not register at %s and says the app is for 16 or over', async (age) => {
    renderPage()
    fillRequiredFields()
    setAge(age)
    submit()

    expect(await screen.findByTestId('register-age-error')).toHaveTextContent('age.belowMinimum')
    expect(post).not.toHaveBeenCalled()
  })

  it('rejects an age that is not a whole number or is absurd', async () => {
    renderPage()
    fillRequiredFields()
    setAge('250')
    submit()

    expect(await screen.findByTestId('register-age-error')).toHaveTextContent('age.invalid')
    expect(post).not.toHaveBeenCalled()
  })

  it('shows the authorization of the parents only at 16 and 17', () => {
    renderPage()
    expect(screen.queryByTestId('register-parental-consent')).not.toBeInTheDocument()
    setAge('16')
    expect(screen.getByTestId('register-parental-consent')).toBeInTheDocument()
    setAge('17')
    expect(screen.getByTestId('register-parental-consent')).toBeInTheDocument()
    setAge('18')
    expect(screen.queryByTestId('register-parental-consent')).not.toBeInTheDocument()
    setAge('31')
    expect(screen.queryByTestId('register-parental-consent')).not.toBeInTheDocument()
  })

  it('at 17 it does not register until the authorization is ticked', async () => {
    renderPage()
    fillRequiredFields()
    setAge('17')
    submit()

    expect(await screen.findByTestId('register-age-error')).toHaveTextContent('age.parentalConsentRequired')
    expect(post).not.toHaveBeenCalled()
  })

  it('at 17 with the authorization ticked it sends the age and the statement', async () => {
    renderPage()
    fillRequiredFields()
    setAge('17')
    fireEvent.click(screen.getByTestId('register-parental-consent'))
    submit()

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({ edad: 17, parentalConsent: true })
  })

  it('an adult sends the age and no statement, even if they had ticked the box before correcting the age', async () => {
    renderPage()
    fillRequiredFields()
    setAge('17')
    fireEvent.click(screen.getByTestId('register-parental-consent'))
    setAge('22')
    submit()

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({ edad: 22 })
    expect(post.mock.calls[0][1]).not.toHaveProperty('parentalConsent')
  })

  it('shows the age message when the server refuses the age', async () => {
    post.mockRejectedValue(Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: 'Minimum age is 16', code: 'AGE_BELOW_MINIMUM' } } }))
    renderPage()
    fillRequiredFields()
    submit()

    expect(await screen.findByTestId('register-age-error')).toHaveTextContent('age.belowMinimum')
    expect(screen.queryByText(/Registration failed/)).not.toBeInTheDocument()
  })
})
