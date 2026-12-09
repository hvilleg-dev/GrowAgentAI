import { parseApiRateLimits, DEFAULT_API_RATE_LIMITS, isSafetyMessage } from '@/middleware/apiRateLimit';
import type { Request } from 'express';

describe('parseApiRateLimits', () => {
  it('uses the defaults when nothing is configured', () => {
    expect(parseApiRateLimits({})).toEqual(DEFAULT_API_RATE_LIMITS);
  });

  it('has sensible defaults: chat is the tightest budget and every budget is positive', () => {
    const d = DEFAULT_API_RATE_LIMITS;
    expect(d.chatPerMinute).toBeLessThan(d.userPerMinute);
    expect(d.userPerMinute).toBeLessThan(d.ipPerMinute);
    for (const value of Object.values(d)) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('allows 60 chat messages per user per day by default (fair use), and the limit stays configurable', () => {
    expect(DEFAULT_API_RATE_LIMITS.chatPerDay).toBe(60);
    expect(parseApiRateLimits({}).chatPerDay).toBe(60);
    expect(parseApiRateLimits({ CHAT_MAX_PER_DAY: '120' }).chatPerDay).toBe(120);
    expect(parseApiRateLimits({ CHAT_MAX_PER_DAY: '20' }).chatPerDay).toBe(20);
  });

  it('reads each limit from its environment variable', () => {
    const limits = parseApiRateLimits({
      RATE_LIMIT_IP_PER_MINUTE: '500',
      RATE_LIMIT_USER_PER_MINUTE: '60',
      CHAT_MAX_PER_MINUTE: '4',
      CHAT_MAX_PER_DAY: '50'
    });
    expect(limits).toEqual({ ipPerMinute: 500, userPerMinute: 60, chatPerMinute: 4, chatPerDay: 50 });
  });

  it.each(['abc', '0', '-5', '1.5', '', ' ', 'NaN', 'Infinity', '1e3'])(
    'ignores the invalid value %j and keeps the default (a typo must not switch protection off)',
    value => {
      expect(parseApiRateLimits({ CHAT_MAX_PER_DAY: value }).chatPerDay).toBe(DEFAULT_API_RATE_LIMITS.chatPerDay);
    }
  );

  it('lets a caller override single limits', () => {
    expect(parseApiRateLimits({ CHAT_MAX_PER_MINUTE: '3' }, { chatPerDay: 7 })).toEqual({
      ...DEFAULT_API_RATE_LIMITS,
      chatPerMinute: 3,
      chatPerDay: 7
    });
  });
});

describe('isSafetyMessage (the chat budgets do not count safety messages)', () => {
  const req = (message: unknown) => ({ body: { message } }) as unknown as Request;

  it.each([['quiero morir'], ['me voy a matar esta noche'], ['I want to kill myself'], ['me quiero matar']])('is true for the explicit risk phrase %p', text => {
    expect(isSafetyMessage(req(text))).toBe(true);
  });

  it.each([
    ['Quiero ordenar mis finanzas'],
    ['Estoy estresado por el trabajo'],
    ['me voy a matar estudiando para el examen'],
    ['quiero acabar con todo'], // idiom-prone: needs the classifier, so it is counted like any other message
    ['']
  ])('is false for %p', text => {
    expect(isSafetyMessage(req(text))).toBe(false);
  });

  it('is false for a missing or non-text message and for a missing body', () => {
    expect(isSafetyMessage(req(undefined))).toBe(false);
    expect(isSafetyMessage(req(42))).toBe(false);
    expect(isSafetyMessage(req({ toString: () => 'quiero morir' }))).toBe(false);
    expect(isSafetyMessage({} as Request)).toBe(false);
  });

  it('handles a huge body quickly (only the first 5000 characters are looked at)', () => {
    const started = Date.now();
    expect(isSafetyMessage(req('a '.repeat(500_000)))).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
