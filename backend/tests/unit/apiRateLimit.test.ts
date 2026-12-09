import { parseApiRateLimits, DEFAULT_API_RATE_LIMITS } from '@/middleware/apiRateLimit';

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
