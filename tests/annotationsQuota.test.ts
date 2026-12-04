import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AnnotationsReader, parseAnnotationPbtxt } from '../src/core/annotations.js';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { OrbitIndexCache } from '../src/core/indexCache.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';
import { buildQuotaOverview, dedupeQuotaPools } from '../src/core/quota.js';

describe('Annotations pbtxt parser, Subagent enrichment & Quota engine', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('parses pbtxt titles including UTF-8 octal escapes, archived, and plan_execute flags', () => {
    const raw =
      'title:"X\\303\\263a B\\341\\273\\233t M\\341\\273\\245c Trong Rhino"  archived:true  last_user_view_time:{seconds:1796181821  nanos:339000000}  plan_execute:true';
    const parsed = parseAnnotationPbtxt(raw);
    expect(parsed.title).toBe('Xóa Bớt Mục Trong Rhino');
    expect(parsed.archived).toBe(true);
    expect(parsed.planExecute).toBe(true);
    expect(parsed.lastUserViewMs).toBe(1796181821 * 1000);
  });

  it('reads .pbtxt titles in OrbitIndexCache and names unnamed child subagents by Role', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-annot-'));
    const dataDir = path.join(tmpDir, 'data');
    const annDir = path.join(tmpDir, 'annotations');
    await fs.mkdir(annDir, { recursive: true });

    const parentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const childId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    await fs.writeFile(
      path.join(annDir, `${parentId}.pbtxt`),
      'title:"System Architecture And Implementation Plan"  plan_execute:true\n',
      'utf8',
    );

    const parentFile = path.join(tmpDir, 'parent.jsonl');
    const childFile = path.join(tmpDir, 'child.jsonl');

    const nowIso = '2026-12-04T12:00:00Z';
    await fs.writeFile(
      parentFile,
      [
        JSON.stringify({
          step_index: 0,
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/grill-me raw prompt\n</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          model: 'gemini-4-neon-xhigh',
          input_tokens: 12000,
          cache_read_tokens: 0,
          output_tokens: 400,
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
          content: `Spawned ${childId}`,
        }),
      ].join('\n') + '\n',
      'utf8',
    );

    await fs.writeFile(
      childFile,
      [
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          model: 'gemini-4-hydrogen-high',
          input_tokens: 8000,
          cache_read_tokens: 0,
          output_tokens: 200,
        }),
      ].join('\n') + '\n',
      'utf8',
    );

    const reader = new AnnotationsReader(() => annDir);
    const cache = new OrbitIndexCache(dataDir, reader);
    const parser = new IncrementalTranscriptParser();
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

    const parent = entries.find((e) => e.conversationId === parentId);
    const child = entries.find((e) => e.conversationId === childId);
    expect(parent?.summary.title).toBe('System Architecture And Implementation Plan');
    expect(parent?.summary.planExecute).toBe(true);
    expect(child?.summary.title).toBe('Subagent: Codebase Researcher');
    expect(child?.summary.parentConversationId).toBe(parentId);
  });

  it('deduplicates model quota pools and computes 5h/7d rolling usage windows', async () => {
    const pools = dedupeQuotaPools([
      {
        label: 'Gemini 4 Neon (High)',
        modelId: 'gemini-4-neon-high',
        quotaInfo: { remainingFraction: 0.8581674, resetTime: '2026-12-04T17:30:23Z' },
      },
      {
        label: 'Gemini 4 Carbon (High)',
        modelId: 'gemini-4-carbon-high',
        quotaInfo: { remainingFraction: 0.8581674, resetTime: '2026-12-04T17:30:23Z' },
      },
      {
        label: 'Orchestrator (Carbon)',
        modelId: 'gemini-pro-orchestrator',
        quotaInfo: { remainingFraction: 0.8581674, resetTime: '2026-12-04T17:30:23Z' },
      },
      {
        label: 'Claude Opus 5.5 (High)',
        modelId: 'claude-opus-5-5-high',
        quotaInfo: { remainingFraction: 1, resetTime: '2026-12-04T20:10:01Z' },
      },
      {
        label: 'Claude Sonnet 5.5 (High)',
        modelId: 'claude-sonnet-5-5-high',
        quotaInfo: { remainingFraction: 1, resetTime: '2026-12-04T20:10:01Z' },
      },
    ]);

    expect(pools).toHaveLength(2);
    expect(pools[0].label).toBe('Gemini 4 & Orchestrator');
    expect(pools[0].remainingPct).toBeCloseTo(85.8, 1);
    expect(pools[1].label).toBe('Claude 5.5');
    expect(pools[1].remainingPct).toBe(100);

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-quota-'));
    const tFile = path.join(tmpDir, 't.jsonl');
    const now = new Date('2026-12-04T15:30:00Z');
    const twoHoursAgo = '2026-12-04T13:30:00Z';
    const threeDaysAgo = '2026-12-01T13:30:00Z';

    await fs.writeFile(
      tFile,
      [
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: threeDaysAgo,
          model: 'gemini-4-hydrogen-high',
          input_tokens: 10000,
          cache_read_tokens: 0,
          output_tokens: 500,
        }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          created_at: twoHoursAgo,
          model: 'gemini-4-neon-xhigh',
          input_tokens: 5000,
          cache_read_tokens: 10000,
          output_tokens: 500,
        }),
      ].join('\n') + '\n',
      'utf8',
    );

    const parser = new IncrementalTranscriptParser();
    const parsed = await parser.parseFile(tFile, cloneDefaultPricing(), cloneDefaultSettings());
    expect(parsed.steps[0].dateKey).toBeTruthy();
    expect(parsed.steps[1].turnIndex).toBe(0);

    const cache = new OrbitIndexCache(path.join(tmpDir, 'data'));
    const stat = await fs.stat(tFile);
    const entries = await cache.sync(
      [{ conversationId: 'q1', transcriptPath: tFile, source: 'desktop', mtimeMs: stat.mtimeMs }],
      new Map(),
      parser,
      cloneDefaultPricing(),
      cloneDefaultSettings(),
    );

    const quota = buildQuotaOverview(
      {
        planStatus: { planInfo: { planName: 'Pro', teamsTier: 'TEAMS_TIER_PRO' } },
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              quotaInfo: { remainingFraction: 0.858, resetTime: '2026-12-04T17:30:23Z' },
            },
          ],
        },
      },
      entries,
      now,
    );

    expect(quota.liveAvailable).toBe(true);
    expect(quota.planName).toBe('Pro');
    expect(quota.rolling5h.steps).toBe(1);
    expect(quota.rolling7d.steps).toBe(2);
  });
});
