import React, { useState } from 'react';
import type {
  OrbitSettings,
  PricingConfig,
  SessionDetail,
  WebMirrorStatus,
} from '../../core/types.js';
import type { OrbitTransport } from '../transport/types.js';
import { formatUsd, formatVnd } from '../utils/format.js';
import { BudgetBanner } from './BudgetBanner.js';
import { ContextBar } from './ContextBar.js';
import { HandoffModal } from './HandoffModal.js';
import { KpiStrip } from './KpiStrip.js';
import { OptimumGauge } from './OptimumGauge.js';
import { QuotaCard } from './QuotaCard.js';
import { SettingsTab } from './SettingsTab.js';
import { StepsTab } from './StepsTab.js';
import { ToolsTab } from './ToolsTab.js';

interface SessionInspectorProps {
  detail: SessionDetail | null;
  transport: OrbitTransport;
  settings: OrbitSettings;
  pricing: PricingConfig;
  webStatus: WebMirrorStatus;
  onSelectSession?: (conversationId: string) => void;
  onSettingsUpdated: (next: OrbitSettings) => void;
  onPricingUpdated: (next: PricingConfig) => void;
  onWebStatusUpdated: (next: WebMirrorStatus) => void;
}

export const SessionInspector: React.FC<SessionInspectorProps> = ({
  detail,
  transport,
  settings,
  pricing,
  webStatus,
  onSelectSession,
  onSettingsUpdated,
  onPricingUpdated,
  onWebStatusUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<'steps' | 'tools' | 'settings'>('steps');
  const [handoffOpen, setHandoffOpen] = useState(false);

  if (!detail) {
    return (
      <div className="orbit-content">
        <div className="card" style={{ textAlign: 'center', padding: 24 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>No Antigravity sessions detected</div>
          <div className="muted" style={{ fontSize: 12 }}>
            Start a conversation in Antigravity or configure extra scan roots in Settings.
          </div>
        </div>
        <SettingsTab
          transport={transport}
          settings={settings}
          pricing={pricing}
          webStatus={webStatus}
          onSettingsUpdated={onSettingsUpdated}
          onPricingUpdated={onPricingUpdated}
          onWebStatusUpdated={onWebStatusUpdated}
        />
      </div>
    );
  }

  const handoffBtnClass =
    detail.optimum.status === 'start_fresh'
      ? 'btn btn--sm btn--danger'
      : detail.optimum.status === 'near_limit'
        ? 'btn btn--sm btn--warn'
        : 'btn btn--sm';

  return (
    <div className="orbit-content">
      <BudgetBanner
        budget={detail.budget}
        budgetConfig={settings.budgets}
        mode={transport.mode}
      />

      {detail.warnings.map((w, i) => (
        <div key={i} className="banner">
          {w}
        </div>
      ))}

      <div className="card cockpit-hero">
        <OptimumGauge optimum={detail.optimum} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <ContextBar
            summary={detail.summary}
            effectiveContextLimit={detail.optimum.effectiveContextLimit}
          />
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span className="muted num" style={{ fontSize: 11 }}>
              Today total: {formatUsd(detail.todayCostUsd)} ({formatVnd(detail.todayCostVnd)})
            </span>
            <button
              type="button"
              className={handoffBtnClass}
              onClick={() => setHandoffOpen(true)}
              title="Preview zero-token handoff prompt or ask agent to summarize"
            >
              Handoff ↗
            </button>
          </div>
        </div>
      </div>

      {detail.subagentRollup && detail.subagentRollup.children.length > 0 && (
        <div className="card" style={{ padding: '8px 10px' }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600 }}>
              Subagents ({detail.subagentRollup.subagentCount}) · Combined{' '}
              <span className="num">{formatUsd(detail.subagentRollup.combinedCostUsd)}</span>
            </span>
            <span className="muted num" style={{ fontSize: 11 }}>
              Main {formatUsd(detail.subagentRollup.mainCostUsd)} + Sub{' '}
              {formatUsd(detail.subagentRollup.subagentsCostUsd)}
            </span>
          </div>
          {onSelectSession && (
            <div className="row-wrap" style={{ marginTop: 6 }}>
              {detail.subagentRollup.children.map((c) => (
                <button
                  key={c.conversationId}
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onSelectSession(c.conversationId)}
                  title={`${c.title} (${formatUsd(c.totalCostUsd)})`}
                >
                  {c.role || c.typeName || c.conversationId.slice(0, 6)} ·{' '}
                  {formatUsd(c.totalCostUsd)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <KpiStrip summary={detail.summary} billingMode={settings.billingMode} />

      <QuotaCard
        compact
        quota={detail.quota}
        billingMode={settings.billingMode}
      />

      <nav className="tabs" aria-label="Session inspector tabs">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'steps' ? 'tab-btn--active' : ''}`}
          onClick={() => setActiveTab('steps')}
        >
          Steps ({detail.steps.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'tools' ? 'tab-btn--active' : ''}`}
          onClick={() => setActiveTab('tools')}
        >
          Tools ({detail.tools.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'settings' ? 'tab-btn--active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          Settings
        </button>
      </nav>

      {activeTab === 'steps' && <StepsTab detail={detail} transport={transport} />}
      {activeTab === 'tools' && <ToolsTab tools={detail.tools} />}
      {activeTab === 'settings' && (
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

      <HandoffModal
        open={handoffOpen}
        conversationId={detail.summary.conversationId}
        transport={transport}
        onClose={() => setHandoffOpen(false)}
      />
    </div>
  );
};
