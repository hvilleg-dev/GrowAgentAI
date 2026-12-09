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

  constructor(
    apiKey: string,
    model: string = 'gpt-6-luna',
    options: { reasoningEffort?: string; maxCompletionTokens?: number } = {}
  ) {
    this.client = new OpenAI({ apiKey });
    this.model = model;
    this.reasoningEffort = options.reasoningEffort || undefined;
    this.maxCompletionTokens = options.maxCompletionTokens ?? 2048;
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
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: context || 'Eres un coach profesional de GROW framework.'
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
          : {})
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
