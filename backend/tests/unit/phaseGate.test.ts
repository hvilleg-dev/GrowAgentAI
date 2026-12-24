import { gatePhase } from '@/services/coaching/phaseGate';
import { CoachingPhase } from '@/types/coaching';

const { FOCUS, EXPLORE, OPTIONS, ACTION, REVIEW } = CoachingPhase;
const base = { current: FOCUS, proposed: EXPLORE, personMessages: ['Quiero decidir si cambio de trabajo, ¿sabes?'], distress: false };

describe('phase gate', () => {
  it('moves forward with a quote of the person, whatever the accents, case or punctuation', () => {
    expect(gatePhase({ ...base, evidence: 'QUIERO decidir si cambio de trabajo sabes' })).toEqual({ phase: EXPLORE, reason: 'forward' });
  });

  it('can skip steps when there is a quote', () => {
    expect(gatePhase({ ...base, proposed: ACTION, evidence: 'cambio de trabajo' }).phase).toBe(ACTION);
  });

  it.each([
    [undefined, 'no_evidence'],
    ['', 'no_evidence'],
    ['¿…?', 'no_evidence'],
    ['a', 'no_evidence'],
    ['quiero renunciar mañana', 'evidence_not_found'],
    ['cid', 'evidence_not_found']
  ])('stays when the quote is %p', (evidence, reason) => {
    expect(gatePhase({ ...base, evidence })).toEqual({ phase: FOCUS, reason });
  });

  it('does not join two messages into one quote', () => {
    const result = gatePhase({ ...base, personMessages: ['hablaré con', 'mi jefa'], evidence: 'hablaré con mi jefa' });
    expect(result.reason).toBe('evidence_not_found');
  });

  it('never moves forward in distress, but can go back', () => {
    expect(gatePhase({ ...base, evidence: 'cambio de trabajo', distress: true })).toEqual({ phase: FOCUS, reason: 'distress' });
    expect(gatePhase({ ...base, current: ACTION, proposed: EXPLORE, distress: true })).toEqual({ phase: EXPLORE, reason: 'back' });
  });

  it('goes back without a quote and stays without a proposal', () => {
    expect(gatePhase({ ...base, current: REVIEW, proposed: FOCUS })).toEqual({ phase: FOCUS, reason: 'back' });
    expect(gatePhase({ ...base, current: OPTIONS, proposed: undefined })).toEqual({ phase: OPTIONS, reason: 'stay' });
  });
});
