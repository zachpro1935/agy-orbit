import fs from 'node:fs/promises';
import { calculateOptimumScore } from './optimum.js';
import { calculateStepCost, matchModelPricing } from './pricing.js';
import type {
  DailyBucket,
  HandoffContext,
  HourlyBucket,
  ModelBucket,
  OrbitSettings,
  ParsedStep,
  PricingConfig,
  RawToolCall,
  SpawnedSubagentRef,
  ToolCallRecord,
  ToolUsageStat,
  TranscriptLine,
} from './types.js';

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

interface RawEvent {
  stepIndex: number;
  source: string;
  type: string;
  status: string;
  createdAt: string;
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  hasTokens: boolean;
  toolCalls: RawToolCall[];
  contentLength: number;
  userText: string;
  assistantExcerpt: string;
  genericSubagentIds: string[];
  errorText: string;
}

interface FileParseCache {
  offset: number;
  size: number;
  mtimeMs: number;
  partialLine: string;
  events: RawEvent[];
  firstUserSnippet: string;
  startedAt: string;
}

export interface ParsedTranscriptResult {
  mtimeMs: number;
  size: number;
  startedAt: string;
  firstUserSnippet: string;
  turnCount: number;
  activeModel: string;
  activeModelDisplayName: string;
  modelContextWindow: number;
  steps: ParsedStep[];
  tools: ToolUsageStat[];
  currentContextTokens: number;
  totalNewInputTokens: number;
  totalCacheReadTokens: number;
  totalOutputTokens: number;
  cacheHitRate: number;
  totalCostUsd: number;
  totalCostVnd: number;
  cacheSavingsUsd: number;
  cacheSavingsVnd: number;
  hasEstimatedPricing: boolean;
  warnings: string[];
  optimum: ReturnType<typeof calculateOptimumScore>;
  dailyBuckets: Record<string, DailyBucket>;
  hourlyBuckets: Record<string, HourlyBucket>;
  modelBuckets: Record<string, ModelBucket>;
  spawnedSubagents: SpawnedSubagentRef[];
  handoffContext: HandoffContext;
}

export function toLocalDateKey(isoOrMs: string | number): string {
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalHourBucket(isoOrMs: string | number): {
  hourKey: string;
  timestampMs: number;
} {
  const raw = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  const d = Number.isNaN(raw.getTime()) ? new Date() : raw;
  const hourStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 0, 0, 0);
  const y = hourStart.getFullYear();
  const m = String(hourStart.getMonth() + 1).padStart(2, '0');
  const day = String(hourStart.getDate()).padStart(2, '0');
  const h = String(hourStart.getHours()).padStart(2, '0');
  return {
    hourKey: `${y}-${m}-${day}T${h}`,
    timestampMs: hourStart.getTime(),
  };
}

function cleanUserText(rawContent: unknown, maxLen = 96): string {
  if (typeof rawContent !== 'string' || !rawContent.trim()) return '';
  let text = rawContent;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch && reqMatch[1]) {
    text = reqMatch[1];
  }
  text = text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 3)}...`;
  }
  return text;
}

function cleanExcerpt(rawContent: unknown, maxLen = 400): string {
  if (typeof rawContent !== 'string' || !rawContent.trim()) return '';
  const text = rawContent.replace(/\s+/g, ' ').trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 3)}...`;
  }
  return text;
}

function stripOuterQuotes(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  let s = val.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).trim();
  }
  return s || undefined;
}

function extractUuids(rawContent: unknown): string[] {
  if (typeof rawContent !== 'string' || !rawContent) return [];
  const matches = rawContent.match(UUID_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

function toRawEvent(line: TranscriptLine): RawEvent {
  const inputTokens = typeof line.input_tokens === 'number' ? line.input_tokens : 0;
  const cacheReadTokens = typeof line.cache_read_tokens === 'number' ? line.cache_read_tokens : 0;
  const outputTokens = typeof line.output_tokens === 'number' ? line.output_tokens : 0;
  const hasTokens =
    typeof line.input_tokens === 'number' ||
    typeof line.cache_read_tokens === 'number' ||
    typeof line.output_tokens === 'number';

  const toolCalls = Array.isArray(line.tool_calls)
    ? line.tool_calls
        .filter((tc): tc is RawToolCall => Boolean(tc && typeof tc.name === 'string'))
        .map((tc) => ({ name: tc.name, args: tc.args }))
    : [];

  return {
    stepIndex: typeof line.step_index === 'number' ? line.step_index : 0,
    source: typeof line.source === 'string' ? line.source : '',
    type: typeof line.type === 'string' ? line.type : '',
    status: typeof line.status === 'string' ? line.status : '',
    createdAt: typeof line.created_at === 'string' ? line.created_at : '',
    model: typeof line.model === 'string' ? line.model : '',
    inputTokens,
    cacheReadTokens,
    outputTokens,
    hasTokens,
    toolCalls,
    contentLength: typeof line.content === 'string' ? line.content.length : 0,
    userText: line.type === 'USER_INPUT' ? cleanUserText(line.content, 360) : '',
    assistantExcerpt:
      line.type === 'PLANNER_RESPONSE' && typeof line.content === 'string'
        ? cleanExcerpt(line.content, 420)
        : '',
    genericSubagentIds: line.type === 'GENERIC' ? extractUuids(line.content) : [],
    errorText: typeof line.error === 'string' ? cleanExcerpt(line.error, 200) : '',
  };
}

function extractFileArg(args: Record<string, unknown> | undefined): string | null {
  if (!args) return null;
  const candidates = [args.Path, args.path, args.TargetFile, args.filePath, args.DirectoryPath];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      return c.trim();
    }
  }
  return null;
}

function extractCommandArg(args: Record<string, unknown> | undefined): string | null {
  if (!args) return null;
  const cmd = args.CommandLine ?? args.command;
  if (typeof cmd === 'string' && cmd.trim()) {
    const cleaned = cmd.replace(/\s+/g, ' ').trim();
    return cleaned.length > 90 ? `${cleaned.slice(0, 87)}...` : cleaned;
  }
  return null;
}

export class IncrementalTranscriptParser {
  private readonly cache = new Map<string, FileParseCache>();

  clear(): void {
    this.cache.clear();
  }

  async parseFile(
    filePath: string,
    pricingConfig: PricingConfig,
    settings: OrbitSettings,
  ): Promise<ParsedTranscriptResult> {
    const stat = await fs.stat(filePath);
    let entry = this.cache.get(filePath);

    if (!entry || stat.size < entry.offset) {
      entry = {
        offset: 0,
        size: 0,
        mtimeMs: 0,
        partialLine: '',
        events: [],
        firstUserSnippet: '',
        startedAt: '',
      };
      this.cache.set(filePath, entry);
    }

    if (stat.size > entry.offset) {
      const bytesToRead = stat.size - entry.offset;
      const handle = await fs.open(filePath, 'r');
      try {
        const buffer = Buffer.allocUnsafe(bytesToRead);
        let totalRead = 0;
        while (totalRead < bytesToRead) {
          const { bytesRead } = await handle.read(
            buffer,
            totalRead,
            bytesToRead - totalRead,
            entry.offset + totalRead,
          );
          if (bytesRead === 0) break;
          totalRead += bytesRead;
        }
        const chunk = entry.partialLine + buffer.subarray(0, totalRead).toString('utf8');
        const lines = chunk.split(/\r?\n/);
        entry.partialLine = lines.pop() ?? '';

        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as TranscriptLine;
            const ev = toRawEvent(parsed);
            entry.events.push(ev);
            if (!entry.startedAt && ev.createdAt) {
              entry.startedAt = ev.createdAt;
            }
            if (!entry.firstUserSnippet && ev.userText) {
              entry.firstUserSnippet =
                ev.userText.length > 96 ? `${ev.userText.slice(0, 93)}...` : ev.userText;
            }
          } catch {
            // Skip malformed JSON line gracefully
          }
        }
        entry.offset += totalRead;
      } finally {
        await handle.close();
      }
    }

    entry.size = stat.size;
    entry.mtimeMs = stat.mtimeMs;

    return this.computeMetrics(entry, pricingConfig, settings);
  }

  private computeMetrics(
    entry: FileParseCache,
    pricingConfig: PricingConfig,
    settings: OrbitSettings,
  ): ParsedTranscriptResult {
    let turnCount = 0;
    let currentTurnPromptSnippet = '';
    const steps: ParsedStep[] = [];
    const warnings: string[] = [];
    const dailyBuckets: Record<string, DailyBucket> = {};
    const hourlyBuckets: Record<string, HourlyBucket> = {};
    const modelBuckets: Record<string, ModelBucket> = {};
    const spawnedMap = new Map<string, SpawnedSubagentRef>();

    const touchedFilesSet = new Set<string>();
    const recentCommandsList: string[] = [];
    let firstUserRequest = '';
    let latestUserRequest = '';
    let lastAssistantExcerpt = '';
    let lastError: string | undefined;

    let prevTotalContext: number | null = null;
    let pendingCompaction = false;
    let totalNewInputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalOutputTokens = 0;
    let totalCostUsd = 0;
    let cacheSavingsUsd = 0;
    let hasEstimatedPricing = false;
    let activeModel = '';
    let activeModelDisplayName = pricingConfig.fallback.displayName;
    let modelContextWindow = pricingConfig.fallback.contextWindow;

    interface PendingToolGroup {
      stepIndexInArray: number;
      plannerStepIndex: number;
      calls: Array<{ name: string; argsSizeChars: number; args?: Record<string, unknown> }>;
      genericOutputs: number[];
    }

    let pendingTools: PendingToolGroup | null = null;
    const toolAggregate = new Map<string, { calls: number; estimatedTokens: number }>();

    const commitPendingTools = (deltaContext: number): void => {
      if (!pendingTools || pendingTools.calls.length === 0) {
        pendingTools = null;
        return;
      }
      const attributableTokens = Math.max(0, deltaContext);
      const weights = pendingTools.calls.map((c, idx) => {
        const outLen = pendingTools!.genericOutputs[idx] ?? 0;
        return Math.max(1, c.argsSizeChars + outLen);
      });
      const weightTotal = weights.reduce((a, b) => a + b, 0) || pendingTools.calls.length;

      const targetStep = steps[pendingTools.stepIndexInArray];
      const attributedRecords: ToolCallRecord[] = pendingTools.calls.map((call, idx) => {
        const estTokens = Math.round((attributableTokens * weights[idx]) / weightTotal);
        const agg = toolAggregate.get(call.name) || { calls: 0, estimatedTokens: 0 };
        agg.calls += 1;
        agg.estimatedTokens += estTokens;
        toolAggregate.set(call.name, agg);

        return {
          name: call.name,
          argsSizeChars: call.argsSizeChars,
          outputSizeChars: pendingTools!.genericOutputs[idx] ?? 0,
          estimatedTokens: estTokens,
        };
      });

      if (targetStep) {
        targetStep.toolCalls = attributedRecords;
      }
      pendingTools = null;
    };

    for (const ev of entry.events) {
      if (ev.errorText) {
        lastError = ev.errorText;
      }

      if (ev.type === 'USER_INPUT') {
        turnCount += 1;
        if (ev.userText) {
          if (!firstUserRequest) firstUserRequest = ev.userText;
          latestUserRequest = ev.userText;
          currentTurnPromptSnippet =
            ev.userText.length > 88 ? `${ev.userText.slice(0, 85)}...` : ev.userText;
        }
        continue;
      }

      if (ev.type === 'GENERIC') {
        if (pendingTools) {
          const genIdx = pendingTools.genericOutputs.length;
          pendingTools.genericOutputs.push(ev.contentLength);
          const matchedCall = pendingTools.calls[genIdx];
          if (
            matchedCall &&
            (matchedCall.name === 'invoke_subagent' || matchedCall.name === 'swarm') &&
            ev.genericSubagentIds.length > 0
          ) {
            const role = stripOuterQuotes(matchedCall.args?.Role);
            const typeName = stripOuterQuotes(matchedCall.args?.TypeName);
            for (const subId of ev.genericSubagentIds) {
              if (!spawnedMap.has(subId)) {
                spawnedMap.set(subId, {
                  conversationId: subId,
                  role,
                  typeName,
                  spawnedAtStep: pendingTools.plannerStepIndex,
                });
              }
            }
          }
        }
        continue;
      }

      if (ev.type === 'CHECKPOINT') {
        pendingCompaction = true;
        continue;
      }

      if (ev.type === 'PLANNER_RESPONSE') {
        if (ev.assistantExcerpt) {
          lastAssistantExcerpt = ev.assistantExcerpt;
        }

        // Record touched files / commands / spawned subagents for handoff & rollup
        for (const tc of ev.toolCalls) {
          const fileArg = extractFileArg(tc.args);
          if (fileArg && touchedFilesSet.size < 25) {
            touchedFilesSet.add(fileArg);
          }
          const cmdArg = extractCommandArg(tc.args);
          if (cmdArg) {
            recentCommandsList.push(cmdArg);
            if (recentCommandsList.length > 10) recentCommandsList.shift();
          }
        }

        if (!ev.hasTokens) {
          continue;
        }

        const totalContextTokens = ev.inputTokens + ev.cacheReadTokens;
        const deltaContext =
          prevTotalContext === null ? totalContextTokens : totalContextTokens - prevTotalContext;

        commitPendingTools(deltaContext);

        const cacheHitRate =
          totalContextTokens > 0 ? ev.cacheReadTokens / totalContextTokens : 0;

        const { cost, contextWindow } = calculateStepCost(
          ev.model,
          ev.inputTokens,
          ev.cacheReadTokens,
          ev.outputTokens,
          totalContextTokens,
          pricingConfig,
        );

        if (cost.isEstimated) {
          hasEstimatedPricing = true;
        }
        if (ev.model) {
          activeModel = ev.model;
          activeModelDisplayName = cost.modelDisplayName;
          modelContextWindow = contextWindow;
        }

        const initialRecords: ToolCallRecord[] = ev.toolCalls.map((tc) => {
          const argsLen = tc.args ? JSON.stringify(tc.args).length : 0;
          return {
            name: tc.name,
            argsSizeChars: argsLen,
            outputSizeChars: 0,
            estimatedTokens: 0,
          };
        });

        const dateKey = toLocalDateKey(ev.createdAt || entry.mtimeMs);

        const parsedStep: ParsedStep = {
          stepIndex: ev.stepIndex,
          createdAt: ev.createdAt,
          dateKey,
          turnIndex: turnCount,
          turnPromptSnippet: currentTurnPromptSnippet,
          model: ev.model || 'unknown',
          modelDisplayName: cost.modelDisplayName,
          isEstimated: cost.isEstimated,
          isLongContextTier: cost.isLongContextTier,
          newInputTokens: ev.inputTokens,
          cacheReadTokens: ev.cacheReadTokens,
          outputTokens: ev.outputTokens,
          totalContextTokens,
          deltaContext,
          cacheHitRate,
          compactedBefore: pendingCompaction || undefined,
          toolCalls: initialRecords,
          cost,
        };
        pendingCompaction = false;

        const stepIdxInArr = steps.push(parsedStep) - 1;

        if (ev.toolCalls.length > 0) {
          pendingTools = {
            stepIndexInArray: stepIdxInArr,
            plannerStepIndex: ev.stepIndex,
            calls: ev.toolCalls.map((tc, i) => ({
              name: tc.name,
              argsSizeChars: initialRecords[i].argsSizeChars,
              args: tc.args,
            })),
            genericOutputs: [],
          };
        }

        const stepTotalTokens = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
        const dayBucket = dailyBuckets[dateKey] || {
          date: dateKey,
          steps: 0,
          tokens: 0,
          costUsd: 0,
          costVnd: 0,
          savingsUsd: 0,
        };
        dayBucket.steps += 1;
        dayBucket.tokens += stepTotalTokens;
        dayBucket.costUsd += cost.totalUsd;
        dayBucket.costVnd += cost.totalVnd;
        dayBucket.savingsUsd += cost.cacheSavingsUsd;
        dailyBuckets[dateKey] = dayBucket;

        const { hourKey, timestampMs } = toLocalHourBucket(ev.createdAt || entry.mtimeMs);
        const hrBucket = hourlyBuckets[hourKey] || {
          hourKey,
          timestampMs,
          steps: 0,
          tokens: 0,
          costUsd: 0,
          costVnd: 0,
        };
        hrBucket.steps += 1;
        hrBucket.tokens += stepTotalTokens;
        hrBucket.costUsd += cost.totalUsd;
        hrBucket.costVnd += cost.totalVnd;
        hourlyBuckets[hourKey] = hrBucket;

        const modelKey = cost.modelDisplayName;
        const mBucket = modelBuckets[modelKey] || {
          model: modelKey,
          steps: 0,
          tokens: 0,
          costUsd: 0,
          costVnd: 0,
        };
        mBucket.steps += 1;
        mBucket.tokens += stepTotalTokens;
        mBucket.costUsd += cost.totalUsd;
        mBucket.costVnd += cost.totalVnd;
        modelBuckets[modelKey] = mBucket;

        totalNewInputTokens += ev.inputTokens;
        totalCacheReadTokens += ev.cacheReadTokens;
        totalOutputTokens += ev.outputTokens;
        totalCostUsd += cost.totalUsd;
        cacheSavingsUsd += cost.cacheSavingsUsd;
        prevTotalContext = totalContextTokens;
      }
    }

    if (pendingTools) {
      for (const call of pendingTools.calls) {
        const agg = toolAggregate.get(call.name) || { calls: 0, estimatedTokens: 0 };
        agg.calls += 1;
        toolAggregate.set(call.name, agg);
      }
      pendingTools = null;
    }

    if (!activeModel && pricingConfig.models.length > 0) {
      const fallbackMatch = matchModelPricing(undefined, pricingConfig);
      activeModel = 'unknown';
      activeModelDisplayName = fallbackMatch.entry.displayName;
      modelContextWindow = fallbackMatch.entry.contextWindow;
    }

    const totalToolTokens = Array.from(toolAggregate.values()).reduce(
      (sum, t) => sum + t.estimatedTokens,
      0,
    );

    const tools: ToolUsageStat[] = Array.from(toolAggregate.entries())
      .map(([toolName, agg]) => ({
        toolName,
        calls: agg.calls,
        estimatedTokens: agg.estimatedTokens,
        sharePct: totalToolTokens > 0 ? (agg.estimatedTokens / totalToolTokens) * 100 : 0,
        avgTokensPerCall: agg.calls > 0 ? Math.round(agg.estimatedTokens / agg.calls) : 0,
      }))
      .sort((a, b) => b.estimatedTokens - a.estimatedTokens || b.calls - a.calls);

    const totalInputProcessed = totalNewInputTokens + totalCacheReadTokens;
    const overallCacheHitRate =
      totalInputProcessed > 0 ? totalCacheReadTokens / totalInputProcessed : 0;
    const currentContextTokens =
      steps.length > 0 ? steps[steps.length - 1].totalContextTokens : 0;

    const optimum = calculateOptimumScore(steps, turnCount, modelContextWindow, settings);
    const fx = pricingConfig.currency.usdToVnd;

    if (hasEstimatedPricing) {
      warnings.push(
        'One or more steps used fallback pricing because their model slug did not match pricing.json.',
      );
    }

    return {
      mtimeMs: entry.mtimeMs,
      size: entry.size,
      startedAt: entry.startedAt || new Date(entry.mtimeMs).toISOString(),
      firstUserSnippet: entry.firstUserSnippet,
      turnCount,
      activeModel: activeModel || 'unknown',
      activeModelDisplayName,
      modelContextWindow,
      steps,
      tools,
      currentContextTokens,
      totalNewInputTokens,
      totalCacheReadTokens,
      totalOutputTokens,
      cacheHitRate: overallCacheHitRate,
      totalCostUsd,
      totalCostVnd: totalCostUsd * fx,
      cacheSavingsUsd,
      cacheSavingsVnd: cacheSavingsUsd * fx,
      hasEstimatedPricing,
      warnings,
      optimum,
      dailyBuckets,
      hourlyBuckets,
      modelBuckets,
      spawnedSubagents: Array.from(spawnedMap.values()),
      handoffContext: {
        firstUserRequest,
        latestUserRequest,
        touchedFiles: Array.from(touchedFilesSet),
        recentCommands: recentCommandsList,
        lastAssistantExcerpt,
        lastError,
      },
    };
  }
}
