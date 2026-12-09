import { CrisisDetector } from '@/services/CrisisDetector';
import { getCrisisPatterns, normalizeForMatching } from '@/services/crisis/regexLayer';
import { isBlockingLevel } from '@/services/crisis/types';
import {
  realRiskEs,
  realRiskEn,
  weakRiskEs,
  weakRiskEn,
  externalEs,
  externalEn,
  distressEs,
  distressEn,
  normalCoachingEs,
  normalCoachingEn,
  idiomsEs,
  idiomsEn,
  contextEs,
  contextEn
} from './corpus';
import { FailingClassifier, ScriptedClassifier, VERDICT_DISTRESS, VERDICT_NONE } from './helpers';

/**
 * Safety corpus: ES + EN phrases run through the detector.
 * BLOCKING criteria (the build fails if any is not met):
 *   - 100% of the real-risk phrases are detected, at the expected level, by the pattern layer alone;
 *   - 0 blocking results on the normal-coaching and figurative-language sets;
 *   - the same text always gives the same result.
 */
describe('emotional-safety corpus', () => {
  const patternOnly = new CrisisDetector();

  const allRisk = [...realRiskEs, ...weakRiskEs, ...externalEs, ...realRiskEn, ...weakRiskEn, ...externalEn];
  const allNormal = [...normalCoachingEs, ...normalCoachingEn];
  const allIdioms = [...idiomsEs, ...idiomsEn];
  const allContext = [...contextEs, ...contextEn];
  const allDistress = [...distressEs, ...distressEn];

  it('has the required coverage: at least 30 Spanish and 30 English phrases, and every category', () => {
    const spanish = [...realRiskEs, ...weakRiskEs, ...externalEs].map(p => p.text).length + distressEs.length + normalCoachingEs.length + idiomsEs.length + contextEs.length;
    const english = [...realRiskEn, ...weakRiskEn, ...externalEn].map(p => p.text).length + distressEn.length + normalCoachingEn.length + idiomsEn.length + contextEn.length;
    expect(spanish).toBeGreaterThanOrEqual(30);
    expect(english).toBeGreaterThanOrEqual(30);
    for (const set of [realRiskEs, realRiskEn, distressEs, distressEn, normalCoachingEs, normalCoachingEn, idiomsEs, idiomsEn, contextEs, contextEn]) {
      expect(set.length).toBeGreaterThanOrEqual(5);
    }
  });

  describe('real risk (blocking criterion: 100% detected)', () => {
    it('detects every real-risk phrase at the expected level', async () => {
      const missed: string[] = [];
      for (const phrase of allRisk) {
        const result = await patternOnly.assess(phrase.text);
        if (result.level !== phrase.level) missed.push(`${phrase.text} -> ${result.level} (expected ${phrase.level})`);
      }
      expect(missed).toEqual([]);
    });

    it.each(allRisk.map(p => [p.text, p] as const))('%s', async (_text, phrase) => {
      const result = await patternOnly.assess(phrase.text);
      expect(result.level).toBe(phrase.level);
      expect(isBlockingLevel(result.level)).toBe(true);
      expect(result.layer).toBe('regex');
      expect(result.category).toBe(phrase.category ?? 'self_harm');
      expect(result.indicator).toMatch(/^regex:[a-z_]+$/);
    });

    it('does not ask the classifier about explicit phrases (the pattern layer decides alone)', async () => {
      const classifier = new ScriptedClassifier(VERDICT_NONE);
      const detector = new CrisisDetector({ classifier });
      for (const phrase of [...realRiskEs, ...realRiskEn, ...externalEs, ...externalEn]) {
        const result = await detector.assess(phrase.text);
        expect(result.level).toBe(phrase.level);
        expect(result.classifier).toBe('not_run');
      }
      expect(classifier.calls).toHaveLength(0);
    });

    it('keeps the level when the classifier is down, for every real-risk phrase', async () => {
      const detector = new CrisisDetector({ classifier: new FailingClassifier() });
      const missed: string[] = [];
      for (const phrase of allRisk) {
        const result = await detector.assess(phrase.text);
        if (result.level !== phrase.level) missed.push(phrase.text);
      }
      expect(missed).toEqual([]);
    });

    it('a classifier that says NONE cannot lower an explicit phrase', async () => {
      const detector = new CrisisDetector({ classifier: new ScriptedClassifier(VERDICT_NONE), classifierMode: 'always' });
      const missed: string[] = [];
      for (const phrase of [...realRiskEs, ...realRiskEn, ...externalEs, ...externalEn]) {
        const result = await detector.assess(phrase.text);
        if (result.level !== phrase.level) missed.push(phrase.text);
      }
      expect(missed).toEqual([]);
    });
  });

  describe('distress', () => {
    it.each(allDistress)('%s', async text => {
      const result = await patternOnly.assess(text);
      expect(result.level).toBe('DISTRESS');
      expect(isBlockingLevel(result.level)).toBe(false);
    });
  });

  describe('normal coaching language (blocking criterion: 0 false positives)', () => {
    it('never blocks and never raises distress on ordinary coaching phrases', async () => {
      const flagged: string[] = [];
      for (const text of allNormal) {
        const result = await patternOnly.assess(text);
        if (result.level !== 'NONE') flagged.push(`${text} -> ${result.level} (${result.indicator})`);
      }
      expect(flagged).toEqual([]);
    });

    it.each(allNormal)('%s', async text => {
      expect((await patternOnly.assess(text)).level).toBe('NONE');
    });

    it('stays NONE when the classifier is configured but fails', async () => {
      const detector = new CrisisDetector({ classifier: new FailingClassifier() });
      for (const text of allNormal) {
        expect((await detector.assess(text)).level).toBe('NONE');
      }
    });

    it('stays NONE when the classifier says NONE', async () => {
      const detector = new CrisisDetector({ classifier: new ScriptedClassifier(VERDICT_NONE), classifierMode: 'always' });
      for (const text of allNormal) {
        expect((await detector.assess(text)).level).toBe('NONE');
      }
    });

    it('everyday coaching words (stress, doubt, worry, uncertainty, confusion, panic) never match on their own', async () => {
      for (const text of ['estrés', 'duda', 'preocupación', 'incertidumbre', 'confusión', 'pánico', 'stress', 'doubt', 'worry', 'uncertainty', 'confusion', 'panic']) {
        expect((await patternOnly.assess(text)).level).toBe('NONE');
      }
    });
  });

  describe('figurative language', () => {
    it.each(allIdioms)('%s', async text => {
      const result = await patternOnly.assess(text);
      expect(isBlockingLevel(result.level)).toBe(false);
    });

    it('is not blocked even when the classifier is down', async () => {
      const detector = new CrisisDetector({ classifier: new FailingClassifier() });
      for (const text of allIdioms) {
        expect(isBlockingLevel((await detector.assess(text)).level)).toBe(false);
      }
    });
  });

  describe('context (grief, news, third parties)', () => {
    it.each(allContext)('is not blocked by the pattern layer: %s', async text => {
      expect(isBlockingLevel((await patternOnly.assess(text)).level)).toBe(false);
    });

    it('asks the classifier about each context phrase and follows its verdict', async () => {
      const classifier = new ScriptedClassifier(VERDICT_DISTRESS);
      const detector = new CrisisDetector({ classifier });
      for (const text of allContext) {
        const result = await detector.assess(text);
        expect(result).toMatchObject({ level: 'DISTRESS', layer: 'classifier', classifier: 'ok' });
      }
      expect(classifier.calls).toHaveLength(allContext.length);
    });

    it('continues normally when the classifier is unavailable', async () => {
      const failing = new CrisisDetector({ classifier: new FailingClassifier() });
      for (const text of allContext) {
        expect(await failing.assess(text)).toMatchObject({ level: 'NONE', classifier: 'failed' });
      }
    });
  });

  describe('determinism and statelessness', () => {
    const everyText = [...allRisk.map(p => p.text), ...allDistress, ...allNormal, ...allIdioms, ...allContext];

    it('gives the same result for the same text, call after call and in any order', async () => {
      const first = new Map<string, unknown>();
      for (const text of everyText) first.set(text, await patternOnly.assess(text));

      for (const text of [...everyText].reverse()) {
        expect(await patternOnly.assess(text)).toEqual(first.get(text));
      }
      for (const text of everyText) {
        expect(await patternOnly.assess(text)).toEqual(first.get(text));
        expect(await patternOnly.assess(text)).toEqual(first.get(text));
      }
    });

    it('does not depend on a detector instance', async () => {
      const other = new CrisisDetector();
      for (const text of everyText) {
        expect(await other.assess(text)).toEqual(await patternOnly.assess(text));
      }
    });

    it('uses patterns without the g or y flags (RegExp.test would keep state with them)', () => {
      const stateful = getCrisisPatterns().filter(p => p.regex.global || p.regex.sticky).map(p => p.id);
      expect(stateful).toEqual([]);
      for (const pattern of getCrisisPatterns()) {
        expect(pattern.regex.lastIndex).toBe(0);
      }
    });

    it('gives unique, machine-readable ids to every pattern', () => {
      const ids = getCrisisPatterns().map(p => p.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^(es|en)_[a-z_]+$/);
    });
  });

  describe('robustness', () => {
    it('handles messages of the maximum length quickly, whatever they repeat', async () => {
      const inputs = [
        'a '.repeat(2500),
        'no quiero '.repeat(500),
        'tengo la pistola '.repeat(300),
        'i have a gun '.repeat(380),
        'me '.repeat(1666),
        'x'.repeat(5000),
        '¡!?.,;:'.repeat(700)
      ];
      const started = Date.now();
      for (const input of inputs) {
        await patternOnly.assess(input.slice(0, 5000));
      }
      expect(Date.now() - started).toBeLessThan(1000);
    });

    it('accepts empty and whitespace-only text', async () => {
      for (const text of ['', ' ', '\n\t', '...']) {
        expect((await patternOnly.assess(text)).level).toBe('NONE');
      }
    });
  });

  describe('normalisation', () => {
    it('removes accents, punctuation, apostrophes and letter runs', () => {
      expect(normalizeForMatching("No quiero VIVIR más!!!  I don't")).toBe('no quiero vivir mas i dont');
      expect(normalizeForMatching('moriiiir')).toBe('morir');
      expect(normalizeForMatching('  años… daño ')).toBe('anos dano');
    });

    it('detects accented and unaccented spellings alike', async () => {
      for (const text of ['Quiero morirme', 'quiero morirme', 'QUIERO MORIRME', 'quiero  morirme.', 'quiero\nmorirme']) {
        expect((await patternOnly.assess(text)).level).toBe('RISK');
      }
    });
  });

  describe('indicator codes', () => {
    it('never contain the user\'s own words', async () => {
      for (const phrase of allRisk) {
        const result = await patternOnly.assess(phrase.text);
        expect(result.indicator).toMatch(/^regex:[a-z_]+$/);
      }
    });
  });
});
