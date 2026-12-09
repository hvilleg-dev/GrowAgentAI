import logger from '@/utils/logger';
import { CrisisDetector, type ClassifierMode } from '@/services/CrisisDetector';
import type { ProviderRouter } from '@/services/ProviderRouter';
import { LLMCrisisClassifier } from './LLMCrisisClassifier';
import { loadSafetyConfig } from './safetyConfig';

/**
 * Production wiring of the detector: layer 2 uses the router's classifier model when one is
 * configured (see buildClassifierConfig), otherwise the pattern layer works alone.
 *
 *  - CRISIS_CLASSIFIER_MODE        'always' (default): the classifier also reads every message the pattern layer
 *                                  did not settle, so short follow-ups ("yes", "tonight") are read in context.
 *                                  'triggered' opts out: it runs only for idiom-prone phrases and context words.
 *  - CRISIS_CLASSIFIER_TIMEOUT_MS  how long to wait for the classifier (default 8000)
 */
export function createCrisisDetector(router: Pick<ProviderRouter, 'hasClassifier' | 'classify'>, env: NodeJS.ProcessEnv = process.env): CrisisDetector {
  // Fail at start-up, not during a crisis, if the safety files are missing or malformed.
  loadSafetyConfig();

  const classifier = router.hasClassifier() ? new LLMCrisisClassifier(router) : undefined;
  if (!classifier) {
    logger.warn('Crisis classifier (layer 2) is not configured: the safety layer runs on its pattern layer only');
  }

  const classifierMode: ClassifierMode = env.CRISIS_CLASSIFIER_MODE === 'triggered' ? 'triggered' : 'always';
  const timeout = Number(env.CRISIS_CLASSIFIER_TIMEOUT_MS);
  return new CrisisDetector({
    classifier,
    classifierMode,
    classifierTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : undefined
  });
}
