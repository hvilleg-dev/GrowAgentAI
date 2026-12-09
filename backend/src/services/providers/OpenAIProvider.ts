import OpenAI from 'openai';
import { ILLMProvider, ChatMessage, StructuredCompletion, StructuredCompletionRequest } from '@/types/providers';
import { ProviderError } from '@/errors/AppError';
import { LIMITES_COSTO } from '@/constants/coaching';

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
    try {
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
        max_completion_tokens: this.maxCompletionTokens,
        // SDK 4.x types lack 'none'; the API accepts it (verified 2026-12-08).
        ...(this.reasoningEffort
          ? { reasoning_effort: this.reasoningEffort as OpenAI.ReasoningEffort }
          : {})
      });

      if (!response.choices[0].message.content) {
        throw new Error('No content in response');
      }

      return response.choices[0].message.content;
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
      return { content, model: response.model || this.model };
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

  estimateCost(inputTokens: number, outputTokens: number): number {
    return (inputTokens * LIMITES_COSTO.OPENAI_GPT_4_MINI_INPUT) +
           (outputTokens * LIMITES_COSTO.OPENAI_GPT_4_MINI_OUTPUT);
  }
}
