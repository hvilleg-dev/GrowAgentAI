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

/** Tokens of one call as the SDK reports them (`input` includes the `cached` part). */
export interface TokenUsage {
  input: number;
  output: number;
  cached: number;
}

/** Per-call overrides of the configured generation settings (used by the budget's saving mode). */
export interface CompletionOptions {
  reasoningEffort?: string;
  /** Upper bound on the answer length in tokens; never raises the provider's own configured limit. */
  maxCompletionTokens?: number;
  /**
   * The start of the context that is the same on every call (the coach's system prompt). Providers that can cache a
   * stable prefix mark it as such; the rest of the context may change from call to call.
   */
  cacheablePrefix?: string;
}

/** An answer with what the provider reports about it: the model that actually served it and its token usage. */
export interface ProviderCompletion {
  content: string;
  /** Model name returned by the API (may be a dated snapshot of the configured one). */
  model: string;
  /** Null when the API did not report usage. */
  usage: TokenUsage | null;
}

export interface StructuredCompletion {
  /** Raw JSON text returned by the model. */
  content: string;
  model: string;
  usage?: TokenUsage | null;
}

export interface ILLMProvider {
  name: 'claude' | 'openai';
  readonly model: string;
  getCompletion(prompt: string, context?: string, history?: ChatMessage[]): Promise<string>;
  /** Same call, but returning the real model and token usage. Providers that have it are preferred by the router. */
  complete?(prompt: string, context?: string, history?: ChatMessage[], options?: CompletionOptions): Promise<ProviderCompletion>;
  /** Optional: only providers that support schema-constrained output can serve classifiers. */
  getStructuredCompletion?(request: StructuredCompletionRequest): Promise<StructuredCompletion>;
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
  /** OpenAI only: 'explicit' marks the stable start of the system message for prompt caching. Unset: no caching hints. */
  promptCache?: 'explicit';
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
  /** Registry id of the provider entry that answered (e.g. 'openai', 'openai-fallback'). */
  provider: string;
  /** Provider family; the `costes_por_proveedor.proveedor` value. */
  family?: 'claude' | 'openai';
  content: string;
  /** Model that served the answer, as the API reported it. */
  model: string;
  tokens: {
    input: number;
    output: number;
    cached?: number;
  };
  /** Where `tokens` come from: the provider's `usage`, or an estimate from text length when it reported none. */
  usageSource?: 'provider' | 'estimated';
  /** USD from the versioned pricing file; null when the model has no listed price (never guessed). */
  cost: number | null;
  timestamp?: Date;
}
