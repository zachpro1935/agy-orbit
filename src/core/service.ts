import {
  buildGlobalOverview,
  buildSubagentRollupForSession,
  computeTodaySpend,
} from './analytics.js';
import { AnnotationsReader } from './annotations.js';
import { evaluateBudget } from './budget.js';
import { ConversationServiceClient } from './conversationService.js';
import { formatSessionExport } from './export.js';
import { buildHandoffPayload } from './handoff.js';
import { OrbitIndexCache } from './indexCache.js';
import { IncrementalTranscriptParser } from './parser.js';
import { resolveScanRoots } from './paths.js';
import { buildQuotaOverview } from './quota.js';
import { SessionScanner } from './scanner.js';
import { OrbitStore } from './store.js';
import type {
  CachedSessionEntry,
  ExportFormat,
  GlobalOverviewData,
  HandoffPayload,
  OrbitSettings,
  OverviewRange,
  PricingConfig,
  QuotaOverview,
  SessionDetail,
  SessionSourceKind,
  SessionSummary,
  UpdateCheckResult,
} from './types.js';
import { checkForUpdates } from './updates.js';

export class OrbitService {
  public readonly store: OrbitStore;
  public readonly parser: IncrementalTranscriptParser;
  public readonly lsClient: ConversationServiceClient;
  public readonly annotations: AnnotationsReader;
  public readonly scanner: SessionScanner;
  public readonly indexCache: OrbitIndexCache;

  constructor(dataDir: string, public readonly version = '0.1.0') {
    this.store = new OrbitStore(dataDir);
    this.parser = new IncrementalTranscriptParser();
    this.lsClient = new ConversationServiceClient();
    this.annotations = new AnnotationsReader();
    this.scanner = new SessionScanner(this.parser, this.lsClient, this.annotations);
    this.indexCache = new OrbitIndexCache(dataDir, this.annotations);
  }

  private async syncCachedEntries(): Promise<{
    entries: CachedSessionEntry[];
    settings: OrbitSettings;
    pricing: PricingConfig;
  }> {
    const [settings, pricing] = await Promise.all([
      this.store.getSettings(),
      this.store.getPricing(),
    ]);
    const [discovered, lsMetaMap] = await Promise.all([
      this.scanner.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService),
    ]);
    const entries = await this.indexCache.sync(
      discovered,
      lsMetaMap,
      this.parser,
      pricing,
      settings,
    );
    return { entries, settings, pricing };
  }

  async listSessions(limit = 60): Promise<SessionSummary[]> {
    const { entries } = await this.syncCachedEntries();
    return entries.slice(0, limit).map((e) => e.summary);
  }

  async getQuota(): Promise<QuotaOverview> {
    const { entries, settings } = await this.syncCachedEntries();
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    return buildQuotaOverview(userStatus, entries);
  }

  async getOverview(
    options: { range?: OverviewRange; source?: 'all' | SessionSourceKind } = {},
  ): Promise<GlobalOverviewData> {
    const { entries, settings, pricing } = await this.syncCachedEntries();
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    const overview = buildGlobalOverview(entries, pricing, settings, options);
    overview.quota = buildQuotaOverview(userStatus, entries);
    return overview;
  }

  async getSession(conversationId?: string): Promise<SessionDetail | null> {
    const [{ entries, settings, pricing }, detail] = await Promise.all([
      this.syncCachedEntries(),
      (async () => {
        const [s, p] = await Promise.all([this.store.getSettings(), this.store.getPricing()]);
        return this.scanner.getSessionDetail(conversationId, s, p);
      })(),
    ]);

    if (!detail) return null;

    const { todayCostUsd, todayCostVnd } = computeTodaySpend(entries);
    const subagentRollup = buildSubagentRollupForSession(
      detail.summary.conversationId,
      entries,
    );
    const budget = evaluateBudget(
      detail.summary.totalCostUsd,
      todayCostUsd,
      settings,
      pricing.currency.usdToVnd,
    );
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    const quota = buildQuotaOverview(userStatus, entries);

    // Ensure child subagent title enrichment from indexCache is reflected in SessionDetail too
    const cachedSummary = entries.find(
      (e) => e.conversationId === detail.summary.conversationId,
    )?.summary;
    if (cachedSummary) {
      detail.summary.title = cachedSummary.title;
      detail.summary.parentConversationId = cachedSummary.parentConversationId;
    }

    if (subagentRollup) {
      detail.summary.subagentCount = subagentRollup.subagentCount;
    }

    return {
      ...detail,
      subagentRollup,
      budget,
      quota,
      todayCostUsd,
      todayCostVnd,
    };
  }

  async getHandoff(conversationId?: string): Promise<HandoffPayload | null> {
    const detail = await this.getSession(conversationId);
    if (!detail) return null;
    const [settings, pricing] = await Promise.all([
      this.store.getSettings(),
      this.store.getPricing(),
    ]);
    const parsed = await this.parser.parseFile(
      detail.summary.transcriptPath,
      pricing,
      settings,
    );
    return buildHandoffPayload(detail, parsed.handoffContext);
  }

  async createHandoffConversation(
    prompt: string,
    title?: string,
  ): Promise<{ ok: boolean; conversationId?: string; error?: string }> {
    return this.lsClient.createConversation(prompt, title);
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    return checkForUpdates(this.version);
  }

  async getSettings(): Promise<OrbitSettings> {
    return this.store.getSettings();
  }

  async saveSettings(patch: Partial<OrbitSettings>): Promise<OrbitSettings> {
    return this.store.saveSettings(patch);
  }

  async getPricing(): Promise<PricingConfig> {
    return this.store.getPricing();
  }

  async savePricing(rawConfig: unknown): Promise<PricingConfig> {
    return this.store.savePricing(rawConfig);
  }

  async resetPricing(): Promise<PricingConfig> {
    return this.store.resetPricing();
  }

  async exportSession(
    conversationId: string | undefined,
    format: ExportFormat,
  ): Promise<{ filename: string; mimeType: string; content: string } | null> {
    const detail = await this.getSession(conversationId);
    if (!detail) return null;
    return formatSessionExport(detail, format);
  }

  async getWatchRoots(): Promise<string[]> {
    const settings = await this.store.getSettings();
    return resolveScanRoots(settings).map((r) => r.rootDir);
  }
}
