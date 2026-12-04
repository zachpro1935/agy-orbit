import React from 'react';
import type { ToolUsageStat } from '../../core/types.js';
import { formatTokens } from '../utils/format.js';

export const ToolsTab: React.FC<{ tools: ToolUsageStat[] }> = ({ tools }) => {
  const maxTokens = Math.max(1, ...tools.map((t) => t.estimatedTokens));

  return (
    <div className="card">
      <div className="row-between" style={{ marginBottom: 8 }}>
        <span className="card-title" style={{ margin: 0 }}>
          Top Context-Consuming Tools
        </span>
        <span className="muted" style={{ fontSize: 11 }}>
          ~tok = proportional Δ context
        </span>
      </div>

      {tools.length === 0 ? (
        <div className="muted" style={{ textAlign: 'center', padding: 14 }}>
          No tool invocations recorded yet.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="orbit-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Calls</th>
                <th>Est. Added</th>
                <th>Avg / Call</th>
                <th style={{ width: 90 }}>Share</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => {
                const barPct = Math.min(100, (t.estimatedTokens / maxTokens) * 100);
                return (
                  <tr key={t.toolName}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {t.toolName}
                    </td>
                    <td className="num">{t.calls}</td>
                    <td className="num">~{formatTokens(t.estimatedTokens)}</td>
                    <td className="num muted">~{formatTokens(t.avgTokensPerCall)}</td>
                    <td>
                      <div className="row-between" style={{ gap: 6 }}>
                        <div className="progress-track" style={{ flex: 1, height: 6 }}>
                          <div
                            className="progress-fill"
                            style={{
                              width: `${barPct}%`,
                              background: 'var(--orbit-accent)',
                            }}
                          />
                        </div>
                        <span className="num muted" style={{ fontSize: 10.5, minWidth: 34, textAlign: 'right' }}>
                          {t.sharePct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
