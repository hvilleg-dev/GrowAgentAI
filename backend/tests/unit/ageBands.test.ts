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

  it('is only a hint: it says not to assume anything from the age', () => {
    expect(ageGuidance(25, 'es')).toContain('no supongas nada');
    expect(ageGuidance(25, 'en')).toContain('do not assume anything');
  });

  it('keeps the topics of each band apart', () => {
    expect(ageGuidance(18, 'es')).toMatch(/estudios, vocación/);
    expect(ageGuidance(25, 'es')).toMatch(/primer empleo/);
    expect(ageGuidance(40, 'es')).toMatch(/trayectoria/);
    expect(ageGuidance(18, 'es')).not.toMatch(/deudas/);
  });
});
