import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { OrbitService } from '../core/service.js';
import type { OverviewRange, SessionSourceKind } from '../core/types.js';
import { loadUiHtml, type WebMirrorServer } from '../web/httpServer.js';

export const ORBIT_UI_RESOURCE_URI = 'ui://agy-orbit/app.html';

function jsonText(payload: unknown): string {
  return JSON.stringify(payload);
}

export function registerOrbitServer(
  server: McpServer,
  orbitService: OrbitService,
  webMirror: WebMirrorServer,
): void {
  // 1. Register single-file HTML UI resource
  registerAppResource(
    server,
    'Agy Orbit Cockpit',
    ORBIT_UI_RESOURCE_URI,
    {
      description: 'Live session telemetry, cost, Optimum Score, and tool analytics UI',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async (uri) => {
      const html = await loadUiHtml();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  // 2. Two minimal model-visible entrypoints (aux_pane + global)
  registerAppTool(
    server,
    'open_orbit_session',
    {
      title: 'Agy Orbit',
      description: 'Open Agy Orbit live session cost, cache, and Optimum Score panel.',
      inputSchema: {
        conversationId: z
          .string()
          .optional()
          .describe('Optional conversation ID; defaults to active session'),
      },
      _meta: {
        ui: {
          resourceUri: ORBIT_UI_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Agy Orbit' }],
        },
      },
    },
    async (args) => {
      const conversationId = args?.conversationId;
      const detail = await orbitService.getSession(conversationId);
      const summary = detail?.summary ?? null;

      const textSummary = summary
        ? `Agy Orbit (${summary.title}): ${summary.optimumScore}/100 [${summary.optimumLabel}], ctx ${summary.currentContextTokens.toLocaleString('en-US')}, cost $${summary.totalCostUsd.toFixed(4)} (~${Math.round(summary.totalCostVnd).toLocaleString('en-US')} VND), cache ${(summary.cacheHitRate * 100).toFixed(1)}%.`
        : 'Agy Orbit opened. No local transcript sessions found yet.';

      return {
        content: [{ type: 'text', text: textSummary }],
        structuredContent: {
          initialView: 'session',
          conversationId: summary?.conversationId ?? conversationId ?? null,
          summary,
        },
      };
    },
  );

  registerAppTool(
    server,
    'open_orbit_overview',
    {
      title: 'Agy Orbit Overview',
      description: 'Open Agy Orbit mission control overview across Antigravity sessions.',
      inputSchema: {},
      _meta: {
        ui: {
          resourceUri: ORBIT_UI_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'global', title: 'Agy Orbit' }],
        },
      },
    },
    async () => {
      const sessions = await orbitService.listSessions(20);
      const totalUsd = sessions.reduce((sum, s) => sum + s.totalCostUsd, 0);
      return {
        content: [
          {
            type: 'text',
            text: `Agy Orbit Overview: ${sessions.length} recent sessions, combined cost $${totalUsd.toFixed(4)}.`,
          },
        ],
        structuredContent: {
          initialView: 'overview',
          sessionCount: sessions.length,
        },
      };
    },
  );

  // 3. App-only tools (visibility: ["app"] -> 0 tokens injected into model prompt)
  server.registerTool(
    'orbit_list_sessions',
    {
      description: 'App-only: list discovered sessions',
      inputSchema: {
        limit: z.number().int().positive().max(200).optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const sessions = await orbitService.listSessions(args?.limit ?? 60);
      return {
        content: [{ type: 'text', text: jsonText({ sessions }) }],
        structuredContent: { sessions },
      };
    },
  );

  server.registerTool(
    'orbit_get_session',
    {
      description: 'App-only: get detailed session analytics',
      inputSchema: {
        conversationId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const session = await orbitService.getSession(args?.conversationId);
      return {
        content: [{ type: 'text', text: jsonText({ session }) }],
        structuredContent: { session },
      };
    },
  );

  server.registerTool(
    'orbit_get_settings',
    {
      description: 'App-only: read settings',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const settings = await orbitService.getSettings();
      return {
        content: [{ type: 'text', text: jsonText({ settings }) }],
        structuredContent: { settings },
      };
    },
  );

  server.registerTool(
    'orbit_save_settings',
    {
      description: 'App-only: save settings',
      inputSchema: {
        patch: z.record(z.unknown()),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const settings = await orbitService.saveSettings(args.patch as Record<string, unknown>);
      return {
        content: [{ type: 'text', text: jsonText({ settings }) }],
        structuredContent: { settings },
      };
    },
  );

  server.registerTool(
    'orbit_get_pricing',
    {
      description: 'App-only: read pricing configuration',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const pricing = await orbitService.getPricing();
      return {
        content: [{ type: 'text', text: jsonText({ pricing }) }],
        structuredContent: { pricing },
      };
    },
  );

  server.registerTool(
    'orbit_save_pricing',
    {
      description: 'App-only: save pricing configuration',
      inputSchema: {
        pricing: z.record(z.unknown()),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const pricing = await orbitService.savePricing(args.pricing);
      return {
        content: [{ type: 'text', text: jsonText({ pricing }) }],
        structuredContent: { pricing },
      };
    },
  );

  server.registerTool(
    'orbit_reset_pricing',
    {
      description: 'App-only: reset pricing to defaults',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const pricing = await orbitService.resetPricing();
      return {
        content: [{ type: 'text', text: jsonText({ pricing }) }],
        structuredContent: { pricing },
      };
    },
  );

  server.registerTool(
    'orbit_export_session',
    {
      description: 'App-only: export session steps as CSV or JSON',
      inputSchema: {
        conversationId: z.string().optional(),
        format: z.enum(['csv', 'json']).default('csv'),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const exported = await orbitService.exportSession(args.conversationId, args.format);
      return {
        content: [{ type: 'text', text: jsonText({ exported }) }],
        structuredContent: { exported },
      };
    },
  );

  server.registerTool(
    'orbit_web_mirror_status',
    {
      description: 'App-only: inspect localhost web mirror status',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const status = webMirror.getStatus();
      return {
        content: [{ type: 'text', text: jsonText({ status }) }],
        structuredContent: { status },
      };
    },
  );

  server.registerTool(
    'orbit_web_mirror_toggle',
    {
      description: 'App-only: start or stop localhost web mirror server',
      inputSchema: {
        action: z.enum(['start', 'stop', 'ensure']),
        port: z.number().int().min(1024).max(65535).optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const settings = await orbitService.getSettings();
      const targetPort = args.port ?? settings.webMirror.port;
      let status;
      if (args.action === 'stop') {
        status = await webMirror.stop();
      } else {
        const idleTimeoutMs = settings.webMirror.autoStart ? 0 : 5 * 60_000;
        status = await webMirror.start(targetPort, { idleTimeoutMs });
      }
      return {
        content: [{ type: 'text', text: jsonText({ status }) }],
        structuredContent: { status },
      };
    },
  );

  server.registerTool(
    'orbit_get_overview',
    {
      description: 'App-only: global overview, 53-week heatmap, trends, and subagent rollups',
      inputSchema: {
        range: z.enum(['7d', '30d', '90d', '365d', 'all']).optional(),
        source: z.enum(['all', 'desktop', 'cli', 'custom']).optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const overview = await orbitService.getOverview({
        range: args?.range as OverviewRange | undefined,
        source: args?.source as ('all' | SessionSourceKind) | undefined,
      });
      return {
        content: [{ type: 'text', text: jsonText({ overview }) }],
        structuredContent: { overview },
      };
    },
  );

  server.registerTool(
    'orbit_get_handoff',
    {
      description: 'App-only: build local zero-token session handoff payload',
      inputSchema: {
        conversationId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const handoff = await orbitService.getHandoff(args?.conversationId);
      return {
        content: [{ type: 'text', text: jsonText({ handoff }) }],
        structuredContent: { handoff },
      };
    },
  );

  server.registerTool(
    'orbit_create_handoff_conversation',
    {
      description: 'App-only: create a fresh conversation via ConversationService',
      inputSchema: {
        prompt: z.string().min(1),
        title: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const result = await orbitService.createHandoffConversation(args.prompt, args.title);
      return {
        content: [{ type: 'text', text: jsonText(result) }],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    'orbit_check_updates',
    {
      description: 'App-only: manually check GitHub releases for newer version',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const update = await orbitService.checkForUpdates();
      return {
        content: [{ type: 'text', text: jsonText({ update }) }],
        structuredContent: { update },
      };
    },
  );

  server.registerTool(
    'orbit_get_quota',
    {
      description: 'App-only: inspect Antigravity subscription plan quota and 5h/7d rolling usage',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      const quota = await orbitService.getQuota();
      return {
        content: [{ type: 'text', text: jsonText({ quota }) }],
        structuredContent: { quota },
      };
    },
  );
}
