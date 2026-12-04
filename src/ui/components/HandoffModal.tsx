import React, { useEffect, useState } from 'react';
import type { HandoffPayload } from '../../core/types.js';
import type { OrbitTransport } from '../transport/types.js';
import { formatTokens, formatUsd } from '../utils/format.js';

interface HandoffModalProps {
  open: boolean;
  conversationId: string;
  transport: OrbitTransport;
  onClose: () => void;
}

export const HandoffModal: React.FC<HandoffModalProps> = ({
  open,
  conversationId,
  transport,
  onClose,
}) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [payload, setPayload] = useState<HandoffPayload | null>(null);
  const [freshPrompt, setFreshPrompt] = useState('');
  const [summarizePrompt, setSummarizePrompt] = useState('');
  const [promptTab, setPromptTab] = useState<'local' | 'summarize'>('local');
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'warn'; text: string } | null>(null);

  const canMessage = transport.getCapabilities().canMessage;

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setFeedback(null);
    void transport
      .getHandoff(conversationId)
      .then((res) => {
        if (!active || !res) return;
        setPayload(res);
        setFreshPrompt(res.freshSessionPrompt);
        setSummarizePrompt(res.summarizeRequestPrompt);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          kind: 'warn',
          text: `Failed to build handoff: ${err instanceof Error ? err.message : String(err)}`,
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, conversationId, transport]);

  if (!open) return null;

  const handleCopyPrompt = async () => {
    const text = promptTab === 'local' ? freshPrompt : summarizePrompt;
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ kind: 'info', text: 'Copied handoff prompt to clipboard.' });
    } catch {
      setFeedback({
        kind: 'warn',
        text: 'Clipboard blocked — select all in the text box and press Ctrl+C.',
      });
    }
  };

  const handleStartFresh = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await transport.startFreshSession(
        freshPrompt,
        payload ? `Continued: ${payload.title}`.slice(0, 64) : undefined,
      );
      if (res.ok) {
        setFeedback({
          kind: 'info',
          text: res.conversationId
            ? `Started fresh session (${res.conversationId.slice(0, 8)}...)`
            : 'Started fresh session with handoff context.',
        });
      } else {
        if (res.fallbackCopy) {
          try {
            await navigator.clipboard.writeText(freshPrompt);
            setFeedback({
              kind: 'warn',
              text: `${res.error || 'Could not launch directly'} — copied prompt to clipboard so you can paste into a new chat.`,
            });
          } catch {
            setFeedback({
              kind: 'warn',
              text: res.error || 'Could not launch directly — copy the prompt below manually.',
            });
          }
        } else {
          setFeedback({
            kind: 'warn',
            text: res.error || 'Failed to start fresh session.',
          });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAskSummarize = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await transport.askAgentToSummarize(summarizePrompt);
      if (res.ok) {
        setFeedback({
          kind: 'info',
          text: 'Sent summary request to the active conversation.',
        });
      } else {
        setFeedback({
          kind: 'warn',
          text: res.error || 'Unable to send summary request.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="orbit-modal-backdrop" role="dialog" aria-modal="true" aria-label="Smart Handoff">
      <div className="orbit-modal">
        <div className="row-between">
          <div>
            <strong style={{ fontSize: 13.5 }}>Smart Session Handoff</strong>
            {payload && (
              <div className="muted num" style={{ fontSize: 11 }}>
                Optimum {payload.stats.optimumScore}/100 ({payload.stats.optimumLabel}) ·{' '}
                {formatTokens(payload.stats.currentContextTokens)} ctx ·{' '}
                {formatUsd(payload.stats.totalCostUsd)} · {payload.stats.touchedFilesCount} files
              </div>
            )}
          </div>
          <button type="button" className="btn btn--sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${promptTab === 'local' ? 'tab-btn--active' : ''}`}
            onClick={() => setPromptTab('local')}
          >
            Local Handoff (0 extra tokens)
          </button>
          <button
            type="button"
            className={`tab-btn ${promptTab === 'summarize' ? 'tab-btn--active' : ''}`}
            onClick={() => setPromptTab('summarize')}
          >
            Ask Agent to Summarize (1 turn)
          </button>
        </div>

        {loading ? (
          <div className="muted" style={{ padding: 18, textAlign: 'center' }}>
            Extracting local transcript context...
          </div>
        ) : (
          <>
            <div className="muted" style={{ fontSize: 11 }}>
              {promptTab === 'local'
                ? 'Generated 100% locally from transcript.jsonl (0 extra LLM tokens). Edit freely before starting a fresh session or copying:'
                : 'Sends this request to the current conversation so the AI writes a deep handoff summary before you close this chat (uses 1 final turn):'}
            </div>

            <textarea
              className="orbit-textarea"
              value={promptTab === 'local' ? freshPrompt : summarizePrompt}
              onChange={(e) =>
                promptTab === 'local'
                  ? setFreshPrompt(e.target.value)
                  : setSummarizePrompt(e.target.value)
              }
            />
          </>
        )}

        {!canMessage && (
          <div className="muted" style={{ fontSize: 11 }}>
            Direct <strong>Ask Agent to Summarize</strong> is only available inside an active
            conversation&apos;s right Side Pane (<code>aux_pane</code>). In Global Overview or
            Browser view, copy the prompt below and paste it into your chat, or click{' '}
            <strong>Start Fresh Session</strong>.
          </div>
        )}

        {feedback && (
          <div className={`banner ${feedback.kind === 'info' ? 'banner--info' : ''}`}>
            {feedback.text}
          </div>
        )}

        <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className="btn"
            disabled={loading || submitting}
            onClick={() => void handleCopyPrompt()}
          >
            {promptTab === 'local' ? 'Copy Local Prompt' : 'Copy Summary Prompt'}
          </button>

          <div className="row-wrap">
            <button
              type="button"
              className="btn"
              disabled={loading || submitting || !canMessage}
              title={
                canMessage
                  ? 'Send summary prompt to current conversation (uses 1 final turn)'
                  : 'Only available inside Antigravity side pane (aux_pane)'
              }
              onClick={() => void handleAskSummarize()}
            >
              Ask Agent to Summarize
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={loading || submitting || !freshPrompt.trim()}
              onClick={() => void handleStartFresh()}
            >
              {submitting ? 'Working...' : 'Start Fresh Session'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
