import React, { useEffect, useRef, useState } from 'react';
import type { BudgetConfig, BudgetEvaluation } from '../../core/types.js';
import { formatUsd, formatVnd } from '../utils/format.js';

interface BudgetBannerProps {
  budget?: BudgetEvaluation;
  budgetConfig: BudgetConfig;
  mode: 'mcp' | 'http';
  showSession?: boolean;
  showDaily?: boolean;
}

export const BudgetBanner: React.FC<BudgetBannerProps> = ({
  budget,
  budgetConfig,
  mode,
  showSession = true,
  showDaily = true,
}) => {
  const [dismissedKey, setDismissedKey] = useState<string>('');
  const notifiedRef = useRef<string>('');

  const sessionWarn = showSession && budget?.enabled && budget.session.level !== 'ok';
  const dailyWarn = showDaily && budget?.enabled && budget.daily.level !== 'ok';
  const alertFingerprint = `${budget?.session.level || 'ok'}:${budget?.daily.level || 'ok'}`;

  useEffect(() => {
    if (
      mode === 'http' &&
      budgetConfig.browserNotify &&
      (sessionWarn || dailyWarn) &&
      typeof Notification !== 'undefined' &&
      notifiedRef.current !== alertFingerprint
    ) {
      notifiedRef.current = alertFingerprint;
      const fire = () => {
        if (Notification.permission === 'granted' && budget) {
          const parts: string[] = [];
          if (sessionWarn) {
            parts.push(`Session ${formatUsd(budget.session.spentUsd)} / ${formatUsd(budget.session.limitUsd)}`);
          }
          if (dailyWarn) {
            parts.push(`Daily ${formatUsd(budget.daily.spentUsd)} / ${formatUsd(budget.daily.limitUsd)}`);
          }
          new Notification('Agy Orbit Budget Alert', { body: parts.join(' · ') });
        }
      };
      if (Notification.permission === 'granted') {
        fire();
      } else if (Notification.permission === 'default') {
        void Notification.requestPermission().then((perm) => {
          if (perm === 'granted') fire();
        });
      }
    }
  }, [mode, budgetConfig.browserNotify, sessionWarn, dailyWarn, alertFingerprint, budget]);

  if (!budget || !budget.enabled || (!sessionWarn && !dailyWarn)) {
    return null;
  }

  if (dismissedKey === alertFingerprint) {
    return null;
  }

  const isDanger =
    (sessionWarn && budget.session.level === 'exceeded') ||
    (dailyWarn && budget.daily.level === 'exceeded');

  return (
    <div className={`banner ${isDanger ? 'banner--danger' : ''}`}>
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <strong style={{ fontSize: 11.5 }}>
            {isDanger ? 'Budget Limit Reached (Soft Alert)' : 'Approaching Budget Limit'}
          </strong>
          {sessionWarn && (
            <div className="num" style={{ fontSize: 11 }}>
              Session: {formatUsd(budget.session.spentUsd)} ({formatVnd(budget.session.spentVnd)}) /{' '}
              {formatUsd(budget.session.limitUsd)} ({budget.session.pct.toFixed(0)}%)
            </div>
          )}
          {dailyWarn && (
            <div className="num" style={{ fontSize: 11 }}>
              Today: {formatUsd(budget.daily.spentUsd)} ({formatVnd(budget.daily.spentVnd)}) /{' '}
              {formatUsd(budget.daily.limitUsd)} ({budget.daily.pct.toFixed(0)}%)
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setDismissedKey(alertFingerprint)}
          title="Dismiss advisory banner"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
};
