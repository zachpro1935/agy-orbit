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

export type InitialViewMode = 'session' | 'overview';

export interface HostContextState {
  theme: 'light' | 'dark';
  initialView: InitialViewMode;
  initialConversationId?: string;
}

export interface HandoffActionResult {
  ok: boolean;
  conversationId?: string;
  fallbackCopy?: boolean;
  error?: string;
}

export interface OrbitTransport {
  readonly mode: 'mcp' | 'http';
  getCapabilities(): { canMessage: boolean };
  connect(): Promise<HostContextState>;
  listSessions(limit?: number): Promise<SessionSummary[]>;
  getOverview(options?: {
    range?: OverviewRange;
    source?: 'all' | SessionSourceKind;
  }): Promise<GlobalOverviewData>;
  getQuota(): Promise<QuotaOverview>;
  getSession(conversationId?: string): Promise<SessionDetail | null>;
  getHandoff(conversationId?: string): Promise<HandoffPayload | null>;
  startFreshSession(prompt: string, title?: string): Promise<HandoffActionResult>;
  askAgentToSummarize(prompt: string): Promise<HandoffActionResult>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  getSettings(): Promise<OrbitSettings>;
  saveSettings(patch: Partial<OrbitSettings>): Promise<OrbitSettings>;
  getPricing(): Promise<PricingConfig>;
  savePricing(pricing: PricingConfig): Promise<PricingConfig>;
  resetPricing(): Promise<PricingConfig>;
  exportSession(
    conversationId: string | undefined,
    format: ExportFormat,
  ): Promise<{ filename: string; mimeType: string; content: string } | null>;
  getWebMirrorStatus(): Promise<WebMirrorStatus>;
  toggleWebMirror(action: 'start' | 'stop' | 'ensure', port?: number): Promise<WebMirrorStatus>;
  openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }>;
  subscribeUpdates(onUpdate: () => void): () => void;
  onHostContextChange(cb: (state: Partial<HostContextState>) => void): () => void;
}
