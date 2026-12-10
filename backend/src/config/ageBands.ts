/**
 * Age bands used only to adapt the coach's tone and the topics it brings up. They are NOT the legal thresholds (those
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
    teen:
      'persona joven (16 a 19 años). Respeta su autonomía y háblale de igual a igual, sin tono de padre, profesor ni autoridad. Temas frecuentes: estudios, vocación, primeras decisiones y relaciones. Frases cortas y concretas, sin jerga corporativa. Ante decisiones importantes, anímala a conversarlas también con alguien de confianza.',
    young:
      'joven adulta (20 a 30 años). Temas frecuentes: paso de los estudios al trabajo, primer empleo o cambio de empleo, dinero y deudas, independencia, pareja y propósito. Tono cercano y práctico, sin jerga corporativa ni paternalismo; invítala a probar pasos pequeños.',
    adult:
      'persona adulta (31 años o más). Temas frecuentes: trayectoria, responsabilidades laborales y familiares, cambios de rumbo y equilibrio. Tono respetuoso y directo; reconoce su experiencia y pregunta qué ha probado antes de proponer.'
  },
  en: {
    teen:
      'a young person (16 to 19). Respect their autonomy and talk as an equal, not as a parent, teacher or authority. Common topics: studies, vocation, first decisions and relationships. Short, concrete sentences, no corporate jargon. For important decisions, encourage them to talk it over with someone they trust too.',
    young:
      'a young adult (20 to 30). Common topics: moving from studies to work, a first job or a change of job, money and debt, independence, relationships and purpose. Close, practical tone, no corporate jargon or paternalism; invite them to try small steps.',
    adult:
      'an adult (31 or over). Common topics: career path, work and family responsibilities, changes of direction and balance. Respectful, direct tone; acknowledge their experience and ask what they have already tried before proposing.'
  }
};

/** One line for the coach's context, or '' when the age is unknown or under 16. Only a hint about tone: it says not to assume anything from the age. */
export function ageGuidance(age: number | null | undefined, language: string): string {
  const band = ageBand(age);
  if (!band) return '';
  if (language === 'en') {
    return `- Age group: ${GUIDANCE.en[band]} This is only a hint about tone and topics: do not assume anything about their life from their age, follow what they tell you.`;
  }
  return `- Grupo de edad: ${GUIDANCE.es[band]} Es solo una guía de tono y temas: no supongas nada de su vida por su edad, sigue lo que la persona cuente.`;
}
