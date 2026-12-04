import type { HandoffContext, HandoffPayload, SessionDetail } from './types.js';

function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function buildHandoffPayload(
  detail: SessionDetail,
  ctx: HandoffContext,
): HandoffPayload {
  const s = detail.summary;
  const goalText = ctx.firstUserRequest || s.title || `Continue conversation ${s.conversationId}`;
  const latestReq =
    ctx.latestUserRequest && ctx.latestUserRequest !== ctx.firstUserRequest
      ? ctx.latestUserRequest
      : '';

  const lines: string[] = [
    `# Session Handoff — ${s.title}`,
    '',
    `**Previous Session:** \`${s.conversationId}\` (Optimum ${detail.optimum.score}/100 · ${detail.optimum.label}, Context ${fmtTok(s.currentContextTokens)} / ${fmtTok(detail.optimum.effectiveContextLimit)}, Cost $${s.totalCostUsd.toFixed(4)})`,
    '',
    '## Original Goal',
    goalText,
  ];

  if (latestReq) {
    lines.push('', '## Latest User Request', latestReq);
  }

  if (ctx.touchedFiles.length > 0) {
    lines.push('', '## Key Files Touched / Inspected');
    for (const f of ctx.touchedFiles.slice(0, 15)) {
      lines.push(`- \`${f}\``);
    }
  }

  if (ctx.recentCommands.length > 0) {
    lines.push('', '## Recent Commands Executed');
    for (const cmd of ctx.recentCommands.slice(-6)) {
      lines.push(`- \`${cmd}\``);
    }
  }

  if (ctx.lastAssistantExcerpt) {
    lines.push('', '## Last Progress Note', ctx.lastAssistantExcerpt);
  }

  if (ctx.lastError) {
    lines.push('', '## Last Observed Error', `\`${ctx.lastError}\``);
  }

  lines.push(
    '',
    '## Next Step',
    'Review the touched files above, verify current workspace state if needed, and continue from the latest request cleanly.',
  );

  const summarizeRequestPrompt =
    'Please write a concise Markdown handoff summary of this session so I can continue in a fresh conversation: include (1) main goal & settled decisions, (2) files created or modified, (3) verification/test status so far, and (4) the exact next step.';

  return {
    conversationId: s.conversationId,
    title: s.title,
    freshSessionPrompt: lines.join('\n'),
    summarizeRequestPrompt,
    stats: {
      optimumScore: detail.optimum.score,
      optimumLabel: detail.optimum.label,
      currentContextTokens: s.currentContextTokens,
      effectiveContextLimit: detail.optimum.effectiveContextLimit,
      totalCostUsd: s.totalCostUsd,
      totalCostVnd: s.totalCostVnd,
      touchedFilesCount: ctx.touchedFiles.length,
      commandsCount: ctx.recentCommands.length,
    },
  };
}
