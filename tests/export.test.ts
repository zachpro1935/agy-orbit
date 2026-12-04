import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { exportSessionCsv, exportSessionJson } from '../src/core/export.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';
import type { SessionDetail } from '../src/core/types.js';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample-transcript.jsonl');

describe('session exporter', () => {
  it('exports RFC-4180 CSV and structured JSON cleanly', async () => {
    const pricing = cloneDefaultPricing();
    const settings = cloneDefaultSettings();
    const parser = new IncrementalTranscriptParser();
    const parsed = await parser.parseFile(FIXTURE_PATH, pricing, settings);

    const detail: SessionDetail = {
      summary: {
        conversationId: 'conv-test-1234',
        title: 'Test Session',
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

    const csv = exportSessionCsv(detail);
    const lines = csv.trim().split(/\r?\n/);
    expect(lines).toHaveLength(4); // header + 3 steps
    expect(lines[0]).toContain('step_index,timestamp,model');
    expect(lines[1]).toContain('read_file|run_command');

    const json = exportSessionJson(detail);
    const parsedJson = JSON.parse(json) as SessionDetail;
    expect(parsedJson.summary.conversationId).toBe('conv-test-1234');
    expect(parsedJson.steps).toHaveLength(3);
  });
});
