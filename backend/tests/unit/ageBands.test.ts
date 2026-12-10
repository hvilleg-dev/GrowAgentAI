import { ageBand, ageGuidance } from '@/config/ageBands';

describe('age bands (tone only)', () => {
  it.each([
    [16, 'teen'],
    [17, 'teen'],
    [19, 'teen'],
    [20, 'young'],
    [25, 'young'],
    [30, 'young'],
    [31, 'adult'],
    [65, 'adult'],
    [120, 'adult']
  ])('age %p is %p', (age, band) => expect(ageBand(age)).toBe(band));

  it.each([[undefined], [null], [0], [13], [15], [25.5], [NaN]])('age %p belongs to no band', age => {
    expect(ageBand(age as number)).toBeNull();
    expect(ageGuidance(age as number, 'es')).toBe('');
  });

  it('gives different guidance to each band, in each language', () => {
    for (const language of ['es', 'en']) {
      const lines = [16, 25, 40].map(age => ageGuidance(age, language));
      expect(new Set(lines).size).toBe(3);
      lines.forEach(line => expect(line.startsWith('- ')).toBe(true));
    }
    expect(ageGuidance(17, 'es')).toContain('Grupo de edad');
    expect(ageGuidance(17, 'en')).toContain('Age group');
  });

  it('is only a reference: the person leads, the coach does its role and does not steer by age', () => {
    for (const age of [17, 25, 40]) {
      expect(ageGuidance(age, 'es')).toContain('solo una referencia');
      expect(ageGuidance(age, 'es')).toContain('La persona trae sus propios temas y lleva la conversación');
      expect(ageGuidance(age, 'es')).toContain('no dirijas el tema');
      expect(ageGuidance(age, 'en')).toContain('reference for your register only');
      expect(ageGuidance(age, 'en')).toContain('leads the conversation');
      expect(ageGuidance(age, 'en')).toContain('do not steer the subject');
    }
  });

  it('names no topics at all: only the register of the language', () => {
    for (const age of [17, 25, 40]) {
      for (const language of ['es', 'en']) {
        expect(ageGuidance(age, language)).not.toMatch(/estudios|vocaci|empleo|dinero|deuda|pareja|familia|studies|vocation|job|money|debt|relationship|family|career|trayectoria/i);
      }
    }
  });
});
