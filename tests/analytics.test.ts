import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildGlobalOverview, buildSubagentRollupForSession } from '../src/core/analytics.js';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { OrbitIndexCache } from '../src/core/indexCache.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';

describe('Global Analytics, 53-Week Heatmap & Subagent Rollup', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('builds 371-day heatmap, trends, model breakdown, and links spawned subagents', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-analytics-'));
    const dataDir = path.join(tmpDir, 'data');
    const parentId = '11111111-1111-4111-8111-111111111111';
    const childId = '22222222-2222-4222-8222-222222222222';

    const parentFile = path.join(tmpDir, 'parent.jsonl');
    const childFile = path.join(tmpDir, 'child.jsonl');

    const nowIso = '2026-12-04T08:00:00Z';
    await fs.writeFile(
      parentFile,
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\nAudit the repo\n</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          model: 'gemini-4-neon-xhigh',
          input_tokens: 15000,
          cache_read_tokens: 0,
          output_tokens: 500,
          tool_calls: [
            {
              name: 'invoke_subagent',
              args: { Role: 'Codebase Researcher', TypeName: 'research' },
            },
          ],
        }),
        JSON.stringify({
          step_index: 2,
          type: 'GENERIC',
          created_at: nowIso,
          content: `Spawned subagent conversation ${childId}`,
        }),
      ].join('\n') + '\n',
      'utf8',
    );

    await fs.writeFile(
      childFile,
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          created_at: nowIso,
          content: 'Research codebase',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          model: 'gemini-4-hydrogen-high',
          input_tokens: 10000,
          cache_read_tokens: 0,
          output_tokens: 300,
        }),
      ].join('\n') + '\n',
      'utf8',
    );

    const parser = new IncrementalTranscriptParser();
    const cache = new OrbitIndexCache(dataDir);
    const pricing = cloneDefaultPricing();
    const settings = cloneDefaultSettings();

    const pStat = await fs.stat(parentFile);
    const cStat = await fs.stat(childFile);

    const entries = await cache.sync(
      [
        {
          conversationId: parentId,
          transcriptPath: parentFile,
          source: 'desktop',
          mtimeMs: pStat.mtimeMs,
        },
        {
          conversationId: childId,
          transcriptPath: childFile,
          source: 'desktop',
          mtimeMs: cStat.mtimeMs,
        },
      ],
      new Map(),
      parser,
      pricing,
      settings,
    );

    const overview = buildGlobalOverview(entries, pricing, settings, {
      range: '30d',
      source: 'all',
      now: new Date('2026-12-04T15:00:00+07:00'),
    });

    expect(overview.heatmap).toHaveLength(371);
    expect(overview.trends.daily).toHaveLength(30);
    expect(overview.trends.weekly).toHaveLength(16);
    expect(overview.trends.monthly).toHaveLength(12);
    expect(overview.modelBreakdown.length).toBeGreaterThanOrEqual(2);

    expect(overview.subagentRollups).toHaveLength(1);
    const rollup = overview.subagentRollups[0];
    expect(rollup.parentId).toBe(parentId);
    expect(rollup.subagentCount).toBe(1);
    expect(rollup.children[0].conversationId).toBe(childId);
    expect(rollup.children[0].role).toBe('Codebase Researcher');
    expect(rollup.combinedCostUsd).toBeCloseTo(rollup.mainCostUsd + rollup.subagentsCostUsd, 6);

    const singleRollup = buildSubagentRollupForSession(parentId, entries);
    expect(singleRollup?.subagentCount).toBe(1);
  });
});
