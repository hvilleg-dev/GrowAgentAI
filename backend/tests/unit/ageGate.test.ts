import { ADULT_AGE, MAX_AGE, MIN_AGE, checkAge, isParentalConsentGiven, parseAge } from '@/config/ageGate';

describe('age rules', () => {
  it('the thresholds are 16 (minimum), 18 (majority) and 120 (upper bound)', () => {
    expect([MIN_AGE, ADULT_AGE, MAX_AGE]).toEqual([16, 18, 120]);
  });

  describe('parseAge', () => {
    it.each([
      [30, 30],
      ['30', 30],
      [' 30 ', 30],
      [0, 0]
    ])('reads %p as %p', (input, expected) => expect(parseAge(input)).toBe(expected));

    it.each([[undefined], [null], [''], ['abc'], ['3o'], [25.5], ['25.5'], ['-3'], [NaN], [true], [{}], ['1000']])('%p is not an age', input =>
      expect(parseAge(input)).toBeNull()
    );
  });

  describe('checkAge', () => {
    it('refuses a missing or malformed age', () => {
      for (const value of [undefined, null, '', 'abc', 25.5, -1, 121, 999]) {
        expect(checkAge(value)).toEqual({ code: 'AGE_INVALID' });
      }
    });

    it('refuses under 16', () => {
      for (const value of [0, 5, 13, 15, '15']) {
        expect(checkAge(value)).toEqual({ code: 'AGE_BELOW_MINIMUM' });
      }
    });

    it('lets 16 and 17 in, but needing the parents\' authorization', () => {
      expect(checkAge(16)).toEqual({ age: 16, needsParentalConsent: true });
      expect(checkAge('17')).toEqual({ age: 17, needsParentalConsent: true });
    });

    it('lets 18 and over in without it, up to 120', () => {
      expect(checkAge(18)).toEqual({ age: 18, needsParentalConsent: false });
      expect(checkAge(120)).toEqual({ age: 120, needsParentalConsent: false });
    });
  });

  it('only a boolean true counts as the authorization', () => {
    expect(isParentalConsentGiven(true)).toBe(true);
    for (const value of ['true', 1, 'yes', {}, [], null, undefined, false]) expect(isParentalConsentGiven(value)).toBe(false);
  });
});
