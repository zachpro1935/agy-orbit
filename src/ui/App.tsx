import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloneDefaultPricing, cloneDefaultSettings } from '../core/defaults.js';
import type {
  GlobalOverviewData,
  OrbitSettings,
  OverviewRange,
  PricingConfig,
  SessionDetail,
  SessionSourceKind,
  SessionSummary,
  WebMirrorStatus,
} from '../core/types.js';
import { GlobalOverview } from './components/GlobalOverview.js';
import { HeaderBar } from './components/HeaderBar.js';
import { SessionInspector } from './components/SessionInspector.js';
import { createOrbitTransport, type InitialViewMode } from './transport/index.js';

export const App: React.FC = () => {
  const transport = useMemo(() => createOrbitTransport(), []);

  const [ready, setReady] = useState(false);
  const [viewMode, setViewMode] = useState<InitialViewMode>('session');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [overview, setOverview] = useState<GlobalOverviewData | null>(null);
  const [overviewRange, setOverviewRange] = useState<OverviewRange>('30d');
  const [sourceFilter, setSourceFilter] = useState<'all' | SessionSourceKind>('all');
  const [activeDetail, setActiveDetail] = useState<SessionDetail | null>(null);
  const [pinnedId, setPinnedId] = useState<string | undefined>(undefined);
  const [autoFollow, setAutoFollow] = useState(true);
  const [settings, setSettings] = useState<OrbitSettings>(() => cloneDefaultSettings());
  const [pricing, setPricing] = useState<PricingConfig>(() => cloneDefaultPricing());
  const [webStatus, setWebStatus] = useState<WebMirrorStatus>({
    running: false,
    port: null,
    url: null,
    sidebarUrl: null,
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [browserFeedback, setBrowserFeedback] = useState<string | null>(null);

  const autoFollowRef = useRef(autoFollow);
  const pinnedIdRef = useRef(pinnedId);
  const viewModeRef = useRef(viewMode);
  const rangeRef = useRef(overviewRange);
  const sourceRef = useRef(sourceFilter);
  autoFollowRef.current = autoFollow;
  pinnedIdRef.current = pinnedId;
  viewModeRef.current = viewMode;
  rangeRef.current = overviewRange;
  sourceRef.current = sourceFilter;

  const refreshData = useCallback(
    async (explicitTargetId?: string) => {
      setLoading(true);
      try {
        const targetId =
          explicitTargetId ??
          (autoFollowRef.current ? undefined : pinnedIdRef.current);

        if (viewModeRef.current === 'overview') {
          const [nextOverview, nextDetail] = await Promise.all([
            transport.getOverview({
              range: rangeRef.current,
              source: sourceRef.current,
            }),
            transport.getSession(targetId),
          ]);
          setOverview(nextOverview);
          setSessions(nextOverview.sessions);
          setActiveDetail(nextDetail);
          if (nextDetail && autoFollowRef.current) {
            setPinnedId(nextDetail.summary.conversationId);
          }
        } else {
          const [nextSessions, nextDetail] = await Promise.all([
            transport.listSessions(60),
            transport.getSession(targetId),
          ]);
          setSessions(nextSessions);
          setActiveDetail(nextDetail);
          if (nextDetail && autoFollowRef.current) {
            setPinnedId(nextDetail.summary.conversationId);
          }
        }
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [transport],
  );

  useEffect(() => {
    let mounted = true;
    let unsubUpdates: (() => void) | undefined;
    let unsubHost: (() => void) | undefined;

    (async () => {
      try {
        const hostState = await transport.connect();
        if (!mounted) return;
        setTheme(hostState.theme);
        setViewMode(hostState.initialView);
        viewModeRef.current = hostState.initialView;
        if (hostState.initialConversationId) {
          setPinnedId(hostState.initialConversationId);
          pinnedIdRef.current = hostState.initialConversationId;
          setAutoFollow(false);
          autoFollowRef.current = false;
        }

        const [loadedSettings, loadedPricing, loadedWebStatus] = await Promise.all([
          transport.getSettings(),
          transport.getPricing(),
          transport.getWebMirrorStatus(),
        ]);
        if (!mounted) return;
        setSettings(loadedSettings);
        setPricing(loadedPricing);
        setWebStatus(loadedWebStatus);
        setReady(true);

        await refreshData(hostState.initialConversationId);

        unsubHost = transport.onHostContextChange((next) => {
          if (next.theme) setTheme(next.theme);
          if (next.initialView) {
            setViewMode(next.initialView);
            viewModeRef.current = next.initialView;
          }
          if (next.initialConversationId) {
            setPinnedId(next.initialConversationId);
            pinnedIdRef.current = next.initialConversationId;
            setAutoFollow(false);
            autoFollowRef.current = false;
            void refreshData(next.initialConversationId);
          }
        });

        unsubUpdates = transport.subscribeUpdates(() => {
          void refreshData();
        });
      } catch (err) {
        if (!mounted) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setReady(true);
      }
    })();

    return () => {
      mounted = false;
      unsubUpdates?.();
      unsubHost?.();
    };
  }, [transport, refreshData]);

  useEffect(() => {
    if (!ready) return;
    const intervalMs =
      transport.mode === 'mcp' ? Math.max(1200, settings.pollIntervalMs || 2000) : 15000;

    const timer = setInterval(() => {
      if (document.hidden) return;
      void refreshData();
    }, intervalMs);

    return () => clearInterval(timer);
  }, [ready, transport.mode, settings.pollIntervalMs, refreshData]);

  const syncBrowserUrl = useCallback(
    (nextView: InitialViewMode, nextPinnedId: string | undefined, isAuto: boolean) => {
      if (transport.mode !== 'http' || typeof window === 'undefined') return;
      try {
        const params = new URLSearchParams(window.location.search);
        if (nextView === 'session') {
          params.set('view', 'sidebar');
        } else {
          params.delete('view');
        }
        if (!isAuto && nextPinnedId) {
          params.set('conversationId', nextPinnedId);
        } else {
          params.delete('conversationId');
        }
        const qs = params.toString();
        const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
        window.history.replaceState(null, '', nextUrl);
      } catch {
        // ignore history errors
      }
    },
    [transport.mode],
  );

  const handleSelectSession = (id: string) => {
    setPinnedId(id);
    pinnedIdRef.current = id;
    setAutoFollow(false);
    autoFollowRef.current = false;
    syncBrowserUrl(viewModeRef.current, id, false);
    void refreshData(id);
  };

  const handleToggleAutoFollow = () => {
    const next = !autoFollow;
    setAutoFollow(next);
    autoFollowRef.current = next;
    syncBrowserUrl(viewModeRef.current, pinnedIdRef.current, next);
    if (next) {
      void refreshData(undefined);
    }
  };

  const handleOpenBrowser = async () => {
    try {
      const status = await transport.toggleWebMirror('ensure', settings.webMirror.port);
      setWebStatus(status);
      const targetUrl =
        viewMode === 'session'
          ? `${status.sidebarUrl || status.url}${activeDetail ? `&conversationId=${encodeURIComponent(activeDetail.summary.conversationId)}` : ''}`
          : status.url;

      if (!targetUrl) {
        setBrowserFeedback('Web mirror failed to report a local URL.');
        return;
      }

      const openRes = await transport.openExternalUrl(targetUrl);
      if (!openRes.ok) {
        setBrowserFeedback(`Server running at ${targetUrl} (copy URL if popup was blocked)`);
      } else {
        setBrowserFeedback(`Opened ${targetUrl}`);
      }
    } catch (err) {
      setBrowserFeedback(
        `Failed to start browser mirror: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    setTimeout(() => setBrowserFeedback(null), 5000);
  };

  const handleStopBrowser = async () => {
    try {
      const status = await transport.toggleWebMirror('stop');
      setWebStatus(status);
      setBrowserFeedback('Stopped localhost mirror server.');
    } catch (err) {
      setBrowserFeedback(
        `Failed to stop browser mirror: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    setTimeout(() => setBrowserFeedback(null), 4000);
  };

  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    if (transport.mode === 'http') {
      try {
        window.localStorage.setItem('agy-orbit-theme', next);
      } catch {
        // ignore storage errors
      }
    }
  };

  const activeConversationId =
    activeDetail?.summary.conversationId ?? pinnedId;

  return (
    <div className={`orbit-shell ${viewMode === 'session' ? 'orbit-shell--sidebar' : ''}`}>
      <HeaderBar
        mode={transport.mode}
        viewMode={viewMode}
        sessions={sessions}
        activeConversationId={activeConversationId}
        autoFollow={autoFollow}
        isLive={Boolean(activeDetail?.summary.isLikelyActive)}
        theme={theme}
        loading={loading}
        webStatus={webStatus}
        browserFeedback={browserFeedback}
        onSelectSession={handleSelectSession}
        onToggleAutoFollow={handleToggleAutoFollow}
        onOpenBrowser={() => void handleOpenBrowser()}
        onStopBrowser={() => void handleStopBrowser()}
        onRefresh={() => void refreshData()}
        onToggleViewMode={
          transport.mode === 'http'
            ? () => {
                const next = viewMode === 'session' ? 'overview' : 'session';
                setViewMode(next);
                viewModeRef.current = next;
                syncBrowserUrl(next, pinnedIdRef.current, autoFollowRef.current);
                void refreshData();
              }
            : undefined
        }
        onToggleTheme={transport.mode === 'http' ? handleToggleTheme : undefined}
      />

      {errorMsg && (
        <div className="orbit-content" style={{ paddingBottom: 0 }}>
          <div className="banner">Error loading telemetry: {errorMsg}</div>
        </div>
      )}

      {viewMode === 'overview' ? (
        <GlobalOverview
          overview={overview}
          allSessions={sessions}
          activeDetail={activeDetail}
          activeConversationId={activeConversationId}
          autoFollow={autoFollow}
          range={overviewRange}
          sourceFilter={sourceFilter}
          transport={transport}
          settings={settings}
          pricing={pricing}
          webStatus={webStatus}
          onChangeRange={(r) => {
            setOverviewRange(r);
            rangeRef.current = r;
            void refreshData();
          }}
          onChangeSource={(src) => {
            setSourceFilter(src);
            sourceRef.current = src;
            void refreshData();
          }}
          onSelectSession={handleSelectSession}
          onToggleAutoFollow={handleToggleAutoFollow}
          onSettingsUpdated={(s) => {
            setSettings(s);
            void refreshData();
          }}
          onPricingUpdated={(p) => {
            setPricing(p);
            void refreshData();
          }}
          onWebStatusUpdated={setWebStatus}
        />
      ) : (
        <SessionInspector
          detail={activeDetail}
          transport={transport}
          settings={settings}
          pricing={pricing}
          webStatus={webStatus}
          onSelectSession={handleSelectSession}
          onSettingsUpdated={(s) => {
            setSettings(s);
            void refreshData();
          }}
          onPricingUpdated={(p) => {
            setPricing(p);
            void refreshData();
          }}
          onWebStatusUpdated={setWebStatus}
        />
      )}
    </div>
  );
};
