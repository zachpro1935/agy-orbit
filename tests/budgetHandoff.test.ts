import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateBudget } from '../src/core/budget.js';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { buildHandoffPayload } from '../src/core/handoff.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';
import type { SessionDetail } from '../src/core/types.js';
import { compareSemver } from '../src/core/updates.js';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample-transcript.jsonl');

describe('Budget Alerts, Smart Handoff & Semver Updates', () => {
  it('evaluates ok, warning, and exceeded budget levels accurately', () => {
    const settings = cloneDefaultSettings();
    settings.budgets = {
      enabled: true,
      sessionUsdLimit: 2.0,
      dailyUsdLimit: 10.0,
      warnAtPct: 80,
      browserNotify: false,
    };

    const ok = evaluateBudget(0.5, 2.0, settings, 25500);
    expect(ok.highestLevel).toBe('ok');

    const warn = evaluateBudget(1.7, 4.0, settings, 25500);
    expect(warn.session.level).toBe('warning');
    expect(warn.daily.level).toBe('ok');
    expect(warn.highestLevel).toBe('warning');

    const exceeded = evaluateBudget(1.7, 10.5, settings, 25500);
    expect(exceeded.daily.level).toBe('exceeded');
    expect(exceeded.highestLevel).toBe('exceeded');
  });

  it('builds structured zero-token handoff prompt and summarize prompt from transcript', async () => {
    const pricing = cloneDefaultPricing();
    const settings = cloneDefaultSettings();
    const parser = new IncrementalTranscriptParser();
    const parsed = await parser.parseFile(FIXTURE_PATH, pricing, settings);

    const detail: SessionDetail = {
      summary: {
        conversationId: 'conv-handoff-1',
        title: 'Refactor auth middleware',
        source: 'desktop',
        transcriptPath: FIXTURE_PATH,
        mtimeMs: parsed.mtimeMs,
        startedAt: parsed.startedAt,
        updatedAt: new Date(parsed.mtimeMs).toISOString(),
        isLikelyActive: false,
        tags: [],
        subagentCount: 0,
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
      },
      steps: parsed.steps,
      tools: parsed.tools,
      optimum: parsed.optimum,
      currency: pricing.currency,
      warnings: parsed.warnings,
      todayCostUsd: parsed.totalCostUsd,
      todayCostVnd: parsed.totalCostVnd,
    };

    const handoff = buildHandoffPayload(detail, parsed.handoffContext);
    expect(handoff.freshSessionPrompt).toContain('Refactor the auth middleware');
    expect(handoff.freshSessionPrompt).toContain('src/auth.ts');
    expect(handoff.freshSessionPrompt).toContain('npm test');
    expect(handoff.summarizeRequestPrompt).toContain('Markdown handoff summary');
    expect(handoff.stats.touchedFilesCount).toBe(1);
    expect(handoff.stats.commandsCount).toBe(1);
  });

  it('compares semver versions accurately', () => {
    expect(compareSemver('v0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', 'v0.1.1')).toBeLessThan(0);
  });
});
