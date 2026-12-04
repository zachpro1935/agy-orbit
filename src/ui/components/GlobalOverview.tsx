import React, { useMemo, useState } from 'react';
import type {
  GlobalOverviewData,
  OrbitSettings,
  OverviewRange,
  PricingConfig,
  SessionDetail,
  SessionSourceKind,
  SessionSummary,
  WebMirrorStatus,
} from '../../core/types.js';
import type { OrbitTransport } from '../transport/types.js';
import {
  formatRelativeTime,
  formatShortDate,
  formatTokens,
  formatUsd,
  formatVnd,
  shortOptimumLabel,
} from '../utils/format.js';
import { BudgetBanner } from './BudgetBanner.js';
import { Heatmap53Week } from './Heatmap53Week.js';
import { QuotaCard } from './QuotaCard.js';
import { SessionInspector } from './SessionInspector.js';
import { SettingsTab } from './SettingsTab.js';
import { SubagentsPanel } from './SubagentsPanel.js';
import { TrendsChart } from './TrendsChart.js';

interface GlobalOverviewProps {
  overview: GlobalOverviewData | null;
  allSessions: SessionSummary[];
  activeDetail: SessionDetail | null;
  activeConversationId?: string;
  autoFollow: boolean;
  range: OverviewRange;
  sourceFilter: 'all' | SessionSourceKind;
  transport: OrbitTransport;
  settings: OrbitSettings;
  pricing: PricingConfig;
  webStatus: WebMirrorStatus;
  onChangeRange: (range: OverviewRange) => void;
  onChangeSource: (source: 'all' | SessionSourceKind) => void;
  onSelectSession: (id: string) => void;
  onToggleAutoFollow: () => void;
  onSettingsUpdated: (next: OrbitSettings) => void;
  onPricingUpdated: (next: PricingConfig) => void;
  onWebStatusUpdated: (next: WebMirrorStatus) => void;
}

function toLocalKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const GlobalOverview: React.FC<GlobalOverviewProps> = ({
  overview,
  allSessions,
  activeDetail,
  activeConversationId,
  autoFollow,
  range,
  sourceFilter,
  transport,
  settings,
  pricing,
  webStatus,
  onChangeRange,
  onChangeSource,
  onSelectSession,
  onToggleAutoFollow,
  onSettingsUpdated,
  onPricingUpdated,
  onWebStatusUpdated,
}) => {
  const [globalTab, setGlobalTab] = useState<'overview' | 'inspector' | 'subagents' | 'settings'>(
    'overview',
  );
  const [query, setQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [hideSubagents, setHideSubagents] = useState(false);

  const sessions = overview?.sessions ?? [];

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      if (hideSubagents && s.parentConversationId) return false;
      if (selectedDate && toLocalKey(s.mtimeMs) !== selectedDate && s.startedAt.slice(0, 10) !== selectedDate) {
        return false;
      }
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.conversationId.toLowerCase().includes(q) ||
        s.activeModel.toLowerCase().includes(q) ||
        s.activeModelDisplayName.toLowerCase().includes(q)
      );
    });
  }, [sessions, query, selectedDate, hideSubagents]);

  const handleInspect = (id: string) => {
    onSelectSession(id);
    setGlobalTab('inspector');
  };

  return (
    <div className="orbit-overview-wrap">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <nav className="tabs" style={{ borderBottom: 'none', paddingBottom: 0 }}>
          <button
            type="button"
            className={`tab-btn ${globalTab === 'overview' ? 'tab-btn--active' : ''}`}
            onClick={() => setGlobalTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            className={`tab-btn ${globalTab === 'inspector' ? 'tab-btn--active' : ''}`}
            onClick={() => setGlobalTab('inspector')}
          >
            Inspector
          </button>
          <button
            type="button"
            className={`tab-btn ${globalTab === 'subagents' ? 'tab-btn--active' : ''}`}
            onClick={() => setGlobalTab('subagents')}
          >
            Subagents ({overview?.subagentRollups.length ?? 0})
          </button>
          <button
            type="button"
            className={`tab-btn ${globalTab === 'settings' ? 'tab-btn--active' : ''}`}
            onClick={() => setGlobalTab('settings')}
          >
            Settings
          </button>
        </nav>

        {globalTab === 'overview' && (
          <div className="row-wrap" style={{ gap: 6 }}>
            <select
              className="orbit-session-select"
              style={{ flex: '0 0 auto', width: 110 }}
              value={range}
              onChange={(e) => onChangeRange(e.target.value as OverviewRange)}
              aria-label="Date range filter"
            >
              <option value="7d">Last 7d</option>
              <option value="30d">Last 30d</option>
              <option value="90d">Last 90d</option>
              <option value="365d">Last 365d</option>
              <option value="all">All Time</option>
            </select>
            <select
              className="orbit-session-select"
              style={{ flex: '0 0 auto', width: 110 }}
              value={sourceFilter}
              onChange={(e) => onChangeSource(e.target.value as 'all' | SessionSourceKind)}
              aria-label="Source filter"
            >
              <option value="all">All Sources</option>
              <option value="desktop">Desktop</option>
              <option value="cli">CLI</option>
              <option value="custom">Custom</option>
            </select>
          </div>
        )}
      </div>

      {globalTab === 'overview' && overview && (
        <>
          <BudgetBanner
            budget={overview.budget}
            budgetConfig={settings.budgets}
            mode={transport.mode}
            showSession={false}
            showDaily={true}
          />

          <div className="kpi-grid--4">
            <div className="kpi-card">
              <div className="kpi-label">
                {settings.billingMode === 'subscription'
                  ? `API Eq. (${range})`
                  : `Spend (${range})`}
              </div>
              <div className="kpi-value num">{formatUsd(overview.totals.totalCostUsd)}</div>
              <div className="kpi-sub num">{formatVnd(overview.totals.totalCostVnd)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Today&apos;s API Eq.</div>
              <div className="kpi-value num">{formatUsd(overview.totals.todayCostUsd)}</div>
              <div className="kpi-sub num">{formatVnd(overview.totals.todayCostVnd)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Cache Saved</div>
              <div className="kpi-value num">{formatUsd(overview.totals.totalSavingsUsd)}</div>
              <div className="kpi-sub num">{formatTokens(overview.totals.totalTokens)} tokens</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Sessions / Steps</div>
              <div className="kpi-value num">
                {overview.totals.sessionCount}{' '}
                <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                  ({overview.totals.subagentSessionCount} sub)
                </span>
              </div>
              <div className="kpi-sub num">{overview.totals.totalSteps} planner steps</div>
            </div>
          </div>

          <QuotaCard quota={overview.quota} billingMode={settings.billingMode} />

          <Heatmap53Week
            cells={overview.heatmap}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />

          <TrendsChart trends={overview.trends} models={overview.modelBreakdown} />

          <div className="card">
            <div className="row-between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title" style={{ margin: 0 }}>
                Sessions ({filteredSessions.length})
              </span>
              <div className="row-wrap" style={{ gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={hideSubagents}
                    onChange={(e) => setHideSubagents(e.target.checked)}
                  />
                  Hide child subagents
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="Search title, ID, or model..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  style={{ width: 220, height: 26 }}
                />
              </div>
            </div>

            <div className="table-wrap">
              <table className="orbit-table">
                <thead>
                  <tr>
                    <th>Session</th>
                    <th className="overview-col-meta-desktop">Source</th>
                    <th>Model</th>
                    <th className="overview-col-meta-desktop">Steps</th>
                    <th>Context</th>
                    <th>Optimum</th>
                    <th style={{ textAlign: 'right' }}>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSessions.map((s) => {
                    const isSelected = s.conversationId === activeConversationId;
                    return (
                      <tr
                        key={s.conversationId}
                        className={`clickable ${isSelected ? 'selected' : ''}`}
                        onClick={() => handleInspect(s.conversationId)}
                      >
                        <td style={{ maxWidth: 320 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={s.title}
                          >
                            {s.isLikelyActive ? '● ' : ''}
                            {s.title}
                          </div>
                          <div className="muted num" style={{ fontSize: 10.5 }}>
                            {formatShortDate(s.mtimeMs)} · {formatRelativeTime(s.mtimeMs)}
                            <span className="overview-sub-mobile">
                              {' '}
                              · {s.source.toUpperCase()} · {s.plannerStepCount}st
                            </span>
                            {s.planExecute ? ' · Plan-Exec' : ''}
                            {s.subagentCount > 0 ? ` · ${s.subagentCount} sub` : ''}
                            {s.parentConversationId ? ' · child' : ''}
                          </div>
                        </td>
                        <td className="overview-col-meta-desktop">
                          <span className="pill pill--neutral" style={{ fontSize: 10 }}>
                            {s.source.toUpperCase()}
                          </span>
                        </td>
                        <td className="nowrap">{s.activeModelDisplayName}</td>
                        <td className="num nowrap overview-col-meta-desktop">
                          {s.plannerStepCount}
                        </td>
                        <td className="num nowrap">{formatTokens(s.currentContextTokens)}</td>
                        <td className="nowrap">
                          <span
                            className={`pill pill--${s.optimumStatus}`}
                            style={{ fontSize: 10 }}
                            title={`${s.optimumScore}/100 · ${s.optimumLabel}`}
                          >
                            {s.optimumScore} · {shortOptimumLabel(s.optimumStatus)}
                          </span>
                        </td>
                        <td className="num nowrap" style={{ textAlign: 'right', fontWeight: 600 }}>
                          {formatUsd(s.totalCostUsd)}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredSessions.length === 0 && (
                    <tr>
                      <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 16 }}>
                        No sessions match current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {globalTab === 'inspector' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="card row-between" style={{ padding: '8px 12px', flexWrap: 'wrap', gap: 8 }}>
            <span className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
              Inspecting Session
            </span>
            <select
              className="orbit-session-select"
              style={{ flex: '1 1 240px' }}
              value={activeConversationId || ''}
              onChange={(e) => onSelectSession(e.target.value)}
              aria-label="Select session to inspect"
            >
              {allSessions.length === 0 ? (
                <option value="">No sessions found</option>
              ) : (
                allSessions.map((s) => (
                  <option key={s.conversationId} value={s.conversationId}>
                    {s.isLikelyActive ? '● ' : ''}
                    [{formatShortDate(s.mtimeMs)}] {s.title} ({formatUsd(s.totalCostUsd)} ·{' '}
                    {formatRelativeTime(s.mtimeMs)})
                  </option>
                ))
              )}
            </select>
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
          </div>

          <SessionInspector
            detail={activeDetail}
            transport={transport}
            settings={settings}
            pricing={pricing}
            webStatus={webStatus}
            onSelectSession={handleInspect}
            onSettingsUpdated={onSettingsUpdated}
            onPricingUpdated={onPricingUpdated}
            onWebStatusUpdated={onWebStatusUpdated}
          />
        </div>
      )}

      {globalTab === 'subagents' && (
        <SubagentsPanel
          rollups={overview?.subagentRollups ?? []}
          onInspectSession={handleInspect}
        />
      )}

      {globalTab === 'settings' && (
        <SettingsTab
          transport={transport}
          settings={settings}
          pricing={pricing}
          webStatus={webStatus}
          onSettingsUpdated={onSettingsUpdated}
          onPricingUpdated={onPricingUpdated}
          onWebStatusUpdated={onWebStatusUpdated}
        />
      )}
    </div>
  );
};
