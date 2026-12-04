import { evaluateBudget } from './budget.js';
import { toLocalDateKey } from './parser.js';
import type {
  CachedSessionEntry,
  DailyBucket,
  GlobalOverviewData,
  HeatmapCell,
  ModelBreakdownItem,
  OrbitSettings,
  OverviewRange,
  PricingConfig,
  SessionSourceKind,
  SessionSummary,
  SubagentChildSummary,
  SubagentRollup,
  TrendBucket,
} from './types.js';

function addDaysLocal(date: Date, deltaDays: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + deltaDays);
  return copy;
}

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getMondayKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return formatDateKey(dt);
}

function getRangeCutoffDateKey(range: OverviewRange, now: Date): string | null {
  if (range === 'all') return null;
  const days =
    range === '7d' ? 6 : range === '30d' ? 29 : range === '90d' ? 89 : 364;
  return formatDateKey(addDaysLocal(now, -days));
}

function buildParentChildRelations(entries: CachedSessionEntry[]): {
  childrenByParent: Map<string, Map<string, { role?: string; typeName?: string }>>;
  parentOfChild: Map<string, string>;
} {
  const childrenByParent = new Map<
    string,
    Map<string, { role?: string; typeName?: string }>
  >();
  const parentOfChild = new Map<string, string>();
  const entryMap = new Map(entries.map((e) => [e.conversationId, e]));

  const link = (parentId: string, childId: string, role?: string, typeName?: string) => {
    if (parentId === childId) return;
    if (!entryMap.has(parentId) || !entryMap.has(childId)) return;
    let children = childrenByParent.get(parentId);
    if (!children) {
      children = new Map();
      childrenByParent.set(parentId, children);
    }
    const existing = children.get(childId);
    children.set(childId, {
      role: role || existing?.role,
      typeName: typeName || existing?.typeName,
    });
    if (!parentOfChild.has(childId)) {
      parentOfChild.set(childId, parentId);
    }
  };

  for (const entry of entries) {
    for (const ref of entry.spawnedSubagents) {
      link(entry.conversationId, ref.conversationId, ref.role, ref.typeName);
    }
    if (entry.summary.parentConversationId) {
      link(entry.summary.parentConversationId, entry.conversationId);
    }
  }

  return { childrenByParent, parentOfChild };
}

function makeRollup(
  parentEntry: CachedSessionEntry,
  childLinks: Map<string, { role?: string; typeName?: string }>,
  entryMap: Map<string, CachedSessionEntry>,
): SubagentRollup {
  const mainTokens =
    parentEntry.summary.totalNewInputTokens +
    parentEntry.summary.totalCacheReadTokens +
    parentEntry.summary.totalOutputTokens;

  const children: SubagentChildSummary[] = [];
  let subagentsCostUsd = 0;
  let subagentsCostVnd = 0;
  let subagentsTokens = 0;

  for (const [childId, info] of childLinks.entries()) {
    const child = entryMap.get(childId);
    if (!child) continue;
    const childTokens =
      child.summary.totalNewInputTokens +
      child.summary.totalCacheReadTokens +
      child.summary.totalOutputTokens;

    subagentsCostUsd += child.summary.totalCostUsd;
    subagentsCostVnd += child.summary.totalCostVnd;
    subagentsTokens += childTokens;

    children.push({
      conversationId: child.conversationId,
      title: child.summary.title,
      role: info.role,
      typeName: info.typeName,
      activeModelDisplayName: child.summary.activeModelDisplayName,
      plannerStepCount: child.summary.plannerStepCount,
      totalTokens: childTokens,
      totalCostUsd: child.summary.totalCostUsd,
      totalCostVnd: child.summary.totalCostVnd,
      optimumScore: child.summary.optimumScore,
      optimumStatus: child.summary.optimumStatus,
      isLikelyActive: child.summary.isLikelyActive,
    });
  }

  children.sort((a, b) => b.totalCostUsd - a.totalCostUsd);

  return {
    parentId: parentEntry.conversationId,
    parentTitle: parentEntry.summary.title,
    mainCostUsd: parentEntry.summary.totalCostUsd,
    mainCostVnd: parentEntry.summary.totalCostVnd,
    mainTokens,
    subagentCount: children.length,
    subagentsCostUsd,
    subagentsCostVnd,
    subagentsTokens,
    combinedCostUsd: parentEntry.summary.totalCostUsd + subagentsCostUsd,
    combinedCostVnd: parentEntry.summary.totalCostVnd + subagentsCostVnd,
    combinedTokens: mainTokens + subagentsTokens,
    children,
  };
}

export function buildSubagentRollupForSession(
  conversationId: string,
  entries: CachedSessionEntry[],
): SubagentRollup | undefined {
  const entryMap = new Map(entries.map((e) => [e.conversationId, e]));
  const parentEntry = entryMap.get(conversationId);
  if (!parentEntry) return undefined;

  const { childrenByParent } = buildParentChildRelations(entries);
  const childLinks = childrenByParent.get(conversationId);
  if (!childLinks || childLinks.size === 0) return undefined;

  return makeRollup(parentEntry, childLinks, entryMap);
}

export function computeTodaySpend(
  entries: CachedSessionEntry[],
  now: Date = new Date(),
): { todayCostUsd: number; todayCostVnd: number } {
  const todayKey = formatDateKey(now);
  let todayCostUsd = 0;
  let todayCostVnd = 0;
  for (const entry of entries) {
    const bucket = entry.dailyBuckets[todayKey];
    if (bucket) {
      todayCostUsd += bucket.costUsd;
      todayCostVnd += bucket.costVnd;
    }
  }
  return { todayCostUsd, todayCostVnd };
}

function assignHeatmapLevels(cells: HeatmapCell[]): void {
  const nonZeroCosts = cells
    .map((c) => c.costUsd)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (nonZeroCosts.length === 0) return;

  const q1 = nonZeroCosts[Math.floor((nonZeroCosts.length - 1) * 0.25)];
  const q2 = nonZeroCosts[Math.floor((nonZeroCosts.length - 1) * 0.5)];
  const q3 = nonZeroCosts[Math.floor((nonZeroCosts.length - 1) * 0.75)];

  for (const cell of cells) {
    if (cell.costUsd <= 0 && cell.tokens <= 0) {
      cell.level = 0;
    } else if (cell.costUsd <= q1) {
      cell.level = 1;
    } else if (cell.costUsd <= q2) {
      cell.level = 2;
    } else if (cell.costUsd <= q3) {
      cell.level = 3;
    } else {
      cell.level = 4;
    }
  }
}

export function buildGlobalOverview(
  allEntries: CachedSessionEntry[],
  pricing: PricingConfig,
  settings: OrbitSettings,
  options: { range?: OverviewRange; source?: 'all' | SessionSourceKind; now?: Date } = {},
): GlobalOverviewData {
  const range: OverviewRange = options.range || '30d';
  const source: 'all' | SessionSourceKind = options.source || 'all';
  const now = options.now || new Date();

  const { todayCostUsd, todayCostVnd } = computeTodaySpend(allEntries, now);
  const filteredEntries =
    source === 'all' ? allEntries : allEntries.filter((e) => e.source === source);

  const entryMap = new Map(filteredEntries.map((e) => [e.conversationId, e]));
  const { childrenByParent, parentOfChild } = buildParentChildRelations(filteredEntries);

  const enrichedSummaries: SessionSummary[] = filteredEntries.map((entry) => {
    const childCount = childrenByParent.get(entry.conversationId)?.size ?? 0;
    const inferredParent = parentOfChild.get(entry.conversationId);
    return {
      ...entry.summary,
      subagentCount: Math.max(entry.summary.subagentCount, childCount),
      parentConversationId: entry.summary.parentConversationId || inferredParent,
    };
  });

  // Aggregate daily buckets across filtered sessions
  const dayAgg = new Map<string, DailyBucket & { sessionIds: Set<string> }>();
  for (const entry of filteredEntries) {
    for (const [dateKey, bucket] of Object.entries(entry.dailyBuckets)) {
      let cur = dayAgg.get(dateKey);
      if (!cur) {
        cur = {
          date: dateKey,
          steps: 0,
          tokens: 0,
          costUsd: 0,
          costVnd: 0,
          savingsUsd: 0,
          sessionIds: new Set<string>(),
        };
        dayAgg.set(dateKey, cur);
      }
      cur.steps += bucket.steps;
      cur.tokens += bucket.tokens;
      cur.costUsd += bucket.costUsd;
      cur.costVnd += bucket.costVnd;
      cur.savingsUsd += bucket.savingsUsd;
      cur.sessionIds.add(entry.conversationId);
    }
  }

  // 53-week (371-day) Heatmap ending today
  const heatmap: HeatmapCell[] = [];
  for (let offset = -370; offset <= 0; offset += 1) {
    const key = formatDateKey(addDaysLocal(now, offset));
    const agg = dayAgg.get(key);
    heatmap.push({
      date: key,
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      sessions: agg?.sessionIds.size ?? 0,
      level: 0,
    });
  }
  assignHeatmapLevels(heatmap);

  // Daily trend (last 30 days)
  const dailyTrend: TrendBucket[] = [];
  for (let offset = -29; offset <= 0; offset += 1) {
    const key = formatDateKey(addDaysLocal(now, offset));
    const agg = dayAgg.get(key);
    dailyTrend.push({
      key,
      label: key.slice(5), // MM-DD
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      savingsUsd: agg?.savingsUsd ?? 0,
      sessions: agg?.sessionIds.size ?? 0,
    });
  }

  // Weekly trend (last 16 weeks)
  const weekAgg = new Map<string, TrendBucket & { sessionIds: Set<string> }>();
  for (const agg of dayAgg.values()) {
    const wk = getMondayKey(agg.date);
    let cur = weekAgg.get(wk);
    if (!cur) {
      cur = {
        key: wk,
        label: wk.slice(5),
        steps: 0,
        tokens: 0,
        costUsd: 0,
        costVnd: 0,
        savingsUsd: 0,
        sessions: 0,
        sessionIds: new Set<string>(),
      };
      weekAgg.set(wk, cur);
    }
    cur.steps += agg.steps;
    cur.tokens += agg.tokens;
    cur.costUsd += agg.costUsd;
    cur.costVnd += agg.costVnd;
    cur.savingsUsd += agg.savingsUsd;
    for (const id of agg.sessionIds) cur.sessionIds.add(id);
  }
  const weeklyTrend: TrendBucket[] = [];
  const currentMondayKey = getMondayKey(formatDateKey(now));
  const [cmY, cmM, cmD] = currentMondayKey.split('-').map(Number);
  const currentMonday = new Date(cmY, cmM - 1, cmD);
  for (let w = -15; w <= 0; w += 1) {
    const wk = formatDateKey(addDaysLocal(currentMonday, w * 7));
    const agg = weekAgg.get(wk);
    weeklyTrend.push({
      key: wk,
      label: wk.slice(5),
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      savingsUsd: agg?.savingsUsd ?? 0,
      sessions: agg?.sessionIds.size ?? 0,
    });
  }

  // Monthly trend (last 12 months)
  const monthAgg = new Map<string, TrendBucket & { sessionIds: Set<string> }>();
  for (const agg of dayAgg.values()) {
    const mk = agg.date.slice(0, 7); // YYYY-MM
    let cur = monthAgg.get(mk);
    if (!cur) {
      cur = {
        key: mk,
        label: mk,
        steps: 0,
        tokens: 0,
        costUsd: 0,
        costVnd: 0,
        savingsUsd: 0,
        sessions: 0,
        sessionIds: new Set<string>(),
      };
      monthAgg.set(mk, cur);
    }
    cur.steps += agg.steps;
    cur.tokens += agg.tokens;
    cur.costUsd += agg.costUsd;
    cur.costVnd += agg.costVnd;
    cur.savingsUsd += agg.savingsUsd;
    for (const id of agg.sessionIds) cur.sessionIds.add(id);
  }
  const monthlyTrend: TrendBucket[] = [];
  for (let m = -11; m <= 0; m += 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() + m, 1);
    const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const agg = monthAgg.get(mk);
    monthlyTrend.push({
      key: mk,
      label: mk,
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      savingsUsd: agg?.savingsUsd ?? 0,
      sessions: agg?.sessionIds.size ?? 0,
    });
  }

  // Filter sessions & totals by selected OverviewRange
  const cutoffKey = getRangeCutoffDateKey(range, now);
  const sessionsInRange = enrichedSummaries.filter((s) => {
    if (!cutoffKey) return true;
    const entry = entryMap.get(s.conversationId);
    if (!entry) return false;
    const keys = Object.keys(entry.dailyBuckets);
    if (keys.length === 0) {
      return toLocalDateKey(s.mtimeMs) >= cutoffKey;
    }
    return keys.some((k) => k >= cutoffKey);
  });

  let totalSteps = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalCostVnd = 0;
  let totalSavingsUsd = 0;
  const modelAgg = new Map<string, { steps: number; tokens: number; costUsd: number; costVnd: number }>();

  for (const s of sessionsInRange) {
    const entry = entryMap.get(s.conversationId);
    if (!entry) continue;

    // Sum daily buckets in range so multi-day sessions split accurately
    let matchedBuckets = false;
    for (const [dateKey, bucket] of Object.entries(entry.dailyBuckets)) {
      if (cutoffKey && dateKey < cutoffKey) continue;
      matchedBuckets = true;
      totalSteps += bucket.steps;
      totalTokens += bucket.tokens;
      totalCostUsd += bucket.costUsd;
      totalCostVnd += bucket.costVnd;
      totalSavingsUsd += bucket.savingsUsd;
    }
    if (!matchedBuckets) {
      totalSteps += s.plannerStepCount;
      totalTokens += s.totalNewInputTokens + s.totalCacheReadTokens + s.totalOutputTokens;
      totalCostUsd += s.totalCostUsd;
      totalCostVnd += s.totalCostVnd;
      totalSavingsUsd += s.cacheSavingsUsd;
    }

    for (const [modelName, mb] of Object.entries(entry.modelBuckets)) {
      const cur = modelAgg.get(modelName) || { steps: 0, tokens: 0, costUsd: 0, costVnd: 0 };
      cur.steps += mb.steps;
      cur.tokens += mb.tokens;
      cur.costUsd += mb.costUsd;
      cur.costVnd += mb.costVnd;
      modelAgg.set(modelName, cur);
    }
  }

  const modelBreakdown: ModelBreakdownItem[] = Array.from(modelAgg.entries())
    .map(([model, agg]) => ({
      model,
      steps: agg.steps,
      tokens: agg.tokens,
      costUsd: agg.costUsd,
      costVnd: agg.costVnd,
      sharePct: totalCostUsd > 0 ? (agg.costUsd / totalCostUsd) * 100 : 0,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);

  const subagentRollups: SubagentRollup[] = [];
  for (const [parentId, childLinks] of childrenByParent.entries()) {
    const parentEntry = entryMap.get(parentId);
    if (!parentEntry || childLinks.size === 0) continue;
    subagentRollups.push(makeRollup(parentEntry, childLinks, entryMap));
  }
  subagentRollups.sort((a, b) => b.combinedCostUsd - a.combinedCostUsd);

  const subagentSessionCount = sessionsInRange.filter((s) => Boolean(s.parentConversationId)).length;
  const mainSessionCount = sessionsInRange.length - subagentSessionCount;
  const latestSessionCostUsd = sessionsInRange[0]?.totalCostUsd ?? 0;

  return {
    range,
    source,
    currency: pricing.currency,
    totals: {
      sessionCount: sessionsInRange.length,
      mainSessionCount,
      subagentSessionCount,
      totalSteps,
      totalTokens,
      totalCostUsd,
      totalCostVnd,
      totalSavingsUsd,
      totalSavingsVnd: totalSavingsUsd * pricing.currency.usdToVnd,
      todayCostUsd,
      todayCostVnd,
    },
    heatmap,
    trends: {
      daily: dailyTrend,
      weekly: weeklyTrend,
      monthly: monthlyTrend,
    },
    modelBreakdown,
    subagentRollups,
    sessions: sessionsInRange,
    budget: evaluateBudget(latestSessionCostUsd, todayCostUsd, settings, pricing.currency.usdToVnd),
  };
}
