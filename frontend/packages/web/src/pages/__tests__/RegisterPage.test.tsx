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
    expect(body).toEqual({ email: 'ana@example.com', password: 'correct-horse-battery', name: 'Ana Prueba' })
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
