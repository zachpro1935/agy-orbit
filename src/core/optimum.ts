import type {
  OptimumScoreFactor,
  OptimumScoreResult,
  OptimumStatus,
  OrbitSettings,
  ParsedStep,
} from './types.js';

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, val));
}

function scoreContextPressure(currentContext: number, effectiveLimit: number): number {
  if (effectiveLimit <= 0) return 100;
  const ratio = currentContext / effectiveLimit;
  if (ratio <= 0) return 100;
  if (ratio >= 1) return 0;
  // Gentle degradation up to 65% (~60 score), steeper drop toward 100%
  if (ratio <= 0.65) {
    return clamp(100 - (ratio / 0.65) * 40);
  }
  return clamp(60 - ((ratio - 0.65) / 0.35) * 60);
}

function scoreCacheEfficiency(steps: ParsedStep[]): { score: number; avgHitRate: number } {
  // Exclude step 0 because initial prompt always has 0% cache hit
  const warmSteps = steps.length > 1 ? steps.slice(1) : steps;
  const recent = warmSteps.slice(-5);
  if (recent.length === 0) return { score: 100, avgHitRate: 0 };

  const avgHitRate =
    recent.reduce((acc, step) => acc + step.cacheHitRate, 0) / recent.length;
  return {
    score: clamp(avgHitRate * 100),
    avgHitRate,
  };
}

function scoreUncachedCreep(
  steps: ParsedStep[],
  baselineTokens: number,
): { score: number; avgNewInput: number } {
  const warmSteps = steps.length > 1 ? steps.slice(1) : [];
  if (warmSteps.length === 0) return { score: 100, avgNewInput: 0 };

  const recent = warmSteps.slice(-3);
  const avgNewInput =
    recent.reduce((acc, step) => acc + step.newInputTokens, 0) / recent.length;

  const ratio = avgNewInput / Math.max(1_000, baselineTokens);
  if (ratio <= 1) return { score: 100, avgNewInput };
  if (ratio >= 4) return { score: 0, avgNewInput };
  return {
    score: clamp(100 - ((ratio - 1) / 3) * 100),
    avgNewInput,
  };
}

function scoreTurnDepth(turnCount: number, softLimit: number): number {
  const half = softLimit * 0.5;
  const high = softLimit * 1.5;
  const max = softLimit * 2.5;
  if (turnCount <= half) return 100;
  if (turnCount >= max) return 0;
  if (turnCount <= high) {
    return clamp(100 - ((turnCount - half) / (high - half)) * 80);
  }
  return clamp(20 - ((turnCount - high) / (max - high)) * 20);
}

export function getOptimumStatusInfo(
  score: number,
  stepsCount: number,
  settings: OrbitSettings,
): { status: OptimumStatus; label: string } {
  if (stepsCount < settings.optimum.minStepsForScore) {
    return { status: 'just_started', label: 'Just started' };
  }
  if (score >= settings.optimum.continueThreshold) {
    return { status: 'continue', label: 'Continue' };
  }
  if (score >= settings.optimum.nearLimitThreshold) {
    return { status: 'near_limit', label: 'Near limit' };
  }
  return { status: 'start_fresh', label: 'Start fresh' };
}

export function calculateOptimumScore(
  steps: ParsedStep[],
  turnCount: number,
  modelContextWindow: number,
  settings: OrbitSettings,
): OptimumScoreResult {
  const effectiveLimit = Math.min(settings.optimum.effectiveContextLimit, modelContextWindow);
  const latestStep = steps.length > 0 ? steps[steps.length - 1] : null;
  const currentContext = latestStep ? latestStep.totalContextTokens : 0;

  const contextScore = scoreContextPressure(currentContext, effectiveLimit);
  const { score: cacheScore, avgHitRate } = scoreCacheEfficiency(steps);
  const { score: creepScore, avgNewInput } = scoreUncachedCreep(
    steps,
    settings.optimum.creepBaselineTokens,
  );
  const depthScore = scoreTurnDepth(turnCount, settings.optimum.turnDepthSoftLimit);

  const w = settings.optimum.weights;
  const weightSum = w.context + w.cache + w.creep + w.depth || 1;

  const rawWeighted =
    (contextScore * w.context +
      cacheScore * w.cache +
      creepScore * w.creep +
      depthScore * w.depth) /
    weightSum;

  const isJustStarted = steps.length < settings.optimum.minStepsForScore;
  const finalScore = isJustStarted ? 100 : Math.round(clamp(rawWeighted));
  const { status, label } = getOptimumStatusInfo(finalScore, steps.length, settings);

  const factors: OptimumScoreFactor[] = [
    {
      key: 'context',
      label: 'Context Pressure',
      score: Math.round(contextScore),
      weight: w.context / weightSum,
      detail: `${Math.round(currentContext / 1000)}k / ${Math.round(effectiveLimit / 1000)}k effective limit`,
    },
    {
      key: 'cache',
      label: 'Cache Efficiency',
      score: Math.round(cacheScore),
      weight: w.cache / weightSum,
      detail:
        steps.length > 1
          ? `${(avgHitRate * 100).toFixed(1)}% avg hit (last 5 steps)`
          : 'Warmup step',
    },
    {
      key: 'creep',
      label: 'Uncached Creep',
      score: Math.round(creepScore),
      weight: w.creep / weightSum,
      detail:
        steps.length > 1
          ? `~${Math.round(avgNewInput).toLocaleString('en-US')} new tok/step (last 3)`
          : 'Initial prompt',
    },
    {
      key: 'depth',
      label: 'Turn Depth',
      score: Math.round(depthScore),
      weight: w.depth / weightSum,
      detail: `${turnCount} user turns (soft limit ${settings.optimum.turnDepthSoftLimit})`,
    },
  ];

  return {
    score: finalScore,
    status,
    label,
    effectiveContextLimit: effectiveLimit,
    modelContextWindow,
    factors,
  };
}
