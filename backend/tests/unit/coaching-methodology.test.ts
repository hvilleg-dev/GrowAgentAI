import { CoachingPhase, GROWStage, getCoachingPhase, getCoachingPhaseStep, getLegacyStageForPhase } from '@/types/coaching';
import { parseCoachingState } from '@/services/CoachingStateParser';

describe('Simplified five-step coaching model', () => {
  it('maps all persisted legacy stages to one of the five user-facing phases', () => {
    expect(getCoachingPhase(GROWStage.GOAL)).toBe(CoachingPhase.FOCUS);
    expect(getCoachingPhase(GROWStage.REALITY)).toBe(CoachingPhase.EXPLORE);
    expect(getCoachingPhase(GROWStage.OPTIONS)).toBe(CoachingPhase.OPTIONS);
    expect(getCoachingPhase(GROWStage.WILL)).toBe(CoachingPhase.ACTION);
    expect(getCoachingPhase(GROWStage.ACTION_PLAN)).toBe(CoachingPhase.ACTION);
    expect(getCoachingPhase(GROWStage.REFLECTION)).toBe(CoachingPhase.REVIEW);
    expect(getCoachingPhase(GROWStage.WRAP_UP)).toBe(CoachingPhase.REVIEW);
  });

  it('maps the five phases back to existing database enum values', () => {
    expect(getLegacyStageForPhase(CoachingPhase.FOCUS)).toBe(GROWStage.GOAL);
    expect(getLegacyStageForPhase(CoachingPhase.EXPLORE)).toBe(GROWStage.REALITY);
    expect(getLegacyStageForPhase(CoachingPhase.OPTIONS)).toBe(GROWStage.OPTIONS);
    expect(getLegacyStageForPhase(CoachingPhase.ACTION)).toBe(GROWStage.WILL);
    expect(getLegacyStageForPhase(CoachingPhase.REVIEW)).toBe(GROWStage.WRAP_UP);
  });

  it('returns a one-based step number', () => {
    expect(getCoachingPhaseStep(CoachingPhase.FOCUS)).toBe(1);
    expect(getCoachingPhaseStep(CoachingPhase.REVIEW)).toBe(5);
  });

  it('extracts and strips valid private state metadata', () => {
    const parsed = parseCoachingState('¿Qué opciones ves?\n<GROW_STATE>{"phase":"OPTIONS"}</GROW_STATE>');
    expect(parsed.content).toBe('¿Qué opciones ves?');
    expect(parsed.phase).toBe(CoachingPhase.OPTIONS);
    expect(parsed.markerPresent).toBe(true);
    expect(parsed.markerValid).toBe(true);
  });

  it('strips malformed private metadata without failing the conversation', () => {
    const parsed = parseCoachingState('Seguimos paso a paso.\n<GROW_STATE>{oops}</GROW_STATE>');
    expect(parsed.content).toBe('Seguimos paso a paso.');
    expect(parsed.phase).toBeUndefined();
    expect(parsed.markerPresent).toBe(true);
    expect(parsed.markerValid).toBe(false);
  });

  it('treats the unreplaced pipe-separated literal as an invalid marker', () => {
    const parsed = parseCoachingState('Hola.\n<GROW_STATE>{"phase":"FOCUS|EXPLORE|OPTIONS|ACTION|REVIEW"}</GROW_STATE>');
    expect(parsed.content).toBe('Hola.');
    expect(parsed.phase).toBeUndefined();
    expect(parsed.markerValid).toBe(false);
  });

  it('keeps content unchanged when no marker is present', () => {
    expect(parseCoachingState('Una pregunta abierta.')).toEqual({
      content: 'Una pregunta abierta.',
      markerPresent: false,
      markerValid: false
    });
  });
});
