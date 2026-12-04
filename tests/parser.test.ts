import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloneDefaultPricing, cloneDefaultSettings } from '../src/core/defaults.js';
import { IncrementalTranscriptParser } from '../src/core/parser.js';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample-transcript.jsonl');

describe('IncrementalTranscriptParser', () => {
  it('parses fixture transcript with accurate context math and tool attribution', async () => {
    const parser = new IncrementalTranscriptParser();
    const res = await parser.parseFile(
      FIXTURE_PATH,
      cloneDefaultPricing(),
      cloneDefaultSettings(),
    );

    expect(res.turnCount).toBe(2);
    expect(res.steps).toHaveLength(3);
    expect(res.firstUserSnippet).toBe('Refactor the auth middleware and add session tests');

    // Step 0: input 18000, cache 0 -> ctx 18000
    expect(res.steps[0].totalContextTokens).toBe(18_000);
    expect(res.steps[0].deltaContext).toBe(18_000);
    expect(res.steps[0].cacheHitRate).toBe(0);

    // Step 1: input 6000, cache 18000 -> ctx 24000, delta +6000
    expect(res.steps[1].totalContextTokens).toBe(24_000);
    expect(res.steps[1].deltaContext).toBe(6_000);
    expect(res.steps[1].cacheHitRate).toBeCloseTo(0.75, 4);

    // Step 2: input 3000, cache 23000 -> ctx 26000, delta +2000
    expect(res.steps[2].totalContextTokens).toBe(26_000);
    expect(res.steps[2].deltaContext).toBe(2_000);

    // Total tool tokens attributed across read_file + run_command (6000) and edit_file (2000)
    const totalToolTokens = res.tools.reduce((sum, t) => sum + t.estimatedTokens, 0);
    expect(totalToolTokens).toBeCloseTo(8_000, -1);
    expect(res.tools[0].toolName).toBe('read_file');
  });

  it('tails incremental appends and survives mid-line partial writes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-parser-'));
    const filePath = path.join(tmpDir, 'transcript.jsonl');
    const parser = new IncrementalTranscriptParser();
    const pricing = cloneDefaultPricing();
    const settings = cloneDefaultSettings();

    try {
      const line1 = JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\nHello\n</USER_REQUEST>',
      });
      const line2 = JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon-xhigh',
        input_tokens: 10_000,
        cache_read_tokens: 0,
        output_tokens: 200,
      });

      await fs.writeFile(filePath, `${line1}\n${line2}\n`, 'utf8');
      const r1 = await parser.parseFile(filePath, pricing, settings);
      expect(r1.steps).toHaveLength(1);
      expect(r1.currentContextTokens).toBe(10_000);

      // Write partial third line (no trailing newline yet)
      const line3 = JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon-xhigh',
        input_tokens: 2_500,
        cache_read_tokens: 10_000,
        output_tokens: 300,
      });
      const splitAt = Math.floor(line3.length / 2);
      await fs.appendFile(filePath, line3.slice(0, splitAt), 'utf8');
      const r2 = await parser.parseFile(filePath, pricing, settings);
      expect(r2.steps).toHaveLength(1); // Partial line held cleanly

      // Finish line 3
      await fs.appendFile(filePath, `${line3.slice(splitAt)}\n`, 'utf8');
      const r3 = await parser.parseFile(filePath, pricing, settings);
      expect(r3.steps).toHaveLength(2);
      expect(r3.currentContextTokens).toBe(12_500);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('marks compactedBefore and records negative deltaContext after CHECKPOINT', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-compact-'));
    const filePath = path.join(tmpDir, 'transcript.jsonl');
    const parser = new IncrementalTranscriptParser();

    try {
      const lines = [
        JSON.stringify({
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-04T15:52:38Z',
          model: 'gemini-4-neon-xhigh',
          input_tokens: 50_000,
          cache_read_tokens: 150_000,
          output_tokens: 1_000,
        }),
        JSON.stringify({
          step_index: 2,
          type: 'CHECKPOINT',
          created_at: '2026-12-04T15:53:57Z',
          input_tokens: 180_000,
          cache_read_tokens: 0,
          output_tokens: 3_000,
        }),
        JSON.stringify({
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-04T15:54:38Z',
          model: 'gemini-4-hydrogen-high',
          input_tokens: 35_000,
          cache_read_tokens: 0,
          output_tokens: 800,
        }),
      ];
      await fs.writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');

      const res = await parser.parseFile(filePath, cloneDefaultPricing(), cloneDefaultSettings());
      expect(res.steps).toHaveLength(2);
      expect(res.steps[0].compactedBefore).toBeUndefined();
      expect(res.steps[1].compactedBefore).toBe(true);
      expect(res.steps[1].deltaContext).toBe(-165_000);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
