import React, { useMemo, useState } from 'react';
import type { ExportFormat, ParsedStep, SessionDetail, ToolCallRecord } from '../../core/types.js';
import type { OrbitTransport } from '../transport/types.js';
import {
  formatDateHeading,
  formatPct,
  formatTimeHm,
  formatTimeShort,
  formatTokens,
  formatUsd,
  formatVnd,
  triggerFileDownload,
} from '../utils/format.js';
import { StepChart } from './StepChart.js';

interface StepsTabProps {
  detail: SessionDetail;
  transport: OrbitTransport;
}

interface SummarizedTool {
  name: string;
  count: number;
}

function deriveLocalDateKey(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function summarizeTools(calls: ToolCallRecord[]): SummarizedTool[] {
  const counts = new Map<string, number>();
  for (const c of calls) {
    counts.set(c.name, (counts.get(c.name) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
}

interface TurnGroup {
  turnIndex: number;
  promptSnippet: string;
  startedAt: string;
  costUsd: number;
  steps: ParsedStep[];
}

interface DayGroup {
  dateKey: string;
  stepsCount: number;
  turnCount: number;
  costUsd: number;
  costVnd: number;
  cacheHitRate: number;
  steps: ParsedStep[];
  turns: TurnGroup[];
}

export const StepsTab: React.FC<StepsTabProps> = ({ detail, transport }) => {
  const [selectedStepIndex, setSelectedStepIndex] = useState<number | null>(null);
  const [filterText, setFilterText] = useState('');
  const [groupMode, setGroupMode] = useState<'day_turn' | 'day'>('day_turn');
  const [collapsedDays, setCollapsedDays] = useState<Record<string, boolean>>({});
  const [collapsedTurns, setCollapsedTurns] = useState<Record<string, boolean>>({});
  const [exportNote, setExportNote] = useState<string | null>(null);

  const filteredSteps = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = detail.steps.slice().reverse();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.model.toLowerCase().includes(q) ||
        s.modelDisplayName.toLowerCase().includes(q) ||
        s.turnPromptSnippet.toLowerCase().includes(q) ||
        s.dateKey.includes(q) ||
        String(s.stepIndex).includes(q) ||
        s.toolCalls.some((t) => t.name.toLowerCase().includes(q)),
    );
  }, [detail.steps, filterText]);

  const dayGroups = useMemo<DayGroup[]>(() => {
    const map = new Map<string, ParsedStep[]>();
    for (const s of filteredSteps) {
      const key = s.dateKey || deriveLocalDateKey(s.createdAt) || 'Unknown';
      const arr = map.get(key) || [];
      arr.push(s);
      map.set(key, arr);
    }

    const keys = Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
    return keys.map((dateKey) => {
      const daySteps = map.get(dateKey) || [];
      let totalIn = 0;
      let totalCache = 0;
      let costUsd = 0;
      let costVnd = 0;

      const turnMap = new Map<number, ParsedStep[]>();
      for (const s of daySteps) {
        totalIn += s.newInputTokens;
        totalCache += s.cacheReadTokens;
        costUsd += s.cost.totalUsd;
        costVnd += s.cost.totalVnd;
        const tArr = turnMap.get(s.turnIndex) || [];
        tArr.push(s);
        turnMap.set(s.turnIndex, tArr);
      }

      const turns: TurnGroup[] = Array.from(turnMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([turnIndex, tSteps]) => {
          const oldestInTurn = tSteps[tSteps.length - 1];
          return {
            turnIndex,
            promptSnippet: oldestInTurn?.turnPromptSnippet || '',
            startedAt: oldestInTurn?.createdAt || '',
            costUsd: tSteps.reduce((sum, x) => sum + x.cost.totalUsd, 0),
            steps: tSteps,
          };
        });

      const totalProcessed = totalIn + totalCache;
      return {
        dateKey,
        stepsCount: daySteps.length,
        turnCount: turns.length,
        costUsd,
        costVnd,
        cacheHitRate: totalProcessed > 0 ? totalCache / totalProcessed : 0,
        steps: daySteps,
        turns,
      };
    });
  }, [filteredSteps]);

  const selectedStep: ParsedStep | null =
    detail.steps.find((s) => s.stepIndex === selectedStepIndex) ?? null;

  const handleExport = async (format: ExportFormat, mode: 'download' | 'copy') => {
    try {
      const exported = await transport.exportSession(detail.summary.conversationId, format);
      if (!exported) return;
      if (mode === 'copy') {
        await navigator.clipboard.writeText(exported.content);
        setExportNote(`Copied ${format.toUpperCase()} (${exported.content.length} chars)`);
      } else {
        triggerFileDownload(exported.filename, exported.mimeType, exported.content);
        setExportNote(`Exported ${exported.filename}`);
      }
    } catch (err) {
      setExportNote(
        `Export failed: ${err instanceof Error ? err.message : String(err)} (try Copy instead)`,
      );
    }
    setTimeout(() => setExportNote(null), 3500);
  };

  const renderToolChips = (calls: ToolCallRecord[], maxShow = 3) => {
    if (calls.length === 0) return <span className="muted">—</span>;
    const grouped = summarizeTools(calls);
    const shown = grouped.slice(0, maxShow);
    const hiddenCount = grouped.length - shown.length;
    return (
      <span className="tool-chips">
        {shown.map((t) => (
          <span key={t.name} className="tool-chip">
            {t.name}
            {t.count > 1 ? ` ×${t.count}` : ''}
          </span>
        ))}
        {hiddenCount > 0 && <span className="tool-chip">+{hiddenCount}</span>}
      </span>
    );
  };

  const renderStepTable = (steps: ParsedStep[]) => (
    <>
      <div className="step-desktop-table table-wrap">
        <table className="orbit-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Model</th>
              <th>In / Cache / Out</th>
              <th>Δ Ctx</th>
              <th>Tools</th>
              <th style={{ textAlign: 'right' }}>Cost</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s) => (
              <tr
                key={s.stepIndex}
                className={`clickable ${selectedStepIndex === s.stepIndex ? 'selected' : ''}`}
                onClick={() =>
                  setSelectedStepIndex((prev) =>
                    prev === s.stepIndex ? null : s.stepIndex,
                  )
                }
              >
                <td className="num nowrap">#{s.stepIndex}</td>
                <td className="num muted nowrap">{formatTimeShort(s.createdAt)}</td>
                <td className="nowrap">
                  <span title={s.model}>{s.modelDisplayName}</span>
                  {s.compactedBefore && (
                    <span
                      className="pill pill--info"
                      style={{ marginLeft: 4, fontSize: 9.5 }}
                      title="Antigravity compacted conversation context right before this step (CHECKPOINT)"
                    >
                      Compacted
                    </span>
                  )}
                  {s.isLongContextTier && (
                    <span className="pill pill--warning" style={{ marginLeft: 4, fontSize: 9.5 }}>
                      &gt;200k
                    </span>
                  )}
                </td>
                <td className="num nowrap">
                  {formatTokens(s.newInputTokens)} / {formatTokens(s.cacheReadTokens)} /{' '}
                  {formatTokens(s.outputTokens)}
                </td>
                <td
                  className="num nowrap"
                  style={{
                    color:
                      s.deltaContext > 20_000
                        ? 'var(--color-text-warning)'
                        : 'var(--color-text-secondary)',
                  }}
                >
                  {s.deltaContext >= 0 ? '+' : ''}
                  {formatTokens(s.deltaContext)}
                </td>
                <td>{renderToolChips(s.toolCalls, 3)}</td>
                <td className="num nowrap" style={{ textAlign: 'right', fontWeight: 600 }}>
                  {formatUsd(s.cost.totalUsd)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="step-mobile-list">
        {steps.map((s) => (
          <div
            key={s.stepIndex}
            className={`step-mobile-row ${selectedStepIndex === s.stepIndex ? 'step-mobile-row--selected' : ''}`}
            onClick={() =>
              setSelectedStepIndex((prev) => (prev === s.stepIndex ? null : s.stepIndex))
            }
          >
            <div className="row-between">
              <span className="num" style={{ fontWeight: 600 }}>
                #{s.stepIndex} · {formatTimeShort(s.createdAt)}
              </span>
              <span className="num" style={{ fontWeight: 700 }}>
                {formatUsd(s.cost.totalUsd)}
              </span>
            </div>
            <div className="row-between muted" style={{ fontSize: 11 }}>
              <span>
                {s.modelDisplayName}
                {s.compactedBefore && (
                  <span
                    className="pill pill--info"
                    style={{ marginLeft: 4, fontSize: 9.5 }}
                    title="Antigravity compacted conversation context right before this step (CHECKPOINT)"
                  >
                    Compacted
                  </span>
                )}
                {s.isLongContextTier ? ' (>200k)' : ''}
              </span>
              <span className="num">
                {formatTokens(s.newInputTokens)}/{formatTokens(s.cacheReadTokens)}/
                {formatTokens(s.outputTokens)} ({s.deltaContext >= 0 ? '+' : ''}
                {formatTokens(s.deltaContext)})
              </span>
            </div>
            {s.toolCalls.length > 0 && <div>{renderToolChips(s.toolCalls, 3)}</div>}
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <StepChart
        steps={detail.steps}
        selectedStepIndex={selectedStepIndex}
        onSelectStep={(idx) =>
          setSelectedStepIndex((prev) => (prev === idx ? null : idx))
        }
      />

      {selectedStep && (
        <div
          className="card"
          style={{
            borderColor: 'var(--color-border-info)',
            background: 'var(--color-background-primary)',
          }}
        >
          <div className="row-between" style={{ marginBottom: 6 }}>
            <strong className="num">
              Step #{selectedStep.stepIndex} · {selectedStep.dateKey}{' '}
              {formatTimeShort(selectedStep.createdAt)} · {selectedStep.modelDisplayName}
              {selectedStep.compactedBefore && (
                <span className="pill pill--info" style={{ marginLeft: 6, fontSize: 10 }}>
                  Compacted
                </span>
              )}
            </strong>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setSelectedStepIndex(null)}
            >
              Close
            </button>
          </div>
          {selectedStep.compactedBefore && (
            <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
              Context was auto-compacted (CHECKPOINT) right before this step.
            </div>
          )}
          <div className="field-grid" style={{ fontSize: 11.5 }}>
            <div>
              <div className="muted">New Input</div>
              <div className="num">
                {selectedStep.newInputTokens.toLocaleString('en-US')} tok ·{' '}
                {formatUsd(selectedStep.cost.newInputUsd)}
              </div>
            </div>
            <div>
              <div className="muted">Cache Read ({formatPct(selectedStep.cacheHitRate)})</div>
              <div className="num">
                {selectedStep.cacheReadTokens.toLocaleString('en-US')} tok ·{' '}
                {formatUsd(selectedStep.cost.cacheReadUsd)}
              </div>
            </div>
            <div>
              <div className="muted">Output</div>
              <div className="num">
                {selectedStep.outputTokens.toLocaleString('en-US')} tok ·{' '}
                {formatUsd(selectedStep.cost.outputUsd)}
              </div>
            </div>
            <div>
              <div className="muted">Total / Saved</div>
              <div className="num">
                <strong>{formatUsd(selectedStep.cost.totalUsd)}</strong> (
                {formatVnd(selectedStep.cost.totalVnd)}) · saved{' '}
                {formatUsd(selectedStep.cost.cacheSavingsUsd)}
              </div>
            </div>
          </div>
          {selectedStep.toolCalls.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 11 }} className="row-wrap">
              <span className="muted">Tools called ({selectedStep.toolCalls.length}): </span>
              {selectedStep.toolCalls.map((t, i) => (
                <span key={`${t.name}-${i}`} className="tool-chip">
                  {t.name} (~{formatTokens(t.estimatedTokens)})
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="row-between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
          <div className="row-wrap" style={{ flex: '1 1 240px', gap: 6 }}>
            <input
              type="text"
              className="input"
              placeholder="Filter step #, date, prompt, model, or tool..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              style={{ flex: '1 1 160px', maxWidth: 260, height: 26 }}
            />
            <button
              type="button"
              className={`btn btn--sm ${groupMode === 'day_turn' ? 'btn--active' : ''}`}
              onClick={() => setGroupMode('day_turn')}
            >
              Day &amp; Turn
            </button>
            <button
              type="button"
              className={`btn btn--sm ${groupMode === 'day' ? 'btn--active' : ''}`}
              onClick={() => setGroupMode('day')}
            >
              By Day
            </button>
          </div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void handleExport('csv', 'download')}
            >
              CSV ↓
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void handleExport('csv', 'copy')}
            >
              Copy CSV
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void handleExport('json', 'download')}
            >
              JSON ↓
            </button>
          </div>
        </div>

        {exportNote && (
          <div className="banner banner--info" style={{ marginBottom: 8, padding: '5px 8px' }}>
            {exportNote}
          </div>
        )}

        {dayGroups.length === 0 ? (
          <div className="muted" style={{ textAlign: 'center', padding: 14 }}>
            No matching steps.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {dayGroups.map((day) => {
              const isDayCollapsed = Boolean(collapsedDays[day.dateKey]);
              return (
                <div key={day.dateKey} className="day-group">
                  <button
                    type="button"
                    className="day-group-header"
                    onClick={() =>
                      setCollapsedDays((prev) => ({
                        ...prev,
                        [day.dateKey]: !prev[day.dateKey],
                      }))
                    }
                  >
                    <span style={{ fontWeight: 700 }}>
                      {isDayCollapsed ? '▸ ' : '▾ '}
                      {formatDateHeading(day.dateKey)}
                    </span>
                    <span className="num muted" style={{ fontSize: 11 }}>
                      {day.turnCount} turns · {day.stepsCount} steps ·{' '}
                      {formatPct(day.cacheHitRate)} cache ·{' '}
                      <strong style={{ color: 'var(--color-text-primary)' }}>
                        {formatUsd(day.costUsd)}
                      </strong>{' '}
                      ({formatVnd(day.costVnd)})
                    </span>
                  </button>

                  {!isDayCollapsed &&
                    (groupMode === 'day' ? (
                      renderStepTable(day.steps)
                    ) : (
                      <div>
                        {day.turns.map((turn) => {
                          const turnKey = `${day.dateKey}#${turn.turnIndex}`;
                          const isTurnCollapsed = Boolean(collapsedTurns[turnKey]);
                          return (
                            <div key={turnKey}>
                              <button
                                type="button"
                                className="turn-group-header"
                                onClick={() =>
                                  setCollapsedTurns((prev) => ({
                                    ...prev,
                                    [turnKey]: !prev[turnKey],
                                  }))
                                }
                              >
                                <span
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    maxWidth: '72%',
                                  }}
                                >
                                  {isTurnCollapsed ? '▸ ' : '▾ '}
                                  <strong>
                                    Turn {turn.turnIndex > 0 ? `#${turn.turnIndex}` : '#0'}
                                  </strong>
                                  {turn.startedAt ? ` · ${formatTimeHm(turn.startedAt)}` : ''}
                                  {turn.promptSnippet ? ` — "${turn.promptSnippet}"` : ''}
                                </span>
                                <span className="num nowrap">
                                  {turn.steps.length} steps ·{' '}
                                  <strong>{formatUsd(turn.costUsd)}</strong>
                                </span>
                              </button>
                              {!isTurnCollapsed && renderStepTable(turn.steps)}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
