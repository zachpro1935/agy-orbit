import { createRequire as __orbitCreateRequire } from 'node:module'; const require = __orbitCreateRequire(import.meta.url);

// src/core/paths.ts
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
function resolveDataDir(argv = process.argv) {
  for (const arg of argv) {
    if (arg.startsWith("--data-dir=")) {
      const value = arg.slice("--data-dir=".length).trim();
      if (value) return path.resolve(value);
    }
  }
  const envDir = process.env.ORBIT_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || path.join(os.homedir(), ".gemini", "antigravity");
  return path.join(appDataDir, "plugin_data", "agy-orbit");
}
function resolveScanRoots(settings) {
  const home = os.homedir();
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || path.join(home, ".gemini", "antigravity");
  const candidates = [
    { rootDir: path.join(appDataDir, "brain"), source: "desktop" },
    { rootDir: path.join(home, ".gemini", "antigravity-cli", "brain"), source: "cli" }
  ];
  for (const extra of settings.extraScanRoots) {
    const trimmed = extra.trim();
    if (trimmed) {
      candidates.push({ rootDir: path.resolve(trimmed), source: "custom" });
    }
  }
  const seen = /* @__PURE__ */ new Set();
  const unique = [];
  for (const item of candidates) {
    const normalized = path.normalize(item.rootDir).toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(item);
    }
  }
  return unique;
}
function getTranscriptPath(brainRoot, conversationId) {
  return path.join(brainRoot, conversationId, ".system_generated", "logs", "transcript.jsonl");
}
async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

// src/core/budget.ts
function evaluateMetric(spentUsd, limitUsd, warnAtPct, enabled, usdToVnd) {
  const pct = limitUsd > 0 ? spentUsd / limitUsd * 100 : 0;
  let level = "ok";
  if (enabled && limitUsd > 0) {
    if (pct >= 100) {
      level = "exceeded";
    } else if (pct >= warnAtPct) {
      level = "warning";
    }
  }
  return {
    level,
    spentUsd,
    spentVnd: spentUsd * usdToVnd,
    limitUsd,
    limitVnd: limitUsd * usdToVnd,
    pct,
    remainingUsd: Math.max(0, limitUsd - spentUsd)
  };
}
function evaluateBudget(sessionCostUsd, todayCostUsd, settings, usdToVnd) {
  const cfg = settings.budgets;
  const session = evaluateMetric(
    sessionCostUsd,
    cfg.sessionUsdLimit,
    cfg.warnAtPct,
    cfg.enabled,
    usdToVnd
  );
  const daily = evaluateMetric(
    todayCostUsd,
    cfg.dailyUsdLimit,
    cfg.warnAtPct,
    cfg.enabled,
    usdToVnd
  );
  let highestLevel = "ok";
  if (session.level === "exceeded" || daily.level === "exceeded") {
    highestLevel = "exceeded";
  } else if (session.level === "warning" || daily.level === "warning") {
    highestLevel = "warning";
  }
  return {
    enabled: cfg.enabled,
    session,
    daily,
    highestLevel
  };
}

// src/core/parser.ts
import fs2 from "node:fs/promises";

// src/core/optimum.ts
function clamp(val, min = 0, max = 100) {
  return Math.max(min, Math.min(max, val));
}
function scoreContextPressure(currentContext, effectiveLimit) {
  if (effectiveLimit <= 0) return 100;
  const ratio = currentContext / effectiveLimit;
  if (ratio <= 0) return 100;
  if (ratio >= 1) return 0;
  if (ratio <= 0.65) {
    return clamp(100 - ratio / 0.65 * 40);
  }
  return clamp(60 - (ratio - 0.65) / 0.35 * 60);
}
function scoreCacheEfficiency(steps) {
  const warmSteps = steps.length > 1 ? steps.slice(1) : steps;
  const recent = warmSteps.slice(-5);
  if (recent.length === 0) return { score: 100, avgHitRate: 0 };
  const avgHitRate = recent.reduce((acc, step) => acc + step.cacheHitRate, 0) / recent.length;
  return {
    score: clamp(avgHitRate * 100),
    avgHitRate
  };
}
function scoreUncachedCreep(steps, baselineTokens) {
  const warmSteps = steps.length > 1 ? steps.slice(1) : [];
  if (warmSteps.length === 0) return { score: 100, avgNewInput: 0 };
  const recent = warmSteps.slice(-3);
  const avgNewInput = recent.reduce((acc, step) => acc + step.newInputTokens, 0) / recent.length;
  const ratio = avgNewInput / Math.max(1e3, baselineTokens);
  if (ratio <= 1) return { score: 100, avgNewInput };
  if (ratio >= 4) return { score: 0, avgNewInput };
  return {
    score: clamp(100 - (ratio - 1) / 3 * 100),
    avgNewInput
  };
}
function scoreTurnDepth(turnCount, softLimit) {
  const half = softLimit * 0.5;
  const high = softLimit * 1.5;
  const max = softLimit * 2.5;
  if (turnCount <= half) return 100;
  if (turnCount >= max) return 0;
  if (turnCount <= high) {
    return clamp(100 - (turnCount - half) / (high - half) * 80);
  }
  return clamp(20 - (turnCount - high) / (max - high) * 20);
}
function getOptimumStatusInfo(score, stepsCount, settings) {
  if (stepsCount < settings.optimum.minStepsForScore) {
    return { status: "just_started", label: "Just started" };
  }
  if (score >= settings.optimum.continueThreshold) {
    return { status: "continue", label: "Continue" };
  }
  if (score >= settings.optimum.nearLimitThreshold) {
    return { status: "near_limit", label: "Near limit" };
  }
  return { status: "start_fresh", label: "Start fresh" };
}
function calculateOptimumScore(steps, turnCount, modelContextWindow, settings) {
  const effectiveLimit = Math.min(settings.optimum.effectiveContextLimit, modelContextWindow);
  const latestStep = steps.length > 0 ? steps[steps.length - 1] : null;
  const currentContext = latestStep ? latestStep.totalContextTokens : 0;
  const contextScore = scoreContextPressure(currentContext, effectiveLimit);
  const { score: cacheScore, avgHitRate } = scoreCacheEfficiency(steps);
  const { score: creepScore, avgNewInput } = scoreUncachedCreep(
    steps,
    settings.optimum.creepBaselineTokens
  );
  const depthScore = scoreTurnDepth(turnCount, settings.optimum.turnDepthSoftLimit);
  const w = settings.optimum.weights;
  const weightSum = w.context + w.cache + w.creep + w.depth || 1;
  const rawWeighted = (contextScore * w.context + cacheScore * w.cache + creepScore * w.creep + depthScore * w.depth) / weightSum;
  const isJustStarted = steps.length < settings.optimum.minStepsForScore;
  const finalScore = isJustStarted ? 100 : Math.round(clamp(rawWeighted));
  const { status, label } = getOptimumStatusInfo(finalScore, steps.length, settings);
  const factors = [
    {
      key: "context",
      label: "Context Pressure",
      score: Math.round(contextScore),
      weight: w.context / weightSum,
      detail: `${Math.round(currentContext / 1e3)}k / ${Math.round(effectiveLimit / 1e3)}k effective limit`
    },
    {
      key: "cache",
      label: "Cache Efficiency",
      score: Math.round(cacheScore),
      weight: w.cache / weightSum,
      detail: steps.length > 1 ? `${(avgHitRate * 100).toFixed(1)}% avg hit (last 5 steps)` : "Warmup step"
    },
    {
      key: "creep",
      label: "Uncached Creep",
      score: Math.round(creepScore),
      weight: w.creep / weightSum,
      detail: steps.length > 1 ? `~${Math.round(avgNewInput).toLocaleString("en-US")} new tok/step (last 3)` : "Initial prompt"
    },
    {
      key: "depth",
      label: "Turn Depth",
      score: Math.round(depthScore),
      weight: w.depth / weightSum,
      detail: `${turnCount} user turns (soft limit ${settings.optimum.turnDepthSoftLimit})`
    }
  ];
  return {
    score: finalScore,
    status,
    label,
    effectiveContextLimit: effectiveLimit,
    modelContextWindow,
    factors
  };
}

// src/core/pricing.ts
function escapeRegex(input) {
  return input.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
function globToRegex(pattern) {
  const parts = pattern.split("*").map(escapeRegex);
  return new RegExp(`^${parts.join(".*")}$`, "i");
}
function patternSpecificity(pattern) {
  const literalChars = pattern.replace(/\*/g, "").length;
  const wildcardCount = (pattern.match(/\*/g) || []).length;
  return literalChars * 100 - wildcardCount;
}
function matchModelPricing(modelId, pricingConfig) {
  const normalized = (modelId || "").trim();
  if (!normalized) {
    return {
      entry: { id: "fallback", ...pricingConfig.fallback },
      isEstimated: true
    };
  }
  const lower = normalized.toLowerCase();
  for (const model of pricingConfig.models) {
    if (!model.id.includes("*") && model.id.toLowerCase() === lower) {
      return { entry: model, isEstimated: false };
    }
  }
  let bestMatch = null;
  let bestScore = -Infinity;
  for (const model of pricingConfig.models) {
    if (!model.id.includes("*")) continue;
    const regex = globToRegex(model.id);
    if (regex.test(normalized)) {
      const score = patternSpecificity(model.id);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = model;
      }
    }
  }
  if (bestMatch) {
    return { entry: bestMatch, isEstimated: false };
  }
  return {
    entry: {
      id: "fallback",
      ...pricingConfig.fallback,
      displayName: `${normalized} (Est.)`
    },
    isEstimated: true
  };
}
function selectRatesForContext(entry, totalContextTokens) {
  if (entry.longContextThreshold !== void 0 && entry.longContextRates && totalContextTokens > entry.longContextThreshold) {
    return {
      rates: entry.longContextRates,
      isLongContextTier: true
    };
  }
  return {
    rates: {
      inputPer1M: entry.inputPer1M,
      cacheReadPer1M: entry.cacheReadPer1M,
      outputPer1M: entry.outputPer1M
    },
    isLongContextTier: false
  };
}
function calculateStepCost(modelId, newInputTokens, cacheReadTokens, outputTokens, totalContextTokens, pricingConfig) {
  const matched = matchModelPricing(modelId, pricingConfig);
  const { rates, isLongContextTier } = selectRatesForContext(matched.entry, totalContextTokens);
  const newInputUsd = newInputTokens / 1e6 * rates.inputPer1M;
  const cacheReadUsd = cacheReadTokens / 1e6 * rates.cacheReadPer1M;
  const outputUsd = outputTokens / 1e6 * rates.outputPer1M;
  const totalUsd = newInputUsd + cacheReadUsd + outputUsd;
  const cacheSavingsUsd = Math.max(
    0,
    cacheReadTokens / 1e6 * (rates.inputPer1M - rates.cacheReadPer1M)
  );
  const fx = pricingConfig.currency.usdToVnd;
  return {
    cost: {
      modelMatchedId: matched.entry.id,
      modelDisplayName: matched.entry.displayName,
      isEstimated: matched.isEstimated,
      isLongContextTier,
      newInputUsd,
      cacheReadUsd,
      outputUsd,
      totalUsd,
      cacheSavingsUsd,
      totalVnd: totalUsd * fx,
      cacheSavingsVnd: cacheSavingsUsd * fx
    },
    contextWindow: matched.entry.contextWindow
  };
}

// src/core/parser.ts
var UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function toLocalDateKey(isoOrMs) {
  const d = typeof isoOrMs === "number" ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) {
    const now = /* @__PURE__ */ new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function toLocalHourBucket(isoOrMs) {
  const raw = typeof isoOrMs === "number" ? new Date(isoOrMs) : new Date(isoOrMs);
  const d = Number.isNaN(raw.getTime()) ? /* @__PURE__ */ new Date() : raw;
  const hourStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 0, 0, 0);
  const y = hourStart.getFullYear();
  const m = String(hourStart.getMonth() + 1).padStart(2, "0");
  const day = String(hourStart.getDate()).padStart(2, "0");
  const h = String(hourStart.getHours()).padStart(2, "0");
  return {
    hourKey: `${y}-${m}-${day}T${h}`,
    timestampMs: hourStart.getTime()
  };
}
function cleanUserText(rawContent, maxLen = 96) {
  if (typeof rawContent !== "string" || !rawContent.trim()) return "";
  let text = rawContent;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch && reqMatch[1]) {
    text = reqMatch[1];
  }
  text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "").replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "").replace(/\s+/g, " ").trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 3)}...`;
  }
  return text;
}
function cleanExcerpt(rawContent, maxLen = 400) {
  if (typeof rawContent !== "string" || !rawContent.trim()) return "";
  const text = rawContent.replace(/\s+/g, " ").trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 3)}...`;
  }
  return text;
}
function stripOuterQuotes(val) {
  if (typeof val !== "string") return void 0;
  let s = val.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).trim();
  }
  return s || void 0;
}
function extractUuids(rawContent) {
  if (typeof rawContent !== "string" || !rawContent) return [];
  const matches = rawContent.match(UUID_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}
function toRawEvent(line) {
  const inputTokens = typeof line.input_tokens === "number" ? line.input_tokens : 0;
  const cacheReadTokens = typeof line.cache_read_tokens === "number" ? line.cache_read_tokens : 0;
  const outputTokens = typeof line.output_tokens === "number" ? line.output_tokens : 0;
  const hasTokens = typeof line.input_tokens === "number" || typeof line.cache_read_tokens === "number" || typeof line.output_tokens === "number";
  const toolCalls = Array.isArray(line.tool_calls) ? line.tool_calls.filter((tc) => Boolean(tc && typeof tc.name === "string")).map((tc) => ({ name: tc.name, args: tc.args })) : [];
  return {
    stepIndex: typeof line.step_index === "number" ? line.step_index : 0,
    source: typeof line.source === "string" ? line.source : "",
    type: typeof line.type === "string" ? line.type : "",
    status: typeof line.status === "string" ? line.status : "",
    createdAt: typeof line.created_at === "string" ? line.created_at : "",
    model: typeof line.model === "string" ? line.model : "",
    inputTokens,
    cacheReadTokens,
    outputTokens,
    hasTokens,
    toolCalls,
    contentLength: typeof line.content === "string" ? line.content.length : 0,
    userText: line.type === "USER_INPUT" ? cleanUserText(line.content, 360) : "",
    assistantExcerpt: line.type === "PLANNER_RESPONSE" && typeof line.content === "string" ? cleanExcerpt(line.content, 420) : "",
    genericSubagentIds: line.type === "GENERIC" ? extractUuids(line.content) : [],
    errorText: typeof line.error === "string" ? cleanExcerpt(line.error, 200) : ""
  };
}
function extractFileArg(args) {
  if (!args) return null;
  const candidates = [args.Path, args.path, args.TargetFile, args.filePath, args.DirectoryPath];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) {
      return c.trim();
    }
  }
  return null;
}
function extractCommandArg(args) {
  if (!args) return null;
  const cmd = args.CommandLine ?? args.command;
  if (typeof cmd === "string" && cmd.trim()) {
    const cleaned = cmd.replace(/\s+/g, " ").trim();
    return cleaned.length > 90 ? `${cleaned.slice(0, 87)}...` : cleaned;
  }
  return null;
}
var IncrementalTranscriptParser = class {
  cache = /* @__PURE__ */ new Map();
  clear() {
    this.cache.clear();
  }
  async parseFile(filePath, pricingConfig, settings) {
    const stat = await fs2.stat(filePath);
    let entry = this.cache.get(filePath);
    if (!entry || stat.size < entry.offset) {
      entry = {
        offset: 0,
        size: 0,
        mtimeMs: 0,
        partialLine: "",
        events: [],
        firstUserSnippet: "",
        startedAt: ""
      };
      this.cache.set(filePath, entry);
    }
    if (stat.size > entry.offset) {
      const bytesToRead = stat.size - entry.offset;
      const handle = await fs2.open(filePath, "r");
      try {
        const buffer = Buffer.allocUnsafe(bytesToRead);
        let totalRead = 0;
        while (totalRead < bytesToRead) {
          const { bytesRead } = await handle.read(
            buffer,
            totalRead,
            bytesToRead - totalRead,
            entry.offset + totalRead
          );
          if (bytesRead === 0) break;
          totalRead += bytesRead;
        }
        const chunk = entry.partialLine + buffer.subarray(0, totalRead).toString("utf8");
        const lines = chunk.split(/\r?\n/);
        entry.partialLine = lines.pop() ?? "";
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            const ev = toRawEvent(parsed);
            entry.events.push(ev);
            if (!entry.startedAt && ev.createdAt) {
              entry.startedAt = ev.createdAt;
            }
            if (!entry.firstUserSnippet && ev.userText) {
              entry.firstUserSnippet = ev.userText.length > 96 ? `${ev.userText.slice(0, 93)}...` : ev.userText;
            }
          } catch {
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
  computeMetrics(entry, pricingConfig, settings) {
    let turnCount = 0;
    let currentTurnPromptSnippet = "";
    const steps = [];
    const warnings = [];
    const dailyBuckets = {};
    const hourlyBuckets = {};
    const modelBuckets = {};
    const spawnedMap = /* @__PURE__ */ new Map();
    const touchedFilesSet = /* @__PURE__ */ new Set();
    const recentCommandsList = [];
    let firstUserRequest = "";
    let latestUserRequest = "";
    let lastAssistantExcerpt = "";
    let lastError;
    let prevTotalContext = null;
    let pendingCompaction = false;
    let totalNewInputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalOutputTokens = 0;
    let totalCostUsd = 0;
    let cacheSavingsUsd = 0;
    let hasEstimatedPricing = false;
    let activeModel = "";
    let activeModelDisplayName = pricingConfig.fallback.displayName;
    let modelContextWindow = pricingConfig.fallback.contextWindow;
    let pendingTools = null;
    const toolAggregate = /* @__PURE__ */ new Map();
    const commitPendingTools = (deltaContext) => {
      if (!pendingTools || pendingTools.calls.length === 0) {
        pendingTools = null;
        return;
      }
      const attributableTokens = Math.max(0, deltaContext);
      const weights = pendingTools.calls.map((c, idx) => {
        const outLen = pendingTools.genericOutputs[idx] ?? 0;
        return Math.max(1, c.argsSizeChars + outLen);
      });
      const weightTotal = weights.reduce((a, b) => a + b, 0) || pendingTools.calls.length;
      const targetStep = steps[pendingTools.stepIndexInArray];
      const attributedRecords = pendingTools.calls.map((call, idx) => {
        const estTokens = Math.round(attributableTokens * weights[idx] / weightTotal);
        const agg = toolAggregate.get(call.name) || { calls: 0, estimatedTokens: 0 };
        agg.calls += 1;
        agg.estimatedTokens += estTokens;
        toolAggregate.set(call.name, agg);
        return {
          name: call.name,
          argsSizeChars: call.argsSizeChars,
          outputSizeChars: pendingTools.genericOutputs[idx] ?? 0,
          estimatedTokens: estTokens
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
      if (ev.type === "USER_INPUT") {
        turnCount += 1;
        if (ev.userText) {
          if (!firstUserRequest) firstUserRequest = ev.userText;
          latestUserRequest = ev.userText;
          currentTurnPromptSnippet = ev.userText.length > 88 ? `${ev.userText.slice(0, 85)}...` : ev.userText;
        }
        continue;
      }
      if (ev.type === "GENERIC") {
        if (pendingTools) {
          const genIdx = pendingTools.genericOutputs.length;
          pendingTools.genericOutputs.push(ev.contentLength);
          const matchedCall = pendingTools.calls[genIdx];
          if (matchedCall && (matchedCall.name === "invoke_subagent" || matchedCall.name === "swarm") && ev.genericSubagentIds.length > 0) {
            const role = stripOuterQuotes(matchedCall.args?.Role);
            const typeName = stripOuterQuotes(matchedCall.args?.TypeName);
            for (const subId of ev.genericSubagentIds) {
              if (!spawnedMap.has(subId)) {
                spawnedMap.set(subId, {
                  conversationId: subId,
                  role,
                  typeName,
                  spawnedAtStep: pendingTools.plannerStepIndex
                });
              }
            }
          }
        }
        continue;
      }
      if (ev.type === "CHECKPOINT") {
        pendingCompaction = true;
        continue;
      }
      if (ev.type === "PLANNER_RESPONSE") {
        if (ev.assistantExcerpt) {
          lastAssistantExcerpt = ev.assistantExcerpt;
        }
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
        const deltaContext = prevTotalContext === null ? totalContextTokens : totalContextTokens - prevTotalContext;
        commitPendingTools(deltaContext);
        const cacheHitRate = totalContextTokens > 0 ? ev.cacheReadTokens / totalContextTokens : 0;
        const { cost, contextWindow } = calculateStepCost(
          ev.model,
          ev.inputTokens,
          ev.cacheReadTokens,
          ev.outputTokens,
          totalContextTokens,
          pricingConfig
        );
        if (cost.isEstimated) {
          hasEstimatedPricing = true;
        }
        if (ev.model) {
          activeModel = ev.model;
          activeModelDisplayName = cost.modelDisplayName;
          modelContextWindow = contextWindow;
        }
        const initialRecords = ev.toolCalls.map((tc) => {
          const argsLen = tc.args ? JSON.stringify(tc.args).length : 0;
          return {
            name: tc.name,
            argsSizeChars: argsLen,
            outputSizeChars: 0,
            estimatedTokens: 0
          };
        });
        const dateKey = toLocalDateKey(ev.createdAt || entry.mtimeMs);
        const parsedStep = {
          stepIndex: ev.stepIndex,
          createdAt: ev.createdAt,
          dateKey,
          turnIndex: turnCount,
          turnPromptSnippet: currentTurnPromptSnippet,
          model: ev.model || "unknown",
          modelDisplayName: cost.modelDisplayName,
          isEstimated: cost.isEstimated,
          isLongContextTier: cost.isLongContextTier,
          newInputTokens: ev.inputTokens,
          cacheReadTokens: ev.cacheReadTokens,
          outputTokens: ev.outputTokens,
          totalContextTokens,
          deltaContext,
          cacheHitRate,
          compactedBefore: pendingCompaction || void 0,
          toolCalls: initialRecords,
          cost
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
              args: tc.args
            })),
            genericOutputs: []
          };
        }
        const stepTotalTokens = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
        const dayBucket = dailyBuckets[dateKey] || {
          date: dateKey,
          steps: 0,
          tokens: 0,
          costUsd: 0,
          costVnd: 0,
          savingsUsd: 0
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
          costVnd: 0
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
          costVnd: 0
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
      const fallbackMatch = matchModelPricing(void 0, pricingConfig);
      activeModel = "unknown";
      activeModelDisplayName = fallbackMatch.entry.displayName;
      modelContextWindow = fallbackMatch.entry.contextWindow;
    }
    const totalToolTokens = Array.from(toolAggregate.values()).reduce(
      (sum, t) => sum + t.estimatedTokens,
      0
    );
    const tools = Array.from(toolAggregate.entries()).map(([toolName, agg]) => ({
      toolName,
      calls: agg.calls,
      estimatedTokens: agg.estimatedTokens,
      sharePct: totalToolTokens > 0 ? agg.estimatedTokens / totalToolTokens * 100 : 0,
      avgTokensPerCall: agg.calls > 0 ? Math.round(agg.estimatedTokens / agg.calls) : 0
    })).sort((a, b) => b.estimatedTokens - a.estimatedTokens || b.calls - a.calls);
    const totalInputProcessed = totalNewInputTokens + totalCacheReadTokens;
    const overallCacheHitRate = totalInputProcessed > 0 ? totalCacheReadTokens / totalInputProcessed : 0;
    const currentContextTokens = steps.length > 0 ? steps[steps.length - 1].totalContextTokens : 0;
    const optimum = calculateOptimumScore(steps, turnCount, modelContextWindow, settings);
    const fx = pricingConfig.currency.usdToVnd;
    if (hasEstimatedPricing) {
      warnings.push(
        "One or more steps used fallback pricing because their model slug did not match pricing.json."
      );
    }
    return {
      mtimeMs: entry.mtimeMs,
      size: entry.size,
      startedAt: entry.startedAt || new Date(entry.mtimeMs).toISOString(),
      firstUserSnippet: entry.firstUserSnippet,
      turnCount,
      activeModel: activeModel || "unknown",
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
        lastError
      }
    };
  }
};

// src/core/analytics.ts
function addDaysLocal(date, deltaDays) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + deltaDays);
  return copy;
}
function formatDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function getMondayKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return formatDateKey(dt);
}
function getRangeCutoffDateKey(range, now) {
  if (range === "all") return null;
  const days = range === "7d" ? 6 : range === "30d" ? 29 : range === "90d" ? 89 : 364;
  return formatDateKey(addDaysLocal(now, -days));
}
function buildParentChildRelations(entries) {
  const childrenByParent = /* @__PURE__ */ new Map();
  const parentOfChild = /* @__PURE__ */ new Map();
  const entryMap = new Map(entries.map((e) => [e.conversationId, e]));
  const link = (parentId, childId, role, typeName) => {
    if (parentId === childId) return;
    if (!entryMap.has(parentId) || !entryMap.has(childId)) return;
    let children = childrenByParent.get(parentId);
    if (!children) {
      children = /* @__PURE__ */ new Map();
      childrenByParent.set(parentId, children);
    }
    const existing = children.get(childId);
    children.set(childId, {
      role: role || existing?.role,
      typeName: typeName || existing?.typeName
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
function makeRollup(parentEntry, childLinks, entryMap) {
  const mainTokens = parentEntry.summary.totalNewInputTokens + parentEntry.summary.totalCacheReadTokens + parentEntry.summary.totalOutputTokens;
  const children = [];
  let subagentsCostUsd = 0;
  let subagentsCostVnd = 0;
  let subagentsTokens = 0;
  for (const [childId, info] of childLinks.entries()) {
    const child = entryMap.get(childId);
    if (!child) continue;
    const childTokens = child.summary.totalNewInputTokens + child.summary.totalCacheReadTokens + child.summary.totalOutputTokens;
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
      isLikelyActive: child.summary.isLikelyActive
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
    children
  };
}
function buildSubagentRollupForSession(conversationId, entries) {
  const entryMap = new Map(entries.map((e) => [e.conversationId, e]));
  const parentEntry = entryMap.get(conversationId);
  if (!parentEntry) return void 0;
  const { childrenByParent } = buildParentChildRelations(entries);
  const childLinks = childrenByParent.get(conversationId);
  if (!childLinks || childLinks.size === 0) return void 0;
  return makeRollup(parentEntry, childLinks, entryMap);
}
function computeTodaySpend(entries, now = /* @__PURE__ */ new Date()) {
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
function assignHeatmapLevels(cells) {
  const nonZeroCosts = cells.map((c) => c.costUsd).filter((v) => v > 0).sort((a, b) => a - b);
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
function buildGlobalOverview(allEntries, pricing, settings, options = {}) {
  const range = options.range || "30d";
  const source = options.source || "all";
  const now = options.now || /* @__PURE__ */ new Date();
  const { todayCostUsd, todayCostVnd } = computeTodaySpend(allEntries, now);
  const filteredEntries = source === "all" ? allEntries : allEntries.filter((e) => e.source === source);
  const entryMap = new Map(filteredEntries.map((e) => [e.conversationId, e]));
  const { childrenByParent, parentOfChild } = buildParentChildRelations(filteredEntries);
  const enrichedSummaries = filteredEntries.map((entry) => {
    const childCount = childrenByParent.get(entry.conversationId)?.size ?? 0;
    const inferredParent = parentOfChild.get(entry.conversationId);
    return {
      ...entry.summary,
      subagentCount: Math.max(entry.summary.subagentCount, childCount),
      parentConversationId: entry.summary.parentConversationId || inferredParent
    };
  });
  const dayAgg = /* @__PURE__ */ new Map();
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
          sessionIds: /* @__PURE__ */ new Set()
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
  const heatmap = [];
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
      level: 0
    });
  }
  assignHeatmapLevels(heatmap);
  const dailyTrend = [];
  for (let offset = -29; offset <= 0; offset += 1) {
    const key = formatDateKey(addDaysLocal(now, offset));
    const agg = dayAgg.get(key);
    dailyTrend.push({
      key,
      label: key.slice(5),
      // MM-DD
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      savingsUsd: agg?.savingsUsd ?? 0,
      sessions: agg?.sessionIds.size ?? 0
    });
  }
  const weekAgg = /* @__PURE__ */ new Map();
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
        sessionIds: /* @__PURE__ */ new Set()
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
  const weeklyTrend = [];
  const currentMondayKey = getMondayKey(formatDateKey(now));
  const [cmY, cmM, cmD] = currentMondayKey.split("-").map(Number);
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
      sessions: agg?.sessionIds.size ?? 0
    });
  }
  const monthAgg = /* @__PURE__ */ new Map();
  for (const agg of dayAgg.values()) {
    const mk = agg.date.slice(0, 7);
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
        sessionIds: /* @__PURE__ */ new Set()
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
  const monthlyTrend = [];
  for (let m = -11; m <= 0; m += 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() + m, 1);
    const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const agg = monthAgg.get(mk);
    monthlyTrend.push({
      key: mk,
      label: mk,
      steps: agg?.steps ?? 0,
      tokens: agg?.tokens ?? 0,
      costUsd: agg?.costUsd ?? 0,
      costVnd: agg?.costVnd ?? 0,
      savingsUsd: agg?.savingsUsd ?? 0,
      sessions: agg?.sessionIds.size ?? 0
    });
  }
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
  const modelAgg = /* @__PURE__ */ new Map();
  for (const s of sessionsInRange) {
    const entry = entryMap.get(s.conversationId);
    if (!entry) continue;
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
  const modelBreakdown = Array.from(modelAgg.entries()).map(([model, agg]) => ({
    model,
    steps: agg.steps,
    tokens: agg.tokens,
    costUsd: agg.costUsd,
    costVnd: agg.costVnd,
    sharePct: totalCostUsd > 0 ? agg.costUsd / totalCostUsd * 100 : 0
  })).sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
  const subagentRollups = [];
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
      todayCostVnd
    },
    heatmap,
    trends: {
      daily: dailyTrend,
      weekly: weeklyTrend,
      monthly: monthlyTrend
    },
    modelBreakdown,
    subagentRollups,
    sessions: sessionsInRange,
    budget: evaluateBudget(latestSessionCostUsd, todayCostUsd, settings, pricing.currency.usdToVnd)
  };
}

// src/core/annotations.ts
import fs3 from "node:fs/promises";
import os2 from "node:os";
import path2 from "node:path";
function decodeProtobufTextString(rawLiteral) {
  const bytes = [];
  for (let i = 0; i < rawLiteral.length; i += 1) {
    const ch = rawLiteral[i];
    if (ch === "\\" && i + 1 < rawLiteral.length) {
      const next = rawLiteral[i + 1];
      if (/[0-7]/.test(next)) {
        const octMatch = rawLiteral.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
        if (octMatch) {
          bytes.push(Number.parseInt(octMatch[0], 8) & 255);
          i += octMatch[0].length;
          continue;
        }
      }
      if (next === "n") {
        bytes.push(10);
        i += 1;
        continue;
      }
      if (next === "r") {
        bytes.push(13);
        i += 1;
        continue;
      }
      if (next === "t") {
        bytes.push(9);
        i += 1;
        continue;
      }
      if (next === '"' || next === "'" || next === "\\") {
        const buf2 = Buffer.from(next, "utf8");
        for (const b of buf2) bytes.push(b);
        i += 1;
        continue;
      }
    }
    const buf = Buffer.from(ch, "utf8");
    for (const b of buf) bytes.push(b);
  }
  return Buffer.from(bytes).toString("utf8");
}
function parseAnnotationPbtxt(raw) {
  const result = {};
  const titleMatch = raw.match(/\btitle\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (titleMatch && titleMatch[1] !== void 0) {
    const decoded = decodeProtobufTextString(titleMatch[1]).trim();
    if (decoded) result.title = decoded;
  }
  if (/\barchived\s*:\s*true\b/.test(raw)) {
    result.archived = true;
  }
  if (/\bplan_execute\s*:\s*true\b/.test(raw)) {
    result.planExecute = true;
  }
  const viewMatch = raw.match(/\blast_user_view_time\s*:\s*\{[^}]*\bseconds\s*:\s*(\d+)/);
  if (viewMatch && viewMatch[1]) {
    const secs = Number(viewMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      result.lastUserViewMs = secs * 1e3;
    }
  }
  return result;
}
function resolveAnnotationsDir() {
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || path2.join(os2.homedir(), ".gemini", "antigravity");
  return path2.join(appDataDir, "annotations");
}
var AnnotationsReader = class {
  constructor(annotationsDirProvider = resolveAnnotationsDir) {
    this.annotationsDirProvider = annotationsDirProvider;
  }
  cache = /* @__PURE__ */ new Map();
  async read(conversationId) {
    if (!conversationId) return null;
    const filePath = path2.join(this.annotationsDirProvider(), `${conversationId}.pbtxt`);
    try {
      const stat = await fs3.stat(filePath);
      const cached = this.cache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        return cached.data;
      }
      const raw = await fs3.readFile(filePath, "utf8");
      const parsed = parseAnnotationPbtxt(raw);
      this.cache.set(filePath, { mtimeMs: stat.mtimeMs, data: parsed });
      return parsed;
    } catch {
      return null;
    }
  }
};

// src/core/conversationService.ts
function normalizeLsAddress(raw) {
  const trimmed = (raw || "").trim();
  return trimmed.replace(/^localhost(?=:|$)/i, "127.0.0.1");
}
var ConversationServiceClient = class {
  cache = /* @__PURE__ */ new Map();
  lastFetchAt = 0;
  cacheTtlMs = 5e3;
  userStatusCache = null;
  lastUserStatusFetchAt = 0;
  userStatusTtlMs = 3e4;
  async listMetadata(enabled) {
    if (!enabled) return /* @__PURE__ */ new Map();
    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return /* @__PURE__ */ new Map();
    }
    const now = Date.now();
    if (now - this.lastFetchAt < this.cacheTtlMs && this.cache.size > 0) {
      return this.cache;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(
        `http://${address}/product.v1.ConversationService/ListConversations`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrfToken
          },
          body: JSON.stringify({ pageSize: 100, includeArchived: false }),
          signal: controller.signal
        }
      );
      if (!res.ok) {
        return this.cache;
      }
      const data = await res.json();
      const next = /* @__PURE__ */ new Map();
      for (const item of data.conversations || []) {
        if (!item.id) continue;
        const tags = [
          ...item.metadata?.tags || [],
          ...item.annotations?.tags || []
        ].filter(Boolean);
        next.set(item.id, {
          id: item.id,
          title: item.annotations?.title?.trim() || void 0,
          summary: item.state?.summary?.trim() || void 0,
          projectId: item.metadata?.projectId || void 0,
          tags: Array.from(new Set(tags)),
          runState: item.state?.runState || void 0,
          parentConversationId: item.metadata?.parentConversationId || void 0,
          rootConversationId: item.metadata?.rootConversationId || void 0,
          updateTime: item.state?.updateTime || void 0
        });
      }
      this.cache = next;
      this.lastFetchAt = now;
      return next;
    } catch {
      return this.cache;
    } finally {
      clearTimeout(timer);
    }
  }
  async createConversation(prompt, title) {
    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return {
        ok: false,
        error: "ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not present in environment"
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    try {
      const payload = {
        prompt: [{ text: prompt }]
      };
      if (title?.trim()) {
        payload.title = title.trim();
      }
      const projectId = process.env.ANTIGRAVITY_PROJECT_ID?.trim();
      if (projectId) {
        payload.projectId = projectId;
      }
      const res = await fetch(
        `http://${address}/product.v1.ConversationService/CreateConversation`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrfToken
          },
          body: JSON.stringify(payload),
          signal: controller.signal
        }
      );
      if (!res.ok) {
        return { ok: false, error: `ConversationService returned HTTP ${res.status}` };
      }
      const data = await res.json();
      return {
        ok: true,
        conversationId: data.conversation?.id
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    } finally {
      clearTimeout(timer);
    }
  }
  async getUserStatus(enabled) {
    if (!enabled) return null;
    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return null;
    }
    const now = Date.now();
    if (now - this.lastUserStatusFetchAt < this.userStatusTtlMs && this.userStatusCache) {
      return this.userStatusCache;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(
        `http://${address}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrfToken,
            "x-codeium-csrf-token": csrfToken
          },
          body: "{}",
          signal: controller.signal
        }
      );
      if (!res.ok) {
        return this.userStatusCache;
      }
      const data = await res.json();
      if (data.userStatus) {
        this.userStatusCache = data.userStatus;
        this.lastUserStatusFetchAt = now;
      }
      return this.userStatusCache;
    } catch {
      return this.userStatusCache;
    } finally {
      clearTimeout(timer);
    }
  }
};

// src/core/export.ts
function escapeCsvCell(value) {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function exportSessionCsv(detail) {
  const headers = [
    "step_index",
    "timestamp",
    "model",
    "is_estimated",
    "new_input_tokens",
    "cache_read_tokens",
    "output_tokens",
    "total_context_tokens",
    "delta_context",
    "cache_hit_pct",
    "tools_called",
    "new_input_usd",
    "cache_read_usd",
    "output_usd",
    "total_usd",
    "cache_savings_usd",
    "total_vnd"
  ];
  const rows = detail.steps.map((step) => [
    step.stepIndex,
    step.createdAt,
    step.model,
    step.isEstimated,
    step.newInputTokens,
    step.cacheReadTokens,
    step.outputTokens,
    step.totalContextTokens,
    step.deltaContext,
    (step.cacheHitRate * 100).toFixed(2),
    step.toolCalls.map((t) => t.name).join("|"),
    step.cost.newInputUsd.toFixed(6),
    step.cost.cacheReadUsd.toFixed(6),
    step.cost.outputUsd.toFixed(6),
    step.cost.totalUsd.toFixed(6),
    step.cost.cacheSavingsUsd.toFixed(6),
    Math.round(step.cost.totalVnd)
  ]);
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\r\n") + "\r\n";
}
function exportSessionJson(detail) {
  return JSON.stringify(detail, null, 2) + "\n";
}
function formatSessionExport(detail, format) {
  const slug = detail.summary.conversationId.slice(0, 12);
  if (format === "csv") {
    return {
      filename: `agy-orbit-${slug}.csv`,
      mimeType: "text/csv; charset=utf-8",
      content: exportSessionCsv(detail)
    };
  }
  return {
    filename: `agy-orbit-${slug}.json`,
    mimeType: "application/json; charset=utf-8",
    content: exportSessionJson(detail)
  };
}

// src/core/handoff.ts
function fmtTok(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
function buildHandoffPayload(detail, ctx) {
  const s = detail.summary;
  const goalText = ctx.firstUserRequest || s.title || `Continue conversation ${s.conversationId}`;
  const latestReq = ctx.latestUserRequest && ctx.latestUserRequest !== ctx.firstUserRequest ? ctx.latestUserRequest : "";
  const lines = [
    `# Session Handoff \u2014 ${s.title}`,
    "",
    `**Previous Session:** \`${s.conversationId}\` (Optimum ${detail.optimum.score}/100 \xB7 ${detail.optimum.label}, Context ${fmtTok(s.currentContextTokens)} / ${fmtTok(detail.optimum.effectiveContextLimit)}, Cost $${s.totalCostUsd.toFixed(4)})`,
    "",
    "## Original Goal",
    goalText
  ];
  if (latestReq) {
    lines.push("", "## Latest User Request", latestReq);
  }
  if (ctx.touchedFiles.length > 0) {
    lines.push("", "## Key Files Touched / Inspected");
    for (const f of ctx.touchedFiles.slice(0, 15)) {
      lines.push(`- \`${f}\``);
    }
  }
  if (ctx.recentCommands.length > 0) {
    lines.push("", "## Recent Commands Executed");
    for (const cmd of ctx.recentCommands.slice(-6)) {
      lines.push(`- \`${cmd}\``);
    }
  }
  if (ctx.lastAssistantExcerpt) {
    lines.push("", "## Last Progress Note", ctx.lastAssistantExcerpt);
  }
  if (ctx.lastError) {
    lines.push("", "## Last Observed Error", `\`${ctx.lastError}\``);
  }
  lines.push(
    "",
    "## Next Step",
    "Review the touched files above, verify current workspace state if needed, and continue from the latest request cleanly."
  );
  const summarizeRequestPrompt = "Please write a concise Markdown handoff summary of this session so I can continue in a fresh conversation: include (1) main goal & settled decisions, (2) files created or modified, (3) verification/test status so far, and (4) the exact next step.";
  return {
    conversationId: s.conversationId,
    title: s.title,
    freshSessionPrompt: lines.join("\n"),
    summarizeRequestPrompt,
    stats: {
      optimumScore: detail.optimum.score,
      optimumLabel: detail.optimum.label,
      currentContextTokens: s.currentContextTokens,
      effectiveContextLimit: detail.optimum.effectiveContextLimit,
      totalCostUsd: s.totalCostUsd,
      totalCostVnd: s.totalCostVnd,
      touchedFilesCount: ctx.touchedFiles.length,
      commandsCount: ctx.recentCommands.length
    }
  };
}

// src/core/indexCache.ts
import crypto from "node:crypto";
import fs4 from "node:fs/promises";
import path3 from "node:path";
function computeConfigFingerprint(pricing, settings) {
  const payload = JSON.stringify({
    pricing,
    optimum: settings.optimum
  });
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}
function resolveSessionTitle(conversationId, meta, annotation, firstUserSnippet) {
  return meta?.title || annotation?.title || meta?.summary || firstUserSnippet || `Session ${conversationId.slice(0, 8)}`;
}
function buildSummaryFromParsed(item, parsed, meta, annotation) {
  const title = resolveSessionTitle(
    item.conversationId,
    meta,
    annotation,
    parsed.firstUserSnippet
  );
  const isLikelyActive = meta?.runState === "RUN_STATE_RUNNING" || Date.now() - item.mtimeMs < 6e4;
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
    optimumLabel: parsed.optimum.label
  };
}
var OrbitIndexCache = class {
  constructor(dataDir, annotationsReader) {
    this.annotationsReader = annotationsReader;
    this.cachePath = path3.join(dataDir, "index-cache.json");
  }
  cachePath;
  cache = null;
  lastSyncParseCount = 0;
  async load(fingerprint) {
    if (this.cache && this.cache.configFingerprint === fingerprint) {
      return this.cache;
    }
    try {
      const raw = await fs4.readFile(this.cachePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 2 && parsed.configFingerprint === fingerprint && parsed.entries && typeof parsed.entries === "object") {
        this.cache = parsed;
        return parsed;
      }
    } catch {
    }
    this.cache = {
      version: 2,
      configFingerprint: fingerprint,
      entries: {}
    };
    return this.cache;
  }
  async save(file) {
    await ensureDir(path3.dirname(this.cachePath));
    const tmpPath = `${this.cachePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    await fs4.writeFile(tmpPath, JSON.stringify(file), "utf8");
    await fs4.rename(tmpPath, this.cachePath);
  }
  async sync(discovered, lsMetaMap, parser, pricing, settings) {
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
    const entries = [];
    for (const item of discovered) {
      let statSize = 0;
      let statMtime = item.mtimeMs;
      try {
        const st = await fs4.stat(item.transcriptPath);
        statSize = st.size;
        statMtime = st.mtimeMs;
      } catch {
        continue;
      }
      const meta = lsMetaMap.get(item.conversationId);
      const annotation = this.annotationsReader ? await this.annotationsReader.read(item.conversationId) : null;
      const cached = cacheFile.entries[item.conversationId];
      if (cached && cached.mtimeMs === statMtime && cached.size === statSize && cached.transcriptPath === item.transcriptPath) {
        const refreshedSummary = {
          ...cached.summary,
          title: resolveSessionTitle(
            item.conversationId,
            meta,
            annotation,
            cached.firstUserSnippet
          ),
          isLikelyActive: meta?.runState === "RUN_STATE_RUNNING" || Date.now() - statMtime < 6e4,
          runState: meta?.runState ?? cached.summary.runState,
          projectId: meta?.projectId ?? cached.summary.projectId,
          tags: meta?.tags && meta.tags.length > 0 ? meta.tags : cached.summary.tags,
          parentConversationId: meta?.parentConversationId ?? cached.summary.parentConversationId,
          planExecute: annotation?.planExecute ?? cached.summary.planExecute,
          archived: annotation?.archived ?? cached.summary.archived,
          lastUserViewMs: annotation?.lastUserViewMs ?? cached.summary.lastUserViewMs
        };
        const updatedEntry = {
          ...cached,
          summary: refreshedSummary
        };
        cacheFile.entries[item.conversationId] = updatedEntry;
        entries.push(updatedEntry);
        continue;
      }
      try {
        const parsed = await parser.parseFile(item.transcriptPath, pricing, settings);
        parseCount += 1;
        const summary = buildSummaryFromParsed(item, parsed, meta, annotation);
        const nextEntry = {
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
          spawnedSubagents: parsed.spawnedSubagents
        };
        cacheFile.entries[item.conversationId] = nextEntry;
        entries.push(nextEntry);
        dirty = true;
      } catch {
      }
    }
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
          const label = ref.role || ref.typeName || "Worker";
          child.summary.title = `Subagent: ${label}`;
        }
      }
    }
    this.lastSyncParseCount = parseCount;
    if (dirty) {
      await this.save(cacheFile).catch((err) => {
        console.error("[agy-orbit] Failed to persist index-cache.json:", err);
      });
    }
    return entries.slice().sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
};

// src/core/quota.ts
function classifyPoolFamily(cfg) {
  const id = (cfg.modelId || "").toLowerCase();
  const label = (cfg.label || "").toLowerCase();
  if (id.includes("gemini-4") || id.includes("orchestrator") || label.includes("gemini 4") || label.includes("orchestrator")) {
    return {
      familyKey: "gemini-4",
      familyLabel: "Gemini 4 & Orchestrator",
      order: 1
    };
  }
  if (id.includes("gemini-3") || label.includes("gemini 3")) {
    return { familyKey: "gemini-3", familyLabel: "Gemini 3", order: 2 };
  }
  if (id.includes("claude-opus-5") || id.includes("claude-sonnet-5") || label.includes("claude") && label.includes("5.5")) {
    return { familyKey: "claude-5", familyLabel: "Claude 5.5", order: 3 };
  }
  if (id.includes("claude") || label.includes("claude")) {
    return { familyKey: "claude", familyLabel: "Claude", order: 4 };
  }
  if (id.includes("gpt") || id.startsWith("o3") || label.includes("gpt")) {
    return { familyKey: "openai", familyLabel: "OpenAI / GPT", order: 5 };
  }
  const baseLabel = (cfg.label || cfg.modelId || "Other").replace(/\s*\([^)]*\)\s*$/, "").trim();
  return {
    familyKey: `other-${baseLabel.toLowerCase()}`,
    familyLabel: baseLabel || "Other",
    order: 9
  };
}
function dedupeQuotaPools(configs) {
  const grouped = /* @__PURE__ */ new Map();
  for (const cfg of configs) {
    const frac = cfg.quotaInfo?.remainingFraction;
    if (typeof frac !== "number" || !Number.isFinite(frac)) continue;
    const resetTime = cfg.quotaInfo?.resetTime || void 0;
    const { familyKey, familyLabel, order } = classifyPoolFamily(cfg);
    const pctRounded = Math.round(Math.max(0, Math.min(1, frac)) * 1e3) / 10;
    const groupKey = `${familyKey}::${pctRounded.toFixed(1)}::${resetTime || ""}`;
    let acc = grouped.get(groupKey);
    if (!acc) {
      acc = {
        id: groupKey,
        label: familyLabel,
        order,
        models: /* @__PURE__ */ new Set(),
        remainingPct: pctRounded,
        resetTime
      };
      grouped.set(groupKey, acc);
    }
    const shortLabel = (cfg.label || cfg.modelId || "").trim();
    if (shortLabel) {
      acc.models.add(shortLabel);
    }
  }
  return Array.from(grouped.values()).sort((a, b) => a.order - b.order || a.remainingPct - b.remainingPct).map((acc) => ({
    id: acc.id,
    label: acc.label,
    models: Array.from(acc.models),
    remainingPct: acc.remainingPct,
    usedPct: Math.max(0, Math.round((100 - acc.remainingPct) * 10) / 10),
    resetTime: acc.resetTime
  }));
}
function computeRollingUsage(entries, windowHours, now = /* @__PURE__ */ new Date()) {
  const cutoffMs = now.getTime() - windowHours * 36e5;
  let steps = 0;
  let tokens = 0;
  let costUsd = 0;
  let costVnd = 0;
  let sessions = 0;
  for (const entry of entries) {
    let matchedSession = false;
    const buckets = entry.hourlyBuckets || {};
    for (const bucket of Object.values(buckets)) {
      if (bucket.timestampMs + 3599999 >= cutoffMs) {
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
    sessions
  };
}
function buildQuotaOverview(userStatus, entries, now = /* @__PURE__ */ new Date()) {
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
      note: "Antigravity does not currently pass local session API credentials to MCP plugins, so live % quota cannot be fetched inside the plugin panel. View live 5h / Weekly % in Antigravity's Usage menu; local 5h & 7d transcript totals are shown below."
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
    fetchedAt
  };
}

// src/core/scanner.ts
import fs5 from "node:fs/promises";
var SessionScanner = class {
  constructor(parser, lsClient, annotationsReader) {
    this.parser = parser;
    this.lsClient = lsClient;
    this.annotationsReader = annotationsReader;
  }
  async discover(settings) {
    const roots = resolveScanRoots(settings);
    const byId = /* @__PURE__ */ new Map();
    for (const root of roots) {
      let entries;
      try {
        entries = await fs5.readdir(root.rootDir, { withFileTypes: true });
      } catch {
        continue;
      }
      await Promise.all(
        entries.map(async (dirent) => {
          if (!dirent.isDirectory()) return;
          const id = dirent.name;
          const transcriptPath = getTranscriptPath(root.rootDir, id);
          try {
            const stat = await fs5.stat(transcriptPath);
            if (!stat.isFile()) return;
            const existing = byId.get(id);
            if (!existing || stat.mtimeMs > existing.mtimeMs) {
              byId.set(id, {
                conversationId: id,
                transcriptPath,
                source: root.source,
                mtimeMs: stat.mtimeMs
              });
            }
          } catch {
          }
        })
      );
    }
    return Array.from(byId.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
  async listSessions(settings, pricingConfig, limit = 60) {
    const [discovered, lsMetaMap] = await Promise.all([
      this.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService)
    ]);
    const sliced = discovered.slice(0, limit);
    const summaries = await Promise.all(
      sliced.map(async (item) => {
        try {
          const [parsed, annotation] = await Promise.all([
            this.parser.parseFile(item.transcriptPath, pricingConfig, settings),
            this.annotationsReader ? this.annotationsReader.read(item.conversationId) : null
          ]);
          return this.buildSummary(
            item,
            parsed,
            lsMetaMap.get(item.conversationId),
            annotation
          );
        } catch {
          return null;
        }
      })
    );
    return summaries.filter((s) => s !== null).sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
  async getSessionDetail(conversationId, settings, pricingConfig) {
    const [discovered, lsMetaMap] = await Promise.all([
      this.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService)
    ]);
    if (discovered.length === 0) return null;
    let target;
    if (conversationId) {
      target = discovered.find((d) => d.conversationId === conversationId);
    }
    if (!target) {
      const running = discovered.find(
        (d) => lsMetaMap.get(d.conversationId)?.runState === "RUN_STATE_RUNNING"
      );
      target = running || discovered[0];
    }
    const [parsed, annotation] = await Promise.all([
      this.parser.parseFile(target.transcriptPath, pricingConfig, settings),
      this.annotationsReader ? this.annotationsReader.read(target.conversationId) : null
    ]);
    const summary = this.buildSummary(
      target,
      parsed,
      lsMetaMap.get(target.conversationId),
      annotation
    );
    return {
      summary,
      steps: parsed.steps,
      tools: parsed.tools,
      optimum: parsed.optimum,
      currency: pricingConfig.currency,
      warnings: parsed.warnings,
      todayCostUsd: parsed.totalCostUsd,
      todayCostVnd: parsed.totalCostVnd
    };
  }
  buildSummary(item, parsed, meta, annotation) {
    const title = resolveSessionTitle(
      item.conversationId,
      meta,
      annotation,
      parsed.firstUserSnippet
    );
    const isLikelyActive = meta?.runState === "RUN_STATE_RUNNING" || Date.now() - item.mtimeMs < 6e4;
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
      optimumLabel: parsed.optimum.label
    };
  }
};

// src/core/store.ts
import fs6 from "node:fs/promises";
import path4 from "node:path";

// src/core/defaults.ts
var DEFAULT_SETTINGS = {
  version: 1,
  billingMode: "subscription",
  optimum: {
    effectiveContextLimit: 2e5,
    minStepsForScore: 3,
    continueThreshold: 75,
    nearLimitThreshold: 45,
    turnDepthSoftLimit: 20,
    creepBaselineTokens: 15e3,
    weights: {
      context: 0.4,
      cache: 0.3,
      creep: 0.15,
      depth: 0.15
    }
  },
  webMirror: {
    autoStart: false,
    port: 3847
  },
  budgets: {
    enabled: true,
    sessionUsdLimit: 2,
    dailyUsdLimit: 10,
    warnAtPct: 80,
    browserNotify: false
  },
  extraScanRoots: [],
  enableConversationService: true,
  pollIntervalMs: 2e3
};
var DEFAULT_PRICING = {
  version: 1,
  currency: {
    primary: "USD",
    secondary: "VND",
    usdToVnd: 25500
  },
  fallback: {
    displayName: "Estimated Default",
    contextWindow: 1e6,
    inputPer1M: 1.5,
    cacheReadPer1M: 0.075,
    outputPer1M: 7.5
  },
  models: [
    {
      id: "gemini-4-carbon*",
      displayName: "Gemini 4 Carbon",
      contextWindow: 1e6,
      inputPer1M: 4,
      cacheReadPer1M: 0.2,
      outputPer1M: 20
    },
    {
      id: "gemini-4-argon*",
      displayName: "Gemini 4 Argon",
      contextWindow: 1e6,
      inputPer1M: 4,
      cacheReadPer1M: 0.2,
      outputPer1M: 20
    },
    {
      id: "gemini-4-neon*",
      displayName: "Gemini 4 Neon",
      contextWindow: 1e6,
      inputPer1M: 3,
      cacheReadPer1M: 0.15,
      outputPer1M: 15
    },
    {
      id: "gemini-4-hydrogen*",
      displayName: "Gemini 4 Hydrogen",
      contextWindow: 1e6,
      inputPer1M: 1.5,
      cacheReadPer1M: 0.075,
      outputPer1M: 7.5
    },
    {
      id: "gemini-3.8-flash*",
      displayName: "Gemini 3.8 Flash",
      contextWindow: 1e6,
      inputPer1M: 0.75,
      cacheReadPer1M: 0.075,
      outputPer1M: 3.75
    },
    {
      id: "gemini-3.5-flash-lite*",
      displayName: "Gemini 3.5 Flash-Lite",
      contextWindow: 1e6,
      inputPer1M: 0.3,
      cacheReadPer1M: 0.03,
      outputPer1M: 2.5
    },
    {
      id: "gemini-3.1-pro*",
      displayName: "Gemini 3.1 Pro",
      contextWindow: 1e6,
      inputPer1M: 2,
      cacheReadPer1M: 0.2,
      outputPer1M: 12,
      longContextThreshold: 2e5,
      longContextRates: {
        inputPer1M: 4,
        cacheReadPer1M: 0.4,
        outputPer1M: 18
      }
    },
    {
      id: "gemini-2.5-pro*",
      displayName: "Gemini 2.5 Pro",
      contextWindow: 1e6,
      inputPer1M: 1.25,
      cacheReadPer1M: 0.125,
      outputPer1M: 10,
      longContextThreshold: 2e5,
      longContextRates: {
        inputPer1M: 2.5,
        cacheReadPer1M: 0.25,
        outputPer1M: 15
      }
    },
    {
      id: "gemini-2.5-flash*",
      displayName: "Gemini 2.5 Flash",
      contextWindow: 1e6,
      inputPer1M: 0.3,
      cacheReadPer1M: 0.03,
      outputPer1M: 2.5
    },
    {
      id: "claude-opus-5*",
      displayName: "Claude Opus 5.5",
      contextWindow: 2e5,
      inputPer1M: 4,
      cacheReadPer1M: 0.2,
      outputPer1M: 20
    },
    {
      id: "claude-sonnet-5*",
      displayName: "Claude Sonnet 5",
      contextWindow: 2e5,
      inputPer1M: 2,
      cacheReadPer1M: 0.2,
      outputPer1M: 10
    },
    {
      id: "claude-opus-4-5*",
      displayName: "Claude Opus 4.5",
      contextWindow: 2e5,
      inputPer1M: 5,
      cacheReadPer1M: 0.5,
      outputPer1M: 25
    },
    {
      id: "claude-opus-4*",
      displayName: "Claude Opus 4",
      contextWindow: 2e5,
      inputPer1M: 15,
      cacheReadPer1M: 1.5,
      outputPer1M: 75
    },
    {
      id: "claude-sonnet-4*",
      displayName: "Claude Sonnet 4",
      contextWindow: 2e5,
      inputPer1M: 3,
      cacheReadPer1M: 0.3,
      outputPer1M: 15,
      longContextThreshold: 2e5,
      longContextRates: {
        inputPer1M: 6,
        cacheReadPer1M: 0.6,
        outputPer1M: 22.5
      }
    },
    {
      id: "claude-3-7-sonnet*",
      displayName: "Claude 3.7 Sonnet",
      contextWindow: 2e5,
      inputPer1M: 3,
      cacheReadPer1M: 0.3,
      outputPer1M: 15
    },
    {
      id: "claude-3-5-sonnet*",
      displayName: "Claude 3.5 Sonnet",
      contextWindow: 2e5,
      inputPer1M: 3,
      cacheReadPer1M: 0.3,
      outputPer1M: 15
    },
    {
      id: "gpt-5*",
      displayName: "GPT-5",
      contextWindow: 4e5,
      inputPer1M: 1.25,
      cacheReadPer1M: 0.125,
      outputPer1M: 10
    },
    {
      id: "gpt-4.1*",
      displayName: "GPT-4.1",
      contextWindow: 1e6,
      inputPer1M: 2,
      cacheReadPer1M: 0.5,
      outputPer1M: 8
    },
    {
      id: "o3*",
      displayName: "o3",
      contextWindow: 2e5,
      inputPer1M: 2,
      cacheReadPer1M: 0.5,
      outputPer1M: 8
    }
  ]
};
function cloneDefaultSettings() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}
function cloneDefaultPricing() {
  return JSON.parse(JSON.stringify(DEFAULT_PRICING));
}

// src/core/store.ts
function clampPositive(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}
function clampPort(value, fallback) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535) {
    return value;
  }
  return fallback;
}
function mergeSettings(base, patch) {
  if (!patch || typeof patch !== "object") return base;
  const opt = patch.optimum;
  const weights = opt?.weights;
  const web = patch.webMirror;
  const bgt = patch.budgets;
  return {
    version: 1,
    billingMode: patch.billingMode === "api" || patch.billingMode === "subscription" ? patch.billingMode : base.billingMode,
    optimum: {
      effectiveContextLimit: Math.max(
        1e4,
        clampPositive(opt?.effectiveContextLimit, base.optimum.effectiveContextLimit)
      ),
      minStepsForScore: Math.max(
        1,
        Math.round(clampPositive(opt?.minStepsForScore, base.optimum.minStepsForScore))
      ),
      continueThreshold: Math.min(
        100,
        Math.max(10, clampPositive(opt?.continueThreshold, base.optimum.continueThreshold))
      ),
      nearLimitThreshold: Math.min(
        99,
        Math.max(5, clampPositive(opt?.nearLimitThreshold, base.optimum.nearLimitThreshold))
      ),
      turnDepthSoftLimit: Math.max(
        3,
        Math.round(clampPositive(opt?.turnDepthSoftLimit, base.optimum.turnDepthSoftLimit))
      ),
      creepBaselineTokens: Math.max(
        1e3,
        clampPositive(opt?.creepBaselineTokens, base.optimum.creepBaselineTokens)
      ),
      weights: {
        context: clampPositive(weights?.context, base.optimum.weights.context),
        cache: clampPositive(weights?.cache, base.optimum.weights.cache),
        creep: clampPositive(weights?.creep, base.optimum.weights.creep),
        depth: clampPositive(weights?.depth, base.optimum.weights.depth)
      }
    },
    webMirror: {
      autoStart: typeof web?.autoStart === "boolean" ? web.autoStart : base.webMirror.autoStart,
      port: clampPort(web?.port, base.webMirror.port)
    },
    budgets: {
      enabled: typeof bgt?.enabled === "boolean" ? bgt.enabled : base.budgets.enabled,
      sessionUsdLimit: clampPositive(bgt?.sessionUsdLimit, base.budgets.sessionUsdLimit),
      dailyUsdLimit: clampPositive(bgt?.dailyUsdLimit, base.budgets.dailyUsdLimit),
      warnAtPct: Math.min(100, Math.max(10, clampPositive(bgt?.warnAtPct, base.budgets.warnAtPct))),
      browserNotify: typeof bgt?.browserNotify === "boolean" ? bgt.browserNotify : base.budgets.browserNotify
    },
    extraScanRoots: Array.isArray(patch.extraScanRoots) ? patch.extraScanRoots.filter((s) => typeof s === "string" && s.trim().length > 0) : base.extraScanRoots,
    enableConversationService: typeof patch.enableConversationService === "boolean" ? patch.enableConversationService : base.enableConversationService,
    pollIntervalMs: Math.max(
      500,
      Math.min(3e4, clampPositive(patch.pollIntervalMs, base.pollIntervalMs))
    )
  };
}
function sanitizeModelEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const item = raw;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  const entry = {
    id: item.id.trim(),
    displayName: typeof item.displayName === "string" && item.displayName.trim() ? item.displayName.trim() : item.id.trim(),
    contextWindow: Math.max(4096, clampPositive(item.contextWindow, 1e6)),
    inputPer1M: clampPositive(item.inputPer1M, 1.25),
    cacheReadPer1M: clampPositive(item.cacheReadPer1M, 0.125),
    outputPer1M: clampPositive(item.outputPer1M, 10)
  };
  if (typeof item.longContextThreshold === "number" && Number.isFinite(item.longContextThreshold) && item.longContextThreshold > 0 && item.longContextRates && typeof item.longContextRates === "object") {
    const lcr = item.longContextRates;
    entry.longContextThreshold = item.longContextThreshold;
    entry.longContextRates = {
      inputPer1M: clampPositive(lcr.inputPer1M, entry.inputPer1M),
      cacheReadPer1M: clampPositive(lcr.cacheReadPer1M, entry.cacheReadPer1M),
      outputPer1M: clampPositive(lcr.outputPer1M, entry.outputPer1M)
    };
  }
  return entry;
}
function sanitizePricingConfig(raw) {
  const defaults = cloneDefaultPricing();
  if (!raw || typeof raw !== "object") return defaults;
  const data = raw;
  const cur = data.currency && typeof data.currency === "object" ? data.currency : {};
  const fb = data.fallback && typeof data.fallback === "object" ? data.fallback : {};
  const models = Array.isArray(data.models) ? data.models.map(sanitizeModelEntry).filter((m) => m !== null) : defaults.models;
  return {
    version: 1,
    currency: {
      primary: "USD",
      secondary: "VND",
      usdToVnd: Math.max(1, clampPositive(cur.usdToVnd, defaults.currency.usdToVnd))
    },
    fallback: {
      displayName: typeof fb.displayName === "string" && fb.displayName.trim() ? fb.displayName.trim() : defaults.fallback.displayName,
      contextWindow: Math.max(
        4096,
        clampPositive(fb.contextWindow, defaults.fallback.contextWindow)
      ),
      inputPer1M: clampPositive(fb.inputPer1M, defaults.fallback.inputPer1M),
      cacheReadPer1M: clampPositive(fb.cacheReadPer1M, defaults.fallback.cacheReadPer1M),
      outputPer1M: clampPositive(fb.outputPer1M, defaults.fallback.outputPer1M)
    },
    models: models.length > 0 ? models : defaults.models
  };
}
async function atomicWriteJson(filePath, data) {
  await ensureDir(path4.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  await fs6.writeFile(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  await fs6.rename(tmpPath, filePath);
}
var OrbitStore = class {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.settingsPath = path4.join(dataDir, "settings.json");
    this.pricingPath = path4.join(dataDir, "pricing.json");
  }
  settingsPath;
  pricingPath;
  settingsCache = null;
  pricingCache = null;
  revision = 1;
  async getSettings() {
    if (this.settingsCache) return this.settingsCache;
    const defaults = cloneDefaultSettings();
    try {
      const raw = await fs6.readFile(this.settingsPath, "utf8");
      const parsed = JSON.parse(raw);
      this.settingsCache = mergeSettings(defaults, parsed);
    } catch {
      this.settingsCache = defaults;
    }
    return this.settingsCache;
  }
  async saveSettings(patch) {
    const current = await this.getSettings();
    const updated = mergeSettings(current, patch);
    await atomicWriteJson(this.settingsPath, updated);
    this.settingsCache = updated;
    this.revision += 1;
    return updated;
  }
  async getPricing() {
    if (this.pricingCache) return this.pricingCache;
    const defaults = cloneDefaultPricing();
    try {
      const raw = await fs6.readFile(this.pricingPath, "utf8");
      const parsed = JSON.parse(raw);
      this.pricingCache = sanitizePricingConfig(parsed);
    } catch {
      this.pricingCache = defaults;
    }
    return this.pricingCache;
  }
  async savePricing(rawConfig) {
    const sanitized = sanitizePricingConfig(rawConfig);
    await atomicWriteJson(this.pricingPath, sanitized);
    this.pricingCache = sanitized;
    this.revision += 1;
    return sanitized;
  }
  async resetPricing() {
    const defaults = cloneDefaultPricing();
    await atomicWriteJson(this.pricingPath, defaults);
    this.pricingCache = defaults;
    this.revision += 1;
    return defaults;
  }
};

// src/core/updates.ts
var REPO_SLUG = "zachpro1935/agy-orbit";
var RELEASES_PAGE_URL = `https://github.com/${REPO_SLUG}/releases`;
function parseSemver(version) {
  const cleaned = version.trim().replace(/^v/i, "").split("-")[0];
  const parts = cleaned.split(".").map((p) => Number.parseInt(p, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0
  ];
}
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}
var UPDATE_COMMANDS = {
  agyCli: `agy plugin install https://github.com/${REPO_SLUG}`,
  windowsPs: `irm https://raw.githubusercontent.com/${REPO_SLUG}/main/scripts/install.ps1 | iex`,
  unixSh: `curl -fsSL https://raw.githubusercontent.com/${REPO_SLUG}/main/scripts/install.sh | sh`
};
async function checkForUpdates(currentVersion = "0.1.0") {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5e3);
  try {
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "agy-orbit-update-checker"
    };
    const res = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/latest`, {
      headers,
      signal: controller.signal
    });
    if (res.ok) {
      const data = await res.json();
      const latest = data.tag_name?.trim() || null;
      const updateAvailable = latest ? compareSemver(latest, currentVersion) > 0 : false;
      return {
        currentVersion,
        latestVersion: latest,
        updateAvailable,
        releaseUrl: data.html_url || RELEASES_PAGE_URL,
        checkedAt,
        note: updateAvailable ? `New version ${latest} is available.` : "You are on the latest release.",
        updateCommands: UPDATE_COMMANDS
      };
    }
    if (res.status === 404) {
      const tagsRes = await fetch(`https://api.github.com/repos/${REPO_SLUG}/tags?per_page=1`, {
        headers,
        signal: controller.signal
      });
      if (tagsRes.ok) {
        const tags = await tagsRes.json();
        const latestTag = tags[0]?.name?.trim() || null;
        if (latestTag) {
          const updateAvailable = compareSemver(latestTag, currentVersion) > 0;
          return {
            currentVersion,
            latestVersion: latestTag,
            updateAvailable,
            releaseUrl: RELEASES_PAGE_URL,
            checkedAt,
            note: updateAvailable ? `Tag ${latestTag} is available.` : "Up to date with latest tag.",
            updateCommands: UPDATE_COMMANDS
          };
        }
      }
      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: RELEASES_PAGE_URL,
        checkedAt,
        note: "No published releases found on GitHub yet.",
        updateCommands: UPDATE_COMMANDS
      };
    }
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt,
      note: `GitHub returned HTTP ${res.status}.`,
      updateCommands: UPDATE_COMMANDS
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt,
      note: `Unable to reach GitHub: ${err instanceof Error ? err.message : String(err)}`,
      updateCommands: UPDATE_COMMANDS
    };
  } finally {
    clearTimeout(timer);
  }
}

// src/core/service.ts
var OrbitService = class {
  constructor(dataDir, version = "0.1.0") {
    this.version = version;
    this.store = new OrbitStore(dataDir);
    this.parser = new IncrementalTranscriptParser();
    this.lsClient = new ConversationServiceClient();
    this.annotations = new AnnotationsReader();
    this.scanner = new SessionScanner(this.parser, this.lsClient, this.annotations);
    this.indexCache = new OrbitIndexCache(dataDir, this.annotations);
  }
  store;
  parser;
  lsClient;
  annotations;
  scanner;
  indexCache;
  async syncCachedEntries() {
    const [settings, pricing] = await Promise.all([
      this.store.getSettings(),
      this.store.getPricing()
    ]);
    const [discovered, lsMetaMap] = await Promise.all([
      this.scanner.discover(settings),
      this.lsClient.listMetadata(settings.enableConversationService)
    ]);
    const entries = await this.indexCache.sync(
      discovered,
      lsMetaMap,
      this.parser,
      pricing,
      settings
    );
    return { entries, settings, pricing };
  }
  async listSessions(limit = 60) {
    const { entries } = await this.syncCachedEntries();
    return entries.slice(0, limit).map((e) => e.summary);
  }
  async getQuota() {
    const { entries, settings } = await this.syncCachedEntries();
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    return buildQuotaOverview(userStatus, entries);
  }
  async getOverview(options = {}) {
    const { entries, settings, pricing } = await this.syncCachedEntries();
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    const overview = buildGlobalOverview(entries, pricing, settings, options);
    overview.quota = buildQuotaOverview(userStatus, entries);
    return overview;
  }
  async getSession(conversationId) {
    const [{ entries, settings, pricing }, detail] = await Promise.all([
      this.syncCachedEntries(),
      (async () => {
        const [s, p] = await Promise.all([this.store.getSettings(), this.store.getPricing()]);
        return this.scanner.getSessionDetail(conversationId, s, p);
      })()
    ]);
    if (!detail) return null;
    const { todayCostUsd, todayCostVnd } = computeTodaySpend(entries);
    const subagentRollup = buildSubagentRollupForSession(
      detail.summary.conversationId,
      entries
    );
    const budget = evaluateBudget(
      detail.summary.totalCostUsd,
      todayCostUsd,
      settings,
      pricing.currency.usdToVnd
    );
    const userStatus = await this.lsClient.getUserStatus(settings.enableConversationService);
    const quota = buildQuotaOverview(userStatus, entries);
    const cachedSummary = entries.find(
      (e) => e.conversationId === detail.summary.conversationId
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
      todayCostVnd
    };
  }
  async getHandoff(conversationId) {
    const detail = await this.getSession(conversationId);
    if (!detail) return null;
    const [settings, pricing] = await Promise.all([
      this.store.getSettings(),
      this.store.getPricing()
    ]);
    const parsed = await this.parser.parseFile(
      detail.summary.transcriptPath,
      pricing,
      settings
    );
    return buildHandoffPayload(detail, parsed.handoffContext);
  }
  async createHandoffConversation(prompt, title) {
    return this.lsClient.createConversation(prompt, title);
  }
  async checkForUpdates() {
    return checkForUpdates(this.version);
  }
  async getSettings() {
    return this.store.getSettings();
  }
  async saveSettings(patch) {
    return this.store.saveSettings(patch);
  }
  async getPricing() {
    return this.store.getPricing();
  }
  async savePricing(rawConfig) {
    return this.store.savePricing(rawConfig);
  }
  async resetPricing() {
    return this.store.resetPricing();
  }
  async exportSession(conversationId, format) {
    const detail = await this.getSession(conversationId);
    if (!detail) return null;
    return formatSessionExport(detail, format);
  }
  async getWatchRoots() {
    const settings = await this.store.getSettings();
    return resolveScanRoots(settings).map((r) => r.rootDir);
  }
};

// src/web/httpServer.ts
import fsSync from "node:fs";
import fs7 from "node:fs/promises";
import http from "node:http";
import path5 from "node:path";
import { fileURLToPath } from "node:url";
var __dirname = path5.dirname(fileURLToPath(import.meta.url));
function resolveUiHtmlPath() {
  const override = process.env.ORBIT_APP_HTML?.trim();
  if (override) return path5.resolve(override);
  return path5.resolve(__dirname, "ui.html");
}
async function loadUiHtml() {
  const htmlPath = resolveUiHtmlPath();
  return fs7.readFile(htmlPath, "utf8");
}
function isAllowedOrigin(origin) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]");
  } catch {
    return false;
  }
}
async function readJsonBody(req, maxBytes = 1048576) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}
var WebMirrorServer = class {
  constructor(orbitService, version = "0.1.0") {
    this.orbitService = orbitService;
    this.version = version;
  }
  server = null;
  boundPort = null;
  lastError;
  sseClients = /* @__PURE__ */ new Set();
  watchers = [];
  watchTimer = null;
  heartbeatTimer = null;
  idleCheckTimer = null;
  idleTimeoutMs = 0;
  lastActivityAt = Date.now();
  lastFingerprint = "";
  getStatus() {
    const running = this.server !== null && this.boundPort !== null;
    const baseUrl = running ? `http://127.0.0.1:${this.boundPort}` : null;
    return {
      running,
      port: this.boundPort,
      url: baseUrl,
      sidebarUrl: baseUrl ? `${baseUrl}/?view=sidebar` : null,
      error: this.lastError
    };
  }
  async start(preferredPort = 3847, options) {
    if (this.server && this.boundPort !== null) {
      this.lastActivityAt = Date.now();
      if (options?.idleTimeoutMs !== void 0) {
        this.configureIdleTimer(options.idleTimeoutMs);
      }
      return this.getStatus();
    }
    this.lastError = void 0;
    this.lastActivityAt = Date.now();
    const maxAttempts = preferredPort === 0 ? 1 : 21;
    for (let offset = 0; offset < maxAttempts; offset += 1) {
      const candidatePort = preferredPort === 0 ? 0 : preferredPort + offset;
      try {
        await this.listenOnPort(candidatePort);
        await this.setupWatchers();
        this.configureIdleTimer(options?.idleTimeoutMs ?? 0);
        return this.getStatus();
      } catch (err) {
        const code = err?.code;
        if (code === "EADDRINUSE" && offset < maxAttempts - 1) {
          continue;
        }
        this.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      }
    }
    return this.getStatus();
  }
  async stop() {
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.idleCheckTimer) {
      clearInterval(this.idleCheckTimer);
      this.idleCheckTimer = null;
    }
    this.idleTimeoutMs = 0;
    for (const watcher of this.watchers) {
      try {
        watcher.close();
      } catch {
      }
    }
    this.watchers = [];
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
      }
    }
    this.sseClients.clear();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.boundPort = null;
      await new Promise((resolve) => {
        srv.close(() => resolve());
      });
    }
    return this.getStatus();
  }
  configureIdleTimer(idleTimeoutMs) {
    if (this.idleCheckTimer) {
      clearInterval(this.idleCheckTimer);
      this.idleCheckTimer = null;
    }
    this.idleTimeoutMs = Math.max(0, idleTimeoutMs);
    if (this.idleTimeoutMs <= 0) return;
    const checkIntervalMs = Math.max(50, Math.min(3e4, Math.floor(this.idleTimeoutMs / 2)));
    this.idleCheckTimer = setInterval(() => {
      if (!this.server) return;
      if (this.sseClients.size === 0 && Date.now() - this.lastActivityAt >= this.idleTimeoutMs) {
        console.error(
          `[agy-orbit] Web mirror auto-stopped after ${Math.round(this.idleTimeoutMs / 1e3)}s idle.`
        );
        void this.stop();
      }
    }, checkIntervalMs);
    this.idleCheckTimer.unref?.();
  }
  listenOnPort(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      const onError = (err) => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        const addr = server.address();
        if (addr && typeof addr === "object") {
          this.server = server;
          this.boundPort = addr.port;
          resolve();
        } else {
          server.close();
          reject(new Error("Failed to determine bound port"));
        }
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });
  }
  async setupWatchers() {
    const roots = await this.orbitService.getWatchRoots();
    for (const rootDir of roots) {
      try {
        if (!fsSync.existsSync(rootDir)) continue;
        const watcher = fsSync.watch(rootDir, { recursive: true }, () => {
          this.scheduleBroadcast("fs_change");
        });
        watcher.on("error", () => {
        });
        this.watchers.push(watcher);
      } catch {
      }
    }
    this.heartbeatTimer = setInterval(() => {
      void this.checkFingerprintAndBroadcast();
    }, 2e3);
    this.heartbeatTimer.unref?.();
  }
  scheduleBroadcast(reason) {
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      this.broadcastEvent("update", { reason, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    }, 250);
  }
  async checkFingerprintAndBroadcast() {
    if (this.sseClients.size === 0) return;
    try {
      const sessions = await this.orbitService.listSessions(5);
      const fp = sessions.map((s) => `${s.conversationId}:${s.mtimeMs}:${s.plannerStepCount}`).join("|");
      if (fp !== this.lastFingerprint) {
        this.lastFingerprint = fp;
        this.broadcastEvent("update", {
          reason: "poll_diff",
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        });
      }
    } catch {
    }
  }
  broadcastEvent(eventName, data) {
    if (this.sseClients.size === 0) return;
    const payload = `event: ${eventName}
data: ${JSON.stringify(data)}

`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
  async handleRequest(req, res) {
    this.lastActivityAt = Date.now();
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : void 0;
      if (!isAllowedOrigin(origin)) {
        sendJson(res, 403, { error: "Forbidden origin" });
        return;
      }
      if (origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;
      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        try {
          const html = await loadUiHtml();
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store"
          });
          res.end(html);
        } catch (err) {
          sendJson(res, 500, {
            error: `Failed to load UI bundle: ${err instanceof Error ? err.message : String(err)}`
          });
        }
        return;
      }
      if (req.method === "GET" && pathname === "/api/health") {
        const status = this.getStatus();
        sendJson(res, 200, {
          ok: true,
          version: this.version,
          mode: "http",
          ...status
        });
        return;
      }
      if (req.method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive"
        });
        res.write(`event: connected
data: ${JSON.stringify({ ok: true })}

`);
        this.sseClients.add(res);
        req.on("close", () => {
          this.sseClients.delete(res);
          this.lastActivityAt = Date.now();
        });
        return;
      }
      if (req.method === "GET" && pathname === "/api/sessions") {
        const limitParam = Number(url.searchParams.get("limit") || "60");
        const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(200, limitParam) : 60;
        const sessions = await this.orbitService.listSessions(limit);
        sendJson(res, 200, { sessions });
        return;
      }
      if (req.method === "GET" && pathname === "/api/quota") {
        const quota = await this.orbitService.getQuota();
        sendJson(res, 200, { quota });
        return;
      }
      if (req.method === "GET" && pathname === "/api/overview") {
        const rangeParam = url.searchParams.get("range");
        const sourceParam = url.searchParams.get("source");
        const validRanges = /* @__PURE__ */ new Set(["7d", "30d", "90d", "365d", "all"]);
        const validSources = /* @__PURE__ */ new Set(["all", "desktop", "cli", "custom"]);
        const range = rangeParam && validRanges.has(rangeParam) ? rangeParam : "30d";
        const source = sourceParam && validSources.has(sourceParam) ? sourceParam : "all";
        const overview = await this.orbitService.getOverview({ range, source });
        sendJson(res, 200, { overview });
        return;
      }
      if (req.method === "GET" && (pathname === "/api/handoff" || pathname.startsWith("/api/handoff/"))) {
        const idFromPath = pathname.startsWith("/api/handoff/") ? decodeURIComponent(pathname.slice("/api/handoff/".length)) : void 0;
        const id = idFromPath || url.searchParams.get("conversationId") || void 0;
        const handoff = await this.orbitService.getHandoff(id);
        sendJson(res, 200, { handoff });
        return;
      }
      if (req.method === "POST" && pathname === "/api/handoff/create") {
        const body = await readJsonBody(req);
        if (!body.prompt || typeof body.prompt !== "string" || !body.prompt.trim()) {
          sendJson(res, 400, { ok: false, error: "prompt is required" });
          return;
        }
        const result = await this.orbitService.createHandoffConversation(
          body.prompt,
          body.title
        );
        sendJson(res, 200, result);
        return;
      }
      if (req.method === "POST" && pathname === "/api/updates/check") {
        const update = await this.orbitService.checkForUpdates();
        sendJson(res, 200, { update });
        return;
      }
      if (req.method === "GET" && (pathname === "/api/session" || pathname.startsWith("/api/session/"))) {
        const idFromPath = pathname.startsWith("/api/session/") ? decodeURIComponent(pathname.slice("/api/session/".length)) : void 0;
        const id = idFromPath || url.searchParams.get("conversationId") || void 0;
        const detail = await this.orbitService.getSession(id);
        sendJson(res, 200, { session: detail });
        return;
      }
      if (req.method === "GET" && pathname === "/api/settings") {
        const settings = await this.orbitService.getSettings();
        sendJson(res, 200, { settings });
        return;
      }
      if (req.method === "PUT" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        const settings = await this.orbitService.saveSettings(body);
        this.broadcastEvent("update", { reason: "settings_saved" });
        sendJson(res, 200, { settings });
        return;
      }
      if (req.method === "GET" && pathname === "/api/pricing") {
        const pricing = await this.orbitService.getPricing();
        sendJson(res, 200, { pricing });
        return;
      }
      if (req.method === "PUT" && pathname === "/api/pricing") {
        const body = await readJsonBody(req);
        const pricing = await this.orbitService.savePricing(body);
        this.broadcastEvent("update", { reason: "pricing_saved" });
        sendJson(res, 200, { pricing });
        return;
      }
      if (req.method === "POST" && pathname === "/api/pricing/reset") {
        const pricing = await this.orbitService.resetPricing();
        this.broadcastEvent("update", { reason: "pricing_reset" });
        sendJson(res, 200, { pricing });
        return;
      }
      if (req.method === "GET" && pathname.startsWith("/api/export/")) {
        const id = decodeURIComponent(pathname.slice("/api/export/".length)) || void 0;
        const fmtParam = url.searchParams.get("format") === "json" ? "json" : "csv";
        const exported = await this.orbitService.exportSession(id, fmtParam);
        if (!exported) {
          sendJson(res, 404, { error: "Session not found" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": exported.mimeType,
          "Content-Disposition": `attachment; filename="${exported.filename}"`,
          "Cache-Control": "no-store"
        });
        res.end(exported.content);
        return;
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
};

// src/web/cli.ts
function parsePortArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--port=")) {
      const val = Number(arg.slice("--port=".length));
      if (Number.isInteger(val) && val >= 0 && val <= 65535) return val;
    } else if (arg === "--port" && argv[i + 1]) {
      const val = Number(argv[i + 1]);
      if (Number.isInteger(val) && val >= 0 && val <= 65535) return val;
    }
  }
  return void 0;
}
async function main() {
  const dataDir = resolveDataDir(process.argv);
  const orbitService = new OrbitService(dataDir);
  const settings = await orbitService.getSettings();
  const preferredPort = parsePortArg(process.argv) ?? settings.webMirror.port;
  const webMirror = new WebMirrorServer(orbitService, "0.1.0");
  const status = await webMirror.start(preferredPort);
  console.error(`[agy-orbit web] Listening on ${status.url}`);
  console.error(`[agy-orbit web] Sidebar mode: ${status.sidebarUrl}`);
  console.error(`[agy-orbit web] Data dir: ${dataDir}`);
  const shutdown = async () => {
    await webMirror.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
main().catch((err) => {
  console.error("[agy-orbit web] Fatal error:", err);
  process.exit(1);
});
