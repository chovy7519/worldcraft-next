/**
 * Pure Three.js Builder for V3 《营造法式》 Chinese Ancient Capital Fortifications:
 * - Asymmetric battered city wall segments (`外坡陡、内坡缓收分`) with 3D `垛口` crenellations & `女墙`
 * - Protruding `马面` bastions (`WallBastionData`)
 * - 4 arched `城门楼` gatehouses with **true 6-segment semicircular stone vaulted tunnels (`拱券门洞`)**,
 *   recessed timber doors, 3D stepped `斗拱` eave cantilevers, and curved `举折` double-eave roofs + `鸱吻`
 * - 4 outer **`瓮城` (`BarbicanData`)** defensive enclosures + arrow tower gates (`箭楼`)
 * - 4 corner watchtowers (`角楼`) with **cruciform hip-and-gable roofs (`十字脊歇山顶`)**
 * - Interior **`里坊坊墙`** ward enclosure walls (`lifangWalls`) with tiled coping
 */
import * as THREE from 'three';
import type {
  BarbicanData,
  CityWallData,
  CornerTowerData,
  GatehouseData,
  WallBastionData,
  WallSegmentData,
} from '../../core/schema/scene';
import { IndexedMeshBuilder, transformLocal } from './geomUtil';

export interface FortificationsGeometries {
  fortressStoneGeo: THREE.BufferGeometry | null;
  vermilionWoodGeo: THREE.BufferGeometry | null;
  roofTileGeo: THREE.BufferGeometry | null;
  ridgeTrimGeo: THREE.BufferGeometry | null;
  lifangWallGeo: THREE.BufferGeometry | null;
  lifangRoofGeo: THREE.BufferGeometry | null;
}

/** Asymmetric battered masonry rampart prism (steeper outer face, gentler inner slope). */
function appendAsymmetricBatteredWall(
  builder: IndexedMeshBuilder,
  cx: number,
  baseY: number,
  cz: number,
  botLeft: number,
  botRight: number,
  topLeft: number,
  topRight: number,
  len: number,
  h: number,
  rotY: number,
  col: THREE.Color,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const hl = len * 0.5;
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, cx, baseY, cz, cos, sin);

  const bFL = p(-botLeft, 0, hl);
  const bFR = p(botRight, 0, hl);
  const bBR = p(botRight, 0, -hl);
  const bBL = p(-botLeft, 0, -hl);

  const tFL = p(-topLeft, h, hl);
  const tFR = p(topRight, h, hl);
  const tBR = p(topRight, h, -hl);
  const tBL = p(-topLeft, h, -hl);

  const uW = Math.max(1, (botLeft + botRight) / 8);
  const uL = Math.max(1, len / 8);
  const vH = Math.max(0.5, h / 6);

  builder.pushQuad(bFL, bFR, tFR, tFL, [0, 0], [uW, 0], [uW, vH], [0, vH], col);
  builder.pushQuad(bFR, bBR, tBR, tFR, [0, 0], [uL, 0], [uL, vH], [0, vH], col);
  builder.pushQuad(bBR, bBL, tBL, tBR, [0, 0], [uW, 0], [uW, vH], [0, vH], col);
  builder.pushQuad(bBL, bFL, tFL, tBL, [0, 0], [uL, 0], [uL, vH], [0, vH], col);
  builder.pushQuad(tFL, tFR, tBR, tBL, [0, 0], [uW, 0], [uW, uL], [0, uL], col);
}

/** 4-ring Song `举折` concave curved hip roof with upturned `翼角` + `正脊/鸱吻/垂脊` ridges! */
function appendJuzheTowerRoof(
  roofB: IndexedMeshBuilder,
  woodB: IndexedMeshBuilder,
  ridgeB: IndexedMeshBuilder,
  cx: number,
  baseY: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  rotY: number,
  roofCol: THREE.Color,
  ridgeCol: THREE.Color,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, cx, baseY, cz, cos, sin);

  const hw = w * 0.5;
  const hd = d * 0.5;
  const flare = 1.3;
  const kickY = Math.min(1.45, h * 0.26);

  // 4-ring Song `举折` concave purlin profile (eave -> lower purlin -> upper purlin -> ridge)
  const rings: Array<Array<[number, number, number]>> = [
    [
      p(-hw * flare, kickY, hd * flare),
      p(hw * flare, kickY, hd * flare),
      p(hw * flare, kickY, -hd * flare),
      p(-hw * flare, kickY, -hd * flare),
    ],
    [
      p(-hw * 0.96, h * 0.22, hd * 0.96),
      p(hw * 0.96, h * 0.22, hd * 0.96),
      p(hw * 0.96, h * 0.22, -hd * 0.96),
      p(-hw * 0.96, h * 0.22, -hd * 0.96),
    ],
    [
      p(-hw * 0.68, h * 0.58, hd * 0.62),
      p(hw * 0.68, h * 0.58, hd * 0.62),
      p(hw * 0.68, h * 0.58, -hd * 0.62),
      p(-hw * 0.68, h * 0.58, -hd * 0.62),
    ],
  ];

  const ridgeHalfX = Math.max(0.65, (w - d * 0.65) * 0.5);
  const ridgeHalfZ = Math.max(0.28, (d - w * 0.65) * 0.5);
  const rTop =
    w >= d
      ? [
          p(-ridgeHalfX, h, 0.22),
          p(ridgeHalfX, h, 0.22),
          p(ridgeHalfX, h, -0.22),
          p(-ridgeHalfX, h, -0.22),
        ]
      : [
          p(-0.22, h, ridgeHalfZ),
          p(0.22, h, ridgeHalfZ),
          p(0.22, h, -ridgeHalfZ),
          p(-0.22, h, -ridgeHalfZ),
        ];
  rings.push(rTop);

  const uTile = Math.max(1.2, Math.max(w, d) / 5.5);
  for (let r = 0; r < rings.length - 1; r++) {
    const v0 = r * 0.52;
    const v1 = (r + 1) * 0.52;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      roofB.pushQuad(
        rings[r][i],
        rings[r][j],
        rings[r + 1][j],
        rings[r + 1][i],
        [0, v0],
        [uTile, v0],
        [uTile * 0.86, v1],
        [uTile * 0.14, v1],
        roofCol,
      );
    }
  }

  // Timber eaves soffit underneath
  woodB.pushQuad(
    rings[0][0],
    rings[0][3],
    rings[0][2],
    rings[0][1],
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 0],
    new THREE.Color('#7a2e25'),
  );

  // Main ridge (`正脊`) + slender dragon-tail `鸱吻` finials at both ridge ends!
  const ridgeLen = w >= d ? ridgeHalfX * 2 + 0.45 : ridgeHalfZ * 2 + 0.45;
  ridgeB.pushBox(
    cx,
    baseY + h - 0.06,
    cz,
    w >= d ? ridgeLen : 0.46,
    0.46,
    w >= d ? 0.46 : ridgeLen,
    rotY,
    ridgeCol,
    { skipBottom: true },
  );
  for (const sign of [-1, 1]) {
    const [fx, fy, fz] = w >= d
      ? p(sign * (ridgeHalfX + 0.16), h + 0.34, 0)
      : p(0, h + 0.34, sign * (ridgeHalfZ + 0.16));
    ridgeB.pushBox(
      fx,
      fy,
      fz,
      w >= d ? 0.36 : 0.22,
      0.86,
      w >= d ? 0.22 : 0.36,
      rotY,
      ridgeCol,
      { skipBottom: true },
    );
  }

  // Delicate corner `翼角` ridge finials
  for (let i = 0; i < 4; i++) {
    const a = rings[0][i];
    ridgeB.pushBox(a[0], a[1], a[2], 0.22, 0.32, 0.22, rotY, ridgeCol, { skipBottom: true });
  }
}

/** 3D Stepped `斗拱` Bracket Cantilever Band perched under gatehouse & corner-tower eaves. */
function appendTowerDougongBand(
  woodB: IndexedMeshBuilder,
  cx: number,
  baseY: number,
  cz: number,
  w: number,
  d: number,
  bandH: number,
  rotY: number,
  woodCol: THREE.Color,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const tealFrieze = new THREE.Color('#276e68');
  const goldCap = new THREE.Color('#e2b85c');
  // Narrow flush `额枋` + recessed teal `彩画` frieze (never swallows brackets!)
  woodB.pushBox(cx, baseY, cz, w * 1.01, bandH * 0.42, d * 1.01, rotY, woodCol, {
    skipBottom: true,
    skipTop: true,
  });
  woodB.pushBox(cx, baseY + bandH * 0.42, cz, w * 1.03, bandH * 0.58, d * 1.03, rotY, tealFrieze, {
    skipBottom: true,
    skipTop: true,
  });

  // Discrete projecting 3D `斗拱` corbel brackets protruding cleanly outside the frieze
  const colsX = Math.max(3, Math.min(7, Math.round(w / 3.4)));
  for (let i = 0; i < colsX; i++) {
    const lx = -w * 0.46 + (i / Math.max(1, colsX - 1)) * (w * 0.92);
    for (const side of [-1, 1]) {
      const [bx, , bz] = transformLocal(lx, 0, side * (d * 0.54 + 0.24), cx, 0, cz, cos, sin);
      woodB.pushBox(bx, baseY + bandH * 0.22, bz, 0.56, bandH * 0.72, 0.88, rotY, goldCap, {
        skipBottom: true,
        skipTop: true,
      });
    }
  }
}

function appendWallSegment(
  stoneB: IndexedMeshBuilder,
  seg: WallSegmentData,
  stoneCol: THREE.Color,
  crenCol: THREE.Color,
): void {
  const dx = seg.end.x - seg.start.x;
  const dz = seg.end.z - seg.start.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.5) return;

  const cx = (seg.start.x + seg.end.x) * 0.5;
  const cz = (seg.start.z + seg.end.z) * 0.5;
  const minY = Math.min(seg.start.y, seg.end.y) - 3.2;
  const topY = Math.max(seg.start.y, seg.end.y) + seg.height;
  const h = Math.max(3, topY - minY);
  const rotY = Math.atan2(dx, dz);

  // Authentic asymmetric batter (`外坡陡 outerBatter`, `内坡缓 innerBatter`)
  const topW = seg.topWidth ?? seg.width * 0.86;
  const outerB = seg.outerBatter ?? 0.16;
  const innerB = seg.innerBatter ?? 0.28;
  const topHalf = topW * 0.5;
  const botLeft = topHalf + seg.height * outerB;
  const botRight = topHalf + seg.height * innerB;

  appendAsymmetricBatteredWall(
    stoneB,
    cx,
    minY,
    cz,
    botLeft,
    botRight,
    topHalf,
    topHalf,
    len + 0.4,
    h,
    rotY,
    stoneCol,
  );

  // Outer 3D `垛口` crenellations + inner lower `女墙` parapet
  if (seg.hasCrenellations) {
    const merlonPitch = 4.2;
    const merlonLen = 2.4;
    const merlonH = 1.65;
    const merlonThick = 0.82;
    const count = Math.max(1, Math.floor(len / merlonPitch));
    const halfTopW = topHalf - merlonThick * 0.5;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);

    // Continuous low parapet sill on both rims
    for (const side of [-1, 1]) {
      const sx = cx + side * halfTopW * cos;
      const sz = cz - side * halfTopW * sin;
      stoneB.pushBox(sx, topY, sz, merlonThick, side < 0 ? 0.9 : 1.15, len, rotY, crenCol, {
        skipBottom: true,
      });
    }
    // Raised defensive merlons (`垛口`) along outer rim
    for (let i = 0; i < count; i++) {
      const lz = -len * 0.5 + (i + 0.5) * (len / count);
      const [mx, my, mz] = transformLocal(-halfTopW, topY + 0.86, lz, cx, 0, cz, cos, sin);
      stoneB.pushBox(mx, my, mz, merlonThick, merlonH, merlonLen, rotY, crenCol, {
        skipBottom: true,
      });
    }
  }
}

function appendBastion(
  stoneB: IndexedMeshBuilder,
  bastion: WallBastionData,
  stoneCol: THREE.Color,
  crenCol: THREE.Color,
): void {
  const baseY = bastion.y - 3.5;
  const h = bastion.height + 3.5;
  const hw = bastion.width * 0.5;
  appendAsymmetricBatteredWall(
    stoneB,
    bastion.x,
    baseY,
    bastion.z,
    hw * 1.14,
    hw * 1.14,
    hw * 0.94,
    hw * 0.94,
    bastion.depth,
    h,
    bastion.rotationY,
    stoneCol,
  );
  const topY = bastion.y + bastion.height;
  const cos = Math.cos(bastion.rotationY);
  const sin = Math.sin(bastion.rotationY);
  const corners: Array<[number, number]> = [
    [-hw * 0.82, bastion.depth * 0.42],
    [hw * 0.82, bastion.depth * 0.42],
    [hw * 0.82, -bastion.depth * 0.42],
    [-hw * 0.82, -bastion.depth * 0.42],
  ];
  for (const [lx, lz] of corners) {
    const [wx, wy, wz] = transformLocal(lx, topY, lz, bastion.x, 0, bastion.z, cos, sin);
    stoneB.pushBox(wx, wy, wz, 1.5, 1.75, 1.5, bastion.rotationY, crenCol, { skipBottom: true });
  }
}

/**
 * Monumental Arched City Gatehouse (`城门楼` / `箭楼`) with TRUE 6-segment semicircular
 * brick-arched vaulted tunnel (`拱券门洞`), 3D `斗拱` band, and curved `举折` double-eave roof!
 */
function appendGatehouse(
  stoneB: IndexedMeshBuilder,
  woodB: IndexedMeshBuilder,
  roofB: IndexedMeshBuilder,
  ridgeB: IndexedMeshBuilder,
  gate: GatehouseData,
  stoneCol: THREE.Color,
  woodCol: THREE.Color,
  roofCol: THREE.Color,
  ridgeCol: THREE.Color,
): void {
  const cos = Math.cos(gate.rotationY);
  const sin = Math.sin(gate.rotationY);
  const baseY = gate.y - 3.0;
  const wallBaseH = gate.height * 0.54;
  const archW = Math.min(gate.width * 0.44, Math.max(6.2, gate.archWidth));
  const archR = archW * 0.5;
  const archCrownH = Math.min(wallBaseH - 2.0, Math.max(5.5, gate.archHeight));
  const springH = Math.max(2.6, archCrownH - archR * 0.88);
  const pierW = Math.max(4.4, (gate.width - archW) * 0.5);
  const pierCenterX = (archW + pierW) * 0.5;

  // Left & Right battered fortress gate piers flanking the vaulted tunnel
  for (const side of [-1, 1]) {
    const [px, , pz] = transformLocal(side * pierCenterX, 0, 0, gate.x, 0, gate.z, cos, sin);
    appendAsymmetricBatteredWall(
      stoneB,
      px,
      baseY,
      pz,
      pierW * 0.56,
      pierW * 0.56,
      pierW * 0.48,
      pierW * 0.48,
      gate.depth,
      wallBaseH + 3.0,
      gate.rotationY,
      stoneCol,
    );
  }

  // 6-segment semicircular brick-arched barrel vault (`拱券门洞`) spanning over the road axis!
  const vaultSegs = 6;
  const deckTopY = gate.y + wallBaseH;
  const hd = gate.depth * 0.5;
  const p = (lx: number, ly: number, lz: number) =>
    transformLocal(lx, ly, lz, gate.x, gate.y, gate.z, cos, sin);
  const voussoirCol = stoneCol.clone().multiplyScalar(1.08);

  for (let i = 0; i < vaultSegs; i++) {
    const a0 = Math.PI - (i / vaultSegs) * Math.PI;
    const a1 = Math.PI - ((i + 1) / vaultSegs) * Math.PI;
    const x0 = Math.cos(a0) * archR;
    const y0 = springH + Math.sin(a0) * (archCrownH - springH);
    const x1 = Math.cos(a1) * archR;
    const y1 = springH + Math.sin(a1) * (archCrownH - springH);

    // Barrel vault ceiling underside connecting front & back tunnel mouths
    const f0 = p(x0, y0, hd);
    const f1 = p(x1, y1, hd);
    const b1 = p(x1, y1, -hd);
    const b0 = p(x0, y0, -hd);
    stoneB.pushQuad(f0, b0, b1, f1, [0, 0], [1, 0], [1, 1], [0, 1], voussoirCol);

    // Spandrel masonry above the arch curve up to `wallBaseH` on front (+Z) & back (-Z) facades
    const ft0 = p(x0, wallBaseH, hd);
    const ft1 = p(x1, wallBaseH, hd);
    const bt0 = p(x0, wallBaseH, -hd);
    const bt1 = p(x1, wallBaseH, -hd);
    stoneB.pushQuad(f0, f1, ft1, ft0, [0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5], stoneCol);
    stoneB.pushQuad(b1, b0, bt0, bt1, [0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5], stoneCol);
  }
  // Top deck cap above the vaulted tunnel
  stoneB.pushQuad(
    p(-archR, wallBaseH, hd),
    p(archR, wallBaseH, hd),
    p(archR, wallBaseH, -hd),
    p(-archR, wallBaseH, -hd),
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    stoneCol,
  );

  // Recessed open crimson gate doors tucked neatly against tunnel walls
  const doorCol = new THREE.Color('#7c241d');
  for (const side of [-1, 1]) {
    const [dx, , dz] = transformLocal(side * (archR - 0.25), 0, 0, gate.x, 0, gate.z, cos, sin);
    woodB.pushBox(dx, gate.y, dz, 0.35, springH, 3.2, gate.rotationY, doorCol, {
      skipBottom: true,
    });
  }

  // Vermilion 2-story watchtower hall (`城楼`) + 3D `斗拱` bands + curved `举折` double-eave roof!
  const hallW = gate.width * 0.72;
  const hallD = gate.depth * 0.68;
  const lowerHallH = gate.height * 0.22;
  const upperHallH = gate.height * 0.15;

  woodB.pushBox(gate.x, deckTopY, gate.z, hallW, lowerHallH, hallD, gate.rotationY, woodCol, {
    uW: Math.max(1.5, hallW / 8),
    uD: Math.max(1, hallD / 8),
    vH: 0.65,
    skipBottom: true,
  });
  appendTowerDougongBand(
    woodB,
    gate.x,
    deckTopY + lowerHallH - 0.35,
    gate.z,
    hallW,
    hallD,
    0.85,
    gate.rotationY,
    woodCol,
  );
  appendJuzheTowerRoof(
    roofB,
    woodB,
    ridgeB,
    gate.x,
    deckTopY + lowerHallH + 0.2,
    gate.z,
    hallW * 1.04,
    hallD * 1.04,
    lowerHallH * 0.58,
    gate.rotationY,
    roofCol,
    ridgeCol,
  );

  const upperY = deckTopY + lowerHallH + lowerHallH * 0.34;
  woodB.pushBox(
    gate.x,
    upperY,
    gate.z,
    hallW * 0.76,
    upperHallH,
    hallD * 0.76,
    gate.rotationY,
    woodCol,
    {
      uW: Math.max(1, (hallW * 0.76) / 8),
      uD: Math.max(1, (hallD * 0.76) / 8),
      vH: 0.5,
      skipBottom: true,
    },
  );
  appendTowerDougongBand(
    woodB,
    gate.x,
    upperY + upperHallH - 0.25,
    gate.z,
    hallW * 0.76,
    hallD * 0.76,
    0.72,
    gate.rotationY,
    woodCol,
  );
  appendJuzheTowerRoof(
    roofB,
    woodB,
    ridgeB,
    gate.x,
    upperY + upperHallH + 0.2,
    gate.z,
    hallW * 0.82,
    hallD * 0.82,
    gate.height * 0.22,
    gate.rotationY,
    roofCol,
    ridgeCol,
  );
}

/** Corner Watchtower (`角楼`) with Cruciform Hip-and-Gable (`十字脊歇山`) Double-Eave Roof! */
function appendCornerTower(
  stoneB: IndexedMeshBuilder,
  woodB: IndexedMeshBuilder,
  roofB: IndexedMeshBuilder,
  ridgeB: IndexedMeshBuilder,
  tower: CornerTowerData,
  stoneCol: THREE.Color,
  woodCol: THREE.Color,
  roofCol: THREE.Color,
  ridgeCol: THREE.Color,
): void {
  const baseY = tower.y - 3.5;
  const plinthH = tower.height * 0.52;
  const hw = tower.width * 0.5;

  appendAsymmetricBatteredWall(
    stoneB,
    tower.x,
    baseY,
    tower.z,
    hw * 1.16,
    hw * 1.16,
    hw * 0.96,
    hw * 0.96,
    tower.width,
    plinthH + 3.5,
    tower.rotationY,
    stoneCol,
  );

  const deckY = tower.y + plinthH;
  const w1 = tower.width * 0.68;
  const h1 = tower.height * 0.21;
  woodB.pushBox(tower.x, deckY, tower.z, w1, h1, w1, tower.rotationY, woodCol, {
    uW: 1.5,
    uD: 1.5,
    vH: 0.55,
    skipBottom: true,
  });
  appendTowerDougongBand(woodB, tower.x, deckY + h1 - 0.3, tower.z, w1, w1, 0.78, tower.rotationY, woodCol);
  appendJuzheTowerRoof(
    roofB,
    woodB,
    ridgeB,
    tower.x,
    deckY + h1 + 0.15,
    tower.z,
    w1 * 1.04,
    w1 * 1.04,
    h1 * 0.56,
    tower.rotationY,
    roofCol,
    ridgeCol,
  );

  const y2 = deckY + h1 + h1 * 0.32;
  const w2 = w1 * 0.72;
  const h2 = tower.height * 0.16;
  woodB.pushBox(tower.x, y2, tower.z, w2, h2, w2, tower.rotationY, woodCol, {
    uW: 1,
    uD: 1,
    vH: 0.5,
    skipBottom: true,
  });

  if (tower.roofStyle === 'cruciform_xieshan') {
    // Authentic `十字脊歇山角楼`: two orthogonal intersecting sweeping hip-gable wings!
    appendJuzheTowerRoof(
      roofB,
      woodB,
      ridgeB,
      tower.x,
      y2 + h2 - 0.1,
      tower.z,
      w2 * 1.18,
      w2 * 0.76,
      tower.height * 0.22,
      tower.rotationY,
      roofCol,
      ridgeCol,
    );
    appendJuzheTowerRoof(
      roofB,
      woodB,
      ridgeB,
      tower.x,
      y2 + h2 - 0.1,
      tower.z,
      w2 * 0.76,
      w2 * 1.18,
      tower.height * 0.22,
      tower.rotationY,
      roofCol,
      ridgeCol,
    );
  } else {
    appendJuzheTowerRoof(
      roofB,
      woodB,
      ridgeB,
      tower.x,
      y2 + h2 - 0.1,
      tower.z,
      w2 * 1.08,
      w2 * 1.08,
      tower.height * 0.22,
      tower.rotationY,
      roofCol,
      ridgeCol,
    );
  }
}

function appendBarbican(
  stoneB: IndexedMeshBuilder,
  woodB: IndexedMeshBuilder,
  roofB: IndexedMeshBuilder,
  ridgeB: IndexedMeshBuilder,
  barbican: BarbicanData,
  stoneCol: THREE.Color,
  crenCol: THREE.Color,
  woodCol: THREE.Color,
  roofCol: THREE.Color,
  ridgeCol: THREE.Color,
): void {
  for (const seg of barbican.wallSegments) {
    appendWallSegment(stoneB, seg, stoneCol, crenCol);
  }
  if (barbican.arrowTowerGate) {
    appendGatehouse(
      stoneB,
      woodB,
      roofB,
      ridgeB,
      barbican.arrowTowerGate,
      stoneCol,
      woodCol,
      roofCol,
      ridgeCol,
    );
  }
}

export function buildFortificationsGeometry(
  cityWalls?: CityWallData,
  lifangWalls?: ReadonlyArray<WallSegmentData>,
): FortificationsGeometries | null {
  const hasWalls = Boolean(cityWalls?.enabled);
  const hasLifang = Boolean(lifangWalls && lifangWalls.length > 0);
  if (!hasWalls && !hasLifang) return null;

  const stoneB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const woodB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const roofB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const ridgeB = new IndexedMeshBuilder({ withColor: true, withUv: false, explicitNormals: true });
  const lifangWallB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });
  const lifangRoofB = new IndexedMeshBuilder({ withColor: true, explicitNormals: true });

  const stoneCol = new THREE.Color('#c2c5ca');
  const crenCol = new THREE.Color('#cfd2d6');
  const woodCol = new THREE.Color('#e2c9bc');
  const roofCol = new THREE.Color('#c6cdd6');
  const ridgeCol = new THREE.Color('#dfb966');

  if (cityWalls?.enabled) {
    for (const seg of cityWalls.wallSegments) {
      appendWallSegment(stoneB, seg, stoneCol, crenCol);
    }
    for (const bastion of cityWalls.bastions) {
      appendBastion(stoneB, bastion, stoneCol, crenCol);
    }
    for (const gate of cityWalls.gatehouses) {
      appendGatehouse(stoneB, woodB, roofB, ridgeB, gate, stoneCol, woodCol, roofCol, ridgeCol);
    }
    for (const tower of cityWalls.cornerTowers) {
      appendCornerTower(stoneB, woodB, roofB, ridgeB, tower, stoneCol, woodCol, roofCol, ridgeCol);
    }
    for (const barbican of cityWalls.barbicans ?? []) {
      appendBarbican(
        stoneB,
        woodB,
        roofB,
        ridgeB,
        barbican,
        stoneCol,
        crenCol,
        woodCol,
        roofCol,
        ridgeCol,
      );
    }
  }

  // Interior `里坊坊墙` ward enclosure walls with dark-tile coping cap
  if (lifangWalls && lifangWalls.length > 0) {
    const lfWallCol = new THREE.Color('#c6c8cc');
    const lfCopingCol = new THREE.Color('#7f8792');
    for (const seg of lifangWalls) {
      const dx = seg.end.x - seg.start.x;
      const dz = seg.end.z - seg.start.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.8) continue;
      const cx = (seg.start.x + seg.end.x) * 0.5;
      const cz = (seg.start.z + seg.end.z) * 0.5;
      const baseY = Math.min(seg.start.y, seg.end.y) - 0.8;
      const topY = Math.max(seg.start.y, seg.end.y) + seg.height;
      const rotY = Math.atan2(dx, dz);
      lifangWallB.pushBox(cx, baseY, cz, seg.width, topY - baseY, len, rotY, lfWallCol, {
        uW: 0.4,
        uD: Math.max(1, len / 6),
        vH: Math.max(0.5, (topY - baseY) / 3),
        skipBottom: true,
        topCapTarget: lifangRoofB,
        topCol: lfCopingCol,
      });
    }
  }

  return {
    fortressStoneGeo: stoneB.finalize(),
    vermilionWoodGeo: woodB.finalize(),
    roofTileGeo: roofB.finalize(),
    ridgeTrimGeo: ridgeB.finalize(),
    lifangWallGeo: lifangWallB.finalize(),
    lifangRoofGeo: lifangRoofB.finalize(),
  };
}
