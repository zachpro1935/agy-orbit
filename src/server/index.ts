import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveDataDir } from '../core/paths.js';
import { OrbitService } from '../core/service.js';
import { WebMirrorServer } from '../web/httpServer.js';
import { registerOrbitServer } from './tools.js';

async function main(): Promise<void> {
  const dataDir = resolveDataDir(process.argv);
  const orbitService = new OrbitService(dataDir);
  const webMirror = new WebMirrorServer(orbitService, '0.1.0');

  const settings = await orbitService.getSettings();
  if (settings.webMirror.autoStart) {
    try {
      const status = await webMirror.start(settings.webMirror.port);
      console.error(`[agy-orbit] Web mirror auto-started on ${status.url}`);
    } catch (err) {
      console.error(
        `[agy-orbit] Web mirror autoStart failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const server = new McpServer({
    name: 'agy-orbit',
    version: '0.1.0',
  });

  registerOrbitServer(server, orbitService, webMirror);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const cleanup = async () => {
    await webMirror.stop().catch(() => {});
    await server.close().catch(() => {});
    process.exit(0);
  };

  process.stdin.on('end', () => void cleanup());
  process.on('SIGINT', () => void cleanup());
  process.on('SIGTERM', () => void cleanup());
}

main().catch((err) => {
  console.error('[agy-orbit] MCP server fatal error:', err);
  process.exit(1);
});
