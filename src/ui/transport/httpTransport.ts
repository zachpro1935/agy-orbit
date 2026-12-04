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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export class HttpTransport implements OrbitTransport {
  public readonly mode = 'http' as const;
  private eventSource: EventSource | null = null;

  getCapabilities(): { canMessage: boolean } {
    return { canMessage: false };
  }

  async connect(): Promise<HostContextState> {
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    const initialView: InitialViewMode = viewParam === 'sidebar' ? 'session' : 'overview';
    const initialConversationId = params.get('conversationId') || undefined;

    const prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    let savedTheme: 'light' | 'dark' | null = null;
    try {
      const raw = window.localStorage.getItem('agy-orbit-theme');
      if (raw === 'light' || raw === 'dark') savedTheme = raw;
    } catch {
      // ignore storage access issues
    }
    const theme = savedTheme ?? (prefersDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);

    return {
      theme,
      initialView,
      initialConversationId,
    };
  }

  async listSessions(limit = 60): Promise<SessionSummary[]> {
    const data = await fetchJson<{ sessions: SessionSummary[] }>(`/api/sessions?limit=${limit}`);
    return data.sessions;
  }

  async getOverview(options?: {
    range?: OverviewRange;
    source?: 'all' | SessionSourceKind;
  }): Promise<GlobalOverviewData> {
    const params = new URLSearchParams();
    if (options?.range) params.set('range', options.range);
    if (options?.source) params.set('source', options.source);
    const qs = params.toString();
    const data = await fetchJson<{ overview: GlobalOverviewData }>(
      `/api/overview${qs ? `?${qs}` : ''}`,
    );
    return data.overview;
  }

  async getQuota(): Promise<QuotaOverview> {
    const data = await fetchJson<{ quota: QuotaOverview }>('/api/quota');
    return data.quota;
  }

  async getSession(conversationId?: string): Promise<SessionDetail | null> {
    const url = conversationId
      ? `/api/session/${encodeURIComponent(conversationId)}`
      : '/api/session';
    const data = await fetchJson<{ session: SessionDetail | null }>(url);
    return data.session;
  }

  async getHandoff(conversationId?: string): Promise<HandoffPayload | null> {
    const url = conversationId
      ? `/api/handoff/${encodeURIComponent(conversationId)}`
      : '/api/handoff';
    const data = await fetchJson<{ handoff: HandoffPayload | null }>(url);
    return data.handoff;
  }

  async startFreshSession(prompt: string, title?: string): Promise<HandoffActionResult> {
    try {
      const data = await fetchJson<{ ok: boolean; conversationId?: string; error?: string }>(
        '/api/handoff/create',
        {
          method: 'POST',
          body: JSON.stringify({ prompt, title }),
        },
      );
      if (data.ok) {
        return { ok: true, conversationId: data.conversationId };
      }
      return {
        ok: false,
        fallbackCopy: true,
        error: data.error || 'ConversationService unavailable outside Antigravity host.',
      };
    } catch (err) {
      return {
        ok: false,
        fallbackCopy: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async askAgentToSummarize(): Promise<HandoffActionResult> {
    return {
      ok: false,
      fallbackCopy: true,
      error: 'Direct conversation messaging is only available inside the Antigravity side pane.',
    };
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const data = await fetchJson<{ update: UpdateCheckResult }>('/api/updates/check', {
      method: 'POST',
      body: '{}',
    });
    return data.update;
  }

  async getSettings(): Promise<OrbitSettings> {
    const data = await fetchJson<{ settings: OrbitSettings }>('/api/settings');
    return data.settings;
  }

  async saveSettings(patch: Partial<OrbitSettings>): Promise<OrbitSettings> {
    const data = await fetchJson<{ settings: OrbitSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return data.settings;
  }

  async getPricing(): Promise<PricingConfig> {
    const data = await fetchJson<{ pricing: PricingConfig }>('/api/pricing');
    return data.pricing;
  }

  async savePricing(pricing: PricingConfig): Promise<PricingConfig> {
    const data = await fetchJson<{ pricing: PricingConfig }>('/api/pricing', {
      method: 'PUT',
      body: JSON.stringify(pricing),
    });
    return data.pricing;
  }

  async resetPricing(): Promise<PricingConfig> {
    const data = await fetchJson<{ pricing: PricingConfig }>('/api/pricing/reset', {
      method: 'POST',
      body: '{}',
    });
    return data.pricing;
  }

  async exportSession(
    conversationId: string | undefined,
    format: ExportFormat,
  ): Promise<{ filename: string; mimeType: string; content: string } | null> {
    const id = conversationId || 'latest';
    const res = await fetch(`/api/export/${encodeURIComponent(id)}?format=${format}`);
    if (!res.ok) return null;
    const content = await res.text();
    const slug = id.slice(0, 12);
    return {
      filename: `agy-orbit-${slug}.${format}`,
      mimeType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      content,
    };
  }

  async getWebMirrorStatus(): Promise<WebMirrorStatus> {
    const health = await fetchJson<{
      running: boolean;
      port: number | null;
      url: string | null;
      sidebarUrl: string | null;
    }>('/api/health');
    return {
      running: health.running,
      port: health.port,
      url: health.url,
      sidebarUrl: health.sidebarUrl,
    };
  }

  async toggleWebMirror(): Promise<WebMirrorStatus> {
    return this.getWebMirrorStatus();
  }

  async openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }> {
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true };
  }

  subscribeUpdates(onUpdate: () => void): () => void {
    this.eventSource = new EventSource('/api/events');
    const handler = () => onUpdate();
    this.eventSource.addEventListener('update', handler);
    return () => {
      if (this.eventSource) {
        this.eventSource.removeEventListener('update', handler);
        this.eventSource.close();
        this.eventSource = null;
      }
    };
  }

  onHostContextChange(): () => void {
    return () => {};
  }
}
