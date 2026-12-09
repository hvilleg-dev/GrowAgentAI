import { describe, it, expect } from 'vitest'
import { MAX_CHAT_MESSAGE_LENGTH, LENGTH_HINT_FROM, describeSendError, formatWait } from '../chatLimits'

const axiosError = (status: number, data?: unknown) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data } })

describe('chat limits', () => {
  it('uses the same 5000 character cap as the server and warns a little before it', () => {
    expect(MAX_CHAT_MESSAGE_LENGTH).toBe(5000)
    expect(LENGTH_HINT_FROM).toBeLessThan(MAX_CHAT_MESSAGE_LENGTH)
    expect(LENGTH_HINT_FROM).toBeGreaterThan(MAX_CHAT_MESSAGE_LENGTH / 2)
  })
})

describe('describeSendError', () => {
  it('reads how long to wait from the body of a 429 (the Retry-After header is hidden from the browser by CORS)', () => {
    expect(describeSendError(axiosError(429, { code: 'RATE_LIMIT_ERROR', retryAfter: 42 }))).toEqual({ kind: 'rate-limited', retryAfterSeconds: 42 })
  })

  it('rounds a fractional wait up and accepts a numeric string', () => {
    expect(describeSendError(axiosError(429, { retryAfter: 12.2 }))).toEqual({ kind: 'rate-limited', retryAfterSeconds: 13 })
    expect(describeSendError(axiosError(429, { retryAfter: '30' }))).toEqual({ kind: 'rate-limited', retryAfterSeconds: 30 })
  })

  it.each([[undefined], [null], [0], [-5], ['abc'], [NaN], [Infinity]])('falls back to 60 seconds when the 429 carries %j', retryAfter => {
    expect(describeSendError(axiosError(429, { retryAfter }))).toEqual({ kind: 'rate-limited', retryAfterSeconds: 60 })
  })

  it('still recognises a 429 without a body', () => {
    expect(describeSendError(axiosError(429))).toEqual({ kind: 'rate-limited', retryAfterSeconds: 60 })
  })

  it('recognises the server rejecting the message itself', () => {
    expect(describeSendError(axiosError(400, { code: 'VALIDATION_ERROR' }))).toEqual({ kind: 'too-long' })
  })

  it.each([
    [axiosError(400, { error: 'Missing required fields' })],
    [axiosError(500, { code: 'INTERNAL_ERROR' })],
    [axiosError(409, { code: 'SESSION_CLOSED' })],
    [new Error('Session ended. Create a new session to continue.')],
    [null],
    [undefined],
    ['boom'],
  ])('treats everything else as a generic failure (%j)', error => {
    expect(describeSendError(error)).toEqual({ kind: 'generic' })
  })
})

describe('formatWait', () => {
  it.each([
    [1, 'es', '1 segundo'],
    [45, 'es', '45 segundos'],
    [45, 'en', '45 seconds'],
    [89, 'es', '89 segundos'],
    [90, 'es', '2 minutos'],
    [600, 'en', '10 minutes'],
    [3600, 'es', '60 minutos'],
    [86399, 'es', '24 horas'],
    [10800, 'en', '3 hours'],
  ])('%d s in %s reads "%s"', (seconds, language, expected) => {
    expect(formatWait(seconds, language).replace(/\u00a0/g, ' ')).toBe(expected)
  })

  it('never says 0 and never throws on an unknown language tag', () => {
    expect(formatWait(0.2, 'es').replace(/\u00a0/g, ' ')).toBe('1 segundo')
    expect(() => formatWait(30, 'not a language')).not.toThrow()
  })
})
