/**
 * Executable entrypoint for bundled `dist-cli/worldcraft.mjs`.
 */
import { runCli } from './commands';

const exitCode = await runCli(process.argv.slice(2));
process.exitCode = exitCode;
