/**
 * Deterministic 2.5D City Compiler backed by the 5-Stage Incremental DAG (`src/core/dag.ts`).
 *
 * Pipeline: `terrain → roads → grading → parcels → buildings`
 * Automatically computes dirty stages from `(spec, previousSpec)` so:
 * - Atmosphere/name changes reuse ALL 5 geometry stages (< 2 ms).
 * - District style/height/density/ancientStandards/parcelDetail edits reuse cached terrain, roads & grading.
 * - Geography/river/coast/fortifications/expressway/roadEngineering/seed edits rebuild affected downstream stages cleanly.
 */
import { runDag, type StageDefinition } from '../dag';
import { canonicalize, fingerprintOf } from '../rng';
import {
  sampleTerrainElevation,
  sampleTerrainTriangleElevation,
  type BuildingInstance,
  type CityScene,
  type CityWallData,
  type CompileMetrics,
  type IntersectionData,
  type RoadEdge,
  type SceneCameraPreset,
  type TerrainGrid,
  type Vec3,
  type WallSegmentData,
} from '../schema/scene';
import { boundsOf, pointInPolygon, type Bounds, type Polygon, type Vec2 } from '../geom/polygon';
import type { WorldSpec } from '../schema/worldSpec';
import { generateTerrain, type TerrainStageOutput } from './terrain';
import { generateRoads, type RoadsStageOutput } from './roads';
import { gradeTerrainForRoads, type GradingStageOutput } from './grading';
import { generateParcels, type ParcelsStageOutput } from './parcels';
import { generateBuildings, type BuildingsStageOutput } from './buildings';
import { validateCityScene } from './validate';

export interface CompileOptions {
  previousScene?: CityScene | null;
  previousSpec?: WorldSpec | null;
  strictValidation?: boolean;
}

interface PcgStageOutputs {
  terrain: TerrainStageOutput;
  roads: RoadsStageOutput;
  grading: GradingStageOutput;
  parcels: ParcelsStageOutput;
  buildings: BuildingsStageOutput;
}

const stageArtifactCache = new WeakMap<CityScene, PcgStageOutputs>();

const PCG_STAGES: ReadonlyArray<StageDefinition<WorldSpec, PcgStageOutputs>> = [
  {
    id: 'terrain',
    label: '2.5D Eroded Terrain, River, Coast, Battered Walls & Barbicans',
    deps: [],
    run: (ctx) => generateTerrain(ctx.input),
  },
  {
    id: 'roads',
    label: 'CS2 Road Network, Ramps, Filleted Intersections & Lifang Wards',
    deps: ['terrain'],
    run: (ctx) => generateRoads(ctx.input, ctx.upstream('terrain')),
  },
  {
    id: 'grading',
    label: 'Localized Post-Road Terrain Grading & Hillside Retaining Walls',
    deps: ['terrain', 'roads'],
    run: (ctx) => gradeTerrainForRoads(ctx.input, ctx.upstream('terrain'), ctx.upstream('roads')),
  },
  {
    id: 'parcels',
    label: 'Concave Blocks & Curb-Aligned Frontage Parcels',
    deps: ['terrain', 'roads', 'grading'],
    run: (ctx) =>
      generateParcels(
        ctx.input,
        ctx.upstream('terrain'),
        ctx.upstream('roads'),
        ctx.upstream('grading'),
      ),
  },
  {
    id: 'buildings',
    label: '《营造法式》 / CS2 CGA Architecture, Parcel Hardscapes & Streetscape Props',
    deps: ['terrain', 'roads', 'grading', 'parcels'],
    run: (ctx) =>
      generateBuildings(
        ctx.input,
        ctx.upstream('terrain'),
        ctx.upstream('roads'),
        ctx.upstream('parcels'),
        ctx.upstream('grading'),
      ),
  },
];

function terrainKey(spec: WorldSpec): string {
  return canonicalize({
    seed: spec.seed,
    size: spec.size,
    geography: {
      cityLayoutMode: spec.geography.cityLayoutMode ?? null,
      hilliness: spec.geography.hilliness,
      ridgeAngle: spec.geography.ridgeAngle,
      relief: spec.geography.relief,
      erosionIterations: spec.geography.erosionIterations ?? 24,
      river: spec.geography.river,
      coast: spec.geography.coast ?? null,
      fortifications: spec.geography.fortifications ?? null,
    },
    barbican: spec.ancientStandards
      ? {
          enabled: spec.ancientStandards.enabled,
          barbicanEnabled: spec.ancientStandards.barbicanEnabled,
          barbicanShape: spec.ancientStandards.barbicanShape,
        }
      : null,
  });
}

function roadsKey(spec: WorldSpec): string {
  return canonicalize({
    cityLayoutMode: spec.geography.cityLayoutMode ?? null,
    expressway: spec.geography.expressway ?? null,
    elevatedLoop: spec.geography.elevatedLoop ?? null,
    roadEngineering: spec.roadEngineering ?? null,
    lifangWallEnabled: spec.ancientStandards?.lifangWallEnabled ?? true,
    districts: spec.districts.map((d) => ({
      id: d.id,
      center: d.center,
      radius: d.radius,
      shape: d.shape,
      polygon: d.polygon ?? null,
      roadPattern: d.roadPattern,
      style:
        d.style === 'waterfront_park'
          ? 'waterfront_park'
          : d.style === 'old_town' || d.style === 'ancient_canal'
            ? 'fine'
            : 'standard',
    })),
  });
}

function gradingKey(spec: WorldSpec): string {
  return canonicalize({
    roadGradingCutFill: spec.roadEngineering?.roadGradingCutFill ?? true,
  });
}

function parcelsKey(spec: WorldSpec): string {
  return canonicalize({
    morphology: spec.morphology
      ? {
          archetypeId: spec.morphology.archetypeId ?? null,
          parcelGrainDiversity: spec.morphology.parcelGrainDiversity,
          voidRatio: spec.morphology.voidRatio,
        }
      : null,
    districts: spec.districts.map((d) => ({
      id: d.id,
      style: d.style,
      archetypeId: d.archetypeId ?? null,
      targetUseMix: d.targetUseMix,
    })),
    landmarks: spec.landmarks,
    locks: spec.locks,
  });
}

function buildingsKey(spec: WorldSpec): string {
  return canonicalize({
    ancientStandards: spec.ancientStandards ?? null,
    parcelDetail: spec.parcelDetail ?? null,
    morphology: spec.morphology ?? null,
    districts: spec.districts.map((d) => ({
      id: d.id,
      style: d.style,
      archetypeId: d.archetypeId ?? null,
      density: d.density,
      minFloors: d.minFloors,
      maxFloors: d.maxFloors,
      greenery: d.greenery,
    })),
    landmarks: spec.landmarks,
    locks: spec.locks,
  });
}

function computeDirtyStages(spec: WorldSpec, prevSpec: WorldSpec): Set<string> {
  const dirty = new Set<string>();
  if (terrainKey(spec) !== terrainKey(prevSpec)) dirty.add('terrain');
  if (roadsKey(spec) !== roadsKey(prevSpec)) dirty.add('roads');
  if (gradingKey(spec) !== gradingKey(prevSpec)) dirty.add('grading');
  if (parcelsKey(spec) !== parcelsKey(prevSpec)) dirty.add('parcels');
  if (buildingsKey(spec) !== buildingsKey(prevSpec)) dirty.add('buildings');
  return dirty;
}

interface CameraObbPart {
  cx: number;
  cz: number;
  minY: number;
  maxY: number;
  hx: number;
  hz: number;
  cos: number;
  sin: number;
}

interface CameraBuildingObstacle {
  id: string;
  cx: number;
  cz: number;
  radius: number;
  minY: number;
  maxY: number;
  footprint: Polygon;
  bounds: Bounds;
  parts: CameraObbPart[];
}

function buildCameraObstacles(
  buildings: ReadonlyArray<BuildingInstance>,
  cityWalls?: CityWallData,
): CameraBuildingObstacle[] {
  const out: CameraBuildingObstacle[] = [];
  for (const b of buildings) {
    const parts: CameraObbPart[] = [];
    let minY = b.center.y - 1.5;
    let maxY = b.center.y + Math.max(2, b.totalHeight);
    let maxR = 4;

    for (const p of b.parts) {
      const hx = Math.max(0.5, p.width * 0.5);
      const hz = Math.max(0.5, p.depth * 0.5);
      const pMinY = p.baseY - 0.5;
      const pMaxY = p.baseY + Math.max(0.5, p.height);
      if (pMinY < minY) minY = pMinY;
      if (pMaxY > maxY) maxY = pMaxY;
      const r = Math.hypot(p.x - b.center.x, p.z - b.center.z) + Math.hypot(hx, hz);
      if (r > maxR) maxR = r;
      parts.push({
        cx: p.x,
        cz: p.z,
        minY: pMinY,
        maxY: pMaxY,
        hx,
        hz,
        cos: Math.cos(p.rotationY),
        sin: Math.sin(p.rotationY),
      });
    }

    for (const pt of b.footprint) {
      const r = Math.hypot(pt.x - b.center.x, pt.z - b.center.z);
      if (r > maxR) maxR = r;
    }

    out.push({
      id: b.id,
      cx: b.center.x,
      cz: b.center.z,
      radius: maxR,
      minY,
      maxY,
      footprint: b.footprint,
      bounds: boundsOf(b.footprint),
      parts,
    });
  }

  // Include ancient city fortifications (walls, gatehouses, barbicans & corner towers) so cameras
  // never clip through or peer into a solid gatehouse roof or curtain wall!
  if (cityWalls?.enabled) {
    const pushBoxObs = (
      id: string,
      cx: number,
      baseY: number,
      cz: number,
      width: number,
      height: number,
      depth: number,
      rotationY: number,
    ) => {
      const hx = Math.max(0.5, width * 0.5);
      const hz = Math.max(0.5, depth * 0.5);
      const radius = Math.hypot(hx, hz);
      out.push({
        id,
        cx,
        cz,
        radius,
        minY: baseY - 1,
        maxY: baseY + height,
        footprint: [],
        bounds: { minX: cx - radius, maxX: cx + radius, minZ: cz - radius, maxZ: cz + radius },
        parts: [
          {
            cx,
            cz,
            minY: baseY - 1,
            maxY: baseY + height,
            hx,
            hz,
            cos: Math.cos(rotationY),
            sin: Math.sin(rotationY),
          },
        ],
      });
    };

    const pushWallSegs = (segs: ReadonlyArray<WallSegmentData>) => {
      for (const seg of segs) {
        if (seg.isGateOpening) continue;
        const dx = seg.end.x - seg.start.x;
        const dz = seg.end.z - seg.start.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        pushBoxObs(
          seg.id,
          (seg.start.x + seg.end.x) * 0.5,
          Math.min(seg.start.y, seg.end.y),
          (seg.start.z + seg.end.z) * 0.5,
          seg.baseWidth ?? seg.width,
          seg.height + 1.5,
          len,
          Math.atan2(dx, dz),
        );
      }
    };

    pushWallSegs(cityWalls.wallSegments);
    for (const g of cityWalls.gatehouses) {
      pushBoxObs(g.id, g.x, g.y, g.z, g.width + 2, g.height + 2, g.depth + 2, g.rotationY);
    }
    for (const ct of cityWalls.cornerTowers) {
      pushBoxObs(ct.id, ct.x, ct.y, ct.z, ct.width + 2, ct.height + 2, ct.width + 2, ct.rotationY);
    }
    for (const b of cityWalls.bastions) {
      pushBoxObs(b.id, b.x, b.y, b.z, b.width, b.height, b.depth, b.rotationY);
    }
    for (const barb of cityWalls.barbicans ?? []) {
      pushWallSegs(barb.wallSegments);
      const ag = barb.arrowTowerGate;
      pushBoxObs(ag.id, ag.x, ag.y, ag.z, ag.width + 2, ag.height + 2, ag.depth + 2, ag.rotationY);
    }
  }

  return out;
}

/** Kay-Kajiya 3D segment vs rotated OBB intersection test (`t ∈ [0, tMaxLimit]`). */
function segmentIntersectsObb3D(
  p0: Vec3,
  p1: Vec3,
  part: CameraObbPart,
  marginXZ: number,
  marginY: number,
  tMaxLimit = 1,
): boolean {
  const dx0 = p0.x - part.cx;
  const dz0 = p0.z - part.cz;
  const dx1 = p1.x - part.cx;
  const dz1 = p1.z - part.cz;

  // Inverse of pushBox transform: worldX = cx + lx*cos + lz*sin, worldZ = cz - lx*sin + lz*cos
  const ax = dx0 * part.cos - dz0 * part.sin;
  const az = dx0 * part.sin + dz0 * part.cos;
  const bx = dx1 * part.cos - dz1 * part.sin;
  const bz = dx1 * part.sin + dz1 * part.cos;

  let tMin = 0;
  let tMax = tMaxLimit;
  const hx = part.hx + marginXZ;
  const hz = part.hz + marginXZ;
  const loY = part.minY - 0.5;
  const hiY = part.maxY + marginY;

  const slabs: ReadonlyArray<readonly [number, number, number, number]> = [
    [ax, bx - ax, -hx, hx],
    [p0.y, p1.y - p0.y, loY, hiY],
    [az, bz - az, -hz, hz],
  ];
  for (const [o, d, lo, hi] of slabs) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return false;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return false;
    }
  }
  return tMax >= 0 && tMin <= tMaxLimit;
}

/** 2D distance from a horizontal segment to a 2D point. */
function segmentPointDist2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function segmentsIntersect2D(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const ccw = (p1: Vec2, p2: Vec2, p3: Vec2) =>
    (p3.z - p1.z) * (p2.x - p1.x) - (p2.z - p1.z) * (p3.x - p1.x);
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function pointClearanceToObb2D(x: number, z: number, part: CameraObbPart): number {
  const dx = x - part.cx;
  const dz = z - part.cz;
  const lx = dx * part.cos - dz * part.sin;
  const lz = dx * part.sin + dz * part.cos;
  const ex = Math.max(0, Math.abs(lx) - part.hx);
  const ez = Math.max(0, Math.abs(lz) - part.hz);
  return Math.hypot(ex, ez);
}

/** Evaluates whether camera `(pos -> target)` is strictly unobstructed by buildings, terrain & viaducts. */
function evaluateCameraSightline(
  pos: Vec3,
  target: Vec3,
  terrain: TerrainGrid,
  obstacles: ReadonlyArray<CameraBuildingObstacle>,
  elevatedRoads: ReadonlyArray<RoadEdge>,
  ignoreTargetBuildingId?: string,
): { clear: boolean; minBuildingClearance: number } {
  // 1. Keep camera strictly above terrain along the sightline
  const samples = 10;
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * 0.92;
    const sx = pos.x + (target.x - pos.x) * t;
    const sy = pos.y + (target.y - pos.y) * t;
    const sz = pos.z + (target.z - pos.z) * t;
    const ty = sampleTerrainTriangleElevation(terrain, sx, sz);
    const minAbove = i === 0 ? 3.0 : 1.6;
    if (sy < ty + minAbove) return { clear: false, minBuildingClearance: 0 };
  }

  // Build horizontal right vector for flanking frustum guard rays so facades never clip screen edges
  const dirX = target.x - pos.x;
  const dirZ = target.z - pos.z;
  const horizLen = Math.hypot(dirX, dirZ);
  const rx = horizLen > 1e-4 ? -dirZ / horizLen : 1;
  const rz = horizLen > 1e-4 ? dirX / horizLen : 0;

  const guardRays: Array<[Vec3, Vec3]> = [
    [pos, target],
    [
      { x: pos.x + rx * 2.6, y: pos.y, z: pos.z + rz * 2.6 },
      { x: target.x + rx * 4.2, y: target.y, z: target.z + rz * 4.2 },
    ],
    [
      { x: pos.x - rx * 2.6, y: pos.y, z: pos.z - rz * 2.6 },
      { x: target.x - rx * 4.2, y: target.y, z: target.z - rz * 4.2 },
    ],
  ];

  let minBuildingClearance = 40;
  const rayMinY = Math.min(pos.y, target.y);

  // 2. Check all buildings (camera containment + 3D OBB ray occlusion + footprint prism occlusion)
  for (const ob of obstacles) {
    // Even for the targeted landmark building, the camera position itself must stay outside it!
    const isTarget = ignoreTargetBuildingId !== undefined && ob.id === ignoreTargetBuildingId;
    if (ob.maxY + 2.8 < rayMinY) continue;

    const segDist = segmentPointDist2D(pos.x, pos.z, target.x, target.z, ob.cx, ob.cz);
    if (segDist > ob.radius + 9.0) continue;

    // Camera position containment & near-clip margin
    if (pos.y <= ob.maxY + 3.0) {
      if (ob.footprint.length >= 3 && pointInPolygon(ob.footprint, pos.x, pos.z, 3.2)) {
        return { clear: false, minBuildingClearance: 0 };
      }
      for (const part of ob.parts) {
        if (pos.y > part.maxY + 2.8) continue;
        const c = pointClearanceToObb2D(pos.x, pos.z, part);
        if (c < 4.0) return { clear: false, minBuildingClearance: 0 };
        if (c < minBuildingClearance) minBuildingClearance = c;
      }
    }

    if (isTarget) continue;

    // 3D OBB ray occlusion across center + left/right frustum guard rays
    for (let g = 0; g < guardRays.length; g++) {
      const [gp0, gp1] = guardRays[g];
      const mXZ = g === 0 ? 2.4 : 1.1;
      const mY = g === 0 ? 1.8 : 1.0;
      for (const part of ob.parts) {
        if (segmentIntersectsObb3D(gp0, gp1, part, mXZ, mY, 0.96)) {
          return { clear: false, minBuildingClearance: 0 };
        }
      }
    }

    // Extruded footprint guard (catches eaves / courtyard polygons if camera ray passes below top)
    if (ob.footprint.length >= 3) {
      const fp = ob.footprint;
      const segA = { x: pos.x, z: pos.z };
      const segB = { x: pos.x + (target.x - pos.x) * 0.94, z: pos.z + (target.z - pos.z) * 0.94 };
      for (let i = 0; i < fp.length; i++) {
        const va = fp[i];
        const vb = fp[(i + 1) % fp.length];
        if (segmentsIntersect2D(segA, segB, va, vb)) {
          // Estimate ray Y at midpoint of footprint crossing
          const dMid = Math.hypot((va.x + vb.x) * 0.5 - pos.x, (va.z + vb.z) * 0.5 - pos.z);
          const tHit = horizLen > 1e-4 ? Math.max(0, Math.min(1, dMid / horizLen)) : 0;
          const yHit = pos.y + (target.y - pos.y) * tHit;
          if (yHit <= ob.maxY + 1.8) {
            return { clear: false, minBuildingClearance: 0 };
          }
        }
      }
    }

    // Track lateral clearance along sightline to favor wide-open corridors
    const approxClear = Math.max(0, segDist - ob.radius);
    if (approxClear < minBuildingClearance) minBuildingClearance = approxClear;
  }

  // 3. Avoid placing camera inside or peering right through an elevated viaduct/expressway deck
  for (const edge of elevatedRoads) {
    const hw = edge.width * 0.5 + 2.8;
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const dCam = segmentPointDist2D(a.x, a.z, b.x, b.z, pos.x, pos.z);
      const deckY = (a.y + b.y) * 0.5;
      if (dCam < hw + 3.0 && pos.y >= deckY - 4.0 && pos.y <= deckY + 4.5) {
        return { clear: false, minBuildingClearance: 0 };
      }
    }
  }

  return { clear: true, minBuildingClearance };
}

function collectIncidentRoadAzimuths(
  ix: IntersectionData,
  roadEdges: ReadonlyArray<RoadEdge>,
): number[] {
  const angles: number[] = [];
  const rawNodeId = ix.id.replace(/^ix\./, '');
  for (const cw of ix.crosswalks) {
    angles.push(Math.atan2(cw.center.z - ix.z, cw.center.x - ix.x));
  }
  for (const e of roadEdges) {
    if (e.isBridge || e.elevated || e.points.length < 2) continue;
    if (e.from === rawNodeId) {
      const p = e.points[Math.min(1, e.points.length - 1)];
      angles.push(Math.atan2(p.z - ix.z, p.x - ix.x));
    } else if (e.to === rawNodeId) {
      const p = e.points[Math.max(0, e.points.length - 2)];
      angles.push(Math.atan2(p.z - ix.z, p.x - ix.x));
    }
  }
  return angles;
}

/** Synthesizes 4 deterministic, occlusion-verified showcase camera presets for any compiled city. */
function buildCameraPresets(
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  roadsOut: RoadsStageOutput,
  gradingOut: GradingStageOutput,
  buildingsOut: BuildingsStageOutput,
): SceneCameraPreset[] {
  const terrain = gradingOut.terrain;
  const s = spec.size;
  const half = s * 0.5;
  const centerY = sampleTerrainElevation(terrain, 0, 0);
  const obstacles = buildCameraObstacles(buildingsOut.buildings, terrainOut.cityWalls);
  const elevatedRoads = gradingOut.roadEdges.filter((e) => e.elevated || e.isBridge);
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const sc = s / 800;

  // 1. Overview (鸟瞰 — ESE Lake Michigan -> Grant Park -> Michigan Ave -> Willis Twin Spires with full sky headroom!)
  const overview: SceneCameraPreset = isChicagoLoop
    ? {
        id: 'overview',
        label: '芝加哥全景',
        position: { x: 448 * sc, y: 288 * sc + centerY, z: 302 * sc },
        target: { x: -24 * sc, y: centerY + 46, z: 24 * sc },
        fov: 45,
      }
    : {
        id: 'overview',
        label: '鸟瞰全景',
        position: { x: s * 0.44, y: s * 0.36 + centerY, z: s * 0.48 },
        target: { x: 0, y: centerY + 8, z: 0 },
        fov: 42,
      };

  // 2. Intersection Close-up (路口近景 — on Chicago Loop, dramatic low-angle along-street canyon
  // looking straight down the Elevated "L" tracks over filleted crosswalks into a CTA station + skyline!)
  let bestIxCam: { pos: Vec3; target: Vec3; score: number } | null = null;
  if (isChicagoLoop && (roadsOut.transitStations?.length ?? 0) > 0) {
    const cands: Array<{ pos: Vec3; target: Vec3; bonus: number }> = [];
    for (const st of roadsOut.transitStations!) {
      const isNs = Math.abs(Math.sin(st.rotationY)) < 0.5; // Adams/Wabash & Quincy/Wells run N-S
      const dirX = isNs ? 0 : 1;
      const dirZ = isNs ? 1 : 0;
      const sideX = isNs ? 1 : 0;
      const sideZ = isNs ? 0 : 1;
      const isWabash = st.id.includes('wabash');
      for (const sign of [1, -1]) {
        for (const lat of [3.2, -3.2, 0]) {
          for (const lift of [12.5, 14.5, 16.5]) {
            const backDist = 76 * sc;
            const pos: Vec3 = {
              x: st.x + dirX * backDist * sign + sideX * lat,
              y: centerY + lift,
              z: st.z + dirZ * backDist * sign + sideZ * lat,
            };
            const target: Vec3 = {
              x: st.x - dirX * 12 * sc * sign,
              y: st.y + 1.5,
              z: st.z - dirZ * 12 * sc * sign,
            };
            if (Math.abs(pos.x) > half - 18 || Math.abs(pos.z) > half - 18) continue;
            cands.push({
              pos,
              target,
              bonus:
                (isWabash ? 45 : 20) +
                (Math.abs(lat) > 0.5 ? 12 : 0) +
                (lift <= 13 ? 14 : lift <= 15 ? 8 : 0),
            });
          }
        }
      }
    }
    for (const cand of cands) {
      const ev = evaluateCameraSightline(cand.pos, cand.target, terrain, obstacles, elevatedRoads);
      if (!ev.clear) continue;
      const score = cand.bonus + Math.min(20, ev.minBuildingClearance * 1.4);
      if (!bestIxCam || score > bestIxCam.score) {
        bestIxCam = { pos: cand.pos, target: cand.target, score };
      }
    }
  }

  const roundabouts = gradingOut.intersections
    .filter((ix) => ix.kind === 'roundabout')
    .sort((a, b) => b.crosswalks.length * 10 + b.radius - (a.crosswalks.length * 10 + a.radius));
  const majorStandard = gradingOut.intersections
    .filter((ix) => ix.kind !== 'roundabout')
    .sort((a, b) => {
      const sa = (a.isSignalized ? 100 : 0) + a.crosswalks.length * 10 + a.radius;
      const sb = (b.isSignalized ? 100 : 0) + b.crosswalks.length * 10 + b.radius;
      return sb - sa;
    })
    .slice(0, 8);
  const candidateIxs = [...roundabouts, ...majorStandard];

  if (!bestIxCam) {
    for (const ix of candidateIxs) {
      const isRb = ix.kind === 'roundabout';
      const target: Vec3 = { x: ix.x, y: ix.y + 1.2, z: ix.z };
      const roadAngles = collectIncidentRoadAzimuths(ix, gradingOut.roadEdges);

      const candAngles: Array<{ ang: number; alongRoad: boolean }> = [];
      for (const ra of roadAngles) {
        candAngles.push({ ang: ra, alongRoad: true });
        candAngles.push({ ang: ra + 0.24, alongRoad: true });
        candAngles.push({ ang: ra - 0.24, alongRoad: true });
      }
      for (let k = 0; k < 16; k++) {
        candAngles.push({ ang: Math.PI * 0.25 + (k / 16) * Math.PI * 2, alongRoad: false });
      }

      const rings: Array<{ dist: number; dy: number; ringBonus: number }> = isRb
        ? [
            { dist: 58, dy: 34, ringBonus: 26 },
            { dist: 48, dy: 30, ringBonus: 22 },
            { dist: 64, dy: 44, ringBonus: 14 },
            { dist: 54, dy: 58, ringBonus: 4 },
          ]
        : [
            { dist: 44, dy: 27, ringBonus: 24 },
            { dist: 36, dy: 24, ringBonus: 20 },
            { dist: 50, dy: 38, ringBonus: 12 },
            { dist: 42, dy: 50, ringBonus: 2 },
          ];

      for (const ring of rings) {
        for (const { ang, alongRoad } of candAngles) {
          const pos: Vec3 = {
            x: ix.x + Math.cos(ang) * ring.dist,
            y: ix.y + ring.dy,
            z: ix.z + Math.sin(ang) * ring.dist,
          };
          if (Math.abs(pos.x) > half - 14 || Math.abs(pos.z) > half - 14) continue;
          const evalRes = evaluateCameraSightline(pos, target, terrain, obstacles, elevatedRoads);
          if (!evalRes.clear) continue;

          const clearanceBonus = Math.min(24, evalRes.minBuildingClearance * 1.4);
          const score =
            (isRb ? 200 : ix.isSignalized ? 80 : 30) +
            ix.crosswalks.length * 6 +
            ring.ringBonus +
            clearanceBonus +
            (alongRoad ? 8 : 0);

          if (!bestIxCam || score > bestIxCam.score) {
            bestIxCam = { pos, target, score };
          }
        }
      }
    }
  }

  const fallbackIx = candidateIxs[0];
  const ixX = fallbackIx?.x ?? 0;
  const ixY = fallbackIx?.y ?? centerY;
  const ixZ = fallbackIx?.z ?? 0;
  const ixSpan = fallbackIx?.kind === 'roundabout' ? 46 : 34;
  const intersectionCloseup: SceneCameraPreset = {
    id: 'intersection_closeup',
    label: isChicagoLoop ? '卢普高架街景' : '路口近景',
    position: bestIxCam?.pos ?? { x: ixX + ixSpan, y: ixY + ixSpan * 0.95, z: ixZ + ixSpan },
    target: bestIxCam?.target ?? { x: ixX, y: ixY + 1.2, z: ixZ },
    fov: isChicagoLoop ? 42 : 40,
  };

  // 3. Ancient Eaves (古建飞檐) OR Grant Park Buckingham Fountain + Michigan Ave Streetwall on Chicago Loop!
  const heroClassical =
    buildingsOut.buildings.find((b) => b.yingzao && b.landmarkId) ??
    buildingsOut.buildings.find((b) => b.typology === 'imperial_hall' && b.yingzao) ??
    buildingsOut.buildings.find((b) => b.typology === 'siheyuan_compound' && b.yingzao) ??
    buildingsOut.buildings
      .slice()
      .sort((a, b) => b.totalHeight - a.totalHeight)[0];

  let eaveTarget: Vec3 = { x: 0, y: centerY + 14, z: 0 };
  let eavePos: Vec3 = { x: 42, y: centerY + 28, z: 48 };
  if (isChicagoLoop && terrainOut.fountains?.[0]) {
    const ft = terrainOut.fountains[0];
    // Back over Lake Shore Dr / Monroe Harbor looking WNW slightly down across full Buckingham Fountain + plumes + Grant Park into Michigan Ave & Willis Tower!
    eavePos = { x: ft.x + 84 * sc, y: ft.y + 30, z: ft.z + 58 * sc };
    eaveTarget = { x: ft.x - 42 * sc, y: ft.y + 20, z: ft.z - 6 * sc };
    if (!evaluateCameraSightline(eavePos, eaveTarget, terrain, obstacles, elevatedRoads).clear) {
      eavePos = { x: ft.x + 92 * sc, y: ft.y + 36, z: ft.z + 64 * sc };
    }
  } else if (heroClassical) {
    const h = heroClassical.totalHeight;
    const distScale = Math.max(26, Math.min(82, h * 1.45));
    eaveTarget = {
      x: heroClassical.center.x,
      y: heroClassical.center.y + h * 0.62,
      z: heroClassical.center.z,
    };
    const defaultEavePos: Vec3 = {
      x: heroClassical.center.x + distScale * 0.72,
      y: heroClassical.center.y + h * 0.78 + 7,
      z: heroClassical.center.z + distScale * 0.85,
    };
    if (
      evaluateCameraSightline(
        defaultEavePos,
        eaveTarget,
        terrain,
        obstacles,
        elevatedRoads,
        heroClassical.id,
      ).clear
    ) {
      eavePos = defaultEavePos;
    } else {
      let bestEave: { pos: Vec3; score: number } | null = null;
      const baseDist = Math.hypot(distScale * 0.72, distScale * 0.85);
      for (const elevLift of [h * 0.78 + 7, h * 0.92 + 12, h * 1.05 + 18]) {
        for (let k = 0; k < 16; k++) {
          const ang = Math.PI * 0.28 + (k / 16) * Math.PI * 2;
          const candPos: Vec3 = {
            x: heroClassical.center.x + Math.cos(ang) * baseDist,
            y: heroClassical.center.y + elevLift,
            z: heroClassical.center.z + Math.sin(ang) * baseDist,
          };
          if (Math.abs(candPos.x) > half - 14 || Math.abs(candPos.z) > half - 14) continue;
          const ev = evaluateCameraSightline(
            candPos,
            eaveTarget,
            terrain,
            obstacles,
            elevatedRoads,
            heroClassical.id,
          );
          if (!ev.clear) continue;
          // Prefer lower dramatic hero angle + south/front 3/4 view + high clearance
          const southBias = Math.sin(ang) > 0 ? 12 : 0;
          const score =
            (elevLift < h * 0.85 ? 24 : elevLift < h ? 12 : 0) +
            southBias +
            Math.min(20, ev.minBuildingClearance);
          if (!bestEave || score > bestEave.score) {
            bestEave = { pos: candPos, score };
          }
        }
      }
      eavePos = bestEave?.pos ?? {
        x: defaultEavePos.x,
        y: heroClassical.center.y + h + 24,
        z: defaultEavePos.z,
      };
    }
  } else if (terrainOut.cityWalls?.gatehouses[0]) {
    const g = terrainOut.cityWalls.gatehouses[0];
    eaveTarget = { x: g.x, y: g.y + g.height * 0.65, z: g.z };
    eavePos = { x: g.x + 38, y: g.y + g.height + 12, z: g.z + 42 };
  }

  const ancientEaves: SceneCameraPreset = {
    id: 'ancient_eaves',
    label: isChicagoLoop ? '格兰特喷泉街墙' : '古建飞檐',
    position: eavePos,
    target: eaveTarget,
    fov: isChicagoLoop ? 43 : 38,
  };

  // 4. Waterfront Low-Angle (Chicago River Canyon on `chicago_loop`, else coastal marina / barbican / bridge!)
  let wfTarget: Vec3 = { x: 0, y: terrain.waterLevel + 8, z: 60 };
  let wfPos: Vec3 = { x: 95, y: terrain.waterLevel + 32, z: 190 };
  if (isChicagoLoop) {
    // Iconic Chicago River Main Branch canyon shot looking straight West through 4-5 steel bascule bridges & Riverwalks!
    wfPos = { x: 205 * sc, y: terrain.waterLevel + 24, z: -82 * sc };
    wfTarget = { x: -125 * sc, y: terrain.waterLevel + 18, z: -82 * sc };
  } else if (terrainOut.coast?.enabled && terrainOut.coast.piers.length > 0) {
    const pier = terrainOut.coast.piers[Math.floor(terrainOut.coast.piers.length / 2)];
    const tip = pier.points[pier.points.length - 1];
    wfTarget = { x: tip.x * 0.4, y: terrain.waterLevel + 18, z: tip.z - 60 };
    wfPos = { x: tip.x + 85, y: terrain.waterLevel + 38, z: tip.z + 75 };
  } else if (terrainOut.cityWalls?.barbicans?.[1]) {
    const sb = terrainOut.cityWalls.barbicans[1]; // South Zhuque Gate Barbican
    wfTarget = { x: sb.x, y: sb.y + 12, z: sb.z };
    wfPos = { x: sb.x + 68, y: sb.y + 36, z: sb.z + 82 };
  } else if (terrainOut.bridges.length > 0) {
    const brg = terrainOut.bridges[0];
    const mid = brg.deckPoints[Math.floor(brg.deckPoints.length / 2)];
    wfTarget = { x: mid.x, y: mid.y + 4, z: mid.z };
    wfPos = { x: mid.x + 64, y: mid.y + 26, z: mid.z + 72 };
  }

  // Ensure waterfront camera is also unobstructed on dense riverfront/mountain cities
  if (!evaluateCameraSightline(wfPos, wfTarget, terrain, obstacles, elevatedRoads).clear) {
    const baseDist = Math.hypot(wfPos.x - wfTarget.x, wfPos.z - wfTarget.z);
    const baseAng = Math.atan2(wfPos.z - wfTarget.z, wfPos.x - wfTarget.x);
    let bestWf: { pos: Vec3; score: number } | null = null;
    for (const dy of [wfPos.y - wfTarget.y, wfPos.y - wfTarget.y + 16, wfPos.y - wfTarget.y + 32]) {
      for (let k = 0; k < 16; k++) {
        const ang = baseAng + (k / 16) * Math.PI * 2;
        const candPos: Vec3 = {
          x: wfTarget.x + Math.cos(ang) * baseDist,
          y: wfTarget.y + dy,
          z: wfTarget.z + Math.sin(ang) * baseDist,
        };
        if (Math.abs(candPos.x) > half - 14 || Math.abs(candPos.z) > half - 14) continue;
        const ev = evaluateCameraSightline(candPos, wfTarget, terrain, obstacles, elevatedRoads);
        if (!ev.clear) continue;
        const score = (dy <= wfPos.y - wfTarget.y + 1 ? 20 : 0) + Math.min(24, ev.minBuildingClearance);
        if (!bestWf || score > bestWf.score) bestWf = { pos: candPos, score };
      }
    }
    if (bestWf) wfPos = bestWf.pos;
  }

  const waterfrontLow: SceneCameraPreset = {
    id: 'waterfront_low',
    label: isChicagoLoop ? '芝加哥河峡谷' : '海滨低空',
    position: wfPos,
    target: wfTarget,
    fov: 42,
  };

  return [overview, intersectionCloseup, ancientEaves, waterfrontLow];
}

/**
 * Compiles a declarative `WorldSpec` into a validated, deterministic 2.5D `CityScene`.
 * Pass `{ previousScene, previousSpec }` for fast incremental partial rebuilds.
 */
export function compileCity(spec: WorldSpec, options?: CompileOptions): CityScene {
  const start = performance.now();
  const prevScene = options?.previousScene ?? null;
  const prevSpec = options?.previousSpec ?? prevScene?.spec ?? null;
  const prevOutputs = prevScene ? stageArtifactCache.get(prevScene) : undefined;

  const dagResult =
    prevSpec && prevOutputs
      ? runDag(PCG_STAGES, spec, {
          previousOutputs: prevOutputs,
          dirtyStages: computeDirtyStages(spec, prevSpec),
        })
      : runDag(PCG_STAGES, spec);

  const {
    terrain: terrainOut,
    roads: roadsOut,
    grading: gradingOut,
    parcels: parcelsOut,
    buildings: buildingsOut,
  } = dagResult.outputs;

  const buildingParts = buildingsOut.buildings.reduce((sum, b) => sum + b.parts.length, 0);

  const fingerprint = fingerprintOf({
    spec,
    roadCount: gradingOut.roadEdges.length,
    intersectionCount: gradingOut.intersections.length,
    retainingWallCount: gradingOut.retainingWalls.length,
    hardscapeCount: buildingsOut.parcelHardscapes.length,
    blockIds: parcelsOut.blocks.map((b) => b.id),
    parcelIds: parcelsOut.parcels.map((p) => p.id),
    buildingSigs: buildingsOut.buildings.map((b) => [
      b.id,
      Math.round(b.center.x * 10),
      Math.round(b.center.y * 10),
      Math.round(b.center.z * 10),
      b.typology,
      b.floors,
      b.parts.length,
      b.yingzao?.caiGrade ?? 0,
      b.yingzao?.bays ?? 0,
    ]),
    propCount: buildingsOut.props.length,
    riverwalkCount: terrainOut.riverwalks?.length ?? 0,
    fountainCount: terrainOut.fountains?.length ?? 0,
    stationCount: roadsOut.transitStations?.length ?? 0,
  });

  const cameraPresets = buildCameraPresets(spec, terrainOut, roadsOut, gradingOut, buildingsOut);

  const validateStart = performance.now();
  const baseMetrics: CompileMetrics = {
    totalMs: Math.round((performance.now() - start) * 1000) / 1000,
    stageMs: { ...dagResult.stageMs },
    counts: {
      districts: spec.districts.length,
      roadNodes: gradingOut.roadNodes.length,
      roadEdges: gradingOut.roadEdges.length,
      bridges: roadsOut.bridges.length,
      intersections: gradingOut.intersections.length,
      retainingWalls: gradingOut.retainingWalls.length,
      parcelHardscapes: buildingsOut.parcelHardscapes.length,
      blocks: parcelsOut.blocks.length,
      parcels: parcelsOut.parcels.length,
      buildings: buildingsOut.buildings.length,
      buildingParts,
      props: buildingsOut.props.length,
    },
  };

  const sceneWithoutValidation: Omit<CityScene, 'validation'> = {
    spec,
    fingerprint,
    terrain: gradingOut.terrain,
    river: terrainOut.river,
    ...(terrainOut.coast ? { coast: terrainOut.coast } : {}),
    ...(terrainOut.riverwalks ? { riverwalks: terrainOut.riverwalks } : {}),
    ...(terrainOut.fountains ? { fountains: terrainOut.fountains } : {}),
    ...(roadsOut.transitStations ? { transitStations: roadsOut.transitStations } : {}),
    ...(terrainOut.cityWalls ? { cityWalls: terrainOut.cityWalls } : {}),
    ...(roadsOut.lifangWalls ? { lifangWalls: roadsOut.lifangWalls } : {}),
    bridges: roadsOut.bridges,
    retainingWalls: gradingOut.retainingWalls,
    roadNodes: gradingOut.roadNodes,
    roadEdges: gradingOut.roadEdges,
    intersections: gradingOut.intersections,
    blocks: parcelsOut.blocks,
    parcels: parcelsOut.parcels,
    parcelHardscapes: buildingsOut.parcelHardscapes,
    buildings: buildingsOut.buildings,
    props: buildingsOut.props,
    cameraPresets,
    metrics: baseMetrics,
  };

  const validation = validateCityScene(sceneWithoutValidation, {
    strict: options?.strictValidation,
  });
  baseMetrics.stageMs.validate = Math.round((performance.now() - validateStart) * 1000) / 1000;
  baseMetrics.totalMs = Math.round((performance.now() - start) * 1000) / 1000;

  const scene: CityScene = {
    ...sceneWithoutValidation,
    validation,
  };

  stageArtifactCache.set(scene, dagResult.outputs);
  return scene;
}
