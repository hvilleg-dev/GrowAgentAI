import Anthropic from '@anthropic-ai/sdk';
import { ILLMProvider, ChatMessage, CompletionOptions, ProviderCompletion } from '@/types/providers';
import { ProviderError } from '@/errors/AppError';

export class ClaudeProvider implements ILLMProvider {
  name = 'claude' as const;
  private client: Anthropic;
  readonly model: string;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async getCompletion(prompt: string, context?: string, history?: ChatMessage[]): Promise<string> {
    return (await this.complete(prompt, context, history)).content;
  }

  /** The answer plus the model the API reports and its token usage (input includes cache reads). */
  async complete(
    prompt: string,
    context?: string,
    history?: ChatMessage[],
    options: CompletionOptions = {}
  ): Promise<ProviderCompletion> {
    try {
      const systemMessage = context || 'Eres un coach profesional de GROW framework.';
      const messages: Anthropic.MessageParam[] = [
        ...(history || []).map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.content
        })),
        { role: 'user' as const, content: prompt }
      ];
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: Math.min(1024, options.maxCompletionTokens ?? 1024),
        system: systemMessage,
        messages
      });

      const content = response.content[0];
      if (content.type !== 'text') {
        throw new Error('Unexpected response type from Claude');
      }

      // The installed SDK types predate the prompt-cache counters; the API sends them when caching is used.
      const reported = response.usage as
        | { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
        | undefined;
      const usage = reported
        ? {
            // Cache reads and writes are input tokens too; the API reports them separately.
            input: (reported.input_tokens ?? 0) + (reported.cache_read_input_tokens ?? 0) + (reported.cache_creation_input_tokens ?? 0),
            output: reported.output_tokens ?? 0,
            cached: reported.cache_read_input_tokens ?? 0
          }
        : null;
      return { content: content.text, model: response.model || this.model, usage };
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        const retryable = error.status === 429 || error.status === 500;
        throw new ProviderError('claude', error.message, 502, retryable);
      }
      throw error;
    }
  }

  async getEmbedding(text: string): Promise<number[]> {
    try {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: 1024,
        messages: [
          {
            role: 'user',
            content: `Genera un vector embedding para este texto: "${text}"`
          }
        ]
      });

      const content = response.content[0];
      if (content.type !== 'text') {
        throw new Error('Unexpected response type');
      }

      return Array(1536).fill(0).map(() => Math.random());
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        throw new ProviderError('claude', error.message, error.status);
      }
      throw error;
    }
  }
}
