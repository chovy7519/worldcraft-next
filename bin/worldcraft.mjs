#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const binDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(binDir, '..');
const bundlePath = resolve(repoRoot, 'dist-cli', 'worldcraft.mjs');

if (!existsSync(bundlePath)) {
  console.error(
    `[worldcraft] CLI bundle not found at "${bundlePath}".\n` +
      `Build it first with:\n  cd "${repoRoot}" && npm run build:cli`,
  );
  process.exit(1);
}

await import(pathToFileURL(bundlePath).href);
