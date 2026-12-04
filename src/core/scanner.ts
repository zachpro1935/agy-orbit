import fs from 'node:fs/promises';
import type { AnnotationsReader, LocalAnnotation } from './annotations.js';
import type { ConversationServiceClient } from './conversationService.js';
import { resolveSessionTitle } from './indexCache.js';
import type { IncrementalTranscriptParser } from './parser.js';
import { getTranscriptPath, resolveScanRoots } from './paths.js';
import type {
  ConversationMetadata,
  OrbitSettings,
  PricingConfig,
  SessionDetail,
  SessionSourceKind,
  SessionSummary,
} from './types.js';

export interface DiscoveredTranscript {
  conversationId: string;
  transcriptPath: string;
  source: SessionSourceKind;
  mtimeMs: number;
}

export class SessionScanner {
  constructor(
    private readonly parser: IncrementalTranscriptParser,
    private readonly lsClient: ConversationServiceClient,
    private readonly annotationsReader?: AnnotationsReader,
  ) {}

  async discover(settings: OrbitSettings): Promise<DiscoveredTranscript[]> {
    const roots = resolveScanRoots(settings);
    const byId = new Map<string, DiscoveredTranscript>();

    for (const root of roots) {
      let entries;
      try {
        entries = await fs.readdir(root.rootDir, { withFileTypes: true });
      } catch {
        continue;
      }

      await Promise.all(
        entries.map(async (dirent) => {
          if (!dirent.isDirectory()) return;
          const id = dirent.name;
          const transcriptPath = getTranscriptPath(root.rootDir, id);
          try {
            const stat = await fs.stat(transcriptPath);
            if (!stat.isFile()) return;
            const existing = byId.get(id);
            if (!existing || stat.mtimeMs > existing.mtimeMs) {
              byId.set(id, {
                conversationId: id,
                transcriptPath,
                source: root.source,
                mtimeMs: stat.mtimeMs,
              });
            }
          } catch {
            // No transcript yet in this folder
          }
        }),
      );
    }

    return Array.from(byId.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async listSessions(
    settings: OrbitSettings,
    pricingConfig: PricingConfig,
    limit = 60,
  ): Promise<SessionSummary[]> {
    const [discovered, lsMetaMap] = await Promise.all([
      this.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService),
    ]);

    const sliced = discovered.slice(0, limit);
    const summaries = await Promise.all(
      sliced.map(async (item) => {
        try {
          const [parsed, annotation] = await Promise.all([
            this.parser.parseFile(item.transcriptPath, pricingConfig, settings),
            this.annotationsReader ? this.annotationsReader.read(item.conversationId) : null,
          ]);
          return this.buildSummary(
            item,
            parsed,
            lsMetaMap.get(item.conversationId),
            annotation,
          );
        } catch {
          return null;
        }
      }),
    );

    return summaries
      .filter((s): s is SessionSummary => s !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async getSessionDetail(
    conversationId: string | undefined,
    settings: OrbitSettings,
    pricingConfig: PricingConfig,
  ): Promise<SessionDetail | null> {
    const [discovered, lsMetaMap] = await Promise.all([
      this.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService),
    ]);

    if (discovered.length === 0) return null;

    let target: DiscoveredTranscript | undefined;
    if (conversationId) {
      target = discovered.find((d) => d.conversationId === conversationId);
    }
    if (!target) {
      // Prefer currently running session from LS metadata if available, else newest transcript
      const running = discovered.find(
        (d) => lsMetaMap.get(d.conversationId)?.runState === 'RUN_STATE_RUNNING',
      );
      target = running || discovered[0];
    }

    const [parsed, annotation] = await Promise.all([
      this.parser.parseFile(target.transcriptPath, pricingConfig, settings),
      this.annotationsReader ? this.annotationsReader.read(target.conversationId) : null,
    ]);
    const summary = this.buildSummary(
      target,
      parsed,
      lsMetaMap.get(target.conversationId),
      annotation,
    );

    return {
      summary,
      steps: parsed.steps,
      tools: parsed.tools,
      optimum: parsed.optimum,
      currency: pricingConfig.currency,
      warnings: parsed.warnings,
      todayCostUsd: parsed.totalCostUsd,
      todayCostVnd: parsed.totalCostVnd,
    };
  }

  private buildSummary(
    item: DiscoveredTranscript,
    parsed: Awaited<ReturnType<IncrementalTranscriptParser['parseFile']>>,
    meta?: ConversationMetadata,
    annotation?: LocalAnnotation | null,
  ): SessionSummary {
    const title = resolveSessionTitle(
      item.conversationId,
      meta,
      annotation,
      parsed.firstUserSnippet,
    );

    const isLikelyActive =
      meta?.runState === 'RUN_STATE_RUNNING' || Date.now() - item.mtimeMs < 60_000;

    return {
      conversationId: item.conversationId,
      title,
      source: item.source,
      transcriptPath: item.transcriptPath,
      mtimeMs: parsed.mtimeMs,
      startedAt: parsed.startedAt,
      updatedAt: new Date(parsed.mtimeMs).toISOString(),
      isLikelyActive,
      runState: meta?.runState,
      projectId: meta?.projectId,
      tags: meta?.tags || [],
      parentConversationId: meta?.parentConversationId,
      subagentCount: parsed.spawnedSubagents.length,
      planExecute: Boolean(annotation?.planExecute),
      archived: Boolean(annotation?.archived),
      lastUserViewMs: annotation?.lastUserViewMs,
      activeModel: parsed.activeModel,
      activeModelDisplayName: parsed.activeModelDisplayName,
      modelContextWindow: parsed.modelContextWindow,
      plannerStepCount: parsed.steps.length,
      turnCount: parsed.turnCount,
      currentContextTokens: parsed.currentContextTokens,
      totalNewInputTokens: parsed.totalNewInputTokens,
      totalCacheReadTokens: parsed.totalCacheReadTokens,
      totalOutputTokens: parsed.totalOutputTokens,
      cacheHitRate: parsed.cacheHitRate,
      totalCostUsd: parsed.totalCostUsd,
      totalCostVnd: parsed.totalCostVnd,
      cacheSavingsUsd: parsed.cacheSavingsUsd,
      cacheSavingsVnd: parsed.cacheSavingsVnd,
      hasEstimatedPricing: parsed.hasEstimatedPricing,
      optimumScore: parsed.optimum.score,
      optimumStatus: parsed.optimum.status,
      optimumLabel: parsed.optimum.label,
    };
  }
}
