export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** A single-turn request whose answer must be a JSON document that matches `schema`. */
export interface StructuredCompletionRequest {
  system: string;
  user: string;
  /** Name given to the schema (letters, digits, underscores). */
  schemaName: string;
  /** JSON Schema the model's answer must follow. */
  schema: Record<string, unknown>;
}

export interface StructuredCompletion {
  /** Raw JSON text returned by the model. */
  content: string;
  model: string;
}

export interface ILLMProvider {
  name: 'claude' | 'openai';
  readonly model: string;
  getCompletion(prompt: string, context?: string, history?: ChatMessage[]): Promise<string>;
  /** Optional: only providers that support schema-constrained output can serve classifiers. */
  getStructuredCompletion?(request: StructuredCompletionRequest): Promise<StructuredCompletion>;
  estimateCost(inputTokens: number, outputTokens: number): number;
}

export interface ProviderConfig {
  provider: 'claude' | 'openai';
  /** Registry key; lets two entries of the same provider coexist (e.g. 'openai-fallback'). Defaults to `provider`. */
  id?: string;
  apiKey: string;
  model: string;
  enabled?: boolean;
  /** OpenAI reasoning models only (e.g. 'none', 'low'). */
  reasoningEffort?: string;
  /** OpenAI only: cap on generated tokens, reasoning included. */
  maxCompletionTokens?: number;
}

export interface RouterConfig {
  providers: ProviderConfig[];
  /** Model used for cheap structured classification (e.g. the safety classifier). Optional. */
  classifier?: ProviderConfig;
  fallbackOrder?: string[];
  enableCostTracking?: boolean;
  maxRetries?: number;
  costLimit?: number;
}

export interface LLMResponse {
  provider: string;
  content: string;
  model: string;
  tokens: {
    input: number;
    output: number;
  };
  cost: number;
  timestamp?: Date;
}
