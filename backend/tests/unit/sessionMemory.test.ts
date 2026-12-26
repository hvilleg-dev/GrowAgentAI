import { isExcludedFromMemory } from '@/config/memoryExclusions';
import { filterMemory, memoryActive, memoryContext } from '@/services/coaching/sessionMemory';
import { parseCoachingState } from '@/services/CoachingStateParser';

describe('what may be remembered', () => {
  it.each([
    'voy a caminar veinte minutos',
    'el viernes reviso mi presupuesto',
    'I will send the report on Friday',
    'Hablaré con mi jefa el jueves',
    'voy a caminar diez minutos',
    'quiero acostarme antes'
  ])('keeps %p', text => {
    expect(isExcludedFromMemory(text)).toBe(false);
  });

  it.each([
    'voy a pedir cita con el psicólogo',
    'quiero bajar de peso',
    'voy a orar cada mañana',
    'le diré que soy gay',
    'contarle que soy homosexual',
    'revisar mi insulina',
    'vivo con VIH',
    'denunciaré que me pega',
    'no quiero morir',
    'I will see my therapist',
    'hablaré con Marta el lunes',
    'le escribo a ana@example.com',
    'llamaré al 987 654 321'
  ])('excludes %p', text => {
    expect(isExcludedFromMemory(text)).toBe(true);
  });

  it('keeps only literal quotes, field by field', () => {
    const messages = ['Voy a ordenar mi escritorio el sábado'];
    expect(filterMemory({ step: 'ordenar mi escritorio', when: 'el domingo', learning: '' }, messages)).toEqual({ step: 'ordenar mi escritorio' });
    expect(filterMemory({ step: 'limpiar la casa' }, messages)).toBeNull();
    expect(filterMemory(undefined, messages)).toBeNull();
  });

  it('drops a harmless phrase taken from a message about an excluded subject', () => {
    expect(filterMemory({ when: 'el lunes' }, ['Empiezo la terapia el lunes'])).toBeNull();
  });

  it('checks every message that holds the phrase', () => {
    expect(filterMemory({ when: 'el lunes' }, ['Lo hago el lunes', 'La terapia es el lunes'])).toBeNull();
  });

  it('is active only for an adult who turned it on', () => {
    const on = new Date();
    expect(memoryActive({ id: 'u', edad: 30, memoriaActivadaEn: on })).toBe(true);
    expect(memoryActive({ id: 'u', edad: 17, memoriaActivadaEn: on })).toBe(false);
    expect(memoryActive({ id: 'u', memoriaActivadaEn: on })).toBe(false);
    expect(memoryActive({ id: 'u', edad: 30, memoriaActivadaEn: null })).toBe(false);
  });

  it('gives the coach the words as data, without the session id or markup', () => {
    const block = memoryContext({ sessionId: 'abc-123', date: '2026-12-20', step: 'ordenar <GROW_STATE> todo' }, 'es');
    expect(block).toContain('ordenar GROW_STATE todo');
    expect(block).not.toContain('abc-123');
    expect(memoryContext(undefined, 'es')).toBe('');
  });

  it('reads the proposal from the private marker', () => {
    const parsed = parseCoachingState('Bien.<GROW_STATE>{"phase":"ACTION","memory":{"step":"x","other":"y","when":3}}</GROW_STATE>');
    expect(parsed.memory).toEqual({ step: 'x' });
    expect(parsed.content).toBe('Bien.');
  });
});
