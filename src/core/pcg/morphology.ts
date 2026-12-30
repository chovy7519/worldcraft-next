/**
 * Layer 4 V4 Morphology Engine — Multimodal Skylines, Vancouverism Tower Separation,
 * Cerdà Perimeter Courtyards, Coastal Amphitheater Stepping & 5-Role Chinese Ancient Stratification.
 *
 * Grounded directly in the Joan Busquets *Urban Grids* Knowledge Base
 * (`docs/knowledge-base/urban-grids/` & `src/core/data/gridArchetypes.ts`).
 */
import { clamp, sample, sampleRange } from '../rng';
import { v, type Vec2 } from '../geom/polygon';
import type {
  BuildingPart,
  BuildingSkylineTier,
  BuildingTypology,
  CaiGrade,
  CityParcel,
  FacadeStyle,
  IntersectionData,
  YingzaoMeta,
} from '../schema/scene';
import type { DistrictSpec, WorldSpec } from '../schema/worldSpec';
import { sampleCoastDistance, sampleRiverDistance, type TerrainStageOutput } from './terrain';
import { roofProfileFromYingzao, solveYingzaoStructure } from './yingzao';

export interface MassingResult {
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  skylineTier: BuildingSkylineTier;
  eraPalette: string;
  parts: BuildingPart[];
  floors: number;
  yingzao?: YingzaoMeta;
}

export interface ParcelUrbanContext {
  coastSd: number;
  riverDist: number;
  isWaterfrontFrontRow: boolean;
  isSecondCoastalBand: boolean;
  isInlandCore: boolean;
  nearestRoundaboutDist: number;
  accessibilityScore: number;
}

/** Tracks placed tall towers (`>= 18F`) to enforce Vancouverism / Busquets tower separation. */
export class PlacedTowerTracker {
  private readonly towers: Array<{ x: number; z: number; floors: number }> = [];

  canPlaceTower(x: number, z: number, minSeparationM: number): boolean {
    for (const t of this.towers) {
      if (Math.hypot(x - t.x, z - t.z) < minSeparationM) return false;
    }
    return true;
  }

  register(x: number, z: number, floors: number): void {
    if (floors >= 18) {
      this.towers.push({ x, z, floors });
    }
  }

  get count(): number {
    return this.towers.length;
  }
}

// ---------------------------------------------------------------------------
// Multi-Era Chromatic Palettes (Rich contrast — no single-color washout!)
// ---------------------------------------------------------------------------

const COASTAL_GLASS_PALETTE = ['#4f8ab3', '#5f9bc4', '#427ba3', '#6ca8cf'];
const BRONZE_CURTAIN_PALETTE = ['#7b634e', '#695545', '#8d7258', '#5c4b3e'];
const STONE_MODERN_PALETTE = ['#c2c6cc', '#b3b8bf', '#cbc8c0', '#a9b2bc'];
const WARM_LIMESTONE_PALETTE = ['#dfd5c2', '#d6c9b2', '#e7decb', '#cbbda4'];
const TERRACOTTA_BRICK_PALETTE = ['#b96d51', '#c77c5c', '#a85f46', '#cf8a68'];
const COASTAL_WHITE_PALETTE = ['#eceff1', '#e5e9ec', '#f1eee8', '#e1e7ec'];
const BRICK_COURTYARD_PALETTE = ['#bc7d62', '#c88c6f', '#a96e55', '#d09b7d'];
const WARM_STUCCO_PALETTE = ['#e9dcc8', '#e0ceb4', '#d8c2a4', '#efe5d6'];
const PLASTER_TIMBER_PALETTE = ['#ebe0cf', '#e1d2bc', '#d8c6ab', '#efe7da'];
const SUZHOU_WHITE_PALETTE = ['#f3f0e8', '#ece8df', '#f6f3ec', '#e7e2d8'];
const ANCIENT_GREY_BRICK_PALETTE = ['#97938c', '#8b8882', '#a8a298', '#7f7c76', '#b3aba0'];
const ANCIENT_SLATE_TILE_PALETTE = ['#353c45', '#404852', '#2c323a', '#4a5058'];
const ANCIENT_CLAY_TILE_PALETTE = ['#5c473d', '#6b4d3e', '#4f443e'];
const ANCIENT_VERMILION_PALETTE = ['#96382d', '#a24034', '#863128'];
const GREEN_GLAZE_ROOF_PALETTE = ['#2f7d5f', '#388a6a', '#2a6f54'];
const IMPERIAL_GOLD_ROOF_PALETTE = ['#c4963c', '#b38632', '#d0a246'];
const MIESIAN_DARK_STEEL_PALETTE = ['#2d333b', '#353b44', '#262b32', '#3d444d'];
const CHICAGO_TERRACOTTA_PALETTE = ['#a95942', '#9c4f3b', '#b8684e', '#8f4735'];
const ART_DECO_LIMESTONE_PALETTE = ['#d9cfbc', '#cfc3ae', '#e2d9c8', '#c6baa3'];

function localToWorld(cx: number, cz: number, lx: number, lz: number, rotY: number): Vec2 {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return v(cx + lx * cos + lz * sin, cz - lx * sin + lz * cos);
}

function pick<T>(arr: ReadonlyArray<T>, seed: number, salt: string, key: string): T {
  return arr[Math.floor(sample(seed, salt, key) * arr.length) % arr.length];
}

// ---------------------------------------------------------------------------
// Urban Accessibility & Coastal Amphitheater Context Evaluator
// ---------------------------------------------------------------------------

export function evaluateParcelUrbanContext(
  parcel: CityParcel,
  district: DistrictSpec,
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  keyIntersections: ReadonlyArray<IntersectionData>,
): ParcelUrbanContext {
  const { x: cx, z: cz } = parcel.centroid;
  const coastSd =
    terrainOut.coast?.enabled && terrainOut.shorelineCurve
      ? sampleCoastDistance(cx, cz, spec, terrainOut.shorelineCurve).signedDistance
      : Infinity;
  const riverDist = terrainOut.river.enabled
    ? Math.max(0, sampleRiverDistance(cx, cz, terrainOut.river).distance - terrainOut.river.width * 0.5)
    : Infinity;

  let nearestRoundaboutDist = Infinity;
  let nearestSignalDist = Infinity;
  for (const ix of keyIntersections) {
    const d = Math.hypot(cx - ix.x, cz - ix.z);
    if (ix.kind === 'roundabout' && d < nearestRoundaboutDist) nearestRoundaboutDist = d;
    if (ix.isSignalized && d < nearestSignalDist) nearestSignalDist = d;
  }

  const distToCenter = Math.hypot(cx - district.center[0], cz - district.center[1]);
  const centerFactor = clamp(1 - distToCenter / Math.max(80, district.radius * 1.15), 0, 1);
  const roundaboutBonus = clamp(1 - nearestRoundaboutDist / 135, 0, 1) * 0.24;
  const signalBonus = clamp(1 - nearestSignalDist / 70, 0, 1) * 0.1;
  const roadBonus =
    parcel.frontRoadTier === 'avenue'
      ? 0.2
      : parcel.frontRoadTier === 'arterial'
        ? 0.13
        : parcel.frontRoadTier === 'waterfront'
          ? 0.08
          : 0;
  const lotBonus =
    (parcel.isConsolidated ? 0.24 : 0) +
    (parcel.isCornerLot ? 0.16 : 0) +
    clamp((parcel.area - 500) / 1400, -0.08, 0.14);

  // Coastal amphitheater: waterfront front row stays lower & transparent, inland rises dramatically!
  const isWaterfrontFrontRow = Number.isFinite(coastSd) && coastSd < 62;
  const isSecondCoastalBand = Number.isFinite(coastSd) && coastSd >= 62 && coastSd < 130;
  const isInlandCore = !Number.isFinite(coastSd) || coastSd >= 130;
  const coastalModifier = Number.isFinite(coastSd)
    ? isWaterfrontFrontRow
      ? -0.34
      : isSecondCoastalBand
        ? 0.02
        : 0.18
    : 0;

  const accessibilityScore = clamp(
    0.18 + centerFactor * 0.24 + roundaboutBonus + signalBonus + roadBonus + lotBonus + coastalModifier,
    0,
    1,
  );

  return {
    coastSd,
    riverDist,
    isWaterfrontFrontRow,
    isSecondCoastalBand,
    isInlandCore,
    nearestRoundaboutDist,
    accessibilityScore,
  };
}

// ---------------------------------------------------------------------------
// 1. Vancouverism Slender Point Tower (`slender_point_tower` / `coastal_skyscraper`)
// ---------------------------------------------------------------------------

export function buildSlenderPointTowerGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
  useIconicSkyscraperTag = false,
): MassingResult {
  const parts: BuildingPart[] = [];
  const totalFloors = clamp(Math.round(targetFloors), 13, 42);
  const floorH = 3.65;

  // 4 contrasting multi-era facade palettes (no uniform cyan glass wall!)
  const eraRoll = sample(seed, 'spt_era', pid);
  let facadeStyle: FacadeStyle;
  let shaftColor: string;
  let accentColor: string;
  let eraPalette: string;

  if (eraRoll < 0.34) {
    facadeStyle = 'coastal_glass';
    shaftColor = pick(COASTAL_GLASS_PALETTE, seed, 'spt_cg', pid);
    accentColor = '#d8ebf7';
    eraPalette = 'contemporary_coastal_glass';
  } else if (eraRoll < 0.62) {
    facadeStyle = 'bronze_curtain';
    shaftColor = pick(BRONZE_CURTAIN_PALETTE, seed, 'spt_bc', pid);
    accentColor = '#c8aa82';
    eraPalette = 'anodized_bronze_tower';
  } else if (eraRoll < 0.82) {
    facadeStyle = 'stone_modern';
    shaftColor = pick(STONE_MODERN_PALETTE, seed, 'spt_sm', pid);
    accentColor = '#dce3ea';
    eraPalette = 'modern_stone_highrise';
  } else {
    facadeStyle = 'warm_limestone';
    shaftColor = pick(WARM_LIMESTONE_PALETTE, seed, 'spt_wl', pid);
    accentColor = '#ede5d6';
    eraPalette = 'art_deco_limestone_tower';
  }

  const podiumColor = pick(WARM_LIMESTONE_PALETTE, seed, 'spt_pod', pid);

  // 1. Human-scale 3-5F build-to-line streetwall podium
  const colonnadeH = 4.5;
  const podiumFloors = clamp(Math.round(sampleRange(seed, 'spt_pf', 2, 4, pid)), 2, 4);
  const podiumH = podiumFloors * 3.7;

  parts.push(
    {
      kind: 'colonnade_base',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: colonnadeH,
      depth: d,
      rotationY: rotY,
      floors: 1,
      color: podiumColor,
      accentColor: '#526576',
      hasWindows: true,
    },
    {
      kind: 'podium',
      x: cx,
      z: cz,
      baseY: slabY + colonnadeH,
      width: w * 0.96,
      height: podiumH,
      depth: d * 0.96,
      rotationY: rotY,
      floors: podiumFloors,
      color: podiumColor,
      hasWindows: true,
    },
  );

  // 2. Slender Vancouverism point-tower shaft (0.42..0.56 lot width/depth -> sculpted individual peak!)
  const shaftFracW = sampleRange(seed, 'spt_sw', 0.43, 0.56, pid);
  const shaftFracD = sampleRange(seed, 'spt_sd', 0.43, 0.56, pid);
  const sw = clamp(w * shaftFracW, Math.min(w - 1.2, 8.2), Math.min(w - 1.5, 19.5));
  const sd = clamp(d * shaftFracD, Math.min(d - 1.2, 8.2), Math.min(d - 1.5, 19.5));
  const shiftX = (sample(seed, 'spt_sx', pid) - 0.5) * Math.max(0, w - sw) * 0.52;
  const shiftZ = (sample(seed, 'spt_sz', pid) - 0.5) * Math.max(0, d - sd) * 0.52;
  const sPos = localToWorld(cx, cz, shiftX, shiftZ, rotY);

  const remFloors = Math.max(7, totalFloors - podiumFloors - 1);
  const variant = Math.floor(sample(seed, 'spt_var', pid) * 3);
  let curY = slabY + colonnadeH + podiumH;

  if (variant === 0) {
    // Variant A: Chamfered sleek glass/bronze shaft + mechanical recess + upper setback + crown fins
    const lowerFl = Math.max(4, Math.round(remFloors * 0.66));
    const upperFl = Math.max(3, remFloors - lowerFl);
    const lowerH = lowerFl * floorH;
    const upperH = upperFl * floorH;
    parts.push({
      kind: 'chamfered_tower',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw,
      height: lowerH,
      depth: sd,
      rotationY: rotY,
      floors: lowerFl,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    curY += lowerH;

    parts.push({
      kind: 'parapet_roof',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.88,
      height: 1.6,
      depth: sd * 0.88,
      rotationY: rotY,
      floors: 0,
      color: '#485460',
      hasWindows: false,
    });
    curY += 1.6;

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
      floors: upperFl,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    curY += upperH;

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
      color: accentColor,
      accentColor: shaftColor,
      hasWindows: false,
    });
    if (totalFloors >= 24) {
      parts.push({
        kind: 'spire',
        x: sPos.x,
        z: sPos.z,
        baseY: curY + 3.4,
        width: 1.15,
        height: 13,
        depth: 1.15,
        rotationY: rotY,
        floors: 0,
        color: accentColor,
        hasWindows: false,
      });
    } else {
      parts.push({
        kind: 'helipad',
        x: sPos.x,
        z: sPos.z,
        baseY: curY + 0.5,
        width: Math.min(uw * 0.68, 9.5),
        height: 0.55,
        depth: Math.min(ud * 0.68, 9.5),
        rotationY: rotY,
        floors: 0,
        color: '#5a6672',
        accentColor: '#f0d878',
        hasWindows: false,
      });
    }
  } else if (variant === 1) {
    // Variant B: Stepped Art-Deco / wedding-tier setback masonry or bronze shaft
    const f1 = Math.max(4, Math.round(remFloors * 0.54));
    const f2 = Math.max(2, Math.round(remFloors * 0.28));
    const f3 = Math.max(2, remFloors - f1 - f2);
    parts.push({
      kind: 'shaft',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw,
      height: f1 * floorH,
      depth: sd,
      rotationY: rotY,
      floors: f1,
      color: shaftColor,
      hasWindows: true,
    });
    curY += f1 * floorH;
    parts.push({
      kind: 'crown',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.8,
      height: f2 * floorH,
      depth: sd * 0.8,
      rotationY: rotY,
      floors: f2,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    curY += f2 * floorH;
    parts.push({
      kind: 'crown',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.6,
      height: f3 * floorH,
      depth: sd * 0.6,
      rotationY: rotY,
      floors: f3,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    curY += f3 * floorH;
    parts.push({
      kind: 'parapet_roof',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.62,
      height: 1.2,
      depth: sd * 0.62,
      rotationY: rotY,
      floors: 0,
      color: '#5a636d',
      hasWindows: false,
    });
    if (totalFloors >= 22) {
      parts.push({
        kind: 'spire',
        x: sPos.x,
        z: sPos.z,
        baseY: curY + 1.2,
        width: 1.0,
        height: 11.5,
        depth: 1.0,
        rotationY: rotY,
        floors: 0,
        color: accentColor,
        hasWindows: false,
      });
    }
  } else {
    // Variant C: Sculptural twin-volume asymmetric contemporary point tower
    const mainFl = Math.max(5, Math.round(remFloors * 0.78));
    const sideFl = Math.max(3, Math.round(remFloors * 0.56));
    const topFl = Math.max(2, remFloors - mainFl);
    parts.push({
      kind: 'chamfered_tower',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.92,
      height: mainFl * floorH,
      depth: sd * 0.92,
      rotationY: rotY,
      floors: mainFl,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    const wingOff = localToWorld(sPos.x, sPos.z, sw * 0.28, -sd * 0.14, rotY);
    parts.push({
      kind: 'shaft',
      x: wingOff.x,
      z: wingOff.z,
      baseY: curY,
      width: sw * 0.52,
      height: sideFl * floorH,
      depth: sd * 0.64,
      rotationY: rotY,
      floors: sideFl,
      color: podiumColor,
      hasWindows: true,
    });
    curY += mainFl * floorH;
    parts.push({
      kind: 'crown',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.74,
      height: topFl * floorH,
      depth: sd * 0.74,
      rotationY: rotY,
      floors: topFl,
      color: shaftColor,
      accentColor,
      hasWindows: true,
    });
    curY += topFl * floorH;
    parts.push({
      kind: 'crown_fins',
      x: sPos.x,
      z: sPos.z,
      baseY: curY,
      width: sw * 0.76,
      height: 2.8,
      depth: sd * 0.76,
      rotationY: rotY,
      floors: 0,
      color: accentColor,
      hasWindows: false,
    });
  }

  return {
    typology: useIconicSkyscraperTag ? 'coastal_skyscraper' : 'slender_point_tower',
    facadeStyle,
    skylineTier: 'landmark_tower',
    eraPalette,
    parts,
    floors: totalFloors,
  };
}

// ---------------------------------------------------------------------------
// 2. Cerdà / Mediterranean Perimeter Courtyard Block (`perimeter_courtyard`)
// ---------------------------------------------------------------------------

export function buildPerimeterCourtyardGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
  coastalMode: boolean,
): MassingResult {
  const parts: BuildingPart[] = [];
  const floors = clamp(Math.round(targetFloors), 3, 13);
  const floorH = 3.35;
  const h = floors * floorH;

  const styleRoll = sample(seed, 'pc_mat', pid);
  let facadeStyle: FacadeStyle;
  let wallColor: string;
  let eraPalette: string;
  if (styleRoll < 0.34) {
    facadeStyle = 'terracotta_brick';
    wallColor = pick(TERRACOTTA_BRICK_PALETTE, seed, 'pc_tb', pid);
    eraPalette = 'terracotta_perimeter';
  } else if (styleRoll < 0.64) {
    facadeStyle = 'warm_limestone';
    wallColor = pick(WARM_LIMESTONE_PALETTE, seed, 'pc_wl', pid);
    eraPalette = 'cerda_limestone_court';
  } else if (styleRoll < 0.84) {
    facadeStyle = coastalMode ? 'warm_stucco' : 'brick_courtyard';
    wallColor = pick(coastalMode ? WARM_STUCCO_PALETTE : BRICK_COURTYARD_PALETTE, seed, 'pc_st', pid);
    eraPalette = coastalMode ? 'mediterranean_stucco_court' : 'heritage_brick_court';
  } else {
    facadeStyle = 'stone_modern';
    wallColor = pick(STONE_MODERN_PALETTE, seed, 'pc_sm', pid);
    eraPalette = 'contemporary_perimeter';
  }
  const roofColor = '#585c63';

  if (w >= 13 && d >= 13) {
    const wingT = clamp(Math.min(w, d) * 0.25, 3.8, 7.2);
    const closedRing = w >= 17 && d >= 17 && sample(seed, 'pc_ring', pid) < 0.55;
    const backPos = localToWorld(cx, cz, 0, -(d - wingT) * 0.5, rotY);
    const frontPos = localToWorld(cx, cz, 0, (d - wingT) * 0.5, rotY);
    const sideDepth = Math.max(3.6, d - (closedRing ? wingT * 2 : wingT));
    const sideCenterZ = closedRing ? 0 : wingT * 0.5;
    const leftPos = localToWorld(cx, cz, -(w - wingT) * 0.5, sideCenterZ, rotY);
    const rightPos = localToWorld(cx, cz, (w - wingT) * 0.5, sideCenterZ, rotY);

    const sideFl = Math.max(2, floors - 1);
    const frontFl = Math.max(2, floors - (sample(seed, 'pc_sf', pid) < 0.5 ? 1 : 0));

    const wings: Array<{ pos: Vec2; ww: number; dd: number; fl: number }> = [
      { pos: backPos, ww: w, dd: wingT, fl: floors },
      { pos: leftPos, ww: wingT, dd: sideDepth, fl: sideFl },
      { pos: rightPos, ww: wingT, dd: sideDepth, fl: sideFl },
    ];
    if (closedRing) {
      wings.push({ pos: frontPos, ww: w, dd: wingT, fl: frontFl });
    }

    for (const wg of wings) {
      const wh = wg.fl * floorH;
      parts.push(
        {
          kind: 'wing',
          x: wg.pos.x,
          z: wg.pos.z,
          baseY: slabY,
          width: wg.ww,
          height: wh,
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
          baseY: slabY + wh,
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
  } else {
    // Compact L-shaped corner perimeter block with pocket rear court
    const mainD = d * 0.56;
    const mainPos = localToWorld(cx, cz, 0, -(d - mainD) * 0.5, rotY);
    const armW = w * 0.48;
    const armD = d - mainD;
    const armPos = localToWorld(cx, cz, -(w - armW) * 0.5, mainD * 0.5, rotY);
    const armFl = Math.max(2, floors - 1);
    parts.push(
      {
        kind: 'wing',
        x: mainPos.x,
        z: mainPos.z,
        baseY: slabY,
        width: w,
        height: h,
        depth: mainD,
        rotationY: rotY,
        floors,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'parapet_roof',
        x: mainPos.x,
        z: mainPos.z,
        baseY: slabY + h,
        width: w + 0.2,
        height: 0.8,
        depth: mainD + 0.2,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
      {
        kind: 'wing',
        x: armPos.x,
        z: armPos.z,
        baseY: slabY,
        width: armW,
        height: armFl * floorH,
        depth: armD,
        rotationY: rotY,
        floors: armFl,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'parapet_roof',
        x: armPos.x,
        z: armPos.z,
        baseY: slabY + armFl * floorH,
        width: armW + 0.2,
        height: 0.8,
        depth: armD + 0.2,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
      },
    );
  }

  return {
    typology: 'perimeter_courtyard',
    facadeStyle,
    skylineTier: floors >= 8 ? 'avenue_midrise' : 'streetwall',
    eraPalette,
    parts,
    floors,
  };
}

// ---------------------------------------------------------------------------
// 3. Avenue Mid-Rise Office / Mixed-Use Slab (`midrise_slab`)
// ---------------------------------------------------------------------------

export function buildAvenueMidriseGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
): MassingResult {
  const parts: BuildingPart[] = [];
  const floors = clamp(Math.round(targetFloors), 7, 16);
  const floorH = 3.5;

  const styleRoll = sample(seed, 'amr_mat', pid);
  let facadeStyle: FacadeStyle;
  let bodyColor: string;
  let eraPalette: string;
  if (styleRoll < 0.28) {
    facadeStyle = 'stone_modern';
    bodyColor = pick(STONE_MODERN_PALETTE, seed, 'amr_sm', pid);
    eraPalette = 'midrise_stone_office';
  } else if (styleRoll < 0.54) {
    facadeStyle = 'terracotta_brick';
    bodyColor = pick(TERRACOTTA_BRICK_PALETTE, seed, 'amr_tb', pid);
    eraPalette = 'midrise_terracotta_loft';
  } else if (styleRoll < 0.78) {
    facadeStyle = 'warm_limestone';
    bodyColor = pick(WARM_LIMESTONE_PALETTE, seed, 'amr_wl', pid);
    eraPalette = 'midrise_limestone_avenue';
  } else {
    facadeStyle = 'coastal_white_concrete';
    bodyColor = pick(COASTAL_WHITE_PALETTE, seed, 'amr_wc', pid);
    eraPalette = 'midrise_modern_white';
  }

  const baseH = 4.2;
  const mainFl = Math.max(4, floors - 2);
  const crownFl = Math.max(1, floors - mainFl - 1);
  const mainH = mainFl * floorH;
  const crownH = crownFl * floorH;

  parts.push(
    {
      kind: 'colonnade_base',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: baseH,
      depth: d,
      rotationY: rotY,
      floors: 1,
      color: pick(WARM_LIMESTONE_PALETTE, seed, 'amr_bc', pid),
      hasWindows: true,
    },
    {
      kind: 'shaft',
      x: cx,
      z: cz,
      baseY: slabY + baseH,
      width: w * 0.94,
      height: mainH,
      depth: d * 0.92,
      rotationY: rotY,
      floors: mainFl,
      color: bodyColor,
      hasWindows: true,
    },
    {
      kind: 'crown',
      x: cx,
      z: cz,
      baseY: slabY + baseH + mainH,
      width: w * 0.78,
      height: crownH,
      depth: d * 0.76,
      rotationY: rotY,
      floors: crownFl,
      color: bodyColor,
      accentColor: '#dce3ea',
      hasWindows: true,
    },
    {
      kind: 'parapet_roof',
      x: cx,
      z: cz,
      baseY: slabY + baseH + mainH + crownH,
      width: w * 0.8,
      height: 0.95,
      depth: d * 0.78,
      rotationY: rotY,
      floors: 0,
      color: '#57606b',
      hasWindows: false,
    },
  );

  return {
    typology: 'midrise_slab',
    facadeStyle,
    skylineTier: 'avenue_midrise',
    eraPalette,
    parts,
    floors,
  };
}

// ---------------------------------------------------------------------------
// 4. Fine-Grain Urban Streetwall Infill (`courtyard_block` / `midrise_slab` / `pitched_old_town`)
// ---------------------------------------------------------------------------

export function buildStreetwallInfillGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
): MassingResult {
  const parts: BuildingPart[] = [];
  const floors = clamp(Math.round(targetFloors), 3, 7);
  const floorH = 3.25;

  const styleRoll = sample(seed, 'sw_mat', pid);
  let facadeStyle: FacadeStyle;
  let wallColor: string;
  let eraPalette: string;
  let typology: BuildingTypology;

  if (styleRoll < 0.3) {
    facadeStyle = 'brick_courtyard';
    wallColor = pick(BRICK_COURTYARD_PALETTE, seed, 'sw_bc', pid);
    eraPalette = 'historic_brick_streetwall';
    typology = 'courtyard_block';
  } else if (styleRoll < 0.58) {
    facadeStyle = 'terracotta_brick';
    wallColor = pick(TERRACOTTA_BRICK_PALETTE, seed, 'sw_tb', pid);
    eraPalette = 'terracotta_retail_streetwall';
    typology = 'courtyard_block';
  } else if (styleRoll < 0.82) {
    facadeStyle = 'warm_limestone';
    wallColor = pick(WARM_LIMESTONE_PALETTE, seed, 'sw_wl', pid);
    eraPalette = 'limestone_commercial_arcade';
    typology = 'midrise_slab';
  } else {
    facadeStyle = 'plaster_timber';
    wallColor = pick(PLASTER_TIMBER_PALETTE, seed, 'sw_pt', pid);
    eraPalette = 'heritage_timber_infill';
    typology = 'pitched_old_town';
  }

  const arcadeH = 3.8;
  const upperFl = Math.max(1, floors - 1);
  const upperH = upperFl * floorH;

  parts.push(
    {
      kind: 'colonnade_base',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: arcadeH,
      depth: d,
      rotationY: rotY,
      floors: 1,
      color: '#d9d1c3',
      hasWindows: true,
    },
    {
      kind: 'wing',
      x: cx,
      z: cz,
      baseY: slabY + arcadeH,
      width: w * 0.96,
      height: upperH,
      depth: d * 0.92,
      rotationY: rotY,
      floors: upperFl,
      color: wallColor,
      hasWindows: true,
    },
  );

  if (typology === 'pitched_old_town') {
    parts.push({
      kind: 'pitched_hip_roof',
      x: cx,
      z: cz,
      baseY: slabY + arcadeH + upperH,
      width: w * 1.02,
      height: clamp(Math.min(w, d) * 0.24, 1.8, 3.2),
      depth: d * 0.98,
      rotationY: rotY,
      floors: 0,
      color: pick(ANCIENT_CLAY_TILE_PALETTE, seed, 'sw_rf', pid),
      hasWindows: false,
    });
  } else {
    parts.push({
      kind: 'parapet_roof',
      x: cx,
      z: cz,
      baseY: slabY + arcadeH + upperH,
      width: w * 0.98,
      height: 0.9,
      depth: d * 0.94,
      rotationY: rotY,
      floors: 0,
      color: '#5a5855',
      hasWindows: false,
    });
  }

  return {
    typology,
    facadeStyle,
    skylineTier: 'streetwall',
    eraPalette,
    parts,
    floors,
  };
}

// ---------------------------------------------------------------------------
// 5. Low-Rise Sculptural Civic Pavilion / Waterfront Café (`civic_pavilion`)
// ---------------------------------------------------------------------------

export function buildCivicPavilionGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors = 2,
): MassingResult {
  const parts: BuildingPart[] = [];
  const floors = clamp(Math.round(targetFloors), 1, 3);
  const styleRoll = sample(seed, 'cp_mat', pid);
  const facadeStyle: FacadeStyle =
    styleRoll < 0.36
      ? 'warm_limestone'
      : styleRoll < 0.68
        ? 'coastal_glass'
        : styleRoll < 0.86
          ? 'plaster_timber'
          : 'civic_stone';
  const bodyColor =
    facadeStyle === 'coastal_glass'
      ? pick(COASTAL_GLASS_PALETTE, seed, 'cp_cg', pid)
      : facadeStyle === 'plaster_timber'
        ? pick(PLASTER_TIMBER_PALETTE, seed, 'cp_pt', pid)
        : pick(WARM_LIMESTONE_PALETTE, seed, 'cp_wl', pid);

  const baseH = floors === 1 ? 4.4 : 4.2;
  const pw = clamp(w * 0.86, 5.5, w);
  const pd = clamp(d * 0.82, 5.5, d);

  parts.push({
    kind: 'colonnade_base',
    x: cx,
    z: cz,
    baseY: slabY,
    width: pw,
    height: baseH,
    depth: pd,
    rotationY: rotY,
    floors: 1,
    color: bodyColor,
    accentColor: '#5c7285',
    hasWindows: true,
  });

  let curY = slabY + baseH;
  if (floors >= 2) {
    const upperFl = floors - 1;
    const upperH = upperFl * 3.4;
    parts.push({
      kind: 'wing',
      x: cx,
      z: cz,
      baseY: curY,
      width: pw * 0.78,
      height: upperH,
      depth: pd * 0.74,
      rotationY: rotY,
      floors: upperFl,
      color: bodyColor,
      hasWindows: true,
    });
    curY += upperH;
  }

  // Wide cantilevered architectural roof canopy
  parts.push({
    kind: sample(seed, 'cp_rk', pid) < 0.45 ? 'pitched_hip_roof' : 'parapet_roof',
    x: cx,
    z: cz,
    baseY: curY,
    width: pw * 0.96,
    height: sample(seed, 'cp_rk', pid) < 0.45 ? 2.1 : 1.05,
    depth: pd * 0.94,
    rotationY: rotY,
    floors: 0,
    color: '#4e5964',
    hasWindows: false,
  });

  return {
    typology: 'civic_pavilion',
    facadeStyle,
    skylineTier: 'low_civic',
    eraPalette: 'sculptural_civic_pavilion',
    parts,
    floors,
  };
}

// ---------------------------------------------------------------------------
// 6. Chinese Ancient City V4 5-Role 《营造法式》 Stratification Grammars
// ---------------------------------------------------------------------------

/** Role 1: `前店后宅` 2–3F Timber Commercial Shophouse & Street Arcade (`qilou_shophouse`). */
export function buildQilouShophouseGrammar(
  pid: string,
  spec: WorldSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  southFacing: boolean,
  isCanalZone: boolean,
  allowThreeFloors: boolean,
): MassingResult {
  const parts: BuildingPart[] = [];
  const std = spec.ancientStandards;
  const dynasty = std?.dynasty ?? 'song_yingzao';
  const juzheStrength = std?.juzheStrength ?? 0.76;

  const floors = allowThreeFloors && sample(seed, 'ql_3f', pid) < 0.3 ? 3 : 2;
  const caiGrade: CaiGrade = floors >= 3 ? 5 : 6;

  const shopW = clamp(w * 0.94, 5.2, w);
  const shopD = clamp(d * (d >= 14 ? 0.54 : 0.86), 4.6, Math.min(d, 11.5));
  const yingzao = solveYingzaoStructure({
    caiGrade,
    dynasty,
    maxWidth: shopW,
    maxDepth: shopD,
    juzheStrength,
    dougongEnabled: caiGrade <= 5 && std?.dougongEnabled !== false,
    xumizuoEnabled: false,
    southFacing,
  });
  const roofProfile = roofProfileFromYingzao(yingzao);

  const facadeStyle: FacadeStyle = isCanalZone
    ? sample(seed, 'ql_cf', pid) < 0.5
      ? 'suzhou_white_plaster'
      : 'plaster_timber'
    : sample(seed, 'ql_mf', pid) < 0.45
      ? 'ancient_vermilion_wood'
      : 'plaster_timber';

  const wallColor =
    facadeStyle === 'suzhou_white_plaster'
      ? pick(SUZHOU_WHITE_PALETTE, seed, 'ql_sw', pid)
      : facadeStyle === 'ancient_vermilion_wood'
        ? pick(ANCIENT_VERMILION_PALETTE, seed, 'ql_av', pid)
        : pick(PLASTER_TIMBER_PALETTE, seed, 'ql_pt', pid);
  const roofColor =
    floors >= 3 && sample(seed, 'ql_gr', pid) < 0.35
      ? pick(GREEN_GLAZE_ROOF_PALETTE, seed, 'ql_gc', pid)
      : pick(ANCIENT_SLATE_TILE_PALETTE, seed, 'ql_rc', pid);

  const frontZ = d >= 14 ? (d - shopD) * 0.5 - 0.2 : 0;
  const shopPos = localToWorld(cx, cz, 0, frontZ, rotY);
  const groundH = clamp(yingzao.colHeight, 3.3, 4.2);
  const upperH = (floors - 1) * 3.15;

  // 1. Open street-facing wooden shopfront arcade + upper timber veranda gallery
  parts.push(
    {
      kind: 'colonnade_bay',
      x: shopPos.x,
      z: shopPos.z,
      baseY: slabY,
      width: shopW,
      height: groundH,
      depth: shopD,
      rotationY: rotY,
      floors: 1,
      bays: yingzao.bays,
      color: '#8f392e',
      accentColor: '#c9a66b',
      hasWindows: true,
    },
    {
      kind: 'colonnade_bay',
      x: shopPos.x,
      z: shopPos.z,
      baseY: slabY + groundH,
      width: shopW * 0.96,
      height: upperH,
      depth: shopD * 0.92,
      rotationY: rotY,
      floors: floors - 1,
      bays: yingzao.bays,
      color: wallColor,
      accentColor: '#7a332a',
      hasWindows: true,
    },
  );

  // Projecting front street-side timber arcade eaves (`骑楼挑檐/游廊`)
  const verPos = localToWorld(cx, cz, 0, frontZ + shopD * 0.5 + 0.55, rotY);
  parts.push({
    kind: 'corridor_veranda',
    x: verPos.x,
    z: verPos.z,
    baseY: slabY,
    width: shopW * 0.92,
    height: groundH * 0.92,
    depth: 1.25,
    rotationY: rotY,
    floors: 0,
    color: '#8e382e',
    accentColor: roofColor,
    hasWindows: false,
  });

  let roofBaseY = slabY + groundH + upperH;
  if (yingzao.dougongHeight > 0) {
    parts.push({
      kind: 'dougong_band',
      x: shopPos.x,
      z: shopPos.z,
      baseY: roofBaseY,
      width: shopW + 0.5,
      height: yingzao.dougongHeight,
      depth: shopD + 0.5,
      rotationY: rotY,
      floors: 0,
      bays: yingzao.bays,
      color: '#963b2f',
      accentColor: '#3a786b',
      hasWindows: false,
    });
    roofBaseY += yingzao.dougongHeight;
  }

  parts.push({
    kind: floors >= 3 ? 'double_eave_roof' : 'flying_eave_gable',
    x: shopPos.x,
    z: shopPos.z,
    baseY: roofBaseY,
    width: shopW + yingzao.eaveOverhang * 1.8,
    height: clamp(shopD * yingzao.juzheRatio * (floors >= 3 ? 1.45 : 1.3), 2.1, 4.4),
    depth: shopD + yingzao.eaveOverhang * 1.8,
    rotationY: rotY,
    floors: 0,
    color: roofColor,
    accentColor: floors >= 3 ? '#c9a455' : '#656c75',
    hasWindows: false,
    roofProfile,
  });

  // 2. Rear residential domestic yard & low back hall (`后宅`) on deeper lots
  if (d >= 14.5) {
    const rearSpace = d - shopD - 1.2;
    const rearD = clamp(rearSpace * 0.58, 3.6, 6.2);
    const rearW = clamp(w * 0.84, 4.6, w - 1.2);
    const rearPos = localToWorld(cx, cz, 0, -(d - rearD) * 0.5 + 0.4, rotY);
    const wallT = 0.55;
    const leftWall = localToWorld(cx, cz, -(w - wallT) * 0.5, -shopD * 0.28, rotY);
    const rightWall = localToWorld(cx, cz, (w - wallT) * 0.5, -shopD * 0.28, rotY);
    parts.push(
      {
        kind: 'courtyard_wall',
        x: leftWall.x,
        z: leftWall.z,
        baseY: slabY,
        width: wallT,
        height: 2.5,
        depth: rearSpace,
        rotationY: rotY,
        floors: 0,
        color: isCanalZone ? '#ece7dd' : '#9c978e',
        hasWindows: false,
      },
      {
        kind: 'courtyard_wall',
        x: rightWall.x,
        z: rightWall.z,
        baseY: slabY,
        width: wallT,
        height: 2.5,
        depth: rearSpace,
        rotationY: rotY,
        floors: 0,
        color: isCanalZone ? '#ece7dd' : '#9c978e',
        hasWindows: false,
      },
      {
        kind: 'wing',
        x: rearPos.x,
        z: rearPos.z,
        baseY: slabY,
        width: rearW,
        height: 3.1,
        depth: rearD,
        rotationY: rotY,
        floors: 1,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'flying_eave_gable',
        x: rearPos.x,
        z: rearPos.z,
        baseY: slabY + 3.1,
        width: rearW + 1.0,
        height: 1.85,
        depth: rearD + 1.0,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
        roofProfile,
      },
    );
  }

  return {
    typology: 'qilou_shophouse',
    facadeStyle,
    skylineTier: 'shophouse',
    eraPalette: isCanalZone ? 'jiangnan_water_shophouse' : 'song_avenue_shophouse',
    parts,
    floors,
    yingzao,
  };
}

/** Role 2: `二进/三进大宅院` Multi-Court Noble Mansion (Grade 5 材, taller main hall + 垂花门 + 后罩楼). */
export function buildMansionMultiCourtGrammar(
  pid: string,
  spec: WorldSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  southFacing: boolean,
  isCanalZone: boolean,
): MassingResult {
  const parts: BuildingPart[] = [];
  const std = spec.ancientStandards;
  const dynasty = std?.dynasty ?? 'song_yingzao';
  const juzheStrength = std?.juzheStrength ?? 0.78;
  const dougongEnabled = std?.dougongEnabled !== false;

  const wallH = 2.95;
  const wallT = 0.65;
  const gateW = clamp(w * 0.24, 3.6, 5.6);
  const gateD = clamp(d * 0.14, 2.8, 4.0);
  const mainW = clamp(w * 0.72, 8.2, w - 2.0);
  const mainD = clamp(d * 0.3, 5.0, 9.2);

  // Grade 5 材 gives visibly taller nobleman proportions + authentic dougong frieze!
  const yingzao = solveYingzaoStructure({
    caiGrade: 5,
    dynasty,
    maxWidth: mainW,
    maxDepth: mainD,
    juzheStrength,
    dougongEnabled,
    xumizuoEnabled: false,
    southFacing,
  });
  const mainRoofProfile = roofProfileFromYingzao(yingzao);
  const subMeta = solveYingzaoStructure({
    caiGrade: 7,
    dynasty,
    maxWidth: clamp(d * 0.4, 4.5, 10.5),
    maxDepth: clamp(w * 0.2, 3.2, 4.8),
    juzheStrength: juzheStrength * 0.9,
    dougongEnabled: false,
    xumizuoEnabled: false,
    southFacing,
  });
  const subRoofProfile = roofProfileFromYingzao(subMeta);

  const facadeStyle: FacadeStyle = isCanalZone ? 'suzhou_white_plaster' : 'ancient_grey_brick';
  const wallColor = isCanalZone
    ? pick(SUZHOU_WHITE_PALETTE, seed, 'mn_sw', pid)
    : pick(ANCIENT_GREY_BRICK_PALETTE, seed, 'mn_gb', pid);
  const encWallColor = isCanalZone ? '#ebe6dc' : '#949088';
  const roofColor = pick(ANCIENT_SLATE_TILE_PALETTE, seed, 'mn_rc', pid);

  // 1. High enclosing brick walls
  const westW = localToWorld(cx, cz, -(w - wallT) * 0.5, 0, rotY);
  const eastW = localToWorld(cx, cz, (w - wallT) * 0.5, 0, rotY);
  const northW = localToWorld(cx, cz, 0, -(d - wallT) * 0.5, rotY);
  parts.push(
    {
      kind: 'courtyard_wall',
      x: westW.x,
      z: westW.z,
      baseY: slabY,
      width: wallT,
      height: wallH,
      depth: d,
      rotationY: rotY,
      floors: 0,
      color: encWallColor,
      hasWindows: false,
    },
    {
      kind: 'courtyard_wall',
      x: eastW.x,
      z: eastW.z,
      baseY: slabY,
      width: wallT,
      height: wallH,
      depth: d,
      rotationY: rotY,
      floors: 0,
      color: encWallColor,
      hasWindows: false,
    },
    {
      kind: 'courtyard_wall',
      x: northW.x,
      z: northW.z,
      baseY: slabY,
      width: w,
      height: wallH,
      depth: wallT,
      rotationY: rotY,
      floors: 0,
      color: encWallColor,
      hasWindows: false,
    },
  );

  // 2. SE Gatehouse + 影壁 + South 倒座房 + Inner 垂花门 dividing 1st & 2nd courtyard
  const seGateX = w * 0.5 - gateW * 0.5 - wallT * 0.5;
  const seGateZ = d * 0.5 - gateD * 0.5;
  const gatePos = localToWorld(cx, cz, seGateX, seGateZ, rotY);
  const yingbiPos = localToWorld(cx, cz, seGateX - gateW * 0.72, seGateZ - gateD * 0.35, rotY);
  const chPos = localToWorld(cx, cz, 0, d * 0.5 - gateD - 2.4, rotY);
  parts.push(
    {
      kind: 'gatehouse',
      x: gatePos.x,
      z: gatePos.z,
      baseY: slabY,
      width: gateW,
      height: 3.9,
      depth: gateD,
      rotationY: rotY,
      floors: 1,
      color: '#8f382e',
      accentColor: '#c9a66b',
      hasWindows: false,
    },
    {
      kind: 'flying_eave_gable',
      x: gatePos.x,
      z: gatePos.z,
      baseY: slabY + 3.9,
      width: gateW + 1.4,
      height: 2.0,
      depth: gateD + 1.4,
      rotationY: rotY,
      floors: 0,
      color: roofColor,
      hasWindows: false,
      roofProfile: subRoofProfile,
    },
    {
      kind: 'yingbi_screen',
      x: yingbiPos.x,
      z: yingbiPos.z,
      baseY: slabY,
      width: 0.55,
      height: 2.7,
      depth: Math.min(gateD * 0.9, 3.2),
      rotationY: rotY,
      floors: 0,
      color: encWallColor,
      hasWindows: false,
    },
    {
      kind: 'chuihua_gate',
      x: chPos.x,
      z: chPos.z,
      baseY: slabY,
      width: clamp(w * 0.24, 3.4, 5.0),
      height: 3.6,
      depth: 2.2,
      rotationY: rotY,
      floors: 1,
      color: '#963b30',
      accentColor: '#3a7a6c',
      hasWindows: false,
      roofProfile: subRoofProfile,
    },
  );

  // South 倒座房
  const southRemainW = Math.max(1.2, w - gateW - wallT);
  if (southRemainW >= 5.2) {
    const daoW = southRemainW - 0.8;
    const daoD = clamp(gateD * 0.92, 2.8, 3.8);
    const daoPos = localToWorld(cx, cz, -(gateW * 0.5) - 0.2, d * 0.5 - daoD * 0.5 - 0.15, rotY);
    parts.push(
      {
        kind: 'wing',
        x: daoPos.x,
        z: daoPos.z,
        baseY: slabY + 0.2,
        width: daoW,
        height: 3.2,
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
        baseY: slabY + 3.4,
        width: daoW + 1.0,
        height: 1.7,
        depth: daoD + 1.0,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
        roofProfile: subRoofProfile,
      },
    );
  }

  // 3. Elevated 2-story Grand Main Hall (`正房/后罩楼`) + Dougong + Flying Hip/Double Eave Roof
  const mainFloors = d >= 18 || sample(seed, 'mn_2f', pid) < 0.65 ? 2 : 1;
  const terraceH = Math.max(0.85, yingzao.plinthHeight);
  const bodyH = mainFloors >= 2 ? Math.max(yingzao.colHeight * 1.48, 6.2) : Math.max(yingzao.colHeight, 4.4);
  const mainLocalZ = d >= 21 ? -d * 0.14 : -(d - mainD) * 0.5 + wallT + 0.7;
  const mainPos = localToWorld(cx, cz, 0, mainLocalZ, rotY);

  parts.push(
    {
      kind: 'stone_terrace',
      x: mainPos.x,
      z: mainPos.z,
      baseY: slabY,
      width: mainW + 1.6,
      height: terraceH,
      depth: mainD + 1.8,
      rotationY: rotY,
      floors: 0,
      color: '#d8d2c6',
      hasWindows: false,
    },
    {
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
      accentColor: '#8d382e',
      hasWindows: true,
    },
  );

  let roofBaseY = slabY + terraceH + bodyH;
  if (yingzao.dougongHeight > 0) {
    parts.push({
      kind: 'dougong_band',
      x: mainPos.x,
      z: mainPos.z,
      baseY: roofBaseY,
      width: mainW + 0.6,
      height: yingzao.dougongHeight,
      depth: mainD + 0.6,
      rotationY: rotY,
      floors: 0,
      bays: yingzao.bays,
      color: '#963b2f',
      accentColor: '#3a7a6c',
      hasWindows: false,
    });
    roofBaseY += yingzao.dougongHeight;
  }

  parts.push({
    kind: mainFloors >= 2 ? 'double_eave_roof' : 'flying_eave_hip',
    x: mainPos.x,
    z: mainPos.z,
    baseY: roofBaseY,
    width: mainW + yingzao.eaveOverhang * 2,
    height: clamp(mainD * yingzao.juzheRatio * 1.38, 2.5, 4.8),
    depth: mainD + yingzao.eaveOverhang * 2,
    rotationY: rotY,
    floors: 0,
    color: roofColor,
    accentColor: '#6f7780',
    hasWindows: false,
    roofProfile: mainRoofProfile,
  });

  // 4. Symmetrical East & West Wings (`东西厢房`) + Veranda Corridors
  const wingW = clamp(w * 0.2, 3.0, 4.8);
  const wingD = clamp(d * 0.36, 4.2, 10.2);
  const wingCenterZ = (mainLocalZ + (d * 0.5 - gateD)) * 0.5;
  for (const sgn of [-1, 1] as const) {
    const wp = localToWorld(cx, cz, sgn * ((w - wingW) * 0.5 - wallT - 0.3), wingCenterZ, rotY);
    parts.push(
      {
        kind: 'wing',
        x: wp.x,
        z: wp.z,
        baseY: slabY + 0.3,
        width: wingW,
        height: 3.4,
        depth: wingD,
        rotationY: rotY,
        floors: 1,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'flying_eave_gable',
        x: wp.x,
        z: wp.z,
        baseY: slabY + 3.7,
        width: wingD + 1.1,
        height: clamp(wingW * 0.4, 1.5, 2.3),
        depth: wingW + 1.1,
        rotationY: rotY + Math.PI * 0.5,
        floors: 0,
        color: roofColor,
        hasWindows: false,
        roofProfile: subRoofProfile,
      },
    );
  }

  // Optional rear 2-story `后罩楼` when deep enough for 3-courtyard (`三进`) sequence!
  if (d >= 22) {
    const rearD = clamp(d * 0.16, 3.4, 4.8);
    const rearW = clamp(w * 0.84, 7.2, w - 1.8);
    const rearPos = localToWorld(cx, cz, 0, -(d - rearD) * 0.5 + wallT + 0.3, rotY);
    parts.push(
      {
        kind: 'wing',
        x: rearPos.x,
        z: rearPos.z,
        baseY: slabY + 0.3,
        width: rearW,
        height: 5.4,
        depth: rearD,
        rotationY: rotY,
        floors: 2,
        color: wallColor,
        hasWindows: true,
      },
      {
        kind: 'flying_eave_gable',
        x: rearPos.x,
        z: rearPos.z,
        baseY: slabY + 5.7,
        width: rearW + 1.2,
        height: 2.0,
        depth: rearD + 1.2,
        rotationY: rotY,
        floors: 0,
        color: roofColor,
        hasWindows: false,
        roofProfile: subRoofProfile,
      },
    );
  }

  return {
    typology: 'mansion_multi_court',
    facadeStyle,
    skylineTier: 'mansion',
    eraPalette: isCanalZone ? 'jiangnan_merchant_mansion' : 'beijing_sanjin_mansion',
    parts,
    floors: mainFloors,
    yingzao,
  };
}

/** Role 5: Ward Civic Anchor (`会馆 / 寺观 / 戏台`, Grade 3–4 材, 2–3F green/gold/slate Xieshan). */
export function buildWardCivicAnchorGrammar(
  pid: string,
  spec: WorldSpec,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  southFacing: boolean,
): MassingResult {
  const parts: BuildingPart[] = [];
  const std = spec.ancientStandards;
  const dynasty = std?.dynasty ?? 'song_yingzao';
  const juzheStrength = std?.juzheStrength ?? 0.78;

  const hallW = clamp(w * 0.84, 6.8, w - 1.2);
  const hallD = clamp(d * 0.72, 5.6, Math.min(d - 1.2, 14.0));
  const caiGrade: CaiGrade = w >= 18 ? 3 : 4;
  const yingzao = solveYingzaoStructure({
    caiGrade,
    dynasty,
    maxWidth: hallW,
    maxDepth: hallD,
    juzheStrength,
    dougongEnabled: std?.dougongEnabled !== false,
    xumizuoEnabled: caiGrade <= 3 && std?.xumizuoEnabled !== false,
    southFacing,
  });
  const roofProfile = roofProfileFromYingzao(yingzao);

  const isGreenGlaze = sample(seed, 'wca_gr', pid) < 0.55;
  const roofColor = isGreenGlaze
    ? pick(GREEN_GLAZE_ROOF_PALETTE, seed, 'wca_gc', pid)
    : sample(seed, 'wca_au', pid) < 0.35
      ? pick(IMPERIAL_GOLD_ROOF_PALETTE, seed, 'wca_au2', pid)
      : pick(ANCIENT_SLATE_TILE_PALETTE, seed, 'wca_sl', pid);
  const facadeStyle: FacadeStyle =
    sample(seed, 'wca_fs', pid) < 0.65 ? 'ancient_vermilion_wood' : 'warm_limestone';
  const wallColor =
    facadeStyle === 'ancient_vermilion_wood'
      ? pick(ANCIENT_VERMILION_PALETTE, seed, 'wca_vc', pid)
      : pick(WARM_LIMESTONE_PALETTE, seed, 'wca_wl', pid);

  const floors = sample(seed, 'wca_fl', pid) < 0.45 ? 3 : 2;
  const plinthH = Math.max(1.2, yingzao.plinthHeight);
  const bodyH = Math.max(yingzao.colHeight * (floors >= 3 ? 1.85 : 1.45), floors * 3.5);

  parts.push(
    {
      kind: caiGrade <= 3 ? 'xumizuo_plinth' : 'stone_terrace',
      x: cx,
      z: cz,
      baseY: slabY,
      width: hallW + 1.8,
      height: plinthH,
      depth: hallD + 2.0,
      rotationY: rotY,
      floors: 0,
      color: '#e2dcd0',
      hasWindows: false,
    },
    {
      kind: 'colonnade_bay',
      x: cx,
      z: cz,
      baseY: slabY + plinthH,
      width: hallW,
      height: bodyH,
      depth: hallD,
      rotationY: rotY,
      floors,
      bays: yingzao.bays,
      color: wallColor,
      accentColor: '#c9a66b',
      hasWindows: true,
    },
  );

  let roofBaseY = slabY + plinthH + bodyH;
  if (yingzao.dougongHeight > 0) {
    parts.push({
      kind: 'dougong_band',
      x: cx,
      z: cz,
      baseY: roofBaseY,
      width: hallW + 0.7,
      height: yingzao.dougongHeight,
      depth: hallD + 0.7,
      rotationY: rotY,
      floors: 0,
      bays: yingzao.bays,
      color: '#963b2f',
      accentColor: '#388573',
      hasWindows: false,
    });
    roofBaseY += yingzao.dougongHeight;
  }

  parts.push({
    kind: 'double_eave_roof',
    x: cx,
    z: cz,
    baseY: roofBaseY,
    width: hallW + yingzao.eaveOverhang * 2,
    height: clamp(hallD * yingzao.juzheRatio * 1.48, 3.0, 5.8),
    depth: hallD + yingzao.eaveOverhang * 2,
    rotationY: rotY,
    floors: 0,
    color: roofColor,
    accentColor: isGreenGlaze ? '#43a07c' : '#d2ab52',
    hasWindows: false,
    roofProfile,
  });

  return {
    typology: 'civic_landmark',
    facadeStyle,
    skylineTier: 'low_civic',
    eraPalette: isGreenGlaze ? 'green_glaze_guildhall' : 'ward_temple_hall',
    parts,
    floors,
    yingzao,
  };
}

// ---------------------------------------------------------------------------
// 7. Authentic Chicago Loop Architectural Grammars (4 Iconic Typologies)
// ---------------------------------------------------------------------------

/**
 * Chicago Typology 1: Iconic Willis Tower 3x3 Stepped Bundled-Tube Supertall
 * (`bundled_tube_supertall`, 36-52F, 9 interlocking structural tubes stepping at 48%/66%/82%/100%
 * + twin white broadcast spires!).
 */
export function buildBundledTubeSupertallGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
  forceWillisBlack = false,
): MassingResult {
  const parts: BuildingPart[] = [];
  const totalFloors = clamp(Math.round(targetFloors), 36, 54);
  const floorH = 3.7;
  const baseH = 7.4;

  const matRoll = forceWillisBlack ? 0.1 : sample(seed, 'bts_mat', pid);
  let facadeStyle: FacadeStyle;
  let tubeColor: string;
  let accentColor: string;
  let eraPalette: string;
  if (matRoll < 0.52) {
    facadeStyle = 'miesian_dark_steel';
    tubeColor = pick(MIESIAN_DARK_STEEL_PALETTE, seed, 'bts_ms', pid);
    accentColor = '#d9dfe6';
    eraPalette = 'willis_bundled_tube_steel';
  } else if (matRoll < 0.78) {
    facadeStyle = 'coastal_glass';
    tubeColor = pick(COASTAL_GLASS_PALETTE, seed, 'bts_cg', pid);
    accentColor = '#e2eef8';
    eraPalette = 'chicago_riverfront_supertall_glass';
  } else {
    facadeStyle = 'bronze_curtain';
    tubeColor = pick(BRONZE_CURTAIN_PALETTE, seed, 'bts_bc', pid);
    accentColor = '#cfb48c';
    eraPalette = 'chicago_bronze_supertall';
  }

  // Grounded granite/dark-steel travertine plaza colonnade base
  const shaftSpanW = clamp(w * 0.86, 13.5, Math.min(w - 0.8, 30));
  const shaftSpanD = clamp(d * 0.86, 13.5, Math.min(d - 0.8, 30));
  parts.push({
    kind: 'colonnade_base',
    x: cx,
    z: cz,
    baseY: slabY,
    width: Math.min(w, shaftSpanW + 2.4),
    height: baseH,
    depth: Math.min(d, shaftSpanD + 2.4),
    rotationY: rotY,
    floors: 2,
    color: '#343a42',
    accentColor: '#c8c3b8',
    hasWindows: true,
  });

  // 3x3 bundled structural tubes stepping at authentic Willis Tower tiers: 48%, 66%, 82%, 100%!
  const tubeW = shaftSpanW / 3;
  const tubeD = shaftSpanD / 3;
  const shaftTotalH = Math.max(120, (totalFloors - 2) * floorH);
  const tierMatrix: ReadonlyArray<readonly [number, number, number]> = [
    [-1, -1, 0.48],
    [1, 1, 0.48],
    [1, -1, 0.66],
    [-1, 1, 0.66],
    [0, -1, 0.82],
    [-1, 0, 0.82],
    [1, 0, 0.82],
    [0, 0, 1.0],
    [0, 1, 1.0],
  ];

  const spireBases: Array<{ x: number; z: number; topY: number }> = [];
  for (const [gx, gz, ratio] of tierMatrix) {
    const pos = localToWorld(cx, cz, gx * tubeW, gz * tubeD, rotY);
    const h = shaftTotalH * ratio;
    const fl = Math.max(14, Math.round((totalFloors - 2) * ratio));
    parts.push({
      kind: 'shaft',
      x: pos.x,
      z: pos.z,
      baseY: slabY + baseH,
      width: tubeW * 1.04,
      height: h,
      depth: tubeD * 1.04,
      rotationY: rotY,
      floors: fl,
      color: tubeColor,
      accentColor,
      hasWindows: true,
    });
    if (ratio >= 0.99) {
      spireBases.push({ x: pos.x, z: pos.z, topY: slabY + baseH + h });
    }
  }

  // Twin iconic white broadcast spires crowning the two 100% peak tubes!
  for (const sb of spireBases) {
    parts.push({
      kind: 'spire',
      x: sb.x,
      z: sb.z,
      baseY: sb.topY,
      width: 1.05,
      height: 26,
      depth: 1.05,
      rotationY: rotY,
      floors: 0,
      color: '#edf2f7',
      accentColor: '#ff5247',
      hasWindows: false,
    });
  }

  return {
    typology: 'bundled_tube_supertall',
    facadeStyle,
    skylineTier: 'landmark_tower',
    eraPalette,
    parts,
    floors: totalFloors,
  };
}

/**
 * Chicago Typology 2: Art Deco Stepped Ziggurat Setback Skyscraper
 * (`art_deco_setback`, 18-32F, Board of Trade / Carbide & Carbon / Palmolive style).
 */
export function buildArtDecoSetbackGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
): MassingResult {
  const parts: BuildingPart[] = [];
  const totalFloors = clamp(Math.round(targetFloors), 18, 34);
  const floorH = 3.55;

  const matRoll = sample(seed, 'ads_mat', pid);
  let facadeStyle: FacadeStyle;
  let bodyColor: string;
  let accentColor: string;
  let eraPalette: string;
  if (matRoll < 0.65) {
    facadeStyle = 'art_deco_limestone';
    bodyColor = pick(ART_DECO_LIMESTONE_PALETTE, seed, 'ads_al', pid);
    accentColor = '#7d6648';
    eraPalette = 'board_of_trade_art_deco';
  } else if (matRoll < 0.85) {
    facadeStyle = 'warm_limestone';
    bodyColor = pick(WARM_LIMESTONE_PALETTE, seed, 'ads_wl', pid);
    accentColor = '#8c7250';
    eraPalette = 'palmolive_limestone_deco';
  } else {
    facadeStyle = 'bronze_curtain';
    bodyColor = pick(BRONZE_CURTAIN_PALETTE, seed, 'ads_bc', pid);
    accentColor = '#c9a356';
    eraPalette = 'carbide_carbon_bronze_gold';
  }

  // Grounded streetwall limestone lobby base flush to lot line
  const baseH = 7.4;
  const remFl = Math.max(14, totalFloors - 2);
  const f1 = Math.max(6, Math.round(remFl * 0.48));
  const f2 = Math.max(4, Math.round(remFl * 0.3));
  const f3 = Math.max(3, remFl - f1 - f2);
  const h1 = f1 * floorH;
  const h2 = f2 * floorH;
  const h3 = f3 * floorH;

  parts.push(
    {
      kind: 'colonnade_base',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w,
      height: baseH,
      depth: d,
      rotationY: rotY,
      floors: 2,
      color: bodyColor,
      accentColor,
      hasWindows: true,
    },
    {
      kind: 'shaft',
      x: cx,
      z: cz,
      baseY: slabY + baseH,
      width: w * 0.94,
      height: h1,
      depth: d * 0.94,
      rotationY: rotY,
      floors: f1,
      color: bodyColor,
      accentColor,
      hasWindows: true,
    },
    {
      kind: 'crown',
      x: cx,
      z: cz,
      baseY: slabY + baseH + h1,
      width: w * 0.74,
      height: h2,
      depth: d * 0.74,
      rotationY: rotY,
      floors: f2,
      color: bodyColor,
      accentColor,
      hasWindows: true,
    },
    {
      kind: 'crown',
      x: cx,
      z: cz,
      baseY: slabY + baseH + h1 + h2,
      width: w * 0.52,
      height: h3,
      depth: d * 0.52,
      rotationY: rotY,
      floors: f3,
      color: bodyColor,
      accentColor,
      hasWindows: true,
    },
    {
      kind: 'crown_fins',
      x: cx,
      z: cz,
      baseY: slabY + baseH + h1 + h2 + h3,
      width: w * 0.54,
      height: 3.6,
      depth: d * 0.54,
      rotationY: rotY,
      floors: 0,
      color: accentColor,
      accentColor: bodyColor,
      hasWindows: false,
    },
  );

  if (totalFloors >= 24) {
    parts.push({
      kind: 'pitched_hip_roof',
      x: cx,
      z: cz,
      baseY: slabY + baseH + h1 + h2 + h3 + 3.2,
      width: w * 0.44,
      height: 6.2,
      depth: d * 0.44,
      rotationY: rotY,
      floors: 0,
      color: accentColor,
      hasWindows: false,
    });
  }

  return {
    typology: 'art_deco_setback',
    facadeStyle,
    skylineTier: 'landmark_tower',
    eraPalette,
    parts,
    floors: totalFloors,
  };
}

/**
 * Chicago Typology 3: Mies van der Rohe International-Style Plaza Tower
 * (`miesian_plaza_tower`, 16-30F, crisp dark-steel/bronze/glass prism set back on an open
 * travertine public plaza with recessed glazed ground lobby & perimeter columns).
 */
export function buildMiesianPlazaTowerGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
): MassingResult {
  const parts: BuildingPart[] = [];
  const totalFloors = clamp(Math.round(targetFloors), 16, 32);
  const floorH = 3.6;

  const matRoll = sample(seed, 'mpt_mat', pid);
  let facadeStyle: FacadeStyle;
  let bodyColor: string;
  let accentColor: string;
  let eraPalette: string;
  if (matRoll < 0.54) {
    facadeStyle = 'miesian_dark_steel';
    bodyColor = pick(MIESIAN_DARK_STEEL_PALETTE, seed, 'mpt_ms', pid);
    accentColor = '#5a636e';
    eraPalette = 'mies_federal_center_steel';
  } else if (matRoll < 0.8) {
    facadeStyle = 'bronze_curtain';
    bodyColor = pick(BRONZE_CURTAIN_PALETTE, seed, 'mpt_bc', pid);
    accentColor = '#b09474';
    eraPalette = 'mies_bronze_plaza_prism';
  } else {
    facadeStyle = 'coastal_glass';
    bodyColor = pick(COASTAL_GLASS_PALETTE, seed, 'mpt_cg', pid);
    accentColor = '#d2e5f3';
    eraPalette = 'chicago_modern_curtain_prism';
  }

  // Set back deliberately on open travertine public plaza with crisp rectangular Miesian bar proportion
  const prismW = clamp(w * 0.72, 9.5, Math.min(w - 2.2, 24));
  const prismD = clamp(d * 0.52, 8.0, Math.min(d - 2.6, 17));
  const backShiftZ = -Math.max(0, (d - prismD) * 0.24); // leaves open front plaza along street!
  const pPos = localToWorld(cx, cz, 0, backShiftZ, rotY);

  const lobbyH = 5.4;
  const shaftFl = Math.max(13, totalFloors - 2);
  const shaftH = shaftFl * floorH;
  const mechH = 3.2;

  parts.push(
    // Open travertine plaza plinth step
    {
      kind: 'stone_terrace',
      x: cx,
      z: cz,
      baseY: slabY,
      width: w * 0.96,
      height: 0.65,
      depth: d * 0.96,
      rotationY: rotY,
      floors: 0,
      color: '#d9d2c5',
      hasWindows: false,
    },
    // Recessed glass lobby + structural perimeter columns (`colonnade_base`)
    {
      kind: 'colonnade_base',
      x: pPos.x,
      z: pPos.z,
      baseY: slabY + 0.65,
      width: prismW * 0.92,
      height: lobbyH,
      depth: prismD * 0.9,
      rotationY: rotY,
      floors: 1,
      color: '#293038',
      accentColor: '#9aa8b8',
      hasWindows: true,
    },
    // Monolithic Miesian rectangular curtain-wall prism
    {
      kind: 'shaft',
      x: pPos.x,
      z: pPos.z,
      baseY: slabY + 0.65 + lobbyH,
      width: prismW,
      height: shaftH,
      depth: prismD,
      rotationY: rotY,
      floors: shaftFl,
      color: bodyColor,
      accentColor,
      hasWindows: true,
    },
    // Crisp dark mechanical louver penthouse
    {
      kind: 'parapet_roof',
      x: pPos.x,
      z: pPos.z,
      baseY: slabY + 0.65 + lobbyH + shaftH,
      width: prismW * 0.94,
      height: mechH,
      depth: prismD * 0.92,
      rotationY: rotY,
      floors: 0,
      color: '#262b32',
      hasWindows: false,
    },
  );

  return {
    typology: 'miesian_plaza_tower',
    facadeStyle,
    skylineTier: totalFloors >= 18 ? 'landmark_tower' : 'avenue_midrise',
    eraPalette,
    parts,
    floors: totalFloors,
  };
}

/**
 * Chicago Typology 4: Classic Chicago School Streetwall Block
 * (`chicago_school_block`, 6-15F, Sullivan / Burnham & Root / Monadnock / Marquette backbone:
 * 88-94% lot-line coverage, 2F arched storefront colonnade base, Chicago bay shaft, U-light court,
 * and bold projecting classical cornice overhang!).
 */
export function buildChicagoSchoolBlockGrammar(
  pid: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  slabY: number,
  rotY: number,
  seed: number,
  targetFloors: number,
): MassingResult {
  const parts: BuildingPart[] = [];
  const floors = clamp(Math.round(targetFloors), 4, 15);
  const floorH = 3.45;

  const matRoll = sample(seed, 'csb_mat', pid);
  let facadeStyle: FacadeStyle;
  let bodyColor: string;
  let corniceColor: string;
  let eraPalette: string;
  if (matRoll < 0.42) {
    facadeStyle = 'chicago_terracotta';
    bodyColor = pick(CHICAGO_TERRACOTTA_PALETTE, seed, 'csb_ct', pid);
    corniceColor = '#7d3f2e';
    eraPalette = 'sullivan_chicago_terracotta';
  } else if (matRoll < 0.66) {
    facadeStyle = 'art_deco_limestone';
    bodyColor = pick(ART_DECO_LIMESTONE_PALETTE, seed, 'csb_al', pid);
    corniceColor = '#b9ad97';
    eraPalette = 'burnham_limestone_block';
  } else if (matRoll < 0.84) {
    facadeStyle = 'terracotta_brick';
    bodyColor = pick(TERRACOTTA_BRICK_PALETTE, seed, 'csb_tb', pid);
    corniceColor = '#8a4c39';
    eraPalette = 'monadnock_masonry_block';
  } else {
    facadeStyle = 'warm_limestone';
    bodyColor = pick(WARM_LIMESTONE_PALETTE, seed, 'csb_wl', pid);
    corniceColor = '#c2b59e';
    eraPalette = 'rookery_stone_block';
  }

  // Prominent 2-floor arched storefront base flush to streetwall lot line
  const baseFloors = floors >= 6 ? 2 : 1;
  const baseH = baseFloors * 3.8;
  const shaftFloors = Math.max(2, floors - baseFloors);
  const shaftH = shaftFloors * floorH;
  const corniceH = 1.45;

  parts.push({
    kind: 'colonnade_base',
    x: cx,
    z: cz,
    baseY: slabY,
    width: w,
    height: baseH,
    depth: d,
    rotationY: rotY,
    floors: baseFloors,
    color: corniceColor,
    accentColor: '#3a424c',
    hasWindows: true,
  });

  // Interior U-shaped light court on deep full-lot blocks (>= 16m x 16m), else crisp solid block
  if (w >= 16 && d >= 16) {
    const frontD = clamp(d * 0.44, 6.2, d * 0.55);
    const wingW = clamp(w * 0.3, 4.6, 8.2);
    const rearD = d - frontD;
    const frontPos = localToWorld(cx, cz, 0, (d - frontD) * 0.5, rotY);
    const leftPos = localToWorld(cx, cz, -(w - wingW) * 0.5, -frontD * 0.5, rotY);
    const rightPos = localToWorld(cx, cz, (w - wingW) * 0.5, -frontD * 0.5, rotY);

    const blocks: Array<{ pos: Vec2; bw: number; bd: number }> = [
      { pos: frontPos, bw: w, bd: frontD },
      { pos: leftPos, bw: wingW, bd: rearD },
      { pos: rightPos, bw: wingW, bd: rearD },
    ];
    for (const blk of blocks) {
      parts.push(
        {
          kind: 'wing',
          x: blk.pos.x,
          z: blk.pos.z,
          baseY: slabY + baseH,
          width: blk.bw,
          height: shaftH,
          depth: blk.bd,
          rotationY: rotY,
          floors: shaftFloors,
          color: bodyColor,
          hasWindows: true,
        },
        // Bold projecting Chicago School classical cornice overhang!
        {
          kind: 'parapet_roof',
          x: blk.pos.x,
          z: blk.pos.z,
          baseY: slabY + baseH + shaftH,
          width: blk.bw + 1.35,
          height: corniceH,
          depth: blk.bd + 1.35,
          rotationY: rotY,
          floors: 0,
          color: corniceColor,
          hasWindows: false,
        },
      );
    }
  } else {
    parts.push(
      {
        kind: 'shaft',
        x: cx,
        z: cz,
        baseY: slabY + baseH,
        width: w * 0.98,
        height: shaftH,
        depth: d * 0.98,
        rotationY: rotY,
        floors: shaftFloors,
        color: bodyColor,
        hasWindows: true,
      },
      // Bold projecting Chicago School cornice overhang!
      {
        kind: 'parapet_roof',
        x: cx,
        z: cz,
        baseY: slabY + baseH + shaftH,
        width: w + 1.45,
        height: corniceH,
        depth: d + 1.45,
        rotationY: rotY,
        floors: 0,
        color: corniceColor,
        hasWindows: false,
      },
    );
  }

  return {
    typology: 'chicago_school_block',
    facadeStyle,
    skylineTier: floors >= 10 ? 'avenue_midrise' : 'streetwall',
    eraPalette,
    parts,
    floors,
  };
}
