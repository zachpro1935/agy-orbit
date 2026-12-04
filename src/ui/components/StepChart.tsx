import React, { useState } from 'react';
import type { ParsedStep } from '../../core/types.js';
import { formatTokens, formatUsd } from '../utils/format.js';

interface StepChartProps {
  steps: ParsedStep[];
  selectedStepIndex: number | null;
  onSelectStep: (stepIndex: number) => void;
}

export const StepChart: React.FC<StepChartProps> = ({
  steps,
  selectedStepIndex,
  onSelectStep,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (steps.length === 0) {
    return (
      <div className="card muted" style={{ textAlign: 'center', padding: 18 }}>
        No planner steps recorded in this session yet.
      </div>
    );
  }

  const visibleSteps = steps.slice(-40);
  const width = 420;
  const height = 136;
  const padL = 6;
  const padR = 6;
  const padT = 12;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxCost = Math.max(
    0.0001,
    ...visibleSteps.map((s) => s.cost.totalUsd),
  );
  const maxCtx = Math.max(
    1,
    ...visibleSteps.map((s) => s.totalContextTokens),
  );

  const slotW = plotW / visibleSteps.length;
  const barW = Math.max(3, Math.min(18, slotW * 0.68));

  const ctxPoints = visibleSteps
    .map((s, idx) => {
      const cx = padL + idx * slotW + slotW / 2;
      const cy = padT + plotH - (s.totalContextTokens / maxCtx) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(' ');

  const activeStep =
    hoveredIdx !== null
      ? visibleSteps[hoveredIdx]
      : visibleSteps.find((s) => s.stepIndex === selectedStepIndex) ||
        visibleSteps[visibleSteps.length - 1];

  return (
    <div className="card" style={{ padding: '8px 10px' }}>
      <div className="row-between" style={{ marginBottom: 4 }}>
        <span className="card-title" style={{ margin: 0 }}>
          Step Cost & Context ({visibleSteps.length}
          {steps.length > 40 ? ` / ${steps.length}` : ''})
        </span>
        <div className="row-wrap" style={{ fontSize: 10.5, gap: 8 }}>
          <span style={{ color: 'var(--orbit-new-input)' }}>■ Input</span>
          <span style={{ color: 'var(--orbit-cache)' }}>■ Cache</span>
          <span style={{ color: 'var(--orbit-output)' }}>■ Out</span>
          <span style={{ color: 'var(--orbit-ctx-line)' }}>— Ctx</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="Step cost stacked bar chart with context growth line"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={width - padR}
          y2={padT + plotH}
          stroke="var(--color-border-primary)"
          strokeWidth="1"
        />

        {visibleSteps.map((s, idx) => {
          const x = padL + idx * slotW + (slotW - barW) / 2;
          const totalH = (s.cost.totalUsd / maxCost) * plotH;
          const inH = (s.cost.newInputUsd / maxCost) * plotH;
          const cacheH = (s.cost.cacheReadUsd / maxCost) * plotH;
          const outH = Math.max(0, totalH - inH - cacheH);

          const yBase = padT + plotH;
          const isSelected = s.stepIndex === selectedStepIndex;

          return (
            <g
              key={s.stepIndex}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => onSelectStep(s.stepIndex)}
            >
              <rect
                x={padL + idx * slotW}
                y={padT}
                width={slotW}
                height={plotH}
                fill={isSelected ? 'var(--color-background-info)' : 'transparent'}
                opacity={0.6}
              />
              {/* Bottom: New Input */}
              <rect
                x={x}
                y={yBase - inH}
                width={barW}
                height={Math.max(0, inH)}
                fill="var(--orbit-new-input)"
              />
              {/* Middle: Cache Read */}
              <rect
                x={x}
                y={yBase - inH - cacheH}
                width={barW}
                height={Math.max(0, cacheH)}
                fill="var(--orbit-cache)"
              />
              {/* Top: Output */}
              <rect
                x={x}
                y={yBase - inH - cacheH - outH}
                width={barW}
                height={Math.max(0, outH)}
                fill="var(--orbit-output)"
              />
            </g>
          );
        })}

        {visibleSteps.map((s, idx) => {
          if (!s.compactedBefore) return null;
          const cx = padL + idx * slotW + slotW / 2;
          const cy = padT + plotH - (s.totalContextTokens / maxCtx) * plotH;
          return (
            <g key={`cmp-${s.stepIndex}`} pointerEvents="none">
              <line
                x1={cx}
                y1={padT}
                x2={cx}
                y2={padT + plotH}
                stroke="var(--orbit-ctx-line)"
                strokeWidth="1"
                strokeDasharray="2 2"
                opacity={0.7}
              />
              <circle cx={cx} cy={cy} r={2.5} fill="var(--orbit-ctx-line)" />
            </g>
          );
        })}

        {visibleSteps.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--orbit-ctx-line)"
            strokeWidth="1.75"
            strokeLinejoin="round"
            points={ctxPoints}
            pointerEvents="none"
          />
        )}

        <text
          x={padL}
          y={height - 4}
          fill="var(--color-text-tertiary)"
          fontSize="9"
          className="num"
        >
          #{visibleSteps[0].stepIndex}
        </text>
        <text
          x={width - padR}
          y={height - 4}
          textAnchor="end"
          fill="var(--color-text-tertiary)"
          fontSize="9"
          className="num"
        >
          #{visibleSteps[visibleSteps.length - 1].stepIndex} (peak {formatTokens(maxCtx)})
        </text>
      </svg>

      {activeStep && (
        <div
          className="row-between muted"
          style={{ fontSize: 11, marginTop: 4, borderTop: '1px solid var(--color-border-primary)', paddingTop: 4 }}
        >
          <span className="num">
            Step #{activeStep.stepIndex} · Ctx {formatTokens(activeStep.totalContextTokens)} (
            {activeStep.deltaContext >= 0 ? '+' : ''}
            {formatTokens(activeStep.deltaContext)})
            {activeStep.compactedBefore ? ' · Compacted' : ''}
          </span>
          <span className="num" style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
            {formatUsd(activeStep.cost.totalUsd)}
          </span>
        </div>
      )}
    </div>
  );
};
