import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type {
  ExportFormat,
  GlobalOverviewData,
  HandoffPayload,
  OrbitSettings,
  OverviewRange,
  PricingConfig,
  QuotaOverview,
  SessionDetail,
  SessionSourceKind,
  SessionSummary,
  UpdateCheckResult,
  WebMirrorStatus,
} from '../../core/types.js';
import type {
  HandoffActionResult,
  HostContextState,
  InitialViewMode,
  OrbitTransport,
} from './types.js';

function extractPayload<T>(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): T {
  if (result.structuredContent !== undefined) {
    return result.structuredContent as T;
  }
  const textBlock = result.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  if (textBlock?.text) {
    return JSON.parse(textBlock.text) as T;
  }
  return {} as T;
}

export class McpAppTransport implements OrbitTransport {
  public readonly mode = 'mcp' as const;
  private readonly app = new App({ name: 'Agy Orbit', version: '0.1.0' }, {});
  private initialView: InitialViewMode = 'session';
  private initialConversationId: string | undefined;
  private canMessageCap = false;
  private contextListeners = new Set<(state: Partial<HostContextState>) => void>();
  private updateListeners = new Set<() => void>();

  getCapabilities(): { canMessage: boolean } {
    return { canMessage: this.canMessageCap };
  }

  private applyContext(ctx?: McpUiHostContext): void {
    if (!ctx) return;
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme);
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    for (const listener of this.contextListeners) {
      listener({
        theme: ctx.theme === 'dark' ? 'dark' : 'light',
      });
    }
  }

  async connect(): Promise<HostContextState> {
    this.app.ontoolinput = ({ arguments: args }) => {
      if (args && typeof args.conversationId === 'string') {
        this.initialConversationId = args.conversationId;
        for (const listener of this.contextListeners) {
          listener({ initialConversationId: args.conversationId });
        }
      }
    };

    this.app.ontoolresult = (result) => {
      const sc = result.structuredContent as
        | { initialView?: InitialViewMode; conversationId?: string | null }
        | undefined;
      if (sc?.initialView === 'overview' || sc?.initialView === 'session') {
        this.initialView = sc.initialView;
      }
      if (typeof sc?.conversationId === 'string' && sc.conversationId) {
        this.initialConversationId = sc.conversationId;
      }
      for (const listener of this.contextListeners) {
        listener({
          initialView: this.initialView,
          initialConversationId: this.initialConversationId,
        });
      }
      for (const listener of this.updateListeners) {
        listener();
      }
    };

    this.app.onhostcontextchanged = (ctx) => {
      this.applyContext(ctx);
    };

    await this.app.connect();
    const ctx = this.app.getHostContext();
    this.applyContext(ctx);

    const caps = this.app.getHostCapabilities() as Record<string, unknown> | undefined;
    this.canMessageCap = Boolean(caps?.message);
    if (caps && !caps.message && this.initialView === 'session') {
      this.initialView = 'overview';
    }

    return {
      theme: ctx?.theme === 'dark' ? 'dark' : 'light',
      initialView: this.initialView,
      initialConversationId: this.initialConversationId,
    };
  }

  async listSessions(limit = 60): Promise<SessionSummary[]> {
    const res = await this.app.callServerTool({
      name: 'orbit_list_sessions',
      arguments: { limit },
    });
    return extractPayload<{ sessions?: SessionSummary[] }>(res).sessions ?? [];
  }

  async getOverview(options?: {
    range?: OverviewRange;
    source?: 'all' | SessionSourceKind;
  }): Promise<GlobalOverviewData> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_overview',
      arguments: {
        ...(options?.range ? { range: options.range } : {}),
        ...(options?.source ? { source: options.source } : {}),
      },
    });
    return extractPayload<{ overview: GlobalOverviewData }>(res).overview;
  }

  async getQuota(): Promise<QuotaOverview> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_quota',
      arguments: {},
    });
    return extractPayload<{ quota: QuotaOverview }>(res).quota;
  }

  async getSession(conversationId?: string): Promise<SessionDetail | null> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_session',
      arguments: conversationId ? { conversationId } : {},
    });
    return extractPayload<{ session?: SessionDetail | null }>(res).session ?? null;
  }

  async getHandoff(conversationId?: string): Promise<HandoffPayload | null> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_handoff',
      arguments: conversationId ? { conversationId } : {},
    });
    return extractPayload<{ handoff?: HandoffPayload | null }>(res).handoff ?? null;
  }

  async startFreshSession(prompt: string, title?: string): Promise<HandoffActionResult> {
    if (this.canMessageCap) {
      try {
        const msgParams = {
          role: 'user' as const,
          content: [{ type: 'text' as const, text: prompt }],
          _meta: {
            'com.google.antigravity/message': { target: 'new' },
          },
        };
        const res = await this.app.sendMessage(
          msgParams as unknown as Parameters<App['sendMessage']>[0],
        );
        if (!res.isError) {
          const meta = res._meta as
            | { 'com.google.antigravity/message'?: { conversationId?: string } }
            | undefined;
          return {
            ok: true,
            conversationId: meta?.['com.google.antigravity/message']?.conversationId,
          };
        }
      } catch {
        // Fall through to ConversationService fallback
      }
    }

    try {
      const serverRes = await this.app.callServerTool({
        name: 'orbit_create_handoff_conversation',
        arguments: title ? { prompt, title } : { prompt },
      });
      const parsed = extractPayload<{ ok?: boolean; conversationId?: string; error?: string }>(
        serverRes,
      );
      if (parsed.ok) {
        return { ok: true, conversationId: parsed.conversationId };
      }
      return {
        ok: false,
        fallbackCopy: true,
        error: parsed.error || 'Could not start a new conversation automatically.',
      };
    } catch (err) {
      return {
        ok: false,
        fallbackCopy: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async askAgentToSummarize(prompt: string): Promise<HandoffActionResult> {
    if (!this.canMessageCap) {
      return {
        ok: false,
        error: 'Current view is not attached to a conversation (open aux_pane to message the agent).',
      };
    }
    try {
      const res = await this.app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: prompt }],
      });
      if (res.isError) {
        return { ok: false, error: 'Host declined sending summary request.' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const res = await this.app.callServerTool({
      name: 'orbit_check_updates',
      arguments: {},
    });
    return extractPayload<{ update: UpdateCheckResult }>(res).update;
  }

  async getSettings(): Promise<OrbitSettings> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_settings',
      arguments: {},
    });
    return extractPayload<{ settings: OrbitSettings }>(res).settings;
  }

  async saveSettings(patch: Partial<OrbitSettings>): Promise<OrbitSettings> {
    const res = await this.app.callServerTool({
      name: 'orbit_save_settings',
      arguments: { patch },
    });
    return extractPayload<{ settings: OrbitSettings }>(res).settings;
  }

  async getPricing(): Promise<PricingConfig> {
    const res = await this.app.callServerTool({
      name: 'orbit_get_pricing',
      arguments: {},
    });
    return extractPayload<{ pricing: PricingConfig }>(res).pricing;
  }

  async savePricing(pricing: PricingConfig): Promise<PricingConfig> {
    const res = await this.app.callServerTool({
      name: 'orbit_save_pricing',
      arguments: { pricing },
    });
    return extractPayload<{ pricing: PricingConfig }>(res).pricing;
  }

  async resetPricing(): Promise<PricingConfig> {
    const res = await this.app.callServerTool({
      name: 'orbit_reset_pricing',
      arguments: {},
    });
    return extractPayload<{ pricing: PricingConfig }>(res).pricing;
  }

  async exportSession(
    conversationId: string | undefined,
    format: ExportFormat,
  ): Promise<{ filename: string; mimeType: string; content: string } | null> {
    const res = await this.app.callServerTool({
      name: 'orbit_export_session',
      arguments: conversationId ? { conversationId, format } : { format },
    });
    return (
      extractPayload<{
        exported?: { filename: string; mimeType: string; content: string } | null;
      }>(res).exported ?? null
    );
  }

  async getWebMirrorStatus(): Promise<WebMirrorStatus> {
    const res = await this.app.callServerTool({
      name: 'orbit_web_mirror_status',
      arguments: {},
    });
    return extractPayload<{ status: WebMirrorStatus }>(res).status;
  }

  async toggleWebMirror(
    action: 'start' | 'stop' | 'ensure',
    port?: number,
  ): Promise<WebMirrorStatus> {
    const res = await this.app.callServerTool({
      name: 'orbit_web_mirror_toggle',
      arguments: port ? { action, port } : { action },
    });
    return extractPayload<{ status: WebMirrorStatus }>(res).status;
  }

  async openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await this.app.openLink({ url });
      if (res.isError) {
        return { ok: false, error: 'Host declined opening external link' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  subscribeUpdates(onUpdate: () => void): () => void {
    this.updateListeners.add(onUpdate);
    return () => {
      this.updateListeners.delete(onUpdate);
    };
  }

  onHostContextChange(cb: (state: Partial<HostContextState>) => void): () => void {
    this.contextListeners.add(cb);
    return () => {
      this.contextListeners.delete(cb);
    };
  }
}
