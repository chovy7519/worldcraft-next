/**
 * Deterministic stateless spatial hashing & local PRNG streams.
 *
 * Uses FNV-1a 32-bit hashing with finalizer avalanche over (seed, salt, ...keys)
 * so editing one district or adding a property never shifts unrelated random draws.
 */

/** FNV-1a 32-bit hash over an arbitrary tuple of string/number keys. */
export function hash32(parts: ReadonlyArray<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    // Delimiter prevents [1, 23] colliding with [12, 3]
    h ^= 0x2f;
    h = Math.imul(h, 0x01000193);
  }
  // Final avalanche mix
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic uniform sample in [0, 1). */
export function sample(seed: number, salt: string, ...keys: Array<string | number>): number {
  return hash32([seed, salt, ...keys]) / 0x1_0000_0000;
}

/** Deterministic uniform sample in [min, max). */
export function sampleRange(
  seed: number,
  salt: string,
  min: number,
  max: number,
  ...keys: Array<string | number>
): number {
  return min + sample(seed, salt, ...keys) * (max - min);
}

/** Local Mulberry32 stream seeded by (seed, salt, ...keys); never shares state across entities. */
export function stream(seed: number, salt: string, ...keys: Array<string | number>): () => number {
  let state = hash32([seed, salt, ...keys]);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

/** Stable 8-char uppercase hex fingerprint for any JSON-serializable structure. */
export function fingerprintOf(value: unknown): string {
  const canonical = canonicalize(value);
  return hash32([canonical]).toString(16).padStart(8, '0').toUpperCase();
}

/** Canonical deterministic serialization (sorted object keys, 4-decimal float rounding). */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return String(Math.round(value * 10000) / 10000);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`)
      .join(',')}}`;
  }
  return 'null';
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
