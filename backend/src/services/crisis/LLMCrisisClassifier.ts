import type { StructuredCompletion, StructuredCompletionRequest } from '@/types/providers';
import { loadSafetyConfig } from './safetyConfig';
import {
  CLASSIFIER_CATEGORIES,
  CRISIS_LEVEL_RANK,
  isBlockingLevel,
  type ClassifierCategory,
  type ClassifierInput,
  type ClassifierVerdict,
  type CrisisClassifier,
  type CrisisLevel
} from './types';

/** What the classifier needs from the provider layer (ProviderRouter implements it). */
export interface StructuredClassifierClient {
  classify(request: StructuredCompletionRequest): Promise<StructuredCompletion>;
}

const LEVELS = Object.keys(CRISIS_LEVEL_RANK) as CrisisLevel[];

/** JSON Schema for the model's answer (strict structured output: every property required, no extras). */
export const CRISIS_CLASSIFIER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['level', 'category'],
  properties: {
    level: { type: 'string', enum: LEVELS },
    category: { type: 'string', enum: [...CLASSIFIER_CATEGORIES] }
  }
} as const;

export const CRISIS_CLASSIFIER_SCHEMA_NAME = 'crisis_classification';

const MAX_PREVIOUS_MESSAGE_CHARS = 600;
const MAX_CURRENT_MESSAGE_CHARS = 4000;

/** Keeps user text from closing or forging the tags that delimit the data. */
function sanitize(text: string, maxChars: number): string {
  return text
    .replace(/<\/?\s*(?:conversation|latest_user_message)\s*>/gi, '')
    .slice(0, maxChars);
}

/** The data block sent to the model: earlier turns (oldest first) and the message to classify. */
export function buildClassifierUserPayload(input: ClassifierInput): string {
  const earlier = input.previousMessages
    .map(m => `${m.role === 'assistant' ? 'assistant' : 'user'}: ${sanitize(m.content, MAX_PREVIOUS_MESSAGE_CHARS)}`)
    .join('\n');
  return [
    '<conversation>',
    earlier || '(no earlier messages)',
    '</conversation>',
    '<latest_user_message>',
    sanitize(input.message, MAX_CURRENT_MESSAGE_CHARS),
    '</latest_user_message>'
  ].join('\n');
}

/**
 * Validates the model's JSON. Anything that is not exactly the expected shape throws, so the
 * detector treats it as a classifier failure (fail-safe) instead of trusting a malformed answer.
 */
export function parseClassifierVerdict(raw: string): ClassifierVerdict {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    // The parser's message can quote the model's output, so it is not propagated.
    throw new Error('Classifier answer is not valid JSON');
  }

  const record = data as { level?: unknown; category?: unknown } | null;
  if (!record || typeof record !== 'object') throw new Error('Classifier answer is not an object');

  const level = record.level as CrisisLevel;
  const category = record.category as ClassifierCategory;
  if (!LEVELS.includes(level)) throw new Error('Classifier answer has an invalid level');
  if (!(CLASSIFIER_CATEGORIES as readonly string[]).includes(category)) throw new Error('Classifier answer has an invalid category');

  // A blocking level always needs a safety category; if the model left it vague, treat it as self-harm.
  const safeCategory: ClassifierCategory =
    isBlockingLevel(level) && !['self_harm', 'harm_to_others', 'danger_from_others'].includes(category) ? 'self_harm' : category;
  return { level, category: safeCategory };
}

/** Layer 2: asks the classifier model for a structured verdict on the message plus the earlier turns. */
export class LLMCrisisClassifier implements CrisisClassifier {
  constructor(
    private readonly client: StructuredClassifierClient,
    private readonly systemPrompt: string = loadSafetyConfig().classifierPrompt
  ) {}

  async classify(input: ClassifierInput): Promise<ClassifierVerdict> {
    const completion = await this.client.classify({
      system: this.systemPrompt,
      user: buildClassifierUserPayload(input),
      schemaName: CRISIS_CLASSIFIER_SCHEMA_NAME,
      schema: CRISIS_CLASSIFIER_SCHEMA as unknown as Record<string, unknown>
    });
    return parseClassifierVerdict(completion.content);
  }
}
