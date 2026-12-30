/**
 * Lightweight, zero-dependency CLI argument parser tailored for agent-first commands.
 * Distinguishes boolean flags from value flags so positional arguments are never swallowed.
 */

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
  errors: string[];
}

export interface ArgSchema {
  booleans: ReadonlySet<string>;
  values: ReadonlySet<string>;
  aliases?: Readonly<Record<string, string>>;
}

export function parseArgv(argv: ReadonlyArray<string>, schema: ArgSchema): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const errors: string[] = [];
  let stopFlags = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];

    if (stopFlags) {
      positionals.push(token);
      continue;
    }

    if (token === '--') {
      stopFlags = true;
      continue;
    }

    if (token.startsWith('--') && token.length > 2) {
      const eqIdx = token.indexOf('=');
      const rawName = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
      const name = schema.aliases?.[rawName] ?? rawName;

      if (schema.booleans.has(name)) {
        if (eqIdx >= 0) {
          const val = token.slice(eqIdx + 1).toLowerCase();
          if (val === 'true' || val === '1') flags[name] = true;
          else if (val === 'false' || val === '0') flags[name] = false;
          else errors.push(`Flag --${rawName} does not take value "${token.slice(eqIdx + 1)}"`);
        } else {
          flags[name] = true;
        }
        continue;
      }

      if (schema.values.has(name)) {
        if (eqIdx >= 0) {
          flags[name] = token.slice(eqIdx + 1);
        } else if (i + 1 < argv.length) {
          i += 1;
          flags[name] = argv[i];
        } else {
          errors.push(`Missing value for flag --${rawName}`);
        }
        continue;
      }

      errors.push(`Unknown flag: --${rawName}`);
      continue;
    }

    if (token.startsWith('-') && token.length === 2 && !/^-\d$/.test(token)) {
      const shortKey = token.slice(1);
      const mapped = schema.aliases?.[shortKey];
      if (!mapped) {
        errors.push(`Unknown flag: ${token}`);
        continue;
      }
      if (schema.booleans.has(mapped)) {
        flags[mapped] = true;
      } else if (schema.values.has(mapped)) {
        if (i + 1 < argv.length) {
          i += 1;
          flags[mapped] = argv[i];
        } else {
          errors.push(`Missing value for flag ${token}`);
        }
      }
      continue;
    }

    positionals.push(token);
  }

  return { positionals, flags, errors };
}

export function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

export function getBoolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true;
}
