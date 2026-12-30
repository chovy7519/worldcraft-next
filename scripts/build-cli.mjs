/**
 * Bundles `src/cli/main.ts` -> `dist-cli/worldcraft.mjs` using Vite's bundled `esbuild`
 * so `node bin/worldcraft.mjs` runs fast in plain Node >= 18 with zero runtime TS transpilation.
 */
import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const outDir = resolve(repoRoot, 'dist-cli');

rmSync(outDir, { recursive: true, force: true });

await build({
  entryPoints: {
    worldcraft: resolve(repoRoot, 'src', 'cli', 'main.ts'),
  },
  outdir: outDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
});
