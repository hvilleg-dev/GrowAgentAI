/**
 * Time zone assumed for each country a person can choose, to know what day "today" is for them. Countries with
 * several zones use the most populated or central one: only the calendar date is taken from it.
 */
const TIME_ZONES: Record<string, string> = {
  AR: 'America/Argentina/Buenos_Aires',
  BO: 'America/La_Paz',
  BR: 'America/Sao_Paulo',
  CL: 'America/Santiago',
  CO: 'America/Bogota',
  CR: 'America/Costa_Rica',
  CU: 'America/Havana',
  DO: 'America/Santo_Domingo',
  EC: 'America/Guayaquil',
  ES: 'Europe/Madrid',
  GT: 'America/Guatemala',
  HN: 'America/Tegucigalpa',
  MX: 'America/Mexico_City',
  NI: 'America/Managua',
  PA: 'America/Panama',
  PE: 'America/Lima',
  PR: 'America/Puerto_Rico',
  PY: 'America/Asuncion',
  SV: 'America/El_Salvador',
  US: 'America/Chicago',
  UY: 'America/Montevideo',
  VE: 'America/Caracas'
};

/** Used when the person gave no country, or one that is not listed. */
export const DEFAULT_TIME_ZONE = 'America/Lima';

export function timeZoneForCountry(country: string | null | undefined): string {
  return (country && TIME_ZONES[country.toUpperCase()]) || DEFAULT_TIME_ZONE;
}

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function dateInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const part = (type: string): string => parts.find(p => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
