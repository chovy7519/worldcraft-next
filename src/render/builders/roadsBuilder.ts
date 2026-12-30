/**
 * Pure Three.js Builder for V3.1 CS2 Seamless Filleted Intersections, Roundabouts,
 * Sloped Expressway Ramps, 8 RoadTiers, 4 RoadSurfaces, Stop Lines, Lane Arrows,
 * Bike Lanes, Outside-Fillet Crosswalks, and Zero-Clip Parcel Hardscapes & Plazas.
 *
 * Uses `sampleTerrainTriangleElevation` & `maxTerrainTriangleElevationOnSegment`
 * (matching `terrainBuilder.ts:242-255`'s exact `u + v <= 1` cell anti-diagonal split)
 * plus span-cleared levelled cross-sections and crown-cleared intersection/hardscape
 * terraces so ZERO road, sidewalk, bike-lane, marking, or hardscape triangles ever
 * clip below the rendered 2.5D terrain mesh!
 */
import * as THREE from 'three';
import {
  boundsOf,
  pointInPolygon,
  segmentsProperlyIntersect,
  v,
  type Vec2,
} from '../../core/geom/polygon';
import {
  maxTerrainTriangleElevationOnSegment,
  sampleTerrainTriangleElevation,
  type CityBlock,
  type CityParcel,
  type CityScene,
  type IntersectionData,
  type LaneArrowData,
  type ParcelHardscape,
  type RoadEdge,
  type RoadSurface,
  type RoadTier,
  type TerrainGrid,
  type TransitStationData,
} from '../../core/schema/scene';
import { IndexedMeshBuilder, transformLocal } from './geomUtil';

export interface PlazaMeshEntry {
  parcel: CityParcel;
  geo: THREE.BufferGeometry;
}

export interface RoadsAndPlazasGeometries {
  asphaltGeo: THREE.BufferGeometry | null;
  stoneFlagGeo: THREE.BufferGeometry | null;
  cobbleGeo: THREE.BufferGeometry | null;
  boardwalkGeo: THREE.BufferGeometry | null;
  sidewalkGeo: THREE.BufferGeometry | null;
  viaductStructGeo: THREE.BufferGeometry | null;
  lRailSteelGeo: THREE.BufferGeometry | null;
  lStationCanopyGeo: THREE.BufferGeometry | null;
  lStationGlowGeo: THREE.BufferGeometry | null;
  medianGreenGeo: THREE.BufferGeometry | null;
  bikeLaneGeo: THREE.BufferGeometry | null;
  markingsWhiteGeo: THREE.BufferGeometry | null;
  markingsYellowGeo: THREE.BufferGeometry | null;
  hardscapeStoneGeo: THREE.BufferGeometry | null;
  hardscapeAsphaltGeo: THREE.BufferGeometry | null;
  hardscapeHedgeGeo: THREE.BufferGeometry | null;
  plazaMeshes: PlazaMeshEntry[];
}

export const ROAD_TIER_COLORS: Record<RoadTier, string> = {
  expressway: '#59606a',
  elevated_rail: '#2e343d',
  ramp: '#5f6670',
  avenue: '#636973',
  arterial: '#686e78',
  collector: '#757b84',
  local: '#848990',
  alley: '#98938a',
  waterfront: '#b0a696',
};

export const SIDEWALK_TIER_COLORS: Record<RoadTier, string> = {
  expressway: '#adb2b8',
  elevated_rail: '#48505a',
  ramp: '#b1b6bc',
  avenue: '#c2bcb2',
  arterial: '#b9b3a8',
  collector: '#bfb9ae',
  local: '#c6bfb3',
  alley: '#cbc3b7',
  waterfront: '#d1c7b2',
};

interface Station3D {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  dist: number;
}

/**
 * Computes the maximum exact rendered terrain-mesh triangle height across a 2D polygon
 * (perimeter vertices + edge midpoints + interior grid sampling).
 */
function samplePolygonTerrainExtents(
  terrain: TerrainGrid,
  poly: ReadonlyArray<Vec2>,
  gridStep = 3.2,
): { maxY: number; minY: number; perimMinY: number; perimMaxY: number } {
  let maxY = -Infinity;
  let minY = Infinity;
  let perimMinY = Infinity;
  let perimMaxY = -Infinity;

  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const ya = sampleTerrainTriangleElevation(terrain, a.x, a.z);
    if (ya > perimMaxY) perimMaxY = ya;
    if (ya < perimMinY) perimMinY = ya;
    if (ya > maxY) maxY = ya;
    if (ya < minY) minY = ya;

    // Sample along perimeter edge so cell diagonal crossings are never missed
    const edgeMax = maxTerrainTriangleElevationOnSegment(terrain, a.x, a.z, b.x, b.z, 2.5);
    if (edgeMax > maxY) maxY = edgeMax;
  }

  // Interior grid sampling (catches any terrain vertex or diagonal ridge inside the polygon)
  const bb = boundsOf(poly);
  const w = bb.maxX - bb.minX;
  const d = bb.maxZ - bb.minZ;
  const stepX = Math.max(2.2, Math.min(gridStep, w / 2));
  const stepZ = Math.max(2.2, Math.min(gridStep, d / 2));
  for (let gx = bb.minX + stepX * 0.5; gx < bb.maxX; gx += stepX) {
    for (let gz = bb.minZ + stepZ * 0.5; gz < bb.maxZ; gz += stepZ) {
      if (pointInPolygon(poly, gx, gz, 0.25)) {
        const gy = sampleTerrainTriangleElevation(terrain, gx, gz);
        if (gy > maxY) maxY = gy;
        if (gy < minY) minY = gy;
      }
    }
  }

  // Always sample centroid as well
  let cx = 0;
  let cz = 0;
  for (const p of poly) {
    cx += p.x;
    cz += p.z;
  }
  if (n > 0) {
    cx /= n;
    cz /= n;
    if (pointInPolygon(poly, cx, cz, 0.25)) {
      const cy = sampleTerrainTriangleElevation(terrain, cx, cz);
      if (cy > maxY) maxY = cy;
      if (cy < minY) minY = cy;
    }
  }

  if (!Number.isFinite(maxY)) {
    maxY = terrain.waterLevel;
    minY = terrain.waterLevel;
    perimMinY = terrain.waterLevel;
    perimMaxY = terrain.waterLevel;
  }
  return { maxY, minY, perimMinY, perimMaxY };
}

/**
 * Checks whether a road segment crosses sloped or curved terrain (mid-segment curvature
 * or transverse cross-slope) so hill crests between equal-height endpoints NEVER get
 * coarse 24 m chords while truly flat grids stay ultra-lean!
 */
function segmentTerrainStep(
  terrain: TerrainGrid,
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  segLen: number,
  halfWidth: number,
  maxStep: number,
  flatStep: number,
): number {
  const ya = sampleTerrainTriangleElevation(terrain, a.x, a.z);
  const yb = sampleTerrainTriangleElevation(terrain, b.x, b.z);
  const endSlope = Math.abs(yb - ya) / Math.max(1, segLen);
  if (endSlope > 0.075) return Math.min(4.2, maxStep);

  // Probe 1/4, 1/2, 3/4 centerline + left/right shoulders for actual hill crests / cross-slopes
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const invLen = 1 / Math.max(1e-4, segLen);
  const rx = -dz * invLen;
  const rz = dx * invLen;
  let maxDeviation = 0;
  let maxCrossDiff = 0;

  for (const t of [0.25, 0.5, 0.75]) {
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const expectedY = ya + (yb - ya) * t;
    const yc = sampleTerrainTriangleElevation(terrain, px, pz);
    maxDeviation = Math.max(maxDeviation, Math.abs(yc - expectedY));
    if (halfWidth > 1.5) {
      const yl = sampleTerrainTriangleElevation(terrain, px - rx * halfWidth, pz - rz * halfWidth);
      const yr = sampleTerrainTriangleElevation(terrain, px + rx * halfWidth, pz + rz * halfWidth);
      maxCrossDiff = Math.max(maxCrossDiff, Math.abs(yl - yr), Math.abs(yl - yc), Math.abs(yr - yc));
    }
  }

  if (maxDeviation > 0.24 || maxCrossDiff > 0.55 || endSlope > 0.045) {
    return Math.min(4.8, maxStep);
  }
  if (maxDeviation > 0.08 || maxCrossDiff > 0.24 || endSlope > 0.022) {
    return maxStep;
  }
  return flatStep;
}

function subdivideRoad(
  edge: RoadEdge,
  terrain: TerrainGrid | null,
  maxStep = 8.0,
  flatStep = maxStep,
  halfWidth = 4.0,
): Station3D[] {
  const raw = edge.points;
  if (raw.length < 2) return [];

  const dense: Array<{ x: number; y: number; z: number }> = [
    { x: raw[0].x, y: raw[0].y, z: raw[0].z },
  ];
  for (let i = 0; i < raw.length - 1; i++) {
    const a = raw[i];
    const b = raw[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 0.05) continue;

    let localStep: number;
    if (terrain) {
      localStep = segmentTerrainStep(terrain, a, b, segLen, halfWidth, maxStep, flatStep);
    } else {
      const dy = Math.abs(b.y - a.y);
      const slope = dy / Math.max(1, segLen);
      localStep = slope > 0.08 ? Math.min(5.0, maxStep) : slope < 0.015 ? flatStep : maxStep;
    }

    const steps = Math.max(1, Math.ceil(segLen / localStep));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      dense.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      });
    }
  }
  if (dense.length < 2) return [];

  const out: Station3D[] = [];
  let accum = 0;
  for (let i = 0; i < dense.length; i++) {
    const cur = dense[i];
    if (i > 0) {
      accum += Math.hypot(cur.x - dense[i - 1].x, cur.z - dense[i - 1].z);
    }
    const prev = dense[Math.max(0, i - 1)];
    const next = dense[Math.min(dense.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const tx = dx / len;
    const tz = dz / len;
    out.push({ x: cur.x, y: cur.y, z: cur.z, tx, tz, rx: -tz, rz: tx, dist: accum });
  }
  return out;
}

function resolveRoadSurface(edge: RoadEdge): RoadSurface {
  if (edge.surface) return edge.surface;
  if (edge.tier === 'waterfront') return 'boardwalk';
  if (edge.tier === 'alley') return 'cobble';
  return 'asphalt';
}

function pushPrismSegment(
  b: IndexedMeshBuilder,
  s0: Station3D,
  s1: Station3D,
  latL: number,
  latR: number,
  yB0: number,
  yT0: number,
  yB1: number,
  yT1: number,
  u0: number,
  u1: number,
  col: THREE.Color,
): void {
  const mk = (s: Station3D, lat: number, y: number): [number, number, number] => [
    s.x + s.rx * lat,
    y,
    s.z + s.rz * lat,
  ];
  const aT = mk(s0, latL, yT0);
  const bT = mk(s0, latR, yT0);
  const cT = mk(s1, latR, yT1);
  const dT = mk(s1, latL, yT1);
  const aB = mk(s0, latL, yB0);
  const bB = mk(s0, latR, yB0);
  const cB = mk(s1, latR, yB1);
  const dB = mk(s1, latL, yB1);

  b.pushUpwardQuad(aT, bT, cT, dT, [0, u0], [1, u0], [1, u1], [0, u1], col);
  b.pushQuad(aB, dB, cB, bB, [0, u0], [0, u1], [1, u1], [1, u0], col);
  b.pushQuad(aT, dT, dB, aB, [u0, 1], [u1, 1], [u1, 0], [u0, 0], col);
  b.pushQuad(bT, bB, cB, cT, [u0, 1], [u0, 0], [u1, 0], [u1, 1], col);
}

/**
 * Ensures every linear span `i -> i+1` of a flat-cross-section strip `[latL..latR]`
 * sits strictly `>= exactTerrainMeshY + margin` at all interior points (zero terrain poking!).
 */
function ensureStripClearsTerrain(
  stations: ReadonlyArray<Station3D>,
  heights: number[],
  terrain: TerrainGrid,
  latL: number,
  latR: number,
  margin: number,
): void {
  const latSamples =
    Math.abs(latR - latL) > 5.5
      ? [latL, latL + (latR - latL) * 0.25, (latL + latR) * 0.5, latL + (latR - latL) * 0.75, latR]
      : [latL, (latL + latR) * 0.5, latR];

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const segLen = Math.hypot(s1.x - s0.x, s1.z - s0.z);
    if (segLen < 0.05) continue;
    const subSteps = Math.max(2, Math.min(8, Math.ceil(segLen / 2.2)));

    let maxBump = 0;
    for (let k = 0; k <= subSteps; k++) {
      const t = k / subSteps;
      const cx = s0.x + (s1.x - s0.x) * t;
      const cz = s0.z + (s1.z - s0.z) * t;
      const rx = s0.rx + (s1.rx - s0.rx) * t;
      const rz = s0.rz + (s1.rz - s0.rz) * t;
      const rLen = Math.hypot(rx, rz) || 1;
      const nrx = rx / rLen;
      const nrz = rz / rLen;
      const quadY = heights[i] + (heights[i + 1] - heights[i]) * t;

      for (const lat of latSamples) {
        const ty = sampleTerrainTriangleElevation(terrain, cx + nrx * lat, cz + nrz * lat);
        const deficit = ty + margin - quadY;
        if (deficit > maxBump) maxBump = deficit;
      }
    }

    if (maxBump > 0) {
      heights[i] += maxBump;
      heights[i + 1] += maxBump;
    }
  }
}

/**
 * Iconic Chicago Elevated Steel "L" Loop (`tier === 'elevated_rail'`):
 * Riveted dark-charcoal open-web Warren steel truss girders (top/bottom chord flanges +
 * vertical web stiffeners + diagonal cross-bracing) + timber ties + bright steel running
 * rails + knee-braced portal steel H-beam bents strictly clear of street intersections!
 */
function appendElevatedRailLoop(
  edge: RoadEdge,
  terrain: TerrainGrid,
  intersections: ReadonlyArray<IntersectionData>,
  steelB: IndexedMeshBuilder,
): void {
  const stations = subdivideRoad(edge, null, 7.5, 9.0);
  if (stations.length < 2) return;

  const steelDark = new THREE.Color('#272d36');
  const steelTopChord = new THREE.Color('#424c5a');
  const steelFrame = new THREE.Color('#38414e');
  const tieWood = new THREE.Color('#5a483a');
  const railSilver = new THREE.Color('#98a4b2');

  const halfDeck = Math.max(3.4, edge.width * 0.5);
  const bentHalfSpan = halfDeck + 1.15; // Portal columns sit cleanly near sidewalk curbs!
  const girderDepth = 1.05;

  const isBentBlocked = (
    x: number,
    z: number,
    rx: number,
    rz: number,
  ): boolean => {
    // Strictly clear every ground intersection center + crosswalk zone (`ix.radius + 2.5m`)
    const lx = x - rx * bentHalfSpan;
    const lz = z - rz * bentHalfSpan;
    const rxp = x + rx * bentHalfSpan;
    const rzp = z + rz * bentHalfSpan;
    for (const ix of intersections) {
      const clearR = ix.radius + 2.5;
      if (Math.hypot(x - ix.x, z - ix.z) < clearR) return true;
      if (Math.hypot(lx - ix.x, lz - ix.z) < clearR) return true;
      if (Math.hypot(rxp - ix.x, rzp - ix.z) < clearR) return true;
    }
    return false;
  };

  let lastBentDist = -16;
  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const segLen = Math.hypot(s1.x - s0.x, s1.z - s0.z);
    if (segLen < 0.12) continue;

    const u0 = s0.dist / 6;
    const u1 = s1.dist / 6;
    const y0 = s0.y;
    const y1 = s1.y;
    const segRotY = Math.atan2(s1.x - s0.x, s1.z - s0.z);

    // 1. Twin riveted Chicago "L" open-web steel Warren truss outer girders!
    // Top & bottom projecting plate-flange chords framing an open diagonal truss web:
    for (const side of [-1, 1]) {
      const innerLat = side < 0 ? -halfDeck + 0.44 : halfDeck - 0.44;
      const outerLat = side * halfDeck;
      const latA = Math.min(innerLat, outerLat);
      const latB = Math.max(innerLat, outerLat);
      // Heavy top chord flange (catches daylight along the upper rivet line)
      pushPrismSegment(
        steelB,
        s0,
        s1,
        latA,
        latB,
        y0 + 0.22,
        y0 + 0.5,
        y1 + 0.22,
        y1 + 0.5,
        u0,
        u1,
        steelTopChord,
      );
      // Heavy bottom chord flange supporting cross floorbeams
      pushPrismSegment(
        steelB,
        s0,
        s1,
        latA,
        latB,
        y0 - girderDepth,
        y0 - girderDepth + 0.3,
        y1 - girderDepth,
        y1 - girderDepth + 0.3,
        u0,
        u1,
        steelDark,
      );

      // Rhythmic vertical web stiffener posts + alternating Warren diagonal lattice struts
      const latMid = side * (halfDeck - 0.22);
      const bays = Math.max(1, Math.min(2, Math.round(segLen / 3.8)));
      for (let b = 0; b < bays; b++) {
        const t0 = b / bays;
        const t1 = (b + 1) / bays;
        const rx0 = s0.rx + (s1.rx - s0.rx) * t0;
        const rz0 = s0.rz + (s1.rz - s0.rz) * t0;
        const rx1 = s0.rx + (s1.rx - s0.rx) * t1;
        const rz1 = s0.rz + (s1.rz - s0.rz) * t1;
        const bx0 = s0.x + (s1.x - s0.x) * t0 + rx0 * latMid;
        const bz0 = s0.z + (s1.z - s0.z) * t0 + rz0 * latMid;
        const by0 = y0 + (y1 - y0) * t0;
        const bx1 = s0.x + (s1.x - s0.x) * t1 + rx1 * latMid;
        const bz1 = s0.z + (s1.z - s0.z) * t1 + rz1 * latMid;
        const by1 = y0 + (y1 - y0) * t1;

        const webBot0 = by0 - girderDepth + 0.28;
        const webTop0 = by0 + 0.24;
        const webBot1 = by1 - girderDepth + 0.28;
        const webTop1 = by1 + 0.24;

        // Vertical riveted web stiffener post at bay start
        steelB.pushBox(
          bx0,
          webBot0,
          bz0,
          0.34,
          webTop0 - webBot0,
          0.18,
          segRotY,
          steelDark,
          { skipBottom: true, skipTop: true },
        );

        // Lean 2-quad Warren diagonal truss strut (`/` then `\`, 4 tris per bay, outward normals!)
        // T x U = +R, so (b0->b1) sits on +off (+R) and (b1->b0) sits on -off (-R)
        const rise = ((i * 2 + b) & 1) === 0;
        const dAy = rise ? webBot0 + 0.04 : webTop0 - 0.04;
        const dBy = rise ? webTop1 - 0.04 : webBot1 + 0.04;
        const offX = (rx0 + rx1) * 0.5 * 0.14;
        const offZ = (rz0 + rz1) * 0.5 * 0.14;
        const halfBarY = 0.11;
        steelB.pushQuad(
          [bx0 + offX, dAy - halfBarY, bz0 + offZ],
          [bx1 + offX, dBy - halfBarY, bz1 + offZ],
          [bx1 + offX, dBy + halfBarY, bz1 + offZ],
          [bx0 + offX, dAy + halfBarY, bz0 + offZ],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          steelFrame,
        );
        steelB.pushQuad(
          [bx1 - offX, dBy - halfBarY, bz1 - offZ],
          [bx0 - offX, dAy - halfBarY, bz0 - offZ],
          [bx0 - offX, dAy + halfBarY, bz0 - offZ],
          [bx1 - offX, dBy + halfBarY, bz1 - offZ],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          steelFrame,
        );
      }
    }

    // Center track walkway catwalk girder
    pushPrismSegment(steelB, s0, s1, -0.45, 0.45, y0 - 0.62, y0 - 0.08, y1 - 0.62, y1 - 0.08, u0, u1, steelFrame);

    // 2. Timber tie deck strips under northbound & southbound tracks + 4 bright steel running rails!
    for (const trackCenter of [-halfDeck * 0.52, halfDeck * 0.52]) {
      pushPrismSegment(
        steelB,
        s0,
        s1,
        trackCenter - 0.85,
        trackCenter + 0.85,
        y0 - 0.32,
        y0 - 0.06,
        y1 - 0.32,
        y1 - 0.06,
        u0,
        u1,
        tieWood,
      );
      for (const gauge of [-0.58, 0.58]) {
        const lat = trackCenter + gauge;
        steelB.pushUpwardQuad(
          [s0.x + s0.rx * (lat - 0.07), y0 + 0.04, s0.z + s0.rz * (lat - 0.07)],
          [s0.x + s0.rx * (lat + 0.07), y0 + 0.04, s0.z + s0.rz * (lat + 0.07)],
          [s1.x + s1.rx * (lat + 0.07), y1 + 0.04, s1.z + s1.rz * (lat + 0.07)],
          [s1.x + s1.rx * (lat - 0.07), y1 + 0.04, s1.z + s1.rz * (lat - 0.07)],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          railSilver,
        );
      }
    }

    // 3. Rhythmic Portal Steel H-Beam Bents straddling street curbs — strictly clear of intersections!
    // Check sub-segment stations (`0, 0.25, 0.5, 0.75`) so 37m Lake/Van Buren blocks always land a clean mid-block bent!
    if (segLen >= 2.0) {
      const segTx = (s1.x - s0.x) / segLen;
      const segTz = (s1.z - s0.z) / segLen;
      const segRx = -segTz;
      const segRz = segTx;
      const rotY = Math.atan2(segTx, segTz);

      for (const frac of [0, 0.25, 0.5, 0.75]) {
        const candDist = s0.dist + segLen * frac;
        if (candDist - lastBentDist < 15.0) continue;
        const bx = s0.x + (s1.x - s0.x) * frac;
        const bz = s0.z + (s1.z - s0.z) * frac;
        const by = y0 + (y1 - y0) * frac;
        if (isBentBlocked(bx, bz, segRx, segRz)) continue;

        lastBentDist = candDist;
        const gY = sampleTerrainTriangleElevation(terrain, bx, bz);
        const beamBotY = by - girderDepth - 0.55;
        const colH = beamBotY - (gY - 0.3);
        if (colH > 2.2) {
          // Twin curb-side steel H-columns + diagonal portal knee-braces!
          for (const side of [-1, 1]) {
            const cx = bx + segRx * (bentHalfSpan * side);
            const cz = bz + segRz * (bentHalfSpan * side);
            steelB.pushBox(
              cx,
              gY - 0.3,
              cz,
              0.52,
              colH + 0.55,
              0.52,
              rotY,
              steelDark,
              { skipBottom: true, skipTop: true },
            );
            // Angled riveted knee-brace gusset from column up to transverse cross-girder (4 tris, outward normals!)
            const kx0 = cx - segRx * (side * 0.22);
            const kz0 = cz - segRz * (side * 0.22);
            const ky0 = beamBotY - 1.45;
            const kx1 = bx + segRx * (side * (bentHalfSpan - 1.65));
            const kz1 = bz + segRz * (side * (bentHalfSpan - 1.65));
            const ky1 = beamBotY + 0.08;
            const tOffX = segTx * (side * 0.16);
            const tOffZ = segTz * (side * 0.16);
            steelB.pushQuad(
              [kx0 - tOffX, ky0 - 0.14, kz0 - tOffZ],
              [kx1 - tOffX, ky1 - 0.14, kz1 - tOffZ],
              [kx1 - tOffX, ky1 + 0.14, kz1 - tOffZ],
              [kx0 - tOffX, ky0 + 0.14, kz0 - tOffZ],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              steelFrame,
            );
            steelB.pushQuad(
              [kx1 + tOffX, ky1 - 0.14, kz1 + tOffZ],
              [kx0 + tOffX, ky0 - 0.14, kz0 + tOffZ],
              [kx0 + tOffX, ky0 + 0.14, kz0 + tOffZ],
              [kx1 + tOffX, ky1 + 0.14, kz1 + tOffZ],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              steelFrame,
            );
          }
          // Overhead transverse steel portal cross-girder supporting the twin track girders
          steelB.pushBox(
            bx,
            beamBotY,
            bz,
            bentHalfSpan * 2 + 0.5,
            0.72,
            0.56,
            rotY,
            steelFrame,
          );
        }
        break;
      }
    }
  }
}

/**
 * 4 Iconic Elevated Chicago CTA "L" Transit Stations (`scene.transitStations`):
 * Twin elevated wooden boarding platforms, classic dark Chicago-green/charcoal steel
 * pitched canopies, stair access towers, and warm illuminated platform light strips!
 */
function appendTransitStations(
  stations: ReadonlyArray<TransitStationData>,
  terrain: TerrainGrid,
  canopyB: IndexedMeshBuilder,
  glowB: IndexedMeshBuilder,
): void {
  const platformDeck = new THREE.Color('#8e735a');
  const steelGreen = new THREE.Color('#27403a');
  const roofTrim = new THREE.Color('#394c48');
  const glassTint = new THREE.Color('#6f8ea0');
  const glowWarm = new THREE.Color('#ffe4a8');

  for (const st of stations) {
    const cos = Math.cos(st.rotationY);
    const sin = Math.sin(st.rotationY);
    const len = Math.max(22, st.length);
    const halfTrackClear = 3.85; // Clear of the twin "L" tracks!
    const platW = Math.max(2.6, (st.width - halfTrackClear * 2) * 0.5);
    const platLat = halfTrackClear + platW * 0.5;
    const platY = st.y - 0.15;
    const roofY = platY + 3.45;
    const groundY = sampleTerrainTriangleElevation(terrain, st.x, st.z);

    for (const side of [-1, 1]) {
      const lat = platLat * side;
      const [px, , pz] = transformLocal(lat, 0, 0, st.x, 0, st.z, cos, sin);

      // Elevated wooden boarding platform + underside structural support beam
      canopyB.pushBox(px, platY - 0.45, pz, platW, 0.52, len, st.rotationY, platformDeck);

      // Windbreak glass/steel back wall along outer platform edge
      const [wx, , wz] = transformLocal(lat + side * (platW * 0.46), 0, 0, st.x, 0, st.z, cos, sin);
      canopyB.pushBox(wx, platY + 0.08, wz, 0.18, 2.3, len * 0.86, st.rotationY, glassTint, {
        skipBottom: true,
        skipTop: true,
      });

      // Canopy support columns (4 stations along platform)
      for (let k = 0; k < 4; k++) {
        const lz = -len * 0.4 + (k / 3) * (len * 0.8);
        const [cx, , cz] = transformLocal(lat, 0, lz, st.x, 0, st.z, cos, sin);
        canopyB.pushBox(cx, platY + 0.08, cz, 0.24, 3.35, 0.24, st.rotationY, steelGreen, {
          skipBottom: true,
          skipTop: true,
        });
      }

      // Classic Chicago CTA pitched/stepped dark-green steel canopy roof
      canopyB.pushBox(px, roofY, pz, platW + 0.65, 0.28, len + 0.8, st.rotationY, steelGreen);
      canopyB.pushBox(px, roofY + 0.28, pz, platW * 0.6, 0.24, len + 0.4, st.rotationY, roofTrim, {
        skipBottom: true,
      });

      // Warm illuminated platform light strip running along canopy underside!
      glowB.pushBox(px, roofY - 0.14, pz, 0.36, 0.12, len * 0.82, st.rotationY, glowWarm);

      // Street-level mezzanine / stair access enclosure at one end of the station
      const [ex, , ez] = transformLocal(lat + side * 0.35, 0, len * 0.44, st.x, 0, st.z, cos, sin);
      const stairH = Math.max(2.5, platY - groundY + 0.5);
      canopyB.pushBox(ex, groundY - 0.2, ez, platW * 0.85, stairH, 3.8, st.rotationY, steelGreen, {
        skipBottom: true,
      });
    }
  }
}

function appendElevatedViaductOrRamp(
  edge: RoadEdge,
  terrain: TerrainGrid,
  asphaltB: IndexedMeshBuilder,
  structB: IndexedMeshBuilder,
  whiteMarkB: IndexedMeshBuilder,
  yellowMarkB: IndexedMeshBuilder,
): void {
  const isRamp = edge.tier === 'ramp';
  const stations = subdivideRoad(edge, null, isRamp ? 5.5 : 7.5);
  if (stations.length < 2) return;

  const roadCol = new THREE.Color(isRamp ? ROAD_TIER_COLORS.ramp : ROAD_TIER_COLORS.expressway);
  const concreteCol = new THREE.Color('#c2c5ca');
  const railCol = new THREE.Color('#cfd4da');
  const whiteCol = new THREE.Color('#f0f2f5');
  const yellowCol = new THREE.Color('#f0c24b');

  const halfRoad = isRamp ? Math.max(3.2, edge.width * 0.5) : Math.max(5.5, edge.width * 0.5);
  const outerHalf = halfRoad + (isRamp ? 0.6 : 0.85);
  const girderDepth = isRamp ? 0.95 : 1.35;

  // Ensure near-ground ramp landing aprons strictly clear the rendered terrain mesh triangles!
  const deckYs = stations.map((st) => {
    const gCenter = sampleTerrainTriangleElevation(terrain, st.x, st.z);
    const gLeft = sampleTerrainTriangleElevation(terrain, st.x - st.rx * halfRoad, st.z - st.rz * halfRoad);
    const gRight = sampleTerrainTriangleElevation(terrain, st.x + st.rx * halfRoad, st.z + st.rz * halfRoad);
    const gMax = Math.max(gCenter, gLeft, gRight);
    return Math.max(st.y + 0.18, gMax + 0.24);
  });
  ensureStripClearsTerrain(stations, deckYs, terrain, -halfRoad, halfRoad, 0.2);

  let lastPierDist = -10;
  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    if (Math.hypot(s1.x - s0.x, s1.z - s0.z) < 0.15) continue;

    const u0 = s0.dist / 8;
    const u1 = s1.dist / 8;

    const yDeck0 = deckYs[i];
    const yDeck1 = deckYs[i + 1];
    const g0 = sampleTerrainTriangleElevation(terrain, s0.x, s0.z);
    const g1 = sampleTerrainTriangleElevation(terrain, s1.x, s1.z);
    const clr0 = yDeck0 - g0;
    const clr1 = yDeck1 - g1;
    const avgClr = (clr0 + clr1) * 0.5;

    // Roadway asphalt surface
    asphaltB.pushUpwardQuad(
      [s0.x - s0.rx * halfRoad, yDeck0, s0.z - s0.rz * halfRoad],
      [s0.x + s0.rx * halfRoad, yDeck0, s0.z + s0.rz * halfRoad],
      [s1.x + s1.rx * halfRoad, yDeck1, s1.z + s1.rz * halfRoad],
      [s1.x - s1.rx * halfRoad, yDeck1, s1.z - s1.rz * halfRoad],
      [0, u0],
      [isRamp ? 1 : 2, u0],
      [isRamp ? 1 : 2, u1],
      [0, u1],
      roadCol,
    );

    // Concrete box-girder when elevated, transitioning cleanly to solid embankment abutment near ground!
    const bot0 = isRamp && clr0 < 2.2 ? g0 - 0.8 : yDeck0 - 0.18 - girderDepth;
    const bot1 = isRamp && clr1 < 2.2 ? g1 - 0.8 : yDeck1 - 0.18 - girderDepth;
    pushPrismSegment(
      structB,
      s0,
      s1,
      -outerHalf,
      outerHalf,
      bot0,
      yDeck0 - 0.03,
      bot1,
      yDeck1 - 0.03,
      u0,
      u1,
      concreteCol,
    );

    // Outer guardrails (only where elevated above ground grade)
    if (avgClr > 0.75) {
      const railH = isRamp ? 0.82 : 1.04;
      pushPrismSegment(structB, s0, s1, -outerHalf, -halfRoad, yDeck0 - 0.03, yDeck0 + railH, yDeck1 - 0.03, yDeck1 + railH, u0, u1, railCol);
      pushPrismSegment(structB, s0, s1, halfRoad, outerHalf, yDeck0 - 0.03, yDeck0 + railH, yDeck1 - 0.03, yDeck1 + railH, u0, u1, railCol);
    }

    if (!isRamp) {
      // Expressway central jersey barrier + double yellow edge lines + dashed white lanes
      pushPrismSegment(structB, s0, s1, -0.45, 0.45, yDeck0 - 0.03, yDeck0 + 0.9, yDeck1 - 0.03, yDeck1 + 0.9, u0, u1, railCol);
      for (const side of [-0.72, 0.72]) {
        yellowMarkB.pushUpwardQuad(
          [s0.x + s0.rx * (side - 0.1), yDeck0 + 0.04, s0.z + s0.rz * (side - 0.1)],
          [s0.x + s0.rx * (side + 0.1), yDeck0 + 0.04, s0.z + s0.rz * (side + 0.1)],
          [s1.x + s1.rx * (side + 0.1), yDeck1 + 0.04, s1.z + s1.rz * (side + 0.1)],
          [s1.x + s1.rx * (side - 0.1), yDeck1 + 0.04, s1.z + s1.rz * (side - 0.1)],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          yellowCol,
        );
      }
      if (Math.floor(s0.dist / 7.5) % 2 === 0) {
        for (const laneOff of [-halfRoad * 0.52, halfRoad * 0.52]) {
          whiteMarkB.pushUpwardQuad(
            [s0.x + s0.rx * (laneOff - 0.12), yDeck0 + 0.04, s0.z + s0.rz * (laneOff - 0.12)],
            [s0.x + s0.rx * (laneOff + 0.12), yDeck0 + 0.04, s0.z + s0.rz * (laneOff + 0.12)],
            [s1.x + s1.rx * (laneOff + 0.12), yDeck1 + 0.04, s1.z + s1.rz * (laneOff + 0.12)],
            [s1.x + s1.rx * (laneOff - 0.12), yDeck1 + 0.04, s1.z + s1.rz * (laneOff - 0.12)],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            whiteCol,
          );
        }
      }
    } else {
      // Ramp edge white shoulder lines
      for (const side of [-halfRoad + 0.35, halfRoad - 0.35]) {
        whiteMarkB.pushUpwardQuad(
          [s0.x + s0.rx * (side - 0.08), yDeck0 + 0.04, s0.z + s0.rz * (side - 0.08)],
          [s0.x + s0.rx * (side + 0.08), yDeck0 + 0.04, s0.z + s0.rz * (side + 0.08)],
          [s1.x + s1.rx * (side + 0.08), yDeck1 + 0.04, s1.z + s1.rz * (side + 0.08)],
          [s1.x + s1.rx * (side - 0.08), yDeck1 + 0.04, s1.z + s1.rz * (side - 0.08)],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          whiteCol,
        );
      }
    }

    // Tapered concrete support piers spaced cleanly whenever deck clears ground by > 2.4m
    const pierSpacing = isRamp ? 22 : 28;
    if (s0.dist - lastPierDist >= pierSpacing && avgClr > 2.4 && i > 0 && i < stations.length - 1) {
      lastPierDist = s0.dist;
      const groundY = Math.min(g0 - 2.0, terrain.waterLevel - 4.0);
      const capY = yDeck0 - 0.18 - girderDepth + 0.2;
      if (capY - groundY > 1.5) {
        const rotY = Math.atan2(s0.tx, s0.tz);
        if (isRamp) {
          structB.pushBox(s0.x, groundY, s0.z, 1.4, capY - groundY, 1.8, rotY, concreteCol, {
            skipBottom: true,
          });
          structB.pushBox(s0.x, capY - 0.75, s0.z, halfRoad * 1.45, 0.95, 1.9, rotY, concreteCol);
        } else {
          for (const side of [-halfRoad * 0.52, halfRoad * 0.52]) {
            structB.pushBox(
              s0.x + s0.rx * side,
              groundY,
              s0.z + s0.rz * side,
              1.65,
              capY - groundY,
              2.1,
              rotY,
              concreteCol,
              { skipBottom: true },
            );
          }
          structB.pushBox(s0.x, capY - 0.9, s0.z, halfRoad * 1.45, 1.15, 2.2, rotY, concreteCol);
        }
      }
    }
  }
}

function appendGroundRoad(
  edge: RoadEdge,
  terrain: TerrainGrid,
  surfaceBuilders: Record<RoadSurface, IndexedMeshBuilder>,
  sidewalkB: IndexedMeshBuilder,
  medianGreenB: IndexedMeshBuilder,
  bikeLaneB: IndexedMeshBuilder,
  whiteMarkB: IndexedMeshBuilder,
  yellowMarkB: IndexedMeshBuilder,
): void {
  const surface = resolveRoadSurface(edge);
  const halfRoad = Math.max(1.6, edge.width * 0.5);
  const hasSidewalk = edge.hasSidewalk !== false && edge.sidewalkWidth > 0.2;
  const sw = hasSidewalk ? Math.max(0.85, edge.sidewalkWidth) : 0;
  const halfOuter = halfRoad + sw;
  const hasBike = Boolean(edge.hasBikeLane) && surface === 'asphalt' && halfRoad >= 4.2;

  const needsFineDash =
    surface === 'asphalt' &&
    (edge.hasMedian || edge.tier === 'collector' || edge.tier === 'arterial');
  const stations = subdivideRoad(
    edge,
    terrain,
    needsFineDash ? 7.8 : 8.2,
    needsFineDash ? 8.2 : 24.0,
    halfOuter,
  );
  if (stations.length < 2) return;
  const targetRoadB = surfaceBuilders[surface];

  const rColor =
    surface === 'asphalt'
      ? new THREE.Color(ROAD_TIER_COLORS[edge.tier] ?? '#6c727c')
      : surface === 'stone_flag'
        ? new THREE.Color('#c9ccd0')
        : surface === 'cobble'
          ? new THREE.Color('#d2cabd')
          : new THREE.Color('#d4be9e');

  const sColor = new THREE.Color(SIDEWALK_TIER_COLORS[edge.tier] ?? '#bfb8ac');
  const curbCol = new THREE.Color('#868178');
  const medianCol = new THREE.Color('#5a8f4e');
  const bikeCol = new THREE.Color('#3e7c63');
  const whiteCol = new THREE.Color('#eceef2');
  const yellowCol = new THREE.Color('#ecc356');

  const tierLift =
    edge.tier === 'avenue'
      ? 0.26
      : edge.tier === 'arterial'
        ? 0.24
        : edge.tier === 'collector'
          ? 0.22
          : edge.tier === 'waterfront'
            ? 0.23
            : 0.19;

  const isFlushAlley = edge.tier === 'alley';
  const curbReveal = isFlushAlley ? 0.05 : 0.13;

  // 1. Levelled 5-point cross-section elevation at every station using exact terrain mesh triangles
  const roadYs: number[] = [];
  const walkLeftYs: number[] = [];
  const walkRightYs: number[] = [];
  const outerGroundLeft: number[] = [];
  const outerGroundRight: number[] = [];

  for (const st of stations) {
    const yl = sampleTerrainTriangleElevation(terrain, st.x - st.rx * halfRoad, st.z - st.rz * halfRoad);
    const yqL = sampleTerrainTriangleElevation(terrain, st.x - st.rx * (halfRoad * 0.5), st.z - st.rz * (halfRoad * 0.5));
    const yc = sampleTerrainTriangleElevation(terrain, st.x, st.z);
    const yqR = sampleTerrainTriangleElevation(terrain, st.x + st.rx * (halfRoad * 0.5), st.z + st.rz * (halfRoad * 0.5));
    const yr = sampleTerrainTriangleElevation(terrain, st.x + st.rx * halfRoad, st.z + st.rz * halfRoad);

    const roadY = Math.max(yl, yqL, yc, yqR, yr) + tierLift;
    roadYs.push(roadY);

    const olx = st.x - st.rx * halfOuter;
    const olz = st.z - st.rz * halfOuter;
    const orx = st.x + st.rx * halfOuter;
    const orz = st.z + st.rz * halfOuter;
    const yol = sampleTerrainTriangleElevation(terrain, olx, olz);
    const yor = sampleTerrainTriangleElevation(terrain, orx, orz);
    outerGroundLeft.push(yol);
    outerGroundRight.push(yor);

    const swMidL = sampleTerrainTriangleElevation(
      terrain,
      st.x - st.rx * (halfRoad + sw * 0.5),
      st.z - st.rz * (halfRoad + sw * 0.5),
    );
    const swMidR = sampleTerrainTriangleElevation(
      terrain,
      st.x + st.rx * (halfRoad + sw * 0.5),
      st.z + st.rz * (halfRoad + sw * 0.5),
    );

    walkLeftYs.push(Math.max(roadY + curbReveal, Math.max(yl, swMidL, yol) + tierLift + 0.08));
    walkRightYs.push(Math.max(roadY + curbReveal, Math.max(yr, swMidR, yor) + tierLift + 0.08));
  }

  // 2. Mathematically guarantee ZERO intermediate cell-ridge clipping across every quad span!
  ensureStripClearsTerrain(stations, roadYs, terrain, -halfRoad, halfRoad, tierLift * 0.72);
  if (hasSidewalk) {
    for (let i = 0; i < stations.length; i++) {
      if (walkLeftYs[i] < roadYs[i] + curbReveal) walkLeftYs[i] = roadYs[i] + curbReveal;
      if (walkRightYs[i] < roadYs[i] + curbReveal) walkRightYs[i] = roadYs[i] + curbReveal;
    }
    ensureStripClearsTerrain(stations, walkLeftYs, terrain, -halfOuter, -halfRoad, tierLift * 0.75);
    ensureStripClearsTerrain(stations, walkRightYs, terrain, halfRoad, halfOuter, tierLift * 0.75);
  }

  const ptsCL: Array<[number, number, number]> = [];
  const ptsCR: Array<[number, number, number]> = [];
  const ptsWL: Array<[number, number, number]> = [];
  const ptsWR: Array<[number, number, number]> = [];
  const ptsWLB: Array<[number, number, number]> = [];
  const ptsWRB: Array<[number, number, number]> = [];

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const ry = roadYs[i];
    const olx = st.x - st.rx * halfOuter;
    const olz = st.z - st.rz * halfOuter;
    const orx = st.x + st.rx * halfOuter;
    const orz = st.z + st.rz * halfOuter;

    ptsCL.push([st.x - st.rx * halfRoad, ry, st.z - st.rz * halfRoad]);
    ptsCR.push([st.x + st.rx * halfRoad, ry, st.z + st.rz * halfRoad]);
    ptsWL.push([olx, walkLeftYs[i], olz]);
    ptsWR.push([orx, walkRightYs[i], orz]);
    ptsWLB.push([olx, outerGroundLeft[i] - 0.55, olz]);
    ptsWRB.push([orx, outerGroundRight[i] - 0.55, orz]);
  }

  const totalLen = stations[stations.length - 1].dist;

  for (let i = 0; i < stations.length - 1; i++) {
    const st0 = stations[i];
    const st1 = stations[i + 1];
    if (Math.hypot(st1.x - st0.x, st1.z - st0.z) < 0.08) continue;

    const v0 = st0.dist / 6;
    const v1 = st1.dist / 6;
    const ry0 = roadYs[i];
    const ry1 = roadYs[i + 1];

    // Levelled carriageway quad (strictly clears every rendered terrain triangle!)
    targetRoadB.pushUpwardQuad(ptsCL[i], ptsCR[i], ptsCR[i + 1], ptsCL[i + 1], [0, v0], [1, v0], [1, v1], [0, v1], rColor);

    // Sidewalks + inner curb reveal + downhill embankment skirt (only where elevated above flat curb height!)
    if (hasSidewalk) {
      const skirtThresh = tierLift + curbReveal + 0.22;
      const sl0: [number, number, number] = [ptsCL[i][0], walkLeftYs[i], ptsCL[i][2]];
      const sl1: [number, number, number] = [ptsCL[i + 1][0], walkLeftYs[i + 1], ptsCL[i + 1][2]];
      sidewalkB.pushUpwardQuad(ptsWL[i], sl0, sl1, ptsWL[i + 1], [0, v0], [0.35, v0], [0.35, v1], [0, v1], sColor);
      if (!isFlushAlley) {
        sidewalkB.pushQuad(sl0, sl1, ptsCL[i + 1], ptsCL[i], [v0, 1], [v1, 1], [v1, 0], [v0, 0], curbCol);
      }
      if (
        walkLeftYs[i] - outerGroundLeft[i] > skirtThresh ||
        walkLeftYs[i + 1] - outerGroundLeft[i + 1] > skirtThresh
      ) {
        sidewalkB.pushQuad(ptsWL[i + 1], ptsWL[i], ptsWLB[i], ptsWLB[i + 1], [v1, 1], [v0, 1], [v0, 0], [v1, 0], curbCol);
      }

      const sr0: [number, number, number] = [ptsCR[i][0], walkRightYs[i], ptsCR[i][2]];
      const sr1: [number, number, number] = [ptsCR[i + 1][0], walkRightYs[i + 1], ptsCR[i + 1][2]];
      sidewalkB.pushUpwardQuad(sr0, ptsWR[i], ptsWR[i + 1], sr1, [0, v0], [0.35, v0], [0.35, v1], [0, v1], sColor);
      if (!isFlushAlley) {
        sidewalkB.pushQuad(sr1, sr0, ptsCR[i], ptsCR[i + 1], [v1, 1], [v0, 1], [v0, 0], [v1, 0], curbCol);
      }
      if (
        walkRightYs[i] - outerGroundRight[i] > skirtThresh ||
        walkRightYs[i + 1] - outerGroundRight[i + 1] > skirtThresh
      ) {
        sidewalkB.pushQuad(ptsWR[i], ptsWR[i + 1], ptsWRB[i + 1], ptsWRB[i], [v0, 1], [v1, 1], [v1, 0], [v0, 0], curbCol);
      }
    }

    // Dedicated green bike lane strip flanking avenue carriageways (inherits exact levelled roadY!)
    if (hasBike) {
      const bw = 1.1;
      for (const side of [-1, 1]) {
        const inner = side * (halfRoad - bw - 0.15);
        const outer = side * (halfRoad - 0.15);
        const lo = Math.min(inner, outer);
        const hi = Math.max(inner, outer);
        const y0 = ry0 + 0.035;
        const y1 = ry1 + 0.035;
        bikeLaneB.pushUpwardQuad(
          [st0.x + st0.rx * lo, y0, st0.z + st0.rz * lo],
          [st0.x + st0.rx * hi, y0, st0.z + st0.rz * hi],
          [st1.x + st1.rx * hi, y1, st1.z + st1.rz * hi],
          [st1.x + st1.rx * lo, y1, st1.z + st1.rz * lo],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          bikeCol,
        );
      }
    }

    // CS2 Avenue raised planted green median (terminates cleanly before crosswalks!)
    if (
      edge.hasMedian &&
      surface === 'asphalt' &&
      st0.dist > 5.5 &&
      totalLen - st1.dist > 5.5
    ) {
      const mw = Math.min(1.15, halfRoad * 0.17);
      const y0 = ry0 + 0.19;
      const y1 = ry1 + 0.19;
      medianGreenB.pushUpwardQuad(
        [st0.x - st0.rx * mw, y0, st0.z - st0.rz * mw],
        [st0.x + st0.rx * mw, y0, st0.z + st0.rz * mw],
        [st1.x + st1.rx * mw, y1, st1.z + st1.rz * mw],
        [st1.x - st1.rx * mw, y1, st1.z - st1.rz * mw],
        [0, v0],
        [1, v0],
        [1, v1],
        [0, v1],
        medianCol,
      );
      if (Math.floor(st0.dist / 5.5) % 2 === 0) {
        const laneOff = (halfRoad - (hasBike ? 1.2 : 0) + mw) * 0.5;
        for (const sign of [-1, 1]) {
          const lo = sign * laneOff;
          whiteMarkB.pushUpwardQuad(
            [st0.x + st0.rx * (lo - 0.1), ry0 + 0.05, st0.z + st0.rz * (lo - 0.1)],
            [st0.x + st0.rx * (lo + 0.1), ry0 + 0.05, st0.z + st0.rz * (lo + 0.1)],
            [st1.x + st1.rx * (lo + 0.1), ry1 + 0.05, st1.z + st1.rz * (lo + 0.1)],
            [st1.x + st1.rx * (lo - 0.1), ry1 + 0.05, st1.z + st1.rz * (lo - 0.1)],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            whiteCol,
          );
        }
      }
    } else if (surface === 'asphalt' && (edge.tier === 'arterial' || edge.tier === 'collector')) {
      if (edge.tier === 'arterial') {
        for (const off of [-0.22, 0.22]) {
          yellowMarkB.pushUpwardQuad(
            [st0.x + st0.rx * (off - 0.08), ry0 + 0.05, st0.z + st0.rz * (off - 0.08)],
            [st0.x + st0.rx * (off + 0.08), ry0 + 0.05, st0.z + st0.rz * (off + 0.08)],
            [st1.x + st1.rx * (off + 0.08), ry1 + 0.05, st1.z + st1.rz * (off + 0.08)],
            [st1.x + st1.rx * (off - 0.08), ry1 + 0.05, st1.z + st1.rz * (off - 0.08)],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            yellowCol,
          );
        }
      } else if (Math.floor(st0.dist / 5.5) % 2 === 0) {
        whiteMarkB.pushUpwardQuad(
          [st0.x - st0.rx * 0.12, ry0 + 0.05, st0.z - st0.rz * 0.12],
          [st0.x + st0.rx * 0.12, ry0 + 0.05, st0.z + st0.rz * 0.12],
          [st1.x + st1.rx * 0.12, ry1 + 0.05, st1.z + st1.rz * 0.12],
          [st1.x - st1.rx * 0.12, ry1 + 0.05, st1.z - st1.rz * 0.12],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          whiteCol,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// V3.1 Crown-Cleared Filleted Intersections, Curved Curbs, Roundabouts & Arrows
// ---------------------------------------------------------------------------

function appendLaneArrow(
  whiteMarkB: IndexedMeshBuilder,
  terrain: TerrainGrid,
  arrow: LaneArrowData,
  minSurfaceY: number,
  col: THREE.Color,
): void {
  const cos = Math.cos(arrow.angleY);
  const sin = Math.sin(arrow.angleY);

  // Sample max exact terrain across the arrow footprint so it NEVER clips on curved slopes!
  const probeOffsets: Array<[number, number]> = [
    [0, -1.5],
    [0, 0],
    [0, 1.55],
    [-0.6, 0.2],
    [0.6, 0.2],
    [1.35, 0.12],
    [-1.35, 0.12],
  ];
  let yPlane = minSurfaceY;
  for (const [lx, lz] of probeOffsets) {
    const w = transformLocal(lx, 0, lz, arrow.position.x, 0, arrow.position.z, cos, sin);
    const ty = sampleTerrainTriangleElevation(terrain, w[0], w[2]) + 0.32;
    if (ty > yPlane) yPlane = ty;
  }

  const pt = (lx: number, lz: number): [number, number, number] => {
    const w = transformLocal(lx, 0, lz, arrow.position.x, 0, arrow.position.z, cos, sin);
    w[1] = yPlane;
    return w;
  };

  whiteMarkB.pushUpwardQuad(pt(-0.16, -1.5), pt(0.16, -1.5), pt(0.16, 0.55), pt(-0.16, 0.55), [0, 0], [1, 0], [1, 1], [0, 1], col);

  if (arrow.kind === 'straight' || arrow.kind === 'straight_right') {
    whiteMarkB.pushUpwardTri(pt(-0.52, 0.5), pt(0.52, 0.5), pt(0, 1.55), [0, 0], [1, 0], [0.5, 1], col);
  }
  if (arrow.kind === 'left' || arrow.kind === 'right' || arrow.kind === 'straight_right') {
    const dir = arrow.kind === 'left' ? -1 : 1;
    whiteMarkB.pushUpwardQuad(
      pt(0, -0.05),
      pt(dir * 0.78, -0.05),
      pt(dir * 0.78, 0.28),
      pt(0, 0.28),
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      col,
    );
    whiteMarkB.pushUpwardTri(
      pt(dir * 0.68, -0.32),
      pt(dir * 0.68, 0.56),
      pt(dir * 1.35, 0.12),
      [0, 0],
      [1, 0],
      [0.5, 1],
      col,
    );
  }
}

function appendFilletedIntersection(
  inter: IntersectionData,
  surface: RoadSurface,
  terrain: TerrainGrid,
  surfaceBuilders: Record<RoadSurface, IndexedMeshBuilder>,
  sidewalkB: IndexedMeshBuilder,
  medianGreenB: IndexedMeshBuilder,
  whiteMarkB: IndexedMeshBuilder,
): void {
  const targetB = surfaceBuilders[surface];
  const lift = inter.tier === 'avenue' ? 0.26 : inter.tier === 'arterial' ? 0.24 : 0.21;
  const roadCol =
    surface === 'asphalt'
      ? new THREE.Color(ROAD_TIER_COLORS[inter.tier] ?? '#6c727c')
      : surface === 'stone_flag'
        ? new THREE.Color('#c9ccd0')
        : surface === 'cobble'
          ? new THREE.Color('#d2cabd')
          : new THREE.Color('#d4be9e');
  const walkCol = new THREE.Color(SIDEWALK_TIER_COLORS[inter.tier] ?? '#bfb8ac');
  const curbCol = new THREE.Color('#868178');
  const markCol = new THREE.Color('#f2f4f8');
  const islandGrassCol = new THREE.Color('#548e4c');

  // 1. Crown-cleared coplanar `junctionPolygon` (interior 3.2m grid checked against exact terrain triangles!)
  const jPoly = inter.junctionPolygon;
  let crownY = sampleTerrainTriangleElevation(terrain, inter.x, inter.z) + lift;
  if (jPoly && jPoly.length >= 3) {
    const ext = samplePolygonTerrainExtents(terrain, jPoly, 3.2);
    crownY = ext.maxY + lift;

    const contour = jPoly.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pts3: Array<[number, number, number]> = jPoly.map((p) => [p.x, crownY, p.z]);
    for (const [ia, ib, ic] of tris) {
      const a = pts3[ia];
      const b = pts3[ib];
      const c = pts3[ic];
      targetB.pushUpwardTri(a, b, c, [a[0] / 6, a[2] / 6], [b[0] / 6, b[2] / 6], [c[0] / 6, c[2] / 6], roadCol);
    }
  }

  // 2. Sweep continuous 3D curved sidewalks & raised curbs along paired `curbArcs` & `sidewalkArcs`!
  const arcCount = Math.min(inter.curbArcs?.length ?? 0, inter.sidewalkArcs?.length ?? 0);
  for (let a = 0; a < arcCount; a++) {
    const innerArc = inter.curbArcs[a].points;
    const outerArc = inter.sidewalkArcs[a];
    const n = Math.min(innerArc.length, outerArc.length);
    if (n < 2) continue;

    // Sample finely on major avenues/arterials; 3 smooth chords on compact local/alley fillets
    const idxs: number[] = [0];
    if (n > 5 && (inter.tier === 'alley' || inter.tier === 'local')) {
      idxs.push(Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1);
    } else {
      const step = n > 6 ? 2 : 1;
      for (let k = step; k < n - 1; k += step) idxs.push(k);
      if (idxs[idxs.length - 1] !== n - 1) idxs.push(n - 1);
    }

    for (let s = 0; s < idxs.length - 1; s++) {
      const i0 = idxs[s];
      const i1 = idxs[s + 1];
      const c0 = innerArc[i0];
      const c1 = innerArc[i1];
      const o0 = outerArc[i0];
      const o1 = outerArc[i1];

      // Guarantee curved sidewalk quad sits strictly above all 4 corners + diagonal ridge!
      const edgeMax = Math.max(
        maxTerrainTriangleElevationOnSegment(terrain, c0.x, c0.z, o0.x, o0.z, 1.5),
        maxTerrainTriangleElevationOnSegment(terrain, c1.x, c1.z, o1.x, o1.z, 1.5),
        maxTerrainTriangleElevationOnSegment(terrain, o0.x, o0.z, o1.x, o1.z, 1.5),
        maxTerrainTriangleElevationOnSegment(terrain, c0.x, c0.z, o1.x, o1.z, 1.5),
      );
      const swY = Math.max(crownY + 0.13, edgeMax + lift + 0.1);
      const botY = Math.min(crownY - 0.02, sampleTerrainTriangleElevation(terrain, c0.x, c0.z));

      const topC0: [number, number, number] = [c0.x, swY, c0.z];
      const topC1: [number, number, number] = [c1.x, swY, c1.z];
      const topO0: [number, number, number] = [o0.x, swY, o0.z];
      const topO1: [number, number, number] = [o1.x, swY, o1.z];
      const botC0: [number, number, number] = [c0.x, botY, c0.z];
      const botC1: [number, number, number] = [c1.x, botY, c1.z];

      // Curved raised sidewalk deck
      sidewalkB.pushUpwardQuad(topC0, topO0, topO1, topC1, [0, s * 0.35], [0.5, s * 0.35], [0.5, (s + 1) * 0.35], [0, (s + 1) * 0.35], walkCol);
      // Curved vertical granite curb face (+0.15m reveal on major roads & modern streets!)
      if (inter.tier !== 'alley' && !(surface !== 'asphalt' && inter.tier === 'local')) {
        sidewalkB.pushQuad(topC0, topC1, botC1, botC0, [0, 1], [0.5, 1], [0.5, 0], [0, 0], curbCol);
      }
      // Outer downhill curb skirt only when elevated > 0.22m above standard curb height
      const go0 = sampleTerrainTriangleElevation(terrain, o0.x, o0.z);
      const go1 = sampleTerrainTriangleElevation(terrain, o1.x, o1.z);
      const arcSkirtThresh = lift + 0.36;
      if (swY - go0 > arcSkirtThresh || swY - go1 > arcSkirtThresh) {
        sidewalkB.pushQuad(
          topO1,
          topO0,
          [o0.x, go0 - 0.5, o0.z],
          [o1.x, go1 - 0.5, o1.z],
          [0.5, 1],
          [0, 1],
          [0, 0],
          [0.5, 0],
          curbCol,
        );
      }
    }
  }

  // 3. Modern Roundabout Central Landscaped Island + Perimeter Stone Curb Ring!
  if (inter.kind === 'roundabout' && inter.centralIsland && inter.centralIsland.polygon.length >= 6) {
    const poly = inter.centralIsland.polygon;
    const islExt = samplePolygonTerrainExtents(terrain, poly, 3.0);
    const islandTopY = Math.max(crownY + 0.42, islExt.maxY + lift + 0.42);
    const islandBotY = crownY - 0.05;

    const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const topPts: Array<[number, number, number]> = poly.map((p) => [p.x, islandTopY, p.z]);
    const botPts: Array<[number, number, number]> = poly.map((p) => [p.x, islandBotY, p.z]);

    for (const [ia, ib, ic] of tris) {
      medianGreenB.pushUpwardTri(topPts[ia], topPts[ib], topPts[ic], [0, 0], [1, 0], [0.5, 1], islandGrassCol);
    }
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      sidewalkB.pushQuad(topPts[i], topPts[j], botPts[j], botPts[i], [0, 1], [1, 1], [1, 0], [0, 0], curbCol);
    }
  }

  // 4. Rounded Median Noses terminating avenue medians cleanly before crosswalks
  for (const nose of inter.medianNoses ?? []) {
    if (nose.length < 3) continue;
    const noseExt = samplePolygonTerrainExtents(terrain, nose, 2.5);
    const noseY = Math.max(crownY + 0.16, noseExt.maxY + lift + 0.16);
    const contour = nose.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pts: Array<[number, number, number]> = nose.map((p) => [p.x, noseY, p.z]);
    for (const [ia, ib, ic] of tris) {
      sidewalkB.pushUpwardTri(pts[ia], pts[ib], pts[ic], [0, 0], [1, 0], [0.5, 1], walkCol);
    }
  }

  // 5. Recessed White Stop Bars (`stopLines`)
  for (const sl of inter.stopLines ?? []) {
    const dx = sl.end.x - sl.start.x;
    const dz = sl.end.z - sl.start.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const hw = Math.max(0.22, sl.width * 0.5);
    const segMax = Math.max(
      maxTerrainTriangleElevationOnSegment(terrain, sl.start.x - nx * hw, sl.start.z - nz * hw, sl.end.x - nx * hw, sl.end.z - nz * hw, 1.5),
      maxTerrainTriangleElevationOnSegment(terrain, sl.start.x + nx * hw, sl.start.z + nz * hw, sl.end.x + nx * hw, sl.end.z + nz * hw, 1.5),
    );
    const yBar = Math.max(crownY + 0.06, segMax + lift + 0.08);
    whiteMarkB.pushUpwardQuad(
      [sl.start.x - nx * hw, yBar, sl.start.z - nz * hw],
      [sl.start.x + nx * hw, yBar, sl.start.z + nz * hw],
      [sl.end.x + nx * hw, yBar, sl.end.z + nz * hw],
      [sl.end.x - nx * hw, yBar, sl.end.z - nz * hw],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      markCol,
    );
  }

  // 6. Strictly Outside-Fillet Zebra Crosswalks (`crosswalks`)
  for (const cw of inter.crosswalks ?? []) {
    const cos = Math.cos(cw.angleY);
    const sin = Math.sin(cw.angleY);
    const stripePitch = 1.05;
    const stripeW = 0.5;
    const stripeCount = Math.max(3, Math.floor(cw.width / stripePitch));
    const halfSpan = cw.width * 0.5;
    const halfLen = Math.max(1.2, cw.length * 0.5);

    // Compute exact levelled elevation across the crosswalk width so stripes match levelled road deck
    const leftEnd = transformLocal(-halfSpan, 0, 0, cw.center.x, 0, cw.center.z, cos, sin);
    const rightEnd = transformLocal(halfSpan, 0, 0, cw.center.x, 0, cw.center.z, cos, sin);
    const cwMaxTerrain = Math.max(
      maxTerrainTriangleElevationOnSegment(terrain, leftEnd[0], leftEnd[2], rightEnd[0], rightEnd[2], 1.8),
      maxTerrainTriangleElevationOnSegment(
        terrain,
        leftEnd[0] + sin * halfLen,
        leftEnd[2] + cos * halfLen,
        rightEnd[0] + sin * halfLen,
        rightEnd[2] + cos * halfLen,
        1.8,
      ),
      maxTerrainTriangleElevationOnSegment(
        terrain,
        leftEnd[0] - sin * halfLen,
        leftEnd[2] - cos * halfLen,
        rightEnd[0] - sin * halfLen,
        rightEnd[2] - cos * halfLen,
        1.8,
      ),
    );
    const cwY = Math.max(cwMaxTerrain + lift + 0.08, crownY + 0.05);

    for (let s = 0; s < stripeCount; s++) {
      const lx = -halfSpan + (s + 0.5) * (cw.width / stripeCount);
      const p0 = transformLocal(lx - stripeW * 0.5, cwY, -halfLen, cw.center.x, 0, cw.center.z, cos, sin);
      const p1 = transformLocal(lx + stripeW * 0.5, cwY, -halfLen, cw.center.x, 0, cw.center.z, cos, sin);
      const p2 = transformLocal(lx + stripeW * 0.5, cwY, halfLen, cw.center.x, 0, cw.center.z, cos, sin);
      const p3 = transformLocal(lx - stripeW * 0.5, cwY, halfLen, cw.center.x, 0, cw.center.z, cos, sin);
      whiteMarkB.pushUpwardQuad(p0, p1, p2, p3, [0, 0], [1, 0], [1, 1], [0, 1], markCol);
    }
  }

  // 7. Painted Lane Turn Arrows (`laneArrows`)
  for (const arrow of inter.laneArrows ?? []) {
    appendLaneArrow(whiteMarkB, terrain, arrow, crownY + 0.05, markCol);
  }
}

// ---------------------------------------------------------------------------
// V3.1 Zero-Clip Terraced Parcel Hardscapes (Aprons, Driveways, Parking Bays, Hedges)
// ---------------------------------------------------------------------------

function appendParcelHardscapes(
  hardscapes: ReadonlyArray<ParcelHardscape>,
  terrain: TerrainGrid,
  stoneB: IndexedMeshBuilder,
  asphaltB: IndexedMeshBuilder,
  hedgeB: IndexedMeshBuilder,
  whiteMarkB: IndexedMeshBuilder,
): void {
  const cConcrete = new THREE.Color('#c8c4bc');
  const cPlaza = new THREE.Color('#d4ccc0');
  const cCourtyard = new THREE.Color('#bab7b0');
  const cParking = new THREE.Color('#5c616a');
  const cDriveway = new THREE.Color('#70757e');
  const cSkirt = new THREE.Color('#9a968e');
  const cHedge = new THREE.Color('#3f6e3c');
  const cStripe = new THREE.Color('#eaedf2');

  /**
   * Emits a crisp terraced architectural hardscape pad guaranteed to clear ALL interior
   * terrain mesh triangles (`>= maxInteriorY + lift`) with automatic concrete retaining
   * edge skirts wherever the pad rises `> 0.22 m` above downhill terrain!
   */
  const emitTerracedPad = (
    builder: IndexedMeshBuilder,
    poly: ReadonlyArray<Vec2>,
    lift: number,
    col: THREE.Color,
    uvScale: number,
  ): number => {
    if (poly.length < 3) return terrain.waterLevel;
    const ext = samplePolygonTerrainExtents(terrain, poly, 3.0);
    // Skip sprawling flat aprons on extreme cliffside lots (> 3.2m relief across a single lot)
    if (ext.maxY - ext.minY > 3.2) return ext.maxY + lift;

    const padY = ext.maxY + lift;
    const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pts: Array<[number, number, number]> = poly.map((p) => [p.x, padY, p.z]);
    for (const [ia, ib, ic] of tris) {
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      builder.pushUpwardTri(
        a,
        b,
        c,
        [a[0] / uvScale, a[2] / uvScale],
        [b[0] / uvScale, b[2] / uvScale],
        [c[0] / uvScale, c[2] / uvScale],
        col,
      );
    }

    // Perimeter retaining curb skirt only where downhill terrace rises > 0.26m above natural ground
    const hsSkirtThresh = lift + 0.24;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ga = sampleTerrainTriangleElevation(terrain, a.x, a.z);
      const gb = sampleTerrainTriangleElevation(terrain, b.x, b.z);
      if (padY - ga > hsSkirtThresh || padY - gb > hsSkirtThresh) {
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 0.1) continue;
        builder.pushQuad(
          [a.x, padY, a.z],
          [b.x, padY, b.z],
          [b.x, gb - 0.35, b.z],
          [a.x, ga - 0.35, a.z],
          [0, 1],
          [len / uvScale, 1],
          [len / uvScale, 0],
          [0, 0],
          cSkirt,
        );
      }
    }

    return padY;
  };

  for (const hs of hardscapes) {
    let padY = sampleTerrainTriangleElevation(terrain, hs.polygon[0]?.x ?? 0, hs.polygon[0]?.z ?? 0) + 0.15;

    if (hs.surface === 'asphalt_parking') {
      padY = emitTerracedPad(asphaltB, hs.polygon, 0.14, cParking, 7);
    } else if (hs.surface === 'courtyard_stone') {
      padY = emitTerracedPad(stoneB, hs.polygon, 0.14, cCourtyard, 6);
    } else if (hs.surface === 'plaza_paving') {
      padY = emitTerracedPad(stoneB, hs.polygon, 0.15, cPlaza, 6);
    } else if (hs.surface === 'concrete_apron') {
      padY = emitTerracedPad(stoneB, hs.polygon, 0.14, cConcrete, 7);
    }

    // Curb-cut driveway apron linking lot cleanly to street
    if (hs.driveway && hs.driveway.length >= 3) {
      emitTerracedPad(asphaltB, hs.driveway, 0.18, cDriveway, 6);
    }

    // Painted white parking bay divider lines sitting flush atop the terraced asphalt pad
    for (const bay of hs.parkingBays ?? []) {
      const cos = Math.cos(bay.rotationY);
      const sin = Math.sin(bay.rotationY);
      const hw = bay.width * 0.5;
      const hd = bay.depth * 0.5;

      let bayY = padY + 0.05;
      for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, 0]] as const) {
        const w = transformLocal(lx, 0, lz, bay.center.x, 0, bay.center.z, cos, sin);
        const ty = sampleTerrainTriangleElevation(terrain, w[0], w[2]) + 0.2;
        if (ty > bayY) bayY = ty;
      }

      const pt = (lx: number, lz: number): [number, number, number] => {
        const w = transformLocal(lx, 0, lz, bay.center.x, 0, bay.center.z, cos, sin);
        w[1] = bayY;
        return w;
      };
      for (const side of [-hw, hw]) {
        whiteMarkB.pushUpwardQuad(
          pt(side - 0.06, -hd),
          pt(side + 0.06, -hd),
          pt(side + 0.06, hd),
          pt(side - 0.06, hd),
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          cStripe,
        );
      }
      whiteMarkB.pushUpwardQuad(
        pt(-hw, -hd - 0.06),
        pt(hw, -hd - 0.06),
        pt(hw, -hd + 0.08),
        pt(-hw, -hd + 0.08),
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        cStripe,
      );
    }

    // Low sculpted perimeter hedges framing residential & civic hardscapes
    for (const [a, b] of hs.hedgeSegments ?? []) {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.8) continue;
      const cx = (a.x + b.x) * 0.5;
      const cz = (a.z + b.z) * 0.5;
      const baseY = Math.max(
        sampleTerrainTriangleElevation(terrain, a.x, a.z),
        sampleTerrainTriangleElevation(terrain, cx, cz),
        sampleTerrainTriangleElevation(terrain, b.x, b.z),
      );
      const rotY = Math.atan2(dx, dz);
      hedgeB.pushBox(cx, baseY - 0.08, cz, 0.72, 0.92, len, rotY, cHedge, { skipBottom: true });
    }
  }
}

// ---------------------------------------------------------------------------
// V4 Savannah / Cerdà Landscaped Pocket-Park Squares (Zero Terrain Clipping)
// ---------------------------------------------------------------------------

function appendPocketParkSquares(
  blocks: ReadonlyArray<CityBlock>,
  terrain: TerrainGrid,
  stoneB: IndexedMeshBuilder,
  hedgeB: IndexedMeshBuilder,
): void {
  const cWalk = new THREE.Color('#dad2c3');
  const cSkirt = new THREE.Color('#9a968e');
  const cHedge = new THREE.Color('#3b6e39');

  for (const blk of blocks) {
    const cx = blk.centroid.x;
    const cz = blk.centroid.z;
    const bb = boundsOf(blk.polygon);
    const rx = Math.min(8.5, Math.max(3.6, (bb.maxX - bb.minX) * 0.24));
    const rz = Math.min(8.5, Math.max(3.6, (bb.maxZ - bb.minZ) * 0.24));
    const r = Math.min(rx, rz);

    // Build an 8-sided landscaped stone plaza medallion in the heart of the pocket square
    const sides = 8;
    const ring: Vec2[] = [];
    let insideAll = true;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + Math.PI / 8;
      const px = cx + Math.cos(a) * r;
      const pz = cz + Math.sin(a) * r;
      if (!pointInPolygon(blk.polygon, px, pz, -0.5)) {
        insideAll = false;
        break;
      }
      ring.push(v(px, pz));
    }
    if (!insideAll || ring.length < 6) continue;

    const ext = samplePolygonTerrainExtents(terrain, ring, 2.5);
    if (ext.maxY - ext.minY > 2.2) continue;
    const padY = ext.maxY + 0.16;

    const centerPt: [number, number, number] = [cx, padY, cz];
    for (let i = 0; i < sides; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % sides];
      stoneB.pushUpwardTri(
        centerPt,
        [a.x, padY, a.z],
        [b.x, padY, b.z],
        [cx / 6, cz / 6],
        [a.x / 6, a.z / 6],
        [b.x / 6, b.z / 6],
        cWalk,
      );
      const ga = sampleTerrainTriangleElevation(terrain, a.x, a.z);
      const gb = sampleTerrainTriangleElevation(terrain, b.x, b.z);
      if (padY - ga > 0.36 || padY - gb > 0.36) {
        stoneB.pushQuad(
          [a.x, padY, a.z],
          [b.x, padY, b.z],
          [b.x, gb - 0.3, b.z],
          [a.x, ga - 0.3, a.z],
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
          cSkirt,
        );
      }
    }

    // 2 opposing decorative garden hedge planters framing the central medallion (lean GLB budget)
    const hDist = r * 1.16;
    for (let q = 0; q < 2; q++) {
      const ang = q * Math.PI + Math.PI * 0.25;
      const hx = cx + Math.cos(ang) * hDist;
      const hz = cz + Math.sin(ang) * hDist;
      if (!pointInPolygon(blk.polygon, hx, hz, -0.8)) continue;
      const hy = sampleTerrainTriangleElevation(terrain, hx, hz);
      hedgeB.pushBox(hx, hy - 0.08, hz, 0.75, 0.78, Math.min(3.2, r * 0.62), ang, cHedge, {
        skipBottom: true,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Terrain-Draped Urban Plazas (Zero Concrete Bunkers, <= 15,000 m²)
// ---------------------------------------------------------------------------

function subdividePerimeter(poly: ReadonlyArray<Vec2>, maxSeg = 4.5): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < 0.05) continue;
    const steps = Math.max(1, Math.ceil(d / maxSeg));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push(v(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
    }
  }
  return out;
}

function isStarShapedAround(poly: ReadonlyArray<Vec2>, center: Vec2): boolean {
  if (!pointInPolygon(poly, center.x, center.z, -0.05)) return false;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    for (let j = 0; j < poly.length; j++) {
      const jNext = (j + 1) % poly.length;
      if (j === i || jNext === i) continue;
      if (segmentsProperlyIntersect(center, p, poly[j], poly[jNext])) return false;
    }
  }
  return true;
}

function buildDrapedPlazaGeometry(
  parcel: CityParcel,
  terrain: TerrainGrid,
): THREE.BufferGeometry | null {
  const rawPoly = parcel.polygon;
  if (rawPoly.length < 3) return null;
  const perimeter = subdividePerimeter(rawPoly, 4.5);
  if (perimeter.length < 3) return null;

  const lift = 0.24;
  const curbDepth = 0.9;
  const sampleTop = (x: number, z: number): [number, number, number] => [
    x,
    sampleTerrainTriangleElevation(terrain, x, z) + lift,
    z,
  ];

  const builder = new IndexedMeshBuilder();

  if (isStarShapedAround(rawPoly, parcel.centroid)) {
    const c = parcel.centroid;
    const cPt = sampleTop(c.x, c.z);
    const fracs = [0.35, 0.7, 1.0];
    const rings = fracs.map((f) =>
      perimeter.map((pt) => sampleTop(c.x + (pt.x - c.x) * f, c.z + (pt.z - c.z) * f)),
    );
    const n = perimeter.length;
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const pA = rings[0][i];
      const pB = rings[0][next];
      builder.pushUpwardTri(cPt, pA, pB, [cPt[0] / 7, cPt[2] / 7], [pA[0] / 7, pA[2] / 7], [pB[0] / 7, pB[2] / 7]);
      for (let r = 0; r < rings.length - 1; r++) {
        const a0 = rings[r][i];
        const a1 = rings[r][next];
        const b0 = rings[r + 1][i];
        const b1 = rings[r + 1][next];
        builder.pushUpwardQuad(a0, b0, b1, a1, [a0[0] / 7, a0[2] / 7], [b0[0] / 7, b0[2] / 7], [b1[0] / 7, b1[2] / 7], [a1[0] / 7, a1[2] / 7]);
      }
    }
  } else {
    const ext = samplePolygonTerrainExtents(terrain, rawPoly, 3.2);
    const flatY = ext.maxY + lift;
    const contour = perimeter.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const elevated: Array<[number, number, number]> = perimeter.map((p) => [p.x, flatY, p.z]);
    for (const [ia, ib, ic] of tris) {
      const a = elevated[ia];
      const b = elevated[ib];
      const c = elevated[ic];
      builder.pushUpwardTri(a, b, c, [a[0] / 7, a[2] / 7], [b[0] / 7, b[2] / 7], [c[0] / 7, c[2] / 7]);
    }
  }

  for (let i = 0; i < perimeter.length; i++) {
    const a = perimeter[i];
    const b = perimeter[(i + 1) % perimeter.length];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 0.08) continue;
    const ya = sampleTerrainTriangleElevation(terrain, a.x, a.z) + lift;
    const yb = sampleTerrainTriangleElevation(terrain, b.x, b.z) + lift;
    builder.pushQuad(
      [a.x, ya, a.z],
      [b.x, yb, b.z],
      [b.x, yb - curbDepth, b.z],
      [a.x, ya - curbDepth, a.z],
      [0, 1],
      [segLen / 6, 1],
      [segLen / 6, 0],
      [0, 0],
    );
  }

  return builder.finalize();
}

export function buildAllRoadsAndPlazas(scene: CityScene): RoadsAndPlazasGeometries {
  const { terrain, roadEdges, intersections, parcels, parcelHardscapes } = scene;

  const asphaltB = new IndexedMeshBuilder({ withColor: true });
  const stoneFlagB = new IndexedMeshBuilder({ withColor: true });
  const cobbleB = new IndexedMeshBuilder({ withColor: true });
  const boardwalkB = new IndexedMeshBuilder({ withColor: true });
  const sidewalkB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const viaductStructB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const lRailSteelB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const lStationCanopyB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const lStationGlowB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const medianGreenB = new IndexedMeshBuilder({ withColor: true, withUv: false });
  const bikeLaneB = new IndexedMeshBuilder({ withColor: true, withUv: false });
  const whiteMarkB = new IndexedMeshBuilder({ withColor: true, withUv: false });
  const yellowMarkB = new IndexedMeshBuilder({ withColor: true, withUv: false });
  const hardscapeStoneB = new IndexedMeshBuilder({ withColor: true });
  const hardscapeAsphaltB = new IndexedMeshBuilder({ withColor: true });
  const hardscapeHedgeB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });

  const surfaceBuilders: Record<RoadSurface, IndexedMeshBuilder> = {
    asphalt: asphaltB,
    stone_flag: stoneFlagB,
    cobble: cobbleB,
    boardwalk: boardwalkB,
  };

  // Track dominant road surface per node id so filleted `junctionPolygon` matches its incident streets
  const nodeSurface = new Map<string, { width: number; surface: RoadSurface }>();

  for (const edge of roadEdges) {
    if (edge.tier === 'elevated_rail') {
      appendElevatedRailLoop(edge, terrain, intersections ?? [], lRailSteelB);
      continue;
    }
    if (edge.tier === 'expressway' || edge.tier === 'ramp' || edge.elevated) {
      appendElevatedViaductOrRamp(edge, terrain, asphaltB, viaductStructB, whiteMarkB, yellowMarkB);
      continue;
    }
    if (edge.isBridge || edge.layer >= 1) continue;

    const surf = resolveRoadSurface(edge);
    for (const nid of [edge.from, edge.to]) {
      const prev = nodeSurface.get(nid);
      if (!prev || edge.width > prev.width) {
        nodeSurface.set(nid, { width: edge.width, surface: surf });
      }
    }

    appendGroundRoad(
      edge,
      terrain,
      surfaceBuilders,
      sidewalkB,
      medianGreenB,
      bikeLaneB,
      whiteMarkB,
      yellowMarkB,
    );
  }

  // Seamless crown-cleared filleted intersections (ZERO circular stamp discs, ZERO terrain clipping!)
  const defaultAncient = Boolean(scene.spec.geography.fortifications?.enabled);
  for (const inter of intersections ?? []) {
    const rawNodeId = inter.id.replace(/^ix\./, '');
    const inferredSurf =
      nodeSurface.get(rawNodeId)?.surface ?? (defaultAncient ? 'stone_flag' : 'asphalt');
    appendFilletedIntersection(
      inter,
      inferredSurf,
      terrain,
      surfaceBuilders,
      sidewalkB,
      medianGreenB,
      whiteMarkB,
    );
  }

  // Zero-clip terraced parcel hardscapes (aprons, driveways, painted parking bays, hedges)
  if (parcelHardscapes && parcelHardscapes.length > 0) {
    appendParcelHardscapes(
      parcelHardscapes,
      terrain,
      hardscapeStoneB,
      hardscapeAsphaltB,
      hardscapeHedgeB,
      whiteMarkB,
    );
  }

  // Elevated Chicago CTA "L" Transit Stations
  if (scene.transitStations && scene.transitStations.length > 0) {
    appendTransitStations(scene.transitStations, terrain, lStationCanopyB, lStationGlowB);
  }

  // Zero-clip Savannah/Cerdà landscaped pocket-park squares (paved central medallion + perimeter hedges)
  const pocketBlocks = scene.blocks.filter(
    (b) => b.isPocketPark && b.polygon.length >= 3 && b.area >= 120 && b.area <= 9000,
  );
  if (pocketBlocks.length > 0) {
    appendPocketParkSquares(pocketBlocks, terrain, hardscapeStoneB, hardscapeHedgeB);
  }

  // Clickable draped stone plazas & landmark forecourts
  const plazaMeshes: PlazaMeshEntry[] = [];
  for (const parcel of parcels) {
    if (parcel.landUse !== 'plaza' && parcel.landUse !== 'landmark') continue;
    if (parcel.area < 40 || parcel.area > 15_000) continue;
    const geo = buildDrapedPlazaGeometry(parcel, terrain);
    if (geo) plazaMeshes.push({ parcel, geo });
  }

  return {
    asphaltGeo: asphaltB.finalize(),
    stoneFlagGeo: stoneFlagB.finalize(),
    cobbleGeo: cobbleB.finalize(),
    boardwalkGeo: boardwalkB.finalize(),
    sidewalkGeo: sidewalkB.finalize(),
    viaductStructGeo: viaductStructB.finalize(),
    lRailSteelGeo: lRailSteelB.finalize(),
    lStationCanopyGeo: lStationCanopyB.finalize(),
    lStationGlowGeo: lStationGlowB.finalize(),
    medianGreenGeo: medianGreenB.finalize(),
    bikeLaneGeo: bikeLaneB.finalize(),
    markingsWhiteGeo: whiteMarkB.finalize(),
    markingsYellowGeo: yellowMarkB.finalize(),
    hardscapeStoneGeo: hardscapeStoneB.finalize(),
    hardscapeAsphaltGeo: hardscapeAsphaltB.finalize(),
    hardscapeHedgeGeo: hardscapeHedgeB.finalize(),
    plazaMeshes,
  };
}
