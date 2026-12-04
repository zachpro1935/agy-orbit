import React, { useEffect, useState } from 'react';
import type {
  ModelPricingEntry,
  OrbitSettings,
  PricingConfig,
  UpdateCheckResult,
  WebMirrorStatus,
} from '../../core/types.js';
import type { OrbitTransport } from '../transport/types.js';

interface SettingsTabProps {
  transport: OrbitTransport;
  settings: OrbitSettings;
  pricing: PricingConfig;
  webStatus: WebMirrorStatus;
  onSettingsUpdated: (next: OrbitSettings) => void;
  onPricingUpdated: (next: PricingConfig) => void;
  onWebStatusUpdated: (next: WebMirrorStatus) => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  transport,
  settings,
  pricing,
  webStatus,
  onSettingsUpdated,
  onPricingUpdated,
  onWebStatusUpdated,
}) => {
  const [draftSettings, setDraftSettings] = useState<OrbitSettings>(settings);
  const [draftPricing, setDraftPricing] = useState<PricingConfig>(pricing);
  const [newModelId, setNewModelId] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newInputRate, setNewInputRate] = useState('1.25');
  const [newCacheRate, setNewCacheRate] = useState('0.125');
  const [newOutputRate, setNewOutputRate] = useState('10.0');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  useEffect(() => {
    setDraftPricing(pricing);
  }, [pricing]);

  const notify = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const [savedSettings, savedPricing] = await Promise.all([
        transport.saveSettings(draftSettings),
        transport.savePricing(draftPricing),
      ]);
      onSettingsUpdated(savedSettings);
      onPricingUpdated(savedPricing);
      notify('Settings & pricing saved.');
    } catch (err) {
      notify(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleResetPricing = async () => {
    setSaving(true);
    try {
      const reset = await transport.resetPricing();
      onPricingUpdated(reset);
      notify('Reset pricing.json to built-in defaults');
    } catch (err) {
      notify(`Reset failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleWebMirrorToggle = async (action: 'start' | 'stop') => {
    try {
      const next = await transport.toggleWebMirror(action, draftSettings.webMirror.port);
      onWebStatusUpdated(next);
      notify(next.running ? `Web Mirror running at ${next.url}` : 'Web Mirror stopped');
    } catch (err) {
      notify(`Web Mirror error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await transport.checkForUpdates();
      setUpdateResult(res);
    } catch (err) {
      notify(`Update check failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      notify('Copied update command to clipboard');
    } catch {
      notify('Clipboard blocked — copy manually from box');
    }
  };

  const updateModelField = (
    idx: number,
    field: keyof Pick<
      ModelPricingEntry,
      'displayName' | 'contextWindow' | 'inputPer1M' | 'cacheReadPer1M' | 'outputPer1M'
    >,
    value: string,
  ) => {
    setDraftPricing((prev) => {
      const models = prev.models.slice();
      const target = { ...models[idx] };
      if (field === 'displayName') {
        target.displayName = value;
      } else {
        const num = Number(value);
        if (Number.isFinite(num) && num >= 0) {
          target[field] = num;
        }
      }
      models[idx] = target;
      return { ...prev, models };
    });
  };

  const handleAddModel = () => {
    const id = newModelId.trim();
    if (!id) return;
    const entry: ModelPricingEntry = {
      id,
      displayName: newDisplayName.trim() || id,
      contextWindow: 1_000_000,
      inputPer1M: Number(newInputRate) || 1.25,
      cacheReadPer1M: Number(newCacheRate) || 0.125,
      outputPer1M: Number(newOutputRate) || 10,
    };
    setDraftPricing((prev) => ({
      ...prev,
      models: [entry, ...prev.models],
    }));
    setNewModelId('');
    setNewDisplayName('');
    notify(`Added "${entry.id}" — click Save Settings & Pricing to persist`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {statusMsg && <div className="banner banner--info">{statusMsg}</div>}

      {/* Currency & Optimum Score */}
      <div className="card">
        <div className="card-title">Plan Mode, Currency &amp; Optimum Score</div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="billing-mode">Billing Mode</label>
            <select
              id="billing-mode"
              className="input"
              value={draftSettings.billingMode}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  billingMode: e.target.value === 'api' ? 'api' : 'subscription',
                }))
              }
            >
              <option value="subscription">Subscription (Pro / Ultra — API Eq. + Quota)</option>
              <option value="api">API Pay-as-you-go</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="fx-rate">USD → VND Exchange Rate</label>
            <input
              id="fx-rate"
              type="number"
              className="input num"
              value={draftPricing.currency.usdToVnd}
              onChange={(e) =>
                setDraftPricing((p) => ({
                  ...p,
                  currency: { ...p.currency, usdToVnd: Number(e.target.value) || 25500 },
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="eff-limit">Effective Context Limit (tokens)</label>
            <input
              id="eff-limit"
              type="number"
              step={10000}
              className="input num"
              value={draftSettings.optimum.effectiveContextLimit}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  optimum: {
                    ...s.optimum,
                    effectiveContextLimit: Number(e.target.value) || 200000,
                  },
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="cont-th">Continue Threshold (≥)</label>
            <input
              id="cont-th"
              type="number"
              className="input num"
              value={draftSettings.optimum.continueThreshold}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  optimum: {
                    ...s.optimum,
                    continueThreshold: Number(e.target.value) || 75,
                  },
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="near-th">Near Limit Threshold (≥)</label>
            <input
              id="near-th"
              type="number"
              className="input num"
              value={draftSettings.optimum.nearLimitThreshold}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  optimum: {
                    ...s.optimum,
                    nearLimitThreshold: Number(e.target.value) || 45,
                  },
                }))
              }
            />
          </div>
        </div>
      </div>

      {/* Soft Budget Alerts */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <span className="card-title" style={{ margin: 0 }}>
            Soft Budget Alerts (Advisory Only)
          </span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draftSettings.budgets.enabled}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  budgets: { ...s.budgets, enabled: e.target.checked },
                }))
              }
            />
            Enabled
          </label>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="bgt-session">Session Limit ($ USD, 0 = off)</label>
            <input
              id="bgt-session"
              type="number"
              step="0.5"
              min="0"
              className="input num"
              value={draftSettings.budgets.sessionUsdLimit}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  budgets: {
                    ...s.budgets,
                    sessionUsdLimit: Math.max(0, Number(e.target.value) || 0),
                  },
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="bgt-daily">Daily Limit ($ USD, 0 = off)</label>
            <input
              id="bgt-daily"
              type="number"
              step="1"
              min="0"
              className="input num"
              value={draftSettings.budgets.dailyUsdLimit}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  budgets: {
                    ...s.budgets,
                    dailyUsdLimit: Math.max(0, Number(e.target.value) || 0),
                  },
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="bgt-warn">Warn at (%)</label>
            <input
              id="bgt-warn"
              type="number"
              min="10"
              max="100"
              className="input num"
              value={draftSettings.budgets.warnAtPct}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  budgets: {
                    ...s.budgets,
                    warnAtPct: Math.min(100, Math.max(10, Number(e.target.value) || 80)),
                  },
                }))
              }
            />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draftSettings.budgets.browserNotify}
                onChange={(e) =>
                  setDraftSettings((s) => ({
                    ...s,
                    budgets: { ...s.budgets, browserNotify: e.target.checked },
                  }))
                }
              />
              Browser Notification (localhost)
            </label>
          </div>
        </div>
      </div>

      {/* Web Mirror Controls */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <span className="card-title" style={{ margin: 0 }}>
            Localhost Web Mirror (127.0.0.1)
          </span>
          <span className={`pill ${webStatus.running ? 'pill--success' : 'pill--neutral'}`}>
            {webStatus.running ? `Running :${webStatus.port}` : 'Stopped'}
          </span>
        </div>

        <div className="field-grid" style={{ marginBottom: 8 }}>
          <div className="field">
            <label htmlFor="mirror-port">Preferred Port</label>
            <input
              id="mirror-port"
              type="number"
              className="input num"
              value={draftSettings.webMirror.port}
              onChange={(e) =>
                setDraftSettings((s) => ({
                  ...s,
                  webMirror: { ...s.webMirror, port: Number(e.target.value) || 3847 },
                }))
              }
            />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draftSettings.webMirror.autoStart}
                onChange={(e) =>
                  setDraftSettings((s) => ({
                    ...s,
                    webMirror: { ...s.webMirror, autoStart: e.target.checked },
                  }))
                }
              />
              Auto-start on plugin boot
            </label>
          </div>
        </div>

        {transport.mode === 'mcp' && (
          <div className="row-wrap">
            {!webStatus.running ? (
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={() => void handleWebMirrorToggle('start')}
              >
                Start Web Mirror
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    webStatus.sidebarUrl && void transport.openExternalUrl(webStatus.sidebarUrl)
                  }
                >
                  Open Sidebar ↗
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => webStatus.url && void transport.openExternalUrl(webStatus.url)}
                >
                  Open Full ↗
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => void handleWebMirrorToggle('stop')}
                >
                  Stop
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Model Pricing Table */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 4 }}>
          <span className="card-title" style={{ margin: 0 }}>
            Model Pricing ($ / 1M tokens)
          </span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void handleResetPricing()}
            disabled={saving}
          >
            Reset Defaults
          </button>
        </div>
        <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
          Defaults based on Gemini API (ai.google.dev) &amp; Anthropic/OpenAI pricing (Dec 2026). Click Reset Defaults if upgrading from older saved rates.
        </div>

        <div className="table-wrap" style={{ marginBottom: 10 }}>
          <table className="orbit-table">
            <thead>
              <tr>
                <th>Pattern / ID</th>
                <th>Label</th>
                <th>In</th>
                <th>Cache</th>
                <th>Out</th>
              </tr>
            </thead>
            <tbody>
              {draftPricing.models.map((m, idx) => (
                <tr key={m.id}>
                  <td className="mono" style={{ fontSize: 11 }}>
                    {m.id}
                  </td>
                  <td>
                    <input
                      type="text"
                      className="input"
                      style={{ height: 24, width: 120 }}
                      value={m.displayName}
                      onChange={(e) => updateModelField(idx, 'displayName', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      className="input num"
                      style={{ height: 24, width: 62 }}
                      value={m.inputPer1M}
                      onChange={(e) => updateModelField(idx, 'inputPer1M', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.001"
                      className="input num"
                      style={{ height: 24, width: 62 }}
                      value={m.cacheReadPer1M}
                      onChange={(e) => updateModelField(idx, 'cacheReadPer1M', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.1"
                      className="input num"
                      style={{ height: 24, width: 62 }}
                      value={m.outputPer1M}
                      onChange={(e) => updateModelField(idx, 'outputPer1M', e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="row-wrap" style={{ marginBottom: 8 }}>
          <input
            type="text"
            className="input mono"
            placeholder="Model slug / glob (e.g. gemini-5-*)"
            value={newModelId}
            onChange={(e) => setNewModelId(e.target.value)}
            style={{ flex: '1 1 150px', height: 26 }}
          />
          <input
            type="text"
            className="input"
            placeholder="Display Name"
            value={newDisplayName}
            onChange={(e) => setNewDisplayName(e.target.value)}
            style={{ flex: '1 1 110px', height: 26 }}
          />
          <input
            type="number"
            step="0.01"
            className="input num"
            title="Input $/1M"
            value={newInputRate}
            onChange={(e) => setNewInputRate(e.target.value)}
            style={{ width: 60, height: 26 }}
          />
          <input
            type="number"
            step="0.001"
            className="input num"
            title="Cache $/1M"
            value={newCacheRate}
            onChange={(e) => setNewCacheRate(e.target.value)}
            style={{ width: 60, height: 26 }}
          />
          <input
            type="number"
            step="0.1"
            className="input num"
            title="Output $/1M"
            value={newOutputRate}
            onChange={(e) => setNewOutputRate(e.target.value)}
            style={{ width: 60, height: 26 }}
          />
          <button type="button" className="btn btn--sm" onClick={handleAddModel}>
            + Add
          </button>
        </div>
      </div>

      {/* Manual Update Checker (Offline-first) */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 6 }}>
          <div>
            <span className="card-title" style={{ margin: 0 }}>
              Updates (Offline-First)
            </span>
            <div className="muted num" style={{ fontSize: 11 }}>
              Current version: v0.1.0 (only checks GitHub when clicked)
            </div>
          </div>
          <button
            type="button"
            className="btn btn--sm"
            disabled={checkingUpdates}
            onClick={() => void handleCheckUpdates()}
          >
            {checkingUpdates ? 'Checking...' : 'Check for Updates'}
          </button>
        </div>

        {updateResult && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            <div className={`banner ${updateResult.updateAvailable ? '' : 'banner--info'}`}>
              {updateResult.note ||
                (updateResult.updateAvailable
                  ? `Update available: ${updateResult.latestVersion}`
                  : 'Up to date')}
            </div>
            <div className="row-between" style={{ gap: 6 }}>
              <code className="code-block" style={{ flex: 1 }}>
                {updateResult.updateCommands.agyCli}
              </code>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void handleCopyCommand(updateResult.updateCommands.agyCli)}
              >
                Copy
              </button>
            </div>
            <div className="row-between" style={{ gap: 6 }}>
              <code className="code-block" style={{ flex: 1 }}>
                {updateResult.updateCommands.windowsPs}
              </code>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void handleCopyCommand(updateResult.updateCommands.windowsPs)}
              >
                Copy PS
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="row-between">
        <span className="muted" style={{ fontSize: 11 }}>
          Saved locally on this device
        </span>
        <button
          type="button"
          className="btn btn--primary"
          disabled={saving}
          onClick={() => void handleSaveAll()}
        >
          {saving ? 'Saving...' : 'Save Settings & Pricing'}
        </button>
      </div>
    </div>
  );
};
