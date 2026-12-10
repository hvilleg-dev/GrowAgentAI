/**
 * Who may use the app: people of 16 or over. At 16 or 17 the person must state that their parents or guardians
 * authorize the use (the age of majority is 18). The server enforces the same rules; this only saves a round trip and
 * lets the form explain them. Keep the numbers in step with backend/src/config/ageGate.ts.
 */
export const MIN_AGE = 16
export const ADULT_AGE = 18
export const MAX_AGE = 120

/** A whole number typed as digits (up to 3), or null. */
export function parseAge(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null
  if (typeof value === 'string' && /^\d{1,3}$/.test(value.trim())) return parseInt(value.trim(), 10)
  return null
}

/** True for 16 and 17, the ages that need the parents' authorization. */
export function needsParentalConsent(age: number | null): boolean {
  return age !== null && age >= MIN_AGE && age < ADULT_AGE
}

export type AgeErrorKey = 'age.invalid' | 'age.belowMinimum' | 'age.parentalConsentRequired'

/** The message to show for an age (and the authorization) that cannot be sent, or null when it can. */
export function ageProblem(value: unknown, parentalConsent: boolean): AgeErrorKey | null {
  const age = parseAge(value)
  if (age === null || age > MAX_AGE) return 'age.invalid'
  if (age < MIN_AGE) return 'age.belowMinimum'
  if (needsParentalConsent(age) && !parentalConsent) return 'age.parentalConsentRequired'
  return null
}

const SERVER_CODES: Record<string, AgeErrorKey> = {
  AGE_INVALID: 'age.invalid',
  AGE_BELOW_MINIMUM: 'age.belowMinimum',
  PARENTAL_CONSENT_REQUIRED: 'age.parentalConsentRequired',
}

/** Maps a `code` from the server to a message key (undefined when it is not an age code). */
export function ageErrorKeyFromCode(code: unknown): AgeErrorKey | undefined {
  return typeof code === 'string' ? SERVER_CODES[code] : undefined
}
