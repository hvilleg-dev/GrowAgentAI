import { computeCost, findPrice, loadPricing, validatePricing, type PricingTable } from '@/services/cost/pricing';

const table: PricingTable = {
  version: 1,
  currency: 'USD',
  unit: 'per_million_tokens',
  updatedAt: '2026-12-09',
  models: {
    'model-a': { input: 1, cachedInput: 0.1, output: 5, source: 'test', verifiedAt: '2026-12-09' },
    'model-b': { input: 2, output: 4, source: 'test', verifiedAt: '2026-12-09' }
  }
};

describe('versioned pricing file (config/llm_pricing.json)', () => {
  const real = loadPricing();

  it('is valid and prices gpt-6-luna at $0.10 input, $0.01 cached input and $0.50 output per million tokens', () => {
    expect(() => validatePricing(real)).not.toThrow();
    expect(real.models['gpt-6-luna']).toMatchObject({ input: 0.1, cachedInput: 0.01, output: 0.5 });
  });

  it.each([
    ['claude-haiku-5-5', 0.1, 0.01, 0.5],
    ['claude-sonnet-5-5', 2, 0.1, 10],
    ['claude-opus-5-5', 4, 0.2, 20],
    ['claude-fable-5-2', 8, 0.2, 40],
    ['gpt-6-luna', 0.1, 0.01, 0.5],
    ['gpt-6.1-terra', 1, 0.05, 5],
    ['gpt-6.2-sol', 2, 0.1, 10],
    ['gpt-6.2-astra', 8, 0.4, 40]
  ])('pins the verified price of %s (input %p, cached %p, output %p per million tokens)', (model, input, cachedInput, output) => {
    expect(real.models[model]).toMatchObject({ input, cachedInput, output, verifiedAt: '2026-12-09' });
  });

  it('lists exactly the verified models, and prices nothing else', () => {
    expect(Object.keys(real.models).sort()).toEqual([
      'claude-fable-5-2', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5',
      'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol'
    ]);
    // A model without a verified price is recorded with a null cost, never a guessed one.
    expect(computeCost('unlisted-model', { input: 1_000, output: 100, cached: 0 })).toBeNull();
  });

  it('computes the cost of a Claude call from the real file, cached tokens at the cached rate', () => {
    // 1M input of which 500k cached, plus 100k output on Sonnet 5.5: 0.5M*2 + 0.5M*0.10 + 0.1M*10 = 1 + 0.05 + 1
    expect(computeCost('claude-sonnet-5-5', { input: 1_000_000, output: 100_000, cached: 500_000 })).toBe(2.05);
  });

  it('computes the cost of a gpt-6-luna call from the real file, cached tokens at the cached rate', () => {
    // 1M input of which 400k cached, plus 200k output: 0.6M*0.10 + 0.4M*0.01 + 0.2M*0.50 = 0.06 + 0.004 + 0.1
    expect(computeCost('gpt-6-luna', { input: 1_000_000, output: 200_000, cached: 400_000 })).toBe(0.164);
  });
});

describe('computeCost', () => {
  it('bills fresh input, cached input and output at their own rates', () => {
    // 600k fresh * $1/M + 400k cached * $0.1/M + 100k output * $5/M = 0.6 + 0.04 + 0.5
    expect(computeCost('model-a', { input: 1_000_000, output: 100_000, cached: 400_000 }, table)).toBe(1.14);
  });

  it('bills cached tokens as normal input when the model has no cached rate', () => {
    expect(computeCost('model-b', { input: 1_000_000, output: 0, cached: 500_000 }, table)).toBe(2);
  });

  it('rounds to the 6 decimals the database keeps', () => {
    expect(computeCost('model-a', { input: 1, output: 1, cached: 0 }, table)).toBe(0.000006);
    expect(computeCost('model-a', { input: 0, output: 0, cached: 0 }, table)).toBe(0);
  });

  it('never counts more cached tokens than input tokens', () => {
    expect(computeCost('model-a', { input: 100, output: 0, cached: 5_000 }, table)).toBe(computeCost('model-a', { input: 100, output: 0, cached: 100 }, table));
  });

  it('returns null, not a guess, for a model without a listed price', () => {
    expect(computeCost('unlisted-model', { input: 1000, output: 1000, cached: 0 }, table)).toBeNull();
    expect(computeCost('', { input: 1000, output: 1000, cached: 0 }, table)).toBeNull();
    expect(computeCost('gpt-6-luna-mini', { input: 1000, output: 1000, cached: 0 })).toBeNull();
  });
});

describe('findPrice', () => {
  it('accepts a dated snapshot of a listed model, and nothing else that merely starts with its name', () => {
    expect(findPrice('model-a-2026-11-01', table)).toBe(table.models['model-a']);
    expect(findPrice('model-a-turbo', table)).toBeNull();
    expect(findPrice('model-a-2026-11', table)).toBeNull();
    expect(findPrice('model-ab', table)).toBeNull();
  });

  it('is not fooled by object prototype names', () => {
    expect(findPrice('constructor', table)).toBeNull();
    expect(findPrice('__proto__', table)).toBeNull();
  });
});

describe('validatePricing', () => {
  const clone = (): PricingTable => JSON.parse(JSON.stringify(table));

  it('rejects a table that is not what the code can price with', () => {
    const noVersion = clone() as Partial<PricingTable>;
    delete noVersion.version;
    expect(() => validatePricing(noVersion as PricingTable)).toThrow(/version/);

    expect(() => validatePricing({ ...clone(), currency: 'EUR' as 'USD' })).toThrow(/USD/);
    expect(() => validatePricing({ ...clone(), updatedAt: 'yesterday' })).toThrow(/updatedAt/);
  });

  it('rejects negative or missing prices and entries without a source or check date', () => {
    const negative = clone();
    negative.models['model-a'].output = -1;
    expect(() => validatePricing(negative)).toThrow(/model-a/);

    const noSource = clone();
    noSource.models['model-b'].source = '';
    expect(() => validatePricing(noSource)).toThrow(/source/);

    const noDate = clone();
    noDate.models['model-b'].verifiedAt = 'sometime';
    expect(() => validatePricing(noDate)).toThrow(/verifiedAt/);
  });
});
