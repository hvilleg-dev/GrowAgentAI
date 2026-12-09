import { describe, it, expect } from 'vitest'
import { disableTwoFactorErrorKey } from '../twoFactorErrors'

const failure = (status: number, code?: string) => ({ response: { status, data: code ? { code } : {} } })

describe('disableTwoFactorErrorKey', () => {
  it('names the wrong password', () => {
    expect(disableTwoFactorErrorKey(failure(401, 'INVALID_PASSWORD'))).toBe('profile.disable2FAWrongPassword')
  })

  it('names the wrong code', () => {
    expect(disableTwoFactorErrorKey(failure(401, 'INVALID_2FA_CODE'))).toBe('profile.disable2FAWrongCode')
  })

  it('recognises the attempt limit', () => {
    expect(disableTwoFactorErrorKey(failure(429))).toBe('profile.disable2FATooManyAttempts')
  })

  it.each([
    ['another API error', failure(400, 'REAUTH_REQUIRED')],
    ['a server error', failure(500)],
    ['a network error without a response', new Error('Network Error')],
    ['null', null],
    ['undefined', undefined],
  ])('falls back to the generic message for %s', (_label, error) => {
    expect(disableTwoFactorErrorKey(error)).toBe('profile.disable2FAFailed')
  })
})
