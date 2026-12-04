import React from 'react';
import type { SessionSummary } from '../../core/types.js';
import { formatPct, formatUsd, formatVnd } from '../utils/format.js';

interface KpiStripProps {
  summary: SessionSummary;
  billingMode?: 'subscription' | 'api';
}

export const KpiStrip: React.FC<KpiStripProps> = ({
  summary,
  billingMode = 'subscription',
}) => {
  return (
    <div className="kpi-grid">
      <div className="kpi-card">
        <div className="kpi-label row-between">
          <span>{billingMode === 'subscription' ? 'API Eq. Cost' : 'Session Cost'}</span>
          {summary.hasEstimatedPricing && (
            <span className="pill pill--warning" style={{ padding: '0 5px', fontSize: 10 }}>
              Est.
            </span>
          )}
        </div>
        <div className="kpi-value num">{formatUsd(summary.totalCostUsd)}</div>
        <div className="kpi-sub num">{formatVnd(summary.totalCostVnd)}</div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">Cache Hit & Saved</div>
        <div className="kpi-value num">{formatPct(summary.cacheHitRate)}</div>
        <div className="kpi-sub num">Saved {formatUsd(summary.cacheSavingsUsd)}</div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">Steps / Turns</div>
        <div className="kpi-value num">
          {summary.plannerStepCount}{' '}
          <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
            / {summary.turnCount} turns
          </span>
        </div>
        <div
          className="kpi-sub row-wrap"
          style={{
            gap: 4,
          }}
          title={summary.activeModel}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {summary.activeModelDisplayName}
          </span>
          {summary.planExecute && (
            <span className="pill pill--info" style={{ padding: '0 5px', fontSize: 9.5 }}>
              Plan-Exec
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
