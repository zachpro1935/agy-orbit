import type { ConversationMetadata } from './types.js';

interface LsConversationItem {
  id?: string;
  metadata?: {
    projectId?: string;
    parentConversationId?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  annotations?: {
    title?: string;
    tags?: string[];
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

export interface RawClientModelConfig {
  label?: string;
  modelId?: string;
  quotaInfo?: {
    remainingFraction?: number;
    resetTime?: string;
  };
}

export interface RawUserStatus {
  name?: string;
  email?: string;
  planStatus?: {
    planInfo?: {
      planName?: string;
      teamsTier?: string;
      monthlyPromptCredits?: number;
      monthlyFlowCredits?: number;
    };
    availablePromptCredits?: number;
    availableFlowCredits?: number;
  };
  cascadeModelConfigData?: {
    clientModelConfigs?: RawClientModelConfig[];
  };
}

function normalizeLsAddress(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  return trimmed.replace(/^localhost(?=:|$)/i, '127.0.0.1');
}

export class ConversationServiceClient {
  private cache = new Map<string, ConversationMetadata>();
  private lastFetchAt = 0;
  private readonly cacheTtlMs = 5000;
  private userStatusCache: RawUserStatus | null = null;
  private lastUserStatusFetchAt = 0;
  private readonly userStatusTtlMs = 30_000;

  async listMetadata(enabled: boolean): Promise<Map<string, ConversationMetadata>> {
    if (!enabled) return new Map();

    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return new Map();
    }

    const now = Date.now();
    if (now - this.lastFetchAt < this.cacheTtlMs && this.cache.size > 0) {
      return this.cache;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);

    try {
      const res = await fetch(
        `http://${address}/product.v1.ConversationService/ListConversations`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify({ pageSize: 100, includeArchived: false }),
          signal: controller.signal,
        },
      );

      if (!res.ok) {
        return this.cache;
      }

      const data = (await res.json()) as { conversations?: LsConversationItem[] };
      const next = new Map<string, ConversationMetadata>();
      for (const item of data.conversations || []) {
        if (!item.id) continue;
        const tags = [
          ...(item.metadata?.tags || []),
          ...(item.annotations?.tags || []),
        ].filter(Boolean);
        next.set(item.id, {
          id: item.id,
          title: item.annotations?.title?.trim() || undefined,
          summary: item.state?.summary?.trim() || undefined,
          projectId: item.metadata?.projectId || undefined,
          tags: Array.from(new Set(tags)),
          runState: item.state?.runState || undefined,
          parentConversationId: item.metadata?.parentConversationId || undefined,
          rootConversationId: item.metadata?.rootConversationId || undefined,
          updateTime: item.state?.updateTime || undefined,
        });
      }
      this.cache = next;
      this.lastFetchAt = now;
      return next;
    } catch {
      return this.cache;
    } finally {
      clearTimeout(timer);
    }
  }

  async createConversation(
    prompt: string,
    title?: string,
  ): Promise<{ ok: boolean; conversationId?: string; error?: string }> {
    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return {
        ok: false,
        error: 'ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not present in environment',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const payload: Record<string, unknown> = {
        prompt: [{ text: prompt }],
      };
      if (title?.trim()) {
        payload.title = title.trim();
      }
      const projectId = process.env.ANTIGRAVITY_PROJECT_ID?.trim();
      if (projectId) {
        payload.projectId = projectId;
      }

      const res = await fetch(
        `http://${address}/product.v1.ConversationService/CreateConversation`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        },
      );

      if (!res.ok) {
        return { ok: false, error: `ConversationService returned HTTP ${res.status}` };
      }

      const data = (await res.json()) as { conversation?: { id?: string } };
      return {
        ok: true,
        conversationId: data.conversation?.id,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async getUserStatus(enabled: boolean): Promise<RawUserStatus | null> {
    if (!enabled) return null;

    const address = normalizeLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS);
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    if (!address || !csrfToken) {
      return null;
    }

    const now = Date.now();
    if (now - this.lastUserStatusFetchAt < this.userStatusTtlMs && this.userStatusCache) {
      return this.userStatusCache;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);

    try {
      const res = await fetch(
        `http://${address}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
            'x-codeium-csrf-token': csrfToken,
          },
          body: '{}',
          signal: controller.signal,
        },
      );

      if (!res.ok) {
        return this.userStatusCache;
      }

      const data = (await res.json()) as { userStatus?: RawUserStatus };
      if (data.userStatus) {
        this.userStatusCache = data.userStatus;
        this.lastUserStatusFetchAt = now;
      }
      return this.userStatusCache;
    } catch {
      return this.userStatusCache;
    } finally {
      clearTimeout(timer);
    }
  }
}
