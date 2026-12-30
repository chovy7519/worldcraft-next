/**
 * Layer 1 (V2 Frontier): Continuous 2.5D Terrain Heightfield with Deterministic Particle Hydraulic
 * & Thermal Erosion, Meandering River, Coastal Bay/Beach/Seawall/Marina Piers, and Fortified City Moat.
 *
 * Pure deterministic synthesis from `(spec.seed, spec.size, spec.geography)` only
 * so district style or atmosphere edits never force terrain recomputation.
 */
import { clamp, hash32, sample } from '../rng';
import {
  GEO_EPS,
  dedupe,
  dist,
  normalize,
  perpLeft,
  pointInPolygon,
  sub,
  v,
  type Polygon,
  type Vec2,
} from '../geom/polygon';
import {
  sampleTerrainElevation,
  type BarbicanData,
  type BridgeSegment,
  type CityWallData,
  type CoastData,
  type CornerTowerData,
  type FountainFeature,
  type GatehouseData,
  type PierData,
  type RiverBranchData,
  type RiverMeshData,
  type RiverwalkSegment,
  type TerrainGrid,
  type Vec3,
  type WallBastionData,
  type WallSegmentData,
} from '../schema/scene';
import type {
  AncientStandardsSpec,
  CityLayoutMode,
  CoastSpec,
  DistrictSpec,
  FortificationsSpec,
  WorldSpec,
} from '../schema/worldSpec';

export interface TerrainStageOutput {
  terrain: TerrainGrid;
  river: RiverMeshData;
  coast?: CoastData;
  riverwalks?: RiverwalkSegment[];
  fountains?: FountainFeature[];
  cityWalls?: CityWallData;
  bridges: BridgeSegment[];
  /** Ordered 2D shoreline samples when coast is enabled (used by roads & parcels). */
  shorelineCurve?: Vec2[];
}

export interface RiverDistanceSample {
  distance: number;
  halfWidth: number;
  closestPoint: Vec2;
  tangent: Vec2;
  /** Signed side relative to river flow: +1 = left bank, -1 = right bank. */
  side: number;
}

export interface CoastDistanceSample {
  /** Signed distance: negative = in ocean water, positive = inland dry land. */
  signedDistance: number;
  closestPoint: Vec2;
  tangent: Vec2;
  /** Outward unit normal pointing inland (away from ocean). */
  inlandNormal: Vec2;
}

// ---------------------------------------------------------------------------
// Deterministic Seeded 2D Value Noise & Ridged Multifractal fBm
// ---------------------------------------------------------------------------

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function latticeNoise(ix: number, iz: number, seed: number): number {
  return hash32([seed, 'tn', ix, iz]) / 0x1_0000_0000;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = latticeNoise(ix, iz, seed);
  const b = latticeNoise(ix + 1, iz, seed);
  const c = latticeNoise(ix, iz + 1, seed);
  const d = latticeNoise(ix + 1, iz + 1, seed);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq, seed + i * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function ridgedFbm2D(x: number, z: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * freq, z * freq, seed + i * 2027);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.1;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// District Spatial Classification & Smooth Blending Weights
// ---------------------------------------------------------------------------

/** Maps any world point (x, z) to its dominant DistrictSpec. */
export function classifyDistrict(x: number, z: number, spec: WorldSpec): DistrictSpec {
  for (const d of spec.districts) {
    if (d.shape === 'polygon' && d.polygon && d.polygon.length >= 3) {
      const poly: Polygon = d.polygon.map(([px, pz]) => v(px, pz));
      if (pointInPolygon(poly, x, z)) return d;
    }
  }

  let best = spec.districts[0];
  let bestScore = Infinity;
  for (const d of spec.districts) {
    const dx = x - d.center[0];
    const dz = z - d.center[1];
    const normDist = Math.hypot(dx, dz) / Math.max(40, d.radius);
    if (normDist < bestScore) {
      bestScore = normDist;
      best = d;
    }
  }
  return best;
}

/** Smooth normalized spatial weights for blending district tensor fields. */
export function districtWeights(
  x: number,
  z: number,
  spec: WorldSpec,
): Array<{ district: DistrictSpec; weight: number }> {
  const raw: Array<{ district: DistrictSpec; weight: number }> = [];
  let sum = 0;

  for (const d of spec.districts) {
    let w = 0;
    if (d.shape === 'polygon' && d.polygon && d.polygon.length >= 3) {
      const poly: Polygon = d.polygon.map(([px, pz]) => v(px, pz));
      if (pointInPolygon(poly, x, z)) w = 4.0;
    }
    if (w === 0) {
      const dx = x - d.center[0];
      const dz = z - d.center[1];
      const normDist = Math.hypot(dx, dz) / Math.max(40, d.radius);
      w = Math.exp(-2.1 * normDist * normDist) + 1e-4;
    }
    raw.push({ district: d, weight: w });
    sum += w;
  }

  const inv = sum > 0 ? 1 / sum : 1;
  return raw.map((item) => ({ district: item.district, weight: item.weight * inv }));
}

// ---------------------------------------------------------------------------
// Coastal Bay Curve & Distance Sampling
// ---------------------------------------------------------------------------

/** Evaluates Lake Michigan engineered shoreline X at Z for `chicago_loop` mode. */
export function chicagoLakefrontXAtZ(z: number, size: number): number {
  const s = size / 800;
  const zn = z / Math.max(1e-4, s);
  const gentleHeadland =
    Math.cos(((zn + 90) / 400) * Math.PI) * 3.0 - Math.sin((zn / 400) * Math.PI * 0.75) * 3.0;
  return (264 + gentleHeadland) * s;
}

/** Evaluates coastal shoreline coordinate along its primary ocean side. */
function evaluateCoastSignedDist(
  x: number,
  z: number,
  size: number,
  seed: number,
  coast: CoastSpec,
  cityLayoutMode?: CityLayoutMode,
): number {
  if (cityLayoutMode === 'chicago_loop' && coast.side === 'east') {
    return chicagoLakefrontXAtZ(z, size) - x; // positive inland (west), negative Lake Michigan (east)
  }
  const half = size / 2;
  const p1 = sample(seed, 'coast_p1') * Math.PI * 2;

  if (coast.side === 'east') {
    const u = z / half; // -1..1
    const cove =
      Math.cos(u * Math.PI * 0.85) * coast.coveDepth * 0.55 +
      Math.sin(u * Math.PI * 2.1 + p1) * coast.coveDepth * 0.22;
    const xShore = coast.shorelineOffset - cove;
    return xShore - x; // positive inland (west), negative ocean (east)
  }
  if (coast.side === 'west') {
    const u = z / half;
    const cove =
      Math.cos(u * Math.PI * 0.85) * coast.coveDepth * 0.55 +
      Math.sin(u * Math.PI * 2.1 + p1) * coast.coveDepth * 0.22;
    const xShore = -coast.shorelineOffset + cove;
    return x - xShore; // positive inland (east), negative ocean (west)
  }

  // 'south' or sweeping 'bay' (CS2 Barrier Bay horseshoe)
  const u = x / half; // -1..1
  const arch =
    coast.side === 'bay'
      ? Math.cos(u * Math.PI * 0.92) * coast.coveDepth * 0.65 -
        Math.sin(u * Math.PI * 1.45 + p1 * 0.3) * coast.coveDepth * 0.28
      : Math.sin(u * Math.PI * 1.8 + p1) * coast.coveDepth * 0.45;
  const zShore = coast.shorelineOffset - arch;
  return zShore - z; // positive inland (north), negative ocean (south)
}

export function sampleCoastDistance(
  x: number,
  z: number,
  spec: WorldSpec,
  shorelineCurve?: ReadonlyArray<Vec2>,
): CoastDistanceSample {
  const coast = spec.geography.coast;
  if (!coast?.enabled || !shorelineCurve || shorelineCurve.length < 2) {
    return {
      signedDistance: Infinity,
      closestPoint: v(0, 0),
      tangent: v(1, 0),
      inlandNormal: v(0, -1),
    };
  }

  const signed = evaluateCoastSignedDist(
    x,
    z,
    spec.size,
    spec.seed,
    coast,
    spec.geography.cityLayoutMode,
  );
  let bestDist = Infinity;
  let bestPt = shorelineCurve[0];
  let bestTan = v(1, 0);

  for (let i = 0; i < shorelineCurve.length - 1; i++) {
    const a = shorelineCurve[i];
    const b = shorelineCurve[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    let t = l2 < GEO_EPS ? 0 : ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = clamp(t, 0, 1);
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestPt = v(px, pz);
      bestTan = normalize(v(dx, dz));
    }
  }

  let inlandNormal = perpLeft(bestTan);
  const testPt = v(bestPt.x + inlandNormal.x * 4, bestPt.z + inlandNormal.z * 4);
  if (
    evaluateCoastSignedDist(
      testPt.x,
      testPt.z,
      spec.size,
      spec.seed,
      coast,
      spec.geography.cityLayoutMode,
    ) < 0
  ) {
    inlandNormal = v(-inlandNormal.x, -inlandNormal.z);
  }

  return {
    signedDistance: signed >= 0 ? bestDist : -bestDist,
    closestPoint: bestPt,
    tangent: bestTan,
    inlandNormal,
  };
}

function buildShorelineCurve(spec: WorldSpec, coast: CoastSpec): Vec2[] {
  const half = spec.size / 2;
  const span = half * 1.12;
  const samples = 65;
  const pts: Vec2[] = [];
  const p1 = sample(spec.seed, 'coast_p1') * Math.PI * 2;
  const isChicago = spec.geography.cityLayoutMode === 'chicago_loop';

  for (let i = 0; i < samples; i++) {
    const uNorm = (i / (samples - 1)) * 2 - 1; // -1..1
    const coord = uNorm * span;
    if (isChicago && coast.side === 'east') {
      pts.push(v(chicagoLakefrontXAtZ(coord, spec.size), coord));
    } else if (coast.side === 'east') {
      const u = coord / half;
      const cove =
        Math.cos(u * Math.PI * 0.85) * coast.coveDepth * 0.55 +
        Math.sin(u * Math.PI * 2.1 + p1) * coast.coveDepth * 0.22;
      pts.push(v(coast.shorelineOffset - cove, coord));
    } else if (coast.side === 'west') {
      const u = coord / half;
      const cove =
        Math.cos(u * Math.PI * 0.85) * coast.coveDepth * 0.55 +
        Math.sin(u * Math.PI * 2.1 + p1) * coast.coveDepth * 0.22;
      pts.push(v(-coast.shorelineOffset + cove, coord));
    } else {
      const u = coord / half;
      const arch =
        coast.side === 'bay'
          ? Math.cos(u * Math.PI * 0.92) * coast.coveDepth * 0.65 -
            Math.sin(u * Math.PI * 1.45 + p1 * 0.3) * coast.coveDepth * 0.28
          : Math.sin(u * Math.PI * 1.8 + p1) * coast.coveDepth * 0.45;
      pts.push(v(coord, coast.shorelineOffset - arch));
    }
  }
  return pts;
}

function buildCoastGeometry(
  spec: WorldSpec,
  coast: CoastSpec,
  shorelineCurve: Vec2[],
  waterLevel: number,
  terrain: TerrainGrid,
  river: RiverMeshData,
): CoastData {
  const half = spec.size / 2;
  const ext = half * 1.16;
  const isChicago = spec.geography.cityLayoutMode === 'chicago_loop';

  // Build closed marine polygon seaward of the shoreline curve
  let waterPolyRaw: Vec2[];
  if (coast.side === 'east') {
    waterPolyRaw = [...shorelineCurve, v(ext, ext), v(ext, -ext)];
  } else if (coast.side === 'west') {
    waterPolyRaw = [...shorelineCurve, v(-ext, ext), v(-ext, -ext)];
  } else {
    waterPolyRaw = [...shorelineCurve, v(ext, ext), v(-ext, ext)];
  }
  const waterPolygon = dedupe(waterPolyRaw);

  // Build sandy beach strip along natural cove segments (breaking cleanly across the river estuary mouth!)
  const beachStrip: Vec2[][] = [];
  if (coast.beachWidth > 2) {
    const startIdx = isChicago
      ? 4
      : coast.hasSeawall
        ? Math.floor(shorelineCurve.length * 0.52)
        : 2;
    const endIdx = isChicago
      ? Math.floor(shorelineCurve.length * 0.33)
      : shorelineCurve.length - 3;
    let landPts: Vec2[] = [];
    let seaPts: Vec2[] = [];
    const flushBeach = () => {
      if (landPts.length >= 2) {
        const beachPoly = dedupe([...landPts, ...seaPts.slice().reverse()]);
        if (beachPoly.length >= 3) beachStrip.push(beachPoly);
      }
      landPts = [];
      seaPts = [];
    };
    const beachDepth = isChicago ? Math.min(8.5, coast.beachWidth * 0.5) : coast.beachWidth;
    for (let i = startIdx; i <= endIdx; i++) {
      const c = shorelineCurve[i];
      const prev = shorelineCurve[Math.max(0, i - 1)];
      const next = shorelineCurve[Math.min(shorelineCurve.length - 1, i + 1)];
      const tan = normalize(sub(next, prev));
      let inN = perpLeft(tan);
      if (
        evaluateCoastSignedDist(
          c.x + inN.x * 4,
          c.z + inN.z * 4,
          spec.size,
          spec.seed,
          coast,
          spec.geography.cityLayoutMode,
        ) < 0
      ) {
        inN = v(-inN.x, -inN.z);
      }
      const lp = v(c.x + inN.x * beachDepth, c.z + inN.z * beachDepth);
      const sp = v(c.x - inN.x * 3.5, c.z - inN.z * 3.5);
      if (river.enabled) {
        const rsC = sampleRiverDistance(c.x, c.z, river);
        const rsL = sampleRiverDistance(lp.x, lp.z, river);
        const rsS = sampleRiverDistance(sp.x, sp.z, river);
        if (
          rsC.distance < rsC.halfWidth + 6.0 ||
          rsL.distance < rsL.halfWidth + 5.0 ||
          rsS.distance < rsS.halfWidth + 6.0
        ) {
          flushBeach();
          continue;
        }
      }
      landPts.push(lp);
      seaPts.push(sp);
    }
    flushBeach();
  }

  // Build stone seawall quay polylines along the urban waterfront (breaking cleanly across the river estuary mouth!)
  const seawallPolylines: Vec3[][] = [];
  if (coast.hasSeawall) {
    const wallEnd = isChicago
      ? shorelineCurve.length - 4
      : Math.floor(shorelineCurve.length * 0.62);
    let poly3d: Vec3[] = [];
    const flushSeawall = () => {
      if (poly3d.length >= 2) seawallPolylines.push(poly3d);
      poly3d = [];
    };
    for (let i = 3; i <= wallEnd; i++) {
      const pt = shorelineCurve[i];
      if (Math.abs(pt.x) > half - 4 || Math.abs(pt.z) > half - 4) {
        flushSeawall();
        continue;
      }
      if (river.enabled) {
        const rs = sampleRiverDistance(pt.x, pt.z, river);
        if (rs.distance < rs.halfWidth + 3.5) {
          flushSeawall();
          continue;
        }
      }
      const y = Math.max(waterLevel + 2.2, sampleTerrainElevation(terrain, pt.x, pt.z) + 0.35);
      poly3d.push({ x: pt.x, y, z: pt.z });
    }
    flushSeawall();
  }

  // Build marina yacht piers jutting into sheltered bay / Monroe Harbor water (clear of river mouth!)
  const piers: PierData[] = [];
  if (coast.hasMarina) {
    const pierFracs = isChicago ? [0.54, 0.63, 0.72, 0.81] : [0.36, 0.45, 0.54, 0.61];
    const deckY = waterLevel + 1.25;
    for (let k = 0; k < pierFracs.length; k++) {
      const idx = Math.floor(pierFracs[k] * (shorelineCurve.length - 1));
      const root = shorelineCurve[idx];
      if (!root || Math.abs(root.x) > half - 30 || Math.abs(root.z) > half - 30) continue;
      if (river.enabled && sampleRiverDistance(root.x, root.z, river).distance < river.width * 0.5 + 10) {
        continue;
      }
      const prev = shorelineCurve[Math.max(0, idx - 1)];
      const next = shorelineCurve[Math.min(shorelineCurve.length - 1, idx + 1)];
      const tan = normalize(sub(next, prev));
      let seaN = perpLeft(tan);
      if (
        evaluateCoastSignedDist(
          root.x + seaN.x * 5,
          root.z + seaN.z * 5,
          spec.size,
          spec.seed,
          coast,
          spec.geography.cityLayoutMode,
        ) > 0
      ) {
        seaN = v(-seaN.x, -seaN.z);
      }

      const pierLen = 42 + (k % 2) * 16;
      const start = { x: root.x - seaN.x * 2, y: deckY, z: root.z - seaN.z * 2 };
      const mid = { x: root.x + seaN.x * (pierLen * 0.5), y: deckY, z: root.z + seaN.z * (pierLen * 0.5) };
      const tip = { x: root.x + seaN.x * pierLen, y: deckY, z: root.z + seaN.z * pierLen };

      const berths: Vec3[] = [];
      for (const frac of [0.35, 0.62, 0.86]) {
        const bx = root.x + seaN.x * (pierLen * frac);
        const bz = root.z + seaN.z * (pierLen * frac);
        berths.push({
          x: bx + tan.x * 5.2,
          y: waterLevel + 0.15,
          z: bz + tan.z * 5.2,
        });
        berths.push({
          x: bx - tan.x * 5.2,
          y: waterLevel + 0.15,
          z: bz - tan.z * 5.2,
        });
      }

      piers.push({
        id: `pier.${k}`,
        points: [start, mid, tip],
        width: 4.8,
        deckY,
        berths,
      });
    }
  }

  return {
    enabled: true,
    waterLevel,
    waterPolygon,
    beachStrip,
    seawallPolylines,
    piers,
  };
}

// ---------------------------------------------------------------------------
// River Spline Synthesis & Distance Queries
// ---------------------------------------------------------------------------

function sampleRibbonDistance(
  x: number,
  z: number,
  pts: ReadonlyArray<Vec2>,
  leftBank: ReadonlyArray<Vec2>,
  rightBank: ReadonlyArray<Vec2>,
  fallbackWidth: number,
): RiverDistanceSample {
  if (pts.length < 2) {
    return {
      distance: Infinity,
      halfWidth: 0,
      closestPoint: v(0, 0),
      tangent: v(0, 1),
      side: 1,
    };
  }

  let bestDist = Infinity;
  let bestPt = pts[0];
  let bestTan = v(0, 1);
  let bestIdx = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    let t = l2 < GEO_EPS ? 0 : ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = clamp(t, 0, 1);
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestPt = v(px, pz);
      bestTan = normalize(v(dx, dz));
      bestIdx = i;
    }
  }

  const left = leftBank[bestIdx];
  const right = rightBank[bestIdx];
  const localHalfWidth =
    left && right ? Math.max(5, dist(left, right) * 0.5) : fallbackWidth * 0.5;
  const nLeft = perpLeft(bestTan);
  const rel = sub(v(x, z), bestPt);
  const side = rel.x * nLeft.x + rel.z * nLeft.z >= 0 ? 1 : -1;

  return {
    distance: bestDist,
    halfWidth: localHalfWidth,
    closestPoint: bestPt,
    tangent: bestTan,
    side,
  };
}

export function sampleRiverDistance(x: number, z: number, river: RiverMeshData): RiverDistanceSample {
  if (!river.enabled || river.centerline.length < 2) {
    return {
      distance: Infinity,
      halfWidth: 0,
      closestPoint: v(0, 0),
      tangent: v(0, 1),
      side: 1,
    };
  }

  let best = sampleRibbonDistance(
    x,
    z,
    river.centerline,
    river.leftBank,
    river.rightBank,
    river.width,
  );
  if (river.branches && river.branches.length > 0) {
    for (const br of river.branches) {
      const cand = sampleRibbonDistance(
        x,
        z,
        br.centerline,
        br.leftBank,
        br.rightBank,
        br.width,
      );
      if (cand.distance - cand.halfWidth < best.distance - best.halfWidth) {
        best = cand;
      }
    }
  }
  return best;
}

function buildRibbonPolygons(
  centerline: Vec2[],
  halfWidths: number[],
  bankSetback: number,
): { leftBank: Vec2[]; rightBank: Vec2[]; waterPolygon: Polygon; bankBufferPolygon: Polygon } {
  const leftBank: Vec2[] = [];
  const rightBank: Vec2[] = [];
  const leftBuf: Vec2[] = [];
  const rightBuf: Vec2[] = [];

  for (let i = 0; i < centerline.length; i++) {
    const prev = centerline[Math.max(0, i - 1)];
    const next = centerline[Math.min(centerline.length - 1, i + 1)];
    const tan = normalize(sub(next, prev));
    const n = perpLeft(tan);
    const hw = halfWidths[i];
    const hwBuf = hw + bankSetback;
    const c = centerline[i];

    leftBank.push(v(c.x + n.x * hw, c.z + n.z * hw));
    rightBank.push(v(c.x - n.x * hw, c.z - n.z * hw));
    leftBuf.push(v(c.x + n.x * hwBuf, c.z + n.z * hwBuf));
    rightBuf.push(v(c.x - n.x * hwBuf, c.z - n.z * hwBuf));
  }

  return {
    leftBank,
    rightBank,
    waterPolygon: dedupe([...leftBank, ...rightBank.slice().reverse()]),
    bankBufferPolygon: dedupe([...leftBuf, ...rightBuf.slice().reverse()]),
  };
}

/**
 * Builds the iconic Chicago River Y-Confluence (`branchMode: 'chicago_y'`):
 * - Primary ribbon: Lake Michigan Harbor Lock -> straight West Main Branch (`z=-82`, 44m wide)
 *   -> smooth Wolf Point curve -> straight South Branch (`x=-168`, 39m wide).
 * - Secondary tributary (`river.branches[0]`): North Branch heading NNW from Wolf Point (`(-162,-74) -> (-260,-420)`, 35m wide).
 */
function buildChicagoYRiver(spec: WorldSpec, waterLevel: number): RiverMeshData {
  const s = spec.size / 800;
  const half = spec.size / 2;
  const mainHw = Math.max(14, (spec.geography.river.width * 0.5) * s);
  const southHw = Math.max(13, 19.5 * s);
  const northHw = Math.max(12, 17.5 * s);
  const zMain = -82 * s;
  const xSouth = -168 * s;
  const turnR = 34 * s;
  const turnCx = xSouth + turnR; // -134 * s
  const turnCz = zMain + turnR; // -48 * s
  const xMouth = spec.geography.coast?.enabled
    ? chicagoLakefrontXAtZ(zMain, spec.size) + 1.8
    : half * 1.06;

  const centerline: Vec2[] = [];
  const halfWidths: number[] = [];

  // 1. Main Branch (East Lake Michigan Lock -> West to Wolf Point arc start)
  const mainSteps = 22;
  for (let i = 0; i <= mainSteps; i++) {
    const t = i / mainSteps;
    const x = xMouth + (turnCx - xMouth) * t;
    centerline.push(v(x, zMain));
    halfWidths.push(mainHw);
  }

  // 2. Wolf Point smooth 90-degree bend (Main -> South Branch)
  const arcSteps = 10;
  for (let i = 1; i <= arcSteps; i++) {
    const t = i / arcSteps;
    const ang = -Math.PI * 0.5 - t * (Math.PI * 0.5); // -PI/2 -> -PI
    centerline.push(v(turnCx + Math.cos(ang) * turnR, turnCz + Math.sin(ang) * turnR));
    halfWidths.push(mainHw + (southHw - mainHw) * t);
  }

  // 3. South Branch (straight South from Wolf Point to southern world edge)
  const southEndZ = half * 1.06;
  const southSteps = 22;
  for (let i = 1; i <= southSteps; i++) {
    const t = i / southSteps;
    centerline.push(v(xSouth, turnCz + (southEndZ - turnCz) * t));
    halfWidths.push(southHw);
  }

  // Riverwalk setback = 6.5m (exact width of stepped limestone Riverwalk right up to Upper Wacker bulkhead!)
  const rwSetback = 6.5 * s;
  const mainRib = buildRibbonPolygons(centerline, halfWidths, rwSetback);

  // 4. North Branch Tributary (Wolf Point basin -> NNW toward (-256, -400))
  const nbCenter: Vec2[] = [];
  const nbHws: number[] = [];
  const nbSteps = 20;
  const nbStartX = -164 * s;
  const nbStartZ = -68 * s;
  const nbEndZ = -half * 1.06;
  const nbSlopeX = (-256 * s - xSouth) / (-half - zMain); // dx/dz
  for (let i = 0; i <= nbSteps; i++) {
    const t = i / nbSteps;
    const z = nbStartZ + (nbEndZ - nbStartZ) * t;
    const x = t < 0.08 ? nbStartX + (xSouth - nbStartX) * (t / 0.08) : xSouth + (z - zMain) * nbSlopeX;
    nbCenter.push(v(x, z));
    nbHws.push(northHw);
  }
  const nbRib = buildRibbonPolygons(nbCenter, nbHws, rwSetback);
  const northBranch: RiverBranchData = {
    id: 'branch.north',
    width: northHw * 2,
    centerline: nbCenter,
    leftBank: nbRib.leftBank,
    rightBank: nbRib.rightBank,
    waterPolygon: nbRib.waterPolygon,
    bankBufferPolygon: nbRib.bankBufferPolygon,
  };

  return {
    enabled: true,
    waterLevel,
    width: mainHw * 2,
    centerline,
    leftBank: mainRib.leftBank,
    rightBank: mainRib.rightBank,
    waterPolygon: mainRib.waterPolygon,
    bankBufferPolygon: mainRib.bankBufferPolygon,
    branches: [northBranch],
  };
}

/** Synthesizes continuous 6.5m wide stepped limestone Riverwalk esplanades along ALL Chicago River canyon banks. */
function buildChicagoRiverwalks(spec: WorldSpec, river: RiverMeshData): RiverwalkSegment[] {
  if (!river.enabled || river.centerline.length < 4) return [];
  const s = spec.size / 800;
  const half = spec.size / 2 - 4;
  const rwW = 6.5 * s;
  const rwElev = Number((river.waterLevel + 0.85).toFixed(2));
  const upperY = Number((river.waterLevel + 3.1).toFixed(2));
  const northBranch = river.branches?.[0];

  const buildStripFromBanks = (
    id: string,
    innerPts: ReadonlyArray<Vec2>,
    outerNormals: ReadonlyArray<Vec2>,
    skipFn?: (pt: Vec2) => boolean,
  ): RiverwalkSegment[] => {
    const segs: RiverwalkSegment[] = [];
    let innerRun: Vec2[] = [];
    let outerRun: Vec2[] = [];
    const flush = () => {
      if (innerRun.length >= 2) {
        const poly = dedupe([...innerRun, ...outerRun.slice().reverse()]);
        if (poly.length >= 4) {
          segs.push({
            id: segs.length === 0 ? id : `${id}.${segs.length}`,
            polygon: poly,
            elevation: rwElev,
            bankWallLine: outerRun.map((p) => ({ x: p.x, y: upperY, z: p.z })),
            hasRailings: true,
          });
        }
      }
      innerRun = [];
      outerRun = [];
    };

    for (let i = 0; i < innerPts.length; i++) {
      const p = innerPts[i];
      const n = outerNormals[i];
      const o = v(p.x + n.x * rwW, p.z + n.z * rwW);
      if (
        Math.abs(p.x) > half ||
        Math.abs(p.z) > half ||
        Math.abs(o.x) > half ||
        Math.abs(o.z) > half ||
        (skipFn && (skipFn(p) || skipFn(o)))
      ) {
        flush();
        continue;
      }
      innerRun.push(p);
      outerRun.push(o);
    }
    flush();
    return segs;
  };

  const out: RiverwalkSegment[] = [];

  // Primary ribbon: rightBank = Continuous Loop Inner Riverwalk (Main South + Wolf Point Loop Bend + South East!)
  const rightNormals = river.centerline.map((c, i) => normalize(sub(river.rightBank[i], c)));
  const xLakeClip = (spec.geography.coast?.enabled ? chicagoLakefrontXAtZ(-82 * s, spec.size) - 6 : half);
  out.push(
    ...buildStripFromBanks('rw.loop.inner', river.rightBank, rightNormals, (pt) => pt.x > xLakeClip),
  );

  // Primary ribbon: leftBank = River North (Main North) & West Loop (South West), breaking cleanly at North Branch mouth!
  const leftNormals = river.centerline.map((c, i) => normalize(sub(river.leftBank[i], c)));
  out.push(
    ...buildStripFromBanks('rw.outer.banks', river.leftBank, leftNormals, (pt) => {
      if (pt.x > xLakeClip) return true;
      if (northBranch) {
        const nbDist = sampleRibbonDistance(
          pt.x,
          pt.z,
          northBranch.centerline,
          northBranch.leftBank,
          northBranch.rightBank,
          northBranch.width,
        );
        if (nbDist.distance < nbDist.halfWidth + 2.5) return true;
      }
      return false;
    }),
  );

  // North Branch both banks (starting cleanly north of Main Branch confluence)
  if (northBranch && northBranch.centerline.length >= 4) {
    const nbLeftN = northBranch.centerline.map((c, i) => normalize(sub(northBranch.leftBank[i], c)));
    const nbRightN = northBranch.centerline.map((c, i) => normalize(sub(northBranch.rightBank[i], c)));
    const skipMain = (pt: Vec2) => {
      const md = sampleRibbonDistance(
        pt.x,
        pt.z,
        river.centerline,
        river.leftBank,
        river.rightBank,
        river.width,
      );
      return md.distance < md.halfWidth + 2.5;
    };
    out.push(...buildStripFromBanks('rw.north.west', northBranch.leftBank, nbLeftN, skipMain));
    out.push(...buildStripFromBanks('rw.north.east', northBranch.rightBank, nbRightN, skipMain));
  }

  return out;
}

function buildRiverData(spec: WorldSpec, waterLevel: number): RiverMeshData {
  const rSpec = spec.geography.river;
  if (!rSpec.enabled) {
    return {
      enabled: false,
      waterLevel,
      width: 0,
      centerline: [],
      leftBank: [],
      rightBank: [],
      waterPolygon: [],
      bankBufferPolygon: [],
    };
  }
  if (rSpec.branchMode === 'chicago_y') {
    return buildChicagoYRiver(spec, waterLevel);
  }

  const half = spec.size / 2;
  const fort = spec.geography.fortifications;
  const coast = spec.geography.coast;
  const rad = (rSpec.angle * Math.PI) / 180;
  const flowDir = v(Math.sin(rad), Math.cos(rad));
  const lateralDir = v(Math.cos(rad), -Math.sin(rad));

  const phase1 = sample(spec.seed, 'river_p1') * Math.PI * 2;
  const phase2 = sample(spec.seed, 'river_p2') * Math.PI * 2;
  const meanderAmp = rSpec.meander * spec.size * (fort?.enabled ? 0.065 : 0.14);
  const span = fort?.enabled
    ? Math.max(fort.wallRadiusX, fort.wallRadiusZ) - fort.wallWidth * 0.5 - 12
    : half * 1.32;
  const samples = 49;

  const centerline: Vec2[] = [];
  const halfWidths: number[] = [];

  const estuaryCutoffSd = -1.5;
  let prevSample: { pt: Vec2; sd: number; hw: number } | null = null;

  for (let i = 0; i < samples; i++) {
    const u = i / (samples - 1);
    const s = (u * 2 - 1) * span;
    const lat =
      rSpec.offset +
      Math.sin(u * Math.PI * 2.15 + phase1) * meanderAmp * 0.72 +
      Math.sin(u * Math.PI * 4.3 + phase2) * meanderAmp * 0.28;

    const pt = v(flowDir.x * s + lateralDir.x * lat, flowDir.z * s + lateralDir.z * lat);
    const wJitter = 0.9 + 0.18 * Math.sin(u * Math.PI * 3.0 + phase2);
    let hw = Math.max(5, rSpec.width * 0.5 * wJitter);

    // If coastal bay is active, widen gently into an estuary mouth and interpolate the exact
    // shoreline crossing (`sd = -1.5`) so river water meets ocean bay seamlessly while concrete
    // embankments terminate cleanly at the seawall without jutting into open ocean water!
    if (coast?.enabled) {
      const sd = evaluateCoastSignedDist(pt.x, pt.z, spec.size, spec.seed, coast);
      if (sd < 45) {
        hw *= 1 + (1 - clamp((sd + 8) / 53, 0, 1)) * 0.35;
      }
      if (sd >= estuaryCutoffSd) {
        if (prevSample && prevSample.sd < estuaryCutoffSd) {
          const frac = (estuaryCutoffSd - prevSample.sd) / Math.max(1e-6, sd - prevSample.sd);
          centerline.push(
            v(
              prevSample.pt.x + (pt.x - prevSample.pt.x) * frac,
              prevSample.pt.z + (pt.z - prevSample.pt.z) * frac,
            ),
          );
          halfWidths.push(Math.max(prevSample.hw, hw, rSpec.width * 0.5 * 1.18));
        }
        centerline.push(pt);
        halfWidths.push(hw);
      } else if (prevSample && prevSample.sd >= estuaryCutoffSd) {
        const frac = (prevSample.sd - estuaryCutoffSd) / Math.max(1e-6, prevSample.sd - sd);
        centerline.push(
          v(
            prevSample.pt.x + (pt.x - prevSample.pt.x) * frac,
            prevSample.pt.z + (pt.z - prevSample.pt.z) * frac,
          ),
        );
        halfWidths.push(Math.max(prevSample.hw, hw, rSpec.width * 0.5 * 1.18));
      }
      prevSample = { pt, sd, hw };
      continue;
    }

    centerline.push(pt);
    halfWidths.push(hw);
  }

  if (centerline.length < 3) {
    return {
      enabled: false,
      waterLevel,
      width: 0,
      centerline: [],
      leftBank: [],
      rightBank: [],
      waterPolygon: [],
      bankBufferPolygon: [],
    };
  }

  const leftBank: Vec2[] = [];
  const rightBank: Vec2[] = [];
  const leftBuf: Vec2[] = [];
  const rightBuf: Vec2[] = [];
  const bankSetback = fort?.enabled ? 4.5 : 6.5;

  for (let i = 0; i < centerline.length; i++) {
    const prev = centerline[Math.max(0, i - 1)];
    const next = centerline[Math.min(centerline.length - 1, i + 1)];
    const tan = normalize(sub(next, prev));
    const n = perpLeft(tan);
    const hw = halfWidths[i];
    const hwBuf = hw + bankSetback;
    const c = centerline[i];

    leftBank.push(v(c.x + n.x * hw, c.z + n.z * hw));
    rightBank.push(v(c.x - n.x * hw, c.z - n.z * hw));
    leftBuf.push(v(c.x + n.x * hwBuf, c.z + n.z * hwBuf));
    rightBuf.push(v(c.x - n.x * hwBuf, c.z - n.z * hwBuf));
  }

  const waterPolygon = dedupe([...leftBank, ...rightBank.slice().reverse()]);
  const bankBufferPolygon = dedupe([...leftBuf, ...rightBuf.slice().reverse()]);

  return {
    enabled: true,
    waterLevel,
    width: rSpec.width,
    centerline,
    leftBank,
    rightBank,
    waterPolygon,
    bankBufferPolygon,
  };
}

// ---------------------------------------------------------------------------
// Chinese Ancient City Fortifications, Battered Walls, Barbicans & Moat
// ---------------------------------------------------------------------------

export interface MoatGeometryInfo {
  baseWidth: number;
  topWidth: number;
  outerBatter: number;
  innerBatter: number;
  barbicanEnabled: boolean;
  barbicanDepth: number;
  barbicanHalfWidth: number;
  barbicanWallWidth: number;
  barbicanWallBase: number;
  /** Military berm width (`护城马道`) between outer barbican/wall toe and moat inner bank. */
  horsePathWidth: number;
  /** Distance from main wall centerline outward to moat inner bank. */
  moatInnerOffset: number;
  /** Distance from main wall centerline outward to moat outer bank. */
  moatOuterOffset: number;
  /** Distance from main wall centerline outward to moat bridge inner abutment. */
  bridgeInnerOffset: number;
}

export function computeMoatGeometry(
  fort: FortificationsSpec,
  ancient?: AncientStandardsSpec,
): MoatGeometryInfo {
  const baseWidth = Number((fort.wallWidth * 1.32).toFixed(2));
  const topWidth = Number((fort.wallWidth * 0.82).toFixed(2));
  const outerBatter = 0.16;
  const innerBatter = 0.28;
  const barbicanEnabled = ancient?.enabled !== false && ancient?.barbicanEnabled !== false;
  const barbicanDepth = barbicanEnabled ? 24 : 0;
  const barbicanHalfWidth = 20;
  const barbicanWallWidth = 6.2;
  const barbicanWallBase = Number((barbicanWallWidth * 1.28).toFixed(2));
  const horsePathWidth = 12.0;

  const outerToeOffset = barbicanEnabled
    ? fort.wallWidth * 0.5 + barbicanDepth + barbicanWallBase * 0.5
    : baseWidth * 0.5;
  const moatInnerOffset = Number((outerToeOffset + horsePathWidth).toFixed(2));
  const moatOuterOffset = Number((moatInnerOffset + fort.moatWidth).toFixed(2));
  const bridgeInnerOffset = Number((outerToeOffset + 3.0).toFixed(2));

  return {
    baseWidth,
    topWidth,
    outerBatter,
    innerBatter,
    barbicanEnabled,
    barbicanDepth,
    barbicanHalfWidth,
    barbicanWallWidth,
    barbicanWallBase,
    horsePathWidth,
    moatInnerOffset,
    moatOuterOffset,
    bridgeInnerOffset,
  };
}

function isInsideMoatBand(
  x: number,
  z: number,
  fort: FortificationsSpec,
  ancient?: AncientStandardsSpec,
): boolean {
  if (!fort.enabled || fort.moatWidth <= 0) return false;
  const mg = computeMoatGeometry(fort, ancient);
  const innerX = fort.wallRadiusX + mg.moatInnerOffset;
  const innerZ = fort.wallRadiusZ + mg.moatInnerOffset;
  const outerX = fort.wallRadiusX + mg.moatOuterOffset;
  const outerZ = fort.wallRadiusZ + mg.moatOuterOffset;

  const inOuter = Math.abs(x) <= outerX && Math.abs(z) <= outerZ;
  const inInner = Math.abs(x) < innerX && Math.abs(z) < innerZ;
  if (!inOuter || inInner) return false;

  return true;
}

function buildCityWallsData(
  fort: FortificationsSpec,
  terrain: TerrainGrid,
  waterLevel: number,
  ancient?: AncientStandardsSpec,
): { cityWalls: CityWallData; moatBridges: BridgeSegment[] } {
  const rx = fort.wallRadiusX;
  const rz = fort.wallRadiusZ;
  const wh = fort.wallHeight;
  const ww = fort.wallWidth;
  const mg = computeMoatGeometry(fort, ancient);
  const barbicanShape = ancient?.barbicanShape ?? 'square';
  const gateHalfSpan = 12; // 24m gate opening for grand cardinal avenue + arched gatehouse
  const gates = new Set(fort.gates);

  const sampleWallY = (x: number, z: number) =>
    Math.max(waterLevel + 2.4, sampleTerrainElevation(terrain, x, z));

  const wallSegments: WallSegmentData[] = [];
  const bastions: WallBastionData[] = [];
  const gatehouses: GatehouseData[] = [];
  const barbicans: BarbicanData[] = [];
  const moatBridges: BridgeSegment[] = [];

  const gateDefs: Array<{
    side: 'north' | 'south' | 'east' | 'west';
    name: string;
    axis: 'x' | 'z';
    fixed: number;
    span: number;
    outSign: number;
    rotY: number;
  }> = [
    { side: 'north', name: '玄武门', axis: 'x', fixed: -rz, span: rx, outSign: -1, rotY: Math.PI },
    { side: 'south', name: '朱雀门', axis: 'x', fixed: rz, span: rx, outSign: 1, rotY: 0 },
    { side: 'east', name: '青龙门', axis: 'z', fixed: rx, span: rz, outSign: 1, rotY: Math.PI * 0.5 },
    { side: 'west', name: '白虎门', axis: 'z', fixed: -rx, span: rz, outSign: -1, rotY: -Math.PI * 0.5 },
  ];

  const mainWallProps = {
    width: ww,
    baseWidth: mg.baseWidth,
    topWidth: mg.topWidth,
    outerBatter: mg.outerBatter,
    innerBatter: mg.innerBatter,
    height: wh,
    hasCrenellations: true,
  };

  let segIdx = 0;
  let bstIdx = 0;

  for (const gd of gateDefs) {
    const hasGate = gates.has(gd.side);
    const makePt = (along: number, offsetOut = 0): Vec3 => {
      const px = gd.axis === 'x' ? along : gd.fixed + gd.outSign * offsetOut;
      const pz = gd.axis === 'x' ? gd.fixed + gd.outSign * offsetOut : along;
      return { x: px, y: sampleWallY(px, pz), z: pz };
    };

    if (hasGate) {
      // Two battered curtain segments flanking the cardinal gate opening
      wallSegments.push({
        id: `wall.${segIdx++}`,
        start: makePt(-gd.span),
        end: makePt(-gateHalfSpan),
        ...mainWallProps,
      });
      wallSegments.push({
        id: `wall.${segIdx++}`,
        start: makePt(-gateHalfSpan),
        end: makePt(gateHalfSpan),
        ...mainWallProps,
        isGateOpening: true,
      });
      wallSegments.push({
        id: `wall.${segIdx++}`,
        start: makePt(gateHalfSpan),
        end: makePt(gd.span),
        ...mainWallProps,
      });

      const gp = makePt(0);
      gatehouses.push({
        id: `gate.${gd.side}`,
        name: gd.name,
        x: gp.x,
        y: gp.y,
        z: gp.z,
        width: 34,
        depth: mg.baseWidth + 5.5,
        height: wh + 11.5,
        rotationY: gd.rotY,
        archWidth: 16,
        archHeight: 7.5,
      });

      // Projecting 瓮城 (Barbican) enclosing the outer gate courtyard + 箭楼 arrow tower gate
      if (mg.barbicanEnabled) {
        const innerOff = ww * 0.5;
        const outerOff = innerOff + mg.barbicanDepth;
        const bHalfW = mg.barbicanHalfWidth;
        const bGateHalf = 7.5;
        const bWallH = Math.max(7.5, wh - 0.8);
        const bWallProps = {
          width: mg.barbicanWallWidth,
          baseWidth: mg.barbicanWallBase,
          topWidth: Number((mg.barbicanWallWidth * 0.82).toFixed(2)),
          outerBatter: mg.outerBatter,
          innerBatter: mg.innerBatter,
          height: bWallH,
          hasCrenellations: true,
        };

        const bSegs: WallSegmentData[] = [];
        if (barbicanShape === 'semicircular') {
          const arcSteps = 6;
          for (let a = 0; a < arcSteps; a++) {
            const ang0 = Math.PI - (a / arcSteps) * Math.PI;
            const ang1 = Math.PI - ((a + 1) / arcSteps) * Math.PI;
            const p0 = makePt(Math.cos(ang0) * bHalfW, innerOff + Math.sin(ang0) * mg.barbicanDepth);
            const p1 = makePt(Math.cos(ang1) * bHalfW, innerOff + Math.sin(ang1) * mg.barbicanDepth);
            const isCenterOpen = a === 2 || a === 3;
            bSegs.push({
              id: `barb.${gd.side}.${a}`,
              start: p0,
              end: p1,
              ...bWallProps,
              ...(isCenterOpen ? { isGateOpening: true } : {}),
            });
          }
        } else {
          // Square barbican: left flank, right flank, and front curtain flanking arrow tower gate
          bSegs.push(
            {
              id: `barb.${gd.side}.L`,
              start: makePt(-bHalfW, innerOff),
              end: makePt(-bHalfW, outerOff),
              ...bWallProps,
            },
            {
              id: `barb.${gd.side}.R`,
              start: makePt(bHalfW, innerOff),
              end: makePt(bHalfW, outerOff),
              ...bWallProps,
            },
            {
              id: `barb.${gd.side}.FL`,
              start: makePt(-bHalfW, outerOff),
              end: makePt(-bGateHalf, outerOff),
              ...bWallProps,
            },
            {
              id: `barb.${gd.side}.FG`,
              start: makePt(-bGateHalf, outerOff),
              end: makePt(bGateHalf, outerOff),
              ...bWallProps,
              isGateOpening: true,
            },
            {
              id: `barb.${gd.side}.FR`,
              start: makePt(bGateHalf, outerOff),
              end: makePt(bHalfW, outerOff),
              ...bWallProps,
            },
          );
        }

        const bCenter = makePt(0, innerOff + mg.barbicanDepth * 0.5);
        const arrowPos = makePt(0, outerOff);
        const arrowTowerGate: GatehouseData = {
          id: `gate.barb.${gd.side}`,
          name: `${gd.name}箭楼`,
          x: arrowPos.x,
          y: arrowPos.y,
          z: arrowPos.z,
          width: 24,
          depth: mg.barbicanWallBase + 4.5,
          height: wh + 9.2,
          rotationY: gd.rotY,
          archWidth: 14,
          archHeight: 7.0,
        };

        barbicans.push({
          id: `barbican.${gd.side}`,
          gateName: gd.name,
          x: bCenter.x,
          y: bCenter.y,
          z: bCenter.z,
          width: bHalfW * 2,
          depth: mg.barbicanDepth,
          height: bWallH,
          rotationY: gd.rotY,
          shape: barbicanShape,
          wallSegments: bSegs,
          arrowTowerGate,
        });
      }

      // 3-arch stone moat bridge carrying cardinal avenue across the outer moat
      if (fort.moatWidth > 0) {
        const innerOffset = mg.bridgeInnerOffset;
        const outerOffset = mg.moatOuterOffset + 8;
        const pStart = makePt(0, innerOffset);
        const pEnd = makePt(0, outerOffset);
        const baseY = Math.max(pStart.y, pEnd.y, waterLevel + 2.4);
        const archPeak = Math.max(baseY + 2.4, waterLevel + 6.4);
        const deckPoints: Vec3[] = [];
        for (let s = 0; s <= 10; s++) {
          const t = s / 10;
          const bx = pStart.x + (pEnd.x - pStart.x) * t;
          const bz = pStart.z + (pEnd.z - pStart.z) * t;
          const linY = pStart.y + (pEnd.y - pStart.y) * t;
          deckPoints.push({
            x: bx,
            y: linY + Math.sin(t * Math.PI) * Math.max(1.8, archPeak - linY),
            z: bz,
          });
        }
        const midPt = deckPoints[5];
        moatBridges.push({
          id: `brg.moat.${gd.side}`,
          roadEdgeId: `road.bridge.moat.${gd.side}`,
          start: deckPoints[0],
          end: deckPoints[deckPoints.length - 1],
          deckPoints,
          width: 14,
          clearance: Math.max(3.6, midPt.y - waterLevel),
          piers: [
            {
              x: pStart.x + (pEnd.x - pStart.x) * 0.33,
              y: waterLevel - 2.6,
              z: pStart.z + (pEnd.z - pStart.z) * 0.33,
            },
            {
              x: pStart.x + (pEnd.x - pStart.x) * 0.67,
              y: waterLevel - 2.6,
              z: pStart.z + (pEnd.z - pStart.z) * 0.67,
            },
          ],
          bridgeStyle: 'stone_arch',
          archCount: 3,
          hasParapet: true,
        });
      }
    } else {
      wallSegments.push({
        id: `wall.${segIdx++}`,
        start: makePt(-gd.span),
        end: makePt(gd.span),
        ...mainWallProps,
      });
    }

    // Projecting 马面 bastions spaced symmetrically along the curtain wall (clear of barbican!)
    const bastionPositions = [-gd.span * 0.68, -gd.span * 0.36, gd.span * 0.36, gd.span * 0.68];
    for (const along of bastionPositions) {
      const bp = makePt(along, mg.baseWidth * 0.45);
      bastions.push({
        id: `bst.${bstIdx++}`,
        x: bp.x,
        y: bp.y,
        z: bp.z,
        width: 11,
        depth: 10,
        height: wh + 1.2,
        rotationY: gd.rotY,
      });
    }
  }

  // 4 Corner Watchtowers (十字歇山角楼)
  const cornerCoords: Array<[number, number, number]> = [
    [-rx, -rz, Math.PI * 0.75],
    [rx, -rz, -Math.PI * 0.75],
    [rx, rz, -Math.PI * 0.25],
    [-rx, rz, Math.PI * 0.25],
  ];
  const cornerTowers: CornerTowerData[] = cornerCoords.map(([cx, cz, rotY], i) => ({
    id: `ctower.${i}`,
    x: cx,
    y: sampleWallY(cx, cz),
    z: cz,
    width: mg.baseWidth + 4.5,
    height: wh + 11.5,
    rotationY: rotY,
    roofStyle: 'cruciform_xieshan',
  }));

  // 4 rectangular moat channel strips encircling walls & barbicans with clear 护城马道 berm
  const moatPolygon: Vec2[][] = [];
  if (fort.moatWidth > 0) {
    const inX = rx + mg.moatInnerOffset;
    const inZ = rz + mg.moatInnerOffset;
    const outX = rx + mg.moatOuterOffset;
    const outZ = rz + mg.moatOuterOffset;
    moatPolygon.push([v(-outX, -outZ), v(outX, -outZ), v(outX, -inZ), v(-outX, -inZ)]);
    moatPolygon.push([v(-outX, inZ), v(outX, inZ), v(outX, outZ), v(-outX, outZ)]);
    moatPolygon.push([v(-outX, -inZ), v(-inX, -inZ), v(-inX, inZ), v(-outX, inZ)]);
    moatPolygon.push([v(inX, -inZ), v(outX, -inZ), v(outX, inZ), v(inX, inZ)]);
  }

  return {
    cityWalls: {
      enabled: true,
      ...(moatPolygon.length > 0 ? { moatPolygon } : {}),
      horsePathWidth: mg.horsePathWidth,
      wallSegments,
      bastions,
      gatehouses,
      cornerTowers,
      ...(barbicans.length > 0 ? { barbicans } : {}),
    },
    moatBridges,
  };
}

// ---------------------------------------------------------------------------
// River Bridges
// ---------------------------------------------------------------------------

function buildRiverBridges(spec: WorldSpec, terrain: TerrainGrid, river: RiverMeshData): BridgeSegment[] {
  // Chicago Loop builds all 13 avenue-aligned bascule truss bridges directly inside roads.ts!
  if (spec.geography.cityLayoutMode === 'chicago_loop') return [];
  const count = spec.geography.river.enabled ? spec.geography.river.bridges : 0;
  if (count <= 0 || river.centerline.length < 5) return [];

  const half = spec.size / 2;
  const coast = spec.geography.coast;
  const fort = spec.geography.fortifications;
  const margin = fort?.enabled ? 30 : 42;

  const interiorIndices: number[] = [];
  for (let i = 3; i < river.centerline.length - 3; i++) {
    const p = river.centerline[i];
    if (Math.abs(p.x) >= half - margin || Math.abs(p.z) >= half - margin) continue;
    if (fort?.enabled) {
      if (Math.abs(p.x) > fort.wallRadiusX - 36 || Math.abs(p.z) > fort.wallRadiusZ - 36) continue;
    }
    if (coast?.enabled) {
      const sd = evaluateCoastSignedDist(p.x, p.z, spec.size, spec.seed, coast);
      if (sd < 32) continue;
    }
    interiorIndices.push(i);
  }
  if (interiorIndices.length === 0) return [];

  const bridges: BridgeSegment[] = [];
  // For southern coastal bays (Qingdao/Xiamen mode), align urban river bridges cleanly with
  // East-West downtown avenues (south of the foothill expressway & inland of the bayfront bridge!)
  const isSouthBay = Boolean(coast?.enabled && (coast.side === 'bay' || coast.side === 'south'));
  const targetZs =
    isSouthBay && count === 2
      ? [-62, 28]
      : isSouthBay && count >= 3
        ? [-115, -30, 48]
        : null;

  for (let k = 0; k < count; k++) {
    let idx: number;
    if (targetZs && targetZs[k] !== undefined) {
      const tz = targetZs[k];
      idx = interiorIndices.reduce((best, cur) =>
        Math.abs(river.centerline[cur].z - tz) < Math.abs(river.centerline[best].z - tz) ? cur : best,
      );
    } else {
      const frac = count === 1 ? 0.5 : 0.2 + (k / (count - 1)) * 0.6;
      idx = interiorIndices[Math.min(interiorIndices.length - 1, Math.floor(frac * interiorIndices.length))];
    }
    const center = river.centerline[idx];
    const prev = river.centerline[Math.max(0, idx - 1)];
    const next = river.centerline[Math.min(river.centerline.length - 1, idx + 1)];
    const tan = normalize(sub(next, prev));
    const normal = isSouthBay ? v(1, 0) : perpLeft(tan);

    const localHw = dist(river.leftBank[idx], river.rightBank[idx]) * 0.5;
    const approachReach = localHw + (fort?.enabled ? 11 : 18);

    const startX = clamp(center.x - normal.x * approachReach, -half + 12, half - 12);
    const startZ = clamp(center.z - normal.z * approachReach, -half + 12, half - 12);
    const endX = clamp(center.x + normal.x * approachReach, -half + 12, half - 12);
    const endZ = clamp(center.z + normal.z * approachReach, -half + 12, half - 12);

    const yStart = Math.max(river.waterLevel + 1.8, sampleTerrainElevation(terrain, startX, startZ));
    const yEnd = Math.max(river.waterLevel + 1.8, sampleTerrainElevation(terrain, endX, endZ));
    const baseDeck = Math.max(yStart, yEnd);
    const archPeak = Math.max(baseDeck + 2.6, river.waterLevel + (fort?.enabled ? 5.8 : 7.2));

    const segments = 10;
    const deckPoints: Vec3[] = [];
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const x = startX + (endX - startX) * t;
      const z = startZ + (endZ - startZ) * t;
      const linearY = yStart + (yEnd - yStart) * t;
      const arch = Math.sin(t * Math.PI) * Math.max(1.8, archPeak - linearY);
      deckPoints.push({ x, y: linearY + arch, z });
    }

    const midY = deckPoints[Math.floor(segments / 2)].y;
    const clearance = Math.max(3.5, midY - river.waterLevel);

    const pierFracs = localHw > 26 ? [0.25, 0.5, 0.75] : [0.33, 0.67];
    const piers: Vec3[] = pierFracs.map((pf) => {
      const px = startX + (endX - startX) * pf;
      const pz = startZ + (endZ - startZ) * pf;
      const py = sampleTerrainElevation(terrain, px, pz);
      return { x: px, y: py - 0.8, z: pz };
    });

    bridges.push({
      id: `brg.${k}`,
      roadEdgeId: `road.bridge.${k}`,
      start: deckPoints[0],
      end: deckPoints[deckPoints.length - 1],
      deckPoints,
      width: fort?.enabled ? 9.5 : 13.0,
      clearance,
      piers,
      bridgeStyle: fort?.enabled ? 'stone_arch' : 'modern_girder',
      ...(fort?.enabled ? { archCount: localHw > 18 ? 3 : 1 } : {}),
      hasParapet: true,
    });
  }

  return bridges;
}

// ---------------------------------------------------------------------------
// Deterministic Particle Hydraulic Erosion + Thermal Talus Relaxation
// ---------------------------------------------------------------------------

function applyHydraulicAndThermalErosion(
  elevations: number[],
  resolution: number,
  cellSize: number,
  iterations: number,
  seed: number,
  lockMask?: Uint8Array,
): { moisture: number[]; sediment: number[] } {
  const total = resolution * resolution;
  const moisture = new Array<number>(total).fill(0);
  const sediment = new Array<number>(total).fill(0);

  if (iterations <= 0) {
    return { moisture, sediment };
  }

  const maxIdx = resolution - 2;
  const numDroplets = iterations * 135;

  // 1. Particle hydraulic erosion (Beyer / Lague style deterministic droplets)
  for (let d = 0; d < numDroplets; d++) {
    let px = 1 + sample(seed, 'er_x', d) * (resolution - 3);
    let pz = 1 + sample(seed, 'er_z', d) * (resolution - 3);
    let dirX = 0;
    let dirZ = 0;
    let speed = 1.0;
    let water = 1.0;
    let carried = 0;

    for (let step = 0; step < 26; step++) {
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      if (ix < 1 || iz < 1 || ix >= maxIdx || iz >= maxIdx) break;

      const cellIdx = iz * resolution + ix;
      if (lockMask && lockMask[cellIdx] === 1) break;

      const fx = px - ix;
      const fz = pz - iz;

      const h00 = elevations[cellIdx];
      const h10 = elevations[cellIdx + 1];
      const h01 = elevations[cellIdx + resolution];
      const h11 = elevations[cellIdx + resolution + 1];

      const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
      const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const hOld = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;

      // Record drainage moisture along droplet flow
      moisture[cellIdx] += water * 0.35;

      dirX = dirX * 0.25 - gx * 0.75;
      dirZ = dirZ * 0.25 - gz * 0.75;
      const dLen = Math.hypot(dirX, dirZ);
      if (dLen < 1e-5) break;
      dirX /= dLen;
      dirZ /= dLen;

      const npx = px + dirX;
      const npz = pz + dirZ;
      const nix = Math.floor(npx);
      const niz = Math.floor(npz);
      if (nix < 1 || niz < 1 || nix >= maxIdx || niz >= maxIdx) break;

      const nIdx = niz * resolution + nix;
      const nfx = npx - nix;
      const nfz = npz - niz;
      const hNew =
        elevations[nIdx] * (1 - nfx) * (1 - nfz) +
        elevations[nIdx + 1] * nfx * (1 - nfz) +
        elevations[nIdx + resolution] * (1 - nfx) * nfz +
        elevations[nIdx + resolution + 1] * nfx * nfz;

      const deltaH = hNew - hOld;
      const capacity = Math.max(-deltaH * speed * water * 3.6, 0.015);

      if (carried > capacity || deltaH > 0) {
        const deposit = deltaH > 0 ? Math.min(deltaH, carried) : (carried - capacity) * 0.28;
        carried -= deposit;
        const w00 = (1 - fx) * (1 - fz);
        const w10 = fx * (1 - fz);
        const w01 = (1 - fx) * fz;
        const w11 = fx * fz;
        elevations[cellIdx] += deposit * w00;
        elevations[cellIdx + 1] += deposit * w10;
        elevations[cellIdx + resolution] += deposit * w01;
        elevations[cellIdx + resolution + 1] += deposit * w11;
        sediment[cellIdx] += deposit;
      } else {
        const erode = Math.min((capacity - carried) * 0.26, -deltaH, 0.38);
        carried += erode;
        // Soft 5-point erosion kernel avoids sharp single-vertex spikes
        const centerAmt = erode * 0.52;
        const sideAmt = erode * 0.12;
        elevations[cellIdx] -= centerAmt;
        elevations[cellIdx - 1] -= sideAmt;
        elevations[cellIdx + 1] -= sideAmt;
        elevations[cellIdx - resolution] -= sideAmt;
        elevations[cellIdx + resolution] -= sideAmt;
      }

      speed = Math.sqrt(Math.max(0.05, speed * speed - deltaH * 3.5));
      water *= 0.95;
      px = npx;
      pz = npz;
    }
  }

  // 2. Thermal talus relaxation smoothing steep scree cliffs
  const thermalPasses = Math.max(2, Math.min(10, Math.round(iterations / 4)));
  const talusThreshold = cellSize * 0.55;
  const deltaBuf = new Float32Array(total);

  for (let pass = 0; pass < thermalPasses; pass++) {
    deltaBuf.fill(0);
    for (let iz = 1; iz < resolution - 1; iz++) {
      for (let ix = 1; ix < resolution - 1; ix++) {
        const idx = iz * resolution + ix;
        if (lockMask && lockMask[idx] === 1) continue;
        const h = elevations[idx];
        const neighbors = [idx - 1, idx + 1, idx - resolution, idx + resolution];
        let maxDiff = 0;
        let sumExcess = 0;
        for (const nIdx of neighbors) {
          const diff = h - elevations[nIdx];
          if (diff > talusThreshold) {
            if (diff > maxDiff) maxDiff = diff;
            sumExcess += diff - talusThreshold;
          }
        }
        if (sumExcess > 0) {
          const moveTotal = 0.22 * (maxDiff - talusThreshold);
          deltaBuf[idx] -= moveTotal;
          for (const nIdx of neighbors) {
            const diff = h - elevations[nIdx];
            if (diff > talusThreshold) {
              const share = moveTotal * ((diff - talusThreshold) / sumExcess);
              deltaBuf[nIdx] += share;
              sediment[nIdx] += share * 0.5;
            }
          }
        }
      }
    }
    for (let i = 0; i < total; i++) {
      elevations[i] += deltaBuf[i];
    }
  }

  // Normalize moisture and sediment cleanly to [0, 1]
  let maxM = 1e-4;
  let maxS = 1e-4;
  for (let i = 0; i < total; i++) {
    if (moisture[i] > maxM) maxM = moisture[i];
    if (sediment[i] > maxS) maxS = sediment[i];
  }
  for (let i = 0; i < total; i++) {
    moisture[i] = clamp(Math.sqrt(moisture[i] / maxM), 0, 1);
    sediment[i] = clamp(Math.sqrt(sediment[i] / maxS), 0, 1);
  }

  return { moisture, sediment };
}

// ---------------------------------------------------------------------------
// Main Stage: Continuous 2.5D Eroded Terrain + River + Coast + City Moat/Walls
// ---------------------------------------------------------------------------

export function generateTerrain(spec: WorldSpec): TerrainStageOutput {
  const size = spec.size;
  const half = size / 2;
  const { hilliness, ridgeAngle, relief, river: rSpec, coast: cSpec, fortifications: fSpec } =
    spec.geography;
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  // Tighter 105x105 grid (~7.69m cells) on open hillside/coastal worlds for crisp roadbed grading
  // within compact <=10MB coastal GLB budget; keep 97x97 on flat fortified walled basins.
  const resolution = fSpec?.enabled ? 97 : 105;
  const cellSize = size / (resolution - 1);
  const erosionIterations = isChicagoLoop ? 0 : (spec.geography.erosionIterations ?? 24);

  const hasWater = Boolean(rSpec.enabled || cSpec?.enabled || (fSpec?.enabled && fSpec.moatWidth > 0));
  const waterLevel = hasWater ? 4.5 : -10;
  const river = buildRiverData(spec, waterLevel);
  const shorelineCurve = cSpec?.enabled ? buildShorelineCurve(spec, cSpec) : undefined;

  const ridgeRad = (ridgeAngle * Math.PI) / 180;
  const cosR = Math.cos(ridgeRad);
  const sinR = Math.sin(ridgeRad);
  const effectiveRelief = relief * (0.18 + 0.82 * hilliness);

  const total = resolution * resolution;
  const elevations = new Array<number>(total).fill(0);
  const erosionLockMask = fSpec?.enabled ? new Uint8Array(total) : undefined;

  // 1. Base landform: flat glacial Lake Michigan plain in `chicago_loop`, else domain-warped ridged fBm
  for (let iz = 0; iz < resolution; iz++) {
    const z = -half + iz * cellSize;
    for (let ix = 0; ix < resolution; ix++) {
      const x = -half + ix * cellSize;
      const idx = iz * resolution + ix;

      if (isChicagoLoop) {
        // Authentic flat Chicago glacial plain (`7.60 m` ± 0.16 m micro-relief -> crisp 3.1m river canyon drop!)
        const micro = (fbm2D(x * 0.0045 + 3.1, z * 0.0045 - 1.9, spec.seed, 3) - 0.5) * 0.34;
        const s = size / 800;
        const inGrantPark = x > 162 * s && x < 236 * s && z > -42 * s && z < 365 * s;
        const parkBerm = inGrantPark ? 0.32 * smoothstep(162 * s, 196 * s, x) : 0;
        elevations[idx] = waterLevel + 3.1 + micro + parkBerm;
        continue;
      }

      const rx = (x * cosR - z * sinR) / size;
      const rz = (x * sinR + z * cosR) / size;

      const warpX = (fbm2D(rx * 2.4 + 3.1, rz * 2.4 - 1.7, spec.seed + 17, 3) - 0.5) * 0.45;
      const warpZ = (fbm2D(rx * 2.4 - 2.3, rz * 2.4 + 4.2, spec.seed + 53, 3) - 0.5) * 0.45;

      const baseHills = fbm2D((rx + warpX) * 2.3 + 5.2, (rz + warpZ) * 2.3 + 1.9, spec.seed, 4);
      const ridges = ridgedFbm2D((rx + warpX) * 1.9 - 2.1, (rz + warpZ) * 3.2 + 3.7, spec.seed + 97, 3);
      const valleySlope = smoothstep(-0.55, 0.65, rx * 0.65 - rz * 0.35);

      let elev =
        (hasWater ? waterLevel + 2.6 : 2.0) +
        effectiveRelief * (baseHills * 0.48 + ridges * 0.36 * hilliness + valleySlope * 0.28);

      // Coastal mode (Qingdao/Xiamen shelf): gently sloped downtown/marina coastal plain rising
      // gracefully into eroded northern mountains behind the inland foothill expressway seam!
      if (cSpec?.enabled) {
        const sd = evaluateCoastSignedDist(
          x,
          z,
          size,
          spec.seed,
          cSpec,
          spec.geography.cityLayoutMode,
        );
        const plainRamp = smoothstep(25, 290, sd) * 0.24;
        const mountainRamp = smoothstep(265, size * 0.64, sd) * 0.86;
        const hillRamp = clamp(plainRamp + mountainRamp, 0, 1);
        const shelfBase = waterLevel + 2.4 + hillRamp * effectiveRelief * 0.54;
        elev = shelfBase + (elev - (waterLevel + 2.6)) * (0.16 + 0.84 * mountainRamp);
      }

      // Walled ancient city mode: auspicious level basin inside city walls & barbicans, eroded hills outside moat!
      if (fSpec?.enabled) {
        const mg = computeMoatGeometry(fSpec, spec.ancientStandards);
        const inX = Math.abs(x) / (fSpec.wallRadiusX + mg.moatInnerOffset + 2);
        const inZ = Math.abs(z) / (fSpec.wallRadiusZ + mg.moatInnerOffset + 2);
        const boxDist = Math.max(inX, inZ);
        if (boxDist < 1.04) {
          if (erosionLockMask) erosionLockMask[idx] = 1;
          const micro = (baseHills - 0.5) * 1.1;
          elev = waterLevel + 3.2 + micro;
        } else {
          const outerBlend = smoothstep(1.04, 1.32, boxDist);
          const basinElev = waterLevel + 3.2;
          elev = basinElev + (Math.max(basinElev + 1.5, elev) - basinElev) * outerBlend;
        }
      }

      elevations[idx] = elev;
    }
  }

  // 2. Deterministic hydraulic & thermal erosion (carves gullies & computes moisture/sediment)
  const { moisture, sediment } = applyHydraulicAndThermalErosion(
    elevations,
    resolution,
    cellSize,
    erosionIterations,
    spec.seed,
    erosionLockMask,
  );

  // 3. Carve hydrology channels cleanly post-erosion (ocean bay first, then river + deep estuary
  // channel so coastal beach shelves NEVER fill in or dam the river mouth!)
  const estuaryMouths: Array<{ pt: Vec2; outTan: Vec2; halfWidth: number }> = [];
  if (river.enabled && cSpec?.enabled && river.centerline.length >= 2) {
    const cl = river.centerline;
    const checkEnd = (idx: number, prevIdx: number) => {
      const ep = cl[idx];
      const sd = evaluateCoastSignedDist(
        ep.x,
        ep.z,
        size,
        spec.seed,
        cSpec,
        spec.geography.cityLayoutMode,
      );
      if (sd < 18) {
        const outTan = normalize(sub(ep, cl[prevIdx]));
        const lb = river.leftBank[idx];
        const rb = river.rightBank[idx];
        const hw = lb && rb ? Math.max(6, dist(lb, rb) * 0.5) : river.width * 0.55;
        estuaryMouths.push({ pt: ep, outTan, halfWidth: hw });
      }
    };
    checkEnd(cl.length - 1, cl.length - 2);
    checkEnd(0, 1);
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;

  for (let iz = 0; iz < resolution; iz++) {
    const z = -half + iz * cellSize;
    for (let ix = 0; ix < resolution; ix++) {
      const x = -half + ix * cellSize;
      const idx = iz * resolution + ix;
      let elev = elevations[idx];
      const coastSd = cSpec?.enabled
        ? evaluateCoastSignedDist(x, z, size, spec.seed, cSpec, spec.geography.cityLayoutMode)
        : Infinity;

      // 3A. Carve sweeping ocean bay / Lake Michigan seawall FIRST
      if (cSpec?.enabled) {
        const coastMoist = 1 - smoothstep(0, 85, Math.max(0, coastSd));
        moisture[idx] = Math.max(moisture[idx], coastMoist * 0.88);

        if (isChicagoLoop) {
          if (coastSd < 0) {
            // Crisp vertical Lake Michigan seawall drop down to deep lakebed (-0.9m -> max-min > 8.8m!)
            const lakeDepth = 1.45 + 3.95 * smoothstep(0, 68, -coastSd);
            elev = waterLevel - lakeDepth;
            sediment[idx] = Math.max(sediment[idx], 0.88);
          } else if (coastSd < 5.5) {
            // Crisp lakefront seawall apron flush with Lake Shore Drive / Grant Park plain
            elev = Math.min(elev, waterLevel + 2.95);
          }
        } else if (coastSd < 0) {
          // Ocean seabed sloping gently down below waterLevel
          const seaDepth = 0.65 + 4.4 * smoothstep(0, 75, -coastSd);
          elev = waterLevel - seaDepth;
          sediment[idx] = Math.max(sediment[idx], 0.88);
        } else if (coastSd < cSpec.beachWidth + 24) {
          // Gentle sandy beach / waterfront promenade transition
          const beachTarget = waterLevel + 0.35 + smoothstep(0, cSpec.beachWidth + 10, coastSd) * 2.35;
          const landBlend = smoothstep(cSpec.beachWidth * 0.65, cSpec.beachWidth + 24, coastSd);
          elev = beachTarget + (Math.max(beachTarget, elev) - beachTarget) * landBlend;
          if (coastSd < cSpec.beachWidth + 4) {
            sediment[idx] = Math.max(sediment[idx], 0.85);
          }
        }
      }

      // 3B. Carve meandering river or vertical-walled Chicago River canyon AFTER coast!
      if (river.enabled) {
        const rs = sampleRiverDistance(x, z, river);
        const hw = rs.halfWidth;
        const riverMoist = 1 - smoothstep(hw, hw + 55, rs.distance);
        moisture[idx] = Math.max(moisture[idx], riverMoist * 0.92);

        if (isChicagoLoop) {
          const rwOuter = hw + 6.5 * (size / 800);
          if (rs.distance < hw + 0.8) {
            const t = clamp(rs.distance / Math.max(1, hw + 0.8), 0, 1);
            const bedDepth = 1.45 + 2.4 * Math.cos(t * Math.PI * 0.44);
            elev = Math.min(elev, waterLevel - bedDepth);
            sediment[idx] = Math.max(sediment[idx], 0.84);
          } else if (rs.distance < rwOuter - 0.4 && coastSd > 2) {
            // Stepped limestone Riverwalk shelf tucked directly beneath riverwalks[] (elev = 5.35m)
            elev = Math.min(elev, waterLevel + 0.78);
            sediment[idx] = Math.max(sediment[idx], 0.42);
          }
        } else {
          const channelCutW = cSpec?.enabled ? hw + 2.0 : hw;
          if (rs.distance < channelCutW) {
            const t = clamp(rs.distance / Math.max(1, channelCutW), 0, 1);
            const bedDepth = (fSpec?.enabled ? 2.4 : 3.4) * Math.cos(t * Math.PI * 0.46);
            elev = Math.min(elev, waterLevel - (cSpec?.enabled ? 0.85 : 0.45) - bedDepth);
            sediment[idx] = Math.max(sediment[idx], 0.78);
          } else if (!cSpec?.enabled || coastSd > 4) {
            const distFromBank = rs.distance - hw;
            const coastFactor = cSpec?.enabled ? smoothstep(4, 24, coastSd) : 1.0;
            const bankElev = waterLevel + 1.85 + 0.35 * coastFactor + 0.85 * smoothstep(0, 14, distFromBank);
            const blend = smoothstep(4, fSpec?.enabled ? 26 : 56, distFromBank);
            const bankShaped = bankElev + (Math.max(bankElev, elev) - bankElev) * blend;
            elev = elev + (bankShaped - elev) * coastFactor;
          }
        }

        // Extend underwater riverbed depression smoothly past the shoreline into deep bay/lake water
        // (sd >= -34m) while keeping concrete embankments strictly inland!
        for (const mouth of estuaryMouths) {
          const rx = x - mouth.pt.x;
          const rz = z - mouth.pt.z;
          const along = rx * mouth.outTan.x + rz * mouth.outTan.z;
          if (along < -4 || along > 36) continue;
          const lat = Math.abs(rx * -mouth.outTan.z + rz * mouth.outTan.x);
          const estHW = mouth.halfWidth + 2.4 + Math.max(0, along) * 0.25;
          if (lat < estHW) {
            const latT = clamp(lat / Math.max(1, estHW), 0, 1);
            const fade = 1 - smoothstep(12, 36, Math.max(0, along));
            const estDepth = (1.15 + 3.05 * Math.cos(latT * Math.PI * 0.48)) * (0.45 + 0.55 * fade);
            elev = Math.min(elev, waterLevel - estDepth);
            sediment[idx] = Math.max(sediment[idx], 0.85);
          }
        }
      }

      // Carve rectangular outer moat encircling Chinese ancient city walls & barbicans
      if (fSpec?.enabled && isInsideMoatBand(x, z, fSpec, spec.ancientStandards)) {
        elev = waterLevel - 2.6;
        moisture[idx] = 1.0;
        sediment[idx] = Math.max(sediment[idx], 0.72);
      } else if (fSpec?.enabled && fSpec.moatWidth > 0) {
        const mg = computeMoatGeometry(fSpec, spec.ancientStandards);
        const outerX = fSpec.wallRadiusX + mg.moatOuterOffset;
        const outerZ = fSpec.wallRadiusZ + mg.moatOuterOffset;
        const dMoat = Math.max(Math.abs(x) - outerX, Math.abs(z) - outerZ);
        if (dMoat > 0 && dMoat < 36) {
          moisture[idx] = Math.max(moisture[idx], (1 - dMoat / 36) * 0.8);
        }
      }

      elevations[idx] = elev;
      if (elev < minElevation) minElevation = elev;
      if (elev > maxElevation) maxElevation = elev;
    }
  }

  // 4. Compute exact finite-difference slope across final eroded & carved terrain
  const slopes = new Array<number>(total).fill(0);
  for (let iz = 0; iz < resolution; iz++) {
    const izPrev = Math.max(0, iz - 1);
    const izNext = Math.min(resolution - 1, iz + 1);
    const dz = Math.max(cellSize, (izNext - izPrev) * cellSize);
    for (let ix = 0; ix < resolution; ix++) {
      const ixPrev = Math.max(0, ix - 1);
      const ixNext = Math.min(resolution - 1, ix + 1);
      const dx = Math.max(cellSize, (ixNext - ixPrev) * cellSize);
      const dhx = (elevations[iz * resolution + ixNext] - elevations[iz * resolution + ixPrev]) / dx;
      const dhz = (elevations[izNext * resolution + ix] - elevations[izPrev * resolution + ix]) / dz;
      slopes[iz * resolution + ix] = Math.hypot(dhx, dhz);
    }
  }

  const terrain: TerrainGrid = {
    size,
    resolution,
    cellSize,
    elevations,
    slopes,
    moisture,
    sediment,
    waterLevel,
    minElevation,
    maxElevation,
  };

  const coast =
    cSpec?.enabled && shorelineCurve
      ? buildCoastGeometry(spec, cSpec, shorelineCurve, waterLevel, terrain, river)
      : undefined;

  const riverBridges = buildRiverBridges(spec, terrain, river);
  let cityWalls: CityWallData | undefined;
  let moatBridges: BridgeSegment[] = [];

  if (fSpec?.enabled) {
    const fortOut = buildCityWallsData(fSpec, terrain, waterLevel, spec.ancientStandards);
    cityWalls = fortOut.cityWalls;
    moatBridges = fortOut.moatBridges;
  }

  const riverwalks = isChicagoLoop ? buildChicagoRiverwalks(spec, river) : undefined;
  const s = size / 800;
  const fountains: FountainFeature[] | undefined = isChicagoLoop
    ? [
        {
          id: 'fountain.buckingham',
          x: 199 * s,
          y: Number(sampleTerrainElevation(terrain, 199 * s, 106 * s).toFixed(2)),
          z: 106 * s,
          radius: 14.5 * s,
        },
      ]
    : undefined;

  return {
    terrain,
    river,
    ...(coast ? { coast } : {}),
    ...(riverwalks && riverwalks.length > 0 ? { riverwalks } : {}),
    ...(fountains && fountains.length > 0 ? { fountains } : {}),
    ...(cityWalls ? { cityWalls } : {}),
    bridges: [...riverBridges, ...moatBridges],
    ...(shorelineCurve ? { shorelineCurve } : {}),
  };
}

/** Convenience helper checking whether a 2D point lies inside the river channel or bank buffer. */
export function isPointInRiverZone(
  x: number,
  z: number,
  river: RiverMeshData,
  extraMargin = 0,
): boolean {
  if (!river.enabled || river.centerline.length < 2) return false;
  const rs = sampleRiverDistance(x, z, river);
  return rs.distance < rs.halfWidth + extraMargin;
}
