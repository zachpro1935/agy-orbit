import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AnnotationsReader, LocalAnnotation } from './annotations.js';
import type { IncrementalTranscriptParser, ParsedTranscriptResult } from './parser.js';
import { ensureDir } from './paths.js';
import type { DiscoveredTranscript } from './scanner.js';
import type {
  CachedSessionEntry,
  ConversationMetadata,
  IndexCacheFile,
  OrbitSettings,
  PricingConfig,
  SessionSummary,
} from './types.js';

export function computeConfigFingerprint(
  pricing: PricingConfig,
  settings: OrbitSettings,
): string {
  const payload = JSON.stringify({
    pricing,
    optimum: settings.optimum,
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function resolveSessionTitle(
  conversationId: string,
  meta?: ConversationMetadata,
  annotation?: LocalAnnotation | null,
  firstUserSnippet?: string,
): string {
  return (
    meta?.title ||
    annotation?.title ||
    meta?.summary ||
    firstUserSnippet ||
    `Session ${conversationId.slice(0, 8)}`
  );
}

export function buildSummaryFromParsed(
  item: DiscoveredTranscript,
  parsed: ParsedTranscriptResult,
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

export class OrbitIndexCache {
  public readonly cachePath: string;
  private cache: IndexCacheFile | null = null;
  public lastSyncParseCount = 0;

  constructor(
    dataDir: string,
    private readonly annotationsReader?: AnnotationsReader,
  ) {
    this.cachePath = path.join(dataDir, 'index-cache.json');
  }

  async load(fingerprint: string): Promise<IndexCacheFile> {
    if (this.cache && this.cache.configFingerprint === fingerprint) {
      return this.cache;
    }

    try {
      const raw = await fs.readFile(this.cachePath, 'utf8');
      const parsed = JSON.parse(raw) as IndexCacheFile;
      if (
        parsed &&
        parsed.version === 2 &&
        parsed.configFingerprint === fingerprint &&
        parsed.entries &&
        typeof parsed.entries === 'object'
      ) {
        this.cache = parsed;
        return parsed;
      }
    } catch {
      // Cache absent or corrupt — rebuild cleanly
    }

    this.cache = {
      version: 2,
      configFingerprint: fingerprint,
      entries: {},
    };
    return this.cache;
  }

  private async save(file: IndexCacheFile): Promise<void> {
    await ensureDir(path.dirname(this.cachePath));
    const tmpPath = `${this.cachePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    await fs.writeFile(tmpPath, JSON.stringify(file), 'utf8');
    await fs.rename(tmpPath, this.cachePath);
  }

  async sync(
    discovered: DiscoveredTranscript[],
    lsMetaMap: Map<string, ConversationMetadata>,
    parser: IncrementalTranscriptParser,
    pricing: PricingConfig,
    settings: OrbitSettings,
  ): Promise<CachedSessionEntry[]> {
    const fingerprint = computeConfigFingerprint(pricing, settings);
    const cacheFile = await this.load(fingerprint);
    let dirty = false;
    let parseCount = 0;

    const currentIds = new Set(discovered.map((d) => d.conversationId));
    for (const existingId of Object.keys(cacheFile.entries)) {
      if (!currentIds.has(existingId)) {
        delete cacheFile.entries[existingId];
        dirty = true;
      }
    }

    const entries: CachedSessionEntry[] = [];

    for (const item of discovered) {
      let statSize = 0;
      let statMtime = item.mtimeMs;
      try {
        const st = await fs.stat(item.transcriptPath);
        statSize = st.size;
        statMtime = st.mtimeMs;
      } catch {
        continue;
      }

      const meta = lsMetaMap.get(item.conversationId);
      const annotation = this.annotationsReader
        ? await this.annotationsReader.read(item.conversationId)
        : null;
      const cached = cacheFile.entries[item.conversationId];

      if (
        cached &&
        cached.mtimeMs === statMtime &&
        cached.size === statSize &&
        cached.transcriptPath === item.transcriptPath
      ) {
        const refreshedSummary: SessionSummary = {
          ...cached.summary,
          title: resolveSessionTitle(
            item.conversationId,
            meta,
            annotation,
            cached.firstUserSnippet,
          ),
          isLikelyActive:
            meta?.runState === 'RUN_STATE_RUNNING' || Date.now() - statMtime < 60_000,
          runState: meta?.runState ?? cached.summary.runState,
          projectId: meta?.projectId ?? cached.summary.projectId,
          tags: meta?.tags && meta.tags.length > 0 ? meta.tags : cached.summary.tags,
          parentConversationId:
            meta?.parentConversationId ?? cached.summary.parentConversationId,
          planExecute: annotation?.planExecute ?? cached.summary.planExecute,
          archived: annotation?.archived ?? cached.summary.archived,
          lastUserViewMs: annotation?.lastUserViewMs ?? cached.summary.lastUserViewMs,
        };
        const updatedEntry: CachedSessionEntry = {
          ...cached,
          summary: refreshedSummary,
        };
        cacheFile.entries[item.conversationId] = updatedEntry;
        entries.push(updatedEntry);
        continue;
      }

      try {
        const parsed = await parser.parseFile(item.transcriptPath, pricing, settings);
        parseCount += 1;
        const summary = buildSummaryFromParsed(item, parsed, meta, annotation);
        const nextEntry: CachedSessionEntry = {
          conversationId: item.conversationId,
          transcriptPath: item.transcriptPath,
          source: item.source,
          mtimeMs: parsed.mtimeMs,
          size: parsed.size,
          firstUserSnippet: parsed.firstUserSnippet,
          startedAt: parsed.startedAt,
          summary,
          dailyBuckets: parsed.dailyBuckets,
          hourlyBuckets: parsed.hourlyBuckets,
          modelBuckets: parsed.modelBuckets,
          spawnedSubagents: parsed.spawnedSubagents,
        };
        cacheFile.entries[item.conversationId] = nextEntry;
        entries.push(nextEntry);
        dirty = true;
      } catch {
        // Skip unreadable file
      }
    }

    // Second pass: enrich unnamed child subagent sessions with "Subagent: <Role>"
    const entryById = new Map(entries.map((e) => [e.conversationId, e]));
    for (const parentEntry of entries) {
      for (const ref of parentEntry.spawnedSubagents) {
        const child = entryById.get(ref.conversationId);
        if (!child) continue;
        if (!child.summary.parentConversationId) {
          child.summary.parentConversationId = parentEntry.conversationId;
        }
        const fallbackPrefix = `Session ${child.conversationId.slice(0, 8)}`;
        if (child.summary.title === fallbackPrefix) {
          const label = ref.role || ref.typeName || 'Worker';
          child.summary.title = `Subagent: ${label}`;
        }
      }
    }

    this.lastSyncParseCount = parseCount;
    if (dirty) {
      await this.save(cacheFile).catch((err) => {
        console.error('[agy-orbit] Failed to persist index-cache.json:', err);
      });
    }

    return entries.slice().sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
}
