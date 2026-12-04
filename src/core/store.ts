import fs from 'node:fs/promises';
import path from 'node:path';
import { cloneDefaultPricing, cloneDefaultSettings } from './defaults.js';
import { ensureDir } from './paths.js';
import type { ModelPricingEntry, OrbitSettings, PricingConfig } from './types.js';

function clampPositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function clampPort(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535) {
    return value;
  }
  return fallback;
}

export function mergeSettings(base: OrbitSettings, patch?: Partial<OrbitSettings>): OrbitSettings {
  if (!patch || typeof patch !== 'object') return base;

  const opt = patch.optimum;
  const weights = opt?.weights;
  const web = patch.webMirror;
  const bgt = patch.budgets;

  return {
    version: 1,
    billingMode:
      patch.billingMode === 'api' || patch.billingMode === 'subscription'
        ? patch.billingMode
        : base.billingMode,
    optimum: {
      effectiveContextLimit: Math.max(
        10_000,
        clampPositive(opt?.effectiveContextLimit, base.optimum.effectiveContextLimit),
      ),
      minStepsForScore: Math.max(
        1,
        Math.round(clampPositive(opt?.minStepsForScore, base.optimum.minStepsForScore)),
      ),
      continueThreshold: Math.min(
        100,
        Math.max(10, clampPositive(opt?.continueThreshold, base.optimum.continueThreshold)),
      ),
      nearLimitThreshold: Math.min(
        99,
        Math.max(5, clampPositive(opt?.nearLimitThreshold, base.optimum.nearLimitThreshold)),
      ),
      turnDepthSoftLimit: Math.max(
        3,
        Math.round(clampPositive(opt?.turnDepthSoftLimit, base.optimum.turnDepthSoftLimit)),
      ),
      creepBaselineTokens: Math.max(
        1_000,
        clampPositive(opt?.creepBaselineTokens, base.optimum.creepBaselineTokens),
      ),
      weights: {
        context: clampPositive(weights?.context, base.optimum.weights.context),
        cache: clampPositive(weights?.cache, base.optimum.weights.cache),
        creep: clampPositive(weights?.creep, base.optimum.weights.creep),
        depth: clampPositive(weights?.depth, base.optimum.weights.depth),
      },
    },
    webMirror: {
      autoStart: typeof web?.autoStart === 'boolean' ? web.autoStart : base.webMirror.autoStart,
      port: clampPort(web?.port, base.webMirror.port),
    },
    budgets: {
      enabled: typeof bgt?.enabled === 'boolean' ? bgt.enabled : base.budgets.enabled,
      sessionUsdLimit: clampPositive(bgt?.sessionUsdLimit, base.budgets.sessionUsdLimit),
      dailyUsdLimit: clampPositive(bgt?.dailyUsdLimit, base.budgets.dailyUsdLimit),
      warnAtPct: Math.min(100, Math.max(10, clampPositive(bgt?.warnAtPct, base.budgets.warnAtPct))),
      browserNotify:
        typeof bgt?.browserNotify === 'boolean' ? bgt.browserNotify : base.budgets.browserNotify,
    },
    extraScanRoots: Array.isArray(patch.extraScanRoots)
      ? patch.extraScanRoots.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : base.extraScanRoots,
    enableConversationService:
      typeof patch.enableConversationService === 'boolean'
        ? patch.enableConversationService
        : base.enableConversationService,
    pollIntervalMs: Math.max(
      500,
      Math.min(30_000, clampPositive(patch.pollIntervalMs, base.pollIntervalMs)),
    ),
  };
}

function sanitizeModelEntry(raw: unknown): ModelPricingEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;

  const entry: ModelPricingEntry = {
    id: item.id.trim(),
    displayName:
      typeof item.displayName === 'string' && item.displayName.trim()
        ? item.displayName.trim()
        : item.id.trim(),
    contextWindow: Math.max(4_096, clampPositive(item.contextWindow, 1_000_000)),
    inputPer1M: clampPositive(item.inputPer1M, 1.25),
    cacheReadPer1M: clampPositive(item.cacheReadPer1M, 0.125),
    outputPer1M: clampPositive(item.outputPer1M, 10.0),
  };

  if (
    typeof item.longContextThreshold === 'number' &&
    Number.isFinite(item.longContextThreshold) &&
    item.longContextThreshold > 0 &&
    item.longContextRates &&
    typeof item.longContextRates === 'object'
  ) {
    const lcr = item.longContextRates as Record<string, unknown>;
    entry.longContextThreshold = item.longContextThreshold;
    entry.longContextRates = {
      inputPer1M: clampPositive(lcr.inputPer1M, entry.inputPer1M),
      cacheReadPer1M: clampPositive(lcr.cacheReadPer1M, entry.cacheReadPer1M),
      outputPer1M: clampPositive(lcr.outputPer1M, entry.outputPer1M),
    };
  }

  return entry;
}

export function sanitizePricingConfig(raw: unknown): PricingConfig {
  const defaults = cloneDefaultPricing();
  if (!raw || typeof raw !== 'object') return defaults;
  const data = raw as Record<string, unknown>;

  const cur = (data.currency && typeof data.currency === 'object' ? data.currency : {}) as Record<
    string,
    unknown
  >;
  const fb = (data.fallback && typeof data.fallback === 'object' ? data.fallback : {}) as Record<
    string,
    unknown
  >;

  const models = Array.isArray(data.models)
    ? data.models.map(sanitizeModelEntry).filter((m): m is ModelPricingEntry => m !== null)
    : defaults.models;

  return {
    version: 1,
    currency: {
      primary: 'USD',
      secondary: 'VND',
      usdToVnd: Math.max(1, clampPositive(cur.usdToVnd, defaults.currency.usdToVnd)),
    },
    fallback: {
      displayName:
        typeof fb.displayName === 'string' && fb.displayName.trim()
          ? fb.displayName.trim()
          : defaults.fallback.displayName,
      contextWindow: Math.max(
        4_096,
        clampPositive(fb.contextWindow, defaults.fallback.contextWindow),
      ),
      inputPer1M: clampPositive(fb.inputPer1M, defaults.fallback.inputPer1M),
      cacheReadPer1M: clampPositive(fb.cacheReadPer1M, defaults.fallback.cacheReadPer1M),
      outputPer1M: clampPositive(fb.outputPer1M, defaults.fallback.outputPer1M),
    },
    models: models.length > 0 ? models : defaults.models,
  };
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fs.rename(tmpPath, filePath);
}

export class OrbitStore {
  public readonly settingsPath: string;
  public readonly pricingPath: string;
  private settingsCache: OrbitSettings | null = null;
  private pricingCache: PricingConfig | null = null;
  public revision = 1;

  constructor(public readonly dataDir: string) {
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.pricingPath = path.join(dataDir, 'pricing.json');
  }

  async getSettings(): Promise<OrbitSettings> {
    if (this.settingsCache) return this.settingsCache;
    const defaults = cloneDefaultSettings();
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<OrbitSettings>;
      this.settingsCache = mergeSettings(defaults, parsed);
    } catch {
      this.settingsCache = defaults;
    }
    return this.settingsCache;
  }

  async saveSettings(patch: Partial<OrbitSettings>): Promise<OrbitSettings> {
    const current = await this.getSettings();
    const updated = mergeSettings(current, patch);
    await atomicWriteJson(this.settingsPath, updated);
    this.settingsCache = updated;
    this.revision += 1;
    return updated;
  }

  async getPricing(): Promise<PricingConfig> {
    if (this.pricingCache) return this.pricingCache;
    const defaults = cloneDefaultPricing();
    try {
      const raw = await fs.readFile(this.pricingPath, 'utf8');
      const parsed = JSON.parse(raw);
      this.pricingCache = sanitizePricingConfig(parsed);
    } catch {
      this.pricingCache = defaults;
    }
    return this.pricingCache;
  }

  async savePricing(rawConfig: unknown): Promise<PricingConfig> {
    const sanitized = sanitizePricingConfig(rawConfig);
    await atomicWriteJson(this.pricingPath, sanitized);
    this.pricingCache = sanitized;
    this.revision += 1;
    return sanitized;
  }

  async resetPricing(): Promise<PricingConfig> {
    const defaults = cloneDefaultPricing();
    await atomicWriteJson(this.pricingPath, defaults);
    this.pricingCache = defaults;
    this.revision += 1;
    return defaults;
  }
}
