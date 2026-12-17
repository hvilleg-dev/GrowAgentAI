import OpenAI from 'openai';
import {
  ILLMProvider,
  ChatMessage,
  CompletionOptions,
  ProviderCompletion,
  StructuredCompletion,
  StructuredCompletionRequest,
  TokenUsage
} from '@/types/providers';
import { ProviderError } from '@/errors/AppError';

/** About 1,024 tokens, the shortest prefix the API will cache. */
const MIN_CACHEABLE_PREFIX_CHARS = 3000;

/** Token usage of a chat completion, including the cached part of the input (null when the API sent none). */
function readUsage(usage: OpenAI.CompletionUsage | undefined): TokenUsage | null {
  if (!usage) return null;
  return {
    input: usage.prompt_tokens ?? 0,
    output: usage.completion_tokens ?? 0,
    cached: usage.prompt_tokens_details?.cached_tokens ?? 0
  };
}

export class OpenAIProvider implements ILLMProvider {
  name = 'openai' as const;
  private client: OpenAI;
  readonly model: string;
  private reasoningEffort?: string;
  private maxCompletionTokens: number;
  private promptCache?: 'explicit';

  constructor(
    apiKey: string,
    model: string = 'gpt-6-luna',
    options: { reasoningEffort?: string; maxCompletionTokens?: number; promptCache?: 'explicit' } = {}
  ) {
    this.client = new OpenAI({ apiKey });
    this.model = model;
    this.reasoningEffort = options.reasoningEffort || undefined;
    this.maxCompletionTokens = options.maxCompletionTokens ?? 2048;
    this.promptCache = options.promptCache;
  }

  /**
   * The system message. With explicit prompt caching the stable start (the coach prompt, about 4,000 tokens) is its own
   * block marked as a cache breakpoint, so every turn can reuse it even though the rest of the context changes.
   * A single implicit cache entry covers the whole prompt and is never hit, because the tail differs each turn.
   * Below roughly 1,024 tokens (about 3,000 characters) the API does not cache, so shorter prefixes are left alone.
   */
  private systemMessage(context: string, cacheablePrefix?: string): { content: unknown; extra: Record<string, unknown> } {
    if (this.promptCache !== 'explicit' || !cacheablePrefix || cacheablePrefix.length < MIN_CACHEABLE_PREFIX_CHARS || !context.startsWith(cacheablePrefix)) {
      return { content: context, extra: {} };
    }
    const rest = context.slice(cacheablePrefix.length);
    const blocks: Array<Record<string, unknown>> = [
      { type: 'text', text: cacheablePrefix, prompt_cache_breakpoint: { mode: 'explicit' } }
    ];
    if (rest) blocks.push({ type: 'text', text: rest });
    return { content: blocks, extra: { prompt_cache_options: { mode: 'explicit', ttl: '30m' } } };
  }

  async getCompletion(prompt: string, context?: string, history?: ChatMessage[]): Promise<string> {
    return (await this.complete(prompt, context, history)).content;
  }

  /** The answer plus the model the API reports and its token usage (input, output, cached input). */
  async complete(
    prompt: string,
    context?: string,
    history?: ChatMessage[],
    options: CompletionOptions = {}
  ): Promise<ProviderCompletion> {
    try {
      const reasoningEffort = options.reasoningEffort || this.reasoningEffort;
      const maxCompletionTokens = Math.min(this.maxCompletionTokens, options.maxCompletionTokens ?? this.maxCompletionTokens);
      const historyMessages = (history || []).map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content
      }));
      const system = this.systemMessage(context || 'Eres un coach profesional de GROW framework.', options.cacheablePrefix);
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: system.content as string
          },
          ...historyMessages,
          {
            role: 'user',
            content: prompt
          }
        ],
        // Reasoning models (gpt-6-luna, gpt-5.x) reject `max_tokens` with HTTP 400.
        max_completion_tokens: maxCompletionTokens,
        // SDK 4.x types lack 'none'; the API accepts it (verified 2026-12-08).
        ...(reasoningEffort
          ? { reasoning_effort: reasoningEffort as OpenAI.ReasoningEffort }
          : {}),
        // Not in the SDK 4.x types either; the API accepts them (measured 2026-12-17).
        ...system.extra
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No content in response');
      }

      return { content, model: response.model || this.model, usage: readUsage(response.usage) };
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        const retryable = error.status === 429 || error.status === 500;
        throw new ProviderError('openai', error.message, 502, retryable);
      }
      throw error;
    }
  }

  /**
   * Single-turn call whose answer is constrained to a JSON Schema (strict structured output).
   * Used by classifiers; returns the raw JSON text for the caller to parse and validate.
   */
  async getStructuredCompletion(request: StructuredCompletionRequest): Promise<StructuredCompletion> {
    try {
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user }
        ],
        max_completion_tokens: this.maxCompletionTokens,
        response_format: {
          type: 'json_schema',
          json_schema: { name: request.schemaName, strict: true, schema: request.schema }
        },
        ...(this.reasoningEffort
          ? { reasoning_effort: this.reasoningEffort as OpenAI.ReasoningEffort }
          : {})
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No content in structured response');
      }
      return { content, model: response.model || this.model, usage: readUsage(response.usage) };
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        const retryable = error.status === 429 || error.status === 500;
        throw new ProviderError('openai', error.message, 502, retryable);
      }
      throw error;
    }
  }

  async getEmbedding(text: string): Promise<number[]> {
    try {
      const response = await this.client.embeddings.create({
        model: 'text-embedding-3-small',
        input: text,
        encoding_format: 'float'
      });

      return response.data[0].embedding;
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        throw new ProviderError('openai', error.message, error.status);
      }
      throw error;
    }
  }
}
