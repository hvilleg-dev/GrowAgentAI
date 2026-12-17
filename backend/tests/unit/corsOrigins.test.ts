import { allowedCorsOrigins } from '@/config/cors';

describe('allowedCorsOrigins', () => {
  const env = (values: Record<string, string | undefined>): NodeJS.ProcessEnv => values as NodeJS.ProcessEnv;

  it('in production only the deployed web origins are allowed, never localhost', () => {
    const origins = allowedCorsOrigins(env({ NODE_ENV: 'production' }));
    expect(origins).toEqual(['https://growagentai.vercel.app', 'https://growagentai.solucionesvirtuales.net']);
    expect(origins.some(o => o.includes('localhost'))).toBe(false);
  });

  it('in development and test the local servers are allowed too', () => {
    for (const NODE_ENV of ['development', 'test', undefined]) {
      expect(allowedCorsOrigins(env({ NODE_ENV }))).toEqual(
        expect.arrayContaining(['http://localhost:3000', 'http://localhost:5173', 'https://growagentai.vercel.app'])
      );
    }
  });

  it('CORS_ORIGIN adds one origin in any environment, and an empty value adds nothing', () => {
    expect(allowedCorsOrigins(env({ NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.org' }))).toContain('https://app.example.org');
    expect(allowedCorsOrigins(env({ NODE_ENV: 'production', CORS_ORIGIN: '' }))).toHaveLength(2);
  });
});
