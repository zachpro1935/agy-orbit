import type { ExportFormat, SessionDetail } from './types.js';

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportSessionCsv(detail: SessionDetail): string {
  const headers = [
    'step_index',
    'timestamp',
    'model',
    'is_estimated',
    'new_input_tokens',
    'cache_read_tokens',
    'output_tokens',
    'total_context_tokens',
    'delta_context',
    'cache_hit_pct',
    'tools_called',
    'new_input_usd',
    'cache_read_usd',
    'output_usd',
    'total_usd',
    'cache_savings_usd',
    'total_vnd',
  ];

  const rows = detail.steps.map((step) => [
    step.stepIndex,
    step.createdAt,
    step.model,
    step.isEstimated,
    step.newInputTokens,
    step.cacheReadTokens,
    step.outputTokens,
    step.totalContextTokens,
    step.deltaContext,
    (step.cacheHitRate * 100).toFixed(2),
    step.toolCalls.map((t) => t.name).join('|'),
    step.cost.newInputUsd.toFixed(6),
    step.cost.cacheReadUsd.toFixed(6),
    step.cost.outputUsd.toFixed(6),
    step.cost.totalUsd.toFixed(6),
    step.cost.cacheSavingsUsd.toFixed(6),
    Math.round(step.cost.totalVnd),
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\r\n') + '\r\n';
}

export function exportSessionJson(detail: SessionDetail): string {
  return JSON.stringify(detail, null, 2) + '\n';
}

export function formatSessionExport(
  detail: SessionDetail,
  format: ExportFormat,
): { filename: string; mimeType: string; content: string } {
  const slug = detail.summary.conversationId.slice(0, 12);
  if (format === 'csv') {
    return {
      filename: `agy-orbit-${slug}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: exportSessionCsv(detail),
    };
  }
  return {
    filename: `agy-orbit-${slug}.json`,
    mimeType: 'application/json; charset=utf-8',
    content: exportSessionJson(detail),
  };
}
