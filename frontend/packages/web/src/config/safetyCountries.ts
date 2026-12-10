/**
 * Countries that have validated help resources on the server (backend/config/safety_resources.json).
 * The registration form and Settings offer exactly these plus "other"; picking "other" stores nothing and the
 * server then shows the international directory. Numbers are never kept here: the server sends them.
 * `config/__tests__/safetyCountries.test.ts` fails when this list and the server file drift apart.
 */
export const SAFETY_COUNTRIES = ['PE', 'MX', 'CL', 'ES', 'US'] as const

export type SafetyCountry = (typeof SAFETY_COUNTRIES)[number]

export function isSafetyCountry(value: unknown): value is SafetyCountry {
  return typeof value === 'string' && (SAFETY_COUNTRIES as readonly string[]).includes(value)
}
