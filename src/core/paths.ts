import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OrbitSettings, SessionSourceKind } from './types.js';

export interface ScanRoot {
  rootDir: string;
  source: SessionSourceKind;
}

export function resolveDataDir(argv: string[] = process.argv): string {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value) return path.resolve(value);
    }
  }
  const envDir = process.env.ORBIT_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);

  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity');
  return path.join(appDataDir, 'plugin_data', 'agy-orbit');
}

export function resolveScanRoots(settings: OrbitSettings): ScanRoot[] {
  const home = os.homedir();
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || path.join(home, '.gemini', 'antigravity');

  const candidates: ScanRoot[] = [
    { rootDir: path.join(appDataDir, 'brain'), source: 'desktop' },
    { rootDir: path.join(home, '.gemini', 'antigravity-cli', 'brain'), source: 'cli' },
  ];

  for (const extra of settings.extraScanRoots) {
    const trimmed = extra.trim();
    if (trimmed) {
      candidates.push({ rootDir: path.resolve(trimmed), source: 'custom' });
    }
  }

  const seen = new Set<string>();
  const unique: ScanRoot[] = [];
  for (const item of candidates) {
    const normalized = path.normalize(item.rootDir).toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(item);
    }
  }
  return unique;
}

export function getTranscriptPath(brainRoot: string, conversationId: string): string {
  return path.join(brainRoot, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}
