/**
 * Layer 2 (V2 Frontier): CS2 5-Tier Road Network, Elevated Coastal Expressway Viaduct,
 * Tang/Song Lifang Ward Grid + Organic Hutongs, RK4 Tensor-Field Streamlines & Intersections.
 */
import { clamp, sample } from '../rng';
import {
  GEO_EPS,
  add,
  dist,
  distanceToSegment,
  dot,
  normalize,
  perpLeft,
  scale,
  segmentsProperlyIntersect,
  sub,
  v,
  type Bounds,
  type Vec2,
} from '../geom/polygon';
import { bufferPolyline } from '../geom/boolean';
import {
  normalizeGraph,
  type PlanarGraph,
  type PlanarNode,
  type PlanarRoadClass,
} from '../geom/planar';
import {
  sampleTerrainElevation,
  sampleTerrainSlope,
  sampleTerrainTriangleElevation,
  type BridgeSegment,
  type IntersectionData,
  type RiverMeshData,
  type RoadEdge,
  type RoadNode,
  type RoadSurface,
  type RoadTier,
  type TerrainGrid,
  type TransitStationData,
  type Vec3,
  type WallSegmentData,
} from '../schema/scene';
import type { DistrictSpec, WorldSpec } from '../schema/worldSpec';
import {
  classifyDistrict,
  computeMoatGeometry,
  districtWeights,
  sampleCoastDistance,
  sampleRiverDistance,
  type TerrainStageOutput,
} from './terrain';
import { solveFilletedIntersections } from './intersections';

export interface UntrimmedRoadSpan {
  id: string;
  from: string;
  to: string;
  halfW: number;
  points: Vec3[];
}

export interface RoadsStageOutput {
  roadNodes: RoadNode[];
  roadEdges: RoadEdge[];
  bridges: BridgeSegment[];
  intersections: IntersectionData[];
  lifangWalls?: WallSegmentData[];
  transitStations?: TransitStationData[];
  untrimmedRoadSpans?: UntrimmedRoadSpan[];
  planarGraph: PlanarGraph;
}

const MAX_LONGITUDINAL_GRADE = 0.24;
const MAX_TRAVERSABLE_SLOPE = 0.56;

// ---------------------------------------------------------------------------
// 2D Cross-Field Tensor Sampling (Clean-Room Nematic 4-Way Blending)
// ---------------------------------------------------------------------------

function terrainGradient(terrain: TerrainGrid, x: number, z: number): Vec2 {
  const h = Math.max(4, terrain.cellSize);
  const gx =
    (sampleTerrainElevation(terrain, x + h, z) - sampleTerrainElevation(terrain, x - h, z)) / (2 * h);
  const gz =
    (sampleTerrainElevation(terrain, x, z + h) - sampleTerrainElevation(terrain, x, z - h)) / (2 * h);
  return v(gx, gz);
}

interface CrossField {
  major: Vec2;
  minor: Vec2;
}

function sampleTensorField(
  x: number,
  z: number,
  spec: WorldSpec,
  terrain: TerrainGrid,
  river: RiverMeshData,
  shorelineCurve?: ReadonlyArray<Vec2>,
): CrossField {
  const weights = districtWeights(x, z, spec);
  let sumCos4 = 0;
  let sumSin4 = 0;

  const grad = terrainGradient(terrain, x, z);
  const gradMag = Math.hypot(grad.x, grad.z);
  const contourAng = gradMag > 0.015 ? Math.atan2(grad.x, -grad.z) : 0;

  for (const { district, weight } of weights) {
    let ang = 0;
    switch (district.roadPattern) {
      case 'grid': {
        const baseTilt =
          district.style === 'ancient_imperial' || district.style === 'coastal_cbd'
            ? 0
            : (sample(spec.seed, 'grid_angle', district.id) - 0.5) * 0.22;
        ang = baseTilt;
        break;
      }
      case 'organic': {
        const swirl =
          Math.sin(x * 0.0085 + spec.seed * 0.013) * 0.45 +
          Math.cos(z * 0.0095 - spec.seed * 0.017) * 0.45;
        const slopeTrust = clamp(gradMag / 0.14, 0, 1);
        ang = contourAng * slopeTrust + swirl * (1 - slopeTrust * 0.55);
        break;
      }
      case 'radial': {
        const dx = x - district.center[0];
        const dz = z - district.center[1];
        ang = Math.hypot(dx, dz) > 4 ? Math.atan2(dz, dx) : 0;
        break;
      }
      case 'waterfront': {
        if (shorelineCurve && shorelineCurve.length >= 2) {
          const cs = sampleCoastDistance(x, z, spec, shorelineCurve);
          if (cs.signedDistance < 120) {
            ang = Math.atan2(cs.tangent.z, cs.tangent.x);
            break;
          }
        }
        if (river.enabled) {
          const rs = sampleRiverDistance(x, z, river);
          ang = Math.atan2(rs.tangent.z, rs.tangent.x);
        } else {
          ang = (spec.geography.ridgeAngle * Math.PI) / 180;
        }
        break;
      }
    }
    sumCos4 += Math.cos(4 * ang) * weight;
    sumSin4 += Math.sin(4 * ang) * weight;
  }

  // Smooth river alignment near riverbanks
  if (river.enabled) {
    const rs = sampleRiverDistance(x, z, river);
    const distFromBank = rs.distance - rs.halfWidth;
    if (distFromBank < 50) {
      const rw = (1 - clamp(distFromBank / 50, 0, 1)) * 1.1;
      const rAng = Math.atan2(rs.tangent.z, rs.tangent.x);
      sumCos4 += Math.cos(4 * rAng) * rw;
      sumSin4 += Math.sin(4 * rAng) * rw;
    }
  }

  // Smooth coastline alignment near ocean shoreline
  if (shorelineCurve && shorelineCurve.length >= 2) {
    const cs = sampleCoastDistance(x, z, spec, shorelineCurve);
    if (cs.signedDistance >= 0 && cs.signedDistance < 72) {
      const cw = (1 - clamp(cs.signedDistance / 72, 0, 1)) * 1.35;
      const cAng = Math.atan2(cs.tangent.z, cs.tangent.x);
      sumCos4 += Math.cos(4 * cAng) * cw;
      sumSin4 += Math.sin(4 * cAng) * cw;
    }
  }

  const theta = 0.25 * Math.atan2(sumSin4, sumCos4);
  return {
    major: v(Math.cos(theta), Math.sin(theta)),
    minor: v(-Math.sin(theta), Math.cos(theta)),
  };
}

function alignedDirection(
  pos: Vec2,
  prevDir: Vec2,
  spec: WorldSpec,
  terrain: TerrainGrid,
  river: RiverMeshData,
  shorelineCurve?: ReadonlyArray<Vec2>,
): Vec2 {
  const cf = sampleTensorField(pos.x, pos.z, spec, terrain, river, shorelineCurve);
  const candidates: Vec2[] = [cf.major, scale(cf.major, -1), cf.minor, scale(cf.minor, -1)];

  let best = candidates[0];
  let bestDot = -Infinity;
  for (const c of candidates) {
    const d = dot(c, prevDir);
    if (d > bestDot) {
      bestDot = d;
      best = c;
    }
  }

  // Slope-aware contour steering when longitudinal grade exceeds 24%
  const grad = terrainGradient(terrain, pos.x, pos.z);
  const longGrade = Math.abs(dot(best, grad));
  if (longGrade > MAX_LONGITUDINAL_GRADE) {
    const contour = normalize(perpLeft(grad));
    const contourAligned = dot(contour, best) >= 0 ? contour : scale(contour, -1);
    const excess = clamp((longGrade - MAX_LONGITUDINAL_GRADE) / 0.18, 0, 0.82);
    best = normalize(add(scale(best, 1 - excess), scale(contourAligned, excess)));
  }

  return best;
}

function rk4Step(
  pos: Vec2,
  prevDir: Vec2,
  stepLen: number,
  spec: WorldSpec,
  terrain: TerrainGrid,
  river: RiverMeshData,
  shorelineCurve?: ReadonlyArray<Vec2>,
): { next: Vec2; dir: Vec2 } {
  const k1 = alignedDirection(pos, prevDir, spec, terrain, river, shorelineCurve);
  const p2 = add(pos, scale(k1, stepLen * 0.5));
  const k2 = alignedDirection(p2, k1, spec, terrain, river, shorelineCurve);
  const p3 = add(pos, scale(k2, stepLen * 0.5));
  const k3 = alignedDirection(p3, k2, spec, terrain, river, shorelineCurve);
  const p4 = add(pos, scale(k3, stepLen));
  const k4 = alignedDirection(p4, k3, spec, terrain, river, shorelineCurve);

  const avg = normalize(
    v((k1.x + 2 * k2.x + 2 * k3.x + k4.x) / 6, (k1.z + 2 * k2.z + 2 * k3.z + k4.z) / 6),
  );
  const finalDir = Math.hypot(avg.x, avg.z) > GEO_EPS ? avg : k1;
  return {
    next: add(pos, scale(finalDir, stepLen)),
    dir: finalDir,
  };
}

// ---------------------------------------------------------------------------
// Spatial Hash Road Builder (Fast O(1) Snapping & Metadata Preservation)
// ---------------------------------------------------------------------------

interface EdgeRichMeta {
  tier: RoadTier;
  lanes: number;
  hasMedian: boolean;
  hasSidewalk: boolean;
  elevated: boolean;
  clearanceY?: number;
  surface: RoadSurface;
}

interface BuilderSegment {
  id: string;
  from: string;
  to: string;
  a: Vec2;
  b: Vec2;
  cls: PlanarRoadClass;
  width: number;
  layer: number;
  isBridge: boolean;
  districtId: string;
  meta: EdgeRichMeta;
}

class SpatialRoadBuilder {
  private readonly cellSize = 32;
  private readonly nodes: PlanarNode[] = [];
  private readonly nodeById = new Map<string, PlanarNode>();
  private readonly nodeGrid = new Map<string, PlanarNode[]>();
  private readonly segments: BuilderSegment[] = [];
  private readonly segGrid = new Map<string, BuilderSegment[]>();
  private readonly metaById = new Map<string, EdgeRichMeta>();
  private readonly half: number;

  constructor(size: number) {
    this.half = size / 2;
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private cellOf(x: number, z: number): [number, number] {
    return [Math.floor(x / this.cellSize), Math.floor(z / this.cellSize)];
  }

  clampToSite(pt: Vec2): { pt: Vec2; hitBoundary: boolean } {
    const h = this.half;
    const x = clamp(pt.x, -h, h);
    const z = clamp(pt.z, -h, h);
    const hitBoundary =
      Math.abs(x) >= h - 0.25 ||
      Math.abs(z) >= h - 0.25 ||
      Math.abs(x - pt.x) > 1e-3 ||
      Math.abs(z - pt.z) > 1e-3;
    return { pt: v(x, z), hitBoundary };
  }

  findNearestNode(pt: Vec2, maxDist: number, excludeIds?: Set<string>): PlanarNode | null {
    const [cx, cz] = this.cellOf(pt.x, pt.z);
    const range = Math.ceil(maxDist / this.cellSize);
    let best: PlanarNode | null = null;
    let bestD = maxDist;

    for (let dz = -range; dz <= range; dz++) {
      for (let dx = -range; dx <= range; dx++) {
        const list = this.nodeGrid.get(this.key(cx + dx, cz + dz));
        if (!list) continue;
        for (const n of list) {
          if (excludeIds?.has(n.id)) continue;
          const d = dist(pt, v(n.x, n.z));
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    return best;
  }

  minDistToGroundSegments(pt: Vec2, maxCheck: number, excludeNodeIds?: Set<string>): number {
    const [cx, cz] = this.cellOf(pt.x, pt.z);
    const range = Math.ceil(maxCheck / this.cellSize) + 1;
    let best = Infinity;

    for (let dz = -range; dz <= range; dz++) {
      for (let dx = -range; dx <= range; dx++) {
        const list = this.segGrid.get(this.key(cx + dx, cz + dz));
        if (!list) continue;
        for (const s of list) {
          if (s.isBridge || s.layer > 0) continue;
          if (excludeNodeIds && (excludeNodeIds.has(s.from) || excludeNodeIds.has(s.to))) continue;
          const d = distanceToSegment(pt.x, pt.z, s.a, s.b);
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  addNode(pt: Vec2, snapRadius = 6, preferredId?: string): PlanarNode {
    const clamped = this.clampToSite(pt);
    if (snapRadius > 0) {
      const existing = this.findNearestNode(clamped.pt, snapRadius);
      if (existing) return existing;
    }
    const id = preferredId && !this.nodeById.has(preferredId) ? preferredId : `rn.${this.nodes.length}`;
    const node: PlanarNode = {
      id,
      x: clamped.pt.x,
      z: clamped.pt.z,
      ...(clamped.hitBoundary ? { boundary: true } : {}),
    };
    this.nodes.push(node);
    this.nodeById.set(id, node);
    const [cx, cz] = this.cellOf(node.x, node.z);
    const k = this.key(cx, cz);
    const list = this.nodeGrid.get(k) ?? [];
    list.push(node);
    this.nodeGrid.set(k, list);
    return node;
  }

  addSegment(
    aNode: PlanarNode,
    bNode: PlanarNode,
    cls: PlanarRoadClass,
    width: number,
    districtId: string,
    opts?: { id?: string; layer?: number; isBridge?: boolean; meta?: Partial<EdgeRichMeta> },
  ): BuilderSegment | null {
    if (aNode.id === bNode.id) return null;
    if (dist(v(aNode.x, aNode.z), v(bNode.x, bNode.z)) < 1.2) return null;

    const layer = opts?.isBridge ? Math.max(1, opts.layer ?? 1) : (opts?.layer ?? 0);
    const isBridge = Boolean(opts?.isBridge || layer > 0);
    const tier: RoadTier = opts?.meta?.tier ?? (cls === 'boundary' ? 'local' : cls);
    const meta: EdgeRichMeta = {
      tier,
      lanes: opts?.meta?.lanes ?? (tier === 'expressway' || tier === 'avenue' ? 4 : tier === 'arterial' ? 3 : 2),
      hasMedian: opts?.meta?.hasMedian ?? (tier === 'avenue' || tier === 'expressway'),
      hasSidewalk: opts?.meta?.hasSidewalk ?? tier !== 'expressway',
      elevated: opts?.meta?.elevated ?? tier === 'expressway',
      ...(opts?.meta?.clearanceY !== undefined ? { clearanceY: opts.meta.clearanceY } : {}),
      surface: opts?.meta?.surface ?? 'asphalt',
    };

    const id = opts?.id ?? `re.${this.segments.length}`;
    const seg: BuilderSegment = {
      id,
      from: aNode.id,
      to: bNode.id,
      a: v(aNode.x, aNode.z),
      b: v(bNode.x, bNode.z),
      cls,
      width,
      layer,
      isBridge,
      districtId,
      meta,
    };
    this.segments.push(seg);
    this.metaById.set(id, meta);

    const minCx = Math.floor(Math.min(aNode.x, bNode.x) / this.cellSize);
    const maxCx = Math.floor(Math.max(aNode.x, bNode.x) / this.cellSize);
    const minCz = Math.floor(Math.min(aNode.z, bNode.z) / this.cellSize);
    const maxCz = Math.floor(Math.max(aNode.z, bNode.z) / this.cellSize);
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const k = this.key(cx, cz);
        const list = this.segGrid.get(k) ?? [];
        list.push(seg);
        this.segGrid.set(k, list);
      }
    }
    return seg;
  }

  getMeta(edgeId: string): EdgeRichMeta | undefined {
    const direct = this.metaById.get(edgeId);
    if (direct) return direct;
    // Split segments produced by planar.ts have suffix `.0`, `.1`, etc.
    const dotIdx = edgeId.lastIndexOf('.');
    if (dotIdx > 0) {
      const base = edgeId.slice(0, dotIdx);
      const hit = this.metaById.get(base);
      if (hit) return hit;
    }
    return undefined;
  }

  getNodes(): ReadonlyArray<PlanarNode> {
    return this.nodes;
  }

  toPlanarGraph(): PlanarGraph {
    return {
      nodes: this.nodes.slice(),
      edges: this.segments.map((s) => ({
        id: s.id,
        from: s.from,
        to: s.to,
        cls: s.cls,
        width: s.width,
        layer: s.layer,
        ...(s.isBridge ? { isBridge: true } : {}),
        districtId: s.districtId,
      })),
    };
  }
}

// ---------------------------------------------------------------------------
// Modern Coastal CS2 Helpers (Waterfront, Expressway Viaduct & Streamlines)
// ---------------------------------------------------------------------------

function isWetZone(
  pt: Vec2,
  spec: WorldSpec,
  river: RiverMeshData,
  shorelineCurve?: ReadonlyArray<Vec2>,
  riverMargin = 8.5,
  coastMargin = 12,
): boolean {
  if (river.enabled) {
    const rs = sampleRiverDistance(pt.x, pt.z, river);
    if (rs.distance < rs.halfWidth + riverMargin) return true;
  }
  if (shorelineCurve && shorelineCurve.length >= 2) {
    const cs = sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve);
    if (cs.signedDistance < coastMargin) return true;
  }
  return false;
}

interface TraceOptions {
  tier: 'avenue' | 'arterial' | 'collector' | 'local';
  stepLen: number;
  maxSteps: number;
  minSep: number;
  snapRadius: number;
  width: number;
  surface: RoadSurface;
}

function traceStreamline(
  builder: SpatialRoadBuilder,
  startNode: PlanarNode,
  initDir: Vec2,
  spec: WorldSpec,
  terrain: TerrainGrid,
  river: RiverMeshData,
  shorelineCurve: ReadonlyArray<Vec2> | undefined,
  opts: TraceOptions,
): PlanarNode[] {
  const half = spec.size / 2;
  const visited: PlanarNode[] = [startNode];
  const recentNodeIds = new Set<string>([startNode.id]);
  let curNode = startNode;
  let curDir = normalize(initDir);

  const planarCls: PlanarRoadClass = opts.tier === 'avenue' ? 'arterial' : opts.tier;

  for (let step = 0; step < opts.maxSteps; step++) {
    const curPt = v(curNode.x, curNode.z);
    const { next: rawNext, dir: nextDir } = rk4Step(
      curPt,
      curDir,
      opts.stepLen,
      spec,
      terrain,
      river,
      shorelineCurve,
    );
    const clamped = builder.clampToSite(rawNext);
    const nextPt = clamped.pt;

    if (isWetZone(nextPt, spec, river, shorelineCurve, 8.5, 11)) {
      const bankNode = builder.findNearestNode(nextPt, opts.snapRadius + 12, recentNodeIds);
      if (bankNode && !isWetZone(v(bankNode.x, bankNode.z), spec, river, shorelineCurve, 7.5, 9)) {
        const district = classifyDistrict(curPt.x, curPt.z, spec);
        builder.addSegment(curNode, bankNode, planarCls, opts.width, district.id, {
          meta: { tier: opts.tier, surface: opts.surface },
        });
        visited.push(bankNode);
      }
      break;
    }

    if (sampleTerrainSlope(terrain, nextPt.x, nextPt.z) > MAX_TRAVERSABLE_SLOPE) break;

    const snapTarget = builder.findNearestNode(nextPt, opts.snapRadius, recentNodeIds);
    if (snapTarget && dist(curPt, v(snapTarget.x, snapTarget.z)) > 4) {
      const district = classifyDistrict(curPt.x, curPt.z, spec);
      const isAlley = opts.tier === 'local' && district.style === 'old_town';
      const tier: RoadTier = isAlley ? 'alley' : opts.tier;
      builder.addSegment(
        curNode,
        snapTarget,
        isAlley ? 'alley' : planarCls,
        isAlley ? 5.8 : opts.width,
        district.id,
        { meta: { tier, surface: isAlley ? 'cobble' : opts.surface } },
      );
      visited.push(snapTarget);
      break;
    }

    if (step >= 1) {
      const nearestSegDist = builder.minDistToGroundSegments(nextPt, opts.minSep, recentNodeIds);
      if (nearestSegDist < opts.minSep) {
        const overshoot = builder.clampToSite(add(curPt, scale(nextDir, opts.stepLen * 1.15))).pt;
        if (!isWetZone(overshoot, spec, river, shorelineCurve, 8.5, 11)) {
          const endNode = builder.addNode(overshoot, 4);
          const district = classifyDistrict(curPt.x, curPt.z, spec);
          const isAlley = opts.tier === 'local' && district.style === 'old_town';
          const tier: RoadTier = isAlley ? 'alley' : opts.tier;
          builder.addSegment(
            curNode,
            endNode,
            isAlley ? 'alley' : planarCls,
            isAlley ? 5.8 : opts.width,
            district.id,
            { meta: { tier, surface: isAlley ? 'cobble' : opts.surface } },
          );
          visited.push(endNode);
        }
        break;
      }
    }

    const nextNode = builder.addNode(nextPt, 4);
    const district = classifyDistrict(nextPt.x, nextPt.z, spec);
    const isAlley = opts.tier === 'local' && district.style === 'old_town';
    const tier: RoadTier = isAlley ? 'alley' : opts.tier;
    builder.addSegment(
      curNode,
      nextNode,
      isAlley ? 'alley' : planarCls,
      isAlley ? 5.8 : opts.width,
      district.id,
      { meta: { tier, surface: isAlley ? 'cobble' : opts.surface } },
    );
    visited.push(nextNode);
    recentNodeIds.add(nextNode.id);
    curNode = nextNode;
    curDir = nextDir;

    if (clamped.hitBoundary || Math.abs(nextPt.x) >= half - 0.5 || Math.abs(nextPt.z) >= half - 0.5) {
      break;
    }
  }

  return visited;
}

function localSpacingForDistrict(d: DistrictSpec): { spacing: number; minSep: number; width: number } {
  switch (d.style) {
    case 'cbd':
    case 'coastal_cbd':
      return { spacing: 50, minSep: 28, width: 9.0 };
    case 'coastal_marina':
    case 'coastal_resort':
      return { spacing: 48, minSep: 26, width: 8.2 };
    case 'old_town':
    case 'ancient_canal':
      return { spacing: 38, minSep: 22, width: 6.2 };
    case 'ancient_imperial':
      return { spacing: 48, minSep: 26, width: 8.5 };
    case 'courtyard':
      return { spacing: 52, minSep: 28, width: 7.8 };
    case 'residential_hill':
      return { spacing: 46, minSep: 25, width: 7.2 };
    case 'waterfront_park':
      return { spacing: 86, minSep: 46, width: 6.5 };
  }
}

/** Builds a smooth CS2 elevated coastal/ring expressway viaduct (`layer: 1, elevated: true`). */
function buildExpresswayViaduct(
  spec: WorldSpec,
  terrain: TerrainGrid,
  extraBridges: BridgeSegment[],
  extraEdges: RoadEdge[],
): void {
  const exp = spec.geography.expressway;
  if (!exp?.enabled) return;

  const half = spec.size / 2;
  const width = clamp(exp.lanes * 3.5 + 3.0, 12, 26);
  const clearanceY = exp.elevated ? 7.4 : 0.4;
  const samples = 24;
  const pts2d: Vec2[] = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = -half + t * spec.size;
    let z: number;
    if (exp.style === 'coastal_viaduct') {
      // Inland foothill corridor (Qingdao Jiaoning Viaduct style) arcing gently along the mountain base,
      // maintaining a clean 32-44m buffer north of the Foothill Avenue (z=-164) for twin parallel slip ramps!
      z = -196 - Math.sin(t * Math.PI) * 12;
    } else if (exp.style === 'ring_highway') {
      z = -half * 0.52 + Math.sin(t * Math.PI) * 95;
    } else {
      z = -75 + Math.sin(t * Math.PI * 2) * 55;
    }
    pts2d.push(v(clamp(x, -half, half), clamp(z, -half + 24, half - 24)));
  }

  // Smooth deck Y profile well above terrain and waterLevel (>= 7.4m clearance over foothill connectors)
  const deckPoints: Vec3[] = pts2d.map((p) => {
    const groundY = sampleTerrainTriangleElevation(terrain, p.x, p.z);
    const y = exp.elevated
      ? Math.max(groundY + clearanceY, terrain.waterLevel + 11.2)
      : Math.max(groundY + 0.35, terrain.waterLevel + 3.5);
    return { x: p.x, y, z: p.z };
  });

  // Gentle 3-tap vertical smoothing so the elevated viaduct deck flows like a real highway
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < deckPoints.length - 1; i++) {
      const groundMin = sampleTerrainElevation(terrain, deckPoints[i].x, deckPoints[i].z) + (exp.elevated ? 7.2 : 0.3);
      const smoothY = (deckPoints[i - 1].y + deckPoints[i].y * 2 + deckPoints[i + 1].y) * 0.25;
      deckPoints[i] = { ...deckPoints[i], y: Math.max(groundMin, smoothY) };
    }
  }

  const piers: Vec3[] = [];
  if (exp.elevated) {
    for (let i = 2; i < deckPoints.length - 1; i += 3) {
      const p = deckPoints[i];
      const gy = sampleTerrainElevation(terrain, p.x, p.z);
      piers.push({ x: p.x, y: gy - 1.2, z: p.z });
    }
  }

  const midDeck = deckPoints[Math.floor(deckPoints.length / 2)];
  const edgeId = 'road.expressway.0';

  extraBridges.push({
    id: 'brg.expressway.0',
    roadEdgeId: edgeId,
    start: deckPoints[0],
    end: deckPoints[deckPoints.length - 1],
    deckPoints,
    width,
    clearance: Math.max(5.5, midDeck.y - terrain.waterLevel),
    piers,
    bridgeStyle: 'modern_girder',
    hasParapet: true,
  });

  extraEdges.push({
    id: edgeId,
    from: 'exp.start',
    to: 'exp.end',
    tier: 'expressway',
    width,
    sidewalkWidth: 0.8,
    districtId: spec.districts[0].id,
    layer: 1,
    isBridge: true,
    lanes: exp.lanes,
    hasMedian: true,
    hasSidewalk: false,
    hasBikeLane: false,
    elevated: exp.elevated,
    clearanceY,
    surface: 'asphalt',
    points: deckPoints,
    corridorPolygon: bufferPolyline(pts2d, width * 0.5 + 1.0, 3) ?? [],
  });
}

/**
 * Builds up to 2 CS2-style compact, same-bank sloped expressway on/off ramps (`tier: 'ramp'`,
 * grade <= 6.5%) that peel off cleanly to the city-facing side of the elevated viaduct,
 * strictly NEVER crossing the river and NEVER crossing the expressway deck in 2D!
 */
function buildExpresswayRamps(
  spec: WorldSpec,
  terrain: TerrainGrid,
  river: RiverMeshData,
  shorelineCurve: ReadonlyArray<Vec2> | undefined,
  roadNodes: ReadonlyArray<RoadNode>,
  roadEdges: RoadEdge[],
  extraBridges: BridgeSegment[],
): void {
  const expEdge = roadEdges.find((e) => e.tier === 'expressway');
  if (!expEdge || !expEdge.elevated || expEdge.points.length < 10) return;

  const maxGrade = clamp(spec.roadEngineering?.maxRoadGrade ?? 0.068, 0.04, 0.12);
  const half = spec.size / 2 - 22;
  const expPts2d = expEdge.points.map((p) => v(p.x, p.z));
  const isCoastalViaduct = spec.geography.expressway?.style === 'coastal_viaduct';

  const rampCrossesExpressway = (pts2d: ReadonlyArray<Vec2>): boolean => {
    for (let s = 2; s < pts2d.length - 1; s++) {
      for (let k = 0; k < expPts2d.length - 1; k++) {
        if (segmentsProperlyIntersect(pts2d[s], pts2d[s + 1], expPts2d[k], expPts2d[k + 1])) {
          return true;
        }
      }
      if (s >= 4) {
        let minD = Infinity;
        for (let k = 0; k < expPts2d.length - 1; k++) {
          const d = distanceToSegment(pts2d[s].x, pts2d[s].z, expPts2d[k], expPts2d[k + 1]);
          if (d < minD) minD = d;
        }
        if (minD < 3.5) return true;
      }
    }
    return false;
  };

  const rampTouchesWater = (pts2d: ReadonlyArray<Vec2>): boolean => {
    for (let s = 1; s < pts2d.length; s++) {
      const p = pts2d[s];
      if (river.enabled) {
        const rs = sampleRiverDistance(p.x, p.z, river);
        if (rs.distance < rs.halfWidth + 5.0) return true;
      }
      if (shorelineCurve && shorelineCurve.length >= 2) {
        const cs = sampleCoastDistance(p.x, p.z, spec, shorelineCurve);
        if (cs.signedDistance < 12) return true;
      }
    }
    return false;
  };

  // Find dry surface nodes attached to avenue/arterial/collector roads
  const surfaceNodeIds = new Set<string>();
  for (const e of roadEdges) {
    if (e.isBridge || e.elevated || e.layer > 0) continue;
    if (e.tier === 'avenue' || e.tier === 'arterial' || e.tier === 'collector') {
      surfaceNodeIds.add(e.from);
      surfaceNodeIds.add(e.to);
    }
  }
  const surfaceNodes = roadNodes.filter(
    (n) =>
      !n.boundary &&
      surfaceNodeIds.has(n.id) &&
      Math.abs(n.x) < half &&
      Math.abs(n.z) < half &&
      !isWetZone(v(n.x, n.z), spec, river, shorelineCurve, 12, 16),
  );
  if (surfaceNodes.length === 0) return;

  // Compact same-bank slip-ramp anchors (West CBD off-ramp + East Marina on-ramp)
  const anchorConfigs = [
    { idxFracs: [0.06, 0.10, 0.14, 0.18, 0.24], dirSign: 1, tag: 'off' },
    { idxFracs: [0.94, 0.90, 0.86, 0.84, 0.82, 0.78, 0.72], dirSign: -1, tag: 'on' },
  ];

  const usedTargets = new Set<string>();
  let rampCount = 0;

  for (const cfg of anchorConfigs) {
    let bestPlan: {
      anchor: Vec3;
      target: RoadNode;
      pts2d: Vec2[];
      totalLen: number;
      score: number;
    } | null = null;

    for (const frac of cfg.idxFracs) {
      const aIdx = clamp(Math.round(frac * (expEdge.points.length - 1)), 2, expEdge.points.length - 3);
      const anchor = expEdge.points[aIdx];
      const nextPt = expEdge.points[aIdx + cfg.dirSign];
      const expTan = normalize(v(nextPt.x - anchor.x, nextPt.z - anchor.z));
      const anchorRiverSide = river.enabled ? sampleRiverDistance(anchor.x, anchor.z, river).side : 0;

      // Offset slip-ramp root cleanly to the southern/city-facing side of the viaduct
      const southNormal = expTan.x >= 0 ? v(-expTan.z, expTan.x) : v(expTan.z, -expTan.x);
      const sideSign = southNormal.z >= 0 ? 1 : -1;
      const citySideN = scale(southNormal, sideSign);

      for (const cand of surfaceNodes) {
        if (usedTargets.has(cand.id)) continue;
        // Same-bank invariant: NEVER cross the river on a highway ramp!
        if (river.enabled) {
          const candSide = sampleRiverDistance(cand.x, cand.z, river).side;
          if (candSide !== anchorRiverSide) continue;
        }
        // For coastal foothill viaduct, keep ramps cleanly on the south urban side!
        if (isCoastalViaduct && cand.z < anchor.z + 14) continue;

        const dx = cand.x - anchor.x;
        const dz = cand.z - anchor.z;
        const horiz = Math.hypot(dx, dz);
        const dy = Math.abs(anchor.y - cand.y);
        const minRun = Math.max(92, (dy * 1.08) / maxGrade);
        const maxRun = Math.max(minRun + 95, 255);
        if (horiz < minRun || horiz > maxRun) continue;

        const toCand = v(dx / horiz, dz / horiz);
        const forwardDot = dot(toCand, expTan);
        if (forwardDot < 0.45) continue; // sleek parallel slip-ramp divergence

        const latOffset = Math.abs(dx * -expTan.z + dz * expTan.x);
        const maxLat = isCoastalViaduct ? 58 : 125;
        if (latOffset < 12 || latOffset > maxLat) continue;

        // Build smooth cubic Bezier peeling off along the city-facing side of the expressway
        const p0 = add(v(anchor.x, anchor.z), scale(citySideN, expEdge.width * 0.25));
        const p3 = v(cand.x, cand.z);
        const chordLen = dist(p0, p3);
        const p1 = add(add(p0, scale(expTan, chordLen * 0.4)), scale(citySideN, 8.0));
        const endDir = normalize(sub(p3, p1));
        const p2 = sub(p3, scale(endDir, chordLen * 0.34));

        const steps = 18;
        const pts2d: Vec2[] = [];
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          pts2d.push(
            v(
              u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
              u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z,
            ),
          );
        }

        if (rampCrossesExpressway(pts2d) || rampTouchesWater(pts2d)) continue;

        let totalLen = 0;
        for (let s = 1; s <= steps; s++) totalLen += dist(pts2d[s - 1], pts2d[s]);
        if (totalLen < minRun * 0.96) continue;

        const score = forwardDot * 70 - Math.abs(latOffset - 32) * 0.8 - Math.abs(totalLen - (minRun + 22)) * 0.3;
        if (!bestPlan || score > bestPlan.score) {
          bestPlan = { anchor, target: cand, pts2d, totalLen, score };
        }
      }
    }

    if (!bestPlan) continue;
    usedTargets.add(bestPlan.target.id);

    const { anchor, target, pts2d, totalLen } = bestPlan;
    const steps = pts2d.length - 1;
    const cumLen: number[] = [0];
    for (let s = 1; s <= steps; s++) cumLen.push(cumLen[s - 1] + dist(pts2d[s - 1], pts2d[s]));

    const yStart = anchor.y;
    const yEnd = Math.max(
      terrain.waterLevel + 1.6,
      sampleTerrainTriangleElevation(terrain, target.x, target.z) + 0.18,
    );
    const deckPoints: Vec3[] = [];
    for (let s = 0; s <= steps; s++) {
      const u = cumLen[s] / totalLen;
      const smooth = u * u * (3 - 2 * u);
      const frac = 0.72 * u + 0.28 * smooth;
      const targetY = yStart + (yEnd - yStart) * frac;
      const groundY = sampleTerrainTriangleElevation(terrain, pts2d[s].x, pts2d[s].z);
      const y = s === 0 ? yStart : s === steps ? yEnd : Math.max(groundY + 0.35, targetY);
      deckPoints.push({ x: pts2d[s].x, y, z: pts2d[s].z });
    }

    // Clamp consecutive vertical deltas strictly <= maxGrade * 0.92 * segLen
    for (let pass = 0; pass < 4; pass++) {
      for (let s = 1; s < steps; s++) {
        const segLen = dist(pts2d[s - 1], pts2d[s]);
        const maxDy = segLen * maxGrade * 0.92;
        const prevY = deckPoints[s - 1].y;
        const curY = deckPoints[s].y;
        if (Math.abs(curY - prevY) > maxDy) {
          deckPoints[s] = { ...deckPoints[s], y: prevY + Math.sign(curY - prevY) * maxDy };
        }
      }
      for (let s = steps - 1; s >= 1; s--) {
        const segLen = dist(pts2d[s], pts2d[s + 1]);
        const maxDy = segLen * maxGrade * 0.92;
        const nextY = deckPoints[s + 1].y;
        const curY = deckPoints[s].y;
        if (Math.abs(curY - nextY) > maxDy) {
          deckPoints[s] = { ...deckPoints[s], y: nextY + Math.sign(curY - nextY) * maxDy };
        }
      }
    }

    const piers: Vec3[] = [];
    for (let s = 3; s <= steps - 4; s += 3) {
      const p = deckPoints[s];
      const gy = sampleTerrainTriangleElevation(terrain, p.x, p.z);
      if (p.y - gy >= 2.6) piers.push({ x: p.x, y: gy - 1.0, z: p.z });
    }

    const rampW = 8.4;
    const edgeId = `road.ramp.${rampCount}`;
    const midPt = deckPoints[Math.floor(deckPoints.length / 2)];

    extraBridges.push({
      id: `brg.ramp.${rampCount}`,
      roadEdgeId: edgeId,
      start: deckPoints[0],
      end: deckPoints[deckPoints.length - 1],
      deckPoints,
      width: rampW,
      clearance: Math.max(3.5, midPt.y - terrain.waterLevel),
      piers,
      bridgeStyle: 'modern_girder',
      hasParapet: true,
    });

    roadEdges.push({
      id: edgeId,
      from: `exp.anchor.${cfg.tag}`,
      to: target.id,
      tier: 'ramp',
      width: rampW,
      sidewalkWidth: 0.6,
      districtId: classifyDistrict(midPt.x, midPt.z, spec).id,
      layer: 1,
      isBridge: true,
      lanes: 2,
      hasMedian: false,
      hasSidewalk: false,
      hasBikeLane: false,
      elevated: true,
      clearanceY: Math.max(4.8, midPt.y - sampleTerrainTriangleElevation(terrain, midPt.x, midPt.z)),
      surface: 'asphalt',
      rawLength: Number(totalLen.toFixed(2)),
      trimStart: 0,
      trimEnd: 0,
      points: deckPoints,
      corridorPolygon: bufferPolyline(pts2d, rampW * 0.5 + 1.2, 3) ?? [],
    });

    rampCount++;
  }
}

// ---------------------------------------------------------------------------
// Authentic Chicago Loop Jefferson Grid, Alleys, Bascule Bridges & Elevated "L"
// ---------------------------------------------------------------------------

function makeChicagoBasculeBridge(
  id: string,
  roadEdgeId: string,
  a: Vec2,
  b: Vec2,
  width: number,
  terrain: TerrainGrid,
): BridgeSegment {
  const yStart = Math.max(terrain.waterLevel + 3.0, sampleTerrainTriangleElevation(terrain, a.x, a.z));
  const yEnd = Math.max(terrain.waterLevel + 3.0, sampleTerrainTriangleElevation(terrain, b.x, b.z));
  const deckMid = Math.max(yStart + 0.9, yEnd + 0.9, terrain.waterLevel + 3.95);
  const segs = 10;
  const deckPoints: Vec3[] = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const linY = yStart + (yEnd - yStart) * t;
    const camber = Math.sin(t * Math.PI) * Math.max(0.75, deckMid - linY);
    deckPoints.push({ x, y: linY + camber, z });
  }
  const midY = deckPoints[Math.floor(segs / 2)].y;
  // Twin bascule trunnion piers right at riverbanks leaving wide central navigable channel!
  const piers: Vec3[] = [0.22, 0.78].map((pf) => {
    const px = a.x + (b.x - a.x) * pf;
    const pz = a.z + (b.z - a.z) * pf;
    return { x: px, y: terrain.waterLevel - 2.4, z: pz };
  });
  return {
    id,
    roadEdgeId,
    start: deckPoints[0],
    end: deckPoints[deckPoints.length - 1],
    deckPoints,
    width,
    clearance: Math.max(3.6, midY - terrain.waterLevel),
    piers,
    bridgeStyle: 'chicago_bascule',
    hasBridgehouses: true,
    hasParapet: true,
  };
}

/**
 * Builds the iconic Chicago Loop Jefferson Grid (`~74–94m` orthogonal blocks), Wacker Drive riverfront
 * drive, Michigan Avenue Cultural Mile, Lake Shore Drive, 6m mid-block Loop alleys, and 13 rhythmic
 * Chicago trunnion bascule truss bridges across the Main, South & North Branches (0 dead-ends!).
 */
function buildChicagoLoopRoads(
  builder: SpatialRoadBuilder,
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  extraBridges: BridgeSegment[],
): void {
  const { terrain, river } = terrainOut;
  const half = spec.size / 2;
  const s = spec.size / 800;

  // Exact River Centerline Equations matching `buildChicagoYRiver`
  const zMain = -82 * s;
  const xSouth = -168 * s;
  const nbSlopeX = (-256 * s - xSouth) / (-half - zMain);
  const xNorthBranchAtZ = (z: number) => xSouth + (z - zMain) * nbSlopeX;

  const laySegmentLine = (
    a: Vec2,
    b: Vec2,
    cls: PlanarRoadClass,
    tier: RoadTier,
    width: number,
    hasMedian: boolean,
  ) => {
    const total = dist(a, b);
    if (total < 4) return;
    const aNode = builder.addNode(a, 4.0);
    const bNode = builder.addNode(b, 4.0);
    if (aNode.id === bNode.id) return;
    const mx = (aNode.x + bNode.x) * 0.5;
    const mz = (aNode.z + bNode.z) * 0.5;
    const dId = classifyDistrict(mx, mz, spec).id;
    builder.addSegment(aNode, bNode, cls, width, dId, {
      meta: {
        tier,
        lanes: tier === 'avenue' ? 4 : tier === 'arterial' ? 3 : tier === 'alley' ? 1 : 2,
        hasMedian,
        hasSidewalk: tier !== 'alley',
        surface: 'asphalt',
      },
    });
  };

  const addBasculeBridge = (
    id: string,
    roadEdgeId: string,
    a: Vec2,
    b: Vec2,
    width: number,
    tier: 'avenue' | 'arterial',
  ) => {
    const brg = makeChicagoBasculeBridge(id, roadEdgeId, a, b, width, terrain);
    extraBridges.push(brg);
    const aNode = builder.addNode(a, 6);
    const bNode = builder.addNode(b, 6);
    const mx = (a.x + b.x) * 0.5;
    const mz = (a.z + b.z) * 0.5;
    builder.addSegment(aNode, bNode, 'arterial', width, classifyDistrict(mx, mz, spec).id, {
      id: roadEdgeId,
      layer: 1,
      isBridge: true,
      meta: {
        tier,
        lanes: tier === 'avenue' ? 4 : 3,
        hasMedian: false,
        hasSidewalk: true,
        surface: 'asphalt',
      },
    });
  };

  // Key Chicago Coordinates (flush with Riverwalk bulkheads!)
  const zKinzie = -120 * s; // Main Branch North Bank (flush with North Riverwalk at -110.5!)
  const zWackerN = -44 * s; // Upper Wacker Drive North (flush with South Riverwalk at -53.5!)
  const zLake = 26 * s; // Lake St (North "L" Leg)
  const zMadison = 106 * s; // Madison / Monroe St (Central Loop Axis -> Buckingham Fountain!)
  const zVanBuren = 186 * s; // Van Buren St (South "L" Leg)
  const zHarrison = 274 * s; // Harrison / Balbo Dr
  const zRoosevelt = 358 * s; // Roosevelt Rd
  const zGrand = -208 * s; // River North Grand Ave
  const zChicagoAve = -302 * s; // River North Chicago Ave
  const zDivision = -384 * s; // River North North Edge

  const xAshland = -370 * s;
  const xHalsted = -296 * s;
  const xCanal = -204 * s; // South Branch West Bank (flush with West Riverwalk at -194!)
  const xWackerW = -132.5 * s; // West Wacker Drive (flush with East Riverwalk at -142!)
  const xWells = -54 * s; // Wells St (West "L" Leg)
  const xDearborn = 20 * s; // Dearborn / State St
  const xWabash = 94 * s; // Wabash Ave (East "L" Leg)
  const xMichigan = 154 * s; // Michigan Avenue Cultural Mile
  const xLsd = 244 * s; // Lake Shore Drive (hugging Lake Michigan seawall!)

  // 1. North-South Avenues + 6 Rhythmic Main Branch Chicago Bascule Bridges!
  const nsMainAvenues: Array<{
    key: string;
    x: number;
    width: number;
    tier: 'avenue' | 'arterial';
    median: boolean;
    bridgeId: string;
  }> = [
    { key: 'wacker', x: xWackerW, width: 14, tier: 'arterial', median: false, bridgeId: 'brg.bascule.wacker' },
    { key: 'wells', x: xWells, width: 16, tier: 'avenue', median: true, bridgeId: 'brg.bascule.wells' },
    { key: 'dearborn', x: xDearborn, width: 16, tier: 'avenue', median: true, bridgeId: 'brg.bascule.dearborn' },
    { key: 'wabash', x: xWabash, width: 16, tier: 'avenue', median: false, bridgeId: 'brg.bascule.wabash' },
    { key: 'michigan', x: xMichigan, width: 20, tier: 'avenue', median: true, bridgeId: 'brg.bascule.michigan' },
    { key: 'lsd', x: xLsd, width: 18, tier: 'avenue', median: true, bridgeId: 'brg.coastal.mouth' },
  ];

  for (const col of nsMainAvenues) {
    // North of Main Branch (River North / Streeterville)
    laySegmentLine(v(col.x, -half), v(col.x, zKinzie), 'arterial', col.tier, col.width, col.median);
    // Iconic Chicago Bascule Bridge across Main Branch (`zKinzie -> zWackerN`)
    addBasculeBridge(
      col.bridgeId,
      `road.bridge.${col.key}`,
      v(col.x, zKinzie),
      v(col.x, zWackerN),
      col.width,
      col.tier,
    );
    // South of Main Branch (The Loop + South Loop + Grant Park borders)
    laySegmentLine(v(col.x, zWackerN), v(col.x, half), 'arterial', col.tier, col.width, col.median);
  }

  // West Loop North-South streets (100% West of South & North Branches!)
  laySegmentLine(v(xAshland, -half), v(xAshland, half), 'collector', 'collector', 12, false);
  laySegmentLine(v(xHalsted, -half), v(xHalsted, half), 'arterial', 'avenue', 16, true);
  // Canal St along South Branch West Riverwalk (`z = -44 -> +400`), curving cleanly around Wolf Point West
  laySegmentLine(v(xCanal, zWackerN), v(xCanal, half), 'arterial', 'arterial', 14, false);
  // North Branch West Riverfront connector tying Canal St smoothly up to Grand Ave
  laySegmentLine(v(xCanal, zWackerN), v(xNorthBranchAtZ(zGrand) - 34 * s, zGrand), 'collector', 'collector', 12, false);

  // 2. East-West Riverfront Drives (Upper Wacker Drive North & Kinzie St)
  laySegmentLine(v(xWackerW, zWackerN), v(xLsd, zWackerN), 'arterial', 'arterial', 14, false);
  laySegmentLine(v(xWackerW, zKinzie), v(xLsd, zKinzie), 'arterial', 'arterial', 14, false);
  // West Loop connection into Canal St at Upper Wacker latitude
  laySegmentLine(v(-half, zWackerN), v(xCanal, zWackerN), 'collector', 'collector', 12, false);

  // 3. East-West Loop & South Loop Avenues + 5 South Branch Bascule Bridges!
  const ewSouthAvenues: Array<{
    key: string;
    z: number;
    width: number;
    median: boolean;
    crossPark: boolean;
  }> = [
    { key: 'lake', z: zLake, width: 16, median: false, crossPark: true },
    { key: 'madison', z: zMadison, width: 16, median: true, crossPark: false }, // Stops at Michigan Ave facing Buckingham Fountain!
    { key: 'vanburen', z: zVanBuren, width: 16, median: false, crossPark: true },
    { key: 'harrison', z: zHarrison, width: 16, median: true, crossPark: true },
    { key: 'roosevelt', z: zRoosevelt, width: 16, median: false, crossPark: true },
  ];

  for (const row of ewSouthAvenues) {
    // West Loop approach (`-half -> Canal St`)
    laySegmentLine(v(-half, row.z), v(xCanal, row.z), 'arterial', 'avenue', row.width, row.median);
    // Chicago Bascule Bridge across South Branch (`Canal St -> West Wacker Dr`)
    addBasculeBridge(
      `brg.bascule.${row.key}`,
      `road.bridge.${row.key}`,
      v(xCanal, row.z),
      v(xWackerW, row.z),
      row.width,
      'avenue',
    );
    // The Loop / South Loop (`West Wacker Dr -> Michigan Ave`)
    laySegmentLine(v(xWackerW, row.z), v(xMichigan, row.z), 'arterial', 'avenue', row.width, row.median);
    // Grant Park formal east-west parkway connectors (`Michigan Ave -> Lake Shore Drive`)
    if (row.crossPark) {
      laySegmentLine(v(xMichigan, row.z), v(xLsd, row.z), 'collector', 'collector', 12, false);
    }
  }

  // 4. River North East-West Avenues + 2 North Branch Bascule Bridges!
  const ewNorthAvenues: Array<{ key: string; z: number; width: number; median: boolean }> = [
    { key: 'grand', z: zGrand, width: 16, median: false },
    { key: 'chicago', z: zChicagoAve, width: 16, median: true },
  ];
  for (const row of ewNorthAvenues) {
    const nbX = xNorthBranchAtZ(row.z);
    const wAbut = Math.max(xHalsted + 18 * s, nbX - 34 * s);
    const eAbut = Math.min(xWackerW - 14 * s, nbX + 34 * s);
    laySegmentLine(v(-half, row.z), v(wAbut, row.z), 'arterial', 'avenue', row.width, row.median);
    if (river.enabled) {
      addBasculeBridge(
        `brg.bascule.${row.key}`,
        `road.bridge.${row.key}`,
        v(wAbut, row.z),
        v(eAbut, row.z),
        row.width,
        'avenue',
      );
    }
    laySegmentLine(v(eAbut, row.z), v(xLsd, row.z), 'arterial', 'avenue', row.width, row.median);
  }

  // Northern boundary collector (`z = -384`) East & West of North Branch
  const nbDivX = xNorthBranchAtZ(zDivision);
  laySegmentLine(v(-half, zDivision), v(Math.min(xHalsted, nbDivX - 34 * s), zDivision), 'collector', 'collector', 12, false);
  laySegmentLine(v(Math.max(xWackerW, nbDivX + 34 * s), zDivision), v(xLsd, zDivision), 'collector', 'collector', 12, false);

  // 5. Authentic 6m Mid-Block Chicago Asphalt Alleys (`tier: 'alley'`) inside core Loop & River North blocks!
  // Keeps Willis Tower superblock (`[-132.5..-54, +106..+186]`) and Daley Plaza (`[+20..+94, +26..+106]`) undivided!
  const alleys: Array<[Vec2, Vec2]> = [
    // Loop alleys
    [v(-93 * s, zWackerN), v(-93 * s, zLake)],
    [v(-17 * s, zWackerN), v(-17 * s, zLake)],
    [v(57 * s, zWackerN), v(57 * s, zLake)],
    [v(-17 * s, zMadison), v(-17 * s, zVanBuren)],
    [v(57 * s, zMadison), v(57 * s, zVanBuren)],
    [v(124 * s, zLake), v(124 * s, zMadison)],
    // River North alleys
    [v(-17 * s, zGrand), v(-17 * s, zKinzie)],
    [v(57 * s, zGrand), v(57 * s, zKinzie)],
    [v(124 * s, zGrand), v(124 * s, zKinzie)],
    // South Loop alley
    [v(57 * s, zVanBuren), v(57 * s, zHarrison)],
  ];
  for (const [a, b] of alleys) {
    laySegmentLine(a, b, 'alley', 'alley', 6.0, false);
  }
}

/**
 * Synthesizes the iconic Chicago Elevated Steel "L" Loop (`tier: 'elevated_rail'`, `layer: 1`,
 * `elevated: true`, `clearanceY = 5.8m`) centered strictly over Wells / Lake / Wabash / Van Buren
 * with smooth rounded corner viaducts and 4 mid-block elevated CTA Transit Stations (ZERO building collisions!).
 */
function buildElevatedLoopRail(
  spec: WorldSpec,
  terrain: TerrainGrid,
  extraBridges: BridgeSegment[],
  extraEdges: RoadEdge[],
): TransitStationData[] {
  const el = spec.geography.elevatedLoop;
  if (!el?.enabled) return [];

  const s = spec.size / 800;
  const clearanceY = el.clearanceY ?? 5.8;
  const xW = -54 * s; // Wells St
  const xE = 94 * s; // Wabash Ave
  const zN = 26 * s; // Lake St
  const zS = 186 * s; // Van Buren St
  const cornerR = 6.5 * s;
  const railW = 7.6;

  // Build closed CW loop polyline with smooth rounded corners over the 4 Loop intersections
  const loop2d: Vec2[] = [];
  const pushStraight = (a: Vec2, b: Vec2, segs: number) => {
    for (let i = 0; i <= segs; i++) {
      if (i === 0 && loop2d.length > 0) continue;
      const t = i / segs;
      loop2d.push(v(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
    }
  };
  const pushArc = (cx: number, cz: number, a0: number, a1: number, steps = 4) => {
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ang = a0 + (a1 - a0) * t;
      loop2d.push(v(cx + Math.cos(ang) * cornerR, cz + Math.sin(ang) * cornerR));
    }
  };

  // North leg (Lake St: West -> East)
  pushStraight(v(xW + cornerR, zN), v(xE - cornerR, zN), 10);
  // NE corner (Lake & Wabash)
  pushArc(xE - cornerR, zN + cornerR, -Math.PI * 0.5, 0);
  // East leg (Wabash Ave: North -> South)
  pushStraight(v(xE, zN + cornerR), v(xE, zS - cornerR), 10);
  // SE corner (Wabash & Van Buren)
  pushArc(xE - cornerR, zS - cornerR, 0, Math.PI * 0.5);
  // South leg (Van Buren St: East -> West)
  pushStraight(v(xE - cornerR, zS), v(xW + cornerR, zS), 10);
  // SW corner (Van Buren & Wells)
  pushArc(xW + cornerR, zS - cornerR, Math.PI * 0.5, Math.PI);
  // West leg (Wells St: South -> North)
  pushStraight(v(xW, zS - cornerR), v(xW, zN + cornerR), 10);
  // NW corner (Wells & Lake) closing seamlessly back to start
  pushArc(xW + cornerR, zN + cornerR, Math.PI, Math.PI * 1.5);

  const deckPoints: Vec3[] = loop2d.map((p) => {
    const gy = sampleTerrainTriangleElevation(terrain, p.x, p.z);
    return { x: p.x, y: Number((gy + clearanceY).toFixed(2)), z: p.z };
  });

  // Elevated steel column bents spaced strictly along street straightaways (avoiding intersection centers!)
  const piers: Vec3[] = [];
  for (let i = 1; i < deckPoints.length - 1; i += 2) {
    const p = deckPoints[i];
    // Skip right on top of the 4 corner or mid-block cross-street centers
    const nearCrossX = Math.abs(p.x - 20 * s) < 9 * s;
    const nearCrossZ = Math.abs(p.z - 106 * s) < 9 * s;
    const nearCorner =
      (Math.abs(p.x - xW) < 11 * s || Math.abs(p.x - xE) < 11 * s) &&
      (Math.abs(p.z - zN) < 11 * s || Math.abs(p.z - zS) < 11 * s);
    if (nearCrossX || nearCrossZ || nearCorner) continue;
    const gy = sampleTerrainTriangleElevation(terrain, p.x, p.z);
    piers.push({ x: p.x, y: gy - 0.5, z: p.z });
  }

  const edgeId = 'road.elevated_loop.0';
  const deckYAvg = deckPoints[0]?.y ?? terrain.waterLevel + 3.1 + clearanceY;

  extraBridges.push({
    id: 'brg.elevated_loop.0',
    roadEdgeId: edgeId,
    start: deckPoints[0],
    end: deckPoints[deckPoints.length - 1],
    deckPoints,
    width: railW,
    clearance: clearanceY,
    piers,
    bridgeStyle: 'modern_girder',
    hasParapet: true,
  });

  extraEdges.push({
    id: edgeId,
    from: 'lrail.nw',
    to: 'lrail.nw',
    tier: 'elevated_rail',
    width: railW,
    sidewalkWidth: 0.4,
    districtId: 'd_coastal_cbd',
    layer: 1,
    isBridge: true,
    lanes: 2,
    hasMedian: false,
    hasSidewalk: false,
    hasBikeLane: false,
    elevated: true,
    clearanceY,
    surface: 'asphalt',
    points: deckPoints,
    corridorPolygon: [],
  });

  // 4 Iconic Elevated CTA Loop Stations centered over straight mid-block street corridors!
  const stationY = (x: number, z: number) =>
    Number((sampleTerrainTriangleElevation(terrain, x, z) + clearanceY).toFixed(2));
  const stations: TransitStationData[] = [
    {
      id: 'cta.state_lake',
      name: 'State/Lake',
      x: 57 * s,
      y: stationY(57 * s, zN),
      z: zN,
      length: 34 * s,
      width: 12.0,
      rotationY: Math.PI * 0.5,
    },
    {
      id: 'cta.adams_wabash',
      name: 'Adams/Wabash',
      x: xE,
      y: stationY(xE, 66 * s),
      z: 66 * s,
      length: 34 * s,
      width: 12.0,
      rotationY: 0,
    },
    {
      id: 'cta.lasalle_vanburen',
      name: 'LaSalle/Van Buren',
      x: -17 * s,
      y: stationY(-17 * s, zS),
      z: zS,
      length: 34 * s,
      width: 12.0,
      rotationY: Math.PI * 0.5,
    },
    {
      id: 'cta.quincy_wells',
      name: 'Quincy/Wells',
      x: xW,
      y: stationY(xW, 146 * s),
      z: 146 * s,
      length: 34 * s,
      width: 12.0,
      rotationY: 0,
    },
  ];
  void deckYAvg;
  return stations;
}

// ---------------------------------------------------------------------------
// Real-World Coastal City Road Network (Qingdao Fushan Bay / Xiamen Huandao)
// ---------------------------------------------------------------------------

function makeArchBridgeSegment(
  id: string,
  roadEdgeId: string,
  a: Vec2,
  b: Vec2,
  width: number,
  terrain: TerrainGrid,
): BridgeSegment {
  const yStart = Math.max(terrain.waterLevel + 2.0, sampleTerrainTriangleElevation(terrain, a.x, a.z));
  const yEnd = Math.max(terrain.waterLevel + 2.0, sampleTerrainTriangleElevation(terrain, b.x, b.z));
  const baseDeck = Math.max(yStart, yEnd);
  const archPeak = Math.max(baseDeck + 2.2, terrain.waterLevel + 6.4);
  const segs = 10;
  const deckPoints: Vec3[] = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const linY = yStart + (yEnd - yStart) * t;
    const arch = Math.sin(t * Math.PI) * Math.max(1.4, archPeak - linY);
    deckPoints.push({ x, y: linY + arch, z });
  }
  const midY = deckPoints[Math.floor(segs / 2)].y;
  const piers: Vec3[] = [0.33, 0.67].map((pf) => {
    const px = a.x + (b.x - a.x) * pf;
    const pz = a.z + (b.z - a.z) * pf;
    return { x: px, y: sampleTerrainTriangleElevation(terrain, px, pz) - 1.2, z: pz };
  });
  return {
    id,
    roadEdgeId,
    start: deckPoints[0],
    end: deckPoints[deckPoints.length - 1],
    deckPoints,
    width,
    clearance: Math.max(3.6, midY - terrain.waterLevel),
    piers,
    bridgeStyle: 'modern_girder',
    hasParapet: true,
  };
}

/**
 * Synthesizes a cohesive real-world coastal city road hierarchy modeled on
 * Qingdao Fushan Bay (青岛浮山湾) & Xiamen Huandao Road (厦门环岛路):
 * 1. Continuous unbroken bayfront scenic boulevard + signature river-mouth estuary bridge.
 * 2. Inland foothill avenue (receiving same-bank expressway slip ramps) + aligned river bridges.
 * 3. West Bayfront CBD tight orthogonal downtown grid + inland roundabout hub.
 * 4. East Marina & Sandy Cove concentric bay-parallel curves + rhythmic sea-view radials.
 * 5. Northern Foothills closed elevation-contour serpentine mountain loops (100% cycle-anchored!).
 */
function buildModernCoastalRoads(
  builder: SpatialRoadBuilder,
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  extraBridges: BridgeSegment[],
): void {
  const { terrain, river, bridges, shorelineCurve } = terrainOut;
  const coast = spec.geography.coast!;
  const half = spec.size / 2;
  const scaleF = spec.size / 800;

  // Interpolate shoreline Z at any X along the south/bay coast
  const coastPoints = (shorelineCurve ?? []).slice().sort((a, b) => a.x - b.x);
  const zCoastAtX = (x: number): number => {
    if (coastPoints.length < 2) return coast.shorelineOffset;
    if (x <= coastPoints[0].x) return coastPoints[0].z;
    if (x >= coastPoints[coastPoints.length - 1].x) return coastPoints[coastPoints.length - 1].z;
    for (let i = 0; i < coastPoints.length - 1; i++) {
      const a = coastPoints[i];
      const b = coastPoints[i + 1];
      if (x >= a.x && x <= b.x) {
        const t = (x - a.x) / Math.max(1e-4, b.x - a.x);
        return a.z + (b.z - a.z) * t;
      }
    }
    return coast.shorelineOffset;
  };

  // Interpolate river centerline X at any Z
  const riverPtsByZ = river.enabled ? river.centerline.slice().sort((a, b) => a.z - b.z) : [];
  const xRiverAtZ = (z: number): number => {
    if (riverPtsByZ.length < 2) return 0;
    if (z <= riverPtsByZ[0].z) return riverPtsByZ[0].x;
    if (z >= riverPtsByZ[riverPtsByZ.length - 1].z) return riverPtsByZ[riverPtsByZ.length - 1].x;
    for (let i = 0; i < riverPtsByZ.length - 1; i++) {
      const a = riverPtsByZ[i];
      const b = riverPtsByZ[i + 1];
      if (z >= a.z && z <= b.z) {
        const t = (z - a.z) / Math.max(1e-4, b.z - a.z);
        return a.x + (b.x - a.x) * t;
      }
    }
    return 0;
  };

  const layPolyline = (
    pts: ReadonlyArray<Vec2>,
    cls: PlanarRoadClass,
    tier: RoadTier,
    width: number,
    hasMedian: boolean,
    snapRadius = 5.5,
  ): PlanarNode[] => {
    const out: PlanarNode[] = [];
    let prev: PlanarNode | null = null;
    for (const rawPt of pts) {
      if (Math.abs(rawPt.x) > half + 1 || Math.abs(rawPt.z) > half + 1) {
        prev = null;
        continue;
      }
      if (isWetZone(rawPt, spec, river, shorelineCurve, 8.5, 11.5)) {
        prev = null;
        continue;
      }
      const node = builder.addNode(rawPt, snapRadius);
      if (prev && prev.id !== node.id) {
        const midX = (prev.x + node.x) * 0.5;
        const midZ = (prev.z + node.z) * 0.5;
        if (!isWetZone(v(midX, midZ), spec, river, shorelineCurve, 6.5, 9.0)) {
          const dId = classifyDistrict(midX, midZ, spec).id;
          builder.addSegment(prev, node, cls, width, dId, {
            meta: {
              tier,
              lanes: tier === 'avenue' ? 4 : tier === 'arterial' ? 3 : 2,
              hasMedian,
              hasSidewalk: true,
              surface: 'asphalt',
            },
          });
        }
      }
      out.push(node);
      prev = node;
    }
    return out;
  };

  const layStraight = (
    a: Vec2,
    b: Vec2,
    cls: PlanarRoadClass,
    tier: RoadTier,
    width: number,
    hasMedian: boolean,
    stepLen = 26,
  ): PlanarNode[] => {
    const total = dist(a, b);
    const steps = Math.max(2, Math.ceil(total / stepLen));
    const pts: Vec2[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      pts.push(v(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
    }
    return layPolyline(pts, cls, tier, width, hasMedian);
  };

  const addCrossRiverBridge = (
    id: string,
    roadEdgeId: string,
    zCross: number,
    width: number,
    tier: 'avenue' | 'arterial' | 'collector',
  ): { westNode: PlanarNode; eastNode: PlanarNode } | null => {
    if (!river.enabled) return null;
    const rx = xRiverAtZ(zCross);
    const rs = sampleRiverDistance(rx, zCross, river);
    const reach = Math.max(rs.halfWidth, river.width * 0.5) + 15;
    const wPt = v(clamp(rx - reach, -half + 12, half - 12), zCross);
    const ePt = v(clamp(rx + reach, -half + 12, half - 12), zCross);
    const brg = makeArchBridgeSegment(id, roadEdgeId, wPt, ePt, width, terrain);
    extraBridges.push(brg);
    const wNode = builder.addNode(wPt, 8);
    const eNode = builder.addNode(ePt, 8);
    const dId = classifyDistrict(rx, zCross, spec).id;
    builder.addSegment(wNode, eNode, tier === 'collector' ? 'collector' : 'arterial', width, dId, {
      id: roadEdgeId,
      layer: 1,
      isBridge: true,
      meta: {
        tier,
        lanes: tier === 'avenue' ? 4 : 2,
        hasMedian: false,
        hasSidewalk: true,
        surface: 'asphalt',
      },
    });
    return { westNode: wNode, eastNode: eNode };
  };

  // 1. Unbroken Scenic Bayfront Boulevard (东海路 / 环岛路) + Signature River-Mouth Estuary Bridge!
  const blvdOffset = Math.max(16.5, coast.beachWidth * 0.78);
  const blvdPtsWest: Vec2[] = [];
  const blvdPtsEast: Vec2[] = [];
  let passedRiverMouth = false;

  if (shorelineCurve && shorelineCurve.length >= 4) {
    for (let i = 0; i < shorelineCurve.length; i += 2) {
      const pt = shorelineCurve[i];
      if (Math.abs(pt.x) > half + 8 || Math.abs(pt.z) > half + 8) continue;
      const cs = sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve);
      const roadPt = add(pt, scale(cs.inlandNormal, blvdOffset));
      if (Math.abs(roadPt.x) > half || Math.abs(roadPt.z) > half) continue;

      if (river.enabled) {
        const rs = sampleRiverDistance(roadPt.x, roadPt.z, river);
        if (rs.distance < rs.halfWidth + 11.5) {
          passedRiverMouth = true;
          continue;
        }
      }
      if (!passedRiverMouth) blvdPtsWest.push(roadPt);
      else blvdPtsEast.push(roadPt);
    }
  }

  const westBlvdNodes = layPolyline(blvdPtsWest, 'waterfront', 'avenue', 14.4, true, 5.0);
  const eastBlvdNodes = layPolyline(blvdPtsEast, 'waterfront', 'avenue', 14.4, true, 5.0);

  // Bridge the West & East Bayfront Boulevards directly across the river mouth!
  if (river.enabled && westBlvdNodes.length > 0 && eastBlvdNodes.length > 0) {
    const wEnd = westBlvdNodes[westBlvdNodes.length - 1];
    const eStart = eastBlvdNodes[0];
    const mouthBrg = makeArchBridgeSegment(
      'brg.coastal.mouth',
      'road.bridge.coastal.mouth',
      v(wEnd.x, wEnd.z),
      v(eStart.x, eStart.z),
      14.4,
      terrain,
    );
    extraBridges.push(mouthBrg);
    builder.addSegment(wEnd, eStart, 'arterial', 14.4, classifyDistrict(0, wEnd.z, spec).id, {
      id: mouthBrg.roadEdgeId,
      layer: 1,
      isBridge: true,
      meta: { tier: 'avenue', lanes: 4, hasMedian: false, hasSidewalk: true, surface: 'asphalt' },
    });
  }

  // 2. Riverfront Parkways flanking both banks from the bay mouth north to the foothills
  if (river.enabled && river.centerline.length >= 4) {
    const bankOffset = 10.5;
    for (const sideSign of [-1, 1] as const) {
      const bankPts: Vec2[] = [];
      for (let i = 0; i < river.centerline.length; i += 2) {
        const c = river.centerline[i];
        const bank = sideSign === 1 ? river.leftBank[i] : river.rightBank[i];
        const outDir = normalize(sub(bank, c));
        const pt = add(bank, scale(outDir, bankOffset));
        if (Math.abs(pt.x) > half - 2 || Math.abs(pt.z) > half - 2) continue;
        if (shorelineCurve && sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve).signedDistance < blvdOffset - 2) {
          continue;
        }
        bankPts.push(pt);
      }
      layPolyline(bankPts, 'waterfront', 'waterfront', 10.4, false, 6.0);
    }
  }

  // 3. Register aligned urban river bridges from terrainOut (`brg.0` at z≈-62, `brg.1` at z≈+28)
  const bridgeZs: number[] = [];
  for (const brg of bridges) {
    const sPt = v(brg.start.x, brg.start.z);
    const ePt = v(brg.end.x, brg.end.z);
    const sNode = builder.addNode(sPt, 9);
    const eNode = builder.addNode(ePt, 9);
    const midZ = (sPt.z + ePt.z) * 0.5;
    bridgeZs.push(midZ);
    builder.addSegment(sNode, eNode, 'arterial', brg.width, classifyDistrict(sPt.x, sPt.z, spec).id, {
      id: brg.roadEdgeId,
      layer: 1,
      isBridge: true,
      meta: { tier: 'avenue', lanes: 4, hasMedian: false, hasSidewalk: true, surface: 'asphalt' },
    });
  }

  // 4. Inland Foothill Avenue (`香港中路 / 银川路`, z = -164) + Foothill River Bridge
  const zFoothill = -164 * scaleF;
  const fhBridge = addCrossRiverBridge('brg.foothill.river', 'road.bridge.foothill', zFoothill, 14.2, 'avenue');
  if (fhBridge) {
    layStraight(v(-half, zFoothill), v(fhBridge.westNode.x, zFoothill), 'arterial', 'avenue', 14.2, true);
    layStraight(v(fhBridge.eastNode.x, zFoothill), v(half, zFoothill), 'arterial', 'avenue', 14.2, true);
  } else {
    layStraight(v(-half, zFoothill), v(half, zFoothill), 'arterial', 'avenue', 14.2, true);
  }

  // 5. West Bayfront CBD Crisp Orthogonal Downtown Grid (Qingdao May Fourth Sq / Vancouver style)
  const zMidAve = bridgeZs[0] ?? -62 * scaleF;
  const zHarborAve = bridgeZs[1] ?? 28 * scaleF;
  const westNsXs: Array<{ x: number; tier: 'avenue' | 'collector' | 'local'; width: number; median: boolean }> = [
    { x: -346 * scaleF, tier: 'avenue', width: 13.6, median: false },
    { x: -260 * scaleF, tier: 'avenue', width: 14.4, median: true },
    { x: -176 * scaleF, tier: 'avenue', width: 14.4, median: true },
    { x: -92 * scaleF, tier: 'collector', width: 10.6, median: false },
  ];

  for (const col of westNsXs) {
    const zSouth = zCoastAtX(col.x) - blvdOffset;
    if (zSouth <= zFoothill + 24) continue;
    layStraight(
      v(col.x, zFoothill),
      v(col.x, zSouth),
      col.tier === 'avenue' ? 'arterial' : col.tier,
      col.tier,
      col.width,
      col.median,
      26,
    );
  }

  const westEwZs: Array<{ z: number; tier: 'avenue' | 'collector' | 'local'; width: number; median: boolean }> = [
    { z: -112 * scaleF, tier: 'collector', width: 10.4, median: false },
    { z: zMidAve, tier: 'avenue', width: 14.0, median: true },
    { z: -16 * scaleF, tier: 'local', width: 9.2, median: false },
    { z: zHarborAve, tier: 'avenue', width: 13.6, median: true },
    { z: 84 * scaleF, tier: 'collector', width: 10.2, median: false },
  ];

  for (const row of westEwZs) {
    const xEnd = river.enabled ? xRiverAtZ(row.z) - river.width * 0.5 - 11 : -24 * scaleF;
    layStraight(
      v(-half, row.z),
      v(xEnd, row.z),
      row.tier === 'avenue' ? 'arterial' : row.tier,
      row.tier,
      row.width,
      row.median,
      26,
    );
  }

  // 6. East Marina & Golden Beach Concentric Bay-Parallel Curves + Rhythmic Sea-View Radials
  const eastBandOffsets = [blvdOffset + 62 * scaleF, blvdOffset + 126 * scaleF];
  for (let bi = 0; bi < eastBandOffsets.length; bi++) {
    const off = eastBandOffsets[bi];
    const curvePts: Vec2[] = [];
    for (let x = 35 * scaleF; x <= half; x += 26 * scaleF) {
      const zCurve = Math.max(zFoothill + 28 * scaleF, zCoastAtX(x) - off);
      if (river.enabled && x < xRiverAtZ(zCurve) + river.width * 0.5 + 11) continue;
      curvePts.push(v(x, zCurve));
    }
    const tier: RoadTier = bi === 0 ? 'arterial' : 'collector';
    layPolyline(curvePts, tier === 'arterial' ? 'arterial' : 'collector', tier, bi === 0 ? 12.2 : 10.4, false, 6.0);
  }

  // Extend the 2 cross-river bridges cleanly east through the marina & resort district
  for (const bz of [zMidAve, zHarborAve]) {
    const xStart = river.enabled ? xRiverAtZ(bz) + river.width * 0.5 + 11 : 35 * scaleF;
    layStraight(v(xStart, bz), v(half, bz), 'arterial', 'avenue', 13.4, bz === zMidAve, 28);
  }

  // Rhythmic Sea-View Perpendicular Radial Streets (East Marina & Resort Headland)
  const eastRadXs: Array<{ x: number; tier: 'arterial' | 'collector' | 'local'; width: number }> = [
    { x: 80 * scaleF, tier: 'collector', width: 10.6 },
    { x: 148 * scaleF, tier: 'arterial', width: 12.4 },
    { x: 216 * scaleF, tier: 'collector', width: 10.4 },
    { x: 284 * scaleF, tier: 'arterial', width: 12.2 },
    { x: 352 * scaleF, tier: 'local', width: 9.2 },
  ];
  for (const col of eastRadXs) {
    const zSouth = zCoastAtX(col.x) - blvdOffset;
    if (zSouth <= zFoothill + 24) continue;
    layStraight(
      v(col.x, zFoothill),
      v(col.x, zSouth),
      col.tier === 'arterial' ? 'arterial' : col.tier,
      col.tier,
      col.width,
      false,
      26,
    );
  }

  // 7. Northern Foothills: Ridge Collector + 4 Under-Viaduct Connectors + 3 Closed Serpentine Loops!
  const zRidgeBase = -246 * scaleF;
  const ridgeZAtX = (x: number) => zRidgeBase + Math.sin(x * 0.011) * 14 * scaleF;

  const northBrg = addCrossRiverBridge(
    'brg.north.hills',
    'road.bridge.north.hills',
    ridgeZAtX(xRiverAtZ(zRidgeBase)),
    10.8,
    'collector',
  );

  // West & East Northern Foothill Ridge Collector
  const ridgeWestPts: Vec2[] = [];
  const ridgeEastPts: Vec2[] = [];
  const westLimitX = northBrg ? northBrg.westNode.x : -28 * scaleF;
  const eastLimitX = northBrg ? northBrg.eastNode.x : 38 * scaleF;
  for (let x = -half; x <= westLimitX; x += 26 * scaleF) ridgeWestPts.push(v(x, ridgeZAtX(x)));
  ridgeWestPts.push(v(westLimitX, ridgeZAtX(westLimitX)));
  ridgeEastPts.push(v(eastLimitX, ridgeZAtX(eastLimitX)));
  for (let x = eastLimitX + 26 * scaleF; x <= half; x += 26 * scaleF) ridgeEastPts.push(v(x, ridgeZAtX(x)));
  ridgeEastPts.push(v(half, ridgeZAtX(half)));

  layPolyline(ridgeWestPts, 'collector', 'collector', 10.6, false, 6.0);
  layPolyline(ridgeEastPts, 'collector', 'collector', 10.6, false, 6.0);

  // 4 North-South Foothill Connectors passing cleanly UNDER the elevated foothill expressway (clearance >= 7.4m!)
  const hillConnectorXs = [-260 * scaleF, -176 * scaleF, 148 * scaleF, 284 * scaleF];
  for (const cx of hillConnectorXs) {
    layStraight(v(cx, zFoothill), v(cx, ridgeZAtX(cx)), 'arterial', 'arterial', 11.4, false, 24);
  }

  // 3 Closed Elevation-Contour Serpentine Hillside Loops (anchored at BOTH ends -> 0 dead-end pruning!)
  const buildHillLoop = (xLeft: number, xRight: number, peakZ: number) => {
    const zL = ridgeZAtX(xLeft);
    const zR = ridgeZAtX(xRight);
    const span = xRight - xLeft;
    const loopPts: Vec2[] = [];
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = xLeft + span * t;
      const baseZ = zL + (zR - zL) * t;
      const climb = Math.sin(t * Math.PI) * (peakZ - baseZ);
      const wiggle = Math.sin(t * Math.PI * 3) * 7 * scaleF;
      loopPts.push(v(x, clamp(baseZ + climb + wiggle, -half + 18, zFoothill - 32)));
    }
    layPolyline(loopPts, 'local', 'local', 8.6, false, 6.0);

    // Single radial scenic spur tying the upper viewpoint ridge cleanly back to the Ridge Collector
    const xCenter = (xLeft + xRight) * 0.5;
    layStraight(v(xCenter, ridgeZAtX(xCenter)), v(xCenter, peakZ), 'local', 'local', 8.2, false, 26);
  };

  buildHillLoop(-352 * scaleF, -206 * scaleF, -352 * scaleF);
  buildHillLoop(-176 * scaleF, -48 * scaleF, -354 * scaleF);
  buildHillLoop(80 * scaleF, 344 * scaleF, -346 * scaleF);
}

// ---------------------------------------------------------------------------
// Chinese Ancient Capital Road Builder (里坊制 Ward Grid + Hutongs + Canal Lanes)
// ---------------------------------------------------------------------------

function buildAncientCapitalRoads(
  builder: SpatialRoadBuilder,
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
): WallSegmentData[] {
  const { terrain, river, bridges } = terrainOut;
  const fort = spec.geography.fortifications!;
  const mg = computeMoatGeometry(fort, spec.ancientStandards);
  const half = spec.size / 2;
  const inX = fort.wallRadiusX - fort.wallWidth * 0.5 - 14;
  const inZ = fort.wallRadiusZ - fort.wallWidth * 0.5 - 14;

  // Helper to lay a straight or gently broken stone-flag avenue avoiding river water
  const laySegmentedLine = (
    a: Vec2,
    b: Vec2,
    cls: PlanarRoadClass,
    tier: RoadTier,
    width: number,
    surface: RoadSurface,
    stepLen = 28,
    skipRiver = true,
  ) => {
    const totalLen = dist(a, b);
    const steps = Math.max(2, Math.ceil(totalLen / stepLen));
    let prev: PlanarNode | null = null;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const pt = v(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
      if (skipRiver && river.enabled) {
        const rs = sampleRiverDistance(pt.x, pt.z, river);
        if (rs.distance < rs.halfWidth + 6.5) {
          prev = null;
          continue;
        }
      }
      const node = builder.addNode(pt, 5);
      if (prev && prev.id !== node.id) {
        const dId = classifyDistrict(pt.x, pt.z, spec).id;
        builder.addSegment(prev, node, cls, width, dId, {
          meta: { tier, lanes: tier === 'avenue' ? 4 : 2, hasMedian: false, hasSidewalk: true, surface },
        });
      }
      prev = node;
    }
  };

  // 1. Inner Ring Wall Road tracing inside the fortified curtain walls
  const ringCorners = [v(-inX, -inZ), v(inX, -inZ), v(inX, inZ), v(-inX, inZ)];
  for (let i = 0; i < 4; i++) {
    laySegmentedLine(
      ringCorners[i],
      ringCorners[(i + 1) % 4],
      'arterial',
      'arterial',
      10.5,
      'stone_flag',
      36,
      true,
    );
  }

  // 2. Grand Imperial North-South Central Axis & East-West Cardinal Avenue (through gates & barbicans!)
  const gateSpanX = fort.wallRadiusX + mg.bridgeInnerOffset;
  const gateSpanZ = fort.wallRadiusZ + mg.bridgeInnerOffset;
  laySegmentedLine(v(0, -gateSpanZ), v(0, gateSpanZ), 'arterial', 'avenue', 16.0, 'stone_flag', 24, true);
  laySegmentedLine(v(-gateSpanX, 0), v(gateSpanX, 0), 'arterial', 'avenue', 14.0, 'stone_flag', 24, true);

  // Outer cardinal approach roads beyond the moat bridges to site borders
  const moatOuterX = fort.wallRadiusX + mg.moatOuterOffset + 8;
  const moatOuterZ = fort.wallRadiusZ + mg.moatOuterOffset + 8;
  laySegmentedLine(v(0, -moatOuterZ), v(0, -half), 'arterial', 'arterial', 12, 'stone_flag', 32, false);
  laySegmentedLine(v(0, moatOuterZ), v(0, half), 'arterial', 'arterial', 12, 'stone_flag', 32, false);
  laySegmentedLine(v(-moatOuterX, 0), v(-half, 0), 'arterial', 'arterial', 12, 'stone_flag', 32, false);
  laySegmentedLine(v(moatOuterX, 0), v(half, 0), 'arterial', 'arterial', 12, 'stone_flag', 32, false);

  // 3. 里坊制 (Lifang) Orthogonal Ward Avenues dividing the capital into classic rectangular wards
  const wardXs = [-inX * 0.66, -inX * 0.33, inX * 0.33, inX * 0.66];
  const wardZs = [-inZ * 0.66, -inZ * 0.33, inZ * 0.33, inZ * 0.66];
  for (const wx of wardXs) {
    laySegmentedLine(v(wx, -inZ), v(wx, inZ), 'collector', 'collector', 9.2, 'stone_flag', 28, true);
  }
  for (const wz of wardZs) {
    laySegmentedLine(v(-inX, wz), v(inX, wz), 'collector', 'collector', 9.2, 'stone_flag', 28, true);
  }

  // 4. Scenic Jiangnan Canal Bank Water Lanes inside the walled city
  if (river.enabled && river.centerline.length >= 4) {
    const bankOffset = 8.5;
    for (const sideSign of [-1, 1] as const) {
      let prevNode: PlanarNode | null = null;
      for (let i = 0; i < river.centerline.length; i += 2) {
        const c = river.centerline[i];
        const bank = sideSign === 1 ? river.leftBank[i] : river.rightBank[i];
        const outDir = normalize(sub(bank, c));
        const pt = add(bank, scale(outDir, bankOffset));
        if (Math.abs(pt.x) > inX - 2 || Math.abs(pt.z) > inZ - 2) {
          prevNode = null;
          continue;
        }
        const node = builder.addNode(pt, 5);
        if (prevNode && prevNode.id !== node.id) {
          const dId = classifyDistrict(pt.x, pt.z, spec).id;
          builder.addSegment(prevNode, node, 'waterfront', 7.2, dId, {
            meta: { tier: 'waterfront', lanes: 2, hasMedian: false, hasSidewalk: true, surface: 'stone_flag' },
          });
        }
        prevNode = node;
      }
    }
  }

  // 5. Interior Cobblestone Hutongs subdividing each Lifang ward into residential courtyard rows
  const allXs = [-inX, ...wardXs, 0, ...wardXs.filter((x) => x > 0), inX]
    .filter((x, idx, arr) => arr.findIndex((o) => Math.abs(o - x) < 2) === idx)
    .sort((a, b) => a - b);
  const allZs = [-inZ, ...wardZs, 0, ...wardZs.filter((z) => z > 0), inZ]
    .filter((z, idx, arr) => arr.findIndex((o) => Math.abs(o - z) < 2) === idx)
    .sort((a, b) => a - b);

  for (let zi = 0; zi < allZs.length - 1; zi++) {
    for (let xi = 0; xi < allXs.length - 1; xi++) {
      const x0 = allXs[xi];
      const x1 = allXs[xi + 1];
      const z0 = allZs[zi];
      const z1 = allZs[zi + 1];
      const cx = (x0 + x1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      const district = classifyDistrict(cx, cz, spec);
      // Keep northern imperial central axis spacious for grand courtyard palaces & landmarks
      if (district.style === 'ancient_imperial' && Math.abs(cx) < 60) continue;

      const jitterZ = (sample(spec.seed, 'ht_z', xi, zi) - 0.5) * 8;
      const midZ = cz + jitterZ;
      // East-West hutong lane across the ward
      laySegmentedLine(v(x0, midZ), v(x1, midZ), 'alley', 'alley', 5.2, 'cobble', 24, true);

      // On wider wards, add a secondary offset north-south cross-hutong
      if (x1 - x0 > 68 && sample(spec.seed, 'ht_v', xi, zi) < 0.72) {
        const midX = cx + (sample(spec.seed, 'ht_x', xi, zi) - 0.5) * 10;
        laySegmentedLine(v(midX, z0), v(midX, z1), 'alley', 'alley', 5.0, 'cobble', 24, true);
      }
    }
  }

  // 6. Grade-separated bridges (both inner canal arch bridges and outer moat gate bridges!)
  for (const brg of bridges) {
    const startPt = v(brg.start.x, brg.start.z);
    const endPt = v(brg.end.x, brg.end.z);
    const startNode = builder.addNode(startPt, 10);
    const endNode = builder.addNode(endPt, 10);
    const dId = classifyDistrict(startPt.x, startPt.z, spec).id;
    builder.addSegment(startNode, endNode, 'arterial', brg.width, dId, {
      id: brg.roadEdgeId,
      layer: 1,
      isBridge: true,
      meta: { tier: 'arterial', lanes: 2, hasMedian: false, hasSidewalk: true, surface: 'stone_flag' },
    });
  }

  // 7. Tang/Song 里坊坊墙 (Lifang Ward Perimeter Walls) along collector-bounded residential wards
  const lifangWalls: WallSegmentData[] = [];
  if (spec.ancientStandards?.enabled !== false && spec.ancientStandards?.lifangWallEnabled !== false) {
    const wallInset = 7.4; // cleanly outside collector carriageway + sidewalk
    const gateGap = 5.5;
    let lwIdx = 0;

    const tryPushLifangSeg = (ax: number, az: number, bx: number, bz: number) => {
      if (Math.hypot(bx - ax, bz - az) < 8) return;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      if (river.enabled) {
        if (
          sampleRiverDistance(ax, az, river).distance < river.width * 0.5 + 8 ||
          sampleRiverDistance(bx, bz, river).distance < river.width * 0.5 + 8 ||
          sampleRiverDistance(mx, mz, river).distance < river.width * 0.5 + 8
        ) {
          return;
        }
      }
      lifangWalls.push({
        id: `lifang.${lwIdx++}`,
        start: { x: ax, y: sampleTerrainElevation(terrain, ax, az), z: az },
        end: { x: bx, y: sampleTerrainElevation(terrain, bx, bz), z: bz },
        width: 1.0,
        baseWidth: 1.25,
        topWidth: 0.85,
        height: 3.3,
        hasCrenellations: false,
      });
    };

    for (let zi = 0; zi < allZs.length - 1; zi++) {
      for (let xi = 0; xi < allXs.length - 1; xi++) {
        const x0 = allXs[xi] + (Math.abs(allXs[xi]) < 1 ? 10.5 : wallInset);
        const x1 = allXs[xi + 1] - (Math.abs(allXs[xi + 1]) < 1 ? 10.5 : wallInset);
        const z0 = allZs[zi] + (Math.abs(allZs[zi]) < 1 ? 10.5 : wallInset);
        const z1 = allZs[zi + 1] - (Math.abs(allZs[zi + 1]) < 1 ? 10.5 : wallInset);
        if (x1 - x0 < 28 || z1 - z0 < 28) continue;
        const cx = (x0 + x1) * 0.5;
        const cz = (z0 + z1) * 0.5;
        const district = classifyDistrict(cx, cz, spec);
        if (district.style === 'ancient_imperial' && Math.abs(cx) < 60) continue;

        // North & South ward walls split cleanly around Fangmen gate openings
        tryPushLifangSeg(x0, z0, cx - gateGap, z0);
        tryPushLifangSeg(cx + gateGap, z0, x1, z0);
        tryPushLifangSeg(x0, z1, cx - gateGap, z1);
        tryPushLifangSeg(cx + gateGap, z1, x1, z1);
        // West & East ward walls split around hutong gate openings
        tryPushLifangSeg(x0, z0, x0, cz - gateGap);
        tryPushLifangSeg(x0, cz + gateGap, x0, z1);
        tryPushLifangSeg(x1, z0, x1, cz - gateGap);
        tryPushLifangSeg(x1, cz + gateGap, x1, z1);
      }
    }
  }

  return lifangWalls;
}

// ---------------------------------------------------------------------------
// Main Stage: Hierarchical 2.5D Road Network Generation
// ---------------------------------------------------------------------------

function sidewalkForTier(tier: RoadTier, isBridge: boolean): number {
  if (tier === 'expressway') return 0.8;
  if (tier === 'elevated_rail') return 0.4;
  if (tier === 'ramp') return 0.6;
  if (isBridge) return 1.8;
  switch (tier) {
    case 'avenue':
      return 2.8;
    case 'arterial':
      return 2.4;
    case 'waterfront':
      return 2.8;
    case 'collector':
      return 1.8;
    case 'local':
      return 1.5;
    case 'alley':
      return 0.9;
  }
}

export function generateRoads(spec: WorldSpec, terrainOut: TerrainStageOutput): RoadsStageOutput {
  const { terrain, river, bridges, shorelineCurve } = terrainOut;
  const half = spec.size / 2;
  const site: Bounds = { minX: -half, maxX: half, minZ: -half, maxZ: half };
  const builder = new SpatialRoadBuilder(spec.size);
  const isAncient = Boolean(spec.geography.fortifications?.enabled);
  const isChicagoLoop = !isAncient && spec.geography.cityLayoutMode === 'chicago_loop';
  const isSouthBayCoastal = Boolean(
    !isAncient &&
      !isChicagoLoop &&
      spec.geography.coast?.enabled &&
      (spec.geography.coast.side === 'bay' || spec.geography.coast.side === 'south') &&
      shorelineCurve &&
      shorelineCurve.length >= 4,
  );
  let lifangWalls: WallSegmentData[] | undefined;
  const coastalBridges: BridgeSegment[] = [];

  if (isAncient) {
    lifangWalls = buildAncientCapitalRoads(builder, spec, terrainOut);
  } else if (isChicagoLoop) {
    buildChicagoLoopRoads(builder, spec, terrainOut, coastalBridges);
  } else if (isSouthBayCoastal) {
    buildModernCoastalRoads(builder, spec, terrainOut, coastalBridges);
  } else {
    // --- Modern / Coastal CS2 Road Network ---

    // 1. Coastal Seawall Boulevard tracing smoothly inland of the ocean shoreline
    if (shorelineCurve && shorelineCurve.length >= 4 && spec.geography.coast?.enabled) {
      const coastOffset = Math.max(15, spec.geography.coast.beachWidth * 0.72);
      let prevNode: PlanarNode | null = null;
      for (let i = 0; i < shorelineCurve.length; i += 2) {
        const pt = shorelineCurve[i];
        const cs = sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve);
        const roadPt = add(pt, scale(cs.inlandNormal, coastOffset));
        if (Math.abs(roadPt.x) > half + 16 || Math.abs(roadPt.z) > half + 16) {
          prevNode = null;
          continue;
        }
        if (river.enabled && sampleRiverDistance(roadPt.x, roadPt.z, river).distance < river.width * 0.5 + 8) {
          prevNode = null;
          continue;
        }
        const node = builder.addNode(roadPt, 6);
        if (prevNode && prevNode.id !== node.id) {
          const dId = classifyDistrict(roadPt.x, roadPt.z, spec).id;
          builder.addSegment(prevNode, node, 'waterfront', 14.2, dId, {
            meta: {
              tier: 'avenue',
              lanes: 4,
              hasMedian: true,
              hasSidewalk: true,
              surface: 'asphalt',
            },
          });
        }
        prevNode = node;
      }
    }

    // 2. Waterfront Embankment Boulevards flanking both riverbanks
    if (river.enabled && river.centerline.length >= 4) {
      const bankOffset = 11.5;
      for (const sideSign of [-1, 1] as const) {
        let prevNode: PlanarNode | null = null;
        for (let i = 0; i < river.centerline.length; i += 2) {
          const c = river.centerline[i];
          const bank = sideSign === 1 ? river.leftBank[i] : river.rightBank[i];
          const outDir = normalize(sub(bank, c));
          const pt = add(bank, scale(outDir, bankOffset));
          if (Math.abs(pt.x) > half + 16 || Math.abs(pt.z) > half + 16) {
            prevNode = null;
            continue;
          }
          if (shorelineCurve && sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve).signedDistance < 12) {
            prevNode = null;
            continue;
          }
          const node = builder.addNode(pt, 5);
          if (prevNode && prevNode.id !== node.id) {
            const dId = classifyDistrict(pt.x, pt.z, spec).id;
            builder.addSegment(prevNode, node, 'waterfront', 11.0, dId, {
              meta: { tier: 'waterfront', lanes: 2, hasMedian: false, hasSidewalk: true, surface: 'asphalt' },
            });
          }
          prevNode = node;
        }
      }
    }

    // 3. Grade-separated river bridges + inland CS2 4-lane avenue approaches
    const avenueSeeds: Array<{ node: PlanarNode; dir: Vec2 }> = [];
    for (const brg of bridges) {
      const startPt = v(brg.start.x, brg.start.z);
      const endPt = v(brg.end.x, brg.end.z);
      const startNode = builder.addNode(startPt, 14);
      const endNode = builder.addNode(endPt, 14);
      const distId = classifyDistrict(startPt.x, startPt.z, spec).id;

      builder.addSegment(startNode, endNode, 'arterial', brg.width, distId, {
        id: brg.roadEdgeId,
        layer: 1,
        isBridge: true,
        meta: { tier: 'avenue', lanes: 4, hasMedian: false, hasSidewalk: true, surface: 'asphalt' },
      });

      const bridgeDir = normalize(sub(endPt, startPt));
      avenueSeeds.push({ node: startNode, dir: scale(bridgeDir, -1) });
      avenueSeeds.push({ node: endNode, dir: bridgeDir });
    }

    // 4. Seed primary avenues & arterials from every district center
    for (const d of spec.districts) {
      const centerPt = v(d.center[0], d.center[1]);
      if (isWetZone(centerPt, spec, river, shorelineCurve, 14, 18)) continue;
      const cf = sampleTensorField(centerPt.x, centerPt.z, spec, terrain, river, shorelineCurve);
      const cNode = builder.addNode(centerPt, 10);
      avenueSeeds.push({ node: cNode, dir: cf.major });
      avenueSeeds.push({ node: cNode, dir: scale(cf.major, -1) });
      avenueSeeds.push({ node: cNode, dir: cf.minor });
      avenueSeeds.push({ node: cNode, dir: scale(cf.minor, -1) });
    }

    const primaryNodes: PlanarNode[] = [];
    for (let i = 0; i < avenueSeeds.length; i++) {
      const seed = avenueSeeds[i];
      const isAvenue = i < 10;
      const chain = traceStreamline(builder, seed.node, seed.dir, spec, terrain, river, shorelineCurve, {
        tier: isAvenue ? 'avenue' : 'arterial',
        stepLen: 22,
        maxSteps: 38,
        minSep: 64,
        snapRadius: 16,
        width: isAvenue ? 14.8 : 12.0,
        surface: 'asphalt',
      });
      for (const n of chain) primaryNodes.push(n);
    }

    // Secondary cross-collectors for strong urban grid connectivity
    const crossSeeds = primaryNodes.filter((_, i) => i % 3 === 1);
    for (const node of crossSeeds) {
      const pt = v(node.x, node.z);
      if (isWetZone(pt, spec, river, shorelineCurve, 10, 14)) continue;
      const cf = sampleTensorField(pt.x, pt.z, spec, terrain, river, shorelineCurve);
      for (const dir of [cf.major, scale(cf.major, -1), cf.minor, scale(cf.minor, -1)]) {
        const probe = add(pt, scale(dir, 26));
        if (Math.abs(probe.x) > half - 8 || Math.abs(probe.z) > half - 8) continue;
        if (isWetZone(probe, spec, river, shorelineCurve, 10, 14)) continue;
        if (builder.minDistToGroundSegments(probe, 24, new Set([node.id])) < 22) continue;
        traceStreamline(builder, node, dir, spec, terrain, river, shorelineCurve, {
          tier: 'collector',
          stepLen: 22,
          maxSteps: 26,
          minSep: 58,
          snapRadius: 15,
          width: 10.6,
          surface: 'asphalt',
        });
      }
    }

    // 5. Local street infill
    const existingNodes = builder.getNodes().slice();
    for (let i = 0; i < existingNodes.length; i++) {
      const node = existingNodes[i];
      const pt = v(node.x, node.z);
      if (Math.abs(pt.x) > half - 14 || Math.abs(pt.z) > half - 14) continue;
      if (isWetZone(pt, spec, river, shorelineCurve, 10, 14)) continue;
      const district = classifyDistrict(pt.x, pt.z, spec);
      const { minSep, width } = localSpacingForDistrict(district);
      if (district.style === 'waterfront_park' && i % 2 === 0) continue;

      const cf = sampleTensorField(pt.x, pt.z, spec, terrain, river, shorelineCurve);
      for (const dir of [cf.major, scale(cf.major, -1), cf.minor, scale(cf.minor, -1)]) {
        const probe = add(pt, scale(dir, 18));
        if (Math.abs(probe.x) > half - 8 || Math.abs(probe.z) > half - 8) continue;
        if (isWetZone(probe, spec, river, shorelineCurve, 10, 14)) continue;
        if (builder.minDistToGroundSegments(probe, minSep * 0.88, new Set([node.id])) < minSep * 0.82) {
          continue;
        }
        traceStreamline(builder, node, dir, spec, terrain, river, shorelineCurve, {
          tier: 'local',
          stepLen: 18,
          maxSteps: 18,
          minSep,
          snapRadius: 13,
          width,
          surface: 'asphalt',
        });
      }
    }

    // Fill large dry voids across the urban area via deterministic jittered lattice
    const latticeStep = 76;
    for (let z = -half + 55; z <= half - 55; z += latticeStep) {
      for (let x = -half + 55; x <= half - 55; x += latticeStep) {
        const jx = x + (sample(spec.seed, 'fill_x', x, z) - 0.5) * 26;
        const jz = z + (sample(spec.seed, 'fill_z', x, z) - 0.5) * 26;
        if (isWetZone(v(jx, jz), spec, river, shorelineCurve, 16, 22)) continue;
        if (sampleTerrainSlope(terrain, jx, jz) > MAX_TRAVERSABLE_SLOPE - 0.05) continue;
        const district = classifyDistrict(jx, jz, spec);
        if (district.style === 'waterfront_park') continue;
        const { spacing, minSep, width } = localSpacingForDistrict(district);
        if (builder.minDistToGroundSegments(v(jx, jz), spacing * 0.72) < spacing * 0.65) continue;

        const seedNode = builder.addNode(v(jx, jz), 8);
        const cf = sampleTensorField(jx, jz, spec, terrain, river, shorelineCurve);
        for (const dir of [cf.major, scale(cf.major, -1), cf.minor, scale(cf.minor, -1)]) {
          traceStreamline(builder, seedNode, dir, spec, terrain, river, shorelineCurve, {
            tier: 'local',
            stepLen: 18,
            maxSteps: 16,
            minSep,
            snapRadius: 14,
            width,
            surface: 'asphalt',
          });
        }
      }
    }
  }

  // Planar normalization (preserves bridges intact across river/moat crossings!)
  const rawGraph = builder.toPlanarGraph();
  const normalized = normalizeGraph(rawGraph, site);

  // Anchored iterative pruning of barren interior dead-end road stubs
  const nodeById = new Map<string, PlanarNode>(normalized.nodes.map((n) => [n.id, n]));
  const rawActiveEdges = normalized.edges.filter((e) => e.cls !== 'boundary' && e.width > 0);
  const anchoredNodes = new Set<string>();
  for (const n of normalized.nodes) {
    if (n.boundary) anchoredNodes.add(n.id);
  }
  for (const e of rawActiveEdges) {
    if (e.isBridge || (e.layer ?? 0) > 0 || e.cls === 'waterfront') {
      anchoredNodes.add(e.from);
      anchoredNodes.add(e.to);
    }
  }

  const adj = new Map<string, Set<number>>();
  for (let i = 0; i < rawActiveEdges.length; i++) {
    const e = rawActiveEdges[i];
    if (!adj.has(e.from)) adj.set(e.from, new Set());
    if (!adj.has(e.to)) adj.set(e.to, new Set());
    adj.get(e.from)!.add(i);
    adj.get(e.to)!.add(i);
  }

  const prunedIdx = new Set<number>();
  const queue: string[] = [];
  for (const [nid, inc] of adj) {
    if (!anchoredNodes.has(nid) && inc.size <= 1) queue.push(nid);
  }
  while (queue.length > 0) {
    const nid = queue.pop()!;
    if (anchoredNodes.has(nid)) continue;
    const inc = adj.get(nid);
    if (!inc || inc.size !== 1) continue;
    const edgeIdx = inc.values().next().value as number;
    if (prunedIdx.has(edgeIdx)) continue;
    const e = rawActiveEdges[edgeIdx];
    if (e.isBridge || (e.layer ?? 0) > 0 || e.cls === 'waterfront') continue;

    prunedIdx.add(edgeIdx);
    inc.delete(edgeIdx);
    const other = e.from === nid ? e.to : e.from;
    const otherSet = adj.get(other);
    if (otherSet) {
      otherSet.delete(edgeIdx);
      if (!anchoredNodes.has(other) && otherSet.size === 1) queue.push(other);
    }
  }

  const keptNormalizedEdges = rawActiveEdges.filter((_, i) => !prunedIdx.has(i));

  const degree = new Map<string, number>();
  for (const e of keptNormalizedEdges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }

  const roadNodes: RoadNode[] = normalized.nodes
    .filter((n) => (degree.get(n.id) ?? 0) > 0)
    .map((n) => ({
      id: n.id,
      x: n.x,
      y: sampleTerrainElevation(terrain, n.x, n.z),
      z: n.z,
      ...(n.boundary ? { boundary: true } : {}),
      isIntersection: (degree.get(n.id) ?? 0) >= 3,
    }));

  const allInitialBridges = [...bridges, ...coastalBridges];
  const bridgeByEdgeId = new Map<string, BridgeSegment>(allInitialBridges.map((b) => [b.roadEdgeId, b]));
  const rawRoadEdges: RoadEdge[] = [];

  for (const e of keptNormalizedEdges) {
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    if (!a || !b) continue;

    const isBridge = Boolean(e.isBridge || (e.layer ?? 0) > 0);
    const rich = builder.getMeta(e.id);
    const tier: RoadTier = rich?.tier ?? (e.cls === 'boundary' ? 'local' : e.cls);
    const sidewalkWidth = sidewalkForTier(tier, isBridge);
    const midX = (a.x + b.x) * 0.5;
    const midZ = (a.z + b.z) * 0.5;
    const districtId = e.districtId ?? classifyDistrict(midX, midZ, spec).id;

    let points: Vec3[];
    const matchedBridge = isBridge ? bridgeByEdgeId.get(e.id) : undefined;
    if (matchedBridge) {
      points = matchedBridge.deckPoints;
    } else {
      const segLen = dist(v(a.x, a.z), v(b.x, b.z));
      const steps = Math.max(2, Math.ceil(segLen / 9));
      points = [];
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const pz = a.z + (b.z - a.z) * t;
        points.push({ x: px, y: sampleTerrainElevation(terrain, px, pz), z: pz });
      }
    }

    const pts2d: Vec2[] = points.map((p) => v(p.x, p.z));
    const corridorPolygon = bufferPolyline(pts2d, e.width * 0.5 + sidewalkWidth, 3) ?? [];

    rawRoadEdges.push({
      id: e.id,
      from: e.from,
      to: e.to,
      tier,
      width: e.width,
      sidewalkWidth,
      districtId,
      layer: e.layer ?? (isBridge ? 1 : 0),
      isBridge,
      lanes: rich?.lanes ?? (tier === 'avenue' ? 4 : tier === 'arterial' ? 3 : 2),
      hasMedian: rich?.hasMedian ?? (tier === 'avenue' && !isAncient),
      hasSidewalk: rich?.hasSidewalk ?? true,
      hasBikeLane: Boolean(
        !isAncient &&
          !isBridge &&
          (spec.roadEngineering?.bikeLaneEnabled ?? true) &&
          (tier === 'avenue' || tier === 'arterial' || tier === 'waterfront'),
      ),
      elevated: rich?.elevated ?? false,
      ...(rich?.clearanceY !== undefined ? { clearanceY: rich.clearanceY } : {}),
      surface: rich?.surface ?? (isAncient ? (tier === 'alley' ? 'cobble' : 'stone_flag') : 'asphalt'),
      points,
      corridorPolygon,
    });
  }

  // Merge smooth degree-2 ground road chains into continuous multi-point polylines between true junctions!
  const roadEdges = mergeDegree2Chains(rawRoadEdges, roadNodes);
  const activeNodeIds = new Set<string>();
  for (const e of roadEdges) {
    activeNodeIds.add(e.from);
    activeNodeIds.add(e.to);
  }
  const activeRoadNodes = roadNodes.filter((n) => activeNodeIds.has(n.id));

  // Capture un-trimmed node-to-node ground spans BEFORE intersection filleting trims road ends,
  // so `grading.ts` grades continuous full roadbeds seamlessly into every intersection pad!
  const untrimmedRoadSpans: UntrimmedRoadSpan[] = roadEdges
    .filter((e) => !e.isBridge && !e.elevated && e.layer === 0 && e.points.length >= 2)
    .map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      halfW: e.width * 0.5 + e.sidewalkWidth,
      points: e.points.slice(),
    }));

  // Add CS2 elevated expressway viaduct & compact same-bank slip ramps (grade-separated layer 1!)
  const allBridges = allInitialBridges.slice();
  if (!isAncient && spec.geography.expressway?.enabled) {
    buildExpresswayViaduct(spec, terrain, allBridges, roadEdges);
    if (spec.roadEngineering?.expresswayRamps !== false) {
      buildExpresswayRamps(spec, terrain, river, shorelineCurve, activeRoadNodes, roadEdges, allBridges);
    }
  }

  // Add Chicago Elevated Steel "L" Loop (`tier: 'elevated_rail'`, `layer: 1`) & 4 CTA Stations
  const transitStations =
    !isAncient && spec.geography.elevatedLoop?.enabled
      ? buildElevatedLoopRail(spec, terrain, allBridges, roadEdges)
      : undefined;

  const { intersections, trimmedEdges } = solveFilletedIntersections(
    activeRoadNodes,
    roadEdges,
    terrain,
    spec,
    isAncient,
    { river, shorelineCurve, bridges: allBridges },
  );

  return {
    roadNodes: activeRoadNodes,
    roadEdges: trimmedEdges,
    bridges: allBridges,
    intersections,
    ...(lifangWalls && lifangWalls.length > 0 ? { lifangWalls } : {}),
    ...(transitStations && transitStations.length > 0 ? { transitStations } : {}),
    untrimmedRoadSpans,
    planarGraph: rawGraph,
  };
}

/**
 * Merges consecutive ground road segments sharing a non-boundary degree-2 node of matching
 * tier/width/surface into continuous multi-point polylines between true intersections (`degree != 2`).
 */
function mergeDegree2Chains(edges: RoadEdge[], nodes: ReadonlyArray<RoadNode>): RoadEdge[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const groundIncident = new Map<string, number[]>();
  const bridgeNodes = new Set<string>();

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.isBridge || e.elevated || e.layer > 0) {
      bridgeNodes.add(e.from);
      bridgeNodes.add(e.to);
      continue;
    }
    const lf = groundIncident.get(e.from) ?? [];
    lf.push(i);
    groundIncident.set(e.from, lf);
    const lt = groundIncident.get(e.to) ?? [];
    lt.push(i);
    groundIncident.set(e.to, lt);
  }

  const canMergeThrough = (nodeId: string): boolean => {
    const n = nodeById.get(nodeId);
    if (!n || n.boundary || bridgeNodes.has(nodeId)) return false;
    const inc = groundIncident.get(nodeId);
    if (!inc || inc.length !== 2) return false;
    const eA = edges[inc[0]];
    const eB = edges[inc[1]];
    if (eA.tier !== eB.tier) return false;
    if (Math.abs(eA.width - eB.width) > 0.25) return false;
    if (eA.hasMedian !== eB.hasMedian || eA.surface !== eB.surface) return false;
    // Keep sharp corners (< 120 deg) as explicit curved corner intersections
    const pA = eA.from === nodeId ? eA.points[1] : eA.points[eA.points.length - 2];
    const pB = eB.from === nodeId ? eB.points[1] : eB.points[eB.points.length - 2];
    if (!pA || !pB) return false;
    const dA = normalize(v(pA.x - n.x, pA.z - n.z));
    const dB = normalize(v(pB.x - n.x, pB.z - n.z));
    return dot(dA, dB) < -0.5;
  };

  const visited = new Uint8Array(edges.length);
  const out: RoadEdge[] = [];

  for (let i = 0; i < edges.length; i++) {
    if (visited[i]) continue;
    const seed = edges[i];
    if (seed.isBridge || seed.elevated || seed.layer > 0) {
      visited[i] = 1;
      out.push(seed);
      continue;
    }

    // Walk backward to chain start, then forward to chain end
    const chainEdgeIdxs: number[] = [i];
    visited[i] = 1;

    // Extend forward from seed.to
    let tailNode = seed.to;
    let headNode = seed.from;
    let pts: Vec3[] = seed.points.slice();

    while (canMergeThrough(tailNode)) {
      const inc = groundIncident.get(tailNode)!;
      const nextIdx = inc.find((idx) => !visited[idx]);
      if (nextIdx === undefined) break;
      const nextEdge = edges[nextIdx];
      const nextOther = nextEdge.from === tailNode ? nextEdge.to : nextEdge.from;
      if (nextOther === headNode) break; // prevent degenerate closed self-loop
      visited[nextIdx] = 1;
      chainEdgeIdxs.push(nextIdx);
      const nextPts = nextEdge.from === tailNode ? nextEdge.points : nextEdge.points.slice().reverse();
      for (let k = 1; k < nextPts.length; k++) pts.push(nextPts[k]);
      tailNode = nextOther;
    }

    // Extend backward from seed.from
    while (canMergeThrough(headNode)) {
      const inc = groundIncident.get(headNode)!;
      const prevIdx = inc.find((idx) => !visited[idx]);
      if (prevIdx === undefined) break;
      const prevEdge = edges[prevIdx];
      const prevOther = prevEdge.from === headNode ? prevEdge.to : prevEdge.from;
      if (prevOther === tailNode) break; // prevent self-loop
      visited[prevIdx] = 1;
      chainEdgeIdxs.unshift(prevIdx);
      const prevPts = prevEdge.to === headNode ? prevEdge.points : prevEdge.points.slice().reverse();
      pts = [...prevPts.slice(0, prevPts.length - 1), ...pts];
      headNode = prevOther;
    }

    if (chainEdgeIdxs.length === 1) {
      out.push(seed);
    } else {
      const pts2d = pts.map((p) => v(p.x, p.z));
      const corridorPolygon = bufferPolyline(pts2d, seed.width * 0.5 + seed.sidewalkWidth, 3) ?? [];
      out.push({
        ...seed,
        from: headNode,
        to: tailNode,
        points: pts,
        corridorPolygon,
      });
    }
  }

  return out;
}
