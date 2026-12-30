/**
 * Pure deterministic 2D polygon geometry kernel (XZ ground plane).
 *
 * Coordinate convention: X = East(+), Z = South(+), Y = Up (handled in 2.5D layers).
 * Polygon rings are ordered vertex arrays without duplicating the closing vertex.
 */

export const GEO_EPS = 1e-6;
const AREA_EPS = 1e-4;

export interface Vec2 {
  x: number;
  z: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Simple closed polygon ring (may be concave; first vertex is not repeated at end). */
export type Polygon = Vec2[];

/** Polygon outer ring with zero or more interior hole rings. */
export interface PolygonWithHoles {
  outer: Polygon;
  holes: Polygon[];
}

export const v = (x: number, z: number): Vec2 => ({ x, z });
export const add = (a: Vec2, b: Vec2): Vec2 => v(a.x + b.x, a.z + b.z);
export const sub = (a: Vec2, b: Vec2): Vec2 => v(a.x - b.x, a.z - b.z);
export const scale = (a: Vec2, s: number): Vec2 => v(a.x * s, a.z * s);
export const cross = (ax: number, az: number, bx: number, bz: number): number => ax * bz - az * bx;
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.z * b.z;
export const len = (a: Vec2): number => Math.hypot(a.x, a.z);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

export function normalize(a: Vec2): Vec2 {
  const l = len(a);
  return l < GEO_EPS ? v(0, 0) : v(a.x / l, a.z / l);
}

/** 90-degree perpendicular vector (-z, x). */
export function perpLeft(a: Vec2): Vec2 {
  return v(-a.z, a.x);
}

export function lerpV(a: Vec2, b: Vec2, t: number): Vec2 {
  return v(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
}

export function signedArea(p: ReadonlyArray<Vec2>): number {
  if (p.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

export const polygonArea = (p: ReadonlyArray<Vec2>): number => Math.abs(signedArea(p));

export function ensureCCW(p: ReadonlyArray<Vec2>): Polygon {
  return signedArea(p) >= 0 ? p.slice() : [...p].reverse();
}

export function centroid(p: ReadonlyArray<Vec2>): Vec2 {
  const a = signedArea(p);
  if (Math.abs(a) < AREA_EPS) {
    return v(
      p.reduce((s, q) => s + q.x, 0) / Math.max(1, p.length),
      p.reduce((s, q) => s + q.z, 0) / Math.max(1, p.length),
    );
  }
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i];
    const r = p[(i + 1) % p.length];
    const f = q.x * r.z - r.x * q.z;
    cx += (q.x + r.x) * f;
    cz += (q.z + r.z) * f;
  }
  return v(cx / (6 * a), cz / (6 * a));
}

export function boundsOf(p: ReadonlyArray<Vec2>): Bounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const q of p) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.z < minZ) minZ = q.z;
    if (q.z > maxZ) maxZ = q.z;
  }
  if (p.length === 0) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return { minX, maxX, minZ, maxZ };
}

export function boundsOverlap(a: Bounds, b: Bounds, pad = 0): boolean {
  return !(
    a.maxX + pad < b.minX ||
    b.maxX + pad < a.minX ||
    a.maxZ + pad < b.minZ ||
    b.maxZ + pad < a.minZ
  );
}

/** Shortest Euclidean distance from point (px, pz) to segment a->b. */
export function distanceToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  if (l2 < GEO_EPS) return Math.hypot(px - a.x, pz - a.z);
  let t = ((px - a.x) * dx + (pz - a.z) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (a.x + t * dx), pz - (a.z + t * dz));
}

/** Minimum distance from point (x, z) to any polygon boundary edge. */
export function distanceToEdges(p: ReadonlyArray<Vec2>, x: number, z: number): number {
  let m = Infinity;
  for (let i = 0; i < p.length; i++) {
    m = Math.min(m, distanceToSegment(x, z, p[i], p[(i + 1) % p.length]));
  }
  return m;
}

/** Ray-casting point-in-polygon check; boundary within eps counts as inside. */
export function pointInPolygon(p: ReadonlyArray<Vec2>, x: number, z: number, eps = GEO_EPS): boolean {
  if (p.length < 3) return false;
  if (eps >= 0) {
    for (let i = 0; i < p.length; i++) {
      if (distanceToSegment(x, z, p[i], p[(i + 1) % p.length]) <= eps) return true;
    }
  }
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i];
    const b = p[j];
    if ((a.z > z) !== (b.z > z)) {
      const t = (z - a.z) / (b.z - a.z);
      if (x < a.x + t * (b.x - a.x)) inside = !inside;
    }
  }
  return inside;
}

/** Point-in-polygon check supporting interior holes. */
export function pointInPolygonWithHoles(shape: PolygonWithHoles, x: number, z: number): boolean {
  if (!pointInPolygon(shape.outer, x, z)) return false;
  for (const hole of shape.holes) {
    if (pointInPolygon(hole, x, z, -GEO_EPS)) return false;
  }
  return true;
}

/** Strict interior intersection test (shared endpoints or collinear overlaps return false). */
export function segmentsProperlyIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(b.x - a.x, b.z - a.z, c.x - a.x, c.z - a.z);
  const d2 = cross(b.x - a.x, b.z - a.z, d.x - a.x, d.z - a.z);
  const d3 = cross(d.x - c.x, d.z - c.z, a.x - c.x, a.z - c.z);
  const d4 = cross(d.x - c.x, d.z - c.z, b.x - c.x, b.z - c.z);
  return (
    ((d1 > GEO_EPS && d2 < -GEO_EPS) || (d1 < -GEO_EPS && d2 > GEO_EPS)) &&
    ((d3 > GEO_EPS && d4 < -GEO_EPS) || (d3 < -GEO_EPS && d4 > GEO_EPS))
  );
}

/** Verifies non-degenerate area and zero self-intersections between non-adjacent edges. */
export function isSimple(p: ReadonlyArray<Vec2>): boolean {
  const n = p.length;
  if (n < 3 || polygonArea(p) < AREA_EPS) return false;
  for (let i = 0; i < n; i++) {
    if (dist(p[i], p[(i + 1) % n]) < GEO_EPS) return false;
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      if (segmentsProperlyIntersect(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return false;
    }
  }
  return true;
}

/** Sutherland-Hodgman half-plane clip: keeps region where nx*x + nz*z + c >= 0. */
export function clipHalfPlane(p: ReadonlyArray<Vec2>, nx: number, nz: number, c: number): Polygon {
  if (p.length === 0) return [];
  const out: Polygon = [];
  const side = (q: Vec2) => nx * q.x + nz * q.z + c;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const sa = side(a);
    const sb = side(b);
    const ina = sa >= -GEO_EPS;
    const inb = sb >= -GEO_EPS;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = sa / (sa - sb);
      out.push(lerpV(a, b, t));
    }
  }
  return dedupe(out);
}

/** Removes duplicate consecutive vertices, zero-area hairpin spikes, and redundant collinear points. */
export function dedupe(p: ReadonlyArray<Vec2>, eps = GEO_EPS): Polygon {
  let cur: Polygon = [];
  for (const q of p) {
    if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.z)) continue;
    if (cur.length === 0 || dist(cur[cur.length - 1], q) > eps) cur.push(q);
  }
  while (cur.length > 1 && dist(cur[0], cur[cur.length - 1]) <= eps) cur.pop();

  // Iteratively collapse zero-area spikes (A -> B -> A) and collinear intermediate vertices
  let changed = true;
  let guard = 0;
  while (changed && cur.length >= 3 && guard++ < 8) {
    changed = false;
    const next: Polygon = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[(i - 1 + cur.length) % cur.length];
      const b = cur[i];
      const c = cur[(i + 1) % cur.length];
      // Zero-area hairpin spike A -> B -> A
      if (dist(a, c) <= eps * 10) {
        changed = true;
        continue;
      }
      // Redundant collinear vertex along A -> B -> C
      if (
        Math.abs(cross(b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z)) < eps * 100 &&
        dot(sub(b, a), sub(c, b)) > 0
      ) {
        changed = true;
        continue;
      }
      next.push(b);
    }
    // Re-collapse consecutive duplicates created by spike removal
    const compact: Polygon = [];
    for (const q of next) {
      if (compact.length === 0 || dist(compact[compact.length - 1], q) > eps) compact.push(q);
    }
    while (compact.length > 1 && dist(compact[0], compact[compact.length - 1]) <= eps) compact.pop();
    cur = compact;
  }

  return cur.length >= 3 ? cur : [];
}

export function reverse(p: ReadonlyArray<Vec2>): Polygon {
  return [...p].reverse();
}

function lineIntersections(p: ReadonlyArray<Vec2>, A: Vec2, B: Vec2): number[] {
  const d = sub(B, A);
  const ts: number[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const e = sub(b, a);
    const den = cross(d.x, d.z, e.x, e.z);
    if (Math.abs(den) < GEO_EPS) continue;
    const t = cross(a.x - A.x, a.z - A.z, e.x, e.z) / den;
    const u = cross(a.x - A.x, a.z - A.z, d.x, d.z) / den;
    if (u >= -GEO_EPS && u <= 1 + GEO_EPS) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: number[] = [];
  for (const t of ts) {
    if (out.length === 0 || Math.abs(t - out[out.length - 1]) > 1e-5) out.push(t);
  }
  return out;
}

/** Longest interior chord of line A->B inside polygon p (works for concave polygons). */
export function clipSegmentInside(p: ReadonlyArray<Vec2>, A: Vec2, B: Vec2): [Vec2, Vec2] | null {
  const raw = [0, 1, ...lineIntersections(p, A, B)].sort((x, y) => x - y);
  const ts: number[] = [];
  for (const t of raw) {
    if (ts.length === 0 || Math.abs(t - ts[ts.length - 1]) > 1e-5) ts.push(t);
  }
  if (ts.length < 2) return null;
  let best: [Vec2, Vec2] | null = null;
  let bestLen = 0;
  let start: number | null = null;
  for (let i = 0; i < ts.length - 1; i++) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    if (t1 - t0 < 1e-5) continue;
    const mid = lerpV(A, B, (t0 + t1) / 2);
    if (pointInPolygon(p, mid.x, mid.z)) {
      if (start === null) start = t0;
      const span = t1 - start;
      if (span > bestLen) {
        bestLen = span;
        best = [lerpV(A, B, start), lerpV(A, B, t1)];
      }
    } else {
      start = null;
    }
  }
  return best;
}

function insertBoundaryPoint(p: ReadonlyArray<Vec2>, q: Vec2): { ring: Polygon; index: number; inserted: boolean } {
  let bestI = -1;
  let bestD = Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const e = sub(b, a);
    const l2 = dot(e, e);
    let t = l2 < GEO_EPS ? 0 : dot(sub(q, a), e) / l2;
    t = Math.max(0, Math.min(1, t));
    const d = dist(q, lerpV(a, b, t));
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  if (bestI < 0) return { ring: p.slice(), index: 0, inserted: false };
  if (dist(p[bestI], q) < 1e-4) return { ring: p.slice(), index: bestI, inserted: false };
  if (dist(p[(bestI + 1) % p.length], q) < 1e-4) {
    return { ring: p.slice(), index: (bestI + 1) % p.length, inserted: false };
  }
  const ring = p.slice();
  ring.splice(bestI + 1, 0, q);
  return { ring, index: bestI + 1, inserted: true };
}

/** Splits a (possibly concave) polygon along interior boundary-to-boundary chord A->B. */
export function splitByChord(p: ReadonlyArray<Vec2>, A: Vec2, B: Vec2): [Polygon, Polygon] | null {
  if (p.length < 3) return null;
  const first = insertBoundaryPoint(p, A);
  const second = insertBoundaryPoint(first.ring, B);
  const ring = second.ring;
  const iA = second.inserted && second.index <= first.index ? first.index + 1 : first.index;
  const iB = second.index;
  if (iA === iB || iA < 0 || iB < 0 || iA >= ring.length || iB >= ring.length) return null;
  const chain = (from: number, to: number): Polygon | null => {
    const out: Polygon = [];
    let i = from;
    let guard = 0;
    out.push(ring[i]);
    while (i !== to && guard++ <= ring.length) {
      i = (i + 1) % ring.length;
      out.push(ring[i]);
    }
    return i === to ? dedupe(out) : null;
  };
  const p1 = chain(iA, iB);
  const p2 = chain(iB, iA);
  if (!p1 || !p2 || p1.length < 3 || p2.length < 3) return null;
  if (!isSimple(p1) || !isSimple(p2)) return null;
  const a1 = polygonArea(p1);
  const a2 = polygonArea(p2);
  if (a1 < 1 || a2 < 1) return null;
  if (Math.abs(a1 + a2 - polygonArea(p)) > Math.max(0.5, polygonArea(p) * 0.005)) return null;
  return [p1, p2];
}

/** Splits a polygon using the infinite line passing through A and B. */
export function splitPolygonByLine(p: ReadonlyArray<Vec2>, A: Vec2, B: Vec2): [Polygon, Polygon] | null {
  const chord = clipSegmentInside(p, A, B);
  if (!chord || dist(chord[0], chord[1]) < 1) return null;
  return splitByChord(p, chord[0], chord[1]);
}

const keyOf = (q: Vec2): string => `${Math.round(q.x * 1000)},${Math.round(q.z * 1000)}`;

function alignBoundaryVertices(a: ReadonlyArray<Vec2>, b: ReadonlyArray<Vec2>): [Polygon, Polygon] {
  const insertOn = (p: ReadonlyArray<Vec2>, points: ReadonlyArray<Vec2>): Polygon => {
    const out = p.slice();
    for (const q of points) {
      for (let i = 0; i < out.length; i++) {
        const s = out[i];
        const e = out[(i + 1) % out.length];
        if (distanceToSegment(q.x, q.z, s, e) > 1e-3) continue;
        if (dist(q, s) < 1e-3 || dist(q, e) < 1e-3) break;
        out.splice(i + 1, 0, q);
        break;
      }
    }
    return dedupe(out);
  };
  return [insertOn(a, b), insertOn(b, a)];
}

/** Fast-path shared-edge merge for two adjacent simple polygons. */
export function mergePolygons(a: ReadonlyArray<Vec2>, b: ReadonlyArray<Vec2>): Polygon | null {
  const [alignedA, alignedB] = alignBoundaryVertices(a, b);
  type E = { from: Vec2; to: Vec2; key: string };
  const edges: E[] = [];
  const push = (p: Polygon) => {
    for (let i = 0; i < p.length; i++) {
      const from = p[i];
      const to = p[(i + 1) % p.length];
      if (dist(from, to) < GEO_EPS) continue;
      edges.push({ from, to, key: `${keyOf(from)}|${keyOf(to)}` });
    }
  };
  push(alignedA);
  push(alignedB);
  const reverseKey = (e: E) => `${keyOf(e.to)}|${keyOf(e.from)}`;
  const map = new Map<string, E[]>();
  for (const e of edges) {
    const list = map.get(e.key) ?? [];
    list.push(e);
    map.set(e.key, list);
  }
  const used = new Set<E>();
  const remaining: E[] = [];
  for (const e of edges) {
    if (used.has(e)) continue;
    const twin = (map.get(reverseKey(e)) ?? []).find((x) => !used.has(x));
    if (twin) {
      used.add(e);
      used.add(twin);
      continue;
    }
    remaining.push(e);
  }
  if (remaining.length < 3) return null;
  const start = remaining[0];
  const ring: Vec2[] = [start.from];
  let cur = start;
  const pool = new Set(remaining);
  pool.delete(start);
  while (pool.size > 0) {
    const target = keyOf(cur.to);
    let next: E | undefined;
    for (const e of pool) {
      if (keyOf(e.from) === target) {
        next = e;
        break;
      }
    }
    if (!next) return null;
    ring.push(next.from);
    cur = next;
    pool.delete(next);
    if (keyOf(cur.to) === keyOf(start.from) && pool.size === 0) break;
  }
  if (keyOf(cur.to) !== keyOf(start.from) || pool.size > 0) return null;
  const merged = dedupe(ring);
  if (!isSimple(merged)) return null;
  const expected = polygonArea(alignedA) + polygonArea(alignedB);
  if (Math.abs(polygonArea(merged) - expected) > Math.max(1, expected * 0.01)) return null;
  return merged;
}

/** Checks whether two polygons have positive area overlap (proper crossing or containment). */
export function polygonsOverlap(a: ReadonlyArray<Vec2>, b: ReadonlyArray<Vec2>): boolean {
  const ba = boundsOf(a);
  const bb = boundsOf(b);
  if (
    ba.maxX <= bb.minX + GEO_EPS ||
    bb.maxX <= ba.minX + GEO_EPS ||
    ba.maxZ <= bb.minZ + GEO_EPS ||
    bb.maxZ <= ba.minZ + GEO_EPS
  ) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsProperlyIntersect(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) {
        return true;
      }
    }
  }
  const ca = centroid(a);
  const cb = centroid(b);
  return (
    pointInPolygon(a, cb.x, cb.z, -GEO_EPS) ||
    pointInPolygon(b, ca.x, ca.z, -GEO_EPS)
  );
}

/** Moves the polygon vertex closest to `at` (within 0.5m) to `to`. */
export function moveVertex(p: ReadonlyArray<Vec2>, at: Vec2, to: Vec2): Polygon | null {
  let idx = -1;
  let best = Infinity;
  for (let i = 0; i < p.length; i++) {
    const d = dist(p[i], at);
    if (d < best) {
      best = d;
      idx = i;
    }
  }
  if (idx < 0 || best > 0.5) return null;
  const ring = p.map((q, i) => (i === idx ? v(to.x, to.z) : q));
  const clean = dedupe(ring);
  if (!isSimple(clean) || polygonArea(clean) < 1) return null;
  return clean;
}
