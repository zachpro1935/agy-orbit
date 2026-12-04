import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-orbit');

const toPosix = (p) => p.replace(/\\/g, '/');

await fs.mkdir(path.join(pluginDir, 'assets'), { recursive: true });

await fs.copyFile(path.join(rootDir, 'plugin.json'), path.join(pluginDir, 'plugin.json'));
await fs.copyFile(path.join(rootDir, 'assets', 'logo.svg'), path.join(pluginDir, 'assets', 'logo.svg'));

const devMcpConfig = {
  mcpServers: {
    orbit: {
      command: 'node',
      args: [
        toPosix(path.join(rootDir, 'dist', 'server.mjs')),
        '--data-dir=${PLUGIN_DATA}',
      ],
      env: {
        ORBIT_APP_HTML: toPosix(path.join(rootDir, 'dist', 'ui.html')),
      },
    },
  },
};

await fs.writeFile(
  path.join(pluginDir, 'mcp_config.json'),
  JSON.stringify(devMcpConfig, null, 2) + '\n',
  'utf8',
);

console.log(`[link:dev] Linked dev plugin to ${pluginDir}`);
console.log(`[link:dev] Server: ${toPosix(path.join(rootDir, 'dist', 'server.mjs'))}`);
console.log(`[link:dev] UI HTML: ${toPosix(path.join(rootDir, 'dist', 'ui.html'))}`);
console.log('[link:dev] Note: User data in ${PLUGIN_DATA} is managed by Antigravity and preserved across updates.');
