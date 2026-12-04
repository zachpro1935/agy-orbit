import type { RawClientModelConfig, RawUserStatus } from './conversationService.js';
import type {
  CachedSessionEntry,
  QuotaOverview,
  QuotaPool,
  RollingUsageWindow,
} from './types.js';

function classifyPoolFamily(cfg: RawClientModelConfig): {
  familyKey: string;
  familyLabel: string;
  order: number;
} {
  const id = (cfg.modelId || '').toLowerCase();
  const label = (cfg.label || '').toLowerCase();

  if (
    id.includes('gemini-4') ||
    id.includes('orchestrator') ||
    label.includes('gemini 4') ||
    label.includes('orchestrator')
  ) {
    return {
      familyKey: 'gemini-4',
      familyLabel: 'Gemini 4 & Orchestrator',
      order: 1,
    };
  }
  if (id.includes('gemini-3') || label.includes('gemini 3')) {
    return { familyKey: 'gemini-3', familyLabel: 'Gemini 3', order: 2 };
  }
  if (id.includes('claude-opus-5') || id.includes('claude-sonnet-5') || label.includes('claude') && label.includes('5.5')) {
    return { familyKey: 'claude-5', familyLabel: 'Claude 5.5', order: 3 };
  }
  if (id.includes('claude') || label.includes('claude')) {
    return { familyKey: 'claude', familyLabel: 'Claude', order: 4 };
  }
  if (id.includes('gpt') || id.startsWith('o3') || label.includes('gpt')) {
    return { familyKey: 'openai', familyLabel: 'OpenAI / GPT', order: 5 };
  }

  const baseLabel = (cfg.label || cfg.modelId || 'Other').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return {
    familyKey: `other-${baseLabel.toLowerCase()}`,
    familyLabel: baseLabel || 'Other',
    order: 9,
  };
}

export function dedupeQuotaPools(configs: RawClientModelConfig[]): QuotaPool[] {
  interface Accum {
    id: string;
    label: string;
    order: number;
    models: Set<string>;
    remainingPct: number;
    resetTime?: string;
  }

  const grouped = new Map<string, Accum>();

  for (const cfg of configs) {
    const frac = cfg.quotaInfo?.remainingFraction;
    if (typeof frac !== 'number' || !Number.isFinite(frac)) continue;

    const resetTime = cfg.quotaInfo?.resetTime || undefined;
    const { familyKey, familyLabel, order } = classifyPoolFamily(cfg);
    const pctRounded = Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10; // e.g. 85.8%
    const groupKey = `${familyKey}::${pctRounded.toFixed(1)}::${resetTime || ''}`;

    let acc = grouped.get(groupKey);
    if (!acc) {
      acc = {
        id: groupKey,
        label: familyLabel,
        order,
        models: new Set<string>(),
        remainingPct: pctRounded,
        resetTime,
      };
      grouped.set(groupKey, acc);
    }

    const shortLabel = (cfg.label || cfg.modelId || '').trim();
    if (shortLabel) {
      acc.models.add(shortLabel);
    }
  }

  return Array.from(grouped.values())
    .sort((a, b) => a.order - b.order || a.remainingPct - b.remainingPct)
    .map((acc) => ({
      id: acc.id,
      label: acc.label,
      models: Array.from(acc.models),
      remainingPct: acc.remainingPct,
      usedPct: Math.max(0, Math.round((100 - acc.remainingPct) * 10) / 10),
      resetTime: acc.resetTime,
    }));
}

export function computeRollingUsage(
  entries: CachedSessionEntry[],
  windowHours: number,
  now: Date = new Date(),
): RollingUsageWindow {
  const cutoffMs = now.getTime() - windowHours * 3_600_000;
  let steps = 0;
  let tokens = 0;
  let costUsd = 0;
  let costVnd = 0;
  let sessions = 0;

  for (const entry of entries) {
    let matchedSession = false;
    const buckets = entry.hourlyBuckets || {};
    for (const bucket of Object.values(buckets)) {
      if (bucket.timestampMs + 3_599_999 >= cutoffMs) {
        steps += bucket.steps;
        tokens += bucket.tokens;
        costUsd += bucket.costUsd;
        costVnd += bucket.costVnd;
        matchedSession = true;
      }
    }
    if (matchedSession) {
      sessions += 1;
    }
  }

  return {
    windowHours,
    steps,
    tokens,
    costUsd,
    costVnd,
    sessions,
  };
}

export function buildQuotaOverview(
  userStatus: RawUserStatus | null,
  entries: CachedSessionEntry[],
  now: Date = new Date(),
): QuotaOverview {
  const rolling5h = computeRollingUsage(entries, 5, now);
  const rolling7d = computeRollingUsage(entries, 24 * 7, now);
  const fetchedAt = now.toISOString();

  if (!userStatus) {
    return {
      liveAvailable: false,
      pools: [],
      rolling5h,
      rolling7d,
      fetchedAt,
      note: "Antigravity does not currently pass local session API credentials to MCP plugins, so live % quota cannot be fetched inside the plugin panel. View live 5h / Weekly % in Antigravity's Usage menu; local 5h & 7d transcript totals are shown below.",
    };
  }

  const planInfo = userStatus.planStatus?.planInfo;
  const pools = dedupeQuotaPools(userStatus.cascadeModelConfigData?.clientModelConfigs || []);

  return {
    liveAvailable: true,
    planName: planInfo?.planName,
    teamsTier: planInfo?.teamsTier,
    availablePromptCredits: userStatus.planStatus?.availablePromptCredits,
    monthlyPromptCredits: planInfo?.monthlyPromptCredits,
    availableFlowCredits: userStatus.planStatus?.availableFlowCredits,
    monthlyFlowCredits: planInfo?.monthlyFlowCredits,
    pools,
    rolling5h,
    rolling7d,
    fetchedAt,
  };
}
