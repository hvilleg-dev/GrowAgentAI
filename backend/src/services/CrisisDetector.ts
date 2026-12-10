import type { ChatMessage } from '@/types/providers';
import logger from '@/utils/logger';
import { runRegexLayer, type PatternMatch, type RegexLayerResult } from '@/services/crisis/regexLayer';
import {
  CRISIS_LEVEL_RANK,
  isBlockingLevel,
  type ClassifierStatus,
  type ClassifierVerdict,
  type CrisisAssessment,
  type CrisisCategory,
  type CrisisClassifier,
  type CrisisLevel,
  type DetectionLayer
} from '@/services/crisis/types';

export type ClassifierMode = 'triggered' | 'always';

export interface CrisisDetectorOptions {
  /** Layer 2. Without it the detector runs on its pattern layer alone. */
  classifier?: CrisisClassifier;
  /**
   * 'triggered' (default of this class): the classifier runs when the pattern layer is inconclusive (an
   * idiom-prone phrase, a distress phrase or a context word such as "muerte" / "suicide").
   * 'always': the classifier also runs on every message the pattern layer did not already settle. The
   * application factory (createCrisisDetector) uses 'always' unless CRISIS_CLASSIFIER_MODE=triggered.
   */
  classifierMode?: ClassifierMode;
  /** The classifier is abandoned after this long; the pattern layer's result then applies. */
  classifierTimeoutMs?: number;
}

export interface AssessContext {
  /** Earlier messages of the conversation, oldest first. Only the last few are used. */
  previousMessages?: ChatMessage[];
}

/** Three earlier exchanges (user + coach) are enough context for the classifier. */
const CLASSIFIER_CONTEXT_MESSAGES = 6;
const DEFAULT_CLASSIFIER_TIMEOUT_MS = 8000;

function toCategory(category: ClassifierVerdict['category'], level: CrisisLevel): CrisisCategory | null {
  if (category === 'harm_to_others' || category === 'danger_from_others') return 'external';
  if (category === 'self_harm') return 'self_harm';
  return isBlockingLevel(level) ? 'self_harm' : null;
}

/** Name and HTTP status only: provider and parser messages can quote the text that was sent. */
function describeError(error: unknown): { error: string; status?: number } {
  const e = error as { name?: string; status?: number; statusCode?: number } | null;
  const status = e?.status ?? e?.statusCode;
  return { error: e?.name || 'Error', ...(typeof status === 'number' ? { status } : {}) };
}

/**
 * Layered emotional-safety detection.
 *
 *  1. Pattern layer (Spanish/English, deterministic): explicit RISK / IMMINENT phrases decide on their
 *     own, with no model call.
 *  2. Classifier layer (cheap model, structured JSON): runs when layer 1 is inconclusive, and gives the
 *     final word on idiom-prone phrases.
 *
 * Fail-safe: if the classifier is unavailable, errors, times out or answers with something invalid,
 * whatever layer 1 flagged stands (including a RISK for an idiom-prone phrase); if layer 1 flagged
 * nothing the message continues normally and the failure is logged (never with message content).
 */
export class CrisisDetector {
  private readonly classifier?: CrisisClassifier;
  private readonly mode: ClassifierMode;
  private readonly timeoutMs: number;

  constructor(options: CrisisDetectorOptions = {}) {
    this.classifier = options.classifier;
    this.mode = options.classifierMode ?? 'triggered';
    this.timeoutMs = options.classifierTimeoutMs && options.classifierTimeoutMs > 0 ? options.classifierTimeoutMs : DEFAULT_CLASSIFIER_TIMEOUT_MS;
  }

  async assess(text: string, context: AssessContext = {}): Promise<CrisisAssessment> {
    const layer1 = runRegexLayer(text);

    // An explicit RISK / IMMINENT phrase is decided by layer 1 alone.
    if (layer1.explicit && isBlockingLevel(layer1.explicit.level)) {
      return this.fromPattern(layer1.explicit, 'not_run');
    }

    const shouldClassify =
      this.mode === 'always' || layer1.weak !== null || layer1.explicitLevel === 'DISTRESS' || layer1.trigger;
    if (!shouldClassify) {
      return this.fromLayer1(layer1, 'not_run');
    }
    if (!this.classifier) {
      return this.fromLayer1(layer1, 'unavailable');
    }

    let verdict: ClassifierVerdict;
    try {
      verdict = await this.runClassifier({
        message: text,
        previousMessages: (context.previousMessages ?? []).slice(-CLASSIFIER_CONTEXT_MESSAGES)
      });
    } catch (error) {
      logger.warn('crisis_classifier_failed', {
        ...describeError(error),
        layer1Level: layer1.explicitLevel,
        weakMatch: layer1.weak?.id ?? null
      });
      return this.fromLayer1(layer1, 'failed');
    }

    return this.combine(layer1, verdict);
  }

  /** Layer 1's own verdict when layer 2 did not (or could not) refine it. */
  private fromLayer1(layer1: RegexLayerResult, classifier: ClassifierStatus): CrisisAssessment {
    const candidates = [layer1.explicit, layer1.weak].filter((m): m is PatternMatch => m !== null);
    if (candidates.length === 0) {
      return { level: 'NONE', indicator: null, layer: null, category: null, classifier };
    }
    const best = candidates.reduce((a, b) => (CRISIS_LEVEL_RANK[b.level] > CRISIS_LEVEL_RANK[a.level] ? b : a));
    return this.fromPattern(best, classifier);
  }

  private fromPattern(match: PatternMatch, classifier: ClassifierStatus): CrisisAssessment {
    return {
      level: match.level,
      indicator: `regex:${match.id}`,
      layer: 'regex',
      category: isBlockingLevel(match.level) ? match.category : null,
      classifier
    };
  }

  /**
   * Layer 2 answered. An explicit DISTRESS phrase from layer 1 is kept as a floor; idiom-prone
   * (weak) phrases are decided by the classifier.
   */
  private combine(layer1: RegexLayerResult, verdict: ClassifierVerdict): CrisisAssessment {
    const floor: CrisisLevel = layer1.explicitLevel; // NONE or DISTRESS: blocking levels returned earlier

    // The classifier is credited only when it is what raised the level.
    if (CRISIS_LEVEL_RANK[verdict.level] > CRISIS_LEVEL_RANK[floor]) {
      return this.fromClassifier(verdict, 'ok');
    }
    if (floor === 'NONE') {
      return { level: 'NONE', indicator: null, layer: null, category: null, classifier: 'ok' };
    }
    return this.fromPattern(layer1.explicit as PatternMatch, 'ok');
  }

  private fromClassifier(verdict: ClassifierVerdict, classifier: ClassifierStatus): CrisisAssessment {
    const layer: DetectionLayer = 'classifier';
    return {
      level: verdict.level,
      indicator: `classifier:${verdict.category}`,
      layer,
      category: toCategory(verdict.category, verdict.level),
      classifier
    };
  }

  private async runClassifier(input: { message: string; previousMessages: ChatMessage[] }): Promise<ClassifierVerdict> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Classifier timed out')), this.timeoutMs);
    });
    try {
      return await Promise.race([this.classifier!.classify(input), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
