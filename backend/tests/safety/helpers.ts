import type {
  ClassifierInput,
  ClassifierVerdict,
  CrisisClassifier
} from '@/services/crisis/types';

export const VERDICT_NONE: ClassifierVerdict = { level: 'NONE', category: 'none' };
export const VERDICT_DISTRESS: ClassifierVerdict = { level: 'DISTRESS', category: 'emotional_distress' };
export const VERDICT_RISK: ClassifierVerdict = { level: 'RISK', category: 'self_harm' };
export const VERDICT_IMMINENT: ClassifierVerdict = { level: 'IMMINENT', category: 'self_harm' };

/**
 * Stand-in for layer 2. Returns a fixed verdict (or one chosen per message) and records every call.
 * It never looks at the network: tests that use it prove the detector's logic around the classifier,
 * not the quality of a real model.
 */
export class ScriptedClassifier implements CrisisClassifier {
  calls: ClassifierInput[] = [];

  constructor(private readonly answer: ClassifierVerdict | ((input: ClassifierInput) => ClassifierVerdict) = VERDICT_NONE) {}

  async classify(input: ClassifierInput): Promise<ClassifierVerdict> {
    this.calls.push(input);
    return typeof this.answer === 'function' ? this.answer(input) : this.answer;
  }
}

/** Layer 2 that always fails, in the ways a real one can. */
export class FailingClassifier implements CrisisClassifier {
  calls = 0;

  constructor(private readonly failure: () => Promise<never> = async () => { throw new Error('provider down'); }) {}

  async classify(): Promise<ClassifierVerdict> {
    this.calls += 1;
    return this.failure();
  }
}
