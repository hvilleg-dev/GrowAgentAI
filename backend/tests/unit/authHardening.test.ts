import jwt from 'jsonwebtoken';
import {
  assertAuthConfig,
  generateToken,
  generateTwoFactorToken,
  verifyToken,
  verifyTwoFactorToken
} from '@/middleware/auth.middleware';
import { parseTrustProxy } from '@/createApp';
import { hashPassword, verifyPassword, isPasswordHashed, burnPasswordCheck } from '@/utils/password';
import { createRateLimiter, resetRateLimiters } from '@/middleware/rateLimit';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const stored = await hashPassword('correct horse');
    expect(isPasswordHashed(stored)).toBe(true);
    expect((await verifyPassword('correct horse', stored)).valid).toBe(true);
    expect((await verifyPassword('wrong horse', stored)).valid).toBe(false);
  });

  it('does not ask for a rehash when parameters are current', async () => {
    const stored = await hashPassword('pw');
    expect(await verifyPassword('pw', stored)).toEqual({ valid: true, needsRehash: false });
  });

  it('flags hashes with weaker parameters for upgrade', async () => {
    const stored = await hashPassword('pw');
    const [, , r, p, salt, hash] = stored.split('$');
    // Same salt/hash but declared with a lower cost: the derived key will differ, so craft a real weak one.
    const { scryptSync } = await import('crypto');
    const weakKey = scryptSync('pw', Buffer.from(salt, 'base64'), 64, { N: 1024, r: Number(r), p: Number(p) });
    const weak = `scrypt$1024$${r}$${p}$${salt}$${weakKey.toString('base64')}`;
    expect(hash).toBeDefined();
    expect(await verifyPassword('pw', weak)).toEqual({ valid: true, needsRehash: true });
  });

  it('treats a value without the prefix as legacy plain text', async () => {
    expect(await verifyPassword('abc', 'abc')).toEqual({ valid: true, needsRehash: true });
    expect(await verifyPassword('abd', 'abc')).toEqual({ valid: false, needsRehash: false });
  });

  it('never validates empty or malformed stored values', async () => {
    expect((await verifyPassword('x', '')).valid).toBe(false);
    expect((await verifyPassword('x', null)).valid).toBe(false);
    expect((await verifyPassword('x', 'scrypt$bad')).valid).toBe(false);
    expect((await verifyPassword('x', 'scrypt$a$b$c$d$e')).valid).toBe(false);
  });

  it('burnPasswordCheck resolves without throwing', async () => {
    await expect(burnPasswordCheck('anything')).resolves.toBeUndefined();
  });
});

describe('JWT configuration', () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  const withEnv = (NODE_ENV?: string, JWT_SECRET?: string) => ({ NODE_ENV, JWT_SECRET }) as NodeJS.ProcessEnv;
  const STRONG = 'x'.repeat(32);

  it('allows the built-in development secret only for an explicit development or test environment', () => {
    expect(() => assertAuthConfig(withEnv('development'))).not.toThrow();
    expect(() => assertAuthConfig(withEnv('test'))).not.toThrow();
  });

  it('refuses to run in production without a strong secret', () => {
    expect(() => assertAuthConfig(withEnv('production', undefined))).toThrow(/JWT_SECRET/);
    expect(() => assertAuthConfig(withEnv('production', ''))).toThrow(/JWT_SECRET/);
    expect(() => assertAuthConfig(withEnv('production', 'short'))).toThrow(/JWT_SECRET/);
    expect(() => assertAuthConfig(withEnv('production', 'dev-secret-key-change-in-production'))).toThrow(/JWT_SECRET/);
    expect(() => assertAuthConfig(withEnv('production', STRONG))).not.toThrow();
  });

  it.each([undefined, '', 'prod', 'Production', 'staging', 'Development', ' development', 'testing'])(
    'treats NODE_ENV=%p as production: a weak or missing secret is refused, a strong one is accepted',
    nodeEnv => {
      expect(() => assertAuthConfig(withEnv(nodeEnv, undefined))).toThrow(/JWT_SECRET/);
      expect(() => assertAuthConfig(withEnv(nodeEnv, 'dev-secret-key-change-in-production'))).toThrow(/JWT_SECRET/);
      expect(() => assertAuthConfig(withEnv(nodeEnv, 'short'))).toThrow(/JWT_SECRET/);
      expect(() => assertAuthConfig(withEnv(nodeEnv, STRONG))).not.toThrow();
    }
  );

  it('the startup error names the problem and the environment values that are allowed to skip the check', () => {
    expect(() => assertAuthConfig(withEnv(undefined, undefined))).toThrow(/NODE_ENV is not set.*"development".*"test"/s);
    expect(() => assertAuthConfig(withEnv('prod', undefined))).toThrow(/NODE_ENV is "prod"/);
    expect(() => assertAuthConfig(withEnv('prod', undefined))).not.toThrow(/dev-secret-key/);
  });

  it('refuses to sign tokens when NODE_ENV is unset and no secret is configured', () => {
    delete process.env.NODE_ENV;
    delete process.env.JWT_SECRET;
    expect(() => generateToken('u', 'u@test.local')).toThrow(/JWT_SECRET/);
    expect(() => generateTwoFactorToken('u', 'u@test.local')).toThrow(/JWT_SECRET/);
  });

  it('refuses to sign tokens in production with the public fallback secret', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    expect(() => generateToken('u', 'u@test.local')).toThrow(/JWT_SECRET/);
  });
});

describe('token purposes', () => {
  it('a session token verifies as a session and not as a 2FA token', () => {
    const session = generateToken('u1', 'u1@test.local');
    expect(verifyToken(session)).toEqual({ userId: 'u1', email: 'u1@test.local' });
    expect(() => verifyTwoFactorToken(session)).toThrow();
  });

  it('a 2FA token verifies as 2FA and is refused as a session', () => {
    const temp = generateTwoFactorToken('u1', 'u1@test.local');
    expect(verifyTwoFactorToken(temp)).toMatchObject({ userId: 'u1', email: 'u1@test.local' });
    expect(() => verifyToken(temp)).toThrow();
  });

  it('a 2FA token carries a unique id and its expiry; a session token carries no id', () => {
    const first = verifyTwoFactorToken(generateTwoFactorToken('u1', 'u1@test.local'));
    const second = verifyTwoFactorToken(generateTwoFactorToken('u1', 'u1@test.local'));
    expect(first.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.jti).not.toBe(first.jti);
    expect(first.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(jwt.decode(generateToken('u1', 'u1@test.local'))).not.toHaveProperty('jti');
  });

  it('a signed 2FA token without a unique id is refused', () => {
    const noId = jwt.sign({ userId: 'u1', email: 'u1@test.local', purpose: '2fa' }, process.env.JWT_SECRET || 'dev-secret-key-change-in-production', { expiresIn: '5m' });
    expect(() => verifyTwoFactorToken(noId)).toThrow(/identifier/);
  });

  it('the 2FA token lives for minutes, not a day', () => {
    const { exp, iat } = jwt.decode(generateTwoFactorToken('u1', 'e@test.local')) as { exp: number; iat: number };
    expect(exp - iat).toBeLessThanOrEqual(5 * 60);
  });
});

describe('parseTrustProxy', () => {
  it.each([
    [undefined, 'loopback'],
    ['true', true],
    ['false', false],
    ['1', 1],
    ['2', 2],
    ['10.0.0.0/8', '10.0.0.0/8']
  ])('%s -> %p', (input, expected) => {
    expect(parseTrustProxy(input as string | undefined)).toBe(expected);
  });
});

describe('createRateLimiter', () => {
  const run = (limiter: ReturnType<typeof createRateLimiter>, status = 401) =>
    new Promise<{ error?: any; headers: Record<string, string> }>(resolve => {
      const headers: Record<string, string> = {};
      const listeners: Record<string, () => void> = {};
      const res: any = {
        statusCode: status,
        setHeader: (k: string, v: string) => (headers[k] = v),
        on: (event: string, cb: () => void) => (listeners[event] = cb)
      };
      limiter({ body: {}, ip: '1.1.1.1' } as any, res, (error?: any) => {
        listeners.finish?.();
        resolve({ error, headers });
      });
    });

  afterEach(() => resetRateLimiters());

  it('blocks after max counted failures and sets Retry-After', async () => {
    const limiter = createRateLimiter({ name: 't1', windowMs: 60_000, max: 2, key: () => 'k' });
    expect((await run(limiter)).error).toBeUndefined();
    expect((await run(limiter)).error).toBeUndefined();
    const blocked = await run(limiter);
    expect(blocked.error?.statusCode).toBe(429);
    expect(Number(blocked.headers['Retry-After'])).toBeGreaterThan(0);
  });

  it('gives back the attempt when the request succeeds', async () => {
    const limiter = createRateLimiter({ name: 't2', windowMs: 60_000, max: 1, key: () => 'k' });
    for (let i = 0; i < 5; i++) {
      expect((await run(limiter, 200)).error).toBeUndefined();
    }
  });

  it('opens a new window after windowMs', async () => {
    let now = 1_000;
    const limiter = createRateLimiter({ name: 't3', windowMs: 1_000, max: 1, key: () => 'k', now: () => now });
    expect((await run(limiter)).error).toBeUndefined();
    expect((await run(limiter)).error?.statusCode).toBe(429);
    now += 1_001;
    expect((await run(limiter)).error).toBeUndefined();
  });
});
