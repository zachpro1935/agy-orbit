import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OrbitService } from '../src/core/service.js';
import { WebMirrorServer } from '../src/web/httpServer.js';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample-transcript.jsonl');

describe('WebMirrorServer HTTP & SSE integration', () => {
  let tmpDir = '';
  let webServer: WebMirrorServer | null = null;

  afterEach(async () => {
    if (webServer) {
      await webServer.stop();
      webServer = null;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('serves API endpoints, HTML UI, export, and SSE events on 127.0.0.1', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-web-'));
    const dataDir = path.join(tmpDir, 'data');
    const brainRoot = path.join(tmpDir, 'brain');
    const convDir = path.join(brainRoot, 'conv-alpha-1', '.system_generated', 'logs');
    await fs.mkdir(convDir, { recursive: true });
    await fs.copyFile(FIXTURE_PATH, path.join(convDir, 'transcript.jsonl'));

    const service = new OrbitService(dataDir);
    await service.saveSettings({
      extraScanRoots: [brainRoot],
      enableConversationService: false,
    });

    const uiFile = path.join(tmpDir, 'mock-ui.html');
    await fs.writeFile(uiFile, '<!doctype html><html><body>Agy Orbit Mock</body></html>', 'utf8');
    process.env.ORBIT_APP_HTML = uiFile;

    try {
      webServer = new WebMirrorServer(service, '0.1.0');
      const status = await webServer.start(0);
      expect(status.running).toBe(true);
      expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      const healthRes = await fetch(`${status.url}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; mode: string };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.mode).toBe('http');

      const htmlRes = await fetch(`${status.url}/`);
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain('Agy Orbit Mock');

      const sessionsRes = await fetch(`${status.url}/api/sessions`);
      expect(sessionsRes.status).toBe(200);
      const sessionsJson = (await sessionsRes.json()) as {
        sessions: Array<{ conversationId: string }>;
      };
      expect(sessionsJson.sessions.some((s) => s.conversationId === 'conv-alpha-1')).toBe(true);

      const detailRes = await fetch(`${status.url}/api/session/conv-alpha-1`);
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as {
        session: { steps: unknown[] };
      };
      expect(detailJson.session.steps).toHaveLength(3);

      const csvRes = await fetch(`${status.url}/api/export/conv-alpha-1?format=csv`);
      expect(csvRes.status).toBe(200);
      expect(await csvRes.text()).toContain('step_index,timestamp,model');

      const overviewRes = await fetch(`${status.url}/api/overview?range=30d&source=all`);
      expect(overviewRes.status).toBe(200);
      const overviewJson = (await overviewRes.json()) as {
        overview: { heatmap: unknown[]; sessions: unknown[] };
      };
      expect(overviewJson.overview.heatmap).toHaveLength(371);
      expect(overviewJson.overview.sessions.length).toBeGreaterThanOrEqual(1);

      const handoffRes = await fetch(`${status.url}/api/handoff/conv-alpha-1`);
      expect(handoffRes.status).toBe(200);
      const handoffJson = (await handoffRes.json()) as {
        handoff: { freshSessionPrompt: string };
      };
      expect(handoffJson.handoff.freshSessionPrompt).toContain('Refactor the auth middleware');

      const quotaRes = await fetch(`${status.url}/api/quota`);
      expect(quotaRes.status).toBe(200);
      const quotaJson = (await quotaRes.json()) as {
        quota: { rolling5h: { windowHours: number }; rolling7d: { windowHours: number } };
      };
      expect(quotaJson.quota.rolling5h.windowHours).toBe(5);
      expect(quotaJson.quota.rolling7d.windowHours).toBe(168);

      // Probe SSE endpoint headers cleanly
      const sseController = new AbortController();
      const sseRes = await fetch(`${status.url}/api/events`, { signal: sseController.signal });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
      sseController.abort();
    } finally {
      delete process.env.ORBIT_APP_HTML;
    }
  });

  it('auto-stops after idleTimeoutMs when zero SSE clients are connected', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-idle-'));
    const dataDir = path.join(tmpDir, 'data');
    const brainRoot = path.join(tmpDir, 'brain');
    await fs.mkdir(brainRoot, { recursive: true });

    const service = new OrbitService(dataDir);
    await service.saveSettings({
      extraScanRoots: [brainRoot],
      enableConversationService: false,
    });

    webServer = new WebMirrorServer(service, '0.1.0');
    const status = await webServer.start(0, { idleTimeoutMs: 150 });
    expect(status.running).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(webServer.getStatus().running).toBe(false);
  });
});
