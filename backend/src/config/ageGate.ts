/**
 * Who may use the app. GrowAgentAI is for people of 16 or over; a person of 16 or 17 must state that their parents or
 * guardians authorize the use. (Peru's age of majority is 18. The 16 to 19, 20 to 30 and 31+ groups used to adapt the
 * coach's tone are a separate matter and live elsewhere.)
 *
 * The age is declared by the person, so this is a first measure and a record, not a verification.
 */
export const MIN_AGE = 16;
export const ADULT_AGE = 18;
export const MAX_AGE = 120;

export type AgeRefusal = { code: 'AGE_INVALID' | 'AGE_BELOW_MINIMUM' };
export type AgeAccepted = { age: number; needsParentalConsent: boolean };
/** Either accepted (has `age`) or refused (has `code`); tell them apart with `'code' in result`. */
export type AgeCheck = AgeAccepted | AgeRefusal;

/** A whole number given as a number or as a string of digits; anything else is not an age. */
export function parseAge(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value === 'string' && /^\d{1,3}$/.test(value.trim())) return parseInt(value.trim(), 10);
  return null;
}

export function checkAge(value: unknown): AgeCheck {
  const age = parseAge(value);
  if (age === null || age < 0 || age > MAX_AGE) return { code: 'AGE_INVALID' };
  if (age < MIN_AGE) return { code: 'AGE_BELOW_MINIMUM' };
  return { age, needsParentalConsent: age < ADULT_AGE };
}

/** The statement is only valid as a boolean `true`: no truthy strings or numbers. */
export function isParentalConsentGiven(value: unknown): boolean {
  return value === true;
}
