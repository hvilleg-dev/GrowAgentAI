import { describe, it, expect } from 'vitest'
import { ADULT_AGE, MAX_AGE, MIN_AGE, ageErrorKeyFromCode, ageProblem, needsParentalConsent, parseAge } from '../ageGate'

describe('age rules (the same numbers as the server)', () => {
  it('are 16, 18 and 120', () => {
    expect([MIN_AGE, ADULT_AGE, MAX_AGE]).toEqual([16, 18, 120])
  })

  it('parseAge reads whole numbers only', () => {
    expect(parseAge('30')).toBe(30)
    expect(parseAge(' 30 ')).toBe(30)
    expect(parseAge(30)).toBe(30)
    for (const bad of ['', 'abc', '25.5', 25.5, '-3', '1000', null, undefined]) expect(parseAge(bad)).toBeNull()
  })

  it('needsParentalConsent is true at 16 and 17 only', () => {
    expect([15, 16, 17, 18, 30].map(needsParentalConsent)).toEqual([false, true, true, false, false])
    expect(needsParentalConsent(null)).toBe(false)
  })

  it('ageProblem tells what stops the form', () => {
    expect(ageProblem('', false)).toBe('age.invalid')
    expect(ageProblem('121', false)).toBe('age.invalid')
    expect(ageProblem('15', true)).toBe('age.belowMinimum')
    expect(ageProblem('16', false)).toBe('age.parentalConsentRequired')
    expect(ageProblem('17', true)).toBeNull()
    expect(ageProblem('18', false)).toBeNull()
  })

  it('maps the server codes to message keys, and nothing else', () => {
    expect(ageErrorKeyFromCode('AGE_INVALID')).toBe('age.invalid')
    expect(ageErrorKeyFromCode('AGE_BELOW_MINIMUM')).toBe('age.belowMinimum')
    expect(ageErrorKeyFromCode('PARENTAL_CONSENT_REQUIRED')).toBe('age.parentalConsentRequired')
    expect(ageErrorKeyFromCode('SOMETHING_ELSE')).toBeUndefined()
    expect(ageErrorKeyFromCode(undefined)).toBeUndefined()
  })
})
