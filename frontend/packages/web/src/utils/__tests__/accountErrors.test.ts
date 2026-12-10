import { describe, it, expect } from 'vitest'
import { accountActionErrorKey } from '../accountErrors'

const failure = (status: number, code?: string) => ({ response: { status, data: code ? { code } : {} } })

describe('accountActionErrorKey', () => {
  it('says to wait when the download limit is reached', () => {
    expect(accountActionErrorKey(failure(429), 'export')).toBe('profile.exportTooSoon')
  })

  it('says too many attempts when deleting hits the limit', () => {
    expect(accountActionErrorKey(failure(429), 'delete')).toBe('profile.deleteAccountTooManyAttempts')
  })

  it('tells which credential was refused', () => {
    expect(accountActionErrorKey(failure(401, 'INVALID_PASSWORD'), 'delete')).toBe('profile.disable2FAWrongPassword')
    expect(accountActionErrorKey(failure(401, 'INVALID_2FA_CODE'), 'delete')).toBe('profile.disable2FAWrongCode')
  })

  it('falls back to the generic message of each action', () => {
    expect(accountActionErrorKey(failure(500), 'export')).toBe('profile.exportFailed')
    expect(accountActionErrorKey(failure(500), 'delete')).toBe('profile.deleteAccountFailed')
    expect(accountActionErrorKey(new Error('Network Error'), 'delete')).toBe('profile.deleteAccountFailed')
    expect(accountActionErrorKey(null, 'export')).toBe('profile.exportFailed')
  })
})
