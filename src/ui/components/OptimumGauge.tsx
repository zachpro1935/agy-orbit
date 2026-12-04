import React, { useState } from 'react';
import type { OptimumScoreResult, OptimumStatus } from '../../core/types.js';

function statusColor(status: OptimumStatus): string {
  switch (status) {
    case 'just_started':
      return 'var(--color-text-info)';
    case 'continue':
      return 'var(--color-text-success)';
    case 'near_limit':
      return 'var(--color-text-warning)';
    case 'start_fresh':
      return 'var(--color-text-danger)';
  }
}

export const OptimumGauge: React.FC<{ optimum: OptimumScoreResult }> = ({ optimum }) => {
  const [expanded, setExpanded] = useState(false);

  const radius = 34;
  const circumference = Math.PI * radius; // semicircle
  const pct = Math.max(0, Math.min(100, optimum.score)) / 100;
  const dashOffset = circumference * (1 - pct);
  const stroke = statusColor(optimum.status);

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        style={{
          background: 'transparent',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'inherit',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
        }}
        title="Click to inspect Optimum Score 4-factor breakdown"
      >
        <svg width="88" height="52" viewBox="0 0 88 52" aria-label={`Optimum score ${optimum.score}`}>
          <path
            d="M 10 46 A 34 34 0 0 1 78 46"
            fill="none"
            stroke="var(--color-background-tertiary)"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            d="M 10 46 A 34 34 0 0 1 78 46"
            fill="none"
            stroke={stroke}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
          <text
            x="44"
            y="42"
            textAnchor="middle"
            className="num"
            fill="var(--color-text-primary)"
            fontSize="16"
            fontWeight="700"
          >
            {optimum.score}
          </text>
        </svg>
        <span className={`pill pill--${optimum.status}`}>{optimum.label}</span>
      </button>

      {expanded && (
        <div
          className="card"
          style={{
            marginTop: 8,
            background: 'var(--color-background-primary)',
            padding: 8,
            minWidth: 210,
          }}
        >
          <div className="card-title" style={{ marginBottom: 6 }}>
            Optimum Factors
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {optimum.factors.map((f) => (
              <div key={f.key}>
                <div className="row-between" style={{ fontSize: 11 }}>
                  <span>
                    {f.label}{' '}
                    <span className="muted">({Math.round(f.weight * 100)}%)</span>
                  </span>
                  <span className="num" style={{ fontWeight: 600 }}>
                    {f.score}/100
                  </span>
                </div>
                <div className="progress-track" style={{ height: 5, marginTop: 2 }}>
                  <div
                    className="progress-fill"
                    style={{
                      width: `${f.score}%`,
                      background:
                        f.score >= 75
                          ? 'var(--color-text-success)'
                          : f.score >= 45
                            ? 'var(--color-text-warning)'
                            : 'var(--color-text-danger)',
                    }}
                  />
                </div>
                <div className="muted" style={{ fontSize: 10.5, marginTop: 1 }}>
                  {f.detail}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
