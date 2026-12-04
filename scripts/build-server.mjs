import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

await fs.mkdir(distDir, { recursive: true });

const banner = {
  js: `import { createRequire as __orbitCreateRequire } from 'node:module'; const require = __orbitCreateRequire(import.meta.url);`,
};

await Promise.all([
  build({
    entryPoints: [path.join(rootDir, 'src/server/index.ts')],
    outfile: path.join(distDir, 'server.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    sourcemap: false,
    minify: false,
    banner,
  }),
  build({
    entryPoints: [path.join(rootDir, 'src/web/cli.ts')],
    outfile: path.join(distDir, 'web.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    sourcemap: false,
    minify: false,
    banner,
  }),
]);

console.error('[build-server] Built dist/server.mjs and dist/web.mjs');
