import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import ChatSendError from '../ChatSendError'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'es' },
  }),
}))

const axiosError = (status: number, data?: unknown) => ({ isAxiosError: true, response: { status, data } })
const message = () => screen.getByRole('alert').textContent

describe('ChatSendError', () => {
  it('tells the user to slow down and for how long when a minute budget is spent', () => {
    render(<ChatSendError error={axiosError(429, { code: 'RATE_LIMIT_ERROR', retryAfter: 40 })} />)
    expect(message()).toContain('chat.rateLimited')
    expect(message()).toContain('40 segundos')
  })

  it('says the limit was reached when the wait is long (the daily budget)', () => {
    render(<ChatSendError error={axiosError(429, { code: 'RATE_LIMIT_ERROR', retryAfter: 7200 })} />)
    expect(message()).toContain('chat.limitReached')
    expect(message()).toContain('2 horas')
  })

  it('explains the cap when the server rejects the message', () => {
    render(<ChatSendError error={axiosError(400, { code: 'VALIDATION_ERROR' })} />)
    expect(message()).toContain('chat.messageTooLong')
    expect(message()).toContain('"max":5000')
  })

  it('keeps the generic text for any other failure', () => {
    render(<ChatSendError error={new Error('network')} />)
    expect(message()).toBe('chat.errorSending')
  })
})
