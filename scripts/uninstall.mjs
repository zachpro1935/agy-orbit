import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const keepData = process.argv.includes('--keep-data');
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-orbit');
const dataDir = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-orbit');

await fs.rm(pluginDir, { recursive: true, force: true });
console.log(`[uninstall] Removed plugin directory: ${pluginDir}`);

if (!keepData) {
  console.log(`[uninstall] Note: Antigravity-managed \${PLUGIN_DATA} (e.g. ${dataDir}) was left intact unless removed manually; pass --keep-data to silence this reminder.`);
} else {
  console.log(`[uninstall] Preserved user data (--keep-data).`);
}
