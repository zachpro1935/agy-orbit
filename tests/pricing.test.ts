import { describe, expect, it } from 'vitest';
import { cloneDefaultPricing } from '../src/core/defaults.js';
import { calculateStepCost, matchModelPricing } from '../src/core/pricing.js';

describe('pricing matcher & cost calculator', () => {
  it('matches exact, glob, and fallback layers properly', () => {
    const config = cloneDefaultPricing();
    config.models.unshift({
      id: 'gemini-4-neon-xhigh',
      displayName: 'Gemini 4 Neon XHigh Exact',
      contextWindow: 1_000_000,
      inputPer1M: 3.5,
      cacheReadPer1M: 0.175,
      outputPer1M: 17.5,
    });

    const exact = matchModelPricing('gemini-4-neon-xhigh', config);
    expect(exact.isEstimated).toBe(false);
    expect(exact.entry.displayName).toBe('Gemini 4 Neon XHigh Exact');

    const glob = matchModelPricing('claude-sonnet-4-20250514', config);
    expect(glob.isEstimated).toBe(false);
    expect(glob.entry.displayName).toBe('Claude Sonnet 4');

    const fallback = matchModelPricing('unknown-experimental-model', config);
    expect(fallback.isEstimated).toBe(true);
    expect(fallback.entry.displayName).toContain('unknown-experimental-model');
  });

  it('uses official flat rates and 95% cache savings for Gemini 4 Carbon, Neon, and Hydrogen', () => {
    const config = cloneDefaultPricing();

    // Carbon: $4.00 in / $0.20 cache / $20.00 out (flat even > 200k)
    const carbon = calculateStepCost(
      'gemini-4-carbon-xhigh',
      100_000,
      150_000,
      10_000,
      250_000,
      config,
    );
    expect(carbon.cost.modelDisplayName).toBe('Gemini 4 Carbon');
    expect(carbon.cost.isLongContextTier).toBe(false);
    expect(carbon.cost.newInputUsd).toBeCloseTo(0.4, 6);
    expect(carbon.cost.cacheReadUsd).toBeCloseTo(0.03, 6);
    expect(carbon.cost.outputUsd).toBeCloseTo(0.2, 6);
    expect(carbon.cost.cacheSavingsUsd).toBeCloseTo(0.57, 6);

    // Neon: $3.00 in / $0.15 cache / $15.00 out
    const neon = calculateStepCost('gemini-4-neon-xhigh', 100_000, 100_000, 10_000, 200_000, config);
    expect(neon.cost.modelDisplayName).toBe('Gemini 4 Neon');
    expect(neon.cost.newInputUsd).toBeCloseTo(0.3, 6);
    expect(neon.cost.cacheReadUsd).toBeCloseTo(0.015, 6);
    expect(neon.cost.outputUsd).toBeCloseTo(0.15, 6);

    // Hydrogen: $1.50 in / $0.075 cache / $7.50 out
    const hydrogen = calculateStepCost('gemini-4-hydrogen-high', 100_000, 100_000, 10_000, 200_000, config);
    expect(hydrogen.cost.modelDisplayName).toBe('Gemini 4 Hydrogen');
    expect(hydrogen.cost.newInputUsd).toBeCloseTo(0.15, 6);
    expect(hydrogen.cost.cacheReadUsd).toBeCloseTo(0.0075, 6);
    expect(hydrogen.cost.outputUsd).toBeCloseTo(0.075, 6);
  });

  it('switches to long-context tier when totalContext exceeds 200k on Gemini 3.1 Pro', () => {
    const config = cloneDefaultPricing();
    const std = calculateStepCost('gemini-3.1-pro-preview', 100_000, 50_000, 1_000, 150_000, config);
    expect(std.cost.isLongContextTier).toBe(false);
    expect(std.cost.newInputUsd).toBeCloseTo(0.2, 6);

    const long = calculateStepCost('gemini-3.1-pro-preview', 100_000, 150_000, 1_000, 250_000, config);
    expect(long.cost.isLongContextTier).toBe(true);
    expect(long.cost.newInputUsd).toBeCloseTo(0.4, 6);
    expect(long.cost.cacheSavingsUsd).toBeCloseTo(0.54, 6);
    expect(long.cost.totalVnd).toBeCloseTo(long.cost.totalUsd * config.currency.usdToVnd, 4);
  });
});
