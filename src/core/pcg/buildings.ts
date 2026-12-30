/**
 * Layer 4 (V2 Frontier): CGA Split-Grammar Architecture (Chinese Ancient Siheyuan & Imperial Halls,
 * CS2 Chamfered Coastal Skyscrapers & Oceanfront Terraced Apartments, 3-Band Stepped Terrain Plinths)
 * and Poisson-Disk / Blue-Noise Biome Vegetation & Archetype Street Furniture.
 */
import { clamp, sample, sampleRange } from '../rng';
import {
  GEO_EPS,
  add,
  boundsOf,
  boundsOverlap,
  dist,
  distanceToEdges,
  distanceToSegment,
  normalize,
  perpLeft,
  pointInPolygon,
  scale,
  sub,
  v,
  type Bounds,
  type Polygon,
  type Vec2,
} from '../geom/polygon';
import { bufferPolyline } from '../geom/boolean';
import {
  sampleTerrainElevation,
  sampleTerrainMoisture,
  sampleTerrainSlope,
  type BuildingInstance,
  type BuildingPart,
  type BuildingSkylineTier,
  type BuildingTypology,
  type CaiGrade,
  type CityParcel,
  type CityWallData,
  type CoastData,
  type FacadeStyle,
  type IntersectionData,
  type ParcelHardscape,
  type ParcelHardscapeSurface,
  type ParkingBayData,
  type PlinthBand,
  type RiverMeshData,
  type RoadEdge,
  type StreetProp,
  type TerrainGrid,
  type YingzaoMeta,
} from '../schema/scene';
import type { DistrictSpec, LandmarkSpec, WorldSpec } from '../schema/worldSpec';
import {
  computeMoatGeometry,
  sampleCoastDistance,
  sampleRiverDistance,
  type TerrainStageOutput,
} from './terrain';
import type { RoadsStageOutput } from './roads';
import type { GradingStageOutput } from './grading';
import type { ParcelsStageOutput } from './parcels';
import { roofProfileFromYingzao, solveYingzaoStructure } from './yingzao';
import {
  PlacedTowerTracker,
  buildArtDecoSetbackGrammar,
  buildAvenueMidriseGrammar,
  buildBundledTubeSupertallGrammar,
  buildChicagoSchoolBlockGrammar,
  buildCivicPavilionGrammar,
  buildMansionMultiCourtGrammar,
  buildMiesianPlazaTowerGrammar,
  buildPerimeterCourtyardGrammar,
  buildQilouShophouseGrammar,
  buildSlenderPointTowerGrammar,
  buildStreetwallInfillGrammar,
  buildWardCivicAnchorGrammar,
  evaluateParcelUrbanContext,
  type ParcelUrbanContext,
} from './morphology';

export interface BuildingsStageOutput {
  buildings: BuildingInstance[];
  props: StreetProp[];
  parcelHardscapes: ParcelHardscape[];
}

// ---------------------------------------------------------------------------
// Local Frame Helpers (Three.js Right-Handed Y-Up Convention)
// ---------------------------------------------------------------------------

function localToWorld(cx: number, cz: number, lx: number, lz: number, rotY: number): Vec2 {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return v(cx + lx * cos + lz * sin, cz - lx * sin + lz * cos);
}

function rectPolygon(cx: number, cz: number, width: number, depth: number, rotY: number): Polygon {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  return [
    localToWorld(cx, cz, -hw, -hd, rotY),
    localToWorld(cx, cz, hw, -hd, rotY),
    localToWorld(cx, cz, hw, hd, rotY),
    localToWorld(cx, cz, -hw, hd, rotY),
  ];
}

function terrainContourRotation(terrain: TerrainGrid, x: number, z: number, fallbackRotY: number): number {
  const h = Math.max(4, terrain.cellSize);
  const gx =
    (sampleTerrainElevation(terrain, x + h, z) - sampleTerrainElevation(terrain, x - h, z)) / (2 * h);
  const gz =
    (sampleTerrainElevation(terrain, x, z + h) - sampleTerrainElevation(terrain, x, z - h)) / (2 * h);
  const mag = Math.hypot(gx, gz);
  if (mag < 0.06) return fallbackRotY;
  return Math.atan2(-gx, -gz);
}

// ---------------------------------------------------------------------------
// Fast Inscribed Footprint Fitting (Strict Parcel + Road + Water + Wall Clearance)
// ---------------------------------------------------------------------------

interface RoadCorridorIndex {
  poly: Polygon;
  bounds: Bounds;
}

function isRectStrictlyClear(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  rotY: number,
  parcelPoly: Polygon,
  setback: number,
  river: RiverMeshData,
  coast: CoastData | undefined,
  cityWalls: CityWallData | undefined,
  nearbyRoads: ReadonlyArray<RoadCorridorIndex>,
): boolean {
  const corners = rectPolygon(cx, cz, width, depth, rotY);
  const checkPts: Vec2[] = [
    v(cx, cz),
    ...corners,
    v((corners[0].x + corners[1].x) * 0.5, (corners[0].z + corners[1].z) * 0.5),
    v((corners[1].x + corners[2].x) * 0.5, (corners[1].z + corners[2].z) * 0.5),
    v((corners[2].x + corners[3].x) * 0.5, (corners[2].z + corners[3].z) * 0.5),
    v((corners[3].x + corners[0].x) * 0.5, (corners[3].z + corners[0].z) * 0.5),
  ];

  // Fast per-rect spatial rejection avoids 9x redundant river/coast/wall polygon scans on interior parcels
  const rectR = Math.hypot(width, depth) * 0.5;
  const checkRiver =
    river.enabled &&
    sampleRiverDistance(cx, cz, river).distance < river.width * 0.75 + rectR + 10.0;
  const rMinX = cx - rectR - 14;
  const rMaxX = cx + rectR + 14;
  const rMinZ = cz - rectR - 14;
  const rMaxZ = cz + rectR + 14;

  let nearWalls = false;
  if (cityWalls?.enabled) {
    for (const seg of cityWalls.wallSegments) {
      const sMinX = Math.min(seg.start.x, seg.end.x);
      const sMaxX = Math.max(seg.start.x, seg.end.x);
      const sMinZ = Math.min(seg.start.z, seg.end.z);
      const sMaxZ = Math.max(seg.start.z, seg.end.z);
      if (sMaxX >= rMinX && sMinX <= rMaxX && sMaxZ >= rMinZ && sMinZ <= rMaxZ) {
        nearWalls = true;
        break;
      }
    }
    if (!nearWalls && cityWalls.barbicans) {
      for (const barb of cityWalls.barbicans) {
        if (Math.hypot(cx - barb.x, cz - barb.z) < rectR + Math.max(barb.width, barb.depth) + 12) {
          nearWalls = true;
          break;
        }
      }
    }
    if (!nearWalls && cityWalls.moatPolygon) {
      for (const mp of cityWalls.moatPolygon) {
        const mb = boundsOf(mp);
        if (mb.maxX >= rMinX && mb.minX <= rMaxX && mb.maxZ >= rMinZ && mb.minZ <= rMaxZ) {
          nearWalls = true;
          break;
        }
      }
    }
  }

  for (const pt of checkPts) {
    if (!pointInPolygon(parcelPoly, pt.x, pt.z, -1e-3)) return false;
    if (distanceToEdges(parcelPoly, pt.x, pt.z) < setback) return false;
    if (checkRiver) {
      const rs = sampleRiverDistance(pt.x, pt.z, river);
      if (rs.distance < rs.halfWidth + 4.0) return false;
      if (river.waterPolygon.length >= 3 && pointInPolygon(river.waterPolygon, pt.x, pt.z, 0.5)) {
        return false;
      }
      if (
        river.branches?.some(
          (br) => br.waterPolygon.length >= 3 && pointInPolygon(br.waterPolygon, pt.x, pt.z, 0.5),
        )
      ) {
        return false;
      }
    }
    if (coast?.enabled && coast.waterPolygon.length >= 3) {
      if (pointInPolygon(coast.waterPolygon, pt.x, pt.z, 3.0)) return false;
    }
    if (nearWalls && cityWalls?.enabled) {
      if (cityWalls.moatPolygon?.some((mp) => pointInPolygon(mp, pt.x, pt.z, 2.0))) return false;
      for (const seg of cityWalls.wallSegments) {
        const d = distanceToSegment(
          pt.x,
          pt.z,
          v(seg.start.x, seg.start.z),
          v(seg.end.x, seg.end.z),
        );
        if (d < (seg.baseWidth ?? seg.width) * 0.5 + 3.5) return false;
      }
      if (cityWalls.barbicans) {
        for (const barb of cityWalls.barbicans) {
          for (const seg of barb.wallSegments) {
            const d = distanceToSegment(
              pt.x,
              pt.z,
              v(seg.start.x, seg.start.z),
              v(seg.end.x, seg.end.z),
            );
            if (d < (seg.baseWidth ?? seg.width) * 0.5 + 3.0) return false;
          }
        }
      }
    }
    for (const rc of nearbyRoads) {
      if (pointInPolygon(rc.poly, pt.x, pt.z, 0.2)) return false;
    }
  }
  return true;
}

interface FittedFootprint {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  footprint: Polygon;
}

function fitFootprintInParcel(
  parcel: CityParcel,
  rotY: number,
  setback: number,
  minSide: number,
  maxWidth: number,
  maxDepth: number,
  river: RiverMeshData,
  coast: CoastData | undefined,
  cityWalls: CityWallData | undefined,
  nearbyRoads: ReadonlyArray<RoadCorridorIndex>,
): FittedFootprint | null {
  const poly = parcel.polygon;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);

  const rawCx = parcel.centroid.x;
  const rawCz = parcel.centroid.z;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (const pt of poly) {
    const dx = pt.x - rawCx;
    const dz = pt.z - rawCz;
    const u = dx * cos - dz * sin;
    const vCoord = dx * sin + dz * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (vCoord < minV) minV = vCoord;
    if (vCoord > maxV) maxV = vCoord;
  }

  const obbMid = localToWorld(rawCx, rawCz, (minU + maxU) * 0.5, (minV + maxV) * 0.5, rotY);
  const frontMid = v(
    (parcel.frontEdge[0].x + parcel.frontEdge[1].x) * 0.5,
    (parcel.frontEdge[0].z + parcel.frontEdge[1].z) * 0.5,
  );
  const frontBias = v(rawCx * 0.72 + frontMid.x * 0.28, rawCz * 0.72 + frontMid.z * 0.28);
  const backBias = v(rawCx * 1.25 - frontMid.x * 0.25, rawCz * 1.25 - frontMid.z * 0.25);
  const candidates: Vec2[] = [v(rawCx, rawCz), obbMid, frontBias, backBias];

  const baseW = Math.min(maxWidth, Math.max(0, (maxU - minU) * 0.95 - setback * 2));
  const baseD = Math.min(maxDepth, Math.max(0, (maxV - minV) * 0.95 - setback * 2));
  if (baseW < minSide || baseD < minSide) return null;

  let bestFit: FittedFootprint | null = null;
  let bestArea = 0;

  for (const cand of candidates) {
    if (!pointInPolygon(poly, cand.x, cand.z, -1e-3)) continue;
    let lo = 0.2;
    let hi = 1.0;
    let bestScale = 0;

    if (
      isRectStrictlyClear(
        cand.x,
        cand.z,
        baseW,
        baseD,
        rotY,
        poly,
        setback,
        river,
        coast,
        cityWalls,
        nearbyRoads,
      )
    ) {
      bestScale = 1.0;
    } else {
      for (let iter = 0; iter < 8; iter++) {
        const mid = (lo + hi) * 0.5;
        if (
          isRectStrictlyClear(
            cand.x,
            cand.z,
            baseW * mid,
            baseD * mid,
            rotY,
            poly,
            setback,
            river,
            coast,
            cityWalls,
            nearbyRoads,
          )
        ) {
          bestScale = mid;
          lo = mid;
        } else {
          hi = mid;
        }
      }
    }

    if (bestScale > 0) {
      const w = baseW * bestScale;
      const d = baseD * bestScale;
      if (w >= minSide && d >= minSide && w * d > bestArea) {
        bestArea = w * d;
        bestFit = {
          cx: cand.x,
          cz: cand.z,
          width: w,
          depth: d,
          footprint: rectPolygon(cand.x, cand.z, w, d, rotY),
        };
      }
    }
  }

  return bestFit;
}

// ---------------------------------------------------------------------------
// 3-Band Stepped Terrain Plinths & Entry Steps
// ---------------------------------------------------------------------------

function buildSteppedPlinths(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  rotY: number,
  terrain: TerrainGrid,
  includeSteps: boolean,
  isAncient: boolean,
): { slabY: number; plinthBands: PlinthBand[]; entrySteps?: PlinthBand[] } {
  const corners = rectPolygon(cx, cz, width, depth, rotY);
  const samplePts: Vec2[] = [
    v(cx, cz),
    ...corners,
    v((corners[0].x + corners[1].x) * 0.5, (corners[0].z + corners[1].z) * 0.5),
    v((corners[1].x + corners[2].x) * 0.5, (corners[1].z + corners[2].z) * 0.5),
    v((corners[2].x + corners[3].x) * 0.5, (corners[2].z + corners[3].z) * 0.5),
    v((corners[3].x + corners[0].x) * 0.5, (corners[3].z + corners[0].z) * 0.5),
  ];

  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of samplePts) {
    const y = sampleTerrainElevation(terrain, pt.x, pt.z);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const slabY = Math.max(maxY + 0.35, terrain.waterLevel + 1.45);
  const embedBaseY = minY - 1.5;
  const totalH = Math.max(1.2, slabY - embedBaseY);

  const y1 = embedBaseY + totalH * 0.42;
  const y2 = embedBaseY + totalH * 0.76;

  const plinthBands: PlinthBand[] = [
    {
      x: cx,
      z: cz,
      baseY: embedBaseY,
      topY: y1,
      width: width + 1.0,
      depth: depth + 1.0,
      rotationY: rotY,
      color: isAncient ? '#5f5c57' : '#5a5d62',
    },
    {
      x: cx,
      z: cz,
      baseY: y1,
      topY: y2,
      width: width + 0.5,
      depth: depth + 0.5,
      rotationY: rotY,
      color: isAncient ? '#7b756c' : '#73706a',
    },
    {
      x: cx,
      z: cz,
      baseY: y2,
      topY: slabY,
      width: width + 0.16,
      depth: depth + 0.16,
      rotationY: rotY,
      color: isAncient ? '#9a9387' : '#8f8a81',
    },
  ];

  let entrySteps: PlinthBand[] | undefined;
  const relief = maxY - minY;
  if (includeSteps || relief > 0.75) {
    const frontCenter = localToWorld(cx, cz, 0, depth * 0.5 + 0.85, rotY);
    const frontGround = sampleTerrainElevation(terrain, frontCenter.x, frontCenter.z);
    const stepDrop = Math.max(0.45, slabY - frontGround);
    const stepCount = 3;
    const stairW = clamp(width * 0.3, 2.4, 5.2);
    entrySteps = [];
    for (let s = 0; s < stepCount; s++) {
      const frac = (s + 1) / stepCount;
      const offsetZ = depth * 0.5 + 0.35 + s * 0.55;
      const pos = localToWorld(cx, cz, 0, offsetZ, rotY);
      const stepTop = slabY - stepDrop * frac * 0.82;
      entrySteps.push({
        x: pos.x,
        z: pos.z,
        baseY: Math.min(frontGround - 0.5, stepTop - 0.4),
        topY: stepTop,
        width: stairW + s * 0.22,
        depth: 0.65,
        rotationY: rotY,
        color: '#a39c90',
      });
    }
  }

  return { slabY, plinthBands, entrySteps };
}

// ---------------------------------------------------------------------------
// Architectural Palettes & CGA Split-Grammar Builders
// ---------------------------------------------------------------------------

const COASTAL_GLASS_COLORS = ['#69a0c7', '#7ab2d6', '#5a90b8', '#83bad9', '#6e9ec2'];
const COASTAL_WHITE_COLORS = ['#edf0f2', '#e4e9ed', '#f2efe9', '#dce5ec', '#e8e5df'];
const OLD_TOWN_WALL_COLORS = ['#eadfd0', '#e3d5c1', '#dcd0bc', '#ece4d8', '#d9c7ad'];
const ANCIENT_BRICK_COLORS = ['#a7a299', '#99958d', '#b4aea4', '#8e8b84', '#c2bbb0'];
const ANCIENT_TILE_COLORS = ['#3b424b', '#464d56', '#333a42', '#4c5057'];
const IMPERIAL_ROOF_COLORS = ['#b98d3c', '#3c454f', '#9c7834', '#444c56'];
const OLD_TOWN_ROOF_COLORS = ['#474c54', '#59443c', '#3d454e', '#764839', '#4f4944'];
const COURTYARD_WALL_COLORS = ['#c88e74', '#d4aa88', '#c6997a', '#d7c5af', '#bd866d'];
const HILL_VILLA_WALL_COLORS = ['#ece3d5', '#e4d8c5', '#dfd0ba', '#f0e9dd'];
const HILL_VILLA_ROOF_COLORS = ['#8a513b', '#6d4b3d', '#545861', '#7d4d3a'];

function pick<T>(arr: ReadonlyArray<T>, seed: number, salt: string, key: string): T {
  return arr[Math.floor(sample(seed, salt, key) * arr.length) % arr.length];
}

// --- 1. Chinese Ancient Courtyard (《营造法式》 Siheyuan & Imperial Hall) CGA Grammar ---

function buildChineseSiheyuanGrammar(
  pid: string,
  spec: WorldSpec,
  district: DistrictSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  southFacing: boolean,
  overrideFacadeStyle?: 'suzhou_white_plaster' | 'ancient_grey_brick' | 'plaster_timber',
): {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  skylineTier?: BuildingSkylineTier;
  eraPalette?: string;
  parts: BuildingPart[];
  floors: number;
  yingzao: YingzaoMeta;
} {
  const parts: BuildingPart[] = [];
  const isImperial = district.style === 'ancient_imperial' && !overrideFacadeStyle;
  const isCanal = district.style === 'ancient_canal' || overrideFacadeStyle === 'suzhou_white_plaster';
  const std = spec.ancientStandards;
  const dynasty = std?.dynasty ?? 'song_yingzao';
  const juzheStrength = std?.juzheStrength ?? 0.75;
  const dougongEnabled = std?.dougongEnabled ?? true;
  const xumizuoEnabled = std?.xumizuoEnabled ?? true;
  const simpleMode = spec.parcelDetail?.courtyardMode === 'simple_block';

  const roofColor = isImperial
    ? pick(IMPERIAL_ROOF_COLORS, seed, 'imp_rc', pid)
    : pick(ANCIENT_TILE_COLORS, seed, 'anc_rc', pid);
  const facadeStyle: FacadeStyle =
    overrideFacadeStyle ??
    (isImperial
      ? 'ancient_vermilion_wood'
      : isCanal
        ? 'suzhou_white_plaster'
        : 'ancient_grey_brick');
  const wallColor =
    facadeStyle === 'ancient_vermilion_wood'
      ? '#8e382e'
      : facadeStyle === 'suzhou_white_plaster'
        ? pick(['#f3f0e8', '#ece8df', '#f6f3ec', '#e8e4db'], seed, 'sz_wc', pid)
        : facadeStyle === 'plaster_timber'
          ? pick(OLD_TOWN_WALL_COLORS, seed, 'can_wc', pid)
          : pick(ANCIENT_BRICK_COLORS, seed, 'anc_wc', pid);
  const encWallColor =
    facadeStyle === 'suzhou_white_plaster'
      ? '#ede9e0'
      : facadeStyle === 'plaster_timber'
        ? '#cbc1b1'
        : '#9c978e';

  // Full enclosed multi-building Siheyuan or Imperial Hall compound on parcels >= 11.5m x 11.5m
  if (!simpleMode && w >= 11.5 && d >= 11.5) {
    const caiGrade: CaiGrade = isImperial
      ? ((w >= 20 ? (std?.imperialCaiGrade ?? 1) : Math.min(3, (std?.imperialCaiGrade ?? 1) + 1)) as CaiGrade)
      : ((w >= 18 && d >= 18
          ? Math.max(5, (std?.residentialCaiGrade ?? 6) - 1)
          : (std?.residentialCaiGrade ?? 6)) as CaiGrade);

    const wallH = isImperial ? 3.2 : 2.6;
    const wallT = 0.65;
    const gateW = clamp(w * 0.25, 3.4, 5.8);
    const gateD = clamp(d * 0.16, 2.8, 4.2);

    const mainW = clamp(w * (w >= 17 ? 0.68 : 0.78), 6.8, w - 2.0);
    const mainD = clamp(d * 0.34, 4.6, 9.8);
    const yingzao = solveYingzaoStructure({
      caiGrade,
      dynasty,
      maxWidth: mainW,
      maxDepth: mainD,
      juzheStrength,
      dougongEnabled,
      xumizuoEnabled,
      southFacing,
    });
    const mainRoofProfile = roofProfileFromYingzao(yingzao);

    // Gate & wing roof profiles (Grade 7/8 subordinate rules)
    const wingMeta = solveYingzaoStructure({
      caiGrade: isImperial ? 5 : 7,
      dynasty,
      maxWidth: clamp(d - mainD - gateD - 3.6, 4.2, 11.5),
      maxDepth: clamp(w * 0.22, 3.2, 5.2),
      juzheStrength: juzheStrength * 0.9,
      dougongEnabled: false,
      xumizuoEnabled: false,
      southFacing,
    });
    const wingRoofProfile = roofProfileFromYingzao(wingMeta);

    // 1. Perimeter courtyard screen walls (West, East, North)
    const westWallPos = localToWorld(cx, cz, -(w - wallT) * 0.5, 0, rotY);
    const eastWallPos = localToWorld(cx, cz, (w - wallT) * 0.5, 0, rotY);
    const northWallPos = localToWorld(cx, cz, 0, -(d - wallT) * 0.5, rotY);
    parts.push(
      {
        kind: 'courtyard_wall',
        x: westWallPos.x,
        z: westWallPos.z,
        baseY: slabY,
        width: wallT,
        height: wallH,
        depth: d,
        rotationY: rotY,
        floors: 0,
        color: encWallColor,
        accentColor: roofColor,
        hasWindows: false,
      },
      {
        kind: 'courtyard_wall',
        x: eastWallPos.x,
        z: eastWallPos.z,
        baseY: slabY,
        width: wallT,
        height: wallH,
        depth: d,
        rotationY: rotY,
        floors: 0,
        color: encWallColor,
        accentColor: roofColor,
        hasWindows: false,
      },
      {
        kind: 'courtyard_wall',
        x: northWallPos.x,
        z: northWallPos.z,
        baseY: slabY,
        width: w,
        height: wallH,
        depth: wallT,
        rotationY: rotY,
        floors: 0,
        color: encWallColor,
        accentColor: roofColor,
        hasWindows: false,
      },
    );

    // 2. South Entry: Imperial axial gatehouse OR authentic Siheyuan 东南巽位 (+X, +Z) gate + 影壁 + 倒座房
    if (isImperial) {
      const frontSideLen = Math.max(1.2, (w - gateW) * 0.5);
      const fLeftPos = localToWorld(cx, cz, -(gateW + frontSideLen) * 0.5, (d - wallT) * 0.5, rotY);
      const fRightPos = localToWorld(cx, cz, (gateW + frontSideLen) * 0.5, (d - wallT) * 0.5, rotY);
      const gatePos = localToWorld(cx, cz, 0, (d - gateD) * 0.5, rotY);
      const yingbiPos = localToWorld(cx, cz, 0, (d - gateD) * 0.5 - gateD * 0.85 - 1.2, rotY);
      parts.push(
        {
          kind: 'courtyard_wall',
          x: fLeftPos.x,
          z: fLeftPos.z,
          baseY: slabY,
          width: frontSideLen,
          height: wallH,
          depth: wallT,
          rotationY: rotY,
          floors: 0,
          color: '#9c978e',
          accentColor: roofColor,
          hasWindows: false,
        },
        {
          kind: 'courtyard_wall',
          x: fRightPos.x,
          z: fRightPos.z,
          baseY: slabY,
          width: frontSideLen,
          height: wallH,
          depth: wallT,
          rotationY: rotY,
          floors: 0,
          color: '#9c978e',
          accentColor: roofColor,
          hasWindows: false,
        },
        {
          kind: 'gatehouse',
          x: gatePos.x,
          z: gatePos.z,
          baseY: slabY,
          width: gateW,
          height: 4.4,
          depth: gateD,
          rotationY: rotY,
          floors: 1,
          color: '#8d3a30',
          accentColor: '#c9a66b',
          hasWindows: false,
        },
        {
          kind: 'flying_eave_gable',
          x: gatePos.x,
          z: gatePos.z,
          baseY: slabY + 4.4,
          width: gateW + 1.5,
          height: 2.3,
          depth: gateD + 1.5,
          rotationY: rotY,
          floors: 0,
          color: roofColor,
          hasWindows: false,
          roofProfile: wingRoofProfile,
        },
        {
          kind: 'yingbi_screen',
          x: yingbiPos.x,
          z: yingbiPos.z,
          baseY: slabY,
          width: Math.min(gateW * 0.9, 4.4),
          height: 2.8,
          depth: 0.55,
          rotationY: rotY,
          floors: 0,
          color: '#a89f92',
          accentColor: '#9b3a2e',
          hasWindows: false,
        },
      );
    } else {
      // Authentic Siheyuan: 东南巽位 (+X, +Z) Ruyi Gate + inner 影壁 + South 倒座房 opposite hall!
      const seGateX = w * 0.5 - gateW * 0.5 - wallT * 0.5;
      const seGateZ = d * 0.5 - gateD * 0.5;
      const gatePos = localToWorld(cx, cz, seGateX, seGateZ, rotY);
      const yingbiPos = localToWorld(cx, cz, seGateX - gateW * 0.72, seGateZ - gateD * 0.35, rotY);
      const southRemainW = Math.max(1.2, w - gateW - wallT);

      parts.push(
        {
          kind: 'gatehouse',
          x: gatePos.x,
          z: gatePos.z,
          baseY: slabY,
          width: gateW,
          height: 3.5,
          depth: gateD,
          rotationY: rotY,
          floors: 1,
          color: '#8d3a30',
          accentColor: '#c9a66b',
          hasWindows: false,
        },
        {
          kind: 'flying_eave_gable',
          x: gatePos.x,
          z: gatePos.z,
          baseY: slabY + 3.5,
          width: gateW + 1.3,
          height: 1.85,
          depth: gateD + 1.3,
          rotationY: rotY,
          floors: 0,
          color: roofColor,
          hasWindows: false,
          roofProfile: wingRoofProfile,
        },
        {
          kind: 'yingbi_screen',
          x: yingbiPos.x,
          z: yingbiPos.z,
          baseY: slabY,
          width: 0.5,
          height: 2.5,
          depth: Math.min(gateD * 0.92, 3.2),
          rotationY: rotY,
          floors: 0,
          color: '#a39d92',
          accentColor: roofColor,
          hasWindows: false,
        },
      );

      // 倒座房 (south opposite house west of SE gate) when enough south frontage remains
      if (southRemainW >= 5.5) {
        const daoW = southRemainW - 0.8;
        const daoD = clamp(gateD * 0.95, 2.8, 4.0);
        const daoPos = localToWorld(cx, cz, -(gateW * 0.5) - 0.2, d * 0.5 - daoD * 0.5 - 0.15, rotY);
        parts.push(
          {
            kind: 'wing',
            x: daoPos.x,
            z: daoPos.z,
            baseY: slabY + 0.2,
            width: daoW,
            height: 3.0,
            depth: daoD,
            rotationY: rotY,
            floors: 1,
            color: wallColor,
            hasWindows: true,
          },
          {
            kind: 'flying_eave_gable',
            x: daoPos.x,
            z: daoPos.z,
            baseY: slabY + 3.2,
            width: daoW + 1.0,
            height: 1.65,
            depth: daoD + 1.1,
            rotationY: rotY,
            floors: 0,
            color: roofColor,
            hasWindows: false,
            roofProfile: wingRoofProfile,
          },
        );
      } else {
        const sWallPos = localToWorld(cx, cz, -(gateW * 0.5), (d - wallT) * 0.5, rotY);
        parts.push({
          kind: 'courtyard_wall',
          x: sWallPos.x,
          z: sWallPos.z,
          baseY: slabY,
          width: southRemainW,
          height: wallH,
          depth: wallT,
          rotationY: rotY,
          floors: 0,
          color: '#9c978e',
          accentColor: roofColor,
          hasWindows: false,
        });
      }

      // 垂花门 (Chuihua inner festooned gate) dividing outer & inner courts on deep compounds
      if (d >= 15.5) {
        const chPos = localToWorld(cx, cz, 0, d * 0.5 - gateD - 2.3, rotY);
        parts.push({
          kind: 'chuihua_gate',
          x: chPos.x,
          z: chPos.z,
          baseY: slabY,
          width: clamp(w * 0.24, 3.2, 4.8),
          height: 3.4,
          depth: 2.2,
          rotationY: rotY,
          floors: 1,
          color: '#963b30',
          accentColor: '#3f766b',
          hasWindows: false,
          roofProfile: wingRoofProfile,
        });
      }
    }

    // 3. Raised Plinth (须弥座 for Imperial, 台基 for Siheyuan) + North Main Hall (正房 / 大殿)
    const terraceH = yingzao.plinthHeight;
    const mainFloors = isImperial
      ? clamp(Math.round(sampleRange(seed, 'imp_fl', 2, 3.2, pid)), 2, 3)
      : 1;
    const bodyH = isImperial
      ? Math.max(yingzao.colHeight * (mainFloors >= 2 ? 1.55 : 1.0), 4.6)
      : yingzao.colHeight;
    const mainLocalZ = -(d - mainD) * 0.5 + wallT + 0.6;
    const mainPos = localToWorld(cx, cz, 0, mainLocalZ, rotY);

    if (isImperial && xumizuoEnabled) {
      parts.push(
        {
          kind: 'xumizuo_plinth',
          x: mainPos.x,
          z: mainPos.z,
          baseY: slabY,
          width: mainW + 2.2,
          height: terraceH,
          depth: mainD + 2.6,
          rotationY: rotY,
          floors: 0,
          color: '#e3ddd1',
          accentColor: '#c9c1b2',
          hasWindows: false,
        },
        {
          kind: 'balustrade',
          x: mainPos.x,
          z: mainPos.z,
          baseY: slabY + terraceH,
          width: mainW + 2.1,
          height: 1.05,
          depth: mainD + 2.5,
          rotationY: rotY,
          floors: 0,
          color: '#ebe6dc',
          hasWindows: false,
        },
      );
      const danbiPos = localToWorld(cx, cz, 0, mainLocalZ + (mainD + 2.6) * 0.5 + 1.1, rotY);
      parts.push({
        kind: 'danbi_ramp',
        x: danbiPos.x,
        z: danbiPos.z,
        baseY: slabY,
        width: clamp(yingzao.mingJian * 0.85, 2.4, 4.4),
        height: terraceH,
        depth: 2.3,
        rotationY: rotY,
        floors: 0,
        color: '#e5dfd3',
        accentColor: '#c6aa6b',
        hasWindows: false,
      });
    } else {
      parts.push({
        kind: 'stone_terrace',
        x: mainPos.x,
        z: mainPos.z,
        baseY: slabY,
        width: mainW + 1.4,
        height: terraceH,
        depth: mainD + 1.6,
        rotationY: rotY,
        floors: 0,
        color: '#d4cec2',
        hasWindows: false,
      });
    }

    parts.push({
      kind: 'colonnade_bay',
      x: mainPos.x,
      z: mainPos.z,
      baseY: slabY + terraceH,
      width: mainW,
      height: bodyH,
      depth: mainD,
      rotationY: rotY,
      floors: mainFloors,
      bays: yingzao.bays,
      color: wallColor,
      accentColor: '#7a332a',
      hasWindows: true,
    });

    let roofBaseY = slabY + terraceH + bodyH;
    if (yingzao.dougongHeight > 0) {
      parts.push({
        kind: 'dougong_band',
        x: mainPos.x,
        z: mainPos.z,
        baseY: roofBaseY,
        width: mainW + 0.65,
        height: yingzao.dougongHeight,
        depth: mainD + 0.65,
        rotationY: rotY,
        floors: 0,
        bays: yingzao.bays,
        color: '#9c3b2e',
        accentColor: '#3c7a6e',
        hasWindows: false,
      });
      roofBaseY += yingzao.dougongHeight;
    }

    parts.push({
      kind: isImperial || yingzao.roofStyle === 'double_wudian' || yingzao.roofStyle === 'double_xieshan'
        ? 'double_eave_roof'
        : yingzao.roofStyle === 'wudian' || yingzao.roofStyle === 'xieshan'
          ? 'flying_eave_hip'
          : 'flying_eave_gable',
      x: mainPos.x,
      z: mainPos.z,
      baseY: roofBaseY,
      width: mainW + yingzao.eaveOverhang * 2,
      height: clamp(mainD * yingzao.juzheRatio * (isImperial ? 1.45 : 1.25), 2.3, 5.8),
      depth: mainD + yingzao.eaveOverhang * 2,
      rotationY: rotY,
      floors: 0,
      color: roofColor,
      accentColor: isImperial ? '#d4ad55' : '#656c75',
      hasWindows: false,
      roofProfile: mainRoofProfile,
    });

    // Flanking 耳房 (ear rooms) on wide compounds
    const sideSpace = (w - mainW) * 0.5 - wallT - 0.6;
    if (sideSpace >= 2.2) {
      const earW = clamp(sideSpace, 2.2, 3.8);
      const earD = mainD * 0.72;
      const earH = bodyH * 0.72;
      for (const sgn of [-1, 1] as const) {
        const ep = localToWorld(cx, cz, sgn * (mainW * 0.5 + earW * 0.5 + 0.15), mainLocalZ, rotY);
        parts.push({
          kind: 'ear_room',
          x: ep.x,
          z: ep.z,
          baseY: slabY + terraceH * 0.5,
          width: earW,
          height: earH,
          depth: earD,
          rotationY: rotY,
          floors: 1,
          color: wallColor,
          accentColor: roofColor,
          hasWindows: true,
          roofProfile: wingRoofProfile,
        });
      }
    }

    // 4. Symmetrical 东西厢房 (East & West Side Wings) + 抄手游廊 (Corridor Veranda)
    const wingW = clamp(w * 0.21, 3.0, 5.0);
    const wingD = clamp(d - mainD - gateD - 3.8, 4.0, 11.5);
    if (wingD >= 4.0) {
      const wingH = isImperial ? 3.8 : 3.1;
      const wingCenterZ = (mainD - gateD) * 0.3;
      const westWingPos = localToWorld(cx, cz, -(w - wingW) * 0.5 + wallT + 0.3, wingCenterZ, rotY);
      const eastWingPos = localToWorld(cx, cz, (w - wingW) * 0.5 - wallT - 0.3, wingCenterZ, rotY);
      for (const [sgn, wp] of [[-1, westWingPos], [1, eastWingPos]] as const) {
        parts.push(
          {
            kind: 'wing',
            x: wp.x,
            z: wp.z,
            baseY: slabY + 0.3,
            width: wingW,
            height: wingH,
            depth: wingD,
            rotationY: rotY,
            floors: 1,
            color: isImperial ? '#a04438' : wallColor,
            hasWindows: true,
          },
          {
            kind: 'flying_eave_gable',
            x: wp.x,
            z: wp.z,
            baseY: slabY + 0.3 + wingH,
            width: wingD + 1.2,
            height: clamp(wingW * 0.42, 1.6, 2.6),
            depth: wingW + 1.2,
            rotationY: rotY + Math.PI * 0.5,
            floors: 0,
            color: roofColor,
            hasWindows: false,
            roofProfile: wingRoofProfile,
          },
        );

        // 抄手游廊 (covered timber veranda along inner courtyard side of each wing)
        const corPos = localToWorld(
          cx,
          cz,
          sgn * ((w * 0.5 - wallT - 0.3 - wingW) - 0.75),
          wingCenterZ,
          rotY,
        );
        parts.push({
          kind: 'corridor_veranda',
          x: corPos.x,
          z: corPos.z,
          baseY: slabY + 0.25,
          width: 1.35,
          height: 2.75,
          depth: wingD + 1.4,
          rotationY: rotY,
          floors: 0,
          color: '#8f3a2e',
          accentColor: roofColor,
          hasWindows: false,
        });
      }
    }

    return {
      typology: isImperial ? 'imperial_hall' : 'siheyuan_compound',
      facadeStyle,
      parts,
      floors: mainFloors,
      yingzao,
    };
  }

  // Compact ancient canal shophouse / hutong courtyard house (still full Yingzao Grade 6-7!)
  const caiGrade: CaiGrade = Math.min(8, Math.max(5, (std?.residentialCaiGrade ?? 6) + 1)) as CaiGrade;
  const yingzao = solveYingzaoStructure({
    caiGrade,
    dynasty,
    maxWidth: w,
    maxDepth: d,
    juzheStrength,
    dougongEnabled: false,
    xumizuoEnabled: false,
    southFacing,
  });
  const roofProfile = roofProfileFromYingzao(yingzao);
  const floors = clamp(Math.round(sampleRange(seed, 'sh_fl', 1, 2.4, pid)), 1, 2);
  const h = Math.max(yingzao.colHeight, floors * 3.0);
  parts.push(
    {
      kind: 'colonnade_bay',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: h,
      depth: d,
      rotationY: rotY,
      floors,
      bays: yingzao.bays,
      color: wallColor,
      hasWindows: true,
    },
    {
      kind: sample(seed, 'sh_rk', pid) < 0.68 ? 'flying_eave_gable' : 'flying_eave_hip',
      x: cx,
      z: cz,
      baseY: slabY + h,
      width: w + yingzao.eaveOverhang * 1.6,
      height: clamp(Math.min(w, d) * yingzao.juzheRatio * 1.3, 1.9, 3.6),
      depth: d + yingzao.eaveOverhang * 1.6,
      rotationY: rotY,
      floors: 0,
      color: roofColor,
      hasWindows: false,
      roofProfile,
    },
  );

  return { typology: 'pitched_old_town', facadeStyle, parts, floors, yingzao };
}

// --- 2. CS2 Modern Coastal Skyscraper & Oceanfront Terrace CGA Grammar ---

function buildCoastalSkyscraperGrammar(
  parcel: CityParcel,
  district: DistrictSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
): { typology: BuildingTypology; facadeStyle: FacadeStyle; parts: BuildingPart[]; floors: number } {
  const parts: BuildingPart[] = [];
  const pid = parcel.id;
  const distToCenter = Math.hypot(cx - district.center[0], cz - district.center[1]);
  const centerFactor = clamp(1 - distToCenter / Math.max(60, district.radius * 1.15), 0, 1);
  const cornerBonus = parcel.isCornerLot ? 0.14 : 0;

  const floorRange = Math.max(1, district.maxFloors - district.minFloors);
  const rawFloors =
    district.minFloors +
    floorRange * (0.22 + 0.52 * centerFactor + cornerBonus + 0.3 * sample(seed, 'ccbd_fl', pid));
  const totalFloors = clamp(Math.round(rawFloors), district.minFloors, district.maxFloors);
  const floorH = 3.7;

  const isGlass = sample(seed, 'ccbd_mat', pid) < 0.78;
  const facadeStyle: FacadeStyle = isGlass ? 'coastal_glass' : 'coastal_white_concrete';
  const shaftColor = isGlass
    ? pick(COASTAL_GLASS_COLORS, seed, 'ccbd_gc', pid)
    : pick(COASTAL_WHITE_COLORS, seed, 'ccbd_wc', pid);
  const baseColor = pick(COASTAL_WHITE_COLORS, seed, 'ccbd_bc', pid);

  // 1. Street-level retail colonnade base + 2-floor wide podium
  const colonnadeH = 4.8;
  const podiumFloors = Math.min(3, Math.max(1, Math.floor(totalFloors * 0.12)));
  const podiumH = podiumFloors * 3.9;

  parts.push({
    kind: 'colonnade_base',
    x: cx,
    z: cz,
    baseY: slabY,
    width: w,
    height: colonnadeH,
    depth: d,
    rotationY: rotY,
    floors: 1,
    color: baseColor,
    accentColor: '#4c657d',
    hasWindows: true,
  });
  parts.push({
    kind: 'podium',
    x: cx,
    z: cz,
    baseY: slabY + colonnadeH,
    width: w * 0.96,
    height: podiumH,
    depth: d * 0.96,
    rotationY: rotY,
    floors: podiumFloors,
    color: baseColor,
    hasWindows: true,
  });

  // 2. Sleek chamfered glass shaft + upper setback tier + mechanical recess
  const remFloors = Math.max(4, totalFloors - podiumFloors - 1);
  const lowerFloors = Math.max(3, Math.round(remFloors * 0.68));
  const upperFloors = Math.max(2, remFloors - lowerFloors);
  const lowerH = lowerFloors * floorH;
  const upperH = upperFloors * floorH;

  const sw = clamp(w * sampleRange(seed, 'ccbd_sw', 0.62, 0.78, pid), 8.5, w - 1.2);
  const sd = clamp(d * sampleRange(seed, 'ccbd_sd', 0.62, 0.78, pid), 8.5, d - 1.2);
  const shiftX = (sample(seed, 'ccbd_sx', pid) - 0.5) * (w - sw) * 0.35;
  const shiftZ = (sample(seed, 'ccbd_sz', pid) - 0.5) * (d - sd) * 0.35;
  const sPos = localToWorld(cx, cz, shiftX, shiftZ, rotY);

  let curY = slabY + colonnadeH + podiumH;
  parts.push({
    kind: 'chamfered_tower',
    x: sPos.x,
    z: sPos.z,
    baseY: curY,
    width: sw,
    height: lowerH,
    depth: sd,
    rotationY: rotY,
    floors: lowerFloors,
    color: shaftColor,
    accentColor: '#dcecf7',
    hasWindows: true,
  });
  curY += lowerH;

  // Recessed mechanical shadow band on tall towers
  if (totalFloors >= 14) {
    parts.push({
      kind: 'parapet_roof',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.88,
      height: 1.8,
      depth: sd * 0.88,
      rotationY: rotY,
      floors: 0,
      color: '#465463',
      hasWindows: false,
    });
    curY += 1.8;
  }

  const uw = sw * 0.82;
  const ud = sd * 0.82;
  parts.push({
    kind: 'chamfered_tower',
    x: sPos.x,
    z: sPos.z,
    baseY: curY,
    width: uw,
    height: upperH,
    depth: ud,
    rotationY: rotY,
    floors: upperFloors,
    color: shaftColor,
    accentColor: '#e6f3fc',
    hasWindows: true,
  });
  curY += upperH;

  // 3. Sculptural crown fins + helipad or spire
  parts.push({
    kind: 'crown_fins',
    x: sPos.x,
    z: sPos.z,
    baseY: curY,
    width: uw * 0.94,
    height: 3.4,
    depth: ud * 0.94,
    rotationY: rotY,
    floors: 0,
    color: '#dce7f0',
    accentColor: '#5c8cb5',
    hasWindows: false,
  });

  if (totalFloors >= 22 && sample(seed, 'ccbd_top', pid) < 0.45) {
    parts.push({
      kind: 'spire',
      x: sPos.x,
      z: sPos.z,
      baseY: curY + 3.4,
      width: 1.3,
      height: 14,
      depth: 1.3,
      rotationY: rotY,
      floors: 0,
      color: '#e5eef5',
      hasWindows: false,
    });
  } else if (totalFloors >= 16) {
    parts.push({
      kind: 'helipad',
      x: sPos.x,
      z: sPos.z,
      baseY: curY + 0.6,
      width: Math.min(uw * 0.68, 11),
      height: 0.6,
      depth: Math.min(ud * 0.68, 11),
      rotationY: rotY,
      floors: 0,
      color: '#5a6672',
      accentColor: '#f0d878',
      hasWindows: false,
    });
  } else {
    parts.push({
      kind: 'hvac_unit',
      x: sPos.x,
      z: sPos.z,
      baseY: curY + 0.4,
      width: Math.max(2.6, uw * 0.34),
      height: 2.0,
      depth: Math.max(2.6, ud * 0.34),
      rotationY: rotY,
      floors: 0,
      color: '#737f8c',
      hasWindows: false,
    });
  }

  return { typology: 'coastal_skyscraper', facadeStyle, parts, floors: totalFloors };
}

function buildOceanfrontTerraceGrammar(
  pid: string,
  district: DistrictSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  overrideFloors?: number,
  overrideFacadeStyle?: 'coastal_white_concrete' | 'warm_limestone',
): {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  skylineTier?: BuildingSkylineTier;
  eraPalette?: string;
  parts: BuildingPart[];
  floors: number;
} {
  const parts: BuildingPart[] = [];
  const totalFloors =
    overrideFloors !== undefined
      ? clamp(Math.round(overrideFloors), 2, Math.max(district.maxFloors, 10))
      : clamp(
          Math.round(sampleRange(seed, 'oterr_fl', district.minFloors, district.maxFloors + 0.99, pid)),
          district.minFloors,
          district.maxFloors,
        );
  const floorH = 3.35;
  const facadeStyle: FacadeStyle =
    overrideFacadeStyle ??
    (sample(seed, 'oterr_fs', pid) < 0.6 ? 'coastal_white_concrete' : 'warm_limestone');
  const whiteTint =
    facadeStyle === 'warm_limestone'
      ? pick(['#dfd5c2', '#d7cab4', '#e6decb', '#cfc0a6'], seed, 'oterr_wl', pid)
      : pick(COASTAL_WHITE_COLORS, seed, 'oterr_wc', pid);
  const glassAccent = pick(COASTAL_GLASS_COLORS, seed, 'oterr_gc', pid);

  const tierCount = totalFloors >= 6 ? 3 : 2;
  const floorsPerTier = Math.max(1, Math.floor(totalFloors / tierCount));
  let curY = slabY;

  for (let t = 0; t < tierCount; t++) {
    const fl = t === tierCount - 1 ? Math.max(1, totalFloors - floorsPerTier * (tierCount - 1)) : floorsPerTier;
    const h = fl * floorH;
    const depthFrac = 1 - t * 0.22;
    const widthFrac = 1 - t * 0.08;
    const td = Math.max(5.5, d * depthFrac);
    const tw = Math.max(6.5, w * widthFrac);
    // Step upper tiers backward (-Z) so cascading sunlit terraces open toward the street/bay (+Z)
    const shiftZ = -(d - td) * 0.48;
    const pos = localToWorld(cx, cz, 0, shiftZ, rotY);

    parts.push({
      kind: 'terraced_balcony',
      x: pos.x,
      z: pos.z,
      baseY: curY,
      width: tw,
      height: h,
      depth: td,
      rotationY: rotY,
      floors: fl,
      color: whiteTint,
      accentColor: glassAccent,
      hasWindows: true,
    });
    curY += h;
  }

  const topD = Math.max(5.5, d * (1 - (tierCount - 1) * 0.22));
  const topW = Math.max(6.5, w * (1 - (tierCount - 1) * 0.08));
  const topPos = localToWorld(cx, cz, 0, -(d - topD) * 0.48, rotY);
  parts.push({
    kind: 'parapet_roof',
    x: topPos.x,
    z: topPos.z,
    baseY: curY,
    width: topW + 0.3,
    height: 0.9,
    depth: topD + 0.3,
    rotationY: rotY,
    floors: 0,
    color: '#cfd8df',
    hasWindows: false,
  });

  return {
    typology: 'oceanfront_terrace',
    facadeStyle,
    skylineTier: totalFloors >= 8 ? 'avenue_midrise' : 'streetwall',
    eraPalette: facadeStyle === 'warm_limestone' ? 'limestone_coastal_terrace' : 'white_coastal_terrace',
    parts,
    floors: totalFloors,
  };
}

// --- 3. Landmarks & Preserved V1 District Typologies ---

function buildLandmarkMassing(
  landmark: LandmarkSpec,
  spec: WorldSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  isAncientCity: boolean,
  southFacing: boolean,
): {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  parts: BuildingPart[];
  floors: number;
  yingzao?: YingzaoMeta;
} {
  const parts: BuildingPart[] = [];
  const std = spec.ancientStandards;
  const dynasty = std?.dynasty ?? 'song_yingzao';
  const juzheStrength = std?.juzheStrength ?? 0.78;

  if (landmark.kind === 'pagoda') {
    const tiers = isAncientCity ? 6 : 5;
    const baseSize = Math.min(w, d, 18);
    const yingzao = solveYingzaoStructure({
      caiGrade: Math.min(3, Math.max(1, (std?.imperialCaiGrade ?? 1) + 1)) as CaiGrade,
      dynasty,
      maxWidth: baseSize,
      maxDepth: baseSize,
      juzheStrength,
      dougongEnabled: std?.dougongEnabled ?? true,
      xumizuoEnabled: std?.xumizuoEnabled ?? true,
      southFacing,
      roofStyleOverride: 'xieshan',
    });
    const roofProfile = roofProfileFromYingzao(yingzao);
    let curY = slabY;

    // Waisted Xumizuo stone platform
    parts.push({
      kind: isAncientCity ? 'xumizuo_plinth' : 'stone_terrace',
      x: cx,
      z: cz,
      baseY: curY,
      width: baseSize + 3.2,
      height: Math.max(2.2, yingzao.plinthHeight),
      depth: baseSize + 3.2,
      rotationY: rotY,
      floors: 0,
      color: '#ded7c8',
      hasWindows: false,
    });
    curY += Math.max(2.2, yingzao.plinthHeight);

    for (let t = 0; t < tiers; t++) {
      const shrink = 1 - t * 0.115;
      const bodyW = Math.max(4.6, baseSize * shrink);
      const tierH = Math.max(4.2, ((landmark.height ?? 48) * 0.72) / tiers);
      parts.push({
        kind: 'shaft',
        x: cx,
        z: cz,
        baseY: curY,
        width: bodyW,
        height: tierH,
        depth: bodyW,
        rotationY: rotY,
        floors: 1,
        color: isAncientCity ? '#9b3f33' : '#d9c5a9',
        accentColor: '#c9a66b',
        hasWindows: true,
      });
      curY += tierH;
      parts.push({
        kind: 'pagoda_eave',
        x: cx,
        z: cz,
        baseY: curY - 0.3,
        width: bodyW * 1.46,
        height: 2.1,
        depth: bodyW * 1.46,
        rotationY: rotY,
        floors: 0,
        color: '#3c4550',
        accentColor: '#c79d4b',
        hasWindows: false,
        roofProfile,
      });
      curY += 1.5;
    }
    parts.push({
      kind: 'spire',
      x: cx,
      z: cz,
      baseY: curY,
      width: 1.5,
      height: 8.5,
      depth: 1.5,
      rotationY: rotY,
      floors: 0,
      color: '#d4af5e',
      hasWindows: false,
    });
    return {
      typology: 'pagoda',
      facadeStyle: isAncientCity ? 'ancient_vermilion_wood' : 'plaster_timber',
      parts,
      floors: tiers * 2,
      ...(isAncientCity ? { yingzao } : {}),
    };
  }

  if (landmark.kind === 'tower') {
    if (spec.geography.cityLayoutMode === 'chicago_loop') {
      const targetFloors = clamp(Math.round((landmark.height ?? 192) / 3.7), 44, 52);
      return buildBundledTubeSupertallGrammar(
        landmark.id,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        targetFloors,
        true,
      );
    }
    const targetH = landmark.height ?? 140;
    const podH = 12;
    const shaft1H = targetH * 0.46;
    const shaft2H = targetH * 0.28;
    const crownH = targetH * 0.11;
    parts.push(
      {
        kind: 'colonnade_base',
        x: cx,
        z: cz,
        baseY: slabY,
        width: w,
        height: 5.5,
        depth: d,
        rotationY: rotY,
        floors: 1,
        color: '#e6ecf2',
        hasWindows: true,
      },
      {
        kind: 'podium',
        x: cx,
        z: cz,
        baseY: slabY + 5.5,
        width: w * 0.94,
        height: podH - 5.5,
        depth: d * 0.94,
        rotationY: rotY,
        floors: 2,
        color: '#c9d7e3',
        hasWindows: true,
      },
      {
        kind: 'chamfered_tower',
        x: cx,
        z: cz,
        baseY: slabY + podH,
        width: w * 0.72,
        height: shaft1H,
        depth: d * 0.72,
        rotationY: rotY,
        floors: Math.max(6, Math.round(shaft1H / 3.8)),
        color: '#6498c2',
        hasWindows: true,
      },
      {
        kind: 'chamfered_tower',
        x: cx,
        z: cz,
        baseY: slabY + podH + shaft1H,
        width: w * 0.54,
        height: shaft2H,
        depth: d * 0.54,
        rotationY: rotY,
        floors: Math.max(4, Math.round(shaft2H / 3.8)),
        color: '#79add6',
        hasWindows: true,
      },
      {
        kind: 'crown_fins',
        x: cx,
        z: cz,
        baseY: slabY + podH + shaft1H + shaft2H,
        width: w * 0.42,
        height: crownH,
        depth: d * 0.42,
        rotationY: rotY,
        floors: 2,
        color: '#cfe3f5',
        hasWindows: true,
      },
      {
        kind: 'spire',
        x: cx,
        z: cz,
        baseY: slabY + podH + shaft1H + shaft2H + crownH,
        width: 2.0,
        height: 20,
        depth: 2.0,
        rotationY: rotY,
        floors: 0,
        color: '#e5eff7',
        hasWindows: false,
      },
    );
    return {
      typology: 'coastal_skyscraper',
      facadeStyle: 'coastal_glass',
      parts,
      floors: Math.round(targetH / 3.8),
    };
  }

  // Drum Tower (鼓楼) inside Chinese Ancient City (Grade 1-2 《营造法式》 Imperial Pavilion)
  if (isAncientCity) {
    const yingzao = solveYingzaoStructure({
      caiGrade: (std?.imperialCaiGrade ?? 1) as CaiGrade,
      dynasty,
      maxWidth: w * 0.86,
      maxDepth: d * 0.8,
      juzheStrength,
      dougongEnabled: std?.dougongEnabled ?? true,
      xumizuoEnabled: std?.xumizuoEnabled ?? true,
      southFacing,
      roofStyleOverride: 'double_xieshan',
    });
    const roofProfile = roofProfileFromYingzao(yingzao);
    const baseH = 7.4;
    const hallH = Math.max(9.2, yingzao.colHeight * 2.1);
    const dgH = Math.max(1.2, yingzao.dougongHeight);
    const danbiPos = localToWorld(cx, cz, 0, d * 0.5 + 1.3, rotY);

    parts.push(
      {
        kind: 'xumizuo_plinth',
        x: cx,
        z: cz,
        baseY: slabY,
        width: w,
        height: baseH,
        depth: d,
        rotationY: rotY,
        floors: 2,
        color: '#cbc1b0',
        accentColor: '#e2d9c9',
        hasWindows: false,
      },
      {
        kind: 'balustrade',
        x: cx,
        z: cz,
        baseY: slabY + baseH,
        width: w * 0.98,
        height: 1.1,
        depth: d * 0.98,
        rotationY: rotY,
        floors: 0,
        color: '#ece6db',
        hasWindows: false,
      },
      {
        kind: 'danbi_ramp',
        x: danbiPos.x,
        z: danbiPos.z,
        baseY: slabY,
        width: Math.min(w * 0.24, 5.2),
        height: baseH * 0.48,
        depth: 2.8,
        rotationY: rotY,
        floors: 0,
        color: '#e6dfd2',
        accentColor: '#c9a66b',
        hasWindows: false,
      },
      {
        kind: 'colonnade_bay',
        x: cx,
        z: cz,
        baseY: slabY + baseH,
        width: w * 0.84,
        height: hallH,
        depth: d * 0.78,
        rotationY: rotY,
        floors: 2,
        bays: yingzao.bays,
        color: '#9c3a2f',
        accentColor: '#d4af5e',
        hasWindows: true,
      },
      {
        kind: 'dougong_band',
        x: cx,
        z: cz,
        baseY: slabY + baseH + hallH,
        width: w * 0.88,
        height: dgH,
        depth: d * 0.82,
        rotationY: rotY,
        floors: 0,
        bays: yingzao.bays,
        color: '#9a362b',
        accentColor: '#3a7a6d',
        hasWindows: false,
      },
      {
        kind: 'double_eave_roof',
        x: cx,
        z: cz,
        baseY: slabY + baseH + hallH + dgH,
        width: w * 1.06,
        height: 6.8,
        depth: d * 0.98,
        rotationY: rotY,
        floors: 0,
        color: '#3b434d',
        accentColor: '#d6ac50',
        hasWindows: false,
        roofProfile,
      },
    );
    return {
      typology: 'imperial_hall',
      facadeStyle: 'ancient_vermilion_wood',
      parts,
      floors: 4,
      yingzao,
    };
  }

  // Modern civic museum / cultural pavilion (Millennium Park Pavilion on Chicago Loop!)
  if (spec.geography.cityLayoutMode === 'chicago_loop') {
    return buildCivicPavilionGrammar(landmark.id, cx, cz, w, d, slabY, rotY, seed, 2);
  }
  const podH = 7.2;
  const upperH = Math.max(8, (landmark.height ?? 22) - podH);
  const accent = pick(['#e5e1d8', '#d8dce0', '#ebe6dc'], seed, 'lm_col', landmark.id);
  parts.push(
    {
      kind: 'colonnade_base',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: podH,
      depth: d,
      rotationY: rotY,
      floors: 2,
      color: accent,
      hasWindows: true,
    },
    {
      kind: 'terraced_balcony',
      x: cx,
      z: cz,
      baseY: slabY + podH,
      width: w * 0.88,
      height: upperH,
      depth: d * 0.76,
      rotationY: rotY,
      floors: Math.max(2, Math.round(upperH / 4.2)),
      color: '#f0f2f4',
      accentColor: '#6da5cc',
      hasWindows: true,
    },
    {
      kind: 'crown_fins',
      x: cx,
      z: cz,
      baseY: slabY + podH + upperH,
      width: w * 0.94,
      height: 3.0,
      depth: d * 0.82,
      rotationY: rotY,
      floors: 0,
      color: '#cfdbe4',
      hasWindows: false,
    },
  );
  return { typology: 'civic_landmark', facadeStyle: 'coastal_white_concrete', parts, floors: 4 };
}

function buildDistrictMassing(
  parcel: CityParcel,
  spec: WorldSpec,
  district: DistrictSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  isAncientCity: boolean,
  southFacing: boolean,
  urbanCtx: ParcelUrbanContext,
  towerTracker: PlacedTowerTracker,
): {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  skylineTier?: BuildingSkylineTier;
  eraPalette?: string;
  parts: BuildingPart[];
  floors: number;
  yingzao?: YingzaoMeta;
} {
  const pid = parcel.id;
  const morph = spec.morphology;
  const skylineContrast = morph?.skylineContrast ?? 0.8;
  const typologyMixing = morph?.typologyMixing ?? 0.8;
  const towerSepM = Math.max(32, morph?.towerSeparationM ?? 38);

  // -------------------------------------------------------------------------
  // A. Chinese Ancient City — V4 5-Role Urban Stratification (100% 《营造法式》!)
  // -------------------------------------------------------------------------
  if (
    district.style === 'ancient_imperial' ||
    district.style === 'ancient_canal' ||
    (isAncientCity && district.style === 'old_town')
  ) {
    if (typologyMixing < 0.05) {
      return buildChineseSiheyuanGrammar(
        pid,
        spec,
        district,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        southFacing,
      );
    }

    const roleRoll = sample(seed, 'anc_role', pid);
    const isMajorFront =
      parcel.frontRoadTier === 'avenue' ||
      parcel.frontRoadTier === 'arterial' ||
      parcel.frontRoadTier === 'waterfront';
    const isNearCanal = urbanCtx.riverDist < 54;
    const isCanalDistrict = district.style === 'ancient_canal';

    // 1. Imperial Axis District: monumental axial halls (`|cx| < 30`) + flanking noble mansions & shophouses
    if (district.style === 'ancient_imperial') {
      if (Math.abs(cx) < 30 || (parcel.landUse === 'civic' && roleRoll < 0.65)) {
        const res = buildChineseSiheyuanGrammar(
          pid,
          spec,
          district,
          cx,
          cz,
          w,
          d,
          slabY,
          rotY,
          seed,
          southFacing,
        );
        return { ...res, skylineTier: 'mansion', eraPalette: 'imperial_vermilion_hall' };
      }
      if (parcel.landUse === 'commercial' || (isMajorFront && roleRoll < 0.6)) {
        return buildQilouShophouseGrammar(
          pid,
          spec,
          cx,
          cz,
          w,
          d,
          slabY,
          rotY,
          seed,
          southFacing,
          false,
          true,
        );
      }
      if (w >= 11.5 && d >= 11.5 && roleRoll < 0.72) {
        return buildMansionMultiCourtGrammar(
          pid,
          spec,
          cx,
          cz,
          w,
          d,
          slabY,
          rotY,
          seed,
          southFacing,
          false,
        );
      }
      const res = buildChineseSiheyuanGrammar(
        pid,
        spec,
        district,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        southFacing,
        roleRoll < 0.85 ? 'ancient_grey_brick' : 'plaster_timber',
      );
      return { ...res, skylineTier: 'courtyard', eraPalette: 'imperial_quarter_courtyard' };
    }

    // 2. Ward Civic Anchors (`会馆 / 寺观 / 戏台`, G3–4, 2–3F green/gold/slate Xieshan roofs, ~8–12%)
    if (
      (parcel.landUse === 'civic' && roleRoll < 0.8) ||
      (parcel.isCornerLot && isMajorFront && roleRoll < 0.16)
    ) {
      return buildWardCivicAnchorGrammar(
        pid,
        spec,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        southFacing,
      );
    }

    // 3. `二进/三进大宅院` Multi-Entry Noble Mansions (`mansion_multi_court`, Grade 5 材, ~14–18%)
    if (
      w >= 11.5 &&
      d >= 11.5 &&
      parcel.landUse !== 'civic' &&
      ((parcel.isConsolidated && roleRoll < 0.78) ||
        (parcel.landUse === 'residential' && parcel.area >= 360 && roleRoll < 0.44))
    ) {
      return buildMansionMultiCourtGrammar(
        pid,
        spec,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        southFacing,
        isCanalDistrict,
      );
    }

    // 4. `前店后宅` Commercial Shophouses (`qilou_shophouse`, 2–3F timber shopfronts, ~22–28%)
    if (
      (parcel.landUse === 'commercial' && roleRoll < 0.65) ||
      (isMajorFront && roleRoll < 0.3)
    ) {
      return buildQilouShophouseGrammar(
        pid,
        spec,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        southFacing,
        isCanalDistrict || isNearCanal,
        district.maxFloors >= 3,
      );
    }

    // 5. Suzhou `粉墙黛瓦` Canal Houses vs. Beijing `一进四合院` Grey-Brick Courtyards
    const useSuzhouWhite =
      (isCanalDistrict && sample(seed, 'anc_sz', pid) < 0.66) ||
      (isNearCanal && sample(seed, 'anc_sz2', pid) < 0.42);
    const usePlasterTimber = !useSuzhouWhite && sample(seed, 'anc_pt', pid) < 0.22;
    const facadeOverride: 'suzhou_white_plaster' | 'plaster_timber' | 'ancient_grey_brick' =
      useSuzhouWhite
        ? 'suzhou_white_plaster'
        : usePlasterTimber
          ? 'plaster_timber'
          : 'ancient_grey_brick';

    const yardRes = buildChineseSiheyuanGrammar(
      pid,
      spec,
      district,
      cx,
      cz,
      w,
      d,
      slabY,
      rotY,
      seed,
      southFacing,
      facadeOverride,
    );
    return {
      ...yardRes,
      skylineTier: 'courtyard',
      eraPalette: useSuzhouWhite
        ? 'suzhou_white_plaster_canal'
        : usePlasterTimber
          ? 'timber_hutong_house'
          : 'beijing_grey_brick_siheyuan',
    };
  }

  // -------------------------------------------------------------------------
  // A2. Authentic Chicago Loop Waterfront Metropolis (`cityLayoutMode === 'chicago_loop'`)
  //     Bundled-Tube Supertalls + Art Deco Setbacks + Miesian Plaza Towers + Chicago School Blocks
  // -------------------------------------------------------------------------
  if (spec.geography.cityLayoutMode === 'chicago_loop') {
    const mixRoll = sample(seed, 'chi_mix', pid);
    const matTie = sample(seed, 'chi_sub', pid);

    if (district.style === 'waterfront_park') {
      return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, 2);
    }

    // West Loop / Fulton Market (`d_north_hills`): grounded 4-12F brick warehouse lofts & modern accents!
    if (district.style === 'residential_hill') {
      if ((parcel.landUse === 'civic' && mixRoll < 0.72) || mixRoll > 0.92) {
        return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, 2);
      }
      if (mixRoll < 0.42) {
        const fl = clamp(Math.round(sampleRange(seed, 'wl_csb', 4, 8.8, pid)), 4, 9);
        return buildChicagoSchoolBlockGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      }
      if (mixRoll < 0.74) {
        const fl = clamp(Math.round(sampleRange(seed, 'wl_pc', 4, 9.2, pid)), 4, 9);
        return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, false);
      }
      const fl = clamp(Math.round(sampleRange(seed, 'wl_mr', 8, 12.4, pid)), 8, 12);
      return buildAvenueMidriseGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    const isLoopCore = district.style === 'coastal_cbd';
    const isRiverNorth = district.style === 'coastal_marina';
    const maxFl = Math.max(district.maxFloors, isLoopCore ? 50 : isRiverNorth ? 34 : 26);

    // 1. Iconic Bundled-Tube Supertall Peaks (2-3 signature peaks, 36-50F, spaced >= 88m in Loop & Main Branch!)
    const inPrimeRiverfront = isLoopCore || (isRiverNorth && cz >= -215 * (spec.size / 800));
    if (
      inPrimeRiverfront &&
      w >= 13 &&
      d >= 13 &&
      parcel.landUse !== 'civic' &&
      (parcel.isConsolidated || parcel.isCornerLot || urbanCtx.accessibilityScore >= 0.44) &&
      towerTracker.canPlaceTower(cx, cz, 88) &&
      mixRoll < (isLoopCore ? 0.16 : 0.1)
    ) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'chi_bts', isLoopCore ? 39 : 36, Math.min(48, maxFl), pid)),
        36,
        48,
      );
      const res = buildBundledTubeSupertallGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      towerTracker.register(cx, cz, res.floors);
      return res;
    }

    // 2. Art Deco Setback Skyscrapers (18-32F) & Miesian Plaza Towers (16-30F) spaced >= towerSepM!
    const tallEligible =
      w >= 11 &&
      d >= 11 &&
      parcel.landUse !== 'civic' &&
      towerTracker.canPlaceTower(cx, cz, towerSepM);

    const tallProb = isLoopCore ? 0.42 : isRiverNorth ? 0.36 : 0.28;
    if (tallEligible && mixRoll < tallProb * clamp(skylineContrast + 0.08, 0.4, 1.0)) {
      const flLo = isLoopCore ? 20 : 18;
      const flHi = Math.min(isLoopCore ? 33 : isRiverNorth ? 30 : 26, maxFl);
      const fl = clamp(Math.round(sampleRange(seed, 'chi_tl', flLo, flHi + 0.5, pid)), flLo, flHi);
      const res =
        matTie < 0.48
          ? buildArtDecoSetbackGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl)
          : matTie < 0.86
            ? buildMiesianPlazaTowerGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl)
            : buildSlenderPointTowerGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, false);
      towerTracker.register(cx, cz, res.floors);
      return res;
    }

    // 3. Low-Rise Cultural / Civic Anchors (2-3F, ~8-11%)
    if ((parcel.landUse === 'civic' && mixRoll < 0.72) || mixRoll > 0.92) {
      const fl = clamp(Math.round(sampleRange(seed, 'chi_civ', 2, 3.2, pid)), 2, 3);
      return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    // 4. Classic Chicago School Streetwall Block (6-15F, 88-94% lot-line coverage, projecting cornice!)
    if (mixRoll < 0.76) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'chi_csb', isLoopCore ? 6 : 5, isLoopCore ? 15.2 : 13.4, pid)),
        5,
        15,
      );
      return buildChicagoSchoolBlockGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    // 5. Supporting Perimeter Courtyards & Modern Avenue Mid-Rises (7-14F)
    const midFl = clamp(Math.round(sampleRange(seed, 'chi_mid', 7, 14.2, pid)), 7, 14);
    if (matTie < 0.5) {
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, Math.min(12, midFl), false);
    }
    return buildAvenueMidriseGrammar(pid, cx, cz, w, d, slabY, rotY, seed, midFl);
  }

  // -------------------------------------------------------------------------
  // B. Modern Coastal CBD & Metropolitan CBD (`coastal_cbd`, `cbd`)
  //    Vancouverism + Qingdao/Shenzhen Amphitheater + Greedy Tower Separation!
  // -------------------------------------------------------------------------
  if (district.style === 'coastal_cbd' || district.style === 'cbd') {
    if (typologyMixing < 0.05 && district.style === 'coastal_cbd') {
      return buildCoastalSkyscraperGrammar(parcel, district, cx, cz, w, d, slabY, rotY, seed);
    }

    const mixRoll = sample(seed, 'cbd_v4_mix', pid);
    const isCoastalCbd = district.style === 'coastal_cbd';
    const maxFl = Math.max(district.maxFloors, 24);
    const minFl = Math.min(district.minFloors, 5);

    // Coastal Amphitheater Front Row (coastSd < 62m): low transparent bayfront stepping (1–5F)!
    if (isCoastalCbd && urbanCtx.isWaterfrontFrontRow) {
      if (parcel.landUse === 'civic' || mixRoll < 0.34) {
        const fl = clamp(Math.round(sampleRange(seed, 'cbd_wf_p', 1, 2.4, pid)), 1, 2);
        return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      }
      if (mixRoll < 0.7) {
        const fl = clamp(Math.round(sampleRange(seed, 'cbd_wf_sw', 2, 4.4, pid)), 2, 4);
        return buildStreetwallInfillGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      }
      const fl = clamp(Math.round(sampleRange(seed, 'cbd_wf_pc', 3, 5.2, pid)), 3, 5);
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, true);
    }

    // Tier 1: Sparse Sculpted Slender Point Towers (~14–20% of CBD lots, `20–35F` coastal / `18–28F` mountain)
    // Strictly gated by accessibility + greedy >= towerSepM spacing (ZERO tower wall!)
    const towerEligible =
      w >= 11 &&
      d >= 11 &&
      parcel.landUse !== 'civic' &&
      (parcel.isConsolidated ||
        parcel.isCornerLot ||
        urbanCtx.accessibilityScore >= 0.52 ||
        urbanCtx.nearestRoundaboutDist < 85) &&
      towerTracker.canPlaceTower(cx, cz, towerSepM);

    const towerProb = clamp(
      0.16 + urbanCtx.accessibilityScore * 0.34 + (parcel.isConsolidated ? 0.18 : 0),
      0.14,
      0.66,
    );

    if (towerEligible && mixRoll < towerProb * clamp(skylineContrast + 0.12, 0.3, 1.0)) {
      const towerLo = isCoastalCbd ? 20 : 18;
      const towerHi = Math.max(towerLo + 4, maxFl);
      const peakWeight = clamp(
        0.22 + urbanCtx.accessibilityScore * 0.52 + sample(seed, 'cbd_tpk', pid) * 0.36,
        0,
        1,
      );
      const floors = clamp(Math.round(towerLo + (towerHi - towerLo) * peakWeight), towerLo, towerHi);
      const useSkyscraperTag = isCoastalCbd && sample(seed, 'cbd_tag', pid) < 0.25;
      const res = buildSlenderPointTowerGrammar(
        pid,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        floors,
        useSkyscraperTag,
      );
      towerTracker.register(cx, cz, res.floors);
      return res;
    }

    // Tier 4: Low-Rise Sculptural Civic Pavilions & Cultural Galleries (`1–3F`, ~10–14%)
    if ((parcel.landUse === 'civic' && mixRoll < 0.72) || mixRoll > 0.93) {
      const fl = clamp(Math.round(sampleRange(seed, 'cbd_civ_fl', 1, 3.2, pid)), 1, 3);
      return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    // Tier 3: Fine-Grain Human-Scale Streetwall Infill (`3–7F`, ~32–38%) right beside towers!
    const isNarrowInfill = parcel.frontageWidth < 21 || parcel.area < 560;
    if (
      (isNarrowInfill && mixRoll < 0.72) ||
      (parcel.landUse === 'residential' && mixRoll < 0.54) ||
      mixRoll < 0.5
    ) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'cbd_sw_fl', Math.max(3, minFl), 7.4, pid)),
        3,
        7,
      );
      return buildStreetwallInfillGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    // Tier 2: Avenue Mid-Rises & Cerdà Perimeter Courtyards (`8–15F`, ~30–36%)
    const midFl = clamp(
      Math.round(
        sampleRange(
          seed,
          'cbd_mid_fl',
          8,
          urbanCtx.isSecondCoastalBand ? 13.4 : 15.8,
          pid,
        ),
      ),
      8,
      15,
    );
    if (sample(seed, 'cbd_mid_kind', pid) < 0.52) {
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, Math.min(12, midFl), isCoastalCbd);
    }
    return buildAvenueMidriseGrammar(pid, cx, cz, w, d, slabY, rotY, seed, midFl);
  }

  // -------------------------------------------------------------------------
  // C. East Marina & Golden Beach Resort (`coastal_marina`, `coastal_resort`)
  //    5 Typologies + 5 Facade Eras + Coastal Amphitheater Stepping!
  // -------------------------------------------------------------------------
  if (district.style === 'coastal_marina' || district.style === 'coastal_resort') {
    const isMarina = district.style === 'coastal_marina';
    const roll = sample(seed, 'cmr_role', pid);

    // 1. Front-Row Beach & Marina Promenade (coastSd < 62m): low transparent waterfront (1–4F)!
    if (urbanCtx.isWaterfrontFrontRow) {
      if (parcel.landUse === 'civic' || roll < 0.36) {
        const fl = clamp(Math.round(sampleRange(seed, 'cmr_fp', 1, 2.3, pid)), 1, 2);
        return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      }
      if (roll < 0.7) {
        const fl = clamp(Math.round(sampleRange(seed, 'cmr_fc', 1, 3.2, pid)), 1, 3);
        return buildCoastalCottageMassing(pid, cx, cz, w, d, slabY, rotY, seed, fl);
      }
      const fl = clamp(Math.round(sampleRange(seed, 'cmr_ft', 2, 4.2, pid)), 2, 4);
      return buildOceanfrontTerraceGrammar(
        pid,
        district,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        fl,
        sample(seed, 'cmr_ftm', pid) < 0.55 ? 'coastal_white_concrete' : 'warm_limestone',
      );
    }

    // 2. Selective Rear Corner Accent Towers (`13–20F` Marina / `11–16F` Resort, separated >= towerSepM)
    const rearEligible =
      (urbanCtx.isInlandCore || urbanCtx.coastSd >= 105) &&
      w >= 10 &&
      d >= 10 &&
      (parcel.isCornerLot || parcel.isConsolidated || urbanCtx.accessibilityScore >= 0.4) &&
      towerTracker.canPlaceTower(cx, cz, towerSepM);

    if (rearEligible && roll < (isMarina ? 0.3 : 0.22)) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'cmr_tw', isMarina ? 13 : 11, isMarina ? 20.4 : 16.4, pid)),
        11,
        20,
      );
      const res = buildSlenderPointTowerGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, false);
      towerTracker.register(cx, cz, res.floors);
      return res;
    }

    // 3. Civic / Boutique Cultural Pavilions (`1–3F`, ~12–16%)
    if ((parcel.landUse === 'civic' && roll < 0.72) || roll > 0.91) {
      const fl = clamp(Math.round(sampleRange(seed, 'cmr_cp', 1, 3.1, pid)), 1, 3);
      return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    // 4. Mid-Row Balanced Multi-Typology Mix: Perimeter Courtyards + Oceanfront Terraces + Cottages!
    if (roll < 0.38) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'cmr_pc', 4, isMarina ? 9.2 : 8.2, pid)),
        4,
        isMarina ? 9 : 8,
      );
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, true);
    }
    if (roll < 0.72) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'cmr_ot', 4, isMarina ? 9.5 : 8.4, pid)),
        4,
        isMarina ? 9 : 8,
      );
      return buildOceanfrontTerraceGrammar(
        pid,
        district,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        fl,
        sample(seed, 'cmr_otm', pid) < 0.58 ? 'coastal_white_concrete' : 'warm_limestone',
      );
    }
    const fl = clamp(Math.round(sampleRange(seed, 'cmr_vl', 2, 4.4, pid)), 2, 4);
    return buildCoastalCottageMassing(pid, cx, cz, w, d, slabY, rotY, seed, fl);
  }

  // Preserved & V4-diversified typologies (`old_town`, `courtyard`, `residential_hill`, `waterfront_park`)
  const parts: BuildingPart[] = [];

  if (district.style === 'old_town') {
    const otRoll = sample(seed, 'ot_v4', pid);
    if ((parcel.landUse === 'civic' && otRoll < 0.7) || otRoll < 0.1) {
      return buildCivicPavilionGrammar(
        pid,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        clamp(Math.round(sampleRange(seed, 'ot_cp', 1, 2.2, pid)), 1, 2),
      );
    }
    if (otRoll < 0.34) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'ot_pc', Math.max(3, district.minFloors + 1), Math.max(5, district.maxFloors + 1), pid)),
        3,
        6,
      );
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, false);
    }
    if (otRoll < 0.54) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'ot_sw', Math.max(3, district.minFloors), Math.max(5, district.maxFloors + 1), pid)),
        3,
        6,
      );
      return buildStreetwallInfillGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    const floors = clamp(
      Math.round(sampleRange(seed, 'ot_fl', 1, district.maxFloors + 0.6, pid)),
      1,
      5,
    );
    const floorH = 3.05;
    const facadeStyle: FacadeStyle =
      sample(seed, 'ot_fs', pid) < 0.55
        ? 'plaster_timber'
        : sample(seed, 'ot_fs2', pid) < 0.5
          ? 'suzhou_white_plaster'
          : 'terracotta_brick';
    const wallColor =
      facadeStyle === 'suzhou_white_plaster'
        ? pick(['#f3f0e8', '#ece8df', '#f5f2eb'], seed, 'ot_sw2', pid)
        : facadeStyle === 'terracotta_brick'
          ? pick(['#b96d51', '#c77c5c', '#a85f46'], seed, 'ot_tb', pid)
          : pick(OLD_TOWN_WALL_COLORS, seed, 'ot_wcol', pid);
    const roofColor = pick(OLD_TOWN_ROOF_COLORS, seed, 'ot_rcol', pid);
    const roofKind =
      sample(seed, 'ot_rkind', pid) < 0.62 ? 'pitched_gable_roof' : 'pitched_hip_roof';

    if (w >= 14.5 && d >= 10.5) {
      const mainW = w * 0.58;
      const mainD = d * 0.78;
      const mainH = floors * floorH;
      const mainPos = localToWorld(cx, cz, -(w - mainW) * 0.42, -(d - mainD) * 0.25, rotY);

      parts.push(
        {
          kind: 'wing',
          x: mainPos.x,
          z: mainPos.z,
          baseY: slabY,
          width: mainW,
          height: mainH,
          depth: mainD,
          rotationY: rotY,
          floors,
          color: wallColor,
          hasWindows: true,
        },
        {
          kind: roofKind,
          x: mainPos.x,
          z: mainPos.z,
          baseY: slabY + mainH,
          width: mainW + 0.9,
          height: clamp(mainD * 0.32, 2.3, 4.0),
          depth: mainD + 0.9,
          rotationY: rotY,
          floors: 0,
          color: roofColor,
          hasWindows: false,
        },
      );

      const sideFloors = Math.max(1, floors - 1);
      const sideW = w * 0.38;
      const sideD = d * 0.88;
      const sideH = sideFloors * floorH;
      const sidePos = localToWorld(cx, cz, (w - sideW) * 0.44, (d - sideD) * 0.2, rotY);
      const sideWall = pick(OLD_TOWN_WALL_COLORS, seed, 'ot_wcol2', pid);

      parts.push(
        {
          kind: 'wing',
          x: sidePos.x,
          z: sidePos.z,
          baseY: slabY,
          width: sideW,
          height: sideH,
          depth: sideD,
          rotationY: rotY,
          floors: sideFloors,
          color: sideWall,
          hasWindows: true,
        },
        {
          kind: 'pitched_gable_roof',
          x: sidePos.x,
          z: sidePos.z,
          baseY: slabY + sideH,
          width: sideW + 0.8,
          height: clamp(sideW * 0.35, 2.0, 3.4),
          depth: sideD + 0.8,
          rotationY: rotY + Math.PI * 0.5,
          floors: 0,
          color: roofColor,
          hasWindows: false,
        },
      );
    } else {
      const h = floors * floorH;
      parts.push(
        {
          kind: 'wing',
          x: cx,
          z: cz,
          baseY: slabY,
          width: w,
          height: h,
          depth: d,
          rotationY: rotY,
          floors,
          color: wallColor,
          hasWindows: true,
        },
        {
          kind: roofKind,
          x: cx,
          z: cz,
          baseY: slabY + h,
          width: w + 0.9,
          height: clamp(Math.min(w, d) * 0.34, 2.2, 3.9),
          depth: d + 0.9,
          rotationY: rotY,
          floors: 0,
          color: roofColor,
          hasWindows: false,
        },
      );
    }

    return {
      typology: 'pitched_old_town',
      facadeStyle,
      skylineTier: 'streetwall',
      eraPalette: 'traditional_pitched_old_town',
      parts,
      floors,
    };
  }

  if (district.style === 'courtyard') {
    const ctRoll = sample(seed, 'ct_v4', pid);
    if (parcel.landUse === 'civic' || ctRoll < 0.14) {
      return buildCivicPavilionGrammar(
        pid,
        cx,
        cz,
        w,
        d,
        slabY,
        rotY,
        seed,
        clamp(Math.round(sampleRange(seed, 'ct_cp', 1, 2.6, pid)), 1, 3),
      );
    }
    if (ctRoll < 0.52) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'ct_pc', Math.max(3, district.minFloors), Math.max(district.maxFloors + 1, 9), pid)),
        3,
        Math.max(district.maxFloors, 10),
      );
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, false);
    }
    if (ctRoll < 0.78) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'ct_mr', Math.max(6, district.minFloors + 1), Math.max(district.maxFloors + 2, 11), pid)),
        6,
        Math.max(district.maxFloors + 2, 12),
      );
      return buildAvenueMidriseGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl);
    }

    const floors = clamp(
      Math.round(sampleRange(seed, 'ct_fl', Math.max(2, district.minFloors - 1), district.maxFloors + 0.99, pid)),
      2,
      district.maxFloors,
    );
    const floorH = 3.2;
    const h = floors * floorH;
    const wallColor = pick(COURTYARD_WALL_COLORS, seed, 'ct_wcol', pid);
    const roofColor = '#5b5652';
    const facadeStyle: FacadeStyle =
      sample(seed, 'ct_mat', pid) < 0.55 ? 'brick_courtyard' : 'warm_stucco';

    if (w >= 14 && d >= 14) {
      const wingThick = clamp(Math.min(w, d) * 0.28, 4.5, 8.5);
      const backPos = localToWorld(cx, cz, 0, -(d - wingThick) * 0.5, rotY);
      const sideDepth = d - wingThick;
      const leftPos = localToWorld(cx, cz, -(w - wingThick) * 0.5, wingThick * 0.5, rotY);
      const rightPos = localToWorld(cx, cz, (w - wingThick) * 0.5, wingThick * 0.5, rotY);
      const sideFloors = Math.max(2, floors - 1);
      const sideH = sideFloors * floorH;

      const wings = [
        { pos: backPos, ww: w, dd: wingThick, hh: h, fl: floors },
        { pos: leftPos, ww: wingThick, dd: sideDepth, hh: sideH, fl: sideFloors },
        { pos: rightPos, ww: wingThick, dd: sideDepth, hh: sideH, fl: sideFloors },
      ];
      for (const wg of wings) {
        parts.push(
          {
            kind: 'wing',
            x: wg.pos.x,
            z: wg.pos.z,
            baseY: slabY,
            width: wg.ww,
            height: wg.hh,
            depth: wg.dd,
            rotationY: rotY,
            floors: wg.fl,
            color: wallColor,
            hasWindows: true,
          },
          {
            kind: 'parapet_roof',
            x: wg.pos.x,
            z: wg.pos.z,
            baseY: slabY + wg.hh,
            width: wg.ww + 0.25,
            height: 0.85,
            depth: wg.dd + 0.25,
            rotationY: rotY,
            floors: 0,
            color: roofColor,
            hasWindows: false,
          },
        );
      }
      return {
        typology: 'courtyard_block',
        facadeStyle,
        skylineTier: 'streetwall',
        eraPalette: 'brick_courtyard_block',
        parts,
        floors,
      };
    }

    parts.push(
      {
        kind: 'shaft',
        x: cx,
        z: cz,
        baseY: slabY,
        width: w,
        height: h,
        depth: d,
        rotationY: rotY,
        floors,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'parapet_roof',
        x: cx,
        z: cz,
        baseY: slabY + h,
        width: w + 0.2,
        height: 0.85,
        depth: d + 0.2,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
    );
    return {
      typology: 'midrise_slab',
      facadeStyle,
      skylineTier: 'streetwall',
      eraPalette: 'stucco_midrise',
      parts,
      floors,
    };
  }

  if (district.style === 'residential_hill') {
    const rhRoll = sample(seed, 'rh_v4', pid);
    if (parcel.landUse === 'civic' || rhRoll < 0.14) {
      return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, 1);
    }
    if (rhRoll < 0.38) {
      const fl = clamp(
        Math.round(sampleRange(seed, 'rh_pc', 3, Math.max(5, district.maxFloors), pid)),
        3,
        6,
      );
      return buildPerimeterCourtyardGrammar(pid, cx, cz, w, d, slabY, rotY, seed, fl, true);
    }
    if (rhRoll < 0.62) {
      const fl = clamp(Math.round(sampleRange(seed, 'rh_pt', 2, 4.4, pid)), 2, 4);
      const flH = 3.15;
      const wCol = pick(OLD_TOWN_WALL_COLORS, seed, 'rh_ptc', pid);
      const rCol = pick(HILL_VILLA_ROOF_COLORS, seed, 'rh_ptr', pid);
      parts.push(
        {
          kind: 'wing',
          x: cx,
          z: cz,
          baseY: slabY,
          width: w,
          height: fl * flH,
          depth: d,
          rotationY: rotY,
          floors: fl,
          color: wCol,
          hasWindows: true,
        },
        {
          kind: 'pitched_gable_roof',
          x: cx,
          z: cz,
          baseY: slabY + fl * flH,
          width: w + 0.9,
          height: 2.6,
          depth: d + 0.9,
          rotationY: rotY,
          floors: 0,
          color: rCol,
          hasWindows: false,
        },
      );
      return {
        typology: 'pitched_old_town',
        facadeStyle: 'plaster_timber',
        skylineTier: 'streetwall',
        eraPalette: 'badaguan_red_tile_villa',
        parts,
        floors: fl,
      };
    }

    const floors = clamp(
      Math.round(sampleRange(seed, 'rh_fl', district.minFloors, district.maxFloors + 0.99, pid)),
      1,
      6,
    );
    return buildCoastalCottageMassing(pid, cx, cz, w, d, slabY, rotY, seed, floors);
  }

  // waterfront_park low cultural pavilion
  const pavFloors = clamp(Math.round(sampleRange(seed, 'wp_fl', 1, 2.4, pid)), 1, 2);
  return buildCivicPavilionGrammar(pid, cx, cz, w, d, slabY, rotY, seed, pavFloors);
}

/** Multi-material pitched-roof coastal cottage / Badaguan hillside villa helper. */
function buildCoastalCottageMassing(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  floors: number,
): {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  skylineTier: BuildingSkylineTier;
  eraPalette: string;
  parts: BuildingPart[];
  floors: number;
} {
  const parts: BuildingPart[] = [];
  const floorH = 3.1;
  const fRoll = sample(seed, 'ccot_fs', pid);
  const facadeStyle: FacadeStyle =
    fRoll < 0.45 ? 'warm_stucco' : fRoll < 0.78 ? 'terracotta_brick' : 'warm_limestone';
  const wallColor =
    facadeStyle === 'terracotta_brick'
      ? pick(['#b96d51', '#c77c5c', '#a85f46'], seed, 'ccot_tb', pid)
      : facadeStyle === 'warm_limestone'
        ? pick(['#dfd5c2', '#d7cab4', '#e5dcc9'], seed, 'ccot_wl', pid)
        : pick(HILL_VILLA_WALL_COLORS, seed, 'rh_wcol', pid);
  const roofColor = pick(HILL_VILLA_ROOF_COLORS, seed, 'rh_rcol', pid);
  const lowerFloors = Math.max(1, Math.floor(floors * 0.55));
  const lowerH = lowerFloors * floorH;
  const upperH = floors * floorH;

  if (d >= 9.5) {
    const lowerD = d * 0.52;
    const upperD = d * 0.54;
    const lowerPos = localToWorld(cx, cz, 0, (d - lowerD) * 0.45, rotY);
    const upperPos = localToWorld(cx, cz, 0, -(d - upperD) * 0.45, rotY);

    parts.push(
      {
        kind: 'wing',
        x: lowerPos.x,
        z: lowerPos.z,
        baseY: slabY,
        width: w,
        height: lowerH,
        depth: lowerD,
        rotationY: rotY,
        floors: lowerFloors,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'pitched_hip_roof',
        x: lowerPos.x,
        z: lowerPos.z,
        baseY: slabY + lowerH,
        width: w + 0.8,
        height: 2.2,
        depth: lowerD + 0.8,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
      {
        kind: 'wing',
        x: upperPos.x,
        z: upperPos.z,
        baseY: slabY,
        width: w * 0.86,
        height: upperH,
        depth: upperD,
        rotationY: rotY,
        floors,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'pitched_gable_roof',
        x: upperPos.x,
        z: upperPos.z,
        baseY: slabY + upperH,
        width: w * 0.86 + 0.9,
        height: 2.8,
        depth: upperD + 0.9,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
    );
  } else {
    parts.push(
      {
        kind: 'wing',
        x: cx,
        z: cz,
        baseY: slabY,
        width: w,
        height: upperH,
        depth: d,
        rotationY: rotY,
        floors,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'pitched_hip_roof',
        x: cx,
        z: cz,
        baseY: slabY + upperH,
        width: w + 0.8,
        height: 2.6,
        depth: d + 0.8,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
    );
  }

  return {
    typology: 'hillside_villa',
    facadeStyle,
    skylineTier: 'streetwall',
    eraPalette:
      facadeStyle === 'terracotta_brick'
        ? 'coastal_terracotta_cottage'
        : facadeStyle === 'warm_limestone'
          ? 'coastal_limestone_villa'
          : 'hillside_stucco_villa',
    parts,
    floors,
  };
}

// ---------------------------------------------------------------------------
// Blue-Noise / Poisson-Disk Biome Vegetation & CS2 / Ancient Street Furniture
// ---------------------------------------------------------------------------

class PropSpaceIndex {
  private readonly cellSize = 14;
  private readonly grid = new Map<string, Vec2[]>();

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  hasNeighborWithin(x: number, z: number, minDist: number): boolean {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const r = Math.ceil(minDist / this.cellSize);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const list = this.grid.get(this.key(cx + dx, cz + dz));
        if (!list) continue;
        for (const pt of list) {
          if (Math.hypot(x - pt.x, z - pt.z) < minDist) return true;
        }
      }
    }
    return false;
  }

  add(x: number, z: number): void {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const k = this.key(cx, cz);
    const list = this.grid.get(k) ?? [];
    list.push(v(x, z));
    this.grid.set(k, list);
  }
}

const TREE_LEAF_COLORS = ['#4c7a49', '#5a8a4f', '#3f6d43', '#698f4d', '#759148', '#487353'];
const PINE_COLORS = ['#2f5840', '#356145', '#2a4d38', '#3c694b'];
const PALM_COLORS = ['#4d8842', '#5b9649', '#427c3b'];
const WILLOW_COLORS = ['#6fa052', '#7ead5b', '#62914b'];

function generateStreetscapeProps(
  spec: WorldSpec,
  terrain: TerrainGrid,
  terrainOut: TerrainStageOutput,
  allRoadEdges: ReadonlyArray<RoadEdge>,
  groundRoads: ReadonlyArray<RoadEdge>,
  expresswayCorridors: ReadonlyArray<RoadCorridorIndex>,
  intersections: ReadonlyArray<IntersectionData>,
  blocks: ReadonlyArray<ParcelsStageOutput['blocks'][number]>,
  parcels: ReadonlyArray<CityParcel>,
  buildings: ReadonlyArray<BuildingInstance>,
): StreetProp[] {
  const { river, coast, cityWalls, shorelineCurve } = terrainOut;
  const props: StreetProp[] = [];
  const space = new PropSpaceIndex();
  const half = spec.size / 2 - 4;
  const isAncient = Boolean(spec.geography.fortifications?.enabled);
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const isCoastal = Boolean(coast?.enabled);
  const urbanGroundBlocks = isChicagoLoop
    ? blocks
        .filter((blk) => blk.isUrbanGround)
        .map((blk) => ({ poly: blk.polygon, bounds: boundsOf(blk.polygon) }))
    : [];
  const fountains = terrainOut.fountains ?? [];

  const roadIndices: RoadCorridorIndex[] = [
    ...groundRoads
      .filter((r) => r.corridorPolygon.length >= 3)
      .map((r) => ({ poly: r.corridorPolygon, bounds: boundsOf(r.corridorPolygon) })),
    ...expresswayCorridors,
  ];

  const bldFootprints = buildings.map((b) => ({
    poly: b.footprint,
    bounds: boundsOf(b.footprint),
  }));

  const canPlacePoint = (
    x: number,
    z: number,
    minPropDist: number,
    allowInsideCorridor: boolean,
  ): boolean => {
    if (Math.abs(x) > half || Math.abs(z) > half) return false;
    if (space.hasNeighborWithin(x, z, minPropDist)) return false;
    if (river.enabled) {
      const rs = sampleRiverDistance(x, z, river);
      if (rs.distance < rs.halfWidth + 2.2) return false;
    }
    if (coast?.enabled && coast.waterPolygon.length >= 3) {
      if (pointInPolygon(coast.waterPolygon, x, z, 1.5)) return false;
    }
    for (const ft of fountains) {
      if (Math.hypot(x - ft.x, z - ft.z) < ft.radius + 7.5) return false;
    }
    if (cityWalls?.enabled) {
      if (cityWalls.moatPolygon?.some((mp) => pointInPolygon(mp, x, z, 1.5))) return false;
      for (const seg of cityWalls.wallSegments) {
        if (
          distanceToSegment(x, z, v(seg.start.x, seg.start.z), v(seg.end.x, seg.end.z)) <
          seg.width * 0.5 + 2.0
        ) {
          return false;
        }
      }
    }
    const ptBounds: Bounds = { minX: x - 1, maxX: x + 1, minZ: z - 1, maxZ: z + 1 };
    for (const bf of bldFootprints) {
      if (boundsOverlap(ptBounds, bf.bounds, 1.1) && pointInPolygon(bf.poly, x, z, 1.0)) {
        return false;
      }
    }
    if (!allowInsideCorridor) {
      for (const rc of roadIndices) {
        if (boundsOverlap(ptBounds, rc.bounds, 0.4) && pointInPolygon(rc.poly, x, z, 0.2)) {
          return false;
        }
      }
    }
    return true;
  };

  const districtById = new Map(spec.districts.map((d) => [d.id, d]));

  // 1. Coastal Palm Rows (warm bays) OR Temperate Lakefront Oaks/Elms (Chicago Lake Michigan Trail!)
  if (isCoastal && shorelineCurve && shorelineCurve.length >= 4) {
    for (let i = 2; i < shorelineCurve.length - 2; i += 2) {
      const pt = shorelineCurve[i];
      const cs = sampleCoastDistance(pt.x, pt.z, spec, shorelineCurve);
      const palmPt = add(pt, scale(cs.inlandNormal, isChicagoLoop ? 6.5 : 5.2));
      if (!canPlacePoint(palmPt.x, palmPt.z, 9.5, true)) continue;
      const elev = sampleTerrainElevation(terrain, palmPt.x, palmPt.z);
      if (elev <= terrain.waterLevel + 0.5) continue;
      space.add(palmPt.x, palmPt.z);
      props.push({
        id: `prop.${isChicagoLoop ? 'laketree' : 'palm'}.${props.length}`,
        kind: isChicagoLoop ? 'tree_broadleaf' : 'palm_tree',
        districtId: spec.districts[0].id,
        position: { x: palmPt.x, y: elev, z: palmPt.z },
        rotationY: sample(spec.seed, 'palm_r', i) * Math.PI * 2,
        scale: sampleRange(spec.seed, 'palm_s', 0.9, 1.35, i),
        color: isChicagoLoop
          ? pick(TREE_LEAF_COLORS, spec.seed, 'palm_c', String(i))
          : pick(PALM_COLORS, spec.seed, 'palm_c', String(i)),
      });
    }
  }

  // 2. Marina Yachts (`dock_boat`) moored along piers + ancient canal boats
  if (coast?.enabled) {
    for (const pier of coast.piers) {
      const p0 = pier.points[0];
      const pEnd = pier.points[pier.points.length - 1];
      const pierYaw = Math.atan2(pEnd.x - p0.x, pEnd.z - p0.z);
      for (let bi = 0; bi < pier.berths.length; bi++) {
        const b = pier.berths[bi];
        if (sample(spec.seed, 'boat_occ', pier.id, bi) > 0.78) continue;
        props.push({
          id: `prop.boat.${props.length}`,
          kind: 'dock_boat',
          districtId: spec.districts[0].id,
          position: { x: b.x, y: b.y, z: b.z },
          rotationY: pierYaw + (bi % 2 === 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
          scale: sampleRange(spec.seed, 'boat_sc', 0.85, 1.25, pier.id, bi),
          color: bi % 3 === 0 ? '#eef2f5' : bi % 3 === 1 ? '#dce6ef' : '#f5efe6',
        });
      }
    }
  }

  if (isAncient && river.enabled && river.centerline.length >= 6) {
    // Weeping willows along inner Jiangnan canal banks + wooden canal boats
    for (let i = 2; i < river.centerline.length - 2; i += 2) {
      const c = river.centerline[i];
      const next = river.centerline[Math.min(river.centerline.length - 1, i + 1)];
      const yaw = Math.atan2(next.x - c.x, next.z - c.z);

      for (const bank of [river.leftBank[i], river.rightBank[i]]) {
        const outDir = normalize(sub(bank, c));
        const wPos = add(bank, scale(outDir, 3.2));
        if (canPlacePoint(wPos.x, wPos.z, 9.0, true)) {
          const elev = sampleTerrainElevation(terrain, wPos.x, wPos.z);
          space.add(wPos.x, wPos.z);
          props.push({
            id: `prop.willow.${props.length}`,
            kind: 'willow_tree',
            districtId: 'd_south_canal',
            position: { x: wPos.x, y: elev, z: wPos.z },
            rotationY: sample(spec.seed, 'wil_r', i, wPos.x) * Math.PI * 2,
            scale: sampleRange(spec.seed, 'wil_s', 0.9, 1.32, i, wPos.z),
            color: pick(WILLOW_COLORS, spec.seed, 'wil_c', `${i}.${Math.round(wPos.x)}`),
          });
        }
      }

      // Moored Jiangnan wooden boats along canal edge
      if (i % 6 === 2) {
        const bank = river.leftBank[i];
        const inDir = normalize(sub(c, bank));
        const boatPt = add(bank, scale(inDir, 3.2));
        props.push({
          id: `prop.cboat.${props.length}`,
          kind: 'dock_boat',
          districtId: 'd_south_canal',
          position: { x: boatPt.x, y: river.waterLevel + 0.12, z: boatPt.z },
          rotationY: yaw,
          scale: 0.72,
          color: '#6b4d37',
        });
      }
    }

    // Weeping willows flanking outer moat banks (aligned with barbican-aware outer moat offset)
    const fort = spec.geography.fortifications!;
    if (fort.moatWidth > 0) {
      const mg = computeMoatGeometry(fort, spec.ancientStandards);
      const moatOuter = fort.wallRadiusX + mg.moatOuterOffset + 4.5;
      for (let a = -moatOuter + 18; a <= moatOuter - 18; a += 26) {
        if (Math.abs(a) < 18) continue; // keep gate bridges clear
        const ringPts = [
          v(a, -moatOuter),
          v(a, moatOuter),
          v(-moatOuter, a),
          v(moatOuter, a),
        ];
        for (const wp of ringPts) {
          if (!canPlacePoint(wp.x, wp.z, 10, false)) continue;
          const elev = sampleTerrainElevation(terrain, wp.x, wp.z);
          space.add(wp.x, wp.z);
          props.push({
            id: `prop.mwillow.${props.length}`,
            kind: 'willow_tree',
            districtId: spec.districts[0].id,
            position: { x: wp.x, y: elev, z: wp.z },
            rotationY: sample(spec.seed, 'mw_r', wp.x, wp.z) * Math.PI * 2,
            scale: sampleRange(spec.seed, 'mw_s', 0.95, 1.35, wp.x, wp.z),
            color: pick(WILLOW_COLORS, spec.seed, 'mw_c', `${Math.round(wp.x)},${Math.round(wp.z)}`),
          });
        }
      }
    }

    // Ceremonial Paifang archways straddling the grand Imperial Central Axis (x = 0)
    const paifangZs = [-175, -62, 165];
    for (let pi = 0; pi < paifangZs.length; pi++) {
      const pz = paifangZs[pi];
      if (river.enabled && sampleRiverDistance(0, pz, river).distance < river.width * 0.5 + 12) continue;
      const elev = sampleTerrainElevation(terrain, 0, pz);
      props.push({
        id: `prop.paifang.${pi}`,
        kind: 'paifang',
        districtId: 'd_imperial_axis',
        position: { x: 0, y: elev, z: pz },
        rotationY: 0,
        scale: 1.0,
        color: '#9a362b',
      });
    }
  }

  // 3. CS2 Traffic Signals at signalized major avenue/arterial intersections
  if (!isAncient) {
    for (const ix of intersections) {
      if (!ix.isSignalized) continue;
      if (isChicagoLoop && ix.crosswalks.length < 3) continue;
      const diag = ix.radius * 0.85;
      const corners = [
        { x: ix.x + diag, z: ix.z + diag, rot: -Math.PI * 0.75 },
        { x: ix.x - diag, z: ix.z - diag, rot: Math.PI * 0.25 },
      ];
      for (const c of corners) {
        if (Math.abs(c.x) > half || Math.abs(c.z) > half) continue;
        const elev = sampleTerrainElevation(terrain, c.x, c.z);
        props.push({
          id: `prop.sig.${props.length}`,
          kind: 'traffic_signal',
          districtId: spec.districts[0].id,
          position: { x: c.x, y: elev, z: c.z },
          rotationY: c.rot,
          scale: 1,
          color: '#343b44',
        });
      }
    }
  }

  // 4. Avenue trees along parcel frontages + dense park groves
  const avePropCap = isAncient ? 1150 : isCoastal ? 350 : 760;
  const forestPropCap = isAncient ? 1300 : isCoastal ? 490 : 940;
  const lampPropCap = isAncient ? 1500 : isCoastal ? 570 : 1040;
  for (const parcel of parcels) {
    if (props.length >= avePropCap) break;
    const district = districtById.get(parcel.districtId) ?? spec.districts[0];
    const coastalDistrict =
      district.style === 'coastal_cbd' ||
      district.style === 'coastal_marina' ||
      district.style === 'coastal_resort';

    if (parcel.frontRoadId && parcel.frontageWidth >= 8) {
      const [e0, e1] = parcel.frontEdge;
      const edgeDir = normalize(sub(e1, e0));
      const inward = scale(parcel.frontNormal, -1);
      const spacing = clamp((isAncient ? 15 : 18) - district.greenery * 6.5, isAncient ? 8.0 : 11.5, 18.5);
      const count = Math.min(isAncient ? 5 : 3, Math.floor(parcel.frontageWidth / spacing));

      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / Math.max(1, count);
        const along = add(e0, scale(edgeDir, parcel.frontageWidth * t));
        const pos = add(along, scale(inward, 1.5));
        if (!pointInPolygon(parcel.polygon, pos.x, pos.z, -0.1)) continue;
        if (!canPlacePoint(pos.x, pos.z, 5.4, false)) continue;

        const elev = sampleTerrainElevation(terrain, pos.x, pos.z);
        const key = `${parcel.id}.av.${i}`;
        const usePalm =
          !isChicagoLoop &&
          coastalDistrict &&
          elev < terrain.waterLevel + 12 &&
          sample(spec.seed, 'av_p', key) < 0.55;
        const useWillow = district.style === 'ancient_canal' && sample(spec.seed, 'av_w', key) < 0.5;
        const isPine =
          !isChicagoLoop &&
          !usePalm &&
          !useWillow &&
          (elev > terrain.waterLevel + 16 || district.style === 'residential_hill');

        const kind = usePalm
          ? 'palm_tree'
          : useWillow
            ? 'willow_tree'
            : isPine
              ? 'tree_pine'
              : 'tree_broadleaf';
        space.add(pos.x, pos.z);
        props.push({
          id: `prop.tree.${props.length}`,
          kind,
          districtId: parcel.districtId,
          position: { x: pos.x, y: elev, z: pos.z },
          rotationY: sample(spec.seed, 'tr_rot', key) * Math.PI * 2,
          scale: sampleRange(spec.seed, 'tr_sc', 0.88, 1.35, key),
          color: usePalm
            ? pick(PALM_COLORS, spec.seed, 'tr_plc', key)
            : useWillow
              ? pick(WILLOW_COLORS, spec.seed, 'tr_wlc', key)
              : isPine
                ? pick(PINE_COLORS, spec.seed, 'tr_pc', key)
                : pick(TREE_LEAF_COLORS, spec.seed, 'tr_lc', key),
        });

        // Urban cast-iron tree grate under modern CBD / coastal CBD / Chicago downtown avenue trees
        if (
          isChicagoLoop ||
          district.style === 'coastal_cbd' ||
          district.style === 'cbd'
        ) {
          props.push({
            id: `prop.grate.${props.length}`,
            kind: 'tree_grate',
            districtId: parcel.districtId,
            position: { x: pos.x, y: elev + 0.02, z: pos.z },
            rotationY: Math.atan2(edgeDir.x, edgeDir.z),
            scale: 1,
            color: '#3f454d',
          });
        }
      }
    }

    if (parcel.landUse === 'park' || parcel.landUse === 'plaza') {
      const pb = boundsOf(parcel.polygon);
      const targetTrees =
        parcel.landUse === 'park'
          ? clamp(Math.round((parcel.area / 105) * (0.65 + district.greenery * 0.7)), 5, 34)
          : clamp(Math.round(parcel.area / 320), 3, 10);

      for (let k = 0; k < targetTrees * 2 && props.length < avePropCap; k++) {
        const key = `${parcel.id}.pk.${k}`;
        const rx = pb.minX + sample(spec.seed, 'pk_x', key) * (pb.maxX - pb.minX);
        const rz = pb.minZ + sample(spec.seed, 'pk_z', key) * (pb.maxZ - pb.minZ);
        if (!pointInPolygon(parcel.polygon, rx, rz, -1.2)) continue;
        if (parcel.landUse === 'plaza' && dist(v(rx, rz), parcel.centroid) < Math.sqrt(parcel.area) * 0.3) {
          continue;
        }
        if (!canPlacePoint(rx, rz, 4.4, false)) continue;

        const elev = sampleTerrainElevation(terrain, rx, rz);
        const isPine = elev > terrain.waterLevel + 14 && sample(spec.seed, 'pk_pine', key) < 0.72;
        space.add(rx, rz);
        props.push({
          id: `prop.parktree.${props.length}`,
          kind: isPine ? 'tree_pine' : 'tree_broadleaf',
          districtId: parcel.districtId,
          position: { x: rx, y: elev, z: rz },
          rotationY: sample(spec.seed, 'pk_rot', key) * Math.PI * 2,
          scale: sampleRange(spec.seed, 'pk_sc', 0.92, 1.6, key),
          color: isPine
            ? pick(PINE_COLORS, spec.seed, 'pk_pc', key)
            : pick(TREE_LEAF_COLORS, spec.seed, 'pk_lc', key),
        });
      }
    }
  }

  // 5. Blue-Noise / Poisson-Disk Moisture-Driven Hillside Forests (skipped inside Chicago paved urban blocks!)
  const forestStep = isAncient ? 20 : 22;
  const siteHalf = spec.size / 2 - 10;
  for (let gz = -siteHalf; gz <= siteHalf && props.length < forestPropCap; gz += forestStep) {
    for (let gx = -siteHalf; gx <= siteHalf && props.length < forestPropCap; gx += forestStep) {
      const fKey = `${gx},${gz}`;
      const px = gx + (sample(spec.seed, 'for_x', fKey) - 0.5) * forestStep * 0.85;
      const pz = gz + (sample(spec.seed, 'for_z', fKey) - 0.5) * forestStep * 0.85;
      const elev = sampleTerrainElevation(terrain, px, pz);
      if (elev <= terrain.waterLevel + 1.2) continue;
      if (isChicagoLoop) {
        // Keep Chicago wild/bosque trees strictly inside Grant Park & lakefront — ZERO stray trees in downtown lots!
        const inUrbanBlock = urbanGroundBlocks.some(
          (ub) =>
            px >= ub.bounds.minX &&
            px <= ub.bounds.maxX &&
            pz >= ub.bounds.minZ &&
            pz <= ub.bounds.maxZ &&
            pointInPolygon(ub.poly, px, pz, 1.0),
        );
        if (inUrbanBlock || px < 154 * (spec.size / 800)) continue;
      }

      const moist = sampleTerrainMoisture(terrain, px, pz);
      const slope = sampleTerrainSlope(terrain, px, pz);
      const clump =
        0.5 +
        0.5 * Math.sin(px * 0.017 + spec.seed * 0.01) * Math.cos(pz * 0.019 - spec.seed * 0.013);
      const edgeDist = Math.max(Math.abs(px), Math.abs(pz)) / Math.max(1, siteHalf);
      const prob = clamp(
        0.24 + clump * 0.34 + moist * 0.28 + (slope > 0.16 ? 0.2 : 0) + (edgeDist > 0.7 ? 0.22 : 0),
        0,
        0.94,
      );
      if (sample(spec.seed, 'for_ok', fKey) > prob) continue;
      if (!canPlacePoint(px, pz, 5.5, false)) continue;

      const isPine = elev > terrain.waterLevel + 15 || (slope > 0.24 && sample(spec.seed, 'for_pine', fKey) < 0.65);
      space.add(px, pz);
      props.push({
        id: `prop.hilltree.${props.length}`,
        kind: isPine ? 'tree_pine' : 'tree_broadleaf',
        districtId: spec.districts[0].id,
        position: { x: px, y: elev, z: pz },
        rotationY: sample(spec.seed, 'for_rot', fKey) * Math.PI * 2,
        scale: sampleRange(spec.seed, 'for_sc', 0.9, 1.58, fKey),
        color: isPine
          ? pick(PINE_COLORS, spec.seed, 'for_pc', fKey)
          : pick(TREE_LEAF_COLORS, spec.seed, 'for_lc', fKey),
      });
    }
  }

  // 6. Streetlamps / Ancient Lanterns & Waterfront Benches/Bollards
  for (const road of groundRoads) {
    if (props.length >= lampPropCap) break;
    if (
      road.tier !== 'avenue' &&
      road.tier !== 'arterial' &&
      road.tier !== 'collector' &&
      road.tier !== 'waterfront'
    ) {
      continue;
    }
    if (road.points.length < 2) continue;

    const lampOffset = road.width * 0.5 + road.sidewalkWidth * 0.6;
    let accum = 12;
    const lampStep = road.tier === 'waterfront' ? 24 : isAncient ? 26 : 34;

    for (let i = 0; i < road.points.length - 1; i++) {
      const a = v(road.points[i].x, road.points[i].z);
      const b = v(road.points[i + 1].x, road.points[i + 1].z);
      const segLen = dist(a, b);
      if (segLen < GEO_EPS) continue;
      const dir = normalize(sub(b, a));
      const leftN = perpLeft(dir);

      while (accum <= segLen) {
        const basePt = add(a, scale(dir, accum));
        const sideSign = props.length % 2 === 0 ? 1 : -1;
        const lampPos = add(basePt, scale(leftN, lampOffset * sideSign));
        if (canPlacePoint(lampPos.x, lampPos.z, 12, true)) {
          const elev = sampleTerrainElevation(terrain, lampPos.x, lampPos.z);
          space.add(lampPos.x, lampPos.z);
          props.push({
            id: `prop.${isAncient ? 'lantern' : 'lamp'}.${props.length}`,
            kind: isAncient ? 'ancient_lantern' : 'lamp',
            districtId: road.districtId,
            position: { x: lampPos.x, y: elev, z: lampPos.z },
            rotationY: Math.atan2(-leftN.x * sideSign, -leftN.z * sideSign),
            scale: 1,
            color: isAncient ? '#a83326' : '#343a42',
          });

          if (road.tier === 'waterfront' && props.length < 1500) {
            const propPos = add(basePt, scale(leftN, (lampOffset + 1.2) * -sideSign));
            if (canPlacePoint(propPos.x, propPos.z, 6, true)) {
              const bElev = sampleTerrainElevation(terrain, propPos.x, propPos.z);
              space.add(propPos.x, propPos.z);
              props.push({
                id: `prop.wf.${props.length}`,
                kind: props.length % 3 === 0 ? 'bench' : 'bollard',
                districtId: road.districtId,
                position: { x: propPos.x, y: bElev, z: propPos.z },
                rotationY: Math.atan2(dir.x, dir.z),
                scale: 1,
                color: '#7c6551',
              });
            }
          }
        }
        accum += lampStep;
      }
      accum -= segLen;
    }
  }

  // 7. V3 CS2 Municipal Street Furniture: Bus Shelters, Road Signs & Expressway Overhead Gantries
  if (!isAncient) {
    const busPositions: Vec2[] = [];
    const signPositions: Vec2[] = [];
    for (const road of groundRoads) {
      if ((road.tier !== 'avenue' && road.tier !== 'arterial' && road.tier !== 'collector') || road.points.length < 2) {
        continue;
      }
      const midIdx = Math.floor(road.points.length / 2);
      const a = road.points[Math.max(0, midIdx - 1)];
      const b = road.points[Math.min(road.points.length - 1, midIdx)];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 3.0) continue;
      const dir = normalize(v(b.x - a.x, b.z - a.z));
      const leftN = perpLeft(dir);
      const sideOff = road.width * 0.5 + road.sidewalkWidth * 0.62;

      if (busPositions.length < 20 && (road.rawLength ?? 0) >= 28 && road.tier !== 'collector') {
        for (const sgn of [1, -1] as const) {
          const bx = (a.x + b.x) * 0.5 + leftN.x * sideOff * sgn;
          const bz = (a.z + b.z) * 0.5 + leftN.z * sideOff * sgn;
          const farFromBus = busPositions.every((p) => Math.hypot(p.x - bx, p.z - bz) >= 70);
          if (farFromBus && canPlacePoint(bx, bz, 2.2, true)) {
            busPositions.push(v(bx, bz));
            space.add(bx, bz);
            props.push({
              id: `prop.bus.${busPositions.length - 1}`,
              kind: 'bus_shelter',
              districtId: road.districtId,
              position: { x: bx, y: sampleTerrainElevation(terrain, bx, bz), z: bz },
              rotationY: Math.atan2(dir.x, dir.z),
              scale: 1,
              color: '#46586b',
            });
            break;
          }
        }
      }

      if (signPositions.length < 32) {
        for (const sgn of [-1, 1] as const) {
          const sx = a.x + leftN.x * sideOff * sgn;
          const sz = a.z + leftN.z * sideOff * sgn;
          const farFromSign = signPositions.every((p) => Math.hypot(p.x - sx, p.z - sz) >= 42);
          if (farFromSign && canPlacePoint(sx, sz, 2.0, true)) {
            signPositions.push(v(sx, sz));
            space.add(sx, sz);
            props.push({
              id: `prop.sign.${signPositions.length - 1}`,
              kind: 'road_sign',
              districtId: road.districtId,
              position: { x: sx, y: sampleTerrainElevation(terrain, sx, sz), z: sz },
              rotationY: Math.atan2(dir.x, dir.z),
              scale: 1,
              color: '#2e6f56',
            });
            break;
          }
        }
      }
    }

    // Overhead highway sign gantries spanning the elevated expressway deck
    const expEdge = allRoadEdges.find((e) => e.tier === 'expressway' && e.points.length >= 6);
    if (expEdge) {
      for (const frac of [0.22, 0.5, 0.78]) {
        const idx = clamp(Math.floor(frac * (expEdge.points.length - 1)), 1, expEdge.points.length - 2);
        const p = expEdge.points[idx];
        const prev = expEdge.points[idx - 1];
        const next = expEdge.points[idx + 1];
        const dir = normalize(v(next.x - prev.x, next.z - prev.z));
        props.push({
          id: `prop.gantry.${props.length}`,
          kind: 'highway_gantry',
          districtId: expEdge.districtId,
          position: { x: p.x, y: p.y, z: p.z },
          rotationY: Math.atan2(dir.x, dir.z),
          scale: Number((expEdge.width / 16).toFixed(2)),
          color: '#1f6f4a',
        });
      }
    }
  }

  return props;
}

// ---------------------------------------------------------------------------
// V3 Modern & Classical Parcel Hardscapes (Paving, Driveways, Parking & Hedges)
// ---------------------------------------------------------------------------

function insetPolygonSimple(poly: Polygon, insetDist: number): Polygon {
  if (poly.length < 3) return poly;
  let cx = 0;
  let cz = 0;
  for (const p of poly) {
    cx += p.x;
    cz += p.z;
  }
  cx /= poly.length;
  cz /= poly.length;
  return poly.map((p) => {
    const dx = p.x - cx;
    const dz = p.z - cz;
    const len = Math.hypot(dx, dz);
    if (len <= insetDist + 0.5) return p;
    const s = (len - insetDist) / len;
    return v(cx + dx * s, cz + dz * s);
  });
}

function generateParcelHardscapes(
  spec: WorldSpec,
  terrain: TerrainGrid,
  blocks: ReadonlyArray<ParcelsStageOutput['blocks'][number]>,
  parcels: ReadonlyArray<CityParcel>,
  buildings: ReadonlyArray<BuildingInstance>,
  isAncientCity: boolean,
): ParcelHardscape[] {
  const detail = spec.parcelDetail;
  const coverage = detail?.hardscapeCoverage ?? 0.78;
  if (coverage <= 0.05) return [];

  const parkingEnabled = detail?.parkingEnabled ?? true;
  const drivewayEnabled = detail?.drivewayEnabled ?? true;
  const fencingEnabled = detail?.fencingEnabled ?? true;
  const fort = spec.geography.fortifications;
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const urbanGroundBlockIds = new Set(blocks.filter((b) => b.isUrbanGround).map((b) => b.id));

  const bldsByParcel = new Map<string, BuildingInstance[]>();
  for (const b of buildings) {
    const list = bldsByParcel.get(b.parcelId) ?? [];
    list.push(b);
    bldsByParcel.set(b.parcelId, list);
  }

  const hardscapes: ParcelHardscape[] = [];

  for (const p of parcels) {
    const isUrbanGroundParcel = urbanGroundBlockIds.has(p.blockId);
    if (p.landUse === 'park' && !isUrbanGroundParcel) continue;
    if (
      fort?.enabled &&
      (Math.abs(p.centroid.x) > fort.wallRadiusX - 8 ||
        Math.abs(p.centroid.z) > fort.wallRadiusZ - 8)
    ) {
      continue;
    }

    const pBuildings = bldsByParcel.get(p.id) ?? [];
    if (p.landUse !== 'plaza' && !isUrbanGroundParcel && pBuildings.length === 0) continue;

    let surface: ParcelHardscapeSurface;
    if (
      p.style === 'ancient_imperial' ||
      p.style === 'ancient_canal' ||
      (isAncientCity && p.style === 'old_town')
    ) {
      surface = 'courtyard_stone';
    } else if (isChicagoLoop && isUrbanGroundParcel) {
      // 100% grounded urban stone/concrete block plane on ALL Chicago downtown blocks (ZERO grass!)
      surface =
        p.style === 'residential_hill'
          ? p.landUse === 'commercial'
            ? 'asphalt_parking'
            : 'concrete_apron'
          : 'plaza_paving';
    } else if (
      p.landUse === 'plaza' ||
      p.landUse === 'landmark' ||
      p.style === 'coastal_cbd' ||
      p.style === 'cbd'
    ) {
      surface = 'plaza_paving';
    } else if (p.style === 'coastal_marina' && p.landUse === 'commercial') {
      surface = 'asphalt_parking';
    } else if (
      p.style === 'residential_hill' ||
      p.style === 'coastal_resort' ||
      p.style === 'courtyard'
    ) {
      surface = p.landUse === 'commercial' ? 'concrete_apron' : 'garden_lawn';
    } else {
      surface = 'concrete_apron';
    }

    const insetPoly = insetPolygonSimple(p.polygon, isChicagoLoop && isUrbanGroundParcel ? 0.08 : 0.45);
    const elev = sampleTerrainElevation(terrain, p.centroid.x, p.centroid.z);

    // Curb-cut driveway connecting front street edge into modern buildable parcel
    let driveway: Vec2[] | undefined;
    if (!isAncientCity && drivewayEnabled && p.frontRoadId && p.landUse !== 'plaza' && p.frontageWidth >= 10) {
      const [e0, e1] = p.frontEdge;
      const mid = v((e0.x + e1.x) * 0.5, (e0.z + e1.z) * 0.5);
      const edgeDir = normalize(sub(e1, e0));
      const inward = scale(p.frontNormal, -1);
      const dwHalf = 1.85;
      const dwLen = clamp(p.depth * 0.28, 3.2, 7.5);
      const d0 = add(mid, scale(edgeDir, -dwHalf));
      const d1 = add(mid, scale(edgeDir, dwHalf));
      const d2 = add(d1, scale(inward, dwLen));
      const d3 = add(d0, scale(inward, dwLen));
      driveway = [d0, d1, d2, d3];
    }

    // Painted surface parking stalls strictly inside parcel and strictly outside building footprints!
    let parkingBays: ParkingBayData[] | undefined;
    if (
      !isAncientCity &&
      parkingEnabled &&
      p.landUse !== 'plaza' &&
      p.frontRoadId &&
      p.area >= 220 &&
      (p.landUse === 'commercial' ||
        p.style === 'coastal_cbd' ||
        p.style === 'coastal_marina' ||
        p.style === 'cbd')
    ) {
      const [e0, e1] = p.frontEdge;
      const edgeDir = normalize(sub(e1, e0));
      const inward = scale(p.frontNormal, -1);
      const bayRotY = Math.atan2(p.frontNormal.x, p.frontNormal.z);
      const bays: ParkingBayData[] = [];
      const bayW = 2.5;
      const bayD = 4.8;

      const slots = Math.min(6, Math.floor((p.frontageWidth - 3.5) / (bayW + 0.5)));
      // Try front apron first, then deeper courtyard/rear strip so commercial towers & marinas get clean bays
      for (const depthOff of [bayD * 0.5 + 1.0, Math.max(bayD * 0.5 + 2.0, p.depth - bayD * 0.5 - 1.5)]) {
        if (bays.length >= 4) break;
        for (let s = 0; s < slots && bays.length < 6; s++) {
          const along = 2.2 + s * (bayW + 0.55) + bayW * 0.5;
          const bc = add(add(e0, scale(edgeDir, along)), scale(inward, depthOff));
          const corners = rectPolygon(bc.x, bc.z, bayW, bayD, bayRotY);
          const insideAll = corners.every(
            (pt) => pointInPolygon(p.polygon, pt.x, pt.z, -0.25) && distanceToEdges(p.polygon, pt.x, pt.z) >= 0.35,
          );
          if (!insideAll) continue;
          const hitsBuilding = pBuildings.some((b) =>
            [bc, ...corners].some((pt) => pointInPolygon(b.footprint, pt.x, pt.z, 0.5)),
          );
          if (hitsBuilding) continue;
          bays.push({ center: bc, width: bayW, depth: bayD, rotationY: bayRotY });
        }
      }
      if (bays.length > 0) parkingBays = bays;
    }

    // Boundary perimeter hedges along non-front edges of residential / resort / courtyard lots
    let hedgeSegments: Array<[Vec2, Vec2]> | undefined;
    if (
      !isAncientCity &&
      fencingEnabled &&
      p.landUse !== 'plaza' &&
      (p.style === 'residential_hill' || p.style === 'coastal_resort' || p.style === 'courtyard')
    ) {
      const hPoly = insetPolygonSimple(p.polygon, 0.55);
      const frontMid = v(
        (p.frontEdge[0].x + p.frontEdge[1].x) * 0.5,
        (p.frontEdge[0].z + p.frontEdge[1].z) * 0.5,
      );
      const segs: Array<[Vec2, Vec2]> = [];
      for (let i = 0; i < hPoly.length; i++) {
        const a = hPoly[i];
        const b = hPoly[(i + 1) % hPoly.length];
        if (dist(a, b) < 3.5) continue;
        const m = v((a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
        if (dist(m, frontMid) < 3.2) continue; // leave street frontage open
        segs.push([a, b]);
      }
      if (segs.length > 0) hedgeSegments = segs;
    }

    hardscapes.push({
      parcelId: p.id,
      districtId: p.districtId,
      polygon: insetPoly,
      surface,
      elevation: elev,
      ...(driveway ? { driveway } : {}),
      ...(parkingBays ? { parkingBays } : {}),
      ...(hedgeSegments ? { hedgeSegments } : {}),
    });
  }

  return hardscapes;
}

// ---------------------------------------------------------------------------
// Main Stage: Multi-Part Buildings, Parcel Hardscapes & 3D Streetscape
// ---------------------------------------------------------------------------

function expandJunctionCorridor(poly: Polygon, cx: number, cz: number, pad: number): Polygon {
  return poly.map((pt) => {
    const dx = pt.x - cx;
    const dz = pt.z - cz;
    const len = Math.hypot(dx, dz);
    if (len < GEO_EPS) return pt;
    const s = (len + pad) / len;
    return v(cx + dx * s, cz + dz * s);
  });
}

export function generateBuildings(
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  roadsOut: RoadsStageOutput,
  parcelsOut: ParcelsStageOutput,
  gradingOut?: GradingStageOutput,
): BuildingsStageOutput {
  const terrain = gradingOut?.terrain ?? terrainOut.terrain;
  const roadEdges = gradingOut?.roadEdges ?? roadsOut.roadEdges;
  const intersections = gradingOut?.intersections ?? roadsOut.intersections;
  const { river, coast, cityWalls } = terrainOut;
  const fort = spec.geography.fortifications;
  const isAncientCity = Boolean(fort?.enabled);
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const groundRoads = roadEdges.filter(
    (e) => !e.isBridge && !e.elevated && e.layer === 0 && e.corridorPolygon.length >= 3,
  );
  // Exclude elevated expressways, elevated "L" rail, AND sloped on/off ramps with clean lateral clearance!
  // For closed loops (like Chicago's Elevated "L"), buffer per-segment ribbons so the interior stays 100% open!
  const expresswayCorridors: RoadCorridorIndex[] = [];
  for (const e of roadEdges) {
    if (e.tier !== 'expressway' && e.tier !== 'ramp' && e.tier !== 'elevated_rail' && !e.elevated) continue;
    const pts2d = e.points.map((p) => v(p.x, p.z));
    if (pts2d.length < 2) continue;
    const pad = e.tier === 'elevated_rail' ? 1.8 : 4.0;
    const halfBuf = e.width * 0.5 + pad;
    const isClosedLoop =
      e.tier === 'elevated_rail' ||
      (pts2d.length >= 4 && dist(pts2d[0], pts2d[pts2d.length - 1]) < 18);
    if (isClosedLoop) {
      for (let i = 0; i < pts2d.length - 1; i++) {
        if (dist(pts2d[i], pts2d[i + 1]) < 0.5) continue;
        const segPoly = bufferPolyline([pts2d[i], pts2d[i + 1]], halfBuf, 2);
        if (segPoly && segPoly.length >= 3) {
          expresswayCorridors.push({ poly: segPoly, bounds: boundsOf(segPoly) });
        }
      }
    } else {
      const expanded = bufferPolyline(pts2d, halfBuf, 3) ?? e.corridorPolygon;
      if (expanded.length >= 3) {
        expresswayCorridors.push({ poly: expanded, bounds: boundsOf(expanded) });
      }
    }
  }
  const junctionCorridors: RoadCorridorIndex[] = [];
  for (const ix of intersections) {
    if (ix.junctionPolygon.length < 3) continue;
    const exp = expandJunctionCorridor(
      ix.junctionPolygon,
      ix.x,
      ix.z,
      ix.kind === 'roundabout' ? 3.2 : 1.4,
    );
    junctionCorridors.push({ poly: exp, bounds: boundsOf(exp) });
  }
  const roadCorridors: RoadCorridorIndex[] = [
    ...groundRoads.map((r) => ({
      poly: r.corridorPolygon,
      bounds: boundsOf(r.corridorPolygon),
    })),
    ...junctionCorridors,
    ...expresswayCorridors,
  ];

  const districtById = new Map(spec.districts.map((d) => [d.id, d]));
  const landmarkById = new Map(spec.landmarks.map((l) => [l.id, l]));
  const towerTracker = new PlacedTowerTracker();

  // V4: Pre-compute urban accessibility & sea-view context for every parcel and process
  // landmarks first, then highest-accessibility lots so sparse >= 18F point towers claim
  // prime consolidated corners cleanly with >= towerSeparationM sky gaps!
  const keyIntersections = intersections.filter((ix) => ix.kind === 'roundabout' || ix.isSignalized);
  const parcelEntries = parcelsOut.parcels.map((parcel) => {
    const district = districtById.get(parcel.districtId) ?? spec.districts[0];
    const urbanCtx = evaluateParcelUrbanContext(parcel, district, spec, terrainOut, keyIntersections);
    return { parcel, district, urbanCtx };
  });
  parcelEntries.sort((a, b) => {
    const aLm = a.parcel.landmarkId ? 1 : 0;
    const bLm = b.parcel.landmarkId ? 1 : 0;
    if (aLm !== bLm) return bLm - aLm;
    return b.urbanCtx.accessibilityScore - a.urbanCtx.accessibilityScore;
  });

  const buildings: BuildingInstance[] = [];

  for (const { parcel, district, urbanCtx } of parcelEntries) {
    // Allow occasional small cultural pavilions inside large waterfront_park parcels (skip on Chicago Grant Park to keep lawns formal!)
    const allowWaterfrontParkPavilion =
      !isChicagoLoop &&
      district.style === 'waterfront_park' &&
      parcel.landUse === 'park' &&
      parcel.area >= 950 &&
      parcel.area <= 6500 &&
      sample(spec.seed, 'wp_pav_ok', parcel.id) < 0.45;
    if ((parcel.landUse === 'park' || parcel.landUse === 'plaza') && !allowWaterfrontParkPavilion) {
      continue;
    }
    // Keep countryside outside fortified ancient city walls strictly green woodland (zero stray compounds outside moat!)
    if (
      fort?.enabled &&
      (Math.abs(parcel.centroid.x) > fort.wallRadiusX - 8 ||
        Math.abs(parcel.centroid.z) > fort.wallRadiusZ - 8)
    ) {
      continue;
    }

    const landmark = parcel.landmarkId ? landmarkById.get(parcel.landmarkId) : undefined;

    if (!landmark && !allowWaterfrontParkPavilion) {
      const occRoll = sample(spec.seed, 'bld_occ', parcel.id);
      // V4 Honest Figure-Ground Density: remove the old secret `+ 0.08` over-packing!
      const effectiveDensity = clamp(district.density, 0.15, 0.9);
      if (occRoll > effectiveDensity) continue;
    }

    const frontRotY = Math.atan2(parcel.frontNormal.x, parcel.frontNormal.z);
    const isClassicalSite =
      district.style === 'ancient_imperial' ||
      district.style === 'ancient_canal' ||
      (isAncientCity && (district.style === 'old_town' || Boolean(landmark)));
    const enforceSouthFacing =
      isClassicalSite &&
      spec.ancientStandards?.enabled !== false &&
      spec.ancientStandards?.strictSouthFacing !== false;

    let rotY = enforceSouthFacing
      ? 0
      : !landmark && district.style === 'residential_hill' && parcel.slope > 0.12
        ? terrainContourRotation(terrain, parcel.centroid.x, parcel.centroid.z, frontRotY)
        : !landmark && (district.style === 'ancient_imperial' || (isAncientCity && district.style === 'old_town'))
          ? Math.round(frontRotY / (Math.PI * 0.5)) * (Math.PI * 0.5)
          : frontRotY;

    const pBounds = boundsOf(parcel.polygon);
    const nearbyRoads = roadCorridors.filter((rc) => boundsOverlap(pBounds, rc.bounds, 2));

    const setback = isChicagoLoop
      ? 0.35
      : landmark
        ? 0.85
        : district.style === 'old_town' || district.style === 'ancient_canal'
          ? 0.75
          : district.style === 'residential_hill'
            ? 0.85
            : district.style === 'cbd' || district.style === 'coastal_cbd'
              ? 1.25
              : 1.0;
    const minSide = landmark
      ? 4.8
      : district.style === 'old_town' || district.style === 'ancient_canal'
        ? 4.6
        : district.style === 'residential_hill'
          ? 4.8
          : 5.8;
    const maxW = allowWaterfrontParkPavilion
      ? 13
      : isChicagoLoop
        ? 44
        : district.style === 'ancient_imperial'
          ? 36
          : district.style === 'old_town' || district.style === 'ancient_canal'
            ? 28
            : district.style === 'residential_hill'
              ? 18
              : 40;
    const maxD = allowWaterfrontParkPavilion
      ? 11
      : isChicagoLoop
        ? 40
        : district.style === 'ancient_imperial'
          ? 34
          : district.style === 'old_town' || district.style === 'ancient_canal'
            ? 26
            : district.style === 'residential_hill'
              ? 16
              : 36;

    let fitted = fitFootprintInParcel(
      parcel,
      rotY,
      setback,
      minSide,
      maxW,
      maxD,
      river,
      coast,
      cityWalls,
      nearbyRoads,
    );
    if (!fitted && enforceSouthFacing && Math.abs(frontRotY) > 0.08) {
      rotY = frontRotY;
      fitted = fitFootprintInParcel(
        parcel,
        rotY,
        setback,
        minSide,
        maxW,
        maxD,
        river,
        coast,
        cityWalls,
        nearbyRoads,
      );
    }
    if (!fitted) continue;
    const southFacing = Math.abs(Math.sin(rotY)) < 0.35 && Math.cos(rotY) > 0.65;

    // Multi-building side-by-side fill on large wide parcels
    const buildSlots: Array<{
      cx: number;
      cz: number;
      width: number;
      depth: number;
      footprint: Polygon;
      slotTag: string;
    }> = [];
    const canDualFill =
      !isChicagoLoop &&
      !landmark &&
      !parcel.isConsolidated &&
      !allowWaterfrontParkPavilion &&
      (district.style === 'old_town' ||
        district.style === 'ancient_canal' ||
        district.style === 'residential_hill' ||
        district.style === 'courtyard') &&
      fitted.width >= (isAncientCity ? 24 : 20) &&
      fitted.depth >= 9;

    if (canDualFill) {
      const gap = 2.4;
      const subW = (fitted.width - gap) * 0.5;
      const offsetX = subW * 0.5 + gap * 0.5;
      const leftPos = localToWorld(fitted.cx, fitted.cz, -offsetX, 0, rotY);
      const rightPos = localToWorld(fitted.cx, fitted.cz, offsetX, 0, rotY);
      if (
        isRectStrictlyClear(
          leftPos.x,
          leftPos.z,
          subW,
          fitted.depth,
          rotY,
          parcel.polygon,
          setback * 0.8,
          river,
          coast,
          cityWalls,
          nearbyRoads,
        ) &&
        isRectStrictlyClear(
          rightPos.x,
          rightPos.z,
          subW,
          fitted.depth,
          rotY,
          parcel.polygon,
          setback * 0.8,
          river,
          coast,
          cityWalls,
          nearbyRoads,
        )
      ) {
        buildSlots.push(
          {
            cx: leftPos.x,
            cz: leftPos.z,
            width: subW,
            depth: fitted.depth,
            footprint: rectPolygon(leftPos.x, leftPos.z, subW, fitted.depth, rotY),
            slotTag: 'a',
          },
          {
            cx: rightPos.x,
            cz: rightPos.z,
            width: subW,
            depth: fitted.depth,
            footprint: rectPolygon(rightPos.x, rightPos.z, subW, fitted.depth, rotY),
            slotTag: 'b',
          },
        );
      } else {
        buildSlots.push({ ...fitted, slotTag: '' });
      }
    } else {
      buildSlots.push({ ...fitted, slotTag: '' });
    }

    for (const slot of buildSlots) {
      const includeSteps =
        district.style === 'residential_hill' ||
        district.style === 'old_town' ||
        district.style === 'ancient_imperial' ||
        Boolean(landmark);
      const { slabY, plinthBands, entrySteps } = buildSteppedPlinths(
        slot.cx,
        slot.cz,
        slot.width,
        slot.depth,
        rotY,
        terrain,
        includeSteps,
        isAncientCity,
      );

      const slotParcel: CityParcel = slot.slotTag
        ? { ...parcel, id: `${parcel.id}.${slot.slotTag}` }
        : parcel;

      const massing = landmark
        ? (() => {
            const lmRes = buildLandmarkMassing(
              landmark,
              spec,
              slot.cx,
              slot.cz,
              slot.width,
              slot.depth,
              slabY,
              rotY,
              spec.seed,
              isAncientCity,
              southFacing,
            );
            towerTracker.register(slot.cx, slot.cz, lmRes.floors);
            return {
              ...lmRes,
              skylineTier: (lmRes.floors >= 18 ? 'landmark_tower' : 'low_civic') as BuildingSkylineTier,
              eraPalette: 'signature_landmark',
            };
          })()
        : buildDistrictMassing(
            slotParcel,
            spec,
            district,
            slot.cx,
            slot.cz,
            slot.width,
            slot.depth,
            slabY,
            rotY,
            spec.seed,
            isAncientCity,
            southFacing,
            urbanCtx,
            towerTracker,
          );

      const maxTopY = massing.parts.reduce(
        (acc, part) => Math.max(acc, part.baseY + part.height),
        slabY,
      );
      const totalHeight = Math.max(3, maxTopY - slabY);

      buildings.push({
        id: `bld.${slotParcel.id.replace(/^pcl\./, '')}`,
        parcelId: parcel.id,
        blockId: parcel.blockId,
        districtId: parcel.districtId,
        typology: massing.typology,
        facadeStyle: massing.facadeStyle,
        ...(massing.skylineTier ? { skylineTier: massing.skylineTier } : {}),
        ...(massing.eraPalette ? { eraPalette: massing.eraPalette } : {}),
        center: { x: slot.cx, y: slabY, z: slot.cz },
        rotationY: rotY,
        footprint: slot.footprint,
        totalHeight,
        floors: massing.floors,
        plinthBands,
        parts: massing.parts,
        ...(entrySteps ? { entrySteps } : {}),
        ...(massing.yingzao ? { yingzao: massing.yingzao } : {}),
        ...(landmark ? { landmarkId: landmark.id } : {}),
        ...(parcel.locked ? { locked: true } : {}),
      });
    }
  }

  const parcelHardscapes = generateParcelHardscapes(
    spec,
    terrain,
    parcelsOut.blocks,
    parcelsOut.parcels,
    buildings,
    isAncientCity,
  );

  const props = generateStreetscapeProps(
    spec,
    terrain,
    terrainOut,
    roadEdges,
    groundRoads,
    expresswayCorridors,
    intersections,
    parcelsOut.blocks,
    parcelsOut.parcels,
    buildings,
  );

  return { buildings, props, parcelHardscapes };
}
