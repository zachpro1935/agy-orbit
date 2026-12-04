import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface LocalAnnotation {
  title?: string;
  archived?: boolean;
  planExecute?: boolean;
  lastUserViewMs?: number;
}

/**
 * Decodes protobuf text-format string literals, including UTF-8 octal byte sequences
 * (e.g. \303\240 -> "à") and standard escapes (\", \\, \n, \t, \r).
 */
export function decodeProtobufTextString(rawLiteral: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < rawLiteral.length; i += 1) {
    const ch = rawLiteral[i];
    if (ch === '\\' && i + 1 < rawLiteral.length) {
      const next = rawLiteral[i + 1];
      if (/[0-7]/.test(next)) {
        const octMatch = rawLiteral.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
        if (octMatch) {
          bytes.push(Number.parseInt(octMatch[0], 8) & 0xff);
          i += octMatch[0].length;
          continue;
        }
      }
      if (next === 'n') {
        bytes.push(10);
        i += 1;
        continue;
      }
      if (next === 'r') {
        bytes.push(13);
        i += 1;
        continue;
      }
      if (next === 't') {
        bytes.push(9);
        i += 1;
        continue;
      }
      if (next === '"' || next === "'" || next === '\\') {
        const buf = Buffer.from(next, 'utf8');
        for (const b of buf) bytes.push(b);
        i += 1;
        continue;
      }
    }
    const buf = Buffer.from(ch, 'utf8');
    for (const b of buf) bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}

export function parseAnnotationPbtxt(raw: string): LocalAnnotation {
  const result: LocalAnnotation = {};

  // Match title:"..." respecting escaped characters
  const titleMatch = raw.match(/\btitle\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (titleMatch && titleMatch[1] !== undefined) {
    const decoded = decodeProtobufTextString(titleMatch[1]).trim();
    if (decoded) result.title = decoded;
  }

  if (/\barchived\s*:\s*true\b/.test(raw)) {
    result.archived = true;
  }
  if (/\bplan_execute\s*:\s*true\b/.test(raw)) {
    result.planExecute = true;
  }

  const viewMatch = raw.match(/\blast_user_view_time\s*:\s*\{[^}]*\bseconds\s*:\s*(\d+)/);
  if (viewMatch && viewMatch[1]) {
    const secs = Number(viewMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      result.lastUserViewMs = secs * 1000;
    }
  }

  return result;
}

export function resolveAnnotationsDir(): string {
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity');
  return path.join(appDataDir, 'annotations');
}

export class AnnotationsReader {
  private readonly cache = new Map<string, { mtimeMs: number; data: LocalAnnotation }>();

  constructor(private readonly annotationsDirProvider: () => string = resolveAnnotationsDir) {}

  async read(conversationId: string): Promise<LocalAnnotation | null> {
    if (!conversationId) return null;
    const filePath = path.join(this.annotationsDirProvider(), `${conversationId}.pbtxt`);
    try {
      const stat = await fs.stat(filePath);
      const cached = this.cache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        return cached.data;
      }
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = parseAnnotationPbtxt(raw);
      this.cache.set(filePath, { mtimeMs: stat.mtimeMs, data: parsed });
      return parsed;
    } catch {
      return null;
    }
  }
}
