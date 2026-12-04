import React from 'react';
import type { SessionSummary, WebMirrorStatus } from '../../core/types.js';
import { formatRelativeTime, formatShortDate, formatUsd } from '../utils/format.js';

interface HeaderBarProps {
  mode: 'mcp' | 'http';
  viewMode: 'session' | 'overview';
  sessions: SessionSummary[];
  activeConversationId?: string;
  autoFollow: boolean;
  isLive: boolean;
  theme: 'light' | 'dark';
  loading: boolean;
  webStatus?: WebMirrorStatus;
  browserFeedback?: string | null;
  onSelectSession: (id: string) => void;
  onToggleAutoFollow: () => void;
  onOpenBrowser: () => void;
  onStopBrowser?: () => void;
  onRefresh: () => void;
  onToggleViewMode?: () => void;
  onToggleTheme?: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  mode,
  viewMode,
  sessions,
  activeConversationId,
  autoFollow,
  isLive,
  theme,
  loading,
  webStatus,
  browserFeedback,
  onSelectSession,
  onToggleAutoFollow,
  onOpenBrowser,
  onStopBrowser,
  onRefresh,
  onToggleViewMode,
  onToggleTheme,
}) => {
  return (
    <header className="orbit-header">
      <div className="orbit-brand" title="Agy Orbit Telemetry">
        <span className={`orbit-brand-dot ${isLive ? 'orbit-brand-dot--live' : ''}`} />
        <span>Agy Orbit</span>
      </div>

      {viewMode === 'session' && (
        <select
          className="orbit-session-select"
          value={activeConversationId || ''}
          onChange={(e) => onSelectSession(e.target.value)}
          aria-label="Select conversation session"
        >
          {sessions.length === 0 ? (
            <option value="">No sessions found</option>
          ) : (
            sessions.map((s) => (
              <option key={s.conversationId} value={s.conversationId}>
                {s.isLikelyActive ? '● ' : ''}
                [{formatShortDate(s.mtimeMs)}] {s.title} ({formatUsd(s.totalCostUsd)} ·{' '}
                {formatRelativeTime(s.mtimeMs)})
              </option>
            ))
          )}
        </select>
      )}

      {viewMode === 'overview' && (
        <span className="muted" style={{ fontSize: 11.5, flex: 1 }}>
          Mission Control · {sessions.length} sessions
        </span>
      )}

      <div className="orbit-header-actions">
        {viewMode === 'session' && (
          <button
            type="button"
            className={`btn btn--sm ${autoFollow ? 'btn--active' : ''}`}
            onClick={onToggleAutoFollow}
            title={
              autoFollow
                ? 'Auto-Following latest active session (click to Pin)'
                : 'Pinned to selected session (click for Auto-Follow)'
            }
          >
            {autoFollow ? 'Auto' : 'Pinned'}
          </button>
        )}

        {mode === 'mcp' ? (
          <div className="row-wrap" style={{ gap: 4 }}>
            <button
              type="button"
              className={`btn btn--sm ${webStatus?.running ? 'btn--active' : ''}`}
              onClick={onOpenBrowser}
              title={
                webStatus?.running && webStatus.port
                  ? `Localhost mirror running on :${webStatus.port} — click to open in external browser (auto-stops after 5m idle)`
                  : 'Start localhost mirror and open in external browser'
              }
            >
              {webStatus?.running && webStatus.port ? `Browser :${webStatus.port} ↗` : 'Browser ↗'}
            </button>
            {webStatus?.running && onStopBrowser && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={onStopBrowser}
                title="Stop localhost web mirror server"
                aria-label="Stop localhost web mirror server"
              >
                ■
              </button>
            )}
          </div>
        ) : (
          <>
            {onToggleViewMode && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={onToggleViewMode}
                title="Switch between Compact Sidebar and Overview layout"
              >
                {viewMode === 'session' ? 'Overview' : 'Sidebar'}
              </button>
            )}
            {onToggleTheme && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={onToggleTheme}
                title="Toggle Light/Dark theme"
              >
                {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            )}
          </>
        )}

        <button
          type="button"
          className="btn btn--sm"
          onClick={onRefresh}
          disabled={loading}
          title="Refresh telemetry now"
        >
          {loading ? '...' : '↻'}
        </button>
      </div>

      {browserFeedback && (
        <div
          className="banner banner--info"
          style={{ width: '100%', padding: '5px 8px', fontSize: 11 }}
        >
          {browserFeedback}
        </div>
      )}
    </header>
  );
};
