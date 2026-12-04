import React, { useState } from 'react';
import type { ModelBreakdownItem, TrendBucket } from '../../core/types.js';
import { formatTokens, formatUsd, formatVnd } from '../utils/format.js';

interface TrendsChartProps {
  trends: {
    daily: TrendBucket[];
    weekly: TrendBucket[];
    monthly: TrendBucket[];
  };
  models: ModelBreakdownItem[];
}

export const TrendsChart: React.FC<TrendsChartProps> = ({ trends, models }) => {
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const buckets = trends[granularity];
  const width = 460;
  const height = 140;
  const padL = 8;
  const padR = 8;
  const padT = 12;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxCost = Math.max(0.0001, ...buckets.map((b) => b.costUsd));
  const slotW = buckets.length > 0 ? plotW / buckets.length : plotW;
  const barW = Math.max(4, Math.min(26, slotW * 0.66));

  const activeBucket =
    hoveredIdx !== null ? buckets[hoveredIdx] : buckets[buckets.length - 1];

  return (
    <div className="orbit-overview-split">
      <div className="card">
        <div className="row-between" style={{ marginBottom: 6 }}>
          <span className="card-title" style={{ margin: 0 }}>
            Spend & Cache Savings Trend
          </span>
          <div className="row-wrap" style={{ gap: 4 }}>
            {(['daily', 'weekly', 'monthly'] as const).map((g) => (
              <button
                key={g}
                type="button"
                className={`btn btn--sm ${granularity === g ? 'btn--active' : ''}`}
                onClick={() => {
                  setGranularity(g);
                  setHoveredIdx(null);
                }}
              >
                {g === 'daily' ? 'Daily (30d)' : g === 'weekly' ? 'Weekly (16w)' : 'Monthly (12m)'}
              </button>
            ))}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="img"
          aria-label="Spend trend bar chart"
        >
          <line
            x1={padL}
            y1={padT + plotH}
            x2={width - padR}
            y2={padT + plotH}
            stroke="var(--color-border-primary)"
            strokeWidth="1"
          />

          {buckets.map((b, idx) => {
            const x = padL + idx * slotW + (slotW - barW) / 2;
            const barH = (b.costUsd / maxCost) * plotH;
            const y = padT + plotH - barH;
            return (
              <g
                key={b.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                <rect
                  x={padL + idx * slotW}
                  y={padT}
                  width={slotW}
                  height={plotH}
                  fill={hoveredIdx === idx ? 'var(--color-background-info)' : 'transparent'}
                />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(1, barH)}
                  rx={2}
                  fill={b.costUsd > 0 ? 'var(--orbit-accent)' : 'var(--color-border-primary)'}
                />
              </g>
            );
          })}

          {buckets.length > 0 && (
            <>
              <text
                x={padL}
                y={height - 4}
                fontSize="9"
                fill="var(--color-text-tertiary)"
                className="num"
              >
                {buckets[0].label}
              </text>
              <text
                x={width - padR}
                y={height - 4}
                textAnchor="end"
                fontSize="9"
                fill="var(--color-text-tertiary)"
                className="num"
              >
                {buckets[buckets.length - 1].label} (peak {formatUsd(maxCost)})
              </text>
            </>
          )}
        </svg>

        {activeBucket && (
          <div
            className="row-between muted"
            style={{
              fontSize: 11,
              marginTop: 4,
              paddingTop: 4,
              borderTop: '1px solid var(--color-border-primary)',
            }}
          >
            <span className="num">
              {activeBucket.key} · {activeBucket.sessions} sessions · {activeBucket.steps} steps ·{' '}
              {formatTokens(activeBucket.tokens)} tok
            </span>
            <span className="num" style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>
              {formatUsd(activeBucket.costUsd)} (saved {formatUsd(activeBucket.savingsUsd)})
            </span>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-title">Model Distribution</div>
        {models.length === 0 ? (
          <div className="muted" style={{ padding: 14, textAlign: 'center' }}>
            No model activity in selected range.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {models.slice(0, 8).map((m) => (
              <div key={m.model}>
                <div className="row-between" style={{ fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600 }}>{m.model}</span>
                  <span className="num">
                    {formatUsd(m.costUsd)}{' '}
                    <span className="muted">({m.sharePct.toFixed(0)}%)</span>
                  </span>
                </div>
                <div className="progress-track" style={{ height: 6, marginTop: 3 }}>
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(100, m.sharePct)}%`,
                      background: 'var(--orbit-ctx-line)',
                    }}
                  />
                </div>
                <div className="row-between muted num" style={{ fontSize: 10.5, marginTop: 2 }}>
                  <span>{m.steps} steps · {formatTokens(m.tokens)} tok</span>
                  <span>{formatVnd(m.costVnd)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
