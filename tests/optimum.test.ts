import { describe, expect, it } from 'vitest';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { calculateOptimumScore } from '../src/core/optimum.js';
import { calculateStepCost } from '../src/core/pricing.js';
import type { ParsedStep } from '../src/core/types.js';

function makeStep(
  stepIndex: number,
  newInputTokens: number,
  cacheReadTokens: number,
  outputTokens = 400,
): ParsedStep {
  const totalContextTokens = newInputTokens + cacheReadTokens;
  const pricing = cloneDefaultPricing();
  const { cost } = calculateStepCost(
    'gemini-4-neon-xhigh',
    newInputTokens,
    cacheReadTokens,
    outputTokens,
    totalContextTokens,
    pricing,
  );
  return {
    stepIndex,
    createdAt: '2026-12-04T06:00:00Z',
    dateKey: '2026-12-04',
    turnIndex: 1,
    turnPromptSnippet: 'Test prompt',
    model: 'gemini-4-neon-xhigh',
    modelDisplayName: 'Gemini 4 Neon',
    isEstimated: false,
    isLongContextTier: cost.isLongContextTier,
    newInputTokens,
    cacheReadTokens,
    outputTokens,
    totalContextTokens,
    deltaContext: newInputTokens,
    cacheHitRate: totalContextTokens > 0 ? cacheReadTokens / totalContextTokens : 0,
    toolCalls: [],
    cost,
  };
}

describe('Optimum Score Engine', () => {
  it('returns 100 Just started when below minStepsForScore', () => {
    const settings = cloneDefaultSettings();
    const steps = [makeStep(1, 20_000, 0), makeStep(2, 5_000, 20_000)];
    const res = calculateOptimumScore(steps, 1, 1_000_000, settings);
    expect(res.score).toBe(100);
    expect(res.status).toBe('just_started');
    expect(res.label).toBe('Just started');
  });

  it('scores healthy cached low-context sessions as Continue', () => {
    const settings = cloneDefaultSettings();
    const steps = [
      makeStep(1, 20_000, 0),
      makeStep(2, 3_000, 20_000),
      makeStep(3, 2_500, 23_000),
      makeStep(4, 2_000, 25_500),
    ];
    const res = calculateOptimumScore(steps, 3, 1_000_000, settings);
    expect(res.score).toBeGreaterThanOrEqual(75);
    expect(res.status).toBe('continue');
  });

  it('drops to Start fresh when context approaches effectiveContextLimit with low cache and high creep', () => {
    const settings = cloneDefaultSettings();
    const steps = [
      makeStep(1, 50_000, 0),
      makeStep(2, 65_000, 10_000),
      makeStep(3, 70_000, 20_000),
      makeStep(4, 150_000, 45_000),
    ];
    const res = calculateOptimumScore(steps, 35, 1_000_000, settings);
    expect(res.effectiveContextLimit).toBe(200_000);
    expect(res.score).toBeLessThan(45);
    expect(res.status).toBe('start_fresh');
  });
});
