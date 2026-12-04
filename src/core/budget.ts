import type { BudgetAlertLevel, BudgetEvaluation, BudgetMetricAlert, OrbitSettings } from './types.js';

function evaluateMetric(
  spentUsd: number,
  limitUsd: number,
  warnAtPct: number,
  enabled: boolean,
  usdToVnd: number,
): BudgetMetricAlert {
  const pct = limitUsd > 0 ? (spentUsd / limitUsd) * 100 : 0;
  let level: BudgetAlertLevel = 'ok';
  if (enabled && limitUsd > 0) {
    if (pct >= 100) {
      level = 'exceeded';
    } else if (pct >= warnAtPct) {
      level = 'warning';
    }
  }
  return {
    level,
    spentUsd,
    spentVnd: spentUsd * usdToVnd,
    limitUsd,
    limitVnd: limitUsd * usdToVnd,
    pct,
    remainingUsd: Math.max(0, limitUsd - spentUsd),
  };
}

export function evaluateBudget(
  sessionCostUsd: number,
  todayCostUsd: number,
  settings: OrbitSettings,
  usdToVnd: number,
): BudgetEvaluation {
  const cfg = settings.budgets;
  const session = evaluateMetric(
    sessionCostUsd,
    cfg.sessionUsdLimit,
    cfg.warnAtPct,
    cfg.enabled,
    usdToVnd,
  );
  const daily = evaluateMetric(
    todayCostUsd,
    cfg.dailyUsdLimit,
    cfg.warnAtPct,
    cfg.enabled,
    usdToVnd,
  );

  let highestLevel: BudgetAlertLevel = 'ok';
  if (session.level === 'exceeded' || daily.level === 'exceeded') {
    highestLevel = 'exceeded';
  } else if (session.level === 'warning' || daily.level === 'warning') {
    highestLevel = 'warning';
  }

  return {
    enabled: cfg.enabled,
    session,
    daily,
    highestLevel,
  };
}
