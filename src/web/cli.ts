import { resolveDataDir } from '../core/paths.js';
import { OrbitService } from '../core/service.js';
import { WebMirrorServer } from './httpServer.js';

function parsePortArg(argv: string[]): number | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--port=')) {
      const val = Number(arg.slice('--port='.length));
      if (Number.isInteger(val) && val >= 0 && val <= 65535) return val;
    } else if (arg === '--port' && argv[i + 1]) {
      const val = Number(argv[i + 1]);
      if (Number.isInteger(val) && val >= 0 && val <= 65535) return val;
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  const dataDir = resolveDataDir(process.argv);
  const orbitService = new OrbitService(dataDir);
  const settings = await orbitService.getSettings();
  const preferredPort = parsePortArg(process.argv) ?? settings.webMirror.port;

  const webMirror = new WebMirrorServer(orbitService, '0.1.0');
  const status = await webMirror.start(preferredPort);

  console.error(`[agy-orbit web] Listening on ${status.url}`);
  console.error(`[agy-orbit web] Sidebar mode: ${status.sidebarUrl}`);
  console.error(`[agy-orbit web] Data dir: ${dataDir}`);

  const shutdown = async () => {
    await webMirror.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[agy-orbit web] Fatal error:', err);
  process.exit(1);
});
