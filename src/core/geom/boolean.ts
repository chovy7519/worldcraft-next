/**
 * Robust 2D polygon boolean operations & corridor carving (powered by polygon-clipping).
 *
 * Key architectural rule for 2.5D non-grid cities:
 * Concave/curved blocks MUST be carved from topological faces via boolean corridor subtraction
 * (`subtractCorridors` + `bufferPolyline` / `bufferSegment`) — NEVER half-plane clipping, which
 * collapses or corrupts concave corners.
 */
import polygonClipping from 'polygon-clipping';
import {
  GEO_EPS,
  boundsOf,
  boundsOverlap,
  clipHalfPlane,
  dedupe,
  dist,
  isSimple,
  normalize,
  perpLeft,
  polygonArea,
  signedArea,
  sub,
  v,
  type Polygon,
  type PolygonWithHoles,
  type Vec2,
} from './polygon';

type PcRing = Array<[number, number]>;
type PcPolygon = PcRing[];
type PcMultiPolygon = PcPolygon[];
type PcGeom = PcPolygon | PcMultiPolygon;
type BoolOp = (geom: PcGeom, ...geoms: PcGeom[]) => PcMultiPolygon;

interface BoolApi {
  union: BoolOp;
  intersection: BoolOp;
  difference: BoolOp;
}

const rawApi = (
  (polygonClipping as unknown as { default?: BoolApi }).default ?? polygonClipping
) as unknown as BoolApi;
const { union, intersection, difference } = rawApi;

const AREA_EPS = 1e-4;
const q = (n: number): number => Math.round(n * 1e6) / 1e6;

function toRing(p: ReadonlyArray<Vec2>): PcRing {
  const ring: PcRing = p.map((pt) => [q(pt.x), q(pt.z)]);
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  return ring;
}

function isPolygonWithHoles(item: Polygon | PolygonWithHoles): item is PolygonWithHoles {
  return !Array.isArray(item);
}

function toGeom(item: Polygon | PolygonWithHoles): PcPolygon {
  if (isPolygonWithHoles(item)) {
    const rings: PcPolygon = [toRing(item.outer)];
    for (const hole of item.holes) {
      if (hole.length >= 3) rings.push(toRing(hole));
    }
    return rings;
  }
  return [toRing(item)];
}

export interface BooleanOptions {
  /** If true, polygons containing interior holes are kept in `polygons` (outer ring) and `shapes`. Default: true. */
  allowHoles?: boolean;
  /** Minimum valid polygon area in m^2. Default: 1e-4. */
  minArea?: number;
}

export interface BooleanResult {
  /** Outer rings of valid result polygons. */
  polygons: Polygon[];
  /** Full shapes preserving valid interior holes (e.g. courtyards or encircled plazas/ponds). */
  shapes: PolygonWithHoles[];
  /** Diagnostics for degenerate or rejected rings. */
  rejected: string[];
  /** Total number of interior holes found across result polygons. */
  holeCount: number;
}

function fromGeom(mp: PcMultiPolygon, opts: BooleanOptions = {}): BooleanResult {
  const allowHoles = opts.allowHoles ?? true;
  const minArea = opts.minArea ?? AREA_EPS;
  const polygons: Polygon[] = [];
  const shapes: PolygonWithHoles[] = [];
  const rejected: string[] = [];
  let holeCount = 0;

  for (let i = 0; i < mp.length; i++) {
    const poly = mp[i];
    if (!poly || poly.length === 0) continue;

    const rawHoles = poly.slice(1);
    const numHoles = rawHoles.length;
    holeCount += numHoles;

    if (numHoles > 0 && !allowHoles) {
      rejected.push(`result ${i} contains ${numHoles} interior hole(s) (disallowed)`);
      continue;
    }

    const outer = dedupe(poly[0].map(([x, z]) => v(x, z)));
    if (outer.length < 3) {
      rejected.push(`result ${i} has < 3 vertices`);
      continue;
    }
    if (!isSimple(outer)) {
      rejected.push(`result ${i} outer ring is not simple`);
      continue;
    }
    if (polygonArea(outer) < minArea) {
      rejected.push(`result ${i} outer area below minArea`);
      continue;
    }

    const validHoles: Polygon[] = [];
    for (const h of rawHoles) {
      const cleanHole = dedupe(h.map(([x, z]) => v(x, z)));
      if (cleanHole.length >= 3 && isSimple(cleanHole) && polygonArea(cleanHole) >= minArea) {
        validHoles.push(cleanHole);
      }
    }

    polygons.push(outer);
    shapes.push({ outer, holes: validHoles });
  }

  return { polygons, shapes, rejected, holeCount };
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function unionPolygons(
  input: ReadonlyArray<Polygon | PolygonWithHoles>,
  opts: BooleanOptions = {},
): BooleanResult {
  if (input.length === 0) return { polygons: [], shapes: [], rejected: [], holeCount: 0 };
  if (input.length === 1) return fromGeom([toGeom(input[0])], opts);
  return safe(
    () => fromGeom(union(toGeom(input[0]), ...input.slice(1).map(toGeom)), opts),
    { polygons: [], shapes: [], rejected: ['boolean union failed'], holeCount: 0 },
  );
}

export function intersectionPolygons(
  a: Polygon | PolygonWithHoles,
  b: Polygon | PolygonWithHoles,
  opts: BooleanOptions = {},
): BooleanResult {
  return safe(
    () => fromGeom(intersection(toGeom(a), toGeom(b)), opts),
    { polygons: [], shapes: [], rejected: ['boolean intersection failed'], holeCount: 0 },
  );
}

export function subtractPolygons(
  a: Polygon | PolygonWithHoles,
  b: Polygon | PolygonWithHoles,
  opts: BooleanOptions = {},
): BooleanResult {
  return safe(
    () => fromGeom(difference(toGeom(a), toGeom(b)), opts),
    { polygons: [], shapes: [], rejected: ['boolean difference failed'], holeCount: 0 },
  );
}

/**
 * Buffers a single 2D segment a->b into a convex rounded-cap stadium polygon of width `2 * halfWidth`.
 */
export function bufferSegment(a: Vec2, b: Vec2, halfWidth: number, capSteps = 4): Polygon | null {
  if (halfWidth <= GEO_EPS) return null;
  const steps = Math.max(2, Math.floor(capSteps));
  const segLen = dist(a, b);

  // Degenerate zero-length segment -> circular disk
  if (segLen < GEO_EPS) {
    const pts: Polygon = [];
    const total = Math.max(6, steps * 2);
    for (let i = 0; i < total; i++) {
      const ang = (i / total) * Math.PI * 2;
      pts.push(v(a.x + Math.cos(ang) * halfWidth, a.z + Math.sin(ang) * halfWidth));
    }
    return dedupe(pts);
  }

  const t = normalize(sub(b, a));
  const n = perpLeft(t);
  const pts: Polygon = [];

  // Semicircle cap around b from -n through +t to +n
  for (let i = 0; i <= steps; i++) {
    const theta = -Math.PI / 2 + (i / steps) * Math.PI;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    pts.push(
      v(
        b.x + (t.x * cos + n.x * sin) * halfWidth,
        b.z + (t.z * cos + n.z * sin) * halfWidth,
      ),
    );
  }

  // Semicircle cap around a from +n through -t to -n
  for (let i = 0; i <= steps; i++) {
    const theta = Math.PI / 2 + (i / steps) * Math.PI;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    pts.push(
      v(
        a.x + (t.x * cos + n.x * sin) * halfWidth,
        a.z + (t.z * cos + n.z * sin) * halfWidth,
      ),
    );
  }

  const clean = dedupe(pts);
  return clean.length >= 3 && isSimple(clean) ? clean : null;
}

/**
 * Buffers an open or curved polyline into a clean polygon (preserving holes if the polyline closes a loop).
 * Builds per-segment convex capsules and unions them via polygon-clipping, eliminating miter spikes
 * and inner-corner self-intersections on sharp bends.
 */
export function bufferPolylineWithHoles(
  points: ReadonlyArray<Vec2>,
  halfWidth: number,
  capSteps = 4,
): PolygonWithHoles | null {
  if (points.length === 0 || halfWidth <= GEO_EPS) return null;

  const cleanPts: Vec2[] = [];
  for (const pt of points) {
    if (cleanPts.length === 0 || dist(cleanPts[cleanPts.length - 1], pt) > GEO_EPS) {
      cleanPts.push(pt);
    }
  }
  if (cleanPts.length === 0) return null;

  if (cleanPts.length === 1) {
    const disk = bufferSegment(cleanPts[0], cleanPts[0], halfWidth, capSteps);
    return disk ? { outer: disk, holes: [] } : null;
  }

  if (cleanPts.length === 2) {
    const seg = bufferSegment(cleanPts[0], cleanPts[1], halfWidth, capSteps);
    return seg ? { outer: seg, holes: [] } : null;
  }

  const capsules: Polygon[] = [];
  for (let i = 0; i < cleanPts.length - 1; i++) {
    const cap = bufferSegment(cleanPts[i], cleanPts[i + 1], halfWidth, capSteps);
    if (cap) capsules.push(cap);
  }
  if (capsules.length === 0) return null;

  const merged = unionPolygons(capsules, { allowHoles: true });
  if (merged.shapes.length === 0) return null;
  // Return largest merged connected corridor shape
  const sorted = merged.shapes.slice().sort((x, y) => polygonArea(y.outer) - polygonArea(x.outer));
  return sorted[0];
}

/**
 * Buffers a 2D polyline into a simple outer polygon corridor of width `2 * halfWidth`.
 * For closed loop corridors where the interior should remain uncut, prefer `bufferPolylineWithHoles`.
 */
export function bufferPolyline(
  points: ReadonlyArray<Vec2>,
  halfWidth: number,
  capSteps = 4,
): Polygon | null {
  const shape = bufferPolylineWithHoles(points, halfWidth, capSteps);
  return shape ? shape.outer : null;
}

export interface CorridorSubtractionResult {
  /** Resulting simple buildable outer rings (handles concave & split blocks cleanly). */
  polygons: Polygon[];
  /** Full resulting shapes preserving any interior holes (e.g. encircled ponds/courtyards). */
  shapes: PolygonWithHoles[];
  rejected: string[];
  holeCount: number;
}

/**
 * Carves road, sidewalk, or river corridor polygons out of a (possibly concave) city block face
 * in one robust boolean difference pass. Always prefer this over half-plane insetting.
 */
export function subtractCorridors(
  face: Polygon | PolygonWithHoles,
  corridorPolygons: ReadonlyArray<Polygon | PolygonWithHoles>,
  minArea = 4,
): CorridorSubtractionResult {
  const outer = isPolygonWithHoles(face) ? face.outer : face;
  if (outer.length < 3 || !isSimple(outer)) {
    return { polygons: [], shapes: [], rejected: ['invalid face polygon'], holeCount: 0 };
  }

  const faceBounds = boundsOf(outer);
  const overlapping = corridorPolygons.filter((corridor) => {
    const cOuter = isPolygonWithHoles(corridor) ? corridor.outer : corridor;
    if (cOuter.length < 3) return false;
    return boundsOverlap(faceBounds, boundsOf(cOuter), 0.05);
  });

  if (overlapping.length === 0) {
    const shape: PolygonWithHoles = isPolygonWithHoles(face)
      ? { outer: face.outer.slice(), holes: face.holes.map((h) => h.slice()) }
      : { outer: face.slice(), holes: [] };
    return {
      polygons: [shape.outer],
      shapes: [shape],
      rejected: [],
      holeCount: shape.holes.length,
    };
  }

  return safe(
    () => fromGeom(difference(toGeom(face), ...overlapping.map(toGeom)), { allowHoles: true, minArea }),
    { polygons: [], shapes: [], rejected: ['boolean corridor subtraction failed'], holeCount: 0 },
  );
}

/** Robust union merge for two adjacent or overlapping simple polygons. */
export function mergePolygonsRobust(
  a: Polygon,
  b: Polygon,
): { polygon: Polygon | null; reason?: string } {
  const areaA = polygonArea(a);
  const areaB = polygonArea(b);
  const result = unionPolygons([a, b], { allowHoles: false });
  if (result.polygons.length === 0) {
    return { polygon: null, reason: result.rejected[0] ?? 'boolean union produced no usable ring' };
  }
  if (result.polygons.length > 1) {
    return { polygon: null, reason: 'polygons are disconnected' };
  }
  if (result.holeCount > 0) {
    return { polygon: null, reason: 'union produced an interior hole' };
  }
  const merged = result.polygons[0];
  const area = polygonArea(merged);
  const lower = Math.max(areaA, areaB) - Math.max(1, areaA * 0.01);
  const upper = areaA + areaB + Math.max(1, (areaA + areaB) * 0.01);
  if (area < lower || area > upper) {
    return {
      polygon: null,
      reason: `union area ${area.toFixed(1)} outside [${lower.toFixed(1)}, ${upper.toFixed(1)}]`,
    };
  }
  return { polygon: merged };
}

/** Unions a collection of polygons and returns the largest connected outer ring. */
export function unionLargest(
  input: ReadonlyArray<Polygon>,
): { polygon: Polygon | null; rejected: string[] } {
  const result = unionPolygons(input, { allowHoles: true });
  if (result.polygons.length === 0) return { polygon: null, rejected: result.rejected };
  const sorted = result.polygons.slice().sort((x, y) => polygonArea(y) - polygonArea(x));
  return { polygon: sorted[0], rejected: result.rejected };
}

/**
 * Half-plane inset strictly for CONVEX polygons (e.g., convex building footprints).
 * WARNING: Do NOT use on concave/curved city blocks — use `subtractCorridors` instead.
 */
export function insetConvexPolygon(p: Polygon, d: number): Polygon | null {
  if (d <= 0) return p.slice();
  const sign = signedArea(p) >= 0 ? 1 : -1;
  let out: Polygon = p.slice();
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const nx = sign * -ez;
    const nz = sign * ex;
    const edgeLen = Math.hypot(nx, nz);
    if (edgeLen < 1e-9) continue;
    const ux = nx / edgeLen;
    const uz = nz / edgeLen;
    const c = -(ux * (a.x + ux * d) + uz * (a.z + uz * d));
    out = clipHalfPlane(out, ux, uz, c);
    if (out.length < 3) return null;
  }
  const clean = dedupe(out);
  if (!isSimple(clean) || polygonArea(clean) < 1) return null;
  return clean;
}
