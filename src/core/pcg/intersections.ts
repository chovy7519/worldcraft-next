/**
 * CS2-Grade Tangent-Arc Curb Fillet Intersection Solver, Arm Trimming & Modern Roundabouts.
 *
 * Replaces overlapping rectangular road strips + circular node stamps with:
 * - CCW-sorted incident road arms & exact offset-line intersection + tangent circular arc fillets
 * - Analytical short-arm & acute-angle safety clamping (`t_fillet <= 0.42 * L_i`, `R_safe >= 1.5 m`)
 * - Strict road arm trimming (`trimStart`, `trimEnd`) so road ribbons end flush against `junctionPolygon`
 * - Concentric outer sidewalk arcs, recessed right-lane `stopLines[]`, strictly outside-fillet
 *   `crosswalks[]`, `medianNoses[]`, `laneArrows[]`, and major 4-way modern `roundabout` hubs!
 */
import { clamp } from '../rng';
import {
  GEO_EPS,
  add,
  dedupe,
  dist,
  distanceToSegment,
  dot,
  ensureCCW,
  isSimple,
  normalize,
  perpLeft,
  scale,
  sub,
  v,
  type Polygon,
  type Vec2,
} from '../geom/polygon';
import {
  sampleTerrainTriangleElevation,
  type BridgeSegment,
  type CrosswalkData,
  type CurbArcData,
  type IntersectionData,
  type LaneArrowData,
  type RiverMeshData,
  type RoadEdge,
  type RoadNode,
  type RoadTier,
  type StopLineData,
  type TerrainGrid,
  type Vec3,
} from '../schema/scene';
import type { RoadEngineeringSpec, WorldSpec } from '../schema/worldSpec';
import { sampleCoastDistance, sampleRiverDistance } from './terrain';

export interface IntersectionHydrologyContext {
  river?: RiverMeshData;
  shorelineCurve?: ReadonlyArray<Vec2>;
  bridges?: ReadonlyArray<BridgeSegment>;
}

const TIER_RANK: Record<RoadTier, number> = {
  expressway: 7,
  elevated_rail: 7,
  ramp: 6,
  avenue: 5,
  arterial: 4,
  waterfront: 3,
  collector: 2,
  local: 1,
  alley: 0,
};

function defaultFilletRadius(tier: RoadTier, eng?: RoadEngineeringSpec, isAncient = false): number {
  const scaleFactor = eng?.filletScale ?? 1.0;
  const overrides = eng?.filletRadiiByTier;
  if (isAncient) {
    return clamp(2.8 * scaleFactor, 1.8, 5.0);
  }
  switch (tier) {
    case 'avenue':
      return clamp((overrides?.avenue ?? 12.0) * scaleFactor, 4.0, 20.0);
    case 'arterial':
      return clamp((overrides?.arterial ?? 10.5) * scaleFactor, 4.0, 18.0);
    case 'collector':
      return clamp((overrides?.collector ?? 7.8) * scaleFactor, 3.0, 14.0);
    case 'waterfront':
      return clamp((overrides?.waterfront ?? 6.5) * scaleFactor, 2.5, 12.0);
    case 'local':
      return clamp((overrides?.local ?? 5.0) * scaleFactor, 2.0, 10.0);
    case 'alley':
      return clamp((overrides?.alley ?? 2.6) * scaleFactor, 1.5, 6.0);
    default:
      return clamp(8.0 * scaleFactor, 3.0, 16.0);
  }
}

/** Measures total 2D polyline arc length. */
export function polylineLength2D(pts: ReadonlyArray<Vec3>): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  }
  return sum;
}

/** Samples position & unit tangent at arc-length `offset` along an ordered 3D polyline. */
export function sampleAlongPolyline(
  pts: ReadonlyArray<Vec3>,
  offset: number,
): { pos: Vec2; dir: Vec2 } {
  if (pts.length === 0) return { pos: v(0, 0), dir: v(0, 1) };
  if (pts.length === 1) return { pos: v(pts[0].x, pts[0].z), dir: v(0, 1) };

  let remain = Math.max(0, offset);
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dz = pts[i + 1].z - pts[i].z;
    const seg = Math.hypot(dx, dz);
    if (seg < GEO_EPS) continue;
    if (remain <= seg || i === pts.length - 2) {
      const t = clamp(remain / seg, 0, 1);
      return {
        pos: v(pts[i].x + dx * t, pts[i].z + dz * t),
        dir: v(dx / seg, dz / seg),
      };
    }
    remain -= seg;
  }
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return {
    pos: v(last.x, last.z),
    dir: normalize(v(last.x - prev.x, last.z - prev.z)),
  };
}

/** Slices a 3D polyline strictly between arc-lengths `[startDist, totalLen - endDist]`. */
export function slicePolyline(
  pts: ReadonlyArray<Vec3>,
  startDist: number,
  endDist: number,
  terrain: TerrainGrid,
): Vec3[] {
  const total = polylineLength2D(pts);
  if (pts.length < 2 || total <= GEO_EPS) return pts.slice();

  const d0 = clamp(startDist, 0, total * 0.48);
  const d1 = clamp(total - endDist, d0 + 0.5, total);
  if (d1 <= d0 + 0.2) return pts.slice();

  const out: Vec3[] = [];
  const startSample = sampleAlongPolyline(pts, d0);
  out.push({
    x: startSample.pos.x,
    y: sampleTerrainTriangleElevation(terrain, startSample.pos.x, startSample.pos.z),
    z: startSample.pos.z,
  });

  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    const nextAcc = acc + seg;
    if (nextAcc > d0 + 0.3 && nextAcc < d1 - 0.3) {
      const p = pts[i + 1];
      out.push({ x: p.x, y: sampleTerrainTriangleElevation(terrain, p.x, p.z), z: p.z });
    }
    acc = nextAcc;
  }

  const endSample = sampleAlongPolyline(pts, d1);
  out.push({
    x: endSample.pos.x,
    y: sampleTerrainTriangleElevation(terrain, endSample.pos.x, endSample.pos.z),
    z: endSample.pos.z,
  });

  return out;
}

/** Computes a simple convex hull (Andrew's monotone chain) as a guaranteed-simple fallback. */
function convexHull2D(points: ReadonlyArray<Vec2>): Polygon {
  if (points.length <= 3) return dedupe(points);
  const pts = points
    .slice()
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.z - b.z));
  const cross2 = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return dedupe([...lower, ...upper]);
}

interface IncidentArm {
  edge: RoadEdge;
  isFromEnd: boolean;
  orderedPts: Vec3[];
  rawLength: number;
  dir: Vec2;
  /** Left normal (-dir.z, dir.x) in XZ (CCW +90 deg). */
  nLeft: Vec2;
  /** Right normal (dir.z, -dir.x) in XZ (CW -90 deg). */
  nRight: Vec2;
  angle: number;
  halfWidth: number;
  sidewalkWidth: number;
}

interface CornerFilletResult {
  tArmA: number;
  sArmB: number;
  radius: number;
  curbPts2D: Vec2[];
  sidewalkPts2D: Vec2[];
  tangentDot: number;
}

/**
 * Computes exact tangent-arc curb fillet between arm A's LEFT edge and arm B's RIGHT edge
 * (where arm B immediately follows arm A in CCW order around node P).
 */
function solveCornerFillet(
  P: Vec2,
  armA: IncidentArm,
  armB: IncidentArm,
  targetRadius: number,
): CornerFilletResult {
  let theta = armB.angle - armA.angle;
  while (theta <= 0) theta += Math.PI * 2;
  while (theta > Math.PI * 2) theta -= Math.PI * 2;

  const wA = armA.halfWidth;
  const wB = armB.halfWidth;
  const sA = armA.sidewalkWidth;
  const sB = armB.sidewalkWidth;
  const maxTA = Math.max(wA + 1.0, armA.rawLength * 0.41);
  const maxSB = Math.max(wB + 1.0, armB.rawLength * 0.41);

  // Reflex / near-straight opening (theta >= ~170 deg): direct smooth link without 1/sin(theta) blowup
  if (theta >= Math.PI - 0.14 || theta <= 0.18) {
    const tA = Math.min(maxTA, Math.max(wB * 0.65, 2.5));
    const sBOut = Math.min(maxSB, Math.max(wA * 0.65, 2.5));
    const ptA = add(add(P, scale(armA.dir, tA)), scale(armA.nLeft, wA));
    const ptB = add(add(P, scale(armB.dir, sBOut)), scale(armB.nRight, wB));
    const swA = add(add(P, scale(armA.dir, tA)), scale(armA.nLeft, wA + sA));
    const swB = add(add(P, scale(armB.dir, sBOut)), scale(armB.nRight, wB + sB));
    return {
      tArmA: tA,
      sArmB: sBOut,
      radius: Math.max(1.5, targetRadius * 0.5),
      curbPts2D: [ptA, ptB],
      sidewalkPts2D: [swA, swB],
      tangentDot: 1.0,
    };
  }

  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const halfT = theta * 0.5;
  const tanHalf = Math.tan(halfT);

  // Exact offset-line intersection: L_A(t) = P + t*uA + wA*nLeft_A, L_B(s) = P + s*uB + wB*nRight_B
  // Note: dot(uA, nRight_B) = sin(theta), dot(nLeft_A, nRight_B) = -cos(theta)
  const tc = (wB + wA * cosT) / sinT;
  const sc = (wA + wB * cosT) / sinT;

  // Clamp fillet radius analytically so tangent points never exceed 41% of either road arm
  const maxRFromA = (maxTA - tc) * tanHalf;
  const maxRFromB = (maxSB - sc) * tanHalf;
  const rAvail = Math.min(targetRadius, maxRFromA, maxRFromB);

  if (rAvail < 1.5 || tc < 0 || sc < 0) {
    // Extreme acute / ultra-short arm fallback: smooth quadratic Bezier fillet inside safe bounds
    const tA = clamp(Math.max(tc, wA + 1.5), 1.5, maxTA);
    const sBOut = clamp(Math.max(sc, wB + 1.5), 1.5, maxSB);
    const pStart = add(add(P, scale(armA.dir, tA)), scale(armA.nLeft, wA));
    const pEnd = add(add(P, scale(armB.dir, sBOut)), scale(armB.nRight, wB));
    const pCtrl = v(
      (pStart.x + pEnd.x) * 0.5 - (armA.dir.x + armB.dir.x) * 0.6,
      (pStart.z + pEnd.z) * 0.5 - (armA.dir.z + armB.dir.z) * 0.6,
    );
    const steps = 6;
    const curbPts2D: Vec2[] = [];
    const sidewalkPts2D: Vec2[] = [];
    const swStart = add(add(P, scale(armA.dir, tA)), scale(armA.nLeft, wA + sA));
    const swEnd = add(add(P, scale(armB.dir, sBOut)), scale(armB.nRight, wB + sB));
    const swCtrl = v(
      (swStart.x + swEnd.x) * 0.5 - (armA.dir.x + armB.dir.x) * 0.3,
      (swStart.z + swEnd.z) * 0.5 - (armA.dir.z + armB.dir.z) * 0.3,
    );
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const omt = 1 - u;
      curbPts2D.push(
        v(
          omt * omt * pStart.x + 2 * omt * u * pCtrl.x + u * u * pEnd.x,
          omt * omt * pStart.z + 2 * omt * u * pCtrl.z + u * u * pEnd.z,
        ),
      );
      sidewalkPts2D.push(
        v(
          omt * omt * swStart.x + 2 * omt * u * swCtrl.x + u * u * swEnd.x,
          omt * omt * swStart.z + 2 * omt * u * swCtrl.z + u * u * swEnd.z,
        ),
      );
    }
    return {
      tArmA: tA,
      sArmB: sBOut,
      radius: 1.5,
      curbPts2D,
      sidewalkPts2D,
      tangentDot: 0.96,
    };
  }

  const rSafe = rAvail;
  const dTan = rSafe / tanHalf;
  const tFillet = tc + dTan;
  const sFillet = sc + dTan;

  // Tangent points on arm A left curb and arm B right curb
  const tanA = add(add(P, scale(armA.dir, tFillet)), scale(armA.nLeft, wA));
  const tanB = add(add(P, scale(armB.dir, sFillet)), scale(armB.nRight, wB));

  // Exact circle center: offset rSafe into the corner along armA.nLeft from tanA
  const center = add(tanA, scale(armA.nLeft, rSafe));
  const aStart = Math.atan2(tanA.z - center.z, tanA.x - center.x);
  const aEnd = Math.atan2(tanB.z - center.z, tanB.x - center.x);

  // Sweep clockwise (decreasing angle from tanA to tanB around the exterior corner center)
  let delta = aEnd - aStart;
  while (delta > 0) delta -= Math.PI * 2;
  while (delta < -Math.PI * 2) delta += Math.PI * 2;
  // Guard against wrong-way long arc (> PI)
  if (delta < -Math.PI) delta += Math.PI * 2;

  const arcSteps = 7;
  const curbPts2D: Vec2[] = [];
  const sidewalkPts2D: Vec2[] = [];
  const swAvg = Math.min(sA, sB);
  const rSidewalk = Math.max(0.6, rSafe - swAvg);

  for (let k = 0; k <= arcSteps; k++) {
    const u = k / arcSteps;
    const ang = aStart + delta * u;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    curbPts2D.push(v(center.x + cosA * rSafe, center.z + sinA * rSafe));
    sidewalkPts2D.push(v(center.x + cosA * rSidewalk, center.z + sinA * rSidewalk));
  }

  // Verify tangent continuity between initial arc segment and inward armA direction (-armA.dir)
  const firstStep = normalize(sub(curbPts2D[1], curbPts2D[0]));
  const tangentDot = Math.abs(dot(firstStep, scale(armA.dir, -1)));

  return {
    tArmA: tFillet,
    sArmB: sFillet,
    radius: Number(rSafe.toFixed(2)),
    curbPts2D,
    sidewalkPts2D,
    tangentDot: Number(tangentDot.toFixed(3)),
  };
}

function buildRoundaboutIntersection(
  node: RoadNode,
  arms: IncidentArm[],
  topTier: RoadTier,
  terrain: TerrainGrid,
  roundaboutRadius: number,
  crosswalkSetback: number,
  trimMap: Map<string, { start: number; end: number }>,
): IntersectionData {
  const P = v(node.x, node.z);
  const minArmLen = Math.min(...arms.map((a) => a.rawLength));
  const outerR = clamp(roundaboutRadius, 12.5, Math.min(26, minArmLen * 0.4));
  const circulatoryW = clamp(outerR * 0.48, 6.8, 9.2);
  const islandR = Math.max(5.0, outerR - circulatoryW);

  const ringSteps = 28;
  const junctionPolygon: Polygon = [];
  const islandPolygon: Polygon = [];
  const curbArcs: CurbArcData[] = [];
  const sidewalkArcs: Vec3[][] = [];

  for (let i = 0; i < ringSteps; i++) {
    const ang = (i / ringSteps) * Math.PI * 2;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    junctionPolygon.push(v(P.x + cos * outerR, P.z + sin * outerR));
    islandPolygon.push(v(P.x + cos * islandR, P.z + sin * islandR));
  }

  // Emit exact arm-clamped curb & sidewalk arcs meeting each incident arm's curb lines seamlessly
  for (let i = 0; i < arms.length; i++) {
    const a = arms[i];
    const b = arms[(i + 1) % arms.length];
    let dAng = b.angle - a.angle;
    while (dAng <= 0) dAng += Math.PI * 2;

    const halfSpanA = Math.asin(clamp(a.halfWidth / outerR, 0.08, 0.72));
    const halfSpanB = Math.asin(clamp(b.halfWidth / outerR, 0.08, 0.72));
    const swOut = outerR + Math.max(a.sidewalkWidth, b.sidewalkWidth);
    const swSpanA = Math.asin(clamp((a.halfWidth + a.sidewalkWidth) / swOut, 0.1, 0.78));
    const swSpanB = Math.asin(clamp((b.halfWidth + b.sidewalkWidth) / swOut, 0.1, 0.78));

    const curbStart = a.angle + halfSpanA;
    const curbEnd = a.angle + dAng - halfSpanB;
    const swStart = a.angle + swSpanA;
    const swEnd = a.angle + dAng - swSpanB;
    if (curbEnd <= curbStart + 0.04) continue;

    const steps = 7;
    const pts3d: Vec3[] = [];
    const sw3d: Vec3[] = [];
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const ang = curbStart + (curbEnd - curbStart) * u;
      const cx = P.x + Math.cos(ang) * outerR;
      const cz = P.z + Math.sin(ang) * outerR;
      pts3d.push({ x: cx, y: sampleTerrainTriangleElevation(terrain, cx, cz), z: cz });

      const sAng = swEnd > swStart + 0.03 ? swStart + (swEnd - swStart) * u : ang;
      const sx = P.x + Math.cos(sAng) * swOut;
      const sz = P.z + Math.sin(sAng) * swOut;
      sw3d.push({ x: sx, y: sampleTerrainTriangleElevation(terrain, sx, sz), z: sz });
    }
    curbArcs.push({
      points: pts3d,
      radius: Number(outerR.toFixed(2)),
      armA: a.edge.id,
      armB: b.edge.id,
      tangentDot: 0.99,
    });
    sidewalkArcs.push(sw3d);
  }

  const crosswalks: CrosswalkData[] = [];
  const stopLines: StopLineData[] = [];
  const medianNoses: Vec2[][] = [];
  const laneArrows: LaneArrowData[] = [];

  for (const arm of arms) {
    // Trim arm flush at the chord where arm curbs intersect the roundabout outer circle (zero gap!)
    const chordDist = Math.sqrt(Math.max(4, outerR * outerR - arm.halfWidth * arm.halfWidth));
    const safeTrim = Math.min(chordDist, arm.rawLength * 0.42);
    const rec = trimMap.get(arm.edge.id) ?? { start: 0, end: 0 };
    if (arm.isFromEnd) rec.start = Math.max(rec.start, safeTrim);
    else rec.end = Math.max(rec.end, safeTrim);
    trimMap.set(arm.edge.id, rec);

    const cwOff = Math.max(outerR + 2.2, safeTrim + Math.max(2.2, crosswalkSetback));
    if (arm.rawLength - cwOff > 6.5) {
      const cw = sampleAlongPolyline(arm.orderedPts, cwOff);
      crosswalks.push({
        center: {
          x: cw.pos.x,
          y: sampleTerrainTriangleElevation(terrain, cw.pos.x, cw.pos.z),
          z: cw.pos.z,
        },
        angleY: Math.atan2(cw.dir.x, cw.dir.z),
        width: Math.max(4.5, arm.edge.width * 0.84),
        length: 2.8,
        distFromNode: Number(cwOff.toFixed(2)),
        armEdgeId: arm.edge.id,
      });

      // Splitter median island placed strictly OUTSIDE the crosswalk stripes ([cwOff + 2.0, cwOff + 5.6])
      if (arm.rawLength - (cwOff + 6.0) > 4.0) {
        const tipSample = sampleAlongPolyline(arm.orderedPts, cwOff + 2.0);
        const baseSample = sampleAlongPolyline(arm.orderedPts, cwOff + 5.6);
        const leftN = perpLeft(tipSample.dir);
        medianNoses.push([
          add(baseSample.pos, scale(leftN, 1.15)),
          tipSample.pos,
          add(baseSample.pos, scale(leftN, -1.15)),
        ]);
      }
    }
  }

  return {
    id: `ix.${node.id}`,
    kind: 'roundabout',
    x: node.x,
    y: node.y,
    z: node.z,
    radius: outerR,
    tier: topTier,
    isSignalized: false,
    junctionPolygon: ensureCCW(junctionPolygon),
    curbArcs,
    sidewalkArcs,
    crosswalks,
    stopLines,
    medianNoses,
    laneArrows,
    centralIsland: {
      radius: islandR,
      polygon: ensureCCW(islandPolygon),
    },
  };
}

/**
 * Solves all modern & ancient intersections with tangent-arc curb fillets, trims road edges flush
 * against their junction polygons, and generates outside-fillet crosswalks, stop bars, median noses,
 * lane arrows, and optional roundabouts.
 */
export function solveFilletedIntersections(
  roadNodes: ReadonlyArray<RoadNode>,
  roadEdges: RoadEdge[],
  terrain: TerrainGrid,
  spec: WorldSpec,
  isAncient: boolean,
  hydrology?: IntersectionHydrologyContext,
): { intersections: IntersectionData[]; trimmedEdges: RoadEdge[] } {
  const eng = spec.roadEngineering;
  const crosswalkSetback = eng?.crosswalkSetback ?? 1.8;
  const roundaboutEnabled = !isAncient && (eng?.roundaboutEnabled ?? false);
  const roundaboutRadius = eng?.roundaboutRadius ?? 18;

  // Map ground road edges to incident nodes and track all elevated/bridge/ramp obstacles
  const incident = new Map<string, RoadEdge[]>();
  const rawLengths = new Map<string, number>();
  const elevatedEdges: RoadEdge[] = [];
  const elevatedEndpointIds = new Set<string>();

  for (const e of roadEdges) {
    const len = polylineLength2D(e.points);
    rawLengths.set(e.id, len);
    if (e.isBridge || e.elevated || e.layer > 0 || e.tier === 'expressway' || e.tier === 'ramp') {
      elevatedEdges.push(e);
      elevatedEndpointIds.add(e.from);
      elevatedEndpointIds.add(e.to);
      continue;
    }
    const lFrom = incident.get(e.from) ?? [];
    lFrom.push(e);
    incident.set(e.from, lFrom);
    const lTo = incident.get(e.to) ?? [];
    lTo.push(e);
    incident.set(e.to, lTo);
  }

  const isClearForRoundabout = (node: RoadNode): boolean => {
    if (elevatedEndpointIds.has(node.id)) return false;

    const river = hydrology?.river;
    if (river?.enabled) {
      const rs = sampleRiverDistance(node.x, node.z, river);
      if (rs.distance < roundaboutRadius + rs.halfWidth + 16) return false;
    }

    const shore = hydrology?.shorelineCurve;
    if (shore && shore.length >= 2) {
      const cs = sampleCoastDistance(node.x, node.z, spec, shore);
      if (cs.signedDistance < roundaboutRadius + 18) return false;
    }

    for (const e of elevatedEdges) {
      const minClear = roundaboutRadius + e.width * 0.5 + 18;
      for (let i = 0; i < e.points.length - 1; i++) {
        const d = distanceToSegment(
          node.x,
          node.z,
          v(e.points[i].x, e.points[i].z),
          v(e.points[i + 1].x, e.points[i + 1].z),
        );
        if (d < minClear) return false;
      }
    }

    if (hydrology?.bridges) {
      for (const brg of hydrology.bridges) {
        const minClear = roundaboutRadius + brg.width * 0.5 + 18;
        for (let i = 0; i < brg.deckPoints.length - 1; i++) {
          const d = distanceToSegment(
            node.x,
            node.z,
            v(brg.deckPoints[i].x, brg.deckPoints[i].z),
            v(brg.deckPoints[i + 1].x, brg.deckPoints[i + 1].z),
          );
          if (d < minClear) return false;
        }
      }
    }

    return true;
  };

  // Pick up to 2 well-spaced major 4-way modern dry inland hubs for roundabout promotion
  const roundaboutNodeIds = new Set<string>();
  if (roundaboutEnabled) {
    const candidates: Array<{ node: RoadNode; score: number }> = [];
    for (const node of roadNodes) {
      if (node.boundary) continue;
      if (!isClearForRoundabout(node)) continue;
      const edges = incident.get(node.id);
      if (!edges || edges.length < 4) continue;
      const hasMajor = edges.some(
        (e) => e.tier === 'avenue' || e.tier === 'arterial' || e.tier === 'collector',
      );
      if (!hasMajor) continue;
      const minLen = Math.min(...edges.map((e) => rawLengths.get(e.id) ?? 0));
      if (minLen < Math.max(26, roundaboutRadius * 1.45)) continue;
      // Prefer central-ish dry inland urban hubs away from world perimeter
      const distCenter = Math.hypot(node.x, node.z);
      if (distCenter > spec.size * 0.42) continue;
      const score =
        edges.reduce((s, e) => s + TIER_RANK[e.tier] * 10, 0) + Math.min(minLen, 90) - distCenter * 0.08;
      candidates.push({ node, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    const picked: RoadNode[] = [];
    for (const c of candidates) {
      if (picked.length >= 2) break;
      if (picked.some((p) => dist(v(p.x, p.z), v(c.node.x, c.node.z)) < 140)) continue;
      picked.push(c.node);
      roundaboutNodeIds.add(c.node.id);
    }
  }

  const trimMap = new Map<string, { start: number; end: number }>();
  const intersections: IntersectionData[] = [];

  for (const node of roadNodes) {
    if (node.boundary) continue;
    const edges = incident.get(node.id);
    if (!edges || edges.length < 2) continue;

    // Build CCW-sorted incident arms
    const arms: IncidentArm[] = [];
    for (const e of edges) {
      const isFromEnd = e.from === node.id;
      const orderedPts = isFromEnd ? e.points : e.points.slice().reverse();
      const rawLength = rawLengths.get(e.id) ?? polylineLength2D(orderedPts);
      if (rawLength < 3.0) continue;
      const sampleStart = sampleAlongPolyline(orderedPts, Math.min(3.5, rawLength * 0.35));
      const dir = normalize(sampleStart.dir);
      arms.push({
        edge: e,
        isFromEnd,
        orderedPts,
        rawLength,
        dir,
        nLeft: perpLeft(dir),
        nRight: scale(perpLeft(dir), -1),
        angle: Math.atan2(dir.z, dir.x),
        halfWidth: e.width * 0.5,
        sidewalkWidth: e.sidewalkWidth,
      });
    }

    if (arms.length < 2) continue;
    // Skip straight collinear degree-2 road joints (deflection < 14 deg)
    if (arms.length === 2) {
      const dotAB = dot(arms[0].dir, arms[1].dir);
      if (dotAB < -0.97) continue;
    }

    arms.sort((a, b) => a.angle - b.angle);

    let topTier: RoadTier = 'alley';
    let maxW = 6;
    for (const a of arms) {
      if (TIER_RANK[a.edge.tier] > TIER_RANK[topTier]) topTier = a.edge.tier;
      if (a.edge.width > maxW) maxW = a.edge.width;
    }

    if (roundaboutNodeIds.has(node.id)) {
      intersections.push(
        buildRoundaboutIntersection(
          node,
          arms,
          topTier,
          terrain,
          roundaboutRadius,
          crosswalkSetback,
          trimMap,
        ),
      );
      continue;
    }

    const P = v(node.x, node.z);
    const fillets: CornerFilletResult[] = [];
    const armTrims = new Array<number>(arms.length).fill(0);

    for (let i = 0; i < arms.length; i++) {
      const armA = arms[i];
      const armB = arms[(i + 1) % arms.length];
      const pairTier: RoadTier =
        TIER_RANK[armA.edge.tier] >= TIER_RANK[armB.edge.tier] ? armA.edge.tier : armB.edge.tier;
      const targetR = defaultFilletRadius(pairTier, eng, isAncient);
      const fillet = solveCornerFillet(P, armA, armB, targetR);
      fillets.push(fillet);
      armTrims[i] = Math.max(armTrims[i], fillet.tArmA);
      armTrims[(i + 1) % arms.length] = Math.max(armTrims[(i + 1) % arms.length], fillet.sArmB);
    }

    // Clamp each arm's trim cleanly <= 0.43 * rawLength and record into global trimMap
    for (let i = 0; i < arms.length; i++) {
      armTrims[i] = Math.min(armTrims[i] + 0.12, arms[i].rawLength * 0.43);
      const rec = trimMap.get(arms[i].edge.id) ?? { start: 0, end: 0 };
      if (arms[i].isFromEnd) rec.start = Math.max(rec.start, armTrims[i]);
      else rec.end = Math.max(rec.end, armTrims[i]);
      trimMap.set(arms[i].edge.id, rec);
    }

    // Stitch exact seamless CCW junctionPolygon around all trimmed arm end-caps + fillet curb arcs
    const polyRaw: Vec2[] = [];
    const curbArcs: CurbArcData[] = [];
    const sidewalkArcs: Vec3[][] = [];

    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      const trim = armTrims[i];
      const rightCap = add(add(P, scale(arm.dir, trim)), scale(arm.nRight, arm.halfWidth));
      const leftCap = add(add(P, scale(arm.dir, trim)), scale(arm.nLeft, arm.halfWidth));
      polyRaw.push(rightCap, leftCap);

      const f = fillets[i];
      for (const pt of f.curbPts2D) polyRaw.push(pt);

      curbArcs.push({
        points: f.curbPts2D.map((q) => ({
          x: q.x,
          y: sampleTerrainTriangleElevation(terrain, q.x, q.z),
          z: q.z,
        })),
        radius: f.radius,
        armA: arm.edge.id,
        armB: arms[(i + 1) % arms.length].edge.id,
        tangentDot: f.tangentDot,
      });

      sidewalkArcs.push(
        f.sidewalkPts2D.map((q) => ({
          x: q.x,
          y: sampleTerrainTriangleElevation(terrain, q.x, q.z),
          z: q.z,
        })),
      );
    }

    let junctionPolygon = dedupe(polyRaw);
    if (junctionPolygon.length < 3 || !isSimple(junctionPolygon)) {
      junctionPolygon = convexHull2D(polyRaw);
    }
    junctionPolygon = ensureCCW(junctionPolygon);

    const isSignalized =
      !isAncient &&
      arms.length >= 3 &&
      (topTier === 'avenue' || topTier === 'arterial' || (topTier === 'collector' && arms.length >= 4));

    // Place crosswalks, recessed stop bars, median noses & lane arrows strictly OUTSIDE fillet arcs
    const crosswalks: CrosswalkData[] = [];
    const stopLines: StopLineData[] = [];
    const medianNoses: Vec2[][] = [];
    const laneArrows: LaneArrowData[] = [];

    if (!isAncient && arms.length >= 3 && (isSignalized || topTier === 'collector' || topTier === 'waterfront')) {
      for (let i = 0; i < arms.length; i++) {
        const arm = arms[i];
        if (arm.edge.tier === 'alley') continue;
        const trim = armTrims[i];
        const halfArm = arm.rawLength * 0.48;
        const cwOffset = trim + Math.max(1.2, crosswalkSetback);
        if (cwOffset + 1.6 > halfArm) continue;

        const cwSample = sampleAlongPolyline(arm.orderedPts, cwOffset);
        const cwY = sampleTerrainTriangleElevation(terrain, cwSample.pos.x, cwSample.pos.z);
        crosswalks.push({
          center: { x: cwSample.pos.x, y: cwY, z: cwSample.pos.z },
          angleY: Math.atan2(cwSample.dir.x, cwSample.dir.z),
          width: Math.max(4.4, arm.edge.width * 0.84),
          length: 2.8,
          distFromNode: Number(cwOffset.toFixed(2)),
          armEdgeId: arm.edge.id,
        });

        // Recessed stop line on right-hand approaching lane (strictly within own half-arm!)
        const stopOffset = cwOffset + 2.3;
        if (stopOffset + 0.6 <= halfArm) {
          const stopSample = sampleAlongPolyline(arm.orderedPts, stopOffset);
          const leftN = perpLeft(stopSample.dir);
          const p0 = add(stopSample.pos, scale(leftN, 0.35));
          const p1 = add(stopSample.pos, scale(leftN, Math.max(1.5, arm.halfWidth - 0.35)));
          stopLines.push({
            start: { x: p0.x, y: sampleTerrainTriangleElevation(terrain, p0.x, p0.z), z: p0.z },
            end: { x: p1.x, y: sampleTerrainTriangleElevation(terrain, p1.x, p1.z), z: p1.z },
            width: 0.55,
          });
        }

        // Rounded median bullnose on 4-lane median avenues (strictly within own half-arm & clear net roadbed >= 14m!)
        const estNetRoadbed = arm.rawLength - trim * 2;
        if (arm.edge.hasMedian && estNetRoadbed >= 14 && cwOffset + 5.8 <= halfArm) {
          const tip = sampleAlongPolyline(arm.orderedPts, cwOffset + 2.2);
          const tail = sampleAlongPolyline(arm.orderedPts, cwOffset + 5.8);
          const leftN = perpLeft(tip.dir);
          medianNoses.push([
            add(tail.pos, scale(leftN, 0.85)),
            add(tip.pos, scale(leftN, 0.55)),
            add(tip.pos, scale(tip.dir, -0.45)),
            add(tip.pos, scale(leftN, -0.55)),
            add(tail.pos, scale(leftN, -0.85)),
          ]);
        }

        // Painted lane arrows ahead of stop bar on longer arms (strictly within own half-arm!)
        const arrowOffset = cwOffset + 6.4;
        if (arrowOffset + 1.8 <= halfArm) {
          const arrSample = sampleAlongPolyline(arm.orderedPts, arrowOffset);
          const leftN = perpLeft(arrSample.dir);
          const laneCenter = add(arrSample.pos, scale(leftN, arm.halfWidth * 0.5));
          // Arrow points toward intersection (-arrSample.dir)
          const arrowDir = scale(arrSample.dir, -1);
          laneArrows.push({
            position: {
              x: laneCenter.x,
              y: sampleTerrainTriangleElevation(terrain, laneCenter.x, laneCenter.z),
              z: laneCenter.z,
            },
            angleY: Math.atan2(arrowDir.x, arrowDir.z),
            kind: i % 3 === 0 ? 'straight_right' : i % 3 === 1 ? 'straight' : 'left',
          });
        }
      }
    }

    const avgRadius = clamp(
      armTrims.reduce((s, t) => s + t, 0) / Math.max(1, armTrims.length),
      Math.max(4.5, maxW * 0.52),
      18,
    );

    intersections.push({
      id: `ix.${node.id}`,
      kind: 'standard',
      x: node.x,
      y: node.y,
      z: node.z,
      radius: Number(avgRadius.toFixed(2)),
      tier: topTier,
      isSignalized,
      junctionPolygon,
      curbArcs,
      sidewalkArcs,
      crosswalks,
      stopLines,
      medianNoses,
      laneArrows,
    });
  }

  // Trim every ground road edge cleanly at its start/end fillet tangent points!
  const trimmedEdges: RoadEdge[] = roadEdges.map((e) => {
    const rawLength = rawLengths.get(e.id) ?? polylineLength2D(e.points);
    if (e.isBridge || e.elevated || e.layer > 0) {
      return { ...e, rawLength, trimStart: 0, trimEnd: 0 };
    }
    const rec = trimMap.get(e.id);
    if (!rec || (rec.start <= 0 && rec.end <= 0)) {
      return { ...e, rawLength, trimStart: 0, trimEnd: 0 };
    }
    let trimStart = rec.start;
    let trimEnd = rec.end;
    const maxTotalTrim = Math.max(0, rawLength - 1.5);
    if (trimStart + trimEnd > maxTotalTrim && trimStart + trimEnd > GEO_EPS) {
      const ratio = maxTotalTrim / (trimStart + trimEnd);
      trimStart *= ratio;
      trimEnd *= ratio;
    }

    const sliced = slicePolyline(e.points, trimStart, trimEnd, terrain);
    return {
      ...e,
      rawLength: Number(rawLength.toFixed(2)),
      trimStart: Number(trimStart.toFixed(2)),
      trimEnd: Number(trimEnd.toFixed(2)),
      points: sliced,
    };
  });

  return { intersections, trimmedEdges };
}
