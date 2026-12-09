import { describe, it, expect } from 'vitest'
import es from '../es/translation.json'
import en from '../en/translation.json'

// Every key the disable-2FA form and its error messages use, in both languages.
const keys = [
  'disable2FATitle',
  'disable2FAIntro',
  'twoFactorCode',
  'disable2FAConfirm',
  'disable2FADisabling',
  'disable2FAWrongPassword',
  'disable2FAWrongCode',
  'disable2FATooManyAttempts',
  'disable2FAFailed',
]

describe.each([
  ['es', es],
  ['en', en],
])('%s translation of the disable-2FA flow', (_language, translation) => {
  it.each(keys)('has profile.%s', (key) => {
    const text = (translation as any).profile?.[key]
    expect(typeof text).toBe('string')
    expect(text.length).toBeGreaterThan(5)
  })
})

describe('the two languages differ', () => {
  it.each(keys)('profile.%s is translated, not copied', (key) => {
    expect((es as any).profile[key]).not.toBe((en as any).profile[key])
  })
})
