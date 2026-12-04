import React, { useMemo, useState } from 'react';
import type { HeatmapCell } from '../../core/types.js';
import { formatTokens, formatUsd, formatVnd } from '../utils/format.js';

interface Heatmap53WeekProps {
  cells: HeatmapCell[];
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

export const Heatmap53Week: React.FC<Heatmap53WeekProps> = ({
  cells,
  selectedDate,
  onSelectDate,
}) => {
  const [metric, setMetric] = useState<'cost' | 'tokens'>('cost');
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);

  const columns = useMemo(() => {
    const weeks: Array<Array<HeatmapCell | null>> = [];
    if (cells.length === 0) return weeks;

    const firstDate = new Date(`${cells[0].date}T00:00:00`);
    const startPad = firstDate.getDay(); // 0=Sun..6=Sat
    const padded: Array<HeatmapCell | null> = [
      ...Array.from({ length: startPad }, () => null),
      ...cells,
    ];
    for (let i = 0; i < padded.length; i += 7) {
      weeks.push(padded.slice(i, i + 7));
    }
    return weeks;
  }, [cells]);

  const tokenThresholds = useMemo(() => {
    const vals = cells
      .map((c) => c.tokens)
      .filter((v) => v > 0)
      .sort((a, b) => a - b);
    if (vals.length === 0) return [0, 0, 0];
    return [
      vals[Math.floor((vals.length - 1) * 0.25)],
      vals[Math.floor((vals.length - 1) * 0.5)],
      vals[Math.floor((vals.length - 1) * 0.75)],
    ];
  }, [cells]);

  const getLevel = (cell: HeatmapCell): 0 | 1 | 2 | 3 | 4 => {
    if (metric === 'cost') return cell.level;
    if (cell.tokens <= 0) return 0;
    if (cell.tokens <= tokenThresholds[0]) return 1;
    if (cell.tokens <= tokenThresholds[1]) return 2;
    if (cell.tokens <= tokenThresholds[2]) return 3;
    return 4;
  };

  const cellSize = 11;
  const gap = 3;
  const step = cellSize + gap;
  const padL = 26;
  const padT = 16;
  const svgWidth = padL + columns.length * step + 4;
  const svgHeight = padT + 7 * step + 4;

  const monthLabels = useMemo(() => {
    const labels: Array<{ x: number; text: string }> = [];
    let lastMonth = '';
    columns.forEach((week, colIdx) => {
      const firstReal = week.find((c) => c !== null);
      if (!firstReal) return;
      const ym = firstReal.date.slice(0, 7);
      if (ym !== lastMonth) {
        lastMonth = ym;
        const dt = new Date(`${firstReal.date}T00:00:00`);
        labels.push({
          x: padL + colIdx * step,
          text: dt.toLocaleDateString('en-US', { month: 'short' }),
        });
      }
    });
    return labels;
  }, [columns, step]);

  return (
    <div className="card">
      <div className="row-between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
        <div className="row-wrap">
          <span className="card-title" style={{ margin: 0 }}>
            53-Week Activity Heatmap
          </span>
          {selectedDate && (
            <button
              type="button"
              className="btn btn--sm btn--active"
              onClick={() => onSelectDate(null)}
            >
              Date: {selectedDate} ✕
            </button>
          )}
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn--sm ${metric === 'cost' ? 'btn--active' : ''}`}
            onClick={() => setMetric('cost')}
          >
            Cost ($)
          </button>
          <button
            type="button"
            className={`btn btn--sm ${metric === 'tokens' ? 'btn--active' : ''}`}
            onClick={() => setMetric('tokens')}
          >
            Tokens
          </button>
        </div>
      </div>

      <div className="heatmap-scroll">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label="53 week Antigravity usage heatmap"
        >
          {monthLabels.map((m, i) => (
            <text
              key={`${m.text}-${i}`}
              x={m.x}
              y={11}
              fontSize="9.5"
              fill="var(--color-text-tertiary)"
            >
              {m.text}
            </text>
          ))}

          {[
            { row: 1, text: 'Mon' },
            { row: 3, text: 'Wed' },
            { row: 5, text: 'Fri' },
          ].map((d) => (
            <text
              key={d.text}
              x={0}
              y={padT + d.row * step + 9}
              fontSize="9"
              fill="var(--color-text-tertiary)"
            >
              {d.text}
            </text>
          ))}

          {columns.map((week, colIdx) =>
            week.map((cell, rowIdx) => {
              if (!cell) return null;
              const lvl = getLevel(cell);
              const isSelected = selectedDate === cell.date;
              return (
                <rect
                  key={cell.date}
                  x={padL + colIdx * step}
                  y={padT + rowIdx * step}
                  width={cellSize}
                  height={cellSize}
                  rx={2}
                  ry={2}
                  fill={`var(--heat-${lvl})`}
                  stroke={isSelected ? 'var(--orbit-ctx-line)' : 'transparent'}
                  strokeWidth={isSelected ? 1.5 : 0}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHovered(cell)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() =>
                    onSelectDate(selectedDate === cell.date ? null : cell.date)
                  }
                />
              );
            }),
          )}
        </svg>
      </div>

      <div
        className="row-between muted"
        style={{
          fontSize: 11,
          marginTop: 6,
          paddingTop: 6,
          borderTop: '1px solid var(--color-border-primary)',
          flexWrap: 'wrap',
        }}
      >
        <span className="num">
          {hovered
            ? `${hovered.date}: ${formatUsd(hovered.costUsd)} (${formatVnd(hovered.costVnd)}) · ${formatTokens(hovered.tokens)} tok · ${hovered.steps} steps · ${hovered.sessions} sessions`
            : 'Hover a day for details, click a day to filter sessions.'}
        </span>
        <div className="row-wrap" style={{ gap: 4, fontSize: 10 }}>
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span
              key={lvl}
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: `var(--heat-${lvl})`,
                display: 'inline-block',
              }}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </div>
  );
};
