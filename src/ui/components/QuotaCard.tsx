import React from 'react';
import type { QuotaOverview } from '../../core/types.js';
import { formatCountdown, formatTimeHm, formatTokens, formatUsd } from '../utils/format.js';

interface QuotaCardProps {
  quota?: QuotaOverview;
  billingMode: 'subscription' | 'api';
  compact?: boolean;
}

function barColorForRemaining(pct: number): string {
  if (pct <= 15) return 'var(--color-text-danger)';
  if (pct <= 40) return 'var(--color-text-warning)';
  return 'var(--color-text-success)';
}

const QuotaRing: React.FC<{ pct: number; size?: number }> = ({ pct, size = 22 }) => {
  const strokeWidth = 2.6;
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circumference * (1 - clamped / 100);
  const cx = size / 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <circle
        cx={cx}
        cy={cx}
        r={r}
        fill="none"
        stroke="var(--color-border-secondary)"
        strokeWidth={strokeWidth}
        opacity={0.45}
      />
      <circle
        cx={cx}
        cy={cx}
        r={r}
        fill="none"
        stroke={barColorForRemaining(clamped)}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${cx} ${cx})`}
      />
    </svg>
  );
};

export const QuotaCard: React.FC<QuotaCardProps> = ({
  quota,
  billingMode,
  compact = false,
}) => {
  if (!quota) return null;

  const planBadge = quota.planName
    ? `${quota.planName} Plan`
    : billingMode === 'subscription'
      ? 'Subscription'
      : 'API Mode';

  return (
    <div className="card" style={{ padding: compact ? '8px 10px' : '10px 12px' }}>
      <div className="row-between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
        <div className="row-wrap" style={{ gap: 6 }}>
          <span className="card-title" style={{ margin: 0 }}>
            Usage &amp; Quota
          </span>
          <span className="pill pill--info" style={{ fontSize: 10 }}>
            {planBadge}
          </span>
        </div>

        {quota.liveAvailable && (
          <span className="pill pill--success" style={{ fontSize: 10 }}>
            Live
          </span>
        )}
      </div>

      {quota.liveAvailable && quota.pools.length > 0 && (
        <div className="quota-grid" style={{ marginBottom: 8 }}>
          {quota.pools.map((pool) => {
            const countdown = formatCountdown(pool.resetTime);
            const resetClock = pool.resetTime ? formatTimeHm(pool.resetTime) : '';
            const resetValid = resetClock && resetClock !== '-';
            return (
              <div key={pool.id} className="quota-pool-card">
                <div
                  style={{ fontWeight: 600, fontSize: 12 }}
                  title={pool.models.join(', ')}
                >
                  {pool.label}
                </div>
                <div className="row-between" style={{ gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11.5 }}>5h limit</div>
                    {pool.resetTime && (
                      <div className="muted num" style={{ fontSize: 10.5 }}>
                        Resets {countdown}
                        {resetValid ? ` · ${resetClock}` : ''}
                      </div>
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      flexShrink: 0,
                    }}
                    title={`${pool.remainingPct.toFixed(1)}% left (${pool.usedPct.toFixed(1)}% used)`}
                  >
                    <span className="num" style={{ fontWeight: 700, fontSize: 12 }}>
                      {Math.round(pool.remainingPct)}% left
                    </span>
                    <QuotaRing pct={pool.remainingPct} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="quota-rolling-grid">
        <div className="quota-rolling-tile">
          <strong>Last 5h (local)</strong>
          <span className="num muted">
            {quota.rolling5h.steps} steps · {formatTokens(quota.rolling5h.tokens)} tok · ~
            {formatUsd(quota.rolling5h.costUsd)} API eq.
          </span>
        </div>
        <div className="quota-rolling-tile">
          <strong>Last 7d (local)</strong>
          <span className="num muted">
            {quota.rolling7d.steps} steps · {formatTokens(quota.rolling7d.tokens)} tok · ~
            {formatUsd(quota.rolling7d.costUsd)} API eq.
          </span>
        </div>
      </div>

      {!quota.liveAvailable && quota.note && (
        <div className="muted" style={{ fontSize: 10.5, marginTop: 6 }}>
          {quota.note}
        </div>
      )}
    </div>
  );
};
