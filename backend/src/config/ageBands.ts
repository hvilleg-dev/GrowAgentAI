/**
 * Age bands: a REFERENCE for the register of the coach's language, nothing more. The person brings their topics and leads the conversation; the coach plays its role (listen, ask, reflect) and never steers the subject by age. They are NOT the legal thresholds (those
 * are in ageGate.ts: minimum 16, parents' authorization at 16 and 17).
 *
 *   teen   16 to 19
 *   young  20 to 30
 *   adult  31 and over
 *
 * An age that is missing or under 16 (accounts created before the minimum age) belongs to no band: no guidance is given.
 */
export type AgeBand = 'teen' | 'young' | 'adult';

export function ageBand(age: number | null | undefined): AgeBand | null {
  if (typeof age !== 'number' || !Number.isInteger(age) || age < 16) return null;
  if (age <= 19) return 'teen';
  if (age <= 30) return 'young';
  return 'adult';
}

const GUIDANCE: Record<'es' | 'en', Record<AgeBand, string>> = {
  es: {
    teen: 'persona joven (16 a 19 años). Lenguaje sencillo y directo, trato de igual a igual, sin sermones ni tono de autoridad; frases cortas.',
    young: 'persona joven adulta (20 a 30 años). Tono cercano y práctico, sin jerga corporativa ni paternalismo.',
    adult: 'persona adulta (31 años o más). Tono respetuoso y directo; reconoce su experiencia.'
  },
  en: {
    teen: 'a young person (16 to 19). Plain, direct language, as an equal, with no sermons or authority tone; short sentences.',
    young: 'a young adult (20 to 30). Close, practical tone, no corporate jargon or paternalism.',
    adult: 'an adult (31 or over). Respectful, direct tone; acknowledge their experience.'
  }
};

/**
 * One line for the coach's context, or '' when the age is unknown or under 16. It is only a reference for the register of
 * the language: it names no topics and says the person brings their subjects and leads the conversation.
 */
export function ageGuidance(age: number | null | undefined, language: string): string {
  const band = ageBand(age);
  if (!band) return '';
  if (language === 'en') {
    return `- Age group (a reference for your register only): ${GUIDANCE.en[band]} The person brings their own topics and leads the conversation; do your role as coach and do not steer the subject or assume anything about their life from their age.`;
  }
  return `- Grupo de edad (solo una referencia para tu registro): ${GUIDANCE.es[band]} La persona trae sus propios temas y lleva la conversación; haz tu papel de coach y no dirijas el tema ni supongas nada de su vida por su edad.`;
}
