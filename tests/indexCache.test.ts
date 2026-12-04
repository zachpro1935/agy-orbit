import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { OrbitIndexCache } from '../src/core/indexCache.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample-transcript.jsonl');

describe('OrbitIndexCache', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('skips reparsing unchanged files and invalidates on append or pricing change', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-cache-'));
    const dataDir = path.join(tmpDir, 'data');
    const transcriptFile = path.join(tmpDir, 'transcript.jsonl');
    await fs.copyFile(FIXTURE_PATH, transcriptFile);

    const parser = new IncrementalTranscriptParser();
    const indexCache = new OrbitIndexCache(dataDir);
    const pricing = cloneDefaultPricing();
    const settings = cloneDefaultSettings();
    const stat1 = await fs.stat(transcriptFile);

    const discovered = [
      {
        conversationId: 'conv-cache-1',
        transcriptPath: transcriptFile,
        source: 'desktop' as const,
        mtimeMs: stat1.mtimeMs,
      },
    ];

    // First sync parses file
    const e1 = await indexCache.sync(discovered, new Map(), parser, pricing, settings);
    expect(e1).toHaveLength(1);
    expect(indexCache.lastSyncParseCount).toBe(1);

    // Second sync with fresh instance & unchanged stat skips parsing
    const indexCache2 = new OrbitIndexCache(dataDir);
    const parser2 = new IncrementalTranscriptParser();
    const e2 = await indexCache2.sync(discovered, new Map(), parser2, pricing, settings);
    expect(e2).toHaveLength(1);
    expect(indexCache2.lastSyncParseCount).toBe(0);
    expect(e2[0].summary.totalCostUsd).toBeCloseTo(e1[0].summary.totalCostUsd, 6);

    // Append a new step -> mtime/size changes -> triggers reparse
    await fs.appendFile(
      transcriptFile,
      JSON.stringify({
        step_index: 8,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-04T06:02:00Z',
        model: 'gemini-4-neon-xhigh',
        input_tokens: 1500,
        cache_read_tokens: 26000,
        output_tokens: 250,
      }) + '\n',
      'utf8',
    );
    const stat2 = await fs.stat(transcriptFile);
    discovered[0].mtimeMs = stat2.mtimeMs;

    const e3 = await indexCache2.sync(discovered, new Map(), parser2, pricing, settings);
    expect(indexCache2.lastSyncParseCount).toBe(1);
    expect(e3[0].summary.plannerStepCount).toBe(4);

    // Pricing change -> configFingerprint changes -> invalidates & reparses
    const modifiedPricing = cloneDefaultPricing();
    modifiedPricing.currency.usdToVnd = 26000;
    await indexCache2.sync(discovered, new Map(), parser2, modifiedPricing, settings);
    expect(indexCache2.lastSyncParseCount).toBe(1);
  });
});
