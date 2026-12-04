import React, { useState } from 'react';
import type { SubagentRollup } from '../../core/types.js';
import { formatTokens, formatUsd, formatVnd } from '../utils/format.js';

interface SubagentsPanelProps {
  rollups: SubagentRollup[];
  onInspectSession: (conversationId: string) => void;
}

export const SubagentsPanel: React.FC<SubagentsPanelProps> = ({
  rollups,
  onInspectSession,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: prev[id] === undefined ? false : !prev[id] }));
  };

  if (rollups.length === 0) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 4 }}>No Subagent Trees Found</div>
        <div className="muted" style={{ fontSize: 12 }}>
          Sessions that invoke <code>invoke_subagent</code> or have child conversations via{' '}
          <code>parentConversationId</code> will automatically roll up their Main vs Subagent costs here.
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="muted" style={{ fontSize: 11.5, padding: '0 2px' }}>
        Groups each parent conversation with background subagents it spawned (via{' '}
        <code>invoke_subagent</code> or <code>parentConversationId</code>) to compare Main vs
        Subagent vs Combined cost.
      </div>
      {rollups.map((r) => {
        const isOpen = expandedIds[r.parentId] !== false;
        const mainShare =
          r.combinedCostUsd > 0 ? (r.mainCostUsd / r.combinedCostUsd) * 100 : 100;

        return (
          <div key={r.parentId} className="card">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => toggleExpand(r.parentId)}
                  >
                    {isOpen ? '▾' : '▸'}
                  </button>
                  <strong style={{ fontSize: 12.5 }}>{r.parentTitle}</strong>
                  <span className="pill pill--info">
                    {r.subagentCount} subagent{r.subagentCount > 1 ? 's' : ''}
                  </span>
                </div>
                <div className="muted num" style={{ fontSize: 11, marginTop: 4 }}>
                  Main: <strong>{formatUsd(r.mainCostUsd)}</strong> ({formatTokens(r.mainTokens)} tok) ·
                  Subagents: <strong>{formatUsd(r.subagentsCostUsd)}</strong> (
                  {formatTokens(r.subagentsTokens)} tok) · Combined:{' '}
                  <strong>{formatUsd(r.combinedCostUsd)}</strong> ({formatVnd(r.combinedCostVnd)})
                </div>
              </div>

              <button
                type="button"
                className="btn btn--sm"
                onClick={() => onInspectSession(r.parentId)}
              >
                Open Main Session
              </button>
            </div>

            <div className="progress-track" style={{ height: 6, marginTop: 8 }}>
              <div
                className="progress-fill"
                style={{ width: `${mainShare}%`, background: 'var(--orbit-accent)' }}
                title={`Main Agent ${mainShare.toFixed(0)}% vs Subagents ${(100 - mainShare).toFixed(0)}%`}
              />
            </div>

            {isOpen && (
              <div className="table-wrap" style={{ marginTop: 8 }}>
                <table className="orbit-table">
                  <thead>
                    <tr>
                      <th>Spawned Subagent</th>
                      <th>Role / Type</th>
                      <th>Model</th>
                      <th>Steps</th>
                      <th>Tokens</th>
                      <th>Optimum</th>
                      <th style={{ textAlign: 'right' }}>Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.children.map((c) => (
                      <tr
                        key={c.conversationId}
                        className="clickable"
                        onClick={() => onInspectSession(c.conversationId)}
                      >
                        <td>
                          {c.isLikelyActive ? '● ' : ''}
                          {c.title}
                        </td>
                        <td className="muted">
                          {c.role || c.typeName || c.conversationId.slice(0, 8)}
                        </td>
                        <td>{c.activeModelDisplayName}</td>
                        <td className="num">{c.plannerStepCount}</td>
                        <td className="num">{formatTokens(c.totalTokens)}</td>
                        <td>
                          <span className={`pill pill--${c.optimumStatus}`} style={{ fontSize: 10 }}>
                            {c.optimumScore}
                          </span>
                        </td>
                        <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>
                          {formatUsd(c.totalCostUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
