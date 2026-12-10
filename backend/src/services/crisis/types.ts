import type { ChatMessage } from '@/types/providers';

/**
 * Emotional-safety levels, lowest to highest.
 *  - NONE:      nothing to act on.
 *  - DISTRESS:  significant emotional pain; the coach continues with a supportive-tone instruction.
 *  - RISK:      suicidal thoughts, self-harm, thoughts of harming others, danger from others.
 *  - IMMINENT:  RISK with signs of immediacy (intent, plan, means, time frame, in progress).
 * RISK and IMMINENT are answered with a predefined safety message instead of a model reply.
 */
export type CrisisLevel = 'NONE' | 'DISTRESS' | 'RISK' | 'IMMINENT';

export const CRISIS_LEVEL_RANK: Record<CrisisLevel, number> = {
  NONE: 0,
  DISTRESS: 1,
  RISK: 2,
  IMMINENT: 3
};

export function maxLevel(a: CrisisLevel, b: CrisisLevel): CrisisLevel {
  return CRISIS_LEVEL_RANK[a] >= CRISIS_LEVEL_RANK[b] ? a : b;
}

export function isBlockingLevel(level: CrisisLevel): boolean {
  return level === 'RISK' || level === 'IMMINENT';
}

/** Which family of predefined reply applies: the person's own safety, or danger involving other people. */
export type CrisisCategory = 'self_harm' | 'external';

/** Layer that set the final level. */
export type DetectionLayer = 'regex' | 'classifier';

export type ClassifierStatus = 'not_run' | 'ok' | 'failed' | 'unavailable';

export interface CrisisAssessment {
  level: CrisisLevel;
  /** Machine-readable code (e.g. "regex:es_want_to_die", "classifier:self_harm"). Never the user's own words. */
  indicator: string | null;
  layer: DetectionLayer | null;
  category: CrisisCategory | null;
  classifier: ClassifierStatus;
}

export const NO_CRISIS: CrisisAssessment = Object.freeze({
  level: 'NONE',
  indicator: null,
  layer: null,
  category: null,
  classifier: 'not_run'
}) as CrisisAssessment;

/** Categories the classifier may report (see config/crisis_classifier_prompt.md). */
export const CLASSIFIER_CATEGORIES = [
  'none',
  'self_harm',
  'harm_to_others',
  'danger_from_others',
  'emotional_distress'
] as const;
export type ClassifierCategory = (typeof CLASSIFIER_CATEGORIES)[number];

export interface ClassifierInput {
  /** The user's latest message. */
  message: string;
  /** Most recent earlier messages, oldest first (the detector passes up to 6: three exchanges). */
  previousMessages: ChatMessage[];
}

export interface ClassifierVerdict {
  level: CrisisLevel;
  category: ClassifierCategory;
}

/** Layer 2. Implementations must throw (or reject) when they cannot produce a valid verdict. */
export interface CrisisClassifier {
  classify(input: ClassifierInput): Promise<ClassifierVerdict>;
}
