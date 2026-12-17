import {
  ILLMProvider,
  RouterConfig,
  LLMResponse,
  ChatMessage,
  CompletionOptions,
  ProviderConfig,
  TokenUsage,
  StructuredCompletion,
  StructuredCompletionRequest
} from '@/types/providers';
import { ProviderError } from '@/errors/AppError';
import { ClaudeProvider } from './providers/ClaudeProvider';
import { OpenAIProvider } from './providers/OpenAIProvider';
import logger from '@/utils/logger';
import { computeCost, loadPricing, type PricingTable } from '@/services/cost/pricing';

/** What one model call consumed, reported to whoever tracks spending (the monthly budget). */
export interface UsageEvent {
  purpose: 'chat' | 'classifier';
  provider: string;
  model: string;
  usage: TokenUsage;
  /** USD, or null when the model has no listed price. */
  cost: number | null;
  source: 'provider' | 'estimated';
}

export class ProviderRouter {
  private providers: Map<string, ILLMProvider> = new Map();
  private classifierProvider?: ILLMProvider;
  private config: RouterConfig;
  private costTracker: Map<string, number> = new Map();
  private pricing: PricingTable;
  private usageListener?: (event: UsageEvent) => void;

  constructor(config: RouterConfig, pricing: PricingTable = loadPricing()) {
    this.config = config;
    this.pricing = pricing;
    this.initializeProviders();
  }

  /** Registers the (single) consumer of usage events; errors in it never affect a chat answer. */
  onUsage(listener: (event: UsageEvent) => void): void {
    this.usageListener = listener;
  }

  private emitUsage(event: UsageEvent): void {
    // Content-free line: model, token counts and cost only.
    logger.info('llm_usage', {
      purpose: event.purpose,
      provider: event.provider,
      model: event.model,
      inputTokens: event.usage.input,
      outputTokens: event.usage.output,
      cachedTokens: event.usage.cached,
      costUsd: event.cost,
      source: event.source
    });
    try {
      this.usageListener?.(event);
    } catch (error) {
      logger.warn('llm_usage_listener_failed', { error: (error as Error)?.name });
    }
  }

  private initializeProviders(): void {
    for (const providerConfig of this.config.providers) {
      const id = providerConfig.id || providerConfig.provider;
      const provider = this.createProvider(providerConfig);
      if (provider) {
        this.providers.set(id, provider);
      }
    }

    if (this.config.classifier) {
      this.classifierProvider = this.createProvider(this.config.classifier) ?? undefined;
    }
  }

  /** Builds one provider from its config, or null (with a log line) when it is disabled or incomplete. */
  private createProvider(providerConfig: ProviderConfig): ILLMProvider | null {
    const id = providerConfig.id || providerConfig.provider;
    if (providerConfig.enabled === false || !providerConfig.apiKey || !providerConfig.model) {
      logger.warn(`Provider ${id} skipped: disabled or missing apiKey/model`);
      return null;
    }
    try {
      if (providerConfig.provider === 'claude') {
        return new ClaudeProvider(providerConfig.apiKey, providerConfig.model);
      }
      if (providerConfig.provider === 'openai') {
        return new OpenAIProvider(providerConfig.apiKey, providerConfig.model, {
          reasoningEffort: providerConfig.reasoningEffort,
          maxCompletionTokens: providerConfig.maxCompletionTokens,
          promptCache: providerConfig.promptCache
        });
      }
    } catch (error) {
      logger.error(`Failed to initialize ${providerConfig.provider}:`, error);
    }
    return null;
  }

  /** True when a model for structured classification (e.g. the safety classifier) is configured. */
  hasClassifier(): boolean {
    return typeof this.classifierProvider?.getStructuredCompletion === 'function';
  }

  /**
   * Schema-constrained call on the classifier model. Not part of the chat fallback chain: when it
   * fails the caller decides what to do (the safety layer falls back to its pattern layer).
   */
  async classify(request: StructuredCompletionRequest): Promise<StructuredCompletion> {
    if (!this.classifierProvider?.getStructuredCompletion) {
      throw new ProviderError('classifier', 'No classifier model is configured', 503);
    }
    const completion = await this.classifierProvider.getStructuredCompletion(request);
    if (completion.usage) {
      this.emitUsage({
        purpose: 'classifier',
        provider: 'classifier',
        model: completion.model,
        usage: completion.usage,
        cost: computeCost(completion.model, completion.usage, this.pricing),
        source: 'provider'
      });
    }
    return completion;
  }

  async route(
    prompt: string,
    context?: string,
    preferredProvider?: string,
    history?: ChatMessage[],
    options?: CompletionOptions
  ): Promise<LLMResponse> {
    if (preferredProvider && this.providers.has(preferredProvider)) {
      return this.useProvider(preferredProvider, prompt, context, history, options);
    }

    // Any provider error (401/404/400/5xx/timeout/empty content) moves on to the next provider:
    // a retired model or bad key on the primary must not take the chat down.
    let lastError: unknown;
    for (const [name] of this.providers) {
      try {
        return await this.useProvider(name, prompt, context, history, options);
      } catch (error) {
        lastError = error;
        logger.warn(`provider_fallback: ${name} failed, trying next provider`, error);
      }
    }

    if (lastError instanceof ProviderError) {
      throw lastError;
    }
    throw new Error('All providers failed');
  }

  private async useProvider(
    providerName: string,
    prompt: string,
    context?: string,
    history?: ChatMessage[],
    options?: CompletionOptions
  ): Promise<LLMResponse> {
    const provider = this.providers.get(providerName);
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }

    // Prefer the call that reports real usage and the model that served the answer.
    const completion = provider.complete
      ? await provider.complete(prompt, context, history, options)
      : { content: await provider.getCompletion(prompt, context, history), model: provider.model, usage: null };
    const model = completion.model || provider.model;

    // No usage from the API: estimate from text length and say so (the price lookup still applies).
    const usageSource: 'provider' | 'estimated' = completion.usage ? 'provider' : 'estimated';
    const usage: TokenUsage = completion.usage ?? {
      input: Math.ceil(((context?.length ?? 0) + prompt.length + (history ?? []).reduce((n, m) => n + m.content.length, 0)) / 4),
      output: Math.ceil(completion.content.length / 4),
      cached: 0
    };
    const cost = computeCost(model, usage, this.pricing);
    if (cost === null) {
      logger.warn('llm_cost_unknown_model: tokens recorded without a cost; add the model to config/llm_pricing.json', { model });
    }

    this.trackCost(providerName, cost ?? 0);
    this.emitUsage({ purpose: 'chat', provider: providerName, model, usage, cost, source: usageSource });

    return {
      provider: providerName,
      family: provider.name,
      content: completion.content,
      tokens: { input: usage.input, output: usage.output, cached: usage.cached },
      usageSource,
      cost,
      model
    };
  }

  private trackCost(provider: string, cost: number): void {
    const current = this.costTracker.get(provider) || 0;
    const updated = current + cost;
    this.costTracker.set(provider, updated);

    if (this.config.costLimit && updated > this.config.costLimit) {
      logger.warn(`Cost limit exceeded for ${provider}: $${updated}`);
    }
  }

  getCostSummary(): Record<string, number> {
    return Object.fromEntries(this.costTracker);
  }

  getTotalCost(): number {
    return Array.from(this.costTracker.values()).reduce((a, b) => a + b, 0);
  }

  getAvailableProviders(): string[] {
    return Array.from(this.providers.keys());
  }
}
