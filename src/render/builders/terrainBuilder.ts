/**
 * Pure Three.js Builders for Eroded 2.5D Terrain (Elevation + Slope + Moisture + Sediment),
 * Diorama Skirt, Sandy Beaches, Granite Seawalls, Marina Yacht Piers, River Embankments,
 * Unified Water Meshes (Portable PBR & XY Planar Reflector), and 3D Arched Bridges.
 */
import * as THREE from 'three';
import { clamp, hash32 } from '../../core/rng';
import { boundsOf, pointInPolygon, type Bounds, type Vec2 } from '../../core/geom/polygon';
import {
  sampleTerrainElevation,
  sampleTerrainSlope,
  sampleTerrainTriangleElevation,
  type BridgeSegment,
  type CityBlock,
  type CityScene,
  type CoastData,
  type FountainFeature,
  type RetainingWallSegment,
  type RiverMeshData,
  type RiverwalkSegment,
  type TerrainGrid,
} from '../../core/schema/scene';
import { IndexedMeshBuilder, sanitizeNormals, transformLocal } from './geomUtil';

export interface TerrainAndHydroGeometries {
  terrainGeo: THREE.BufferGeometry;
  skirtGeo: THREE.BufferGeometry;
  beachGeo: THREE.BufferGeometry | null;
  seawallGeo: THREE.BufferGeometry | null;
  pierDeckGeo: THREE.BufferGeometry | null;
  pierPilingGeo: THREE.BufferGeometry | null;
  embankmentGeo: THREE.BufferGeometry | null;
  riverwalkDeckGeo: THREE.BufferGeometry | null;
  riverwalkWallGeo: THREE.BufferGeometry | null;
  riverwalkRailGeo: THREE.BufferGeometry | null;
  portableWaterGeo: THREE.BufferGeometry | null;
  reflectorWaterGeo: THREE.BufferGeometry | null;
  bridgeRoadGeo: THREE.BufferGeometry | null;
  bridgeStructGeo: THREE.BufferGeometry | null;
  bridgeMarkGeo: THREE.BufferGeometry | null;
  basculeSteelGeo: THREE.BufferGeometry | null;
  basculeHouseGeo: THREE.BufferGeometry | null;
  basculeRoofGeo: THREE.BufferGeometry | null;
  stoneBridgeBodyGeo: THREE.BufferGeometry | null;
  stoneBridgeDeckGeo: THREE.BufferGeometry | null;
  fountainStoneGeo: THREE.BufferGeometry | null;
  fountainWaterGeo: THREE.BufferGeometry | null;
  retainingConcreteGeo: THREE.BufferGeometry | null;
  retainingStoneGeo: THREE.BufferGeometry | null;
}

/**
 * Bakes a compact 128x128 world-aligned depth & shoreline DataTexture from `scene.terrain`:
 * - R = normalized water depth `clamp((waterLevel - elev) / 8.0, 0, 1)`
 * - G = normalized land elevation above water `clamp((elev - waterLevel) / 8.0, 0, 1)`
 * - B = normalized local slope
 * Sampled by `WaterMesh.tsx` for shallow sandy coastal translucency & animated surf foam!
 */
export function buildTerrainDepthTexture(terrain: TerrainGrid): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  const half = terrain.size * 0.5;

  for (let iz = 0; iz < S; iz++) {
    const z = -half + (iz / (S - 1)) * terrain.size;
    for (let ix = 0; ix < S; ix++) {
      const x = -half + (ix / (S - 1)) * terrain.size;
      const elev = sampleTerrainElevation(terrain, x, z);
      const slope = sampleTerrainSlope(terrain, x, z);
      const depthNorm = clamp((terrain.waterLevel - elev) / 8.0, 0, 1);
      const landNorm = clamp((elev - terrain.waterLevel) / 8.0, 0, 1);

      const p4 = (iz * S + ix) * 4;
      data[p4] = Math.round(depthNorm * 255);
      data[p4 + 1] = Math.round(landNorm * 255);
      data[p4 + 2] = Math.round(clamp(slope, 0, 1) * 255);
      data[p4 + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(
    data as unknown as BufferSource,
    S,
    S,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function lerpColor(a: THREE.Color, b: THREE.Color, t: number, out: THREE.Color): THREE.Color {
  const k = clamp(t, 0, 1);
  out.setRGB(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k);
  return out;
}

/**
 * Builds the 97x97 eroded 2.5D terrain BufferGeometry colored by elevation, slope,
 * hydraulic moisture, alluvial sediment, sandy beaches, parks, and urban pads.
 */
export function buildTerrainGeometry(scene: CityScene): THREE.BufferGeometry {
  const { terrain, blocks, spec, coast } = scene;
  const res = terrain.resolution;
  const half = terrain.size / 2;
  const step = terrain.size / Math.max(1, res - 1);
  const vertCount = res * res;

  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const blockEntries: Array<{ block: CityBlock; bounds: Bounds }> = blocks
    .filter((b) => b.polygon.length >= 3)
    .map((block) => ({ block, bounds: boundsOf(block.polygon) }));

  const beachPolys =
    coast?.enabled && coast.beachStrip.length > 0
      ? coast.beachStrip.map((poly) => ({ poly, bounds: boundsOf(poly) }))
      : [];

  // Rich naturalistic CS2 biome palette
  const cSeabedDeep = new THREE.Color('#234150');
  const cSeabedShallow = new THREE.Color('#4a7074');
  const cGoldenSand = new THREE.Color('#dfd0a8');
  const cRiverSand = new THREE.Color('#bfb192');
  const cLushValley = new THREE.Color('#5b884b');
  const cMeadowGreen = new THREE.Color('#6f9256');
  const cHillOlive = new THREE.Color('#597948');
  const cForestMoss = new THREE.Color('#466741');
  const cSedimentSoil = new THREE.Color('#978c73');
  const cCliffGranite = new THREE.Color('#7f7a72');
  const cHighRock = new THREE.Color('#8c887f');
  const cParkLawn = new THREE.Color('#56954f');
  const cWaterfrontGrass = new THREE.Color('#659c5b');
  const cUrbanBase = new THREE.Color('#908d84');
  const cDowntownStone = new THREE.Color('#6b7078');
  const cChicagoBank = new THREE.Color('#7a7f84');
  const cAncientEarth = new THREE.Color('#9a9382');

  const isAncient = Boolean(spec.geography.fortifications?.enabled);
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const parkDistrictPolys = isChicagoLoop
    ? spec.districts
        .filter((d) => d.style === 'waterfront_park' && d.polygon && d.polygon.length >= 3)
        .map((d) => ({
          poly: d.polygon!.map(([px, pz]) => ({ x: px, z: pz })),
          bounds: boundsOf(d.polygon!.map(([px, pz]) => ({ x: px, z: pz }))),
        }))
    : [];
  const tmp = new THREE.Color();
  const tmp2 = new THREE.Color();
  const elevRange = Math.max(1, terrain.maxElevation - terrain.waterLevel);

  for (let iz = 0; iz < res; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix < res; ix++) {
      const x = -half + ix * step;
      const idx = iz * res + ix;
      const y = terrain.elevations[idx] ?? 0;
      const slope = terrain.slopes[idx] ?? 0;
      const moisture = terrain.moisture?.[idx] ?? 0.35;
      const sediment = terrain.sediment?.[idx] ?? 0.15;

      const p3 = idx * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = z;

      const p2 = idx * 2;
      uvs[p2] = (ix / Math.max(1, res - 1)) * 12;
      uvs[p2 + 1] = (iz / Math.max(1, res - 1)) * 12;

      const aboveWater = y - terrain.waterLevel;
      const hNorm = clamp(aboveWater / elevRange, 0, 1);

      if (aboveWater <= 0.15) {
        const depthT = clamp(-aboveWater / 8.5, 0, 1);
        lerpColor(cSeabedShallow, cSeabedDeep, depthT, tmp);
      } else if (isChicagoLoop) {
        // 100% grounded metropolitan stone plain — lush emerald grass ONLY inside Grant Park & pocket squares!
        if (aboveWater < 2.1) {
          lerpColor(cChicagoBank, cDowntownStone, (aboveWater - 0.15) / 1.95, tmp);
        } else {
          tmp.copy(cDowntownStone);
        }
        for (const pd of parkDistrictPolys) {
          const b = pd.bounds;
          if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
          if (pointInPolygon(pd.poly, x, z, 0.5)) {
            lerpColor(tmp, cParkLawn, 0.88, tmp);
            break;
          }
        }
      } else if (aboveWater < 2.2) {
        const sandCol = coast?.enabled ? cGoldenSand : cRiverSand;
        lerpColor(sandCol, cMeadowGreen, (aboveWater - 0.15) / 2.05, tmp);
      } else if (hNorm < 0.48) {
        lerpColor(cMeadowGreen, cHillOlive, hNorm / 0.48, tmp);
      } else {
        lerpColor(cHillOlive, cHighRock, (hNorm - 0.48) / 0.52 * 0.65, tmp);
      }

      // Hydraulic erosion moisture -> lush emerald drainage valleys & wooded hollows (non-Loop cities)
      if (!isChicagoLoop && aboveWater > 1.2 && moisture > 0.32) {
        const mMix = clamp((moisture - 0.32) * 0.72, 0, 0.58);
        lerpColor(tmp, hNorm > 0.35 ? cForestMoss : cLushValley, mMix, tmp2);
        tmp.copy(tmp2);
      }

      // Alluvial sediment deposition along gullies & valley fans
      if (!isChicagoLoop && aboveWater > 0.8 && sediment > 0.35) {
        const sMix = clamp((sediment - 0.35) * 0.45, 0, 0.35);
        lerpColor(tmp, cSedimentSoil, sMix, tmp2);
        tmp.copy(tmp2);
      }

      // Sandy beach strips (bright warm coastal sand)
      if (aboveWater > -0.6 && aboveWater < 4.5 && beachPolys.length > 0) {
        for (const bp of beachPolys) {
          const b = bp.bounds;
          if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
          if (pointInPolygon(bp.poly, x, z, 1.0)) {
            lerpColor(tmp, cGoldenSand, 0.85, tmp2);
            tmp.copy(tmp2);
            break;
          }
        }
      }

      // Urban blocks & parks
      if (aboveWater > 0.65) {
        for (let b = 0; b < blockEntries.length; b++) {
          const entry = blockEntries[b];
          const bb = entry.bounds;
          if (x < bb.minX || x > bb.maxX || z < bb.minZ || z > bb.maxZ) continue;
          if (pointInPolygon(entry.block.polygon, x, z, 0.5)) {
            if (entry.block.isParkBlock || entry.block.isPocketPark) {
              lerpColor(tmp, cParkLawn, isChicagoLoop ? 0.88 : 0.72, tmp);
            } else if (entry.block.isUrbanGround) {
              lerpColor(tmp, cDowntownStone, 0.94, tmp);
            } else if (entry.block.isWaterfront) {
              lerpColor(tmp, cWaterfrontGrass, 0.46, tmp);
            } else {
              lerpColor(tmp, isAncient ? cAncientEarth : cUrbanBase, 0.56, tmp);
            }
            break;
          }
        }
      }

      // Steep rocky granite cliffs exposed by erosion
      if (!isChicagoLoop && slope > 0.27) {
        const rockMix = clamp((slope - 0.27) / 0.34, 0, 0.88);
        lerpColor(tmp, cCliffGranite, rockMix, tmp2);
        tmp.copy(tmp2);
      }

      const grain = (hash32([spec.seed, 'tcol2', ix, iz]) / 0x1_0000_0000 - 0.5) * 0.045;
      colors[p3] = clamp(tmp.r + grain, 0.04, 0.98);
      colors[p3 + 1] = clamp(tmp.g + grain * 0.96, 0.04, 0.98);
      colors[p3 + 2] = clamp(tmp.b + grain * 0.88, 0.04, 0.98);
    }
  }

  const quadCount = (res - 1) * (res - 1);
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let iz = 0; iz < res - 1; iz++) {
    for (let ix = 0; ix < res - 1; ix++) {
      const a = iz * res + ix;
      const b = a + 1;
      const c = (iz + 1) * res + ix;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  geo.setAttribute('uv', uvAttr);
  geo.setAttribute('uv2', uvAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  sanitizeNormals(geo);
  return geo;
}

export function buildTerrainSkirtGeometry(terrain: TerrainGrid): THREE.BufferGeometry {
  const res = terrain.resolution;
  const half = terrain.size / 2;
  const step = terrain.size / Math.max(1, res - 1);
  const bottomY = Math.min(terrain.minElevation, terrain.waterLevel) - 16;

  const b = new IndexedMeshBuilder({ explicitNormals: true });

  for (let ix = 0; ix < res - 1; ix++) {
    const x0 = -half + ix * step;
    const x1 = x0 + step;
    const y0 = terrain.elevations[ix] ?? 0;
    const y1 = terrain.elevations[ix + 1] ?? 0;
    b.pushQuad([x1, y1, -half], [x0, y0, -half], [x0, bottomY, -half], [x1, bottomY, -half], [0, 1], [1, 1], [1, 0], [0, 0]);
  }
  for (let ix = 0; ix < res - 1; ix++) {
    const x0 = -half + ix * step;
    const x1 = x0 + step;
    const y0 = terrain.elevations[(res - 1) * res + ix] ?? 0;
    const y1 = terrain.elevations[(res - 1) * res + ix + 1] ?? 0;
    b.pushQuad([x0, y0, half], [x1, y1, half], [x1, bottomY, half], [x0, bottomY, half], [0, 1], [1, 1], [1, 0], [0, 0]);
  }
  for (let iz = 0; iz < res - 1; iz++) {
    const z0 = -half + iz * step;
    const z1 = z0 + step;
    const y0 = terrain.elevations[iz * res] ?? 0;
    const y1 = terrain.elevations[(iz + 1) * res] ?? 0;
    b.pushQuad([-half, y0, z0], [-half, y1, z1], [-half, bottomY, z1], [-half, bottomY, z0], [0, 1], [1, 1], [1, 0], [0, 0]);
  }
  for (let iz = 0; iz < res - 1; iz++) {
    const z0 = -half + iz * step;
    const z1 = z0 + step;
    const y0 = terrain.elevations[iz * res + (res - 1)] ?? 0;
    const y1 = terrain.elevations[(iz + 1) * res + (res - 1)] ?? 0;
    b.pushQuad([half, y1, z1], [half, y0, z0], [half, bottomY, z0], [half, bottomY, z1], [0, 1], [1, 1], [1, 0], [0, 0]);
  }
  // Bottom cap
  b.pushQuad([-half, bottomY, -half], [half, bottomY, -half], [half, bottomY, half], [-half, bottomY, half], [0, 0], [1, 0], [1, 1], [0, 1]);

  return b.finalize()!;
}

// ---------------------------------------------------------------------------
// Coast: Sandy Beaches, Granite Seawalls & Marina Yacht Piers
// ---------------------------------------------------------------------------

function buildCoastBeachGeometry(terrain: TerrainGrid, coast?: CoastData): THREE.BufferGeometry | null {
  if (!coast?.enabled || coast.beachStrip.length === 0) return null;
  const builder = new IndexedMeshBuilder();
  const half = terrain.size / 2 - 0.2;

  for (const poly of coast.beachStrip) {
    if (poly.length < 3) continue;
    const clamped = poly.map((p) => ({ x: clamp(p.x, -half, half), z: clamp(p.z, -half, half) }));
    const contour = clamped.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [ia, ib, ic] of tris) {
      const a = clamped[ia];
      const b = clamped[ib];
      const c = clamped[ic];
      const ya = Math.max(coast.waterLevel - 0.05, sampleTerrainElevation(terrain, a.x, a.z) + 0.14);
      const yb = Math.max(coast.waterLevel - 0.05, sampleTerrainElevation(terrain, b.x, b.z) + 0.14);
      const yc = Math.max(coast.waterLevel - 0.05, sampleTerrainElevation(terrain, c.x, c.z) + 0.14);
      builder.pushUpwardTri([a.x, ya, a.z], [b.x, yb, b.z], [c.x, yc, c.z], [a.x / 10, a.z / 10], [b.x / 10, b.z / 10], [c.x / 10, c.z / 10]);
    }
  }
  return builder.finalize();
}

function buildSeawallGeometry(terrain: TerrainGrid, coast?: CoastData): THREE.BufferGeometry | null {
  if (!coast?.enabled || coast.seawallPolylines.length === 0) return null;
  const builder = new IndexedMeshBuilder({ explicitNormals: true });
  const half = terrain.size / 2 - 0.2;
  const wallHalfW = 1.4;

  for (const line of coast.seawallPolylines) {
    if (line.length < 2) continue;
    let accum = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const ax = clamp(a.x, -half, half);
      const az = clamp(a.z, -half, half);
      const bx = clamp(b.x, -half, half);
      const bz = clamp(b.z, -half, half);
      const segLen = Math.hypot(bx - ax, bz - az);
      if (segLen < 0.2) continue;
      const rx = -(bz - az) / segLen;
      const rz = (bx - ax) / segLen;

      const u0 = accum / 6;
      const u1 = (accum + segLen) / 6;
      accum += segLen;

      const topA = Math.max(coast.waterLevel + 1.85, a.y + 0.35);
      const topB = Math.max(coast.waterLevel + 1.85, b.y + 0.35);
      const botY = coast.waterLevel - 2.8;

      const al: [number, number, number] = [ax - rx * wallHalfW, topA, az - rz * wallHalfW];
      const ar: [number, number, number] = [ax + rx * wallHalfW, topA, az + rz * wallHalfW];
      const br: [number, number, number] = [bx + rx * wallHalfW, topB, bz + rz * wallHalfW];
      const bl: [number, number, number] = [bx - rx * wallHalfW, topB, bz - rz * wallHalfW];

      const alb: [number, number, number] = [al[0], botY, al[2]];
      const arb: [number, number, number] = [ar[0], botY, ar[2]];
      const brb: [number, number, number] = [br[0], botY, br[2]];
      const blb: [number, number, number] = [bl[0], botY, bl[2]];

      builder.pushUpwardQuad(al, ar, br, bl, [u0, 0], [u0, 0.5], [u1, 0.5], [u1, 0]);
      builder.pushQuad(al, bl, blb, alb, [u0, 1], [u1, 1], [u1, 0], [u0, 0]);
      builder.pushQuad(br, ar, arb, brb, [u1, 1], [u0, 1], [u0, 0], [u1, 0]);
    }
  }
  return builder.finalize();
}

function buildPiersGeometry(
  terrain: TerrainGrid,
  coast?: CoastData,
): { deckGeo: THREE.BufferGeometry | null; pilingGeo: THREE.BufferGeometry | null } {
  if (!coast?.enabled || coast.piers.length === 0) {
    return { deckGeo: null, pilingGeo: null };
  }
  const deckBuilder = new IndexedMeshBuilder({ explicitNormals: true });
  const pilingBuilder = new IndexedMeshBuilder({ explicitNormals: true });

  for (const pier of coast.piers) {
    const pts = pier.points;
    if (pts.length < 2) continue;
    const hw = Math.max(1.8, pier.width * 0.5);
    const deckY = pier.deckY;
    const thickness = 0.55;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;
      const cx = (a.x + b.x) * 0.5;
      const cz = (a.z + b.z) * 0.5;
      const rotY = Math.atan2(dx, dz);

      deckBuilder.pushBox(cx, deckY - thickness, cz, pier.width, thickness, segLen + 0.2, rotY, undefined, {
        uW: Math.max(1, pier.width / 3),
        uD: Math.max(1, segLen / 4),
        vH: 0.3,
      });

      // Paired marina pilings reaching into seabed
      const pilingSteps = Math.max(2, Math.ceil(segLen / 9));
      const rx = -dz / segLen;
      const rz = dx / segLen;
      for (let s = 0; s <= pilingSteps; s++) {
        const t = s / pilingSteps;
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        const bedY = Math.min(coast.waterLevel - 5.5, sampleTerrainElevation(terrain, px, pz) - 1.5);
        for (const side of [-1, 1]) {
          const wx = px + rx * (hw - 0.35) * side;
          const wz = pz + rz * (hw - 0.35) * side;
          pilingBuilder.pushBox(wx, bedY, wz, 0.42, deckY + 0.55 - bedY, 0.42, rotY, undefined, {
            skipBottom: true,
          });
        }
      }
    }
  }

  return {
    deckGeo: deckBuilder.finalize(),
    pilingGeo: pilingBuilder.finalize(),
  };
}

// ---------------------------------------------------------------------------
// Unified Water Surfaces (Ocean Bay + River + Ancient Moat)
// ---------------------------------------------------------------------------

function appendPolygonWater(
  portable: IndexedMeshBuilder,
  reflector: IndexedMeshBuilder,
  poly: ReadonlyArray<Vec2>,
  waterLevel: number,
  terrain: TerrainGrid,
  isOcean: boolean,
): void {
  if (poly.length < 3) return;
  const half = terrain.size / 2 - 0.1;
  const clamped = poly.map((p) => ({ x: clamp(p.x, -half, half), z: clamp(p.z, -half, half) }));
  const contour = clamped.map((p) => new THREE.Vector2(p.x, p.z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);

  const col = new THREE.Color(isOcean ? '#1b6480' : '#246c7d');
  for (const [ia, ib, ic] of tris) {
    const a = clamped[ia];
    const b = clamped[ib];
    const c = clamped[ic];
    portable.pushUpwardTri(
      [a.x, waterLevel, a.z],
      [b.x, waterLevel, b.z],
      [c.x, waterLevel, c.z],
      [a.x / 20, a.z / 20],
      [b.x / 20, b.z / 20],
      [c.x / 20, c.z / 20],
      col,
    );

    // Reflector mesh lies in local XY plane (x = worldX, y = -worldZ, z = 0) and rotates Rx(-PI/2)
    // Ensure +Z normal in local XY plane: cross2D(b - a, c - a) > 0
    const ax = a.x;
    const ay = -a.z;
    const bx = b.x;
    const by = -b.z;
    const cx = c.x;
    const cy = -c.z;
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area2) < 1e-4) continue;
    if (area2 > 0) {
      reflector.pushTri([ax, ay, 0], [bx, by, 0], [cx, cy, 0], [ax / 24, ay / 24], [bx / 24, by / 24], [cx / 24, cy / 24]);
    } else {
      reflector.pushTri([ax, ay, 0], [cx, cy, 0], [bx, by, 0], [ax / 24, ay / 24], [cx / 24, cy / 24], [bx / 24, by / 24]);
    }
  }
}

function appendRiverRibbonWater(
  leftBank: ReadonlyArray<Vec2>,
  rightBank: ReadonlyArray<Vec2>,
  waterLevel: number,
  terrain: TerrainGrid,
  portable: IndexedMeshBuilder,
  reflector: IndexedMeshBuilder,
  isChicagoRiver: boolean,
): void {
  const stations = Math.min(leftBank.length, rightBank.length);
  if (stations < 2) return;
  const half = terrain.size / 2 - 0.1;
  const crossSegs = 4;
  const cShallow = new THREE.Color(isChicagoRiver ? '#237875' : '#3a8d96');
  const cDeep = new THREE.Color(isChicagoRiver ? '#0e4d52' : '#14475e');
  const tmpCol = new THREE.Color();
  const bankTuck = isChicagoRiver ? 3.2 : 2.2;

  const rowsPts: Array<Array<[number, number, number]>> = [];
  const rowsCols: Array<Array<THREE.Color>> = [];

  for (let i = 0; i < stations; i++) {
    const lb = leftBank[i];
    const rb = rightBank[i];
    const dx = rb.x - lb.x;
    const dz = rb.z - lb.z;
    const len = Math.max(1e-3, Math.hypot(dx, dz));
    const ux = dx / len;
    const uz = dz / len;
    const lx = lb.x - ux * bankTuck;
    const lz = lb.z - uz * bankTuck;
    const rx = rb.x + ux * bankTuck;
    const rz = rb.z + uz * bankTuck;

    const rowPts: Array<[number, number, number]> = [];
    const rowCols: Array<THREE.Color> = [];
    for (let j = 0; j <= crossSegs; j++) {
      const t = j / crossSegs;
      const wx = clamp(lx + (rx - lx) * t, -half, half);
      const wz = clamp(lz + (rz - lz) * t, -half, half);
      rowPts.push([wx, waterLevel, wz]);
      const depth = clamp((waterLevel - sampleTerrainElevation(terrain, wx, wz)) / 6.5, 0, 1);
      const blend = clamp(depth * 0.6 + Math.sin(t * Math.PI) * 0.4, 0, 1);
      lerpColor(cShallow, cDeep, blend, tmpCol);
      rowCols.push(tmpCol.clone());
    }
    rowsPts.push(rowPts);
    rowsCols.push(rowCols);
  }

  for (let i = 0; i < stations - 1; i++) {
    for (let j = 0; j < crossSegs; j++) {
      const p0 = rowsPts[i][j];
      const p1 = rowsPts[i][j + 1];
      const p2 = rowsPts[i + 1][j + 1];
      const p3 = rowsPts[i + 1][j];
      portable.pushUpwardQuad(
        p0,
        p1,
        p2,
        p3,
        [j / crossSegs, i / stations],
        [(j + 1) / crossSegs, i / stations],
        [(j + 1) / crossSegs, (i + 1) / stations],
        [j / crossSegs, (i + 1) / stations],
        rowsCols[i][j],
      );

      const a: [number, number, number] = [p0[0], -p0[2], 0];
      const b: [number, number, number] = [p1[0], -p1[2], 0];
      const c: [number, number, number] = [p2[0], -p2[2], 0];
      const d: [number, number, number] = [p3[0], -p3[2], 0];
      const area2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area2) > 1e-4) {
        if (area2 > 0) {
          reflector.pushQuad(a, b, c, d, [0, 0], [1, 0], [1, 1], [0, 1]);
        } else {
          reflector.pushQuad(a, d, c, b, [0, 0], [0, 1], [1, 1], [1, 0]);
        }
      }
    }
  }
}

function buildWaterGeometries(scene: CityScene): {
  portableWaterGeo: THREE.BufferGeometry | null;
  reflectorWaterGeo: THREE.BufferGeometry | null;
} {
  const { terrain, river, coast, cityWalls } = scene;
  const portable = new IndexedMeshBuilder({ withColor: true });
  const reflector = new IndexedMeshBuilder({ explicitNormals: true });
  const isChicagoRiver = scene.spec.geography.cityLayoutMode === 'chicago_loop';

  // 1. Main River + ALL Y-Confluence Tributary Branches (Main + South + North Branches!)
  if (river.enabled && river.leftBank.length >= 2 && river.rightBank.length >= 2) {
    appendRiverRibbonWater(
      river.leftBank,
      river.rightBank,
      river.waterLevel,
      terrain,
      portable,
      reflector,
      isChicagoRiver,
    );
    for (const branch of river.branches ?? []) {
      appendRiverRibbonWater(
        branch.leftBank,
        branch.rightBank,
        river.waterLevel,
        terrain,
        portable,
        reflector,
        isChicagoRiver,
      );
    }
  }

  // 2. Ocean bay water polygon
  if (coast?.enabled && coast.waterPolygon.length >= 3) {
    appendPolygonWater(portable, reflector, coast.waterPolygon, coast.waterLevel, terrain, true);
  }

  // 3. Ancient city moat water channels
  if (cityWalls?.enabled && cityWalls.moatPolygon && cityWalls.moatPolygon.length > 0) {
    for (const poly of cityWalls.moatPolygon) {
      appendPolygonWater(portable, reflector, poly, terrain.waterLevel, terrain, false);
    }
  }

  return {
    portableWaterGeo: portable.finalize(),
    reflectorWaterGeo: reflector.finalize(),
  };
}

function buildEmbankmentGeometry(terrain: TerrainGrid, river: RiverMeshData): THREE.BufferGeometry | null {
  if (!river.enabled || river.leftBank.length < 2 || river.rightBank.length < 2) return null;
  const stations = Math.min(river.leftBank.length, river.rightBank.length);
  const half = terrain.size / 2 - 0.2;
  const builder = new IndexedMeshBuilder({ explicitNormals: true });
  const wallW = 2.0;

  const emitBank = (bank: ReadonlyArray<Vec2>, other: ReadonlyArray<Vec2>) => {
    const innerTop: Array<[number, number, number]> = [];
    const outerTop: Array<[number, number, number]> = [];
    const innerBot: Array<[number, number, number]> = [];
    const outerBot: Array<[number, number, number]> = [];
    const dists: number[] = [];
    let accum = 0;

    for (let i = 0; i < stations; i++) {
      const p = bank[i];
      const o = other[i];
      if (i > 0) accum += Math.hypot(p.x - bank[i - 1].x, p.z - bank[i - 1].z);
      dists.push(accum);
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const len = Math.max(1e-3, Math.hypot(dx, dz));
      const ox = dx / len;
      const oz = dz / len;
      const ix = clamp(p.x + ox * 0.2, -half, half);
      const iz = clamp(p.z + oz * 0.2, -half, half);
      const ex = clamp(p.x + ox * (0.2 + wallW), -half, half);
      const ez = clamp(p.z + oz * (0.2 + wallW), -half, half);
      const landY = sampleTerrainElevation(terrain, ex, ez);
      const topY = Math.max(river.waterLevel + 1.15, landY + 0.28);
      const botY = river.waterLevel - 2.6;
      innerTop.push([ix, topY, iz]);
      outerTop.push([ex, topY, ez]);
      innerBot.push([ix, botY, iz]);
      outerBot.push([ex, botY, ez]);
    }

    for (let i = 0; i < stations - 1; i++) {
      if (Math.hypot(innerTop[i + 1][0] - innerTop[i][0], innerTop[i + 1][2] - innerTop[i][2]) < 0.1) {
        continue;
      }
      const u0 = dists[i] / 6;
      const u1 = dists[i + 1] / 6;
      builder.pushUpwardQuad(innerTop[i], outerTop[i], outerTop[i + 1], innerTop[i + 1], [u0, 0], [u0, 0.5], [u1, 0.5], [u1, 0]);
      builder.pushQuad(innerTop[i], innerTop[i + 1], innerBot[i + 1], innerBot[i], [u0, 1], [u1, 1], [u1, 0], [u0, 0]);
      builder.pushQuad(outerTop[i + 1], outerTop[i], outerBot[i], outerBot[i + 1], [u1, 1], [u0, 1], [u0, 0], [u1, 0]);
    }
  };

  emitBank(river.leftBank, river.rightBank);
  emitBank(river.rightBank, river.leftBank);
  return builder.finalize();
}

// ---------------------------------------------------------------------------
// 3D Arched Bridges (Road Deck + Arched Girder + Parapets + Twin Piers)
// ---------------------------------------------------------------------------

function appendBridgePrism(
  builder: IndexedMeshBuilder,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  right: THREE.Vector3,
  offsetL: number,
  offsetR: number,
  yBot: number,
  yTop: number,
  u0: number,
  u1: number,
): void {
  const mk = (base: THREE.Vector3, lat: number, dy: number): [number, number, number] => [
    base.x + right.x * lat,
    base.y + dy,
    base.z + right.z * lat,
  ];
  const aT = mk(p0, offsetL, yTop);
  const bT = mk(p0, offsetR, yTop);
  const cT = mk(p1, offsetR, yTop);
  const dT = mk(p1, offsetL, yTop);
  const aB = mk(p0, offsetL, yBot);
  const bB = mk(p0, offsetR, yBot);
  const cB = mk(p1, offsetR, yBot);
  const dB = mk(p1, offsetL, yBot);

  builder.pushUpwardQuad(aT, bT, cT, dT, [u0, 0], [u0, 1], [u1, 1], [u1, 0]);
  builder.pushQuad(aB, dB, cB, bB, [u0, 0], [u1, 0], [u1, 1], [u0, 1]);
  builder.pushQuad(aT, dT, dB, aB, [u0, 1], [u1, 1], [u1, 0], [u0, 0]);
  builder.pushQuad(bT, bB, cB, cT, [u0, 1], [u0, 0], [u1, 0], [u1, 1]);
}

function sampleBridgeDeckY(bridge: BridgeSegment, x: number, z: number): number {
  const pts = bridge.deckPoints;
  if (pts.length === 0) return bridge.start.y;
  const s = pts[0];
  const e = pts[pts.length - 1];
  const dx = e.x - s.x;
  const dz = e.z - s.z;
  const l2 = Math.max(1e-3, dx * dx + dz * dz);
  const t = clamp(((x - s.x) * dx + (z - s.z) * dz) / l2, 0, 1);
  const fIdx = t * (pts.length - 1);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(pts.length - 1, i0 + 1);
  return pts[i0].y + (pts[i1].y - pts[i0].y) * (fIdx - i0);
}

/**
 * Builds true 1-arch / 3-arch semicircular barrel-vault stone masonry bridges (`单孔/三孔石拱桥`)
 * for ancient city moats & canals, with carved Hanbaiyu `望柱` balustrades and flagstone paving!
 */
function appendStoneArchBridge(
  bodyB: IndexedMeshBuilder,
  deckB: IndexedMeshBuilder,
  terrain: TerrainGrid,
  bridge: BridgeSegment,
): void {
  const pts = bridge.deckPoints;
  if (pts.length < 2) return;

  const dx = pts[pts.length - 1].x - pts[0].x;
  const dz = pts[pts.length - 1].z - pts[0].z;
  const spanLen = Math.max(1e-3, Math.hypot(dx, dz));
  const forward = new THREE.Vector3(dx / spanLen, 0, dz / spanLen);
  const right = new THREE.Vector3(-forward.z, 0, forward.x);
  const rotY = Math.atan2(forward.x, forward.z);

  const deckHalf = Math.max(2.6, bridge.width * 0.5);
  const parapetOuter = deckHalf + 0.55;
  const archCount = Math.max(1, Math.min(3, bridge.archCount ?? (spanLen > 28 ? 3 : 1)));
  const waterY = terrain.waterLevel;
  const bedY = waterY - 4.8;

  // Subdivide arch bridge cleanly along span so semicircular vault underside curves smoothly
  const segs = archCount * 8;
  const sampleDeckAt = (t: number): THREE.Vector3 => {
    const f = clamp(t, 0, 1) * (pts.length - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(pts.length - 1, i0 + 1);
    const k = f - i0;
    return new THREE.Vector3(
      pts[i0].x + (pts[i1].x - pts[i0].x) * k,
      pts[i0].y + (pts[i1].y - pts[i0].y) * k,
      pts[i0].z + (pts[i1].z - pts[i0].z) * k,
    );
  };

  // Compute arched intrados (underside vault profile) across `archCount` semicircular arches
  const intradosY = (t: number, deckY: number): number => {
    // Keep abutments solid at both ends
    if (t <= 0.08 || t >= 0.92) return bedY;
    const innerT = (t - 0.08) / 0.84;
    const archPhase = (innerT * archCount) % 1;
    // Piers between arches drop solidly into riverbed
    if (archPhase < 0.1 || archPhase > 0.9) return bedY;
    const u = (archPhase - 0.1) / 0.8; // 0..1 across single arch opening
    const archSine = Math.sin(u * Math.PI);
    const springY = waterY + 0.35;
    const crownY = Math.max(springY + 1.4, deckY - 0.82);
    return springY + (crownY - springY) * archSine;
  };

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const p0 = sampleDeckAt(t0);
    const p1 = sampleDeckAt(t1);
    const u0 = t0 * (spanLen / 5);
    const u1 = t1 * (spanLen / 5);

    // Flagstone curved pedestrian/carriage deck
    appendBridgePrism(deckB, p0, p1, right, -deckHalf, deckHalf, -0.05, 0.24, u0, u1);

    // Solid spandrel wall between deck and semicircular arch intrados!
    const bot0 = intradosY(t0, p0.y) - p0.y;
    const bot1 = intradosY(t1, p1.y) - p1.y;
    const avgBot = Math.min(-0.65, (bot0 + bot1) * 0.5);
    appendBridgePrism(bodyB, p0, p1, right, -parapetOuter, parapetOuter, avgBot, 0.04, u0, u1);

    // Carved marble parapets (`栏板`) along both sides
    if (bridge.hasParapet !== false) {
      appendBridgePrism(bodyB, p0, p1, right, -parapetOuter, -deckHalf, 0.04, 1.18, u0, u1);
      appendBridgePrism(bodyB, p0, p1, right, deckHalf, parapetOuter, 0.04, 1.18, u0, u1);
    }
  }

  // Carved stone `望柱` newel posts crowning both balustrades at regular intervals
  if (bridge.hasParapet !== false) {
    const postCount = Math.max(4, Math.min(10, Math.round(spanLen / 5.5)));
    for (let k = 0; k <= postCount; k++) {
      const p = sampleDeckAt(k / postCount);
      for (const side of [-1, 1]) {
        const lat = (deckHalf + 0.28) * side;
        bodyB.pushBox(
          p.x + right.x * lat,
          p.y + 1.15,
          p.z + right.z * lat,
          0.42,
          0.56,
          0.42,
          rotY,
          undefined,
          { skipBottom: true },
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Chicago Stepped Limestone Riverwalk Esplanades, Vertical Bulkhead Walls & Railings
// ---------------------------------------------------------------------------

function buildRiverwalksGeometry(
  terrain: TerrainGrid,
  riverwalks?: ReadonlyArray<RiverwalkSegment>,
): {
  riverwalkDeckGeo: THREE.BufferGeometry | null;
  riverwalkWallGeo: THREE.BufferGeometry | null;
  riverwalkRailGeo: THREE.BufferGeometry | null;
} {
  if (!riverwalks || riverwalks.length === 0) {
    return { riverwalkDeckGeo: null, riverwalkWallGeo: null, riverwalkRailGeo: null };
  }

  const deckB = new IndexedMeshBuilder({ explicitNormals: true });
  const wallB = new IndexedMeshBuilder({ explicitNormals: true });
  const railB = new IndexedMeshBuilder({ withUv: false, explicitNormals: true });
  const waterBedY = terrain.waterLevel - 2.6;

  for (const rw of riverwalks) {
    const poly = rw.polygon;
    if (poly.length >= 3) {
      const yDeck = rw.elevation;
      const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const [ia, ib, ic] of tris) {
        const a = poly[ia];
        const b = poly[ib];
        const c = poly[ic];
        deckB.pushUpwardTri(
          [a.x, yDeck, a.z],
          [b.x, yDeck, b.z],
          [c.x, yDeck, c.z],
          [a.x / 5, a.z / 5],
          [b.x / 5, b.z / 5],
          [c.x / 5, c.z / 5],
        );
      }

      // Solid lower quay bulkhead wall dropping from promenade deck down into deep riverbed
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 0.2) continue;
        wallB.pushQuad(
          [a.x, yDeck, a.z],
          [b.x, yDeck, b.z],
          [b.x, waterBedY, b.z],
          [a.x, waterBedY, a.z],
          [0, 1],
          [len / 5, 1],
          [len / 5, 0],
          [0, 0],
        );
      }

      // Waterside iron railing along the first half of polygon edges (river-facing bank)
      if (rw.hasRailings && rw.bankWallLine.length >= 2) {
        const nBank = rw.bankWallLine.length;
        // Identify river-facing polyline: perimeter points farthest (> 3.0m) from bankWallLine
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          if (len < 1.2) continue;
          const mx = (a.x + b.x) * 0.5;
          const mz = (a.z + b.z) * 0.5;
          let minD = Infinity;
          for (let k = 0; k < nBank; k++) {
            const d = Math.hypot(mx - rw.bankWallLine[k].x, mz - rw.bankWallLine[k].z);
            if (d < minD) minD = d;
          }
          if (minD > 3.6) {
            const rotY = Math.atan2(b.x - a.x, b.z - a.z);
            // Continuous top rail bar
            railB.pushBox(mx, yDeck + 0.96, mz, 0.14, 0.12, len, rotY, undefined, {
              skipBottom: true,
            });
            // Stanchion posts every ~11m (clean riverside rhythm, lean GLB budget)
            const posts = Math.max(1, Math.floor(len / 11));
            for (let p = 0; p < posts; p++) {
              const t = (p + 0.5) / posts;
              railB.pushBox(
                a.x + (b.x - a.x) * t,
                yDeck,
                a.z + (b.z - a.z) * t,
                0.14,
                0.98,
                0.14,
                rotY,
                undefined,
                { skipBottom: true, skipTop: true },
              );
            }
          }
        }
      }
    }

    // Vertical 2.25m dressed Indiana limestone canyon bulkhead rising from Riverwalk up to Wacker Dr!
    const line = rw.bankWallLine;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const cx = (a.x + b.x) * 0.5;
      const cz = (a.z + b.z) * 0.5;
      const rotY = Math.atan2(dx, dz);
      const topY = Math.max(
        rw.elevation + 2.35,
        sampleTerrainTriangleElevation(terrain, cx, cz) + 0.48,
      );
      const baseY = rw.elevation - 0.35;
      // Solid dressed canyon wall + upper sidewalk parapet coping
      wallB.pushBox(cx, baseY, cz, 0.72, topY - baseY, len + 0.12, rotY, undefined, {
        uW: 0.3,
        uD: Math.max(0.8, len / 5),
        vH: Math.max(0.5, (topY - baseY) / 3),
        skipBottom: true,
      });
      // Classic Wacker Drive stone balustrade railing capping the upper canyon edge
      railB.pushBox(cx, topY, cz, 0.34, 0.85, len + 0.08, rotY, undefined, {
        skipBottom: true,
      });
    }
  }

  return {
    riverwalkDeckGeo: deckB.finalize(),
    riverwalkWallGeo: wallB.finalize(),
    riverwalkRailGeo: railB.finalize(),
  };
}

// ---------------------------------------------------------------------------
// Grant Park Buckingham Grand Fountain (Tiered Carved Marble Basin & Water Plume)
// ---------------------------------------------------------------------------

function buildFountainsGeometry(
  terrain: TerrainGrid,
  fountains?: ReadonlyArray<FountainFeature>,
): {
  fountainStoneGeo: THREE.BufferGeometry | null;
  fountainWaterGeo: THREE.BufferGeometry | null;
} {
  if (!fountains || fountains.length === 0) {
    return { fountainStoneGeo: null, fountainWaterGeo: null };
  }

  const stoneB = new IndexedMeshBuilder({ explicitNormals: true });
  const waterB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const cPool = new THREE.Color('#3dbbc9');
  const cJet = new THREE.Color('#d8f6fc');

  const emitOctPrism = (
    b: IndexedMeshBuilder,
    cx: number,
    baseY: number,
    cz: number,
    rBot: number,
    rTop: number,
    h: number,
    sides: number,
    col?: THREE.Color,
  ) => {
    const bot: Array<[number, number, number]> = [];
    const top: Array<[number, number, number]> = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      bot.push([cx + Math.cos(a) * rBot, baseY, cz + Math.sin(a) * rBot]);
      top.push([cx + Math.cos(a) * rTop, baseY + h, cz + Math.sin(a) * rTop]);
    }
    const centerTop: [number, number, number] = [cx, baseY + h, cz];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      b.pushQuad(bot[j], bot[i], top[i], top[j], [0, 0], [1, 0], [1, 1], [0, 1], col);
      b.pushUpwardTri(centerTop, top[i], top[j], [0.5, 0.5], [1, 0], [0, 1], col);
    }
  };

  for (const f of fountains) {
    const baseY = Math.max(f.y, sampleTerrainTriangleElevation(terrain, f.x, f.z) + 0.12);
    const R = Math.max(6, f.radius);
    const sides = 12;

    // 1. Wide outer stepped stone plaza plinth + carved Georgia pink marble outer basin rim
    emitOctPrism(stoneB, f.x, baseY - 0.35, f.z, R * 1.15, R * 1.12, 0.58, sides);
    emitOctPrism(stoneB, f.x, baseY + 0.22, f.z, R, R * 1.02, 1.05, sides);
    // Outer turquoise reflecting pool
    emitOctPrism(waterB, f.x, baseY + 1.05, f.z, R * 0.9, R * 0.9, 0.14, sides, cPool);

    // 2. Three wedding-cake sculpted limestone cascading tiers
    emitOctPrism(stoneB, f.x, baseY + 1.12, f.z, R * 0.54, R * 0.48, 1.35, 10);
    emitOctPrism(waterB, f.x, baseY + 2.42, f.z, R * 0.43, R * 0.43, 0.12, 10, cPool);

    emitOctPrism(stoneB, f.x, baseY + 2.48, f.z, R * 0.3, R * 0.25, 1.25, 8);
    emitOctPrism(waterB, f.x, baseY + 3.68, f.z, R * 0.21, R * 0.21, 0.1, 8, cPool);

    emitOctPrism(stoneB, f.x, baseY + 3.72, f.z, R * 0.14, R * 0.1, 1.15, 8);

    // 3. Dramatic central soaring translucent fountain jet plume + 4 inner radial water jets!
    emitOctPrism(waterB, f.x, baseY + 4.82, f.z, 0.55, 1.25, 5.4, 8, cJet);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
      emitOctPrism(
        waterB,
        f.x + Math.cos(a) * R * 0.58,
        baseY + 1.18,
        f.z + Math.sin(a) * R * 0.58,
        0.28,
        0.55,
        2.6,
        6,
        cJet,
      );
    }
  }

  return {
    fountainStoneGeo: stoneB.finalize(),
    fountainWaterGeo: waterB.finalize(),
  };
}

// ---------------------------------------------------------------------------
// Iconic Chicago Double-Leaf Steel Bascule Truss Bridge + Twin Limestone Bridgehouses
// ---------------------------------------------------------------------------

function appendChicagoBasculeBridge(
  roadB: IndexedMeshBuilder,
  structB: IndexedMeshBuilder,
  markB: IndexedMeshBuilder,
  steelB: IndexedMeshBuilder,
  houseB: IndexedMeshBuilder,
  houseRoofB: IndexedMeshBuilder,
  terrain: TerrainGrid,
  bridge: BridgeSegment,
): void {
  const pts = bridge.deckPoints;
  if (pts.length < 2) return;

  const dx = pts[pts.length - 1].x - pts[0].x;
  const dz = pts[pts.length - 1].z - pts[0].z;
  const spanLen = Math.max(1e-3, Math.hypot(dx, dz));
  const forward = new THREE.Vector3(dx / spanLen, 0, dz / spanLen);
  const right = new THREE.Vector3(-forward.z, 0, forward.x);
  const rotY = Math.atan2(forward.x, forward.z);

  const roadHalf = Math.max(4.5, bridge.width * 0.5);
  const trussLat = roadHalf + 0.35;
  const walkOuter = roadHalf + 2.0;

  const sampleAt = (t: number): THREE.Vector3 => {
    const f = clamp(t, 0, 1) * (pts.length - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(pts.length - 1, i0 + 1);
    const k = f - i0;
    return new THREE.Vector3(
      pts[i0].x + (pts[i1].x - pts[i0].x) * k,
      pts[i0].y + (pts[i1].y - pts[i0].y) * k,
      pts[i0].z + (pts[i1].z - pts[i0].z) * k,
    );
  };

  // 1. Subdivided bridge roadway, concrete cantilevered sidewalks & steel deck girder
  const bays = Math.max(5, Math.min(7, Math.round(spanLen / 8.5)));
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();

  for (let i = 0; i < bays; i++) {
    const t0 = i / bays;
    const t1 = (i + 1) / bays;
    p0.copy(sampleAt(t0));
    p1.copy(sampleAt(t1));
    const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    if (segLen < 0.1) continue;
    const u0 = (t0 * spanLen) / 6;
    const u1 = (t1 * spanLen) / 6;

    // Roadway asphalt + double center markings
    appendBridgePrism(roadB, p0, p1, right, -roadHalf, roadHalf, -0.06, 0.22, u0, u1);
    appendBridgePrism(markB, p0, p1, right, -0.22, -0.08, 0.23, 0.26, u0, u1);
    appendBridgePrism(markB, p0, p1, right, 0.08, 0.22, 0.23, 0.26, u0, u1);

    // Lower riveted steel floorbeam plate girder & cantilevered pedestrian sidewalks
    appendBridgePrism(steelB, p0, p1, right, -walkOuter, walkOuter, -1.05, -0.04, u0, u1);
    appendBridgePrism(structB, p0, p1, right, -walkOuter, -roadHalf - 0.55, -0.04, 0.34, u0, u1);
    appendBridgePrism(structB, p0, p1, right, roadHalf + 0.55, walkOuter, -0.04, 0.34, u0, u1);
    // Sidewalk outer steel pedestrian railings
    appendBridgePrism(steelB, p0, p1, right, -walkOuter, -walkOuter + 0.18, 0.34, 1.38, u0, u1);
    appendBridgePrism(steelB, p0, p1, right, walkOuter - 0.18, walkOuter, 0.34, 1.38, u0, u1);

    // 2. Authentic Chicago Double-Leaf Steel Pratt/Warren Side Trusses!
    // Classic trunnion bascule silhouette: taller over both riverbanks (4.6m), gently arched down to 3.1m at center leaf join!
    const trussH = (t: number) => 3.05 + 1.65 * Math.pow(Math.abs(t - 0.5) * 2, 1.4);
    const h0 = trussH(t0);
    const h1 = trussH(t1);

    for (const side of [-1, 1]) {
      const lat = trussLat * side;
      const sx0 = p0.x + right.x * lat;
      const sz0 = p0.z + right.z * lat;
      const sx1 = p1.x + right.x * lat;
      const sz1 = p1.z + right.z * lat;

      // Bottom steel chord curb beam
      appendBridgePrism(steelB, p0, p1, right, lat - 0.24, lat + 0.24, -0.04, 0.55, u0, u1);

      // Stepped/sloped top steel truss chord connecting (p0 + h0) -> (p1 + h1)
      const topMidX = (sx0 + sx1) * 0.5;
      const topMidZ = (sz0 + sz1) * 0.5;
      const topMidY = (p0.y + h0 + p1.y + h1) * 0.5;
      steelB.pushBox(topMidX, topMidY - 0.22, topMidZ, 0.44, 0.44, segLen + 0.16, rotY, undefined, {
        skipBottom: true,
      });

      // Vertical steel web post at bay station
      steelB.pushBox(sx0, p0.y + 0.2, sz0, 0.36, h0 - 0.15, 0.36, rotY, undefined, {
        skipBottom: true,
        skipTop: true,
      });
      if (i === bays - 1) {
        steelB.pushBox(sx1, p1.y + 0.2, sz1, 0.36, h1 - 0.15, 0.36, rotY, undefined, {
          skipBottom: true,
          skipTop: true,
        });
      }

      // Diagonal Pratt truss strut cutting cleanly across each bay!
      const riseForward = i < bays / 2;
      const dA: [number, number, number] = [sx0, p0.y + (riseForward ? 0.45 : h0 - 0.2), sz0];
      const dB: [number, number, number] = [sx1, p1.y + (riseForward ? h1 - 0.2 : 0.45), sz1];
      const thick = 0.22;
      const rxT = right.x * thick;
      const rzT = right.z * thick;
      // Front & back diagonal web faces (lean 2 quads per strut = 4 tris!)
      steelB.pushQuad(
        [dA[0] - rxT, dA[1] - 0.16, dA[2] - rzT],
        [dB[0] - rxT, dB[1] - 0.16, dB[2] - rzT],
        [dB[0] - rxT, dB[1] + 0.16, dB[2] - rzT],
        [dA[0] - rxT, dA[1] + 0.16, dA[2] - rzT],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      );
      steelB.pushQuad(
        [dB[0] + rxT, dB[1] - 0.16, dB[2] + rzT],
        [dA[0] + rxT, dA[1] - 0.16, dA[2] + rzT],
        [dA[0] + rxT, dA[1] + 0.16, dA[2] + rzT],
        [dB[0] + rxT, dB[1] + 0.16, dB[2] + rzT],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      );
    }

    // Overhead portal sway-bracing beams spanning across the roadway at key portal stations
    if (i === 1 || i === Math.floor(bays / 2) || i === bays - 1) {
      const beamH = trussH(t0);
      steelB.pushBox(p0.x, p0.y + beamH - 0.32, p0.z, trussLat * 2 + 0.2, 0.42, 0.38, rotY);
    }
  }

  // 3. Solid river abutment trunnion piers + Iconic Twin Limestone Bridgehouses (`hasBridgehouses`)!
  const bedY = terrain.waterLevel - 5.2;
  const ends = [
    { pt: sampleAt(0.06), dir: 1 },
    { pt: sampleAt(0.94), dir: -1 },
  ];
  for (const { pt } of ends) {
    // Solid dressed abutment pier descending deep into river canyon
    structB.pushBox(
      pt.x,
      bedY,
      pt.z,
      walkOuter * 2 + 1.2,
      Math.max(2.5, pt.y - 0.2 - bedY),
      5.2,
      rotY,
      undefined,
      { skipBottom: true },
    );

    if (bridge.hasBridgehouses !== false) {
      const towerLat = walkOuter + 1.35;
      for (const side of [-1, 1]) {
        const hx = pt.x + right.x * (towerLat * side);
        const hz = pt.z + right.z * (towerLat * side);
        const towerBaseY = terrain.waterLevel - 1.2;
        const towerH = pt.y - towerBaseY + 6.4;
        // Carved Indiana limestone neoclassical bridgehouse tower shaft
        houseB.pushBox(hx, towerBaseY, hz, 3.6, towerH, 3.6, rotY, undefined, {
          uW: 0.75,
          uD: 0.75,
          vH: 1.5,
          skipBottom: true,
        });
        // Projecting classical cornice band + patinated dark copper/slate pyramidal roof!
        const topY = towerBaseY + towerH;
        houseB.pushBox(hx, topY - 0.35, hz, 4.15, 0.42, 4.15, rotY, undefined, {
          skipBottom: true,
        });
        const cos = Math.cos(rotY);
        const sin = Math.sin(rotY);
        const apex = transformLocal(0, 1.85, 0, hx, topY + 0.05, hz, cos, sin);
        const rH = 2.18;
        const c0 = transformLocal(-rH, 0, rH, hx, topY + 0.05, hz, cos, sin);
        const c1 = transformLocal(rH, 0, rH, hx, topY + 0.05, hz, cos, sin);
        const c2 = transformLocal(rH, 0, -rH, hx, topY + 0.05, hz, cos, sin);
        const c3 = transformLocal(-rH, 0, -rH, hx, topY + 0.05, hz, cos, sin);
        houseRoofB.pushTri(c0, c1, apex, [0, 0], [1, 0], [0.5, 1]);
        houseRoofB.pushTri(c1, c2, apex, [0, 0], [1, 0], [0.5, 1]);
        houseRoofB.pushTri(c2, c3, apex, [0, 0], [1, 0], [0.5, 1]);
        houseRoofB.pushTri(c3, c0, apex, [0, 0], [1, 0], [0.5, 1]);
      }
    }
  }
}

function buildBridgesGeometry(
  terrain: TerrainGrid,
  bridges: ReadonlyArray<BridgeSegment>,
): {
  bridgeRoadGeo: THREE.BufferGeometry | null;
  bridgeStructGeo: THREE.BufferGeometry | null;
  bridgeMarkGeo: THREE.BufferGeometry | null;
  basculeSteelGeo: THREE.BufferGeometry | null;
  basculeHouseGeo: THREE.BufferGeometry | null;
  basculeRoofGeo: THREE.BufferGeometry | null;
  stoneBridgeBodyGeo: THREE.BufferGeometry | null;
  stoneBridgeDeckGeo: THREE.BufferGeometry | null;
} {
  if (bridges.length === 0) {
    return {
      bridgeRoadGeo: null,
      bridgeStructGeo: null,
      bridgeMarkGeo: null,
      basculeSteelGeo: null,
      basculeHouseGeo: null,
      basculeRoofGeo: null,
      stoneBridgeBodyGeo: null,
      stoneBridgeDeckGeo: null,
    };
  }

  const roadB = new IndexedMeshBuilder({ explicitNormals: true });
  const structB = new IndexedMeshBuilder({ explicitNormals: true });
  const markB = new IndexedMeshBuilder({ withUv: false, explicitNormals: true });
  const basculeSteelB = new IndexedMeshBuilder({ withUv: false, explicitNormals: true });
  const basculeHouseB = new IndexedMeshBuilder({ explicitNormals: true });
  const basculeRoofB = new IndexedMeshBuilder({ explicitNormals: true });
  const stoneBodyB = new IndexedMeshBuilder({ explicitNormals: true });
  const stoneDeckB = new IndexedMeshBuilder({ explicitNormals: true });

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();

  for (const bridge of bridges) {
    if (bridge.bridgeStyle === 'stone_arch') {
      appendStoneArchBridge(stoneBodyB, stoneDeckB, terrain, bridge);
      continue;
    }
    if (bridge.bridgeStyle === 'chicago_bascule') {
      appendChicagoBasculeBridge(
        roadB,
        structB,
        markB,
        basculeSteelB,
        basculeHouseB,
        basculeRoofB,
        terrain,
        bridge,
      );
      continue;
    }
    const pts = bridge.deckPoints;
    if (pts.length < 2) continue;

    const dx = pts[pts.length - 1].x - pts[0].x;
    const dz = pts[pts.length - 1].z - pts[0].z;
    const spanLen = Math.max(1e-3, Math.hypot(dx, dz));
    forward.set(dx / spanLen, 0, dz / spanLen);
    right.set(-forward.z, 0, forward.x);

    const roadHalf = bridge.width * 0.5;
    const walkHalf = roadHalf + 1.5;
    const parapetOuter = walkHalf + 0.55;

    let distAccum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      p0.set(pts[i].x, pts[i].y, pts[i].z);
      p1.set(pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      if (segLen < 0.1) continue;
      const u0 = distAccum / 6;
      const u1 = (distAccum + segLen) / 6;
      distAccum += segLen;

      appendBridgePrism(roadB, p0, p1, right, -roadHalf, roadHalf, -0.04, 0.22, u0, u1);
      if (i % 2 === 0) {
        appendBridgePrism(markB, p0, p1, right, -0.18, 0.18, 0.22, 0.26, u0, u1);
      }

      const tMid = (i + 0.5) / (pts.length - 1);
      const girderDepth = 1.0 + Math.abs(tMid - 0.5) * 1.1;
      appendBridgePrism(structB, p0, p1, right, -parapetOuter, parapetOuter, -girderDepth, 0.05, u0, u1);
      appendBridgePrism(structB, p0, p1, right, -walkHalf, -roadHalf, 0.05, 0.38, u0, u1);
      appendBridgePrism(structB, p0, p1, right, roadHalf, walkHalf, 0.05, 0.38, u0, u1);
      appendBridgePrism(structB, p0, p1, right, -parapetOuter, -walkHalf, 0.05, 1.4, u0, u1);
      appendBridgePrism(structB, p0, p1, right, walkHalf, parapetOuter, 0.05, 1.4, u0, u1);
    }

    const rotY = Math.atan2(forward.x, forward.z);
    for (const pier of bridge.piers) {
      const deckY = sampleBridgeDeckY(bridge, pier.x, pier.z);
      const botY = Math.min(pier.y - 3.0, terrain.waterLevel - 7.5);
      const capY = deckY - 0.85;
      const latOffset = roadHalf * 0.62;
      for (const side of [-1, 1]) {
        structB.pushBox(
          pier.x + right.x * latOffset * side,
          botY,
          pier.z + right.z * latOffset * side,
          2.2,
          Math.max(1, capY - botY),
          3.1,
          rotY,
          undefined,
          { skipBottom: true },
        );
      }
      structB.pushBox(pier.x, capY - 0.7, pier.z, walkHalf * 1.85, 1.05, 2.3, rotY);
    }

    for (const endPt of [pts[0], pts[pts.length - 1]]) {
      structB.pushBox(endPt.x, endPt.y - 6.5, endPt.z, parapetOuter * 2, 6.52, 4.2, rotY, undefined, {
        skipBottom: true,
      });
    }
  }

  return {
    bridgeRoadGeo: roadB.finalize(),
    bridgeStructGeo: structB.finalize(),
    bridgeMarkGeo: markB.finalize(),
    basculeSteelGeo: basculeSteelB.finalize(),
    basculeHouseGeo: basculeHouseB.finalize(),
    basculeRoofGeo: basculeRoofB.finalize(),
    stoneBridgeBodyGeo: stoneBodyB.finalize(),
    stoneBridgeDeckGeo: stoneDeckB.finalize(),
  };
}

/** Builds hillside cut/fill road retaining walls emitted by the V3 terrain grading stage. */
function buildRetainingWallsGeometry(
  walls: ReadonlyArray<RetainingWallSegment>,
): { retainingConcreteGeo: THREE.BufferGeometry | null; retainingStoneGeo: THREE.BufferGeometry | null } {
  if (!walls || walls.length === 0) {
    return { retainingConcreteGeo: null, retainingStoneGeo: null };
  }
  const concB = new IndexedMeshBuilder({ explicitNormals: true });
  const stoneB = new IndexedMeshBuilder({ explicitNormals: true });

  for (const w of walls) {
    const dx = w.end.x - w.start.x;
    const dz = w.end.z - w.start.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;
    const h = Math.max(0.6, w.topY - w.baseY);
    const cx = (w.start.x + w.end.x) * 0.5;
    const cz = (w.start.z + w.end.z) * 0.5;
    const rotY = Math.atan2(dx, dz);
    const target = w.material === 'stone' ? stoneB : concB;
    target.pushBox(cx, w.baseY - 0.6, cz, 0.85, h + 0.85, len + 0.15, rotY, undefined, {
      uW: 0.4,
      uD: Math.max(0.6, len / 5),
      vH: Math.max(0.4, (h + 0.85) / 3),
      skipBottom: true,
    });
  }

  return {
    retainingConcreteGeo: concB.finalize(),
    retainingStoneGeo: stoneB.finalize(),
  };
}

export function buildAllTerrainAndHydro(scene: CityScene): TerrainAndHydroGeometries {
  const { portableWaterGeo, reflectorWaterGeo } = buildWaterGeometries(scene);
  const { deckGeo: pierDeckGeo, pilingGeo: pierPilingGeo } = buildPiersGeometry(
    scene.terrain,
    scene.coast,
  );
  const hasRiverwalks = Boolean(scene.riverwalks && scene.riverwalks.length > 0);
  const riverwalks = buildRiverwalksGeometry(scene.terrain, scene.riverwalks);
  const bridges = buildBridgesGeometry(scene.terrain, scene.bridges);
  const fountains = buildFountainsGeometry(scene.terrain, scene.fountains);
  const retaining = buildRetainingWallsGeometry(scene.retainingWalls ?? []);

  return {
    terrainGeo: buildTerrainGeometry(scene),
    skirtGeo: buildTerrainSkirtGeometry(scene.terrain),
    beachGeo: buildCoastBeachGeometry(scene.terrain, scene.coast),
    seawallGeo: buildSeawallGeometry(scene.terrain, scene.coast),
    pierDeckGeo,
    pierPilingGeo,
    embankmentGeo: hasRiverwalks ? null : buildEmbankmentGeometry(scene.terrain, scene.river),
    ...riverwalks,
    portableWaterGeo,
    reflectorWaterGeo,
    ...bridges,
    ...fountains,
    ...retaining,
  };
}
