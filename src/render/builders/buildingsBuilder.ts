/**
 * Pure Three.js Multi-Part Architectural Geometry Builder (V3 《营造法式》 & CS2 Edition).
 *
 * Covers ALL 11 `FacadeStyle`s and ALL 34 `BuildingPartKind`s:
 * - True multi-segment Song `举折`/Qing `举架` concave curved tiled roofs driven by
 *   `part.roofProfile.purlins[]` + cubic upturned `翼角起翘/冲出` + sculpted `正脊`/`鸱吻`/`垂脊`
 * - 2-Tier `斗拱层` (`dougong_band`) LOD (3D stepped corbel clusters on Grade 1–4 imperial halls;
 *   sleek cantilevered eave frieze on Grade 5–8 Siheyuan to keep GLB compact <= 16 MB!)
 * - Hanbaiyu white marble `xumizuo_plinth` (束腰须弥座), `balustrade` (勾栏望柱), `danbi_ramp` (丹陛御路)
 * - Odd-bay `colonnade_bay` (`明间/次间/梢间` pillars + `六抹隔扇门窗`), `yingbi_screen`, `chuihua_gate`,
 *   `ear_room`, `corridor_veranda`, `lifang_wall`, `fangmen_gate`
 * - Plus all CS2 modern coastal parts (`chamfered_tower`, `terraced_balcony`, `colonnade_base`,
 *   `crown_fins`, `helipad`, `podium`, `shaft`, `crown`, `wing`, `parapet_roof`, `hvac_unit`, `spire`)!
 */
import * as THREE from 'three';
import type {
  BuildingInstance,
  BuildingPart,
  CityScene,
  FacadeStyle,
  PlinthBand,
} from '../../core/schema/scene';
import { getCityTextureBank } from '../textures';
import { IndexedMeshBuilder, transformLocal, type IndexedRange } from './geomUtil';

export interface BatchedBuildingMesh {
  key: string;
  geo: THREE.BufferGeometry;
  ranges: Array<IndexedRange<BuildingInstance>>;
}

export interface CompiledBuildingsRenderData {
  facadeBatches: Array<{ style: FacadeStyle; entry: BatchedBuildingMesh }>;
  plinthBatch: BatchedBuildingMesh | null;
  marbleCarvedBatch: BatchedBuildingMesh | null;
  latticeDoorBatch: BatchedBuildingMesh | null;
  roofClayBatch: BatchedBuildingMesh | null;
  roofSlateBatch: BatchedBuildingMesh | null;
  roofImperialGoldBatch: BatchedBuildingMesh | null;
  roofGreenGlazeBatch: BatchedBuildingMesh | null;
  roofFlatBatch: BatchedBuildingMesh | null;
  accentMetalBatch: BatchedBuildingMesh | null;
  vermilionTrimBatch: BatchedBuildingMesh | null;
}

export const ALL_FACADE_STYLES: FacadeStyle[] = [
  'glass_curtain',
  'stone_modern',
  'plaster_timber',
  'brick_courtyard',
  'warm_stucco',
  'civic_stone',
  'coastal_glass',
  'coastal_white_concrete',
  'ancient_grey_brick',
  'ancient_vermilion_wood',
  'fortress_stone',
  'bronze_curtain',
  'terracotta_brick',
  'suzhou_white_plaster',
  'warm_limestone',
  'miesian_dark_steel',
  'chicago_terracotta',
  'art_deco_limestone',
];

export function findBuildingByTriangle(
  ranges: ReadonlyArray<IndexedRange<BuildingInstance>>,
  faceIndex: number | null | undefined,
): BuildingInstance | null {
  if (faceIndex === null || faceIndex === undefined || ranges.length === 0) return null;
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (faceIndex < r.startTri) {
      hi = mid - 1;
    } else if (faceIndex >= r.endTri) {
      lo = mid + 1;
    } else {
      return r.owner;
    }
  }
  return null;
}

type Builder = IndexedMeshBuilder<BuildingInstance>;

function isClayRoofColor(hex?: string): boolean {
  if (!hex) return false;
  const c = new THREE.Color(hex);
  return c.r > c.b + 0.1 && c.r > 0.36 && c.g < c.r * 0.78;
}

function isGoldImperialRoofColor(hex?: string): boolean {
  if (!hex) return false;
  const c = new THREE.Color(hex);
  return c.r > 0.52 && c.g > 0.38 && c.b < 0.34;
}

function isGreenGlazeRoofColor(hex?: string): boolean {
  if (!hex) return false;
  const c = new THREE.Color(hex);
  return c.g > c.r + 0.08 && c.g > 0.32 && c.b > 0.2;
}

/** Extracts normalized purlin stations `[tNorm, yNorm]` from eave (0,0) to ridge (1,1). */
function getRoofPurlinSteps(part: BuildingPart, isHero: boolean): Array<[number, number]> {
  const raw = part.roofProfile?.purlins;
  if (raw && raw.length >= 3) {
    if (isHero || raw.length <= 4) return raw;
    // Compact 3-station subsample on non-hero Siheyuan roofs (preserves authentic concave curvature!)
    return [raw[0], raw[Math.floor(raw.length / 2)], raw[raw.length - 1]];
  }
  return isHero
    ? [
        [0, 0],
        [0.34, 0.2],
        [0.68, 0.52],
        [1, 1],
      ]
    : [
        [0, 0],
        [0.48, 0.34],
        [1, 1],
      ];
}

// ---------------------------------------------------------------------------
// Authentic Song《营造法式》`举折` Concave Curved Roofs (`飞檐翘角` + `鸱吻`)
// ---------------------------------------------------------------------------

function appendJuzheGableRoof(
  roofB: Builder,
  gableB: Builder,
  ridgeB: Builder,
  part: BuildingPart,
  roofCol: THREE.Color,
  gableCol: THREE.Color,
  ridgeCol: THREE.Color,
  isHero: boolean,
): void {
  const overhang = Math.min(1.45, Math.max(0.75, Math.min(part.width, part.depth) * 0.14));
  const w = part.width + overhang * 2;
  const d = part.depth + overhang * 2;
  const h = Math.max(1.3, part.height);
  const ridgeAlongX = w >= d;
  const spanL = ridgeAlongX ? w : d;
  const spanW = ridgeAlongX ? d : w;
  const rotY = ridgeAlongX ? part.rotationY : part.rotationY + Math.PI * 0.5;

  const hl = spanL * 0.5;
  const hw = spanW * 0.5;
  const kickY = Math.min(0.85, part.roofProfile?.cornerLift ?? h * 0.24);
  const flareX = Math.min(0.65, part.roofProfile?.cornerFlare ?? 0.35);
  const purlins = getRoofPurlinSteps(part, isHero);

  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const frontL: Array<[number, number, number]> = [];
  const frontR: Array<[number, number, number]> = [];
  const backL: Array<[number, number, number]> = [];
  const backR: Array<[number, number, number]> = [];

  for (let i = 0; i < purlins.length; i++) {
    const [t, yn] = purlins[i];
    const zPos = hw * (1 - t);
    const eaveFactor = (1 - t) * (1 - t); // cubic/quadratic upward flare at eave corners!
    const yPos = yn * h + eaveFactor * kickY * 0.72;
    const xExt = hl + eaveFactor * flareX;
    frontL.push(p(-xExt, yPos, zPos));
    frontR.push(p(xExt, yPos, zPos));
    backL.push(p(-xExt, yPos, -zPos));
    backR.push(p(xExt, yPos, -zPos));
  }

  const uFull = Math.max(1.0, spanL / 5.5);
  const totalV = Math.max(1.0, Math.hypot(hw, h) / 4.2);

  for (let i = 0; i < purlins.length - 1; i++) {
    const v0 = (i / (purlins.length - 1)) * totalV;
    const v1 = ((i + 1) / (purlins.length - 1)) * totalV;
    roofB.pushQuad(frontL[i], frontR[i], frontR[i + 1], frontL[i + 1], [0, v0], [uFull, v0], [uFull, v1], [0, v1], roofCol);
    roofB.pushQuad(backR[i], backL[i], backL[i + 1], backR[i + 1], [0, v0], [uFull, v0], [uFull, v1], [0, v1], roofCol);
  }

  // Gable end triangles
  const topIdx = purlins.length - 1;
  gableB.pushTri(backL[0], frontL[0], frontL[topIdx], [0, 0], [1, 0], [0.5, 1], gableCol);
  gableB.pushTri(frontR[0], backR[0], frontR[topIdx], [0, 0], [1, 0], [0.5, 1], gableCol);

  // Main ridge crest (`正脊`) + sculpted slender `鸱吻` finials on hero halls
  if (isHero) {
    const rTopL = p(-hl * 1.01, h + 0.3, 0);
    const rTopR = p(hl * 1.01, h + 0.3, 0);
    const rBF0 = p(-hl * 1.01, h - 0.04, 0.14);
    const rBF1 = p(hl * 1.01, h - 0.04, 0.14);
    const rBB0 = p(-hl * 1.01, h - 0.04, -0.14);
    const rBB1 = p(hl * 1.01, h - 0.04, -0.14);
    ridgeB.pushQuad(rBF0, rBF1, rTopR, rTopL, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);
    ridgeB.pushQuad(rBB1, rBB0, rTopL, rTopR, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);
  } else {
    // Lean 1-quad crest ridge on non-hero Siheyuan roofs (saves >2k tris across 1,100+ roofs)
    ridgeB.pushUpwardQuad(
      p(-hl * 1.01, h + 0.14, 0.15),
      p(hl * 1.01, h + 0.14, 0.15),
      p(hl * 1.01, h + 0.14, -0.15),
      p(-hl * 1.01, h + 0.14, -0.15),
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      ridgeCol,
    );
  }

  if (isHero && part.roofProfile?.hasChiwen) {
    for (const sign of [-1, 1]) {
      const [fx, fy, fz] = p(sign * (hl * 1.0), h + 0.24, 0);
      ridgeB.pushBox(fx, fy, fz, 0.26, 0.68, 0.22, rotY, ridgeCol, { skipBottom: true });
    }
  }
}

function appendJuzheHipRoof(
  roofB: Builder,
  soffitB: Builder,
  ridgeB: Builder,
  part: BuildingPart,
  roofCol: THREE.Color,
  soffitCol: THREE.Color,
  ridgeCol: THREE.Color,
  isHero: boolean,
): void {
  const overhang = Math.min(2.1, Math.max(0.95, Math.min(part.width, part.depth) * 0.16));
  const w = part.width + overhang * 2;
  const d = part.depth + overhang * 2;
  const h = Math.max(1.5, part.height);
  const ridgeAlongX = w >= d;
  const spanL = ridgeAlongX ? w : d;
  const spanW = ridgeAlongX ? d : w;
  const rotY = ridgeAlongX ? part.rotationY : part.rotationY + Math.PI * 0.5;

  const hl = spanL * 0.5;
  const hw = spanW * 0.5;
  const ridgeHalf = Math.max(0.28, (spanL - spanW * 0.65) * 0.5);
  const kickY = Math.min(1.45, part.roofProfile?.cornerLift ?? h * 0.26);
  const flareOut = Math.min(1.15, part.roofProfile?.cornerFlare ?? 0.58);
  const purlins = getRoofPurlinSteps(part, isHero);

  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const uL = Math.max(1.0, spanL / 5.5);
  const uW = Math.max(1.0, spanW / 5.5);
  const totalV = Math.max(1.0, Math.hypot(hw, h) / 4.2);

  if (isHero) {
    // True curved `飞檐翼角起翘`: 8-point rings (4 corners + 4 midpoints) so edge midpoints stay
    // gracefully low while all 4 corners sweep UP (+kickY) and OUT (+flareOut) into flying eaves!
    const rings: Array<Array<[number, number, number]>> = [];
    for (let i = 0; i < purlins.length; i++) {
      const [t, yn] = purlins[i];
      const eaveFactor = (1 - t) * (1 - t);
      const baseRx = ridgeHalf + (hl - ridgeHalf) * (1 - t);
      const baseRz = 0.14 + (hw - 0.14) * (1 - t);
      const cornerRx = baseRx + eaveFactor * flareOut;
      const cornerRz = baseRz + eaveFactor * flareOut;
      const midY = yn * h;
      const cornerY = yn * h + eaveFactor * kickY;

      rings.push([
        p(-cornerRx, cornerY, cornerRz), // 0: Front-Left upturned corner
        p(0, midY, baseRz), // 1: Front eave midpoint (lower!)
        p(cornerRx, cornerY, cornerRz), // 2: Front-Right upturned corner
        p(baseRx, midY, 0), // 3: Right eave midpoint (lower!)
        p(cornerRx, cornerY, -cornerRz), // 4: Back-Right upturned corner
        p(0, midY, -baseRz), // 5: Back eave midpoint (lower!)
        p(-cornerRx, cornerY, -cornerRz), // 6: Back-Left upturned corner
        p(-baseRx, midY, 0), // 7: Left eave midpoint (lower!)
      ]);
    }

    for (let r = 0; r < rings.length - 1; r++) {
      const v0 = (r / (rings.length - 1)) * totalV;
      const v1 = ((r + 1) / (rings.length - 1)) * totalV;
      for (let i = 0; i < 8; i++) {
        const j = (i + 1) % 8;
        const isLongSide = i === 0 || i === 1 || i === 4 || i === 5;
        const halfU = (isLongSide ? uL : uW) * 0.5;
        const u0 = i % 2 === 0 ? 0 : halfU;
        const u1 = i % 2 === 0 ? halfU : halfU * 2;
        roofB.pushQuad(
          rings[r][i],
          rings[r][j],
          rings[r + 1][j],
          rings[r + 1][i],
          [u0, v0],
          [u1, v0],
          [u1, v1],
          [u0, v1],
          roofCol,
        );
      }
    }

    // Eave timber soffit underneath
    if (Math.max(w, d) > 10) {
      soffitB.pushQuad(
        rings[0][0],
        rings[0][6],
        rings[0][4],
        rings[0][2],
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
        soffitCol,
      );
    }

    // Main ridge (`正脊`) + slender sculpted `鸱吻` ridge finials
    const rTopL = p(-ridgeHalf - 0.16, h + 0.36, 0);
    const rTopR = p(ridgeHalf + 0.16, h + 0.36, 0);
    const rBF0 = p(-ridgeHalf - 0.16, h - 0.04, 0.16);
    const rBF1 = p(ridgeHalf + 0.16, h - 0.04, 0.16);
    const rBB0 = p(-ridgeHalf - 0.16, h - 0.04, -0.16);
    const rBB1 = p(ridgeHalf + 0.16, h - 0.04, -0.16);
    ridgeB.pushQuad(rBF0, rBF1, rTopR, rTopL, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);
    ridgeB.pushQuad(rBB1, rBB0, rTopL, rTopR, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);

    if (part.roofProfile?.hasChiwen !== false) {
      for (const sign of [-1, 1]) {
        const [fx, fy, fz] = p(sign * (ridgeHalf + 0.14), h + 0.28, 0);
        // Sculpted thin dragon-tail `鸱吻` blade (aligned along main ridge, not a chunky cube!)
        ridgeB.pushBox(fx, fy, fz, 0.34, 0.82, 0.18, rotY, ridgeCol, { skipBottom: true });
        const [tx, ty, tz] = p(sign * (ridgeHalf - 0.02), h + 0.94, 0);
        ridgeB.pushBox(tx, ty, tz, 0.22, 0.34, 0.16, rotY, ridgeCol, { skipBottom: true });
      }
    }

    // Slender upturned `翼角` corner ridge ornaments (delicate finials, never fat blocks!)
    const cornerIndices = [0, 2, 4, 6];
    for (const ci of cornerIndices) {
      const a = rings[0][ci];
      ridgeB.pushBox(a[0], a[1] + 0.02, a[2], 0.18, 0.26, 0.18, rotY, ridgeCol, {
        skipBottom: true,
      });
    }
    return;
  }

  // Compact 4-point rings for non-hero roofs
  const rings: Array<Array<[number, number, number]>> = [];
  for (let i = 0; i < purlins.length; i++) {
    const [t, yn] = purlins[i];
    const eaveFactor = (1 - t) * (1 - t);
    const rx = ridgeHalf + (hl - ridgeHalf) * (1 - t) + eaveFactor * flareOut * 0.7;
    const rz = 0.14 + (hw - 0.14) * (1 - t) + eaveFactor * flareOut * 0.7;
    const ry = yn * h + eaveFactor * kickY * 0.75;
    rings.push([p(-rx, ry, rz), p(rx, ry, rz), p(rx, ry, -rz), p(-rx, ry, -rz)]);
  }

  for (let r = 0; r < rings.length - 1; r++) {
    const v0 = (r / (rings.length - 1)) * totalV;
    const v1 = ((r + 1) / (rings.length - 1)) * totalV;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const sideU = i % 2 === 0 ? uL : uW;
      roofB.pushQuad(
        rings[r][i],
        rings[r][j],
        rings[r + 1][j],
        rings[r + 1][i],
        [0, v0],
        [sideU, v0],
        [sideU * 0.85, v1],
        [sideU * 0.15, v1],
        roofCol,
      );
    }
  }

  const rTopL = p(-ridgeHalf - 0.18, h + 0.34, 0);
  const rTopR = p(ridgeHalf + 0.18, h + 0.34, 0);
  const rBF0 = p(-ridgeHalf - 0.18, h - 0.04, 0.16);
  const rBF1 = p(ridgeHalf + 0.18, h - 0.04, 0.16);
  const rBB0 = p(-ridgeHalf - 0.18, h - 0.04, -0.16);
  const rBB1 = p(ridgeHalf + 0.18, h - 0.04, -0.16);
  ridgeB.pushQuad(rBF0, rBF1, rTopR, rTopL, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);
  ridgeB.pushQuad(rBB1, rBB0, rTopL, rTopR, [0, 0], [1, 0], [1, 1], [0, 1], ridgeCol);
}

function appendDoubleEaveRoof(
  roofB: Builder,
  latticeB: Builder,
  woodB: Builder,
  ridgeB: Builder,
  part: BuildingPart,
  roofCol: THREE.Color,
  woodCol: THREE.Color,
  ridgeCol: THREE.Color,
  isHero: boolean,
): void {
  const lowerH = part.height * 0.42;
  const upperH = part.height * 0.56;
  appendJuzheHipRoof(roofB, woodB, ridgeB, { ...part, height: lowerH }, roofCol, woodCol, ridgeCol, isHero);

  // Recessed `平坐/上檐` clerestory hall with warm lattice windows + vermilion columns + upper dougong!
  const clerBase = part.baseY + lowerH * 0.68;
  const clerH = Math.max(1.35, part.height * 0.28);
  const clerW = part.width * 0.72;
  const clerD = part.depth * 0.72;

  latticeB.pushBox(
    part.x,
    clerBase,
    part.z,
    clerW * 0.94,
    clerH * 0.74,
    clerD * 0.94,
    part.rotationY,
    new THREE.Color('#f0e5d2'),
    {
      uW: Math.max(1.5, clerW / 6.5),
      uD: Math.max(1, clerD / 6.5),
      vH: 0.72,
      skipBottom: true,
      skipTop: true,
    },
  );

  // Framing vermilion clerestory columns on corners + mid-front/back
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const chW = clerW * 0.48;
  const chD = clerD * 0.48;
  const colPositions: Array<[number, number]> = [
    [-chW, chD],
    [0, chD],
    [chW, chD],
    [-chW, -chD],
    [0, -chD],
    [chW, -chD],
  ];
  for (const [lx, lz] of colPositions) {
    const [wx, , wz] = transformLocal(lx, 0, lz, part.x, 0, part.z, cos, sin);
    woodB.pushBox(wx, clerBase, wz, 0.34, clerH * 0.76, 0.34, part.rotationY, woodCol, {
      skipBottom: true,
      skipTop: true,
    });
  }

  // Upper mini `斗拱` bracket frieze right beneath the upper curved roof eave (lean single-tier!)
  const upperBandBase = clerBase + clerH * 0.72;
  const upperBandH = Math.max(0.56, clerH * 0.3);
  woodB.pushBox(
    part.x,
    upperBandBase,
    part.z,
    clerW * 1.02,
    upperBandH,
    clerD * 1.02,
    part.rotationY,
    new THREE.Color('#276e68'),
    { skipBottom: true, skipTop: true },
  );
  if (isHero) {
    const goldArm = new THREE.Color('#e2b85c');
    const uBaysX = 4;
    const uHw = clerW * 0.5;
    const uHd = clerD * 0.5;
    for (let i = 0; i <= uBaysX; i++) {
      const lx = -uHw * 0.92 + (i / uBaysX) * (uHw * 1.84);
      for (const side of [-1, 1]) {
        const [bx, , bz] = transformLocal(lx, 0, side * (uHd + 0.28), part.x, 0, part.z, cos, sin);
        woodB.pushBox(bx, upperBandBase + upperBandH * 0.25, bz, 0.58, upperBandH * 0.68, 0.86, part.rotationY, goldArm, {
          skipBottom: true,
          skipTop: true,
        });
      }
    }
    for (const side of [-1, 1]) {
      const [bx, , bz] = transformLocal(side * (uHw + 0.28), 0, 0, part.x, 0, part.z, cos, sin);
      woodB.pushBox(bx, upperBandBase + upperBandH * 0.25, bz, 0.58, upperBandH * 0.68, 0.86, part.rotationY + Math.PI * 0.5, goldArm, {
        skipBottom: true,
        skipTop: true,
      });
    }
  }

  appendJuzheHipRoof(
    roofB,
    woodB,
    ridgeB,
    {
      ...part,
      baseY: clerBase + clerH * 0.98,
      width: clerW * 1.06,
      depth: clerD * 1.06,
      height: upperH,
    },
    roofCol,
    woodCol,
    ridgeCol,
    isHero,
  );
}

// ---------------------------------------------------------------------------
// V3 《营造法式》 Hero Architectural Elements (2-Tier Dougong, Xumizuo, Danbi, Colonnade)
// ---------------------------------------------------------------------------

/** 2-Tier `斗拱层` (`dougong_band`): Unburied 3D stepped brackets projecting outside teal `彩画` frieze! */
function appendDougongBand(
  woodB: Builder,
  part: BuildingPart,
  woodCol: THREE.Color,
  isHero: boolean,
): void {
  if (!isHero) {
    // Sleek cantilevered eave cornice frieze on Grade 5–8 halls (1 box)
    woodB.pushBox(
      part.x,
      part.baseY,
      part.z,
      part.width * 1.08,
      part.height,
      part.depth * 1.08,
      part.rotationY,
      woodCol,
      { skipBottom: true, skipTop: true },
    );
    return;
  }

  const tealFrieze = new THREE.Color('#276e68'); // Song `青绿彩画` recessed architrave contrast!
  const goldArm = new THREE.Color('#e2b85c'); // Gilded upper `栱/昂` cantilever cap!

  // Narrow vermilion tie-beam (`额枋`) flush with column tops + recessed Song teal architrave frieze
  woodB.pushBox(
    part.x,
    part.baseY,
    part.z,
    part.width * 1.005,
    part.height * 0.36,
    part.depth * 1.005,
    part.rotationY,
    woodCol,
    { skipBottom: true, skipTop: true },
  );
  woodB.pushBox(
    part.x,
    part.baseY + part.height * 0.36,
    part.z,
    part.width * 1.02,
    part.height * 0.64,
    part.depth * 1.02,
    part.rotationY,
    tealFrieze,
    { skipBottom: true, skipTop: true },
  );

  // True unburied 2-tier 3D stepped `斗拱` corbel clusters projecting cleanly OUTWARD on ALL 4 sides!
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const baysX = Math.max(3, Math.min(5, part.bays ?? 5));
  const baysZ = Math.max(2, Math.min(3, Math.round(part.depth / 7)));
  const hw = part.width * 0.5;
  const hd = part.depth * 0.5;

  const emitBracket = (lx: number, lz: number, rotOffset: number) => {
    const [bx, , bz] = transformLocal(lx, 0, lz, part.x, 0, part.z, cos, sin);
    const bRot = part.rotationY + rotOffset;
    // Lower vermilion `斗` block projecting cleanly outside architrave
    woodB.pushBox(
      bx,
      part.baseY + part.height * 0.14,
      bz,
      0.38,
      part.height * 0.44,
      0.66,
      bRot,
      woodCol,
      { skipBottom: true, skipTop: true },
    );
    // Wider upper gilded `栱/昂` cantilever arm supporting eave purlin above!
    woodB.pushBox(
      bx,
      part.baseY + part.height * 0.54,
      bz,
      0.72,
      part.height * 0.44,
      1.08,
      bRot,
      goldArm,
      { skipBottom: true, skipTop: true },
    );
  };

  // Front & Back facades (`±Z`)
  for (let i = 0; i <= baysX; i++) {
    const lx = -hw * 0.94 + (i / baysX) * (hw * 1.88);
    emitBracket(lx, hd + 0.34, 0);
    emitBracket(lx, -(hd + 0.34), 0);
  }
  // Left & Right gable facades (`±X`)
  for (let i = 1; i < baysZ; i++) {
    const lz = -hd * 0.88 + (i / baysZ) * (hd * 1.76);
    emitBracket(hw + 0.34, lz, Math.PI * 0.5);
    emitBracket(-(hw + 0.34), lz, Math.PI * 0.5);
  }
}

/** 3-Profile Hanbaiyu White Marble `束腰须弥座` (Wide base -> Indented waist -> Flared deck). */
function appendXumizuoPlinth(
  marbleB: Builder,
  part: BuildingPart,
  col: THREE.Color,
): void {
  const h = Math.max(0.8, part.height);
  const hBot = h * 0.34;
  const hWaist = h * 0.36;
  const hTop = h * 0.3;

  marbleB.pushBox(part.x, part.baseY, part.z, part.width, hBot, part.depth, part.rotationY, col, {
    uW: Math.max(1, part.width / 5),
    uD: Math.max(1, part.depth / 5),
    vH: 0.4,
    skipBottom: true,
  });
  // Recessed `束腰` waist creating crisp carved shadow band!
  marbleB.pushBox(
    part.x,
    part.baseY + hBot,
    part.z,
    part.width * 0.92,
    hWaist,
    part.depth * 0.92,
    part.rotationY,
    col.clone().multiplyScalar(0.9),
    {
      uW: Math.max(1, part.width / 5),
      uD: Math.max(1, part.depth / 5),
      vH: 0.45,
      skipBottom: true,
    },
  );
  marbleB.pushBox(
    part.x,
    part.baseY + hBot + hWaist,
    part.z,
    part.width * 0.98,
    hTop,
    part.depth * 0.98,
    part.rotationY,
    col.clone().multiplyScalar(1.04),
    {
      uW: Math.max(1, part.width / 5),
      uD: Math.max(1, part.depth / 5),
      vH: 0.35,
      skipBottom: true,
    },
  );
}

/** Hanbaiyu `勾栏望柱` perimeter marble balustrade + corner/interval lotus newel posts. */
function appendBalustrade(
  marbleB: Builder,
  part: BuildingPart,
  col: THREE.Color,
): void {
  const railThick = 0.28;
  const h = Math.max(0.85, part.height);
  const hw = part.width * 0.48;
  const hd = part.depth * 0.48;
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);

  const emitRail = (lx: number, lz: number, rw: number, rd: number) => {
    const [wx, , wz] = transformLocal(lx, 0, lz, part.x, 0, part.z, cos, sin);
    marbleB.pushBox(wx, part.baseY, wz, rw, h, rd, part.rotationY, col, { skipBottom: true });
  };
  emitRail(0, hd, part.width, railThick);
  emitRail(0, -hd, part.width, railThick);
  emitRail(hw, 0, railThick, part.depth);
  emitRail(-hw, 0, railThick, part.depth);

  // Corner & mid-span `望柱` posts
  const postSteps = Math.max(2, Math.min(6, Math.round(part.width / 5)));
  for (let i = 0; i <= postSteps; i++) {
    const lx = -hw + (i / postSteps) * (hw * 2);
    for (const side of [-1, 1]) {
      const [px, , pz] = transformLocal(lx, 0, side * hd, part.x, 0, part.z, cos, sin);
      marbleB.pushBox(px, part.baseY, pz, 0.38, h + 0.38, 0.38, part.rotationY, col, {
        skipBottom: true,
      });
    }
  }
}

/** Carved Marble `丹陛御路` sloped imperial stair ramp flanked by stepped side balustrades. */
function appendDanbiRamp(
  marbleB: Builder,
  part: BuildingPart,
  col: THREE.Color,
): void {
  const hw = part.width * 0.5;
  const hd = part.depth * 0.5;
  const h = Math.max(0.6, part.height);
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  // Sloped central imperial ramp descending toward front (+Z)
  const bL = p(-hw, 0, hd);
  const bR = p(hw, 0, hd);
  const tR = p(hw, h, -hd);
  const tL = p(-hw, h, -hd);
  const baseBR = p(hw, 0, -hd);
  const baseBL = p(-hw, 0, -hd);

  marbleB.pushQuad(bL, bR, tR, tL, [0, 0], [1, 0], [1, 1], [0, 1], col);
  marbleB.pushTri(bR, baseBR, tR, [0, 0], [1, 0], [1, 1], col);
  marbleB.pushTri(baseBL, bL, tL, [0, 0], [1, 0], [0, 1], col);
  marbleB.pushQuad(baseBR, baseBL, tL, tR, [0, 0], [1, 0], [1, 1], [0, 1], col);
}

/** Odd-Bay Classical `木柱网 + 隔扇门窗` (`colonnade_bay`): vermilion pillars + warm lattice door core. */
function appendColonnadeBay(
  latticeB: Builder,
  woodB: Builder,
  flatB: Builder,
  part: BuildingPart,
  latticeCol: THREE.Color,
  woodCol: THREE.Color,
  capCol: THREE.Color,
  isHero: boolean,
): void {
  const bays = Math.max(3, Math.min(9, part.bays ?? 5));
  // Recessed `六抹隔扇门窗` core hall (roofed above -> skipTop!)
  latticeB.pushBox(
    part.x,
    part.baseY,
    part.z,
    part.width * 0.9,
    part.height,
    part.depth * 0.86,
    part.rotationY,
    latticeCol,
    {
      uW: Math.max(1, bays * 0.5),
      uD: Math.max(0.75, part.depth / 8),
      vH: 1,
      skipBottom: true,
      skipTop: true,
      topCapTarget: flatB,
      topCol: capCol,
    },
  );

  // Perimeter vermilion timber columns on Grade 1–4 hero imperial halls;
  // authentic front-courtyard-only `前檐柱` (`前三后实`) on Grade 5–8 Siheyuan halls!
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const hw = part.width * 0.48;
  const hd = part.depth * 0.48;
  const colThick = Math.max(0.32, Math.min(0.65, part.height * 0.095));
  const sides = isHero ? [-1, 1] : [1];
  const colIntervals = isHero ? Math.min(7, bays) : part.width > 10 ? 3 : 2;

  for (let i = 0; i <= colIntervals; i++) {
    const u = i / colIntervals;
    const lx = -hw + u * (hw * 2);
    for (const side of sides) {
      const [wx, , wz] = transformLocal(lx, 0, side * hd, part.x, 0, part.z, cos, sin);
      woodB.pushBox(wx, part.baseY, wz, colThick, part.height, colThick, part.rotationY, woodCol, {
        skipBottom: true,
        skipTop: true,
      });
    }
  }
  // Eave tie beam (`额枋`) linking column capitals
  woodB.pushBox(
    part.x,
    part.baseY + part.height - 0.45,
    part.z,
    part.width,
    0.45,
    part.depth,
    part.rotationY,
    woodCol,
    { skipBottom: true, skipTop: true },
  );
}

// ---------------------------------------------------------------------------
// Standard & Modern CS2 Parts
// ---------------------------------------------------------------------------

function appendPitchedGableRoof(
  roofB: Builder,
  gableB: Builder,
  part: BuildingPart,
  roofCol: THREE.Color,
  gableCol: THREE.Color,
): void {
  const overhang = 0.6;
  const w = part.width + overhang * 2;
  const d = part.depth + overhang * 2;
  const h = Math.max(1.2, part.height);
  const ridgeAlongX = w >= d;
  const spanL = ridgeAlongX ? w : d;
  const spanW = ridgeAlongX ? d : w;
  const rotY = ridgeAlongX ? part.rotationY : part.rotationY + Math.PI * 0.5;
  const hl = spanL * 0.5;
  const hw = spanW * 0.5;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const fl = p(-hl, 0, hw);
  const fr = p(hl, 0, hw);
  const br = p(hl, 0, -hw);
  const bl = p(-hl, 0, -hw);
  const rl = p(-hl, h, 0);
  const rr = p(hl, h, 0);
  const uL = Math.max(1, spanL / 3.2);
  const vS = Math.max(1, Math.hypot(hw, h) / 2.6);

  roofB.pushQuad(fl, fr, rr, rl, [0, 0], [uL, 0], [uL, vS], [0, vS], roofCol);
  roofB.pushQuad(br, bl, rl, rr, [0, 0], [uL, 0], [uL, vS], [0, vS], roofCol);
  gableB.pushTri(bl, fl, rl, [0, 0], [1, 0], [0.5, 1], gableCol);
  gableB.pushTri(fr, br, rr, [0, 0], [1, 0], [0.5, 1], gableCol);
}

function appendPitchedHipRoof(
  roofB: Builder,
  soffitB: Builder,
  part: BuildingPart,
  roofCol: THREE.Color,
  soffitCol: THREE.Color,
): void {
  const overhang = 0.6;
  const w = part.width + overhang * 2;
  const d = part.depth + overhang * 2;
  const h = Math.max(1.2, part.height);
  const ridgeAlongX = w >= d;
  const spanL = ridgeAlongX ? w : d;
  const spanW = ridgeAlongX ? d : w;
  const rotY = ridgeAlongX ? part.rotationY : part.rotationY + Math.PI * 0.5;
  const hl = spanL * 0.5;
  const hw = spanW * 0.5;
  const ridgeHalf = Math.max(0.15, (spanL - spanW * 0.72) * 0.5);
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const fl = p(-hl, 0, hw);
  const fr = p(hl, 0, hw);
  const br = p(hl, 0, -hw);
  const bl = p(-hl, 0, -hw);
  const rl = p(-ridgeHalf, h, 0);
  const rr = p(ridgeHalf, h, 0);
  const uL = Math.max(1, spanL / 3.2);
  const uW = Math.max(1, spanW / 3.2);
  const vS = Math.max(1, Math.hypot(hw, h) / 2.6);

  roofB.pushQuad(fl, fr, rr, rl, [0, 0], [uL, 0], [uL * 0.8, vS], [uL * 0.2, vS], roofCol);
  roofB.pushQuad(br, bl, rl, rr, [0, 0], [uL, 0], [uL * 0.8, vS], [uL * 0.2, vS], roofCol);
  roofB.pushTri(bl, fl, rl, [0, 0], [uW, 0], [uW * 0.5, vS], roofCol);
  roofB.pushTri(fr, br, rr, [0, 0], [uW, 0], [uW * 0.5, vS], roofCol);
  soffitB.pushQuad(fl, bl, br, fr, [0, 0], [0, 1], [1, 1], [1, 0], soffitCol);
}

function appendChamferedTower(
  wallB: Builder,
  roofCapB: Builder,
  part: BuildingPart,
  tileW: number,
  tileFloors: number,
  wallCol: THREE.Color,
  capCol: THREE.Color,
): void {
  const hw = part.width * 0.5;
  const hd = part.depth * 0.5;
  const ch = Math.min(hw, hd) * 0.28;
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const ring2d: Array<[number, number]> = [
    [-hw + ch, hd],
    [hw - ch, hd],
    [hw, hd - ch],
    [hw, -hd + ch],
    [hw - ch, -hd],
    [-hw + ch, -hd],
    [-hw, -hd + ch],
    [-hw, hd - ch],
  ];

  const floors = Math.max(1, part.floors || Math.round(part.height / 3.4));
  const vF = Math.max(0.5, floors / tileFloors);
  const topRing: Array<[number, number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const a2 = ring2d[i];
    const b2 = ring2d[j];
    const uEdge = Math.max(0.25, Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) / tileW);
    const bA = p(a2[0], 0, a2[1]);
    const bB = p(b2[0], 0, b2[1]);
    const tB = p(b2[0], part.height, b2[1]);
    const tA = p(a2[0], part.height, a2[1]);
    wallB.pushQuad(bA, bB, tB, tA, [0, 0], [uEdge, 0], [uEdge, vF], [0, vF], wallCol);
    topRing.push(tA);
  }
  const centerTop = p(0, part.height, 0);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    roofCapB.pushTri(centerTop, topRing[i], topRing[j], [0.5, 0.5], [0, 1], [1, 1], capCol);
  }
}

function appendTerracedBalcony(
  wallB: Builder,
  slabB: Builder,
  part: BuildingPart,
  tileW: number,
  tileFloors: number,
  wallCol: THREE.Color,
  slabCol: THREE.Color,
): void {
  const floors = Math.max(2, part.floors || Math.round(part.height / 3.2));
  wallB.pushBox(
    part.x,
    part.baseY,
    part.z,
    part.width * 0.9,
    part.height,
    part.depth * 0.88,
    part.rotationY,
    wallCol,
    {
      uW: Math.max(0.5, Math.round((part.width / tileW) * 2) / 2),
      uD: Math.max(0.5, Math.round((part.depth / tileW) * 2) / 2),
      vH: Math.max(0.5, floors / tileFloors),
      skipBottom: true,
      topCapTarget: slabB,
      topCol: slabCol,
    },
  );
  const stepFloors = floors > 8 ? 2 : 1;
  const floorH = part.height / floors;
  for (let f = stepFloors; f <= floors; f += stepFloors) {
    slabB.pushBox(
      part.x,
      part.baseY + f * floorH - 0.32,
      part.z,
      part.width * 1.02,
      0.34,
      part.depth * 1.04,
      part.rotationY,
      slabCol,
    );
  }
}

function appendColonnadeBase(
  wallB: Builder,
  pierB: Builder,
  part: BuildingPart,
  tileW: number,
  tileFloors: number,
  wallCol: THREE.Color,
  pierCol: THREE.Color,
): void {
  const floors = Math.max(1, part.floors || 2);
  wallB.pushBox(
    part.x,
    part.baseY,
    part.z,
    part.width * 0.86,
    part.height,
    part.depth * 0.86,
    part.rotationY,
    wallCol,
    {
      uW: Math.max(0.5, part.width / tileW),
      uD: Math.max(0.5, part.depth / tileW),
      vH: Math.max(0.5, floors / tileFloors),
      skipBottom: true,
      skipTop: true,
    },
  );
  pierB.pushBox(part.x, part.baseY + part.height - 0.55, part.z, part.width, 0.58, part.depth, part.rotationY, pierCol, {
    skipBottom: true,
  });
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const hw = part.width * 0.46;
  const hd = part.depth * 0.46;
  const colsX = Math.max(2, Math.min(4, Math.round(part.width / 7.5)));
  for (let i = 0; i <= colsX; i++) {
    const lx = -hw + (i / colsX) * (hw * 2);
    for (const side of [-1, 1]) {
      const [wx, , wz] = transformLocal(lx, 0, side * hd, part.x, 0, part.z, cos, sin);
      pierB.pushBox(wx, part.baseY, wz, 0.76, part.height - 0.5, 0.76, part.rotationY, pierCol, {
        skipBottom: true,
        skipTop: true,
      });
    }
  }
}

function appendCrownFins(metalB: Builder, part: BuildingPart, col: THREE.Color): void {
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const hw = part.width * 0.48;
  const hd = part.depth * 0.48;
  const finCount = Math.max(3, Math.min(8, Math.round(part.width / 3.2)));
  metalB.pushBox(part.x, part.baseY, part.z, part.width, 0.45, part.depth, part.rotationY, col);
  for (let i = 0; i < finCount; i++) {
    const lx = -hw + ((i + 0.5) / finCount) * (hw * 2);
    const finH = part.height * (0.72 + 0.28 * Math.sin(((i + 0.5) / finCount) * Math.PI));
    for (const side of [-1, 1]) {
      const [wx, , wz] = transformLocal(lx, 0, side * hd, part.x, 0, part.z, cos, sin);
      metalB.pushBox(wx, part.baseY, wz, 0.34, finH, 0.75, part.rotationY, col, { skipBottom: true });
    }
  }
}

function appendHelipad(flatB: Builder, metalB: Builder, part: BuildingPart): void {
  const r = Math.min(part.width, part.depth) * 0.44;
  const sides = 10;
  const padCol = new THREE.Color('#4a5058');
  const markCol = new THREE.Color('#f0c850');
  const topY = part.baseY + Math.max(0.28, part.height);
  const center: [number, number, number] = [part.x, topY, part.z];
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    flatB.pushUpwardTri(
      center,
      [part.x + Math.cos(a1) * r, topY, part.z + Math.sin(a1) * r],
      [part.x + Math.cos(a0) * r, topY, part.z + Math.sin(a0) * r],
      [0.5, 0.5],
      [1, 0],
      [0, 1],
      padCol,
    );
  }
  const hs = r * 0.52;
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  for (const side of [-0.45, 0.45]) {
    const [hx, , hz] = transformLocal(side * hs, 0, 0, part.x, 0, part.z, cos, sin);
    metalB.pushBox(hx, topY, hz, 0.36, 0.08, hs * 1.35, part.rotationY, markCol, { skipBottom: true });
  }
  metalB.pushBox(part.x, topY, part.z, hs * 0.9, 0.08, 0.34, part.rotationY, markCol, { skipBottom: true });
}

function appendPaifangArch(
  woodB: Builder,
  roofB: Builder,
  ridgeB: Builder,
  part: BuildingPart,
  woodCol: THREE.Color,
  roofCol: THREE.Color,
  ridgeCol: THREE.Color,
): void {
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const span = Math.max(5.5, part.width);
  const h = Math.max(5.5, part.height);
  const pillarOffsets = [-span * 0.44, -span * 0.16, span * 0.16, span * 0.44];

  for (let i = 0; i < pillarOffsets.length; i++) {
    const lx = pillarOffsets[i];
    const pH = i === 1 || i === 2 ? h * 0.88 : h * 0.72;
    const [px, , pz] = transformLocal(lx, 0, 0, part.x, 0, part.z, cos, sin);
    woodB.pushBox(px, part.baseY, pz, 0.52, pH, 0.52, part.rotationY, woodCol, { skipBottom: true });
  }
  woodB.pushBox(part.x, part.baseY + h * 0.62, part.z, span * 0.92, 0.65, 0.56, part.rotationY, woodCol);
  woodB.pushBox(part.x, part.baseY + h * 0.78, part.z, span * 0.4, 0.7, 0.62, part.rotationY, woodCol);

  appendJuzheHipRoof(
    roofB,
    woodB,
    ridgeB,
    { ...part, baseY: part.baseY + h * 0.84, width: span * 0.44, depth: Math.max(2.1, part.depth), height: h * 0.24 },
    roofCol,
    woodCol,
    ridgeCol,
    true,
  );
  for (const side of [-1, 1]) {
    const [sx, , sz] = transformLocal(side * span * 0.31, 0, 0, part.x, 0, part.z, cos, sin);
    appendJuzheHipRoof(
      roofB,
      woodB,
      ridgeB,
      { ...part, x: sx, z: sz, baseY: part.baseY + h * 0.68, width: span * 0.32, depth: Math.max(1.7, part.depth * 0.85), height: h * 0.18 },
      roofCol,
      woodCol,
      ridgeCol,
      false,
    );
  }
}

function appendVerandaColonnade(
  woodB: Builder,
  roofB: Builder,
  part: BuildingPart,
  woodCol: THREE.Color,
  roofCol: THREE.Color,
): void {
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const cols = part.width > 12 ? 3 : 2;
  const hw = part.width * 0.44;
  const hd = part.depth * 0.42;

  woodB.pushBox(part.x, part.baseY + part.height - 0.36, part.z, part.width, 0.36, part.depth * 0.88, part.rotationY, woodCol, {
    skipBottom: true,
    skipTop: true,
  });
  roofB.pushBox(part.x, part.baseY + part.height, part.z, part.width + 0.42, 0.3, part.depth + 0.42, part.rotationY, roofCol, {
    skipBottom: true,
  });

  for (let i = 0; i < cols; i++) {
    const lx = -hw + (i / Math.max(1, cols - 1)) * (hw * 2);
    const [wx, , wz] = transformLocal(lx, 0, hd, part.x, 0, part.z, cos, sin);
    woodB.pushBox(wx, part.baseY, wz, 0.28, part.height - 0.34, 0.28, part.rotationY, woodCol, {
      skipBottom: true,
      skipTop: true,
    });
  }
}

function appendParapetRoof(flatB: Builder, part: BuildingPart, rimCol: THREE.Color, deckCol: THREE.Color): void {
  const rim = Math.min(0.65, Math.min(part.width, part.depth) * 0.08);
  const h = Math.max(0.42, part.height);
  const hw = part.width * 0.5;
  const hd = part.depth * 0.5;
  const iw = Math.max(0.25, hw - rim);
  const id = Math.max(0.25, hd - rim);
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const deckY = part.baseY + Math.max(0.14, h * 0.28);
  const topY = part.baseY + h;

  const p = (lx: number, y: number, lz: number) =>
    transformLocal(lx, 0, lz, part.x, y, part.z, cos, sin);

  // Seamless mitered rectangular parapet ring (26 tris vs 42 tris with 4 separate boxes; zero corner overlap!)
  const ob: Array<[number, number, number]> = [
    p(-hw, part.baseY, hd),
    p(hw, part.baseY, hd),
    p(hw, part.baseY, -hd),
    p(-hw, part.baseY, -hd),
  ];
  const ot: Array<[number, number, number]> = [
    p(-hw, topY, hd),
    p(hw, topY, hd),
    p(hw, topY, -hd),
    p(-hw, topY, -hd),
  ];
  const it: Array<[number, number, number]> = [
    p(-iw, topY, id),
    p(iw, topY, id),
    p(iw, topY, -id),
    p(-iw, topY, -id),
  ];
  const ib: Array<[number, number, number]> = [
    p(-iw, deckY, id),
    p(iw, deckY, id),
    p(iw, deckY, -id),
    p(-iw, deckY, -id),
  ];

  // Recessed interior roof membrane (single upward quad)
  flatB.pushUpwardQuad(ib[0], ib[1], ib[2], ib[3], [0, 0], [1, 0], [1, 1], [0, 1], deckCol);

  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    // Outer wall face
    flatB.pushQuad(ob[i], ob[j], ot[j], ot[i], [0, 0], [1, 0], [1, 1], [0, 1], rimCol);
    // Top coping strip
    flatB.pushUpwardQuad(ot[i], ot[j], it[j], it[i], [0, 0], [1, 0], [1, 1], [0, 1], rimCol);
    // Inner parapet face descending to membrane deck
    flatB.pushQuad(ib[j], ib[i], it[i], it[j], [0, 0], [1, 0], [1, 1], [0, 1], rimCol);
  }
}

function appendSpire(metalB: Builder, part: BuildingPart, col: THREE.Color): void {
  const rx = Math.max(0.32, part.width * 0.5);
  const rz = Math.max(0.32, part.depth * 0.5);
  const h = Math.max(2, part.height);
  const sides = 8;
  const cos = Math.cos(part.rotationY);
  const sin = Math.sin(part.rotationY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, part.x, part.baseY, part.z, cos, sin);

  const apex = p(0, h, 0);
  const ring: Array<[number, number, number]> = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    ring.push(p(Math.cos(a) * rx, 0, Math.sin(a) * rz));
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    metalB.pushTri(ring[j], ring[i], apex, [0, 0], [1, 0], [0.5, 1], col);
  }
}

function appendPlinthBand(plinthB: Builder, band: PlinthBand): void {
  const h = Math.max(0.2, band.topY - band.baseY);
  const col = new THREE.Color(band.color || '#807d76');
  const capCol = col.clone().multiplyScalar(1.08);
  plinthB.pushBox(band.x, band.baseY, band.z, band.width, h, band.depth, band.rotationY, col, {
    uW: Math.max(1, band.width / 5.5),
    uD: Math.max(1, band.depth / 5.5),
    vH: Math.max(0.4, h / 2.6),
    skipBottom: true,
    topCol: capCol,
  });
}

// ---------------------------------------------------------------------------
// Master City Building Compiler (100% Indexed + O(log N) Picking + <= 16 MB)
// ---------------------------------------------------------------------------

export function compileBuildingsRenderData(scene: CityScene): CompiledBuildingsRenderData {
  const textures = getCityTextureBank();
  const facadeBuilders = new Map<FacadeStyle, Builder>();
  for (const style of ALL_FACADE_STYLES) {
    facadeBuilders.set(style, new IndexedMeshBuilder({ withColor: true, explicitNormals: true }));
  }

  const plinthB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const marbleCarvedB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const latticeDoorB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofClayB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofSlateB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofGoldB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofGreenB: Builder = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofFlatB: Builder = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const accentMetalB: Builder = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const vermilionTrimB: Builder = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });

  const pickRoofBuilder = (
    part: BuildingPart,
    building: BuildingInstance,
  ): { builder: Builder; tint: THREE.Color } => {
    const rHex = part.accentColor || part.color;
    if (
      isGoldImperialRoofColor(rHex) ||
      (building.typology === 'imperial_hall' && building.facadeStyle === 'ancient_vermilion_wood')
    ) {
      return {
        builder: roofGoldB,
        tint: new THREE.Color(rHex || '#d9a942').lerp(new THREE.Color('#ffffff'), 0.35),
      };
    }
    if (isGreenGlazeRoofColor(rHex)) {
      return {
        builder: roofGreenB,
        tint: new THREE.Color(rHex || '#3c9674').lerp(new THREE.Color('#ffffff'), 0.32),
      };
    }
    if (isClayRoofColor(rHex)) {
      return {
        builder: roofClayB,
        tint: new THREE.Color(rHex || '#b8684b').lerp(new THREE.Color('#ffffff'), 0.32),
      };
    }
    return {
      builder: roofSlateB,
      tint: new THREE.Color(rHex || '#5f6975').lerp(new THREE.Color('#ffffff'), 0.38),
    };
  };

  for (const building of scene.buildings) {
    const styleB = facadeBuilders.get(building.facadeStyle) ?? facadeBuilders.get('stone_modern')!;
    const pbrSpec = textures.facades[building.facadeStyle] ?? textures.facades.stone_modern;
    const isHeroClassical =
      Boolean(building.landmarkId) ||
      building.typology === 'imperial_hall' ||
      building.typology === 'pagoda' ||
      (building.yingzao !== undefined && building.yingzao.caiGrade <= 4);

    // Compact terrain-grounded plinth bands
    const plinthStart = plinthB.triangleCount;
    const bands = building.plinthBands;
    if (bands.length > 1) {
      const minB = Math.min(...bands.map((b) => b.baseY));
      const maxT = Math.max(...bands.map((b) => b.topY));
      if (maxT - minB < 1.15) {
        const topBand = bands[bands.length - 1];
        appendPlinthBand(plinthB, { ...topBand, baseY: minB });
      } else {
        for (const band of bands) {
          if (band.topY - band.baseY >= 0.12) appendPlinthBand(plinthB, band);
        }
      }
    } else if (bands.length === 1) {
      appendPlinthBand(plinthB, bands[0]);
    }
    if (building.entrySteps) {
      for (const step of building.entrySteps) appendPlinthBand(plinthB, step);
    }
    plinthB.trackOwner(building, plinthStart);

    const facadeStart = styleB.triangleCount;
    const marbleStart = marbleCarvedB.triangleCount;
    const latticeStart = latticeDoorB.triangleCount;
    const clayStart = roofClayB.triangleCount;
    const slateStart = roofSlateB.triangleCount;
    const goldStart = roofGoldB.triangleCount;
    const greenStart = roofGreenB.triangleCount;
    const flatStart = roofFlatB.triangleCount;
    const metalStart = accentMetalB.triangleCount;
    const woodStart = vermilionTrimB.triangleCount;

    for (const part of building.parts) {
      const baseColor = new THREE.Color(part.color || '#ded9cf');
      // V4 De-whitewashed chromatic harmony: preserve rich multi-era material & hue contrast
      // instead of 45% whitewashing every facade into pale gray!
      const whiteBlend =
        building.facadeStyle === 'suzhou_white_plaster'
          ? 0.36
          : building.facadeStyle === 'miesian_dark_steel'
            ? 0.24
            : building.facadeStyle === 'bronze_curtain' ||
                building.facadeStyle === 'ancient_grey_brick' ||
                building.facadeStyle === 'coastal_glass'
              ? 0.2
              : 0.14;
      const facadeTint = baseColor.clone().lerp(new THREE.Color('#ffffff'), whiteBlend);
      const flatCapColor = new THREE.Color(part.accentColor || '#6f757e');
      const ridgeTint = new THREE.Color(
        isHeroClassical || building.typology === 'imperial_hall' ? '#e2ba5c' : '#7b838d',
      );
      const vermilionTint = new THREE.Color('#a6392e');
      const marbleTint = new THREE.Color(part.color || '#e2ddd2').lerp(new THREE.Color('#ffffff'), 0.2);

      switch (part.kind) {
        case 'flying_eave_gable': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendJuzheGableRoof(rB, roofFlatB, accentMetalB, part, tint, baseColor, ridgeTint, isHeroClassical);
          break;
        }
        case 'flying_eave_hip':
        case 'pagoda_eave': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendJuzheHipRoof(rB, vermilionTrimB, accentMetalB, part, tint, vermilionTint, ridgeTint, isHeroClassical);
          break;
        }
        case 'double_eave_roof': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendDoubleEaveRoof(rB, latticeDoorB, vermilionTrimB, accentMetalB, part, tint, vermilionTint, ridgeTint, isHeroClassical);
          break;
        }
        case 'dougong_band': {
          appendDougongBand(vermilionTrimB, part, vermilionTint, isHeroClassical);
          break;
        }
        case 'xumizuo_plinth': {
          appendXumizuoPlinth(marbleCarvedB, part, marbleTint);
          break;
        }
        case 'balustrade': {
          appendBalustrade(marbleCarvedB, part, marbleTint);
          break;
        }
        case 'danbi_ramp': {
          appendDanbiRamp(marbleCarvedB, part, marbleTint);
          break;
        }
        case 'colonnade_bay': {
          appendColonnadeBay(
            latticeDoorB,
            vermilionTrimB,
            roofFlatB,
            part,
            new THREE.Color('#f0e5d2'),
            vermilionTint,
            flatCapColor,
            isHeroClassical,
          );
          break;
        }
        case 'yingbi_screen': {
          // Courtyard spirit screen wall (`影壁`) — crisp whitewashed `粉墙` on Suzhou houses!
          const isSuzhou = building.facadeStyle === 'suzhou_white_plaster';
          const wallTarget = isSuzhou ? roofFlatB : plinthB;
          const wallCol = isSuzhou
            ? new THREE.Color('#f3efe6')
            : baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.16);
          wallTarget.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, wallCol, {
            uW: 1,
            uD: 0.4,
            vH: 0.7,
            skipBottom: true,
            topCapTarget: roofSlateB,
            topCol: new THREE.Color(isSuzhou ? '#3e4650' : '#7c858f'),
          });
          break;
        }
        case 'chuihua_gate': {
          // Festooned inner courtyard flower gate (`垂花门`)
          vermilionTrimB.pushBox(part.x, part.baseY, part.z, part.width * 0.86, part.height * 0.78, part.depth * 0.75, part.rotationY, vermilionTint, {
            skipBottom: true,
            skipTop: true,
          });
          appendJuzheGableRoof(
            roofSlateB,
            roofFlatB,
            accentMetalB,
            {
              ...part,
              baseY: part.baseY + part.height * 0.74,
              height: Math.max(1.1, part.height * 0.38),
            },
            new THREE.Color('#848f9b'),
            baseColor,
            ridgeTint,
            false,
          );
          break;
        }
        case 'ear_room': {
          styleB.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, facadeTint, {
            uW: 0.6,
            uD: 0.6,
            vH: 0.45,
            skipBottom: true,
            skipTop: true,
          });
          break;
        }
        case 'corridor_veranda':
        case 'veranda_colonnade': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendVerandaColonnade(vermilionTrimB, rB, part, vermilionTint, tint);
          break;
        }
        case 'lifang_wall':
        case 'courtyard_wall': {
          // Suzhou `粉墙黛瓦` whitewashed courtyard enclosure walls vs Beijing grey-brick walls
          const isSuzhou = building.facadeStyle === 'suzhou_white_plaster';
          const wallTarget = isSuzhou ? roofFlatB : plinthB;
          const wallCol = isSuzhou
            ? new THREE.Color('#f3efe6')
            : baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.16);
          wallTarget.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, wallCol, {
            uW: Math.max(1, part.width / 6),
            uD: Math.max(0.5, part.depth / 6),
            vH: Math.max(0.4, part.height / 3),
            skipBottom: true,
            topCapTarget: roofSlateB,
            topCol: new THREE.Color(isSuzhou ? '#3c434d' : '#7f8791'),
          });
          break;
        }
        case 'fangmen_gate':
        case 'gatehouse': {
          const wallCol = baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.2);
          styleB.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, wallCol, {
            uW: 1,
            uD: 1,
            vH: 0.65,
            skipBottom: true,
            skipTop: true,
            topCapTarget: roofFlatB,
            topCol: flatCapColor,
          });
          vermilionTrimB.pushBox(
            part.x,
            part.baseY,
            part.z,
            Math.min(part.width * 0.48, 2.5),
            Math.min(part.height * 0.84, 3.2),
            part.depth + 0.16,
            part.rotationY,
            vermilionTint,
            { skipBottom: true, skipTop: true },
          );
          break;
        }
        case 'stone_terrace': {
          marbleCarvedB.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, marbleTint, {
            uW: Math.max(1, part.width / 6),
            uD: Math.max(1, part.depth / 6),
            vH: Math.max(0.4, part.height / 2.5),
            skipBottom: true,
            topCol: marbleTint.clone().multiplyScalar(1.06),
          });
          break;
        }
        case 'paifang_arch': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendPaifangArch(vermilionTrimB, rB, accentMetalB, part, vermilionTint, tint, ridgeTint);
          break;
        }
        case 'pitched_gable_roof': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendPitchedGableRoof(rB, roofFlatB, part, tint, baseColor);
          break;
        }
        case 'pitched_hip_roof': {
          const { builder: rB, tint } = pickRoofBuilder(part, building);
          appendPitchedHipRoof(rB, roofFlatB, part, tint, new THREE.Color('#5a4638'));
          break;
        }
        case 'chamfered_tower': {
          appendChamferedTower(styleB, roofFlatB, part, pbrSpec.tileWidthMeters, pbrSpec.tileFloors, facadeTint, flatCapColor);
          break;
        }
        case 'terraced_balcony': {
          appendTerracedBalcony(styleB, roofFlatB, part, pbrSpec.tileWidthMeters, pbrSpec.tileFloors, facadeTint, new THREE.Color('#eae8e3'));
          break;
        }
        case 'colonnade_base': {
          appendColonnadeBase(styleB, roofFlatB, part, pbrSpec.tileWidthMeters, pbrSpec.tileFloors, facadeTint, baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.25));
          break;
        }
        case 'crown_fins': {
          appendCrownFins(accentMetalB, part, new THREE.Color(part.accentColor || '#d4dee8'));
          break;
        }
        case 'helipad': {
          appendHelipad(roofFlatB, accentMetalB, part);
          break;
        }
        case 'parapet_roof': {
          appendParapetRoof(roofFlatB, part, baseColor.clone().multiplyScalar(0.96), new THREE.Color('#565c64'));
          break;
        }
        case 'spire': {
          appendSpire(accentMetalB, part, new THREE.Color(part.accentColor || '#d2dce6'));
          break;
        }
        case 'hvac_unit': {
          accentMetalB.pushBox(part.x, part.baseY, part.z, part.width, part.height, part.depth, part.rotationY, new THREE.Color('#7a828c'), {
            skipBottom: true,
          });
          break;
        }
        default: {
          const targetB = part.hasWindows ? styleB : roofFlatB;
          const uW = Math.max(0.5, Math.round((part.width / pbrSpec.tileWidthMeters) * 2) / 2);
          const uD = Math.max(0.5, Math.round((part.depth / pbrSpec.tileWidthMeters) * 2) / 2);
          const floors = Math.max(1, part.floors || Math.round(part.height / 3.4));
          const vF = Math.max(0.5, floors / pbrSpec.tileFloors);

          const hideWingTop =
            (part.kind === 'wing' || part.kind === 'podium' || part.kind === 'shaft') &&
            (building.typology === 'siheyuan_compound' ||
              building.typology === 'mansion_multi_court' ||
              building.typology === 'qilou_shophouse');
          targetB.pushBox(
            part.x,
            part.baseY,
            part.z,
            part.width,
            part.height,
            part.depth,
            part.rotationY,
            part.hasWindows ? facadeTint : baseColor,
            {
              uW,
              uD,
              vH: vF,
              skipBottom: true,
              skipTop: hideWingTop,
              topCapTarget: roofFlatB,
              topCol: flatCapColor,
            },
          );
          break;
        }
      }
    }

    styleB.trackOwner(building, facadeStart);
    marbleCarvedB.trackOwner(building, marbleStart);
    latticeDoorB.trackOwner(building, latticeStart);
    roofClayB.trackOwner(building, clayStart);
    roofSlateB.trackOwner(building, slateStart);
    roofGoldB.trackOwner(building, goldStart);
    roofGreenB.trackOwner(building, greenStart);
    roofFlatB.trackOwner(building, flatStart);
    accentMetalB.trackOwner(building, metalStart);
    vermilionTrimB.trackOwner(building, woodStart);
  }

  const toBatch = (key: string, b: Builder): BatchedBuildingMesh | null => {
    const geo = b.finalize();
    if (!geo) return null;
    return { key, geo, ranges: b.ranges };
  };

  const facadeBatches: Array<{ style: FacadeStyle; entry: BatchedBuildingMesh }> = [];
  for (const style of ALL_FACADE_STYLES) {
    const entry = toBatch(`Buildings_${style}`, facadeBuilders.get(style)!);
    if (entry) facadeBatches.push({ style, entry });
  }

  return {
    facadeBatches,
    plinthBatch: toBatch('Buildings_Plinths', plinthB),
    marbleCarvedBatch: toBatch('Buildings_MarbleCarved', marbleCarvedB),
    latticeDoorBatch: toBatch('Buildings_LatticeDoors', latticeDoorB),
    roofClayBatch: toBatch('Buildings_RoofsClay', roofClayB),
    roofSlateBatch: toBatch('Buildings_RoofsSlate', roofSlateB),
    roofImperialGoldBatch: toBatch('Buildings_RoofsImperialGold', roofGoldB),
    roofGreenGlazeBatch: toBatch('Buildings_RoofsGreenGlaze', roofGreenB),
    roofFlatBatch: toBatch('Buildings_RoofsFlat', roofFlatB),
    accentMetalBatch: toBatch('Buildings_SpiresAndFins', accentMetalB),
    vermilionTrimBatch: toBatch('Buildings_VermilionTrim', vermilionTrimB),
  };
}
