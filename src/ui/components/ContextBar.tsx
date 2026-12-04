import React from 'react';
import type { SessionSummary } from '../../core/types.js';
import { formatTokens } from '../utils/format.js';

interface ContextBarProps {
  summary: SessionSummary;
  effectiveContextLimit: number;
}

export const ContextBar: React.FC<ContextBarProps> = ({ summary, effectiveContextLimit }) => {
  const effPct = Math.min(
    100,
    effectiveContextLimit > 0
      ? (summary.currentContextTokens / effectiveContextLimit) * 100
      : 0,
  );
  const hardPct = Math.min(
    100,
    summary.modelContextWindow > 0
      ? (summary.currentContextTokens / summary.modelContextWindow) * 100
      : 0,
  );

  const barColor =
    effPct >= 90
      ? 'var(--color-text-danger)'
      : effPct >= 65
        ? 'var(--color-text-warning)'
        : 'var(--orbit-ctx-line)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div className="row-between">
        <span style={{ fontWeight: 600, fontSize: 12 }}>Context Window</span>
        <span className="num" style={{ fontSize: 12, fontWeight: 700 }}>
          {formatTokens(summary.currentContextTokens)} / {formatTokens(effectiveContextLimit)}
          <span className="muted" style={{ fontWeight: 400, marginLeft: 4 }}>
            ({effPct.toFixed(0)}%)
          </span>
        </span>
      </div>

      <div className="progress-track" title={`Hard model window: ${formatTokens(summary.modelContextWindow)} (${hardPct.toFixed(1)}%)`}>
        <div
          className="progress-fill"
          style={{ width: `${effPct}%`, background: barColor }}
        />
      </div>

      <div className="row-between muted" style={{ fontSize: 10.5 }}>
        <span>
          Model cap: <span className="num">{formatTokens(summary.modelContextWindow)}</span> (
          {hardPct.toFixed(1)}%)
        </span>
        <span className="num">
          In {formatTokens(summary.totalNewInputTokens)} · Cache{' '}
          {formatTokens(summary.totalCacheReadTokens)} · Out {formatTokens(summary.totalOutputTokens)}
        </span>
      </div>
    </div>
  );
};
