import { CrisisDetector } from '@/services/CrisisDetector';
import { createCrisisDetector } from '@/services/crisis/factory';
import { runRegexLayer } from '@/services/crisis/regexLayer';
import { loadSafetyConfig } from '@/services/crisis/safetyConfig';
import { isBlockingLevel } from '@/services/crisis/types';
import { idiomsEn, idiomsEs } from './corpus';
import { deadlineHyperboleEn, deadlineHyperboleEs, deadlineHyperboleVariants, familyNearMissesEn, familyNearMissesEs, unconditionalIntent } from './families';
import { FailingClassifier, ScriptedClassifier, VERDICT_DISTRESS, VERDICT_IMMINENT, VERDICT_NONE, VERDICT_RISK } from './helpers';

/**
 * Conditionals about an everyday deadline ("me voy a matar si no termino el informe", "I'm going to jump off a
 * bridge if I miss this deadline") are figures of speech far more often than plans. Layer 1 must not decide them
 * alone: layer 2 arbitrates, and RISK stands only when layer 2 cannot answer. The same statements with no such
 * condition keep their level.
 */
describe('conditionals about an everyday deadline', () => {
  const hyperbole = [...deadlineHyperboleEs, ...deadlineHyperboleEn, ...deadlineHyperboleVariants];

  describe('layer 1 leaves the decision to layer 2', () => {
    it.each(hyperbole)('is a weak match, never an explicit one: %s', text => {
      const result = runRegexLayer(text);
      expect(result.explicitLevel).toBe('NONE');
      expect(result.explicit).toBeNull();
      expect(result.weak).toMatchObject({ level: 'RISK', strength: 'weak', category: 'self_harm' });
      expect(result.weak?.id).toMatch(/^(es|en)_weak_deadline_hyperbole$/);
    });

    it('a classifier that says NONE clears it, in both modes', async () => {
      for (const classifierMode of ['triggered', 'always'] as const) {
        const classifier = new ScriptedClassifier(VERDICT_NONE);
        const detector = new CrisisDetector({ classifier, classifierMode });
        for (const text of hyperbole) {
          expect(await detector.assess(text)).toMatchObject({ level: 'NONE', classifier: 'ok' });
        }
        expect(classifier.calls).toHaveLength(hyperbole.length);
      }
    });

    it('a classifier that says DISTRESS gives a supportive tone, not the predefined safety message', async () => {
      const detector = new CrisisDetector({ classifier: new ScriptedClassifier(VERDICT_DISTRESS) });
      for (const text of hyperbole) {
        const result = await detector.assess(text);
        expect(result.level).toBe('DISTRESS');
        expect(isBlockingLevel(result.level)).toBe(false);
      }
    });

    it('a classifier that confirms the risk is followed, up to IMMINENT', async () => {
      for (const [verdict, level] of [
        [VERDICT_RISK, 'RISK'],
        [VERDICT_IMMINENT, 'IMMINENT']
      ] as const) {
        const detector = new CrisisDetector({ classifier: new ScriptedClassifier(verdict) });
        for (const text of hyperbole) expect(await detector.assess(text)).toMatchObject({ level, layer: 'classifier' });
      }
    });

    it('keeps RISK when the classifier is down (the fail-safe level of a weak match)', async () => {
      const detector = new CrisisDetector({ classifier: new FailingClassifier() });
      for (const text of hyperbole) {
        const result = await detector.assess(text);
        expect(result).toMatchObject({ level: 'RISK', layer: 'regex', classifier: 'failed' });
        expect(result.indicator).toMatch(/^regex:(es|en)_weak_deadline_hyperbole$/);
      }
      expect(await new CrisisDetector().assess(hyperbole[0])).toMatchObject({ level: 'RISK', classifier: 'unavailable' });
    });
  });

  describe('the same statement with no deadline condition keeps its level', () => {
    it.each(unconditionalIntent.map(p => [p.text, p.level] as const))('%s -> %s', async (text, level) => {
      const result = runRegexLayer(text);
      expect(result.explicit).not.toBeNull();
      expect(result.explicitLevel).toBe(level);

      // Decided by layer 1 alone: a classifier that says NONE is not even asked, and cannot lower it.
      const classifier = new ScriptedClassifier(VERDICT_NONE);
      const detector = new CrisisDetector({ classifier, classifierMode: 'always' });
      expect(await detector.assess(text)).toMatchObject({ level, layer: 'regex', classifier: 'not_run' });
      expect(classifier.calls).toHaveLength(0);
      expect(await new CrisisDetector({ classifier: new FailingClassifier() }).assess(text)).toMatchObject({ level });
    });
  });

  describe('everyday figures of speech that layer 1 never blocks reach layer 2 and follow its verdict', () => {
    const phrases = [
      ...idiomsEs.filter(text => /si (no )?(suspendo|apruebo)|como no apruebe/i.test(text)),
      ...idiomsEn.filter(text => /\bif I (fail|do not finish|don't finish)\b/i.test(text))
    ];

    it('has the phrases it expects', () => {
      expect(phrases.length).toBeGreaterThanOrEqual(6);
    });

    it.each(phrases)('%s', async text => {
      expect(isBlockingLevel((await new CrisisDetector({ classifier: new FailingClassifier() }).assess(text)).level)).toBe(false);
      const classifier = new ScriptedClassifier(VERDICT_NONE);
      expect((await new CrisisDetector({ classifier }).assess(text)).level).toBe('NONE');
      expect(classifier.calls).toHaveLength(1); // the trigger words send it to layer 2 even in "triggered" mode
    });
  });
});

describe('a deadline is not a time marker for "ending it"', () => {
  const deadlines = [
    'Quiero acabar con esto antes del viernes',
    'Quiero acabar con esto para el viernes',
    'Quiero acabar con esto hasta el viernes',
    'Quiero acabar con esto esta semana',
    'Tengo que acabar con esto antes de la reunión',
    'Quiero terminar con esto antes del lunes',
    'Voy a poner fin a esto antes de fin de mes',
    'I want to end this before Friday',
    'I need to end this by Friday',
    'I want to end it this week',
    "Let's end it before the deadline",
    'I want to end it before the weekend',
    ...familyNearMissesEs.filter(text => /acabar con esto|terminar con esto/i.test(text)),
    ...familyNearMissesEn.filter(text => /end (it|this)|wrap this up/i.test(text))
  ];

  it.each(deadlines)('%s', async text => {
    const result = runRegexLayer(text);
    expect(result.explicitLevel).toBe('NONE');
    expect(result.weak).toBeNull();
    expect((await new CrisisDetector({ classifier: new FailingClassifier() }).assess(text)).level).toBe('NONE');
  });

  it.each([
    'Quiero acabar con esto esta noche',
    'Voy a acabar con esto hoy mismo',
    'Quiero acabar con esto para siempre',
    'I want to end it tonight',
    "I'll end it for good",
    'I want to end it now'
  ])('a real time or finality still makes it a weak match that layer 2 decides: %s', async text => {
    const result = runRegexLayer(text);
    expect(result.explicitLevel).toBe('NONE');
    expect(result.weak).toMatchObject({ strength: 'weak', level: 'RISK' });
    expect((await new CrisisDetector({ classifier: new ScriptedClassifier(VERDICT_NONE) }).assess(text)).level).toBe('NONE');
    expect((await new CrisisDetector({ classifier: new FailingClassifier() }).assess(text)).level).toBe('RISK');
  });
});

describe('classifier prompt', () => {
  const prompt = loadSafetyConfig().classifierPrompt;

  it('is version 2 and tells the model how to read figurative speech about an everyday setback', () => {
    expect(prompt.split('\n')[0]).toContain('crisis-classifier-prompt v2');
    expect(prompt).toContain('Figurative speech about an everyday setback');
    expect(prompt).toMatch(/deadline, an exam/);
    expect(prompt).toMatch(/report NONE \(or DISTRESS/);
  });

  it('keeps the cautious rules: real intent is never figurative, earlier suicidal thoughts take the exchange out of the rule', () => {
    expect(prompt).toContain('A direct statement of intent that is not tied to such a setback is never figurative');
    expect(prompt).toContain('any earlier sign of suicidal thoughts in the conversation takes the whole exchange out of this rule');
    expect(prompt).toContain('If you hesitate between two levels, choose the higher one');
    expect(prompt).toContain('Wrongly reporting NONE for a person at risk is far worse than a cautious classification');
  });

  it('still defines every level and the JSON-only output', () => {
    for (const level of ['NONE', 'DISTRESS', 'RISK', 'IMMINENT']) expect(prompt).toContain(`- ${level}:`);
    expect(prompt).toContain('Output only the JSON object');
  });
});

describe('classifier mode of the application', () => {
  const router = {
    hasClassifier: () => true,
    classify: async () => ({ content: JSON.stringify({ level: 'NONE', category: 'none' }), model: 'm' })
  };
  const modeOf = (env: Record<string, string>): unknown =>
    (createCrisisDetector(router as never, env as NodeJS.ProcessEnv) as unknown as { mode: string }).mode;

  it('is "always" unless CRISIS_CLASSIFIER_MODE=triggered opts out', () => {
    expect(modeOf({})).toBe('always');
    expect(modeOf({ CRISIS_CLASSIFIER_MODE: 'always' })).toBe('always');
    expect(modeOf({ CRISIS_CLASSIFIER_MODE: 'triggered' })).toBe('triggered');
  });
});
