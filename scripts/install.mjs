import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-orbit');

const requiredFiles = [
  'plugin.json',
  'mcp_config.json',
  'assets/logo.svg',
  'dist/server.mjs',
  'dist/web.mjs',
  'dist/ui.html',
];

for (const rel of requiredFiles) {
  const src = path.join(rootDir, rel);
  try {
    await fs.access(src);
  } catch {
    console.error(`[install] Missing required file: ${src}. Run "npm run build" first.`);
    process.exit(1);
  }
}

await fs.mkdir(path.join(pluginDir, 'assets'), { recursive: true });
await fs.mkdir(path.join(pluginDir, 'dist'), { recursive: true });

for (const rel of requiredFiles) {
  await fs.copyFile(path.join(rootDir, rel), path.join(pluginDir, rel));
}

console.log(`[install] Installed agy-orbit to ${pluginDir}`);
console.log('[install] Enable or verify under Customizations -> Plugins -> Agy Orbit.');
console.log('[install] User settings and pricing in ${PLUGIN_DATA} are preserved.');
