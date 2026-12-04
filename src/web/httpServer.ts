import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OrbitService } from '../core/service.js';
import type {
  ExportFormat,
  OrbitSettings,
  OverviewRange,
  SessionSourceKind,
  WebMirrorStatus,
} from '../core/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function resolveUiHtmlPath(): string {
  const override = process.env.ORBIT_APP_HTML?.trim();
  if (override) return path.resolve(override);
  return path.resolve(__dirname, 'ui.html');
}

export async function loadUiHtml(): Promise<string> {
  const htmlPath = resolveUiHtmlPath();
  return fs.readFile(htmlPath, 'utf8');
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

async function readJsonBody(req: http.IncomingMessage, maxBytes = 1_048_576): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export class WebMirrorServer {
  private server: http.Server | null = null;
  private boundPort: number | null = null;
  private lastError: string | undefined;
  private readonly sseClients = new Set<http.ServerResponse>();
  private watchers: fsSync.FSWatcher[] = [];
  private watchTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private idleCheckTimer: NodeJS.Timeout | null = null;
  private idleTimeoutMs = 0;
  private lastActivityAt = Date.now();
  private lastFingerprint = '';

  constructor(
    private readonly orbitService: OrbitService,
    private readonly version = '0.1.0',
  ) {}

  getStatus(): WebMirrorStatus {
    const running = this.server !== null && this.boundPort !== null;
    const baseUrl = running ? `http://127.0.0.1:${this.boundPort}` : null;
    return {
      running,
      port: this.boundPort,
      url: baseUrl,
      sidebarUrl: baseUrl ? `${baseUrl}/?view=sidebar` : null,
      error: this.lastError,
    };
  }

  async start(preferredPort = 3847, options?: { idleTimeoutMs?: number }): Promise<WebMirrorStatus> {
    if (this.server && this.boundPort !== null) {
      this.lastActivityAt = Date.now();
      if (options?.idleTimeoutMs !== undefined) {
        this.configureIdleTimer(options.idleTimeoutMs);
      }
      return this.getStatus();
    }

    this.lastError = undefined;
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
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EADDRINUSE' && offset < maxAttempts - 1) {
          continue;
        }
        this.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      }
    }

    return this.getStatus();
  }

  async stop(): Promise<WebMirrorStatus> {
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
        // ignore close error
      }
    }
    this.watchers = [];

    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.boundPort = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }

    return this.getStatus();
  }

  private configureIdleTimer(idleTimeoutMs: number): void {
    if (this.idleCheckTimer) {
      clearInterval(this.idleCheckTimer);
      this.idleCheckTimer = null;
    }
    this.idleTimeoutMs = Math.max(0, idleTimeoutMs);
    if (this.idleTimeoutMs <= 0) return;

    const checkIntervalMs = Math.max(50, Math.min(30_000, Math.floor(this.idleTimeoutMs / 2)));
    this.idleCheckTimer = setInterval(() => {
      if (!this.server) return;
      if (this.sseClients.size === 0 && Date.now() - this.lastActivityAt >= this.idleTimeoutMs) {
        console.error(
          `[agy-orbit] Web mirror auto-stopped after ${Math.round(this.idleTimeoutMs / 1000)}s idle.`,
        );
        void this.stop();
      }
    }, checkIntervalMs);
    this.idleCheckTimer.unref?.();
  }

  private listenOnPort(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });

      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        reject(err);
      };

      const onListening = () => {
        server.removeListener('error', onError);
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          this.server = server;
          this.boundPort = addr.port;
          resolve();
        } else {
          server.close();
          reject(new Error('Failed to determine bound port'));
        }
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  }

  private async setupWatchers(): Promise<void> {
    const roots = await this.orbitService.getWatchRoots();
    for (const rootDir of roots) {
      try {
        if (!fsSync.existsSync(rootDir)) continue;
        const watcher = fsSync.watch(rootDir, { recursive: true }, () => {
          this.scheduleBroadcast('fs_change');
        });
        watcher.on('error', () => {
          // Ignore transient watcher errors
        });
        this.watchers.push(watcher);
      } catch {
        // Recursive watch may not be supported on all Linux filesystems; fallback timer covers it
      }
    }

    this.heartbeatTimer = setInterval(() => {
      void this.checkFingerprintAndBroadcast();
    }, 2000);
    this.heartbeatTimer.unref?.();
  }

  private scheduleBroadcast(reason: string): void {
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      this.broadcastEvent('update', { reason, timestamp: new Date().toISOString() });
    }, 250);
  }

  private async checkFingerprintAndBroadcast(): Promise<void> {
    if (this.sseClients.size === 0) return;
    try {
      const sessions = await this.orbitService.listSessions(5);
      const fp = sessions
        .map((s) => `${s.conversationId}:${s.mtimeMs}:${s.plannerStepCount}`)
        .join('|');
      if (fp !== this.lastFingerprint) {
        this.lastFingerprint = fp;
        this.broadcastEvent('update', {
          reason: 'poll_diff',
          timestamp: new Date().toISOString(),
        });
      }
    } catch {
      // ignore poll error
    }
  }

  private broadcastEvent(eventName: string, data: unknown): void {
    if (this.sseClients.size === 0) return;
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.lastActivityAt = Date.now();
    try {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      if (!isAllowedOrigin(origin)) {
        sendJson(res, 403, { error: 'Forbidden origin' });
        return;
      }

      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        try {
          const html = await loadUiHtml();
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(html);
        } catch (err) {
          sendJson(res, 500, {
            error: `Failed to load UI bundle: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        const status = this.getStatus();
        sendJson(res, 200, {
          ok: true,
          version: this.version,
          mode: 'http',
          ...status,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        this.sseClients.add(res);
        req.on('close', () => {
          this.sseClients.delete(res);
          this.lastActivityAt = Date.now();
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/sessions') {
        const limitParam = Number(url.searchParams.get('limit') || '60');
        const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(200, limitParam) : 60;
        const sessions = await this.orbitService.listSessions(limit);
        sendJson(res, 200, { sessions });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/quota') {
        const quota = await this.orbitService.getQuota();
        sendJson(res, 200, { quota });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/overview') {
        const rangeParam = url.searchParams.get('range');
        const sourceParam = url.searchParams.get('source');
        const validRanges = new Set(['7d', '30d', '90d', '365d', 'all']);
        const validSources = new Set(['all', 'desktop', 'cli', 'custom']);
        const range = (
          rangeParam && validRanges.has(rangeParam) ? rangeParam : '30d'
        ) as OverviewRange;
        const source = (
          sourceParam && validSources.has(sourceParam) ? sourceParam : 'all'
        ) as 'all' | SessionSourceKind;
        const overview = await this.orbitService.getOverview({ range, source });
        sendJson(res, 200, { overview });
        return;
      }

      if (
        req.method === 'GET' &&
        (pathname === '/api/handoff' || pathname.startsWith('/api/handoff/'))
      ) {
        const idFromPath = pathname.startsWith('/api/handoff/')
          ? decodeURIComponent(pathname.slice('/api/handoff/'.length))
          : undefined;
        const id = idFromPath || url.searchParams.get('conversationId') || undefined;
        const handoff = await this.orbitService.getHandoff(id);
        sendJson(res, 200, { handoff });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/handoff/create') {
        const body = (await readJsonBody(req)) as { prompt?: string; title?: string };
        if (!body.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
          sendJson(res, 400, { ok: false, error: 'prompt is required' });
          return;
        }
        const result = await this.orbitService.createHandoffConversation(
          body.prompt,
          body.title,
        );
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/updates/check') {
        const update = await this.orbitService.checkForUpdates();
        sendJson(res, 200, { update });
        return;
      }

      if (
        req.method === 'GET' &&
        (pathname === '/api/session' || pathname.startsWith('/api/session/'))
      ) {
        const idFromPath =
          pathname.startsWith('/api/session/')
            ? decodeURIComponent(pathname.slice('/api/session/'.length))
            : undefined;
        const id = idFromPath || url.searchParams.get('conversationId') || undefined;
        const detail = await this.orbitService.getSession(id);
        sendJson(res, 200, { session: detail });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/settings') {
        const settings = await this.orbitService.getSettings();
        sendJson(res, 200, { settings });
        return;
      }

      if (req.method === 'PUT' && pathname === '/api/settings') {
        const body = (await readJsonBody(req)) as Partial<OrbitSettings>;
        const settings = await this.orbitService.saveSettings(body);
        this.broadcastEvent('update', { reason: 'settings_saved' });
        sendJson(res, 200, { settings });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/pricing') {
        const pricing = await this.orbitService.getPricing();
        sendJson(res, 200, { pricing });
        return;
      }

      if (req.method === 'PUT' && pathname === '/api/pricing') {
        const body = await readJsonBody(req);
        const pricing = await this.orbitService.savePricing(body);
        this.broadcastEvent('update', { reason: 'pricing_saved' });
        sendJson(res, 200, { pricing });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/pricing/reset') {
        const pricing = await this.orbitService.resetPricing();
        this.broadcastEvent('update', { reason: 'pricing_reset' });
        sendJson(res, 200, { pricing });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/export/')) {
        const id = decodeURIComponent(pathname.slice('/api/export/'.length)) || undefined;
        const fmtParam = url.searchParams.get('format') === 'json' ? 'json' : 'csv';
        const exported = await this.orbitService.exportSession(id, fmtParam as ExportFormat);
        if (!exported) {
          sendJson(res, 404, { error: 'Session not found' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': exported.mimeType,
          'Content-Disposition': `attachment; filename="${exported.filename}"`,
          'Cache-Control': 'no-store',
        });
        res.end(exported.content);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
