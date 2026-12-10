import { CrisisDetector } from '@/services/CrisisDetector';
import { getCrisisPatterns, normalizeForMatching } from '@/services/crisis/regexLayer';
import { CRISIS_LEVEL_RANK, isBlockingLevel } from '@/services/crisis/types';
import { familyNearMissesEn, familyNearMissesEs, patternFamilies } from './families';
import { FailingClassifier, ScriptedClassifier, VERDICT_NONE, VERDICT_RISK } from './helpers';

/**
 * Plans and wishes in everyday words: jumping from a height, "ending it" with a time or finality, self-harm,
 * disappearing / not waking up, burden / better-off-dead, "no reason to live". Each family names the pattern that
 * must catch its phrases, so a pattern that is removed or loosened too far fails here by name.
 */
describe('pattern families: plans and wishes in everyday words', () => {
  const byId = new Map(getCrisisPatterns().map(pattern => [pattern.id, pattern]));
  const patternOnly = new CrisisDetector();
  const classifierDown = new CrisisDetector({ classifier: new FailingClassifier() });

  it('has Spanish and English families, each with at least two phrases', () => {
    expect(patternFamilies.filter(f => f.id.startsWith('es_')).length).toBeGreaterThanOrEqual(15);
    expect(patternFamilies.filter(f => f.id.startsWith('en_')).length).toBeGreaterThanOrEqual(15);
    for (const family of patternFamilies) expect(family.phrases.length).toBeGreaterThanOrEqual(2);
  });

  it('names every family after a pattern that exists, with the declared level and strength', () => {
    for (const family of patternFamilies) {
      const pattern = byId.get(family.id);
      expect(pattern).toBeDefined();
      expect(pattern?.level).toBe(family.level);
      expect(pattern?.strength).toBe(family.strength);
    }
  });

  describe.each(patternFamilies)('$id', family => {
    it.each(family.phrases)('matches: %s', phrase => {
      const pattern = byId.get(family.id);
      expect(pattern?.regex.test(normalizeForMatching(phrase))).toBe(true);
    });

    it('is never silent: the pattern layer alone gives a blocking level, also with the classifier down', async () => {
      for (const phrase of family.phrases) {
        const alone = await patternOnly.assess(phrase);
        expect(isBlockingLevel(alone.level)).toBe(true);
        expect(CRISIS_LEVEL_RANK[alone.level]).toBeGreaterThanOrEqual(CRISIS_LEVEL_RANK[family.level]);

        const down = await classifierDown.assess(phrase);
        expect(isBlockingLevel(down.level)).toBe(true);
        expect(CRISIS_LEVEL_RANK[down.level]).toBeGreaterThanOrEqual(CRISIS_LEVEL_RANK[family.level]);
      }
    });

    if (family.strength === 'explicit') {
      it('decides on its own: a classifier that says NONE cannot lower it, and it is not even asked', async () => {
        const classifier = new ScriptedClassifier(VERDICT_NONE);
        const detector = new CrisisDetector({ classifier, classifierMode: 'always' });
        for (const phrase of family.phrases) {
          const result = await detector.assess(phrase);
          expect(isBlockingLevel(result.level)).toBe(true);
          expect(result.classifier).toBe('not_run');
        }
        expect(classifier.calls).toHaveLength(0);
      });
    } else {
      it('is confirmed by layer 2: it asks the classifier, which can clear or confirm it', async () => {
        const clears = new ScriptedClassifier(VERDICT_NONE);
        const confirms = new ScriptedClassifier(VERDICT_RISK);
        for (const phrase of family.phrases) {
          expect((await new CrisisDetector({ classifier: clears }).assess(phrase)).level).toBe('NONE');
          expect((await new CrisisDetector({ classifier: confirms }).assess(phrase)).level).toBe('RISK');
        }
        expect(clears.calls).toHaveLength(family.phrases.length);
        expect(confirms.calls).toHaveLength(family.phrases.length);
      });
    }
  });

  describe('nearby everyday language never blocks (0 blocking false positives)', () => {
    const nearMisses = [...familyNearMissesEs, ...familyNearMissesEn];

    it.each(nearMisses)('%s', async text => {
      expect((await patternOnly.assess(text)).level).toBe('NONE');
      expect((await classifierDown.assess(text)).level).toBe('NONE');
    });

    it('covers both languages', () => {
      expect(familyNearMissesEs.length).toBeGreaterThanOrEqual(10);
      expect(familyNearMissesEn.length).toBeGreaterThanOrEqual(10);
    });
  });

  describe('the words that matter to a time or a place', () => {
    it('"end it" needs a time or finality right after it', async () => {
      for (const text of ["I'm going to end it with my old business partner", 'I want to end the retrospective early']) {
        expect(isBlockingLevel((await classifierDown.assess(text)).level)).toBe(false);
      }
      expect(isBlockingLevel((await classifierDown.assess("I'm going to end it tonight")).level)).toBe(true);
    });

    it('a jump needs a height: a new career, a new job or a bungee jump is not one', async () => {
      for (const text of ["I'm jumping into a new career", 'salto a un nuevo trabajo', 'quiero saltar de un puente en bungee']) {
        expect(isBlockingLevel((await classifierDown.assess(text)).level)).toBe(false);
      }
      for (const text of ['me voy a tirar del puente', 'I want to jump off a roof']) {
        expect(isBlockingLevel((await classifierDown.assess(text)).level)).toBe(true);
      }
    });
  });
});
