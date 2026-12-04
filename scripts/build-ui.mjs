import { build as viteBuild } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

await viteBuild({
  configFile: path.join(rootDir, 'vite.config.ts'),
});

const builtIndex = path.join(distDir, 'index.html');
const targetHtml = path.join(distDir, 'ui.html');

try {
  await fs.access(builtIndex);
  await fs.rename(builtIndex, targetHtml);
} catch {
  // Check if ui.html already exists
  await fs.access(targetHtml);
}

const stat = await fs.stat(targetHtml);
console.error(`[build-ui] Built dist/ui.html (${(stat.size / 1024).toFixed(1)} KB)`);
