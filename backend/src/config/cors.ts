/** Origins that may call the API from a browser. The local development servers are allowed only outside production. */
export function allowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const development = env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://localhost:5173'];
  return [
    ...development,
    'https://growagentai.vercel.app',
    'https://growagentai.solucionesvirtuales.net',
    env.CORS_ORIGIN
  ].filter((origin): origin is string => Boolean(origin));
}
