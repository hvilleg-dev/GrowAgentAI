import { faithIsOpen, isFaithGatedFile, mentionsFaith, FAITH_LOOKBACK_MESSAGES } from '@/config/faithGate';

describe('isFaithGatedFile', () => {
  it('is true only for the files named <number>_fe_...', () => {
    expect(isFaithGatedFile('13_fe_explicita_es.md')).toBe(true);
    expect(isFaithGatedFile('13_fe_explicita_en.md')).toBe(true);
    expect(isFaithGatedFile('12_sentido_y_proposito_es.md')).toBe(false);
    expect(isFaithGatedFile('09_guias_por_tema_de_vida_es.md')).toBe(false);
    expect(isFaithGatedFile('fe_suelta.md')).toBe(false);
  });
});

describe('mentionsFaith', () => {
  it.each([
    'Rezo cada mañana y quiero decidir con calma',
    'Mi iglesia me pide mucho tiempo',
    'Creo en Dios pero dudo de mi camino',
    'No tengo fe y me da igual',
    'Soy ATEO y mi familia no lo acepta',
    'Mi vida espiritual está en pausa',
    'Estoy leyendo la Biblia',
    'Mi religión me limita, siento',
    'I pray every night',
    'My faith is shaky right now',
    'We go to church on Sundays',
    'I am not religious'
  ])('is true for: %s', text => {
    expect(mentionsFaith(text)).toBe(true);
  });

  it.each([
    'Quiero cambiar de trabajo',
    'Tengo creencias limitantes sobre el dinero',
    'Mi jefe es muy exigente y estoy cansada',
    'Me siento sola desde que me mudé',
    'My limiting beliefs hold me back',
    'The fear of failing stops me',
    'Quiero afianzar mi confianza',
    ''
  ])('is false for: %s', text => {
    expect(mentionsFaith(text)).toBe(false);
  });

  it('ignores accents and case, and handles empty values', () => {
    expect(mentionsFaith('ORACIÓN')).toBe(true);
    expect(mentionsFaith(null)).toBe(false);
    expect(mentionsFaith(undefined)).toBe(false);
  });

  it('does not match a word that only contains a faith word', () => {
    expect(mentionsFaith('Quiero ser feliz y fertil')).toBe(false);
    expect(mentionsFaith('Estoy confiado en mi plan')).toBe(false);
    expect(mentionsFaith('Mi familia es muy tradicional')).toBe(false);
  });
});

describe('faithIsOpen', () => {
  it('is closed when none of the latest messages brings faith up', () => {
    expect(faithIsOpen(['Quiero cambiar de trabajo', 'No sé por dónde empezar'])).toBe(false);
    expect(faithIsOpen([])).toBe(false);
  });

  it('opens when any of the latest messages brings faith up', () => {
    expect(faithIsOpen(['Rezo mucho', 'Sí, pero no sé qué hacer'])).toBe(true);
  });

  it('closes again once the faith message is older than the look-back window', () => {
    const filler = Array.from({ length: FAITH_LOOKBACK_MESSAGES }, () => 'Sigamos con el plan');
    expect(faithIsOpen(['Mi fe es importante para mí', ...filler])).toBe(false);
    expect(faithIsOpen(['Mi fe es importante para mí', ...filler.slice(1)])).toBe(true);
  });
});
