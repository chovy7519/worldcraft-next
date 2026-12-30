/**
 * Hardened 2D planar road graph normalization & half-edge closed face extraction.
 *
 * Hardening fixes over legacy flat-grid implementations:
 * 1. Iterative degree-1 dead-end / filament pruning prior to half-edge face traversal so
 *    organic cul-de-sac streets never create 180-degree hairpin slits inside block faces
 *    (pruned dead-ends are returned separately for rendering & corridor carving).
 * 2. Layer / bridge exemption: edges with `layer > 0` or `isBridge: true` cross `layer === 0`
 *    edges (rivers, ground streets) without splitting them and are separated into `bridgeEdges`
 *    so the ground half-edge DCEL stays strictly planar.
 * 3. Stable spatial-hash block IDs (`stableBlockId` / `stableSpatialId`) instead of
 *    centroid-sorted indices (`f.0, f.1...`), preserving entity identity & locks across edits.
 */
import { hash32 } from '../rng';
import {
  GEO_EPS,
  boundsOf,
  centroid,
  cross,
  dedupe,
  dist,
  distanceToSegment,
  dot,
  isSimple,
  lerpV,
  polygonArea,
  signedArea,
  sub,
  v,
  type Bounds,
  type Polygon,
  type Vec2,
} from './polygon';

export type PlanarRoadClass = 'arterial' | 'collector' | 'local' | 'alley' | 'waterfront' | 'boundary';

export interface PlanarNode {
  id: string;
  x: number;
  z: number;
  boundary?: boolean;
}

export interface PlanarEdge {
  id: string;
  from: string;
  to: string;
  cls: PlanarRoadClass;
  width: number;
  boundary?: boolean;
  /** Vertical grade layer: 0 = ground/river surface, >0 = bridge/overpass. */
  layer?: number;
  /** Bridge flag (treated as layer >= 1); exempt from splitting layer-0 edges. */
  isBridge?: boolean;
  /** Optional district ownership metadata carried through planarization. */
  districtId?: string;
}

export interface PlanarGraph {
  nodes: PlanarNode[];
  edges: PlanarEdge[];
}

export interface ExtractedFace {
  /** Stable spatial-hash semantic block ID (e.g. "blk.3a8f10c2"). */
  id: string;
  /** Compatibility alias equal to `id`. */
  key: string;
  polygon: Polygon;
  nodeIds: string[];
  edgeIds: string[];
  centroid: Vec2;
  area: number;
}

export interface NormalizedPlanarGraph {
  nodes: PlanarNode[];
  /** All normalized edges (groundEdges + bridgeEdges). */
  edges: PlanarEdge[];
  /** Planarized layer-0 edges used for block topology. */
  groundEdges: PlanarEdge[];
  /** Grade-separated bridge/overpass edges (layer > 0 / isBridge) kept intact across crossings. */
  bridgeEdges: PlanarEdge[];
  issues: string[];
}

export interface FaceExtraction {
  faces: ExtractedFace[];
  nodes: PlanarNode[];
  edges: PlanarEdge[];
  groundEdges: PlanarEdge[];
  bridgeEdges: PlanarEdge[];
  /** Dead-end / filament ground edges pruned prior to face extraction (keep for rendering & corridor carving!). */
  prunedDeadEndEdges: PlanarEdge[];
  issues: string[];
  outerArea: number;
}

const qkey = (x: number, z: number): string => `${Math.round(x * 1000)},${Math.round(z * 1000)}`;

export function getEdgeLayer(e: Pick<PlanarEdge, 'layer' | 'isBridge'>): number {
  if (e.isBridge) return Math.max(1, e.layer ?? 1);
  return Math.max(0, e.layer ?? 0);
}

/** Deterministic spatial-cell semantic ID resilient to edits elsewhere on the map. */
export function stableSpatialId(prefix: string, x: number, z: number, cellMeters = 10): string {
  const qx = Math.round(x / cellMeters);
  const qz = Math.round(z / cellMeters);
  const hex = hash32([prefix, qx, qz]).toString(16).padStart(8, '0');
  return `${prefix}.${hex}`;
}

/**
 * Generates a stable semantic block ID from quantized spatial centroid.
 * Disambiguates collisions deterministically without renumbering unrelated blocks.
 */
export function stableBlockId(
  polygon: ReadonlyArray<Vec2>,
  usedIds?: Set<string>,
  cellMeters = 10,
): string {
  const c = centroid(polygon);
  const base = stableSpatialId('blk', c.x, c.z, cellMeters);
  if (!usedIds || !usedIds.has(base)) {
    usedIds?.add(base);
    return base;
  }
  const vertSig = polygon
    .map((p) => `${Math.round(p.x)},${Math.round(p.z)}`)
    .sort()
    .join('|');
  const disamb = `${base}.${hash32([vertSig, Math.round(polygonArea(polygon))]).toString(16).slice(0, 4)}`;
  let id = disamb;
  let k = 1;
  while (usedIds.has(id)) {
    id = `${disamb}.${k++}`;
  }
  usedIds.add(id);
  return id;
}

function properIntersection(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { t: number; u: number } | null {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const den = cross(rx, rz, sx, sz);
  if (Math.abs(den) < GEO_EPS) return null;
  const qx = c.x - a.x;
  const qz = c.z - a.z;
  const t = cross(qx, qz, sx, sz) / den;
  const u = cross(qx, qz, rx, rz) / den;
  if (t <= GEO_EPS || t >= 1 - GEO_EPS || u <= GEO_EPS || u >= 1 - GEO_EPS) return null;
  return { t, u };
}

function projectPointOnSegmentInterior(p: Vec2, a: Vec2, b: Vec2, tol = 1e-2): number | null {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < GEO_EPS) return null;
  const t = dot(sub(p, a), ab) / l2;
  if (t <= 1e-3 || t >= 1 - 1e-3) return null;
  const d = distanceToSegment(p.x, p.z, a, b);
  return d <= tol ? t : null;
}

/**
 * Deduplicates nodes, adds site perimeter boundary edges, splits same-layer interior intersections
 * and ground T-junctions, and keeps bridge edges (`layer > 0` / `isBridge`) intact across layer-0 crossings.
 */
export function normalizeGraph(graph: PlanarGraph, site: Bounds): NormalizedPlanarGraph {
  const issues: string[] = [];
  const nodeMap = new Map<string, PlanarNode>();

  const addNode = (x: number, z: number, boundary = false, preferredId?: string): string => {
    const k = qkey(x, z);
    const existing = nodeMap.get(k);
    if (existing) {
      if (boundary) existing.boundary = true;
      return existing.id;
    }
    const id = preferredId && !Array.from(nodeMap.values()).some((n) => n.id === preferredId)
      ? preferredId
      : `n.${hash32([k]).toString(16).slice(0, 8)}`;
    // Handle rare hash collision cleanly
    let finalId = id;
    let suffix = 1;
    const existingIds = new Set(Array.from(nodeMap.values()).map((n) => n.id));
    while (existingIds.has(finalId)) {
      finalId = `${id}.${suffix++}`;
    }
    nodeMap.set(k, { id: finalId, x, z, ...(boundary ? { boundary: true } : {}) });
    return finalId;
  };

  // Site corners
  const corners: Array<[number, number]> = [
    [site.minX, site.minZ],
    [site.maxX, site.minZ],
    [site.maxX, site.maxZ],
    [site.minX, site.maxZ],
  ];
  for (const [x, z] of corners) addNode(x, z, true);

  const rawNodes = new Map<string, PlanarNode>();
  for (const n of graph.nodes) {
    const x = Math.max(site.minX, Math.min(site.maxX, n.x));
    const z = Math.max(site.minZ, Math.min(site.maxZ, n.z));
    if (Math.abs(x - n.x) > 1e-3 || Math.abs(z - n.z) > 1e-3) {
      issues.push(`node ${n.id} clamped inside site bounds`);
    }
    const assignedId = addNode(x, z, Boolean(n.boundary), n.id);
    rawNodes.set(n.id, nodeMap.get(qkey(x, z)) ?? { id: assignedId, x, z });
  }

  // Site boundary segments connecting corners + any boundary-touching road endpoints
  const W = site.maxX - site.minX;
  const D = site.maxZ - site.minZ;
  const edgePoints: Array<Array<{ t: number; id: string }>> = [[], [], [], []];
  for (const n of nodeMap.values()) {
    const e = Math.max(W, D) * 1e-6 + 1e-4;
    if (Math.abs(n.z - site.minZ) < e) edgePoints[0].push({ t: (n.x - site.minX) / W, id: n.id });
    if (Math.abs(n.x - site.maxX) < e) edgePoints[1].push({ t: (n.z - site.minZ) / D, id: n.id });
    if (Math.abs(n.z - site.maxZ) < e) edgePoints[2].push({ t: (site.maxX - n.x) / W, id: n.id });
    if (Math.abs(n.x - site.minX) < e) edgePoints[3].push({ t: (site.maxZ - n.z) / D, id: n.id });
  }
  const boundaryLines: Array<[string, string]> = [];
  for (let i = 0; i < 4; i++) {
    const list = edgePoints[i].sort((a, b) => a.t - b.t);
    for (let k = 0; k < list.length - 1; k++) {
      if (list[k].id !== list[k + 1].id) boundaryLines.push([list[k].id, list[k + 1].id]);
    }
  }

  type RawEdge = {
    id: string;
    a: Vec2;
    b: Vec2;
    cls: PlanarRoadClass;
    width: number;
    boundary: boolean;
    layer: number;
    isBridge: boolean;
    districtId?: string;
  };

  const byId = new Map(Array.from(nodeMap.values()).map((n) => [n.id, n]));
  const rawEdges: RawEdge[] = [];

  for (const [i, [from, to]] of boundaryLines.entries()) {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) continue;
    rawEdges.push({
      id: `bnd.${i}`,
      a: v(a.x, a.z),
      b: v(b.x, b.z),
      cls: 'boundary',
      width: 0,
      boundary: true,
      layer: 0,
      isBridge: false,
    });
  }

  for (const e of graph.edges) {
    const a = rawNodes.get(e.from);
    const b = rawNodes.get(e.to);
    if (!a || !b) {
      issues.push(`edge ${e.id} references missing node`);
      continue;
    }
    if (dist(v(a.x, a.z), v(b.x, b.z)) < 0.5) {
      issues.push(`edge ${e.id} shorter than 0.5m, ignored`);
      continue;
    }
    const layer = getEdgeLayer(e);
    rawEdges.push({
      id: e.id,
      a: v(a.x, a.z),
      b: v(b.x, b.z),
      cls: e.cls,
      width: e.width,
      boundary: Boolean(e.boundary),
      layer,
      isBridge: layer > 0,
      districtId: e.districtId,
    });
  }

  // Split intersections ONLY between same-layer edges (bridge/layer>0 exempt from layer-0 splits!)
  const splits = rawEdges.map(() => new Set<number>([0, 1]));
  for (let i = 0; i < rawEdges.length; i++) {
    for (let j = i + 1; j < rawEdges.length; j++) {
      if (rawEdges[i].layer !== rawEdges[j].layer) continue;
      const hit = properIntersection(rawEdges[i].a, rawEdges[i].b, rawEdges[j].a, rawEdges[j].b);
      if (!hit) continue;
      splits[i].add(hit.t);
      splits[j].add(hit.u);
    }
  }

  // Split ground edges at T-junction nodes lying strictly on their interior
  const groundNodeList = Array.from(nodeMap.values());
  for (let i = 0; i < rawEdges.length; i++) {
    const e = rawEdges[i];
    if (e.layer !== 0) continue;
    for (const n of groundNodeList) {
      const t = projectPointOnSegmentInterior(v(n.x, n.z), e.a, e.b);
      if (t !== null) splits[i].add(t);
    }
  }

  const dedupedEdges = new Map<string, PlanarEdge>();
  for (let i = 0; i < rawEdges.length; i++) {
    const e = rawEdges[i];
    const ts = Array.from(splits[i]).sort((x, y) => x - y);
    const ids: string[] = [];
    for (const t of ts) {
      const pt = lerpV(e.a, e.b, t);
      ids.push(addNode(pt.x, pt.z, e.boundary));
    }
    for (let k = 0; k < ids.length - 1; k++) {
      const uId = ids[k];
      const vId = ids[k + 1];
      if (uId === vId) continue;
      const pairKey = `${e.layer}:${uId < vId ? `${uId}|${vId}` : `${vId}|${uId}`}`;
      const candidate: PlanarEdge = {
        id: ts.length > 2 ? `${e.id}.${k}` : e.id,
        from: uId,
        to: vId,
        cls: e.cls,
        width: e.width,
        ...(e.boundary ? { boundary: true } : {}),
        layer: e.layer,
        ...(e.isBridge ? { isBridge: true } : {}),
        ...(e.districtId ? { districtId: e.districtId } : {}),
      };
      const prev = dedupedEdges.get(pairKey);
      if (!prev) {
        dedupedEdges.set(pairKey, candidate);
      } else if (prev.boundary && !candidate.boundary) {
        // Real road overrides synthetic boundary edge
        dedupedEdges.set(pairKey, { ...candidate, boundary: true });
      } else if (!candidate.boundary && candidate.width > prev.width) {
        dedupedEdges.set(pairKey, candidate);
      }
    }
  }

  const edges = Array.from(dedupedEdges.values());
  const groundEdges = edges.filter((e) => getEdgeLayer(e) === 0);
  const bridgeEdges = edges.filter((e) => getEdgeLayer(e) > 0);

  return {
    nodes: Array.from(nodeMap.values()),
    edges,
    groundEdges,
    bridgeEdges,
    issues,
  };
}

/**
 * Iteratively prunes all degree-1 dead-end vertices and filament chains from a planar edge set.
 * Returns the remaining 2-core (`cycleEdges`) for slit-free face extraction, plus `prunedEdges`
 * so dead-end cul-de-sacs are still rendered and carved as road corridors.
 */
export function pruneDeadEndEdges(
  edges: ReadonlyArray<PlanarEdge>,
): { cycleEdges: PlanarEdge[]; prunedEdges: PlanarEdge[] } {
  const active = new Set<number>(edges.map((_, i) => i));
  const adj = new Map<string, Set<number>>();

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (!adj.has(e.from)) adj.set(e.from, new Set());
    if (!adj.has(e.to)) adj.set(e.to, new Set());
    adj.get(e.from)!.add(i);
    adj.get(e.to)!.add(i);
  }

  const queue: string[] = [];
  for (const [nodeId, incident] of adj) {
    if (incident.size <= 1) queue.push(nodeId);
  }

  const prunedIndices = new Set<number>();
  while (queue.length > 0) {
    const nodeId = queue.pop()!;
    const incident = adj.get(nodeId);
    if (!incident || incident.size === 0) continue;
    if (incident.size > 1) continue;

    const edgeIdx = incident.values().next().value as number;
    if (!active.has(edgeIdx)) continue;
    active.delete(edgeIdx);
    prunedIndices.add(edgeIdx);

    const e = edges[edgeIdx];
    const other = e.from === nodeId ? e.to : e.from;
    incident.delete(edgeIdx);
    const otherSet = adj.get(other);
    if (otherSet) {
      otherSet.delete(edgeIdx);
      if (otherSet.size === 1) queue.push(other);
    }
  }

  const cycleEdges: PlanarEdge[] = [];
  const prunedEdges: PlanarEdge[] = [];
  for (let i = 0; i < edges.length; i++) {
    if (prunedIndices.has(i)) prunedEdges.push(edges[i]);
    else cycleEdges.push(edges[i]);
  }
  return { cycleEdges, prunedEdges };
}

interface HalfEdge {
  from: string;
  to: string;
  edgeId: string;
  twin: number;
  visited: boolean;
}

/**
 * Extracts closed, simple, non-overlapping block faces from a 2.5D road graph.
 * - Keeps bridge edges (`layer > 0` / `isBridge`) separate without splitting ground/river edges.
 * - Prunes degree-1 dead-end filaments prior to half-edge traversal so faces stay simple.
 * - Assigns stable spatial-hash block IDs (`blk.xxxxxxxx`).
 */
export function extractFaces(
  graph: PlanarGraph,
  site: Bounds,
  minArea = 20,
  idCellMeters = 10,
): FaceExtraction {
  const { nodes, edges, groundEdges, bridgeEdges, issues } = normalizeGraph(graph, site);
  const { cycleEdges, prunedEdges: prunedDeadEndEdges } = pruneDeadEndEdges(groundEdges);

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const half: HalfEdge[] = [];
  for (const e of cycleEdges) {
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    if (!a || !b || a.id === b.id) continue;
    const i = half.length;
    half.push({ from: a.id, to: b.id, edgeId: e.id, twin: i + 1, visited: false });
    half.push({ from: b.id, to: a.id, edgeId: e.id, twin: i, visited: false });
  }

  const outgoing = new Map<string, number[]>();
  for (let i = 0; i < half.length; i++) {
    const list = outgoing.get(half[i].from) ?? [];
    list.push(i);
    outgoing.set(half[i].from, list);
  }

  for (const [id, list] of outgoing) {
    const n = nodeById.get(id)!;
    list.sort((x, y) => {
      const ax = nodeById.get(half[x].to)!;
      const ay = nodeById.get(half[y].to)!;
      return Math.atan2(ax.z - n.z, ax.x - n.x) - Math.atan2(ay.z - n.z, ay.x - n.x);
    });
  }

  interface RawRing {
    polygon: Polygon;
    edgeIds: string[];
  }

  const rings: RawRing[] = [];
  for (let start = 0; start < half.length; start++) {
    if (half[start].visited) continue;
    const ringPts: Vec2[] = [];
    const ringEdgeIds: string[] = [];
    const visitedInCycle = new Set<number>();
    let hasBridgeSlit = false;

    let h = start;
    let guard = 0;
    while (!half[h].visited && guard++ < half.length + 2) {
      half[h].visited = true;
      if (visitedInCycle.has(half[h].twin)) {
        hasBridgeSlit = true;
      }
      visitedInCycle.add(h);
      const fromNode = nodeById.get(half[h].from)!;
      ringPts.push(v(fromNode.x, fromNode.z));
      ringEdgeIds.push(half[h].edgeId);
      const twin = half[h].twin;
      const list = outgoing.get(half[h].to)!;
      const k = list.indexOf(twin);
      h = list[(k - 1 + list.length) % list.length];
    }

    if (h === start && ringPts.length >= 3) {
      const clean = dedupe(ringPts);
      if (clean.length >= 3 && (!hasBridgeSlit || isSimple(clean))) {
        rings.push({ polygon: clean, edgeIds: Array.from(new Set(ringEdgeIds)) });
      }
    }
  }

  let positives = 0;
  let negatives = 0;
  for (const r of rings) {
    if (signedArea(r.polygon) >= 0) positives++;
    else negatives++;
  }
  const mainSign = positives >= negatives ? 1 : -1;
  const siteArea = (site.maxX - site.minX) * (site.maxZ - site.minZ);
  let outerArea = 0;

  const candidates = rings.filter((r) => {
    const a = signedArea(r.polygon);
    if (a * mainSign > 0 && polygonArea(r.polygon) >= minArea && isSimple(r.polygon)) return true;
    if (a * mainSign < 0) outerArea += polygonArea(r.polygon);
    return false;
  });

  // Sort deterministically before collision-checked ID assignment so output order is reproducible
  const withMeta = candidates.map((r) => ({
    ...r,
    c: centroid(r.polygon),
    area: polygonArea(r.polygon),
  }));
  withMeta.sort((a, b) => a.c.z - b.c.z || a.c.x - b.c.x);

  const nodeByCoord = new Map(nodes.map((n) => [qkey(n.x, n.z), n.id]));
  const usedIds = new Set<string>();
  const faces: ExtractedFace[] = withMeta.map((f) => {
    const id = stableBlockId(f.polygon, usedIds, idCellMeters);
    return {
      id,
      key: id,
      polygon: f.polygon,
      nodeIds: f.polygon.map((p) => nodeByCoord.get(qkey(p.x, p.z)) ?? ''),
      edgeIds: f.edgeIds,
      centroid: f.c,
      area: f.area,
    };
  });

  if (faces.length === 0) issues.push('no valid block faces extracted');
  if (outerArea > 0 && Math.abs(outerArea - siteArea) > siteArea * 0.05) {
    issues.push(
      `outer face area ${outerArea.toFixed(0)} differs from site area ${siteArea.toFixed(0)}`,
    );
  }

  return {
    faces,
    nodes,
    edges,
    groundEdges,
    bridgeEdges,
    prunedDeadEndEdges,
    issues,
    outerArea,
  };
}

export function totalFaceArea(faces: ReadonlyArray<ExtractedFace>): number {
  return faces.reduce((s, f) => s + f.area, 0);
}

export function faceBounds(f: ExtractedFace): Bounds {
  return boundsOf(f.polygon);
}
