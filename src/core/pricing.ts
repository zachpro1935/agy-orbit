import type {
  ModelPricingEntry,
  ModelRates,
  PricingConfig,
  StepCostBreakdown,
} from './types.js';

export interface MatchedModelPricing {
  entry: Omit<ModelPricingEntry, 'id'> & { id: string };
  isEstimated: boolean;
}

function escapeRegex(input: string): string {
  return input.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegex(pattern: string): RegExp {
  const parts = pattern.split('*').map(escapeRegex);
  return new RegExp(`^${parts.join('.*')}$`, 'i');
}

function patternSpecificity(pattern: string): number {
  const literalChars = pattern.replace(/\*/g, '').length;
  const wildcardCount = (pattern.match(/\*/g) || []).length;
  return literalChars * 100 - wildcardCount;
}

export function matchModelPricing(
  modelId: string | undefined,
  pricingConfig: PricingConfig,
): MatchedModelPricing {
  const normalized = (modelId || '').trim();
  if (!normalized) {
    return {
      entry: { id: 'fallback', ...pricingConfig.fallback },
      isEstimated: true,
    };
  }

  const lower = normalized.toLowerCase();

  // Layer 1: Exact case-insensitive match (skipping wildcard patterns)
  for (const model of pricingConfig.models) {
    if (!model.id.includes('*') && model.id.toLowerCase() === lower) {
      return { entry: model, isEstimated: false };
    }
  }

  // Layer 2: Glob/prefix match — highest specificity wins
  let bestMatch: ModelPricingEntry | null = null;
  let bestScore = -Infinity;

  for (const model of pricingConfig.models) {
    if (!model.id.includes('*')) continue;
    const regex = globToRegex(model.id);
    if (regex.test(normalized)) {
      const score = patternSpecificity(model.id);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = model;
      }
    }
  }

  if (bestMatch) {
    return { entry: bestMatch, isEstimated: false };
  }

  // Layer 3: Fallback
  return {
    entry: {
      id: 'fallback',
      ...pricingConfig.fallback,
      displayName: `${normalized} (Est.)`,
    },
    isEstimated: true,
  };
}

export function selectRatesForContext(
  entry: Omit<ModelPricingEntry, 'id'> & { id: string },
  totalContextTokens: number,
): { rates: ModelRates; isLongContextTier: boolean } {
  if (
    entry.longContextThreshold !== undefined &&
    entry.longContextRates &&
    totalContextTokens > entry.longContextThreshold
  ) {
    return {
      rates: entry.longContextRates,
      isLongContextTier: true,
    };
  }
  return {
    rates: {
      inputPer1M: entry.inputPer1M,
      cacheReadPer1M: entry.cacheReadPer1M,
      outputPer1M: entry.outputPer1M,
    },
    isLongContextTier: false,
  };
}

export function calculateStepCost(
  modelId: string | undefined,
  newInputTokens: number,
  cacheReadTokens: number,
  outputTokens: number,
  totalContextTokens: number,
  pricingConfig: PricingConfig,
): { cost: StepCostBreakdown; contextWindow: number } {
  const matched = matchModelPricing(modelId, pricingConfig);
  const { rates, isLongContextTier } = selectRatesForContext(matched.entry, totalContextTokens);

  const newInputUsd = (newInputTokens / 1_000_000) * rates.inputPer1M;
  const cacheReadUsd = (cacheReadTokens / 1_000_000) * rates.cacheReadPer1M;
  const outputUsd = (outputTokens / 1_000_000) * rates.outputPer1M;
  const totalUsd = newInputUsd + cacheReadUsd + outputUsd;
  const cacheSavingsUsd = Math.max(
    0,
    (cacheReadTokens / 1_000_000) * (rates.inputPer1M - rates.cacheReadPer1M),
  );

  const fx = pricingConfig.currency.usdToVnd;

  return {
    cost: {
      modelMatchedId: matched.entry.id,
      modelDisplayName: matched.entry.displayName,
      isEstimated: matched.isEstimated,
      isLongContextTier,
      newInputUsd,
      cacheReadUsd,
      outputUsd,
      totalUsd,
      cacheSavingsUsd,
      totalVnd: totalUsd * fx,
      cacheSavingsVnd: cacheSavingsUsd * fx,
    },
    contextWindow: matched.entry.contextWindow,
  };
}
