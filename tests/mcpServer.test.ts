import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SERVER_DIST = path.resolve(process.cwd(), 'dist/server.mjs');
const UI_DIST = path.resolve(process.cwd(), 'dist/ui.html');

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class StdioRpcHarness {
  private buffer = '';
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (res: JsonRpcResponse) => void; reject: (err: Error) => void }
  >();
  public readonly nonJsonStdoutLines: string[] = [];

  constructor(private readonly proc: ChildProcessWithoutNullStreams) {
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as JsonRpcResponse;
          if (typeof msg.id === 'number') {
            const entry = this.pending.get(msg.id);
            if (entry) {
              this.pending.delete(msg.id);
              entry.resolve(msg);
            }
          }
        } catch {
          this.nonJsonStdoutLines.push(trimmed);
        }
      }
    });
  }

  request(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method} (id=${id})`));
      }, 8000);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.proc.stdin.write(payload);
    });
  }

  notify(method: string, params?: Record<string, unknown>): void {
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    this.proc.stdin.write(payload);
  }
}

describe('MCP App stdio server integration', () => {
  let tmpDir = '';
  let child: ChildProcessWithoutNullStreams | null = null;

  afterEach(async () => {
    if (child && !child.killed) {
      child.kill();
      child = null;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('preserves Antigravity entrypoints, app-only visibility, UI resource, and zero stdout noise', async () => {
    await fs.access(SERVER_DIST);
    await fs.access(UI_DIST);

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-orbit-mcp-'));
    const dataDir = path.join(tmpDir, 'data');

    child = spawn(process.execPath, [SERVER_DIST, `--data-dir=${dataDir}`], {
      env: { ...process.env, ORBIT_APP_HTML: UI_DIST },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rpc = new StdioRpcHarness(child);

    const initRes = await rpc.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'vitest-mcp-probe', version: '1.0.0' },
    });
    expect(initRes.error).toBeUndefined();
    rpc.notify('notifications/initialized', {});

    const toolsRes = await rpc.request('tools/list', {});
    expect(toolsRes.error).toBeUndefined();
    const tools = (toolsRes.result?.tools || []) as Array<{
      name: string;
      _meta?: Record<string, unknown>;
    }>;

    const sessionTool = tools.find((t) => t.name === 'open_orbit_session');
    const overviewTool = tools.find((t) => t.name === 'open_orbit_overview');
    expect(sessionTool).toBeDefined();
    expect(overviewTool).toBeDefined();

    expect((sessionTool?._meta?.ui as { resourceUri?: string })?.resourceUri).toBe(
      'ui://agy-orbit/app.html',
    );
    expect(sessionTool?._meta?.['com.google.antigravity/ui']).toEqual({
      entrypoints: [{ type: 'aux_pane', title: 'Agy Orbit' }],
    });
    expect(overviewTool?._meta?.['com.google.antigravity/ui']).toEqual({
      entrypoints: [{ type: 'global', title: 'Agy Orbit' }],
    });

    const appOnlyTools = tools.filter((t) => t.name.startsWith('orbit_'));
    const modelVisibleTools = tools.filter((t) => !t.name.startsWith('orbit_'));
    expect(modelVisibleTools.map((t) => t.name).sort()).toEqual([
      'open_orbit_overview',
      'open_orbit_session',
    ]);
    expect(appOnlyTools.length).toBe(15);
    for (const tool of appOnlyTools) {
      expect((tool._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app']);
    }

    const resourcesRes = await rpc.request('resources/list', {});
    const resources = (resourcesRes.result?.resources || []) as Array<{
      uri: string;
      mimeType?: string;
    }>;
    expect(resources.some((r) => r.uri === 'ui://agy-orbit/app.html')).toBe(true);

    const readRes = await rpc.request('resources/read', { uri: 'ui://agy-orbit/app.html' });
    const contents = (readRes.result?.contents || []) as Array<{
      mimeType?: string;
      text?: string;
    }>;
    expect(contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
    expect(contents[0]?.text).toContain('<!doctype html>');

    const callSession = await rpc.request('tools/call', {
      name: 'open_orbit_session',
      arguments: {},
    });
    expect(callSession.error).toBeUndefined();
    expect((callSession.result?.structuredContent as { initialView?: string })?.initialView).toBe(
      'session',
    );

    const callSettings = await rpc.request('tools/call', {
      name: 'orbit_get_settings',
      arguments: {},
    });
    expect(callSettings.error).toBeUndefined();
    expect(
      (callSettings.result?.structuredContent as { settings?: { webMirror?: { port: number } } })
        ?.settings?.webMirror?.port,
    ).toBe(3847);

    const callOverview = await rpc.request('tools/call', {
      name: 'orbit_get_overview',
      arguments: { range: '30d', source: 'all' },
    });
    expect(callOverview.error).toBeUndefined();
    expect(
      (callOverview.result?.structuredContent as { overview?: { heatmap?: unknown[] } })?.overview
        ?.heatmap,
    ).toHaveLength(371);

    const callHandoff = await rpc.request('tools/call', {
      name: 'orbit_get_handoff',
      arguments: {},
    });
    expect(callHandoff.error).toBeUndefined();

    const callQuota = await rpc.request('tools/call', {
      name: 'orbit_get_quota',
      arguments: {},
    });
    expect(callQuota.error).toBeUndefined();
    expect(
      (callQuota.result?.structuredContent as { quota?: { rolling5h?: { windowHours: number } } })
        ?.quota?.rolling5h?.windowHours,
    ).toBe(5);

    // Ensure zero non-JSON-RPC noise polluted stdout
    expect(rpc.nonJsonStdoutLines).toEqual([]);
  });
});
