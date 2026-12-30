/**
 * Pure Three.js Indexed Template Geometries & Instance Population for ALL 12 `StreetPropKind`s:
 * `tree_broadleaf`, `tree_pine`, `palm_tree`, `willow_tree`, `lamp`, `ancient_lantern`,
 * `traffic_signal`, `dock_boat`, `paifang`, `bollard`, `bench`, `railing`.
 *
 * Uses compact **indexed** multi-part sculpted templates (~24–72 verts each!) so both
 * GPU rendering AND binary GLB exports remain ultra-fast and compact even at 1,200+ props!
 */
import * as THREE from 'three';
import { hash32 } from '../../core/rng';
import type { StreetProp, StreetPropKind } from '../../core/schema/scene';
import { sanitizeNormals } from './geomUtil';

export interface StreetscapeTemplates {
  broadleafTrunk: THREE.BufferGeometry;
  broadleafCrown: THREE.BufferGeometry;
  pineTrunk: THREE.BufferGeometry;
  pineCrown: THREE.BufferGeometry;
  palmTrunk: THREE.BufferGeometry;
  palmFronds: THREE.BufferGeometry;
  willowTrunk: THREE.BufferGeometry;
  willowCanopy: THREE.BufferGeometry;
  lampPost: THREE.BufferGeometry;
  lampLantern: THREE.BufferGeometry;
  ancientLanternPost: THREE.BufferGeometry;
  ancientLanternGlow: THREE.BufferGeometry;
  trafficSignalPole: THREE.BufferGeometry;
  trafficSignalLights: THREE.BufferGeometry;
  boatHull: THREE.BufferGeometry;
  boatCabin: THREE.BufferGeometry;
  paifangWood: THREE.BufferGeometry;
  paifangRoof: THREE.BufferGeometry;
  bollard: THREE.BufferGeometry;
  bench: THREE.BufferGeometry;
  railing: THREE.BufferGeometry;
  treeGrate: THREE.BufferGeometry;
  busShelterFrame: THREE.BufferGeometry;
  busShelterGlass: THREE.BufferGeometry;
  roadSignPost: THREE.BufferGeometry;
  roadSignBoard: THREE.BufferGeometry;
  highwayGantryFrame: THREE.BufferGeometry;
  highwayGantrySign: THREE.BufferGeometry;
  dispose: () => void;
}

/** Merges multiple indexed BufferGeometries into ONE compact indexed BufferGeometry! */
function mergeIndexed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;

  const prepared = parts.map((src) => {
    const g = src.clone();
    if (!g.index) {
      const count = g.getAttribute('position').count;
      const idx = new Uint16Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    totalVerts += g.getAttribute('position').count;
    totalIndices += g.index!.count;
    return g;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of prepared) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const idx = g.index!;
    for (let i = 0; i < pos.count; i++) {
      const p3 = (vOff + i) * 3;
      positions[p3] = pos.getX(i);
      positions[p3 + 1] = pos.getY(i);
      positions[p3 + 2] = pos.getZ(i);
      normals[p3] = norm.getX(i);
      normals[p3 + 1] = norm.getY(i);
      normals[p3 + 2] = norm.getZ(i);
    }
    for (let k = 0; k < idx.count; k++) {
      indices[iOff + k] = idx.getX(k) + vOff;
    }
    vOff += pos.count;
    iOff += idx.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  sanitizeNormals(out);
  out.computeBoundingSphere();
  return out;
}

/** 2-lobe sculpted organic broadleaf tree canopy (lean indexed SphereGeometry -> compact GLB!). */
function buildBroadleafCrown(): THREE.BufferGeometry {
  const main = new THREE.SphereGeometry(1.85, 5, 3);
  main.scale(1.12, 0.88, 1.08);
  main.translate(0, 3.65, 0);

  const lobeA = new THREE.SphereGeometry(1.25, 4, 3);
  lobeA.scale(1.02, 0.88, 0.98);
  lobeA.translate(0.86, 3.18, 0.48);

  const merged = mergeIndexed([main, lobeA]);
  main.dispose();
  lobeA.dispose();
  return merged;
}

/** 2-tier sculpted faceted cypress/pine canopy (compact open-ended indexed cones). */
function buildPineCrown(): THREE.BufferGeometry {
  const t1 = new THREE.ConeGeometry(1.55, 2.35, 5, 1, true);
  t1.translate(0, 2.55, 0);

  const t2 = new THREE.ConeGeometry(1.1, 2.25, 5, 1, true);
  t2.rotateY(0.6);
  t2.translate(0, 4.05, 0);

  const merged = mergeIndexed([t1, t2]);
  t1.dispose();
  t2.dispose();
  return merged;
}

/** Curved coastal palm trunk (3 gracefully angled open-ended segments). */
function buildPalmTrunk(): THREE.BufferGeometry {
  const s1 = new THREE.CylinderGeometry(0.22, 0.32, 2.3, 5, 1, true);
  s1.rotateZ(0.08);
  s1.translate(0.08, 1.1, 0);

  const s2 = new THREE.CylinderGeometry(0.17, 0.22, 2.4, 5, 1, true);
  s2.rotateZ(0.16);
  s2.translate(0.36, 3.3, 0);

  const s3 = new THREE.CylinderGeometry(0.13, 0.17, 2.2, 5, 1, true);
  s3.rotateZ(0.22);
  s3.translate(0.78, 5.4, 0);

  const merged = mergeIndexed([s1, s2, s3]);
  s1.dispose();
  s2.dispose();
  s3.dispose();
  return merged;
}

/** 7 radiating arched coastal palm fronds crowning the trunk top. */
function buildPalmFronds(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const count = 7;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2;
    const inner = new THREE.BoxGeometry(0.45, 0.1, 1.65);
    inner.rotateX(-0.22);
    inner.translate(0, 0.25, 0.8);
    inner.rotateY(ang);
    inner.translate(1.02, 6.38, 0);

    const outer = new THREE.ConeGeometry(0.36, 1.7, 3);
    outer.rotateX(Math.PI * 0.5 + 0.45);
    outer.translate(0, -0.05, 2.15);
    outer.rotateY(ang);
    outer.translate(1.02, 6.38, 0);

    fronds.push(inner, outer);
  }
  const merged = mergeIndexed(fronds);
  fronds.forEach((f) => f.dispose());
  return merged;
}

/** Graceful leaning weeping-willow trunk for ancient canals & moats. */
function buildWillowTrunk(): THREE.BufferGeometry {
  const t1 = new THREE.CylinderGeometry(0.2, 0.34, 2.5, 5, 1, true);
  t1.rotateZ(-0.14);
  t1.translate(-0.15, 1.2, 0);
  const t2 = new THREE.CylinderGeometry(0.14, 0.2, 1.7, 5, 1, true);
  t2.rotateZ(-0.24);
  t2.translate(-0.48, 3.05, 0);
  const merged = mergeIndexed([t1, t2]);
  t1.dispose();
  t2.dispose();
  return merged;
}

/** Cascading multi-lobe drooping weeping-willow foliage drapes (compact indexed). */
function buildWillowCanopy(): THREE.BufferGeometry {
  const crown = new THREE.SphereGeometry(1.92, 5, 3);
  crown.scale(1.18, 0.96, 1.18);
  crown.translate(-0.45, 4.05, 0);

  const drapeA = new THREE.SphereGeometry(1.22, 4, 3);
  drapeA.scale(0.88, 1.55, 0.88);
  drapeA.translate(0.55, 2.85, 0.48);

  const merged = mergeIndexed([crown, drapeA]);
  crown.dispose();
  drapeA.dispose();
  return merged;
}

function buildLampPost(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(0.13, 0.19, 0.65, 4, 1, true);
  base.translate(0, 0.325, 0);
  const pole = new THREE.CylinderGeometry(0.06, 0.1, 4.6, 4, 1, true);
  pole.translate(0, 2.6, 0);
  const arm = new THREE.BoxGeometry(0.09, 0.09, 0.86);
  arm.translate(0, 4.82, 0.38);
  const merged = mergeIndexed([base, pole, arm]);
  base.dispose();
  pole.dispose();
  arm.dispose();
  return merged;
}

function buildAncientLanternPost(): THREE.BufferGeometry {
  const plinth = new THREE.BoxGeometry(0.45, 0.5, 0.45);
  plinth.translate(0, 0.25, 0);
  const pole = new THREE.CylinderGeometry(0.09, 0.12, 3.9, 4, 1, true);
  pole.translate(0, 2.4, 0);
  const bracket = new THREE.BoxGeometry(0.1, 0.12, 0.95);
  bracket.translate(0, 4.18, 0.38);
  const cap = new THREE.ConeGeometry(0.42, 0.26, 4, 1, true);
  cap.rotateY(Math.PI * 0.25);
  cap.translate(0, 4.02, 0.72);
  const merged = mergeIndexed([plinth, pole, bracket, cap]);
  plinth.dispose();
  pole.dispose();
  bracket.dispose();
  cap.dispose();
  return merged;
}

function buildTrafficSignalPole(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.11, 0.16, 5.8, 4, 1, true);
  pole.translate(0, 2.9, 0);
  const arm = new THREE.BoxGeometry(0.14, 0.16, 3.4);
  arm.translate(0, 5.55, 1.6);
  const housing = new THREE.BoxGeometry(0.42, 0.95, 0.38);
  housing.translate(0, 5.35, 2.65);
  const merged = mergeIndexed([pole, arm, housing]);
  pole.dispose();
  arm.dispose();
  housing.dispose();
  return merged;
}

function buildBoatHull(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(2.4, 0.78, 5.6);
  body.translate(0, 0.32, 0);
  const bow = new THREE.ConeGeometry(1.38, 2.3, 4);
  bow.rotateY(Math.PI * 0.25);
  bow.rotateX(Math.PI * 0.5);
  bow.scale(1.22, 0.56, 1.0);
  bow.translate(0, 0.34, 3.9);
  const merged = mergeIndexed([body, bow]);
  body.dispose();
  bow.dispose();
  return merged;
}

function buildBoatCabin(): THREE.BufferGeometry {
  const cabin = new THREE.BoxGeometry(1.75, 0.85, 2.75);
  cabin.translate(0, 1.08, -0.35);
  const bridge = new THREE.BoxGeometry(1.3, 0.45, 1.35);
  bridge.translate(0, 1.72, -0.55);
  const merged = mergeIndexed([cabin, bridge]);
  cabin.dispose();
  bridge.dispose();
  return merged;
}

function buildPaifangWood(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const xs = [-3.6, -1.35, 1.35, 3.6];
  for (let i = 0; i < xs.length; i++) {
    const h = i === 1 || i === 2 ? 6.8 : 5.4;
    const col = new THREE.BoxGeometry(0.42, h, 0.42);
    col.translate(xs[i], h * 0.5, 0);
    parts.push(col);
  }
  const beam1 = new THREE.BoxGeometry(7.8, 0.55, 0.48);
  beam1.translate(0, 4.9, 0);
  const beam2 = new THREE.BoxGeometry(3.4, 0.65, 0.54);
  beam2.translate(0, 6.2, 0);
  parts.push(beam1, beam2);
  const merged = mergeIndexed(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildPaifangRoof(): THREE.BufferGeometry {
  const center = new THREE.ConeGeometry(2.5, 1.35, 4);
  center.rotateY(Math.PI * 0.25);
  center.scale(1.18, 1.0, 0.52);
  center.translate(0, 7.25, 0);

  const left = new THREE.ConeGeometry(1.7, 1.0, 4);
  left.rotateY(Math.PI * 0.25);
  left.scale(1.1, 1.0, 0.52);
  left.translate(-2.55, 5.75, 0);

  const right = new THREE.ConeGeometry(1.7, 1.0, 4);
  right.rotateY(Math.PI * 0.25);
  right.scale(1.1, 1.0, 0.52);
  right.translate(2.55, 5.75, 0);

  const merged = mergeIndexed([center, left, right]);
  center.dispose();
  left.dispose();
  right.dispose();
  return merged;
}

function buildBench(): THREE.BufferGeometry {
  const seat = new THREE.BoxGeometry(1.85, 0.12, 0.54);
  seat.translate(0, 0.48, 0);
  const back = new THREE.BoxGeometry(1.85, 0.4, 0.09);
  back.rotateX(-0.18);
  back.translate(0, 0.78, -0.24);
  const legL = new THREE.BoxGeometry(0.11, 0.46, 0.48);
  legL.translate(-0.74, 0.23, 0);
  const legR = new THREE.BoxGeometry(0.11, 0.46, 0.48);
  legR.translate(0.74, 0.23, 0);
  const merged = mergeIndexed([seat, back, legL, legR]);
  seat.dispose();
  back.dispose();
  legL.dispose();
  legR.dispose();
  return merged;
}

function buildRailing(): THREE.BufferGeometry {
  const postL = new THREE.BoxGeometry(0.1, 1.05, 0.1);
  postL.translate(-1.2, 0.525, 0);
  const postR = new THREE.BoxGeometry(0.1, 1.05, 0.1);
  postR.translate(1.2, 0.525, 0);
  const topRail = new THREE.BoxGeometry(2.5, 0.09, 0.12);
  topRail.translate(0, 1.02, 0);
  const midRail = new THREE.BoxGeometry(2.5, 0.06, 0.08);
  midRail.translate(0, 0.58, 0);
  const merged = mergeIndexed([postL, postR, topRail, midRail]);
  postL.dispose();
  postR.dispose();
  topRail.dispose();
  midRail.dispose();
  return merged;
}

function buildTreeGrate(): THREE.BufferGeometry {
  const rimN = new THREE.BoxGeometry(1.5, 0.12, 0.24);
  rimN.translate(0, 0.06, 0.63);
  const rimS = new THREE.BoxGeometry(1.5, 0.12, 0.24);
  rimS.translate(0, 0.06, -0.63);
  const rimE = new THREE.BoxGeometry(0.24, 0.12, 1.02);
  rimE.translate(0.63, 0.06, 0);
  const rimW = new THREE.BoxGeometry(0.24, 0.12, 1.02);
  rimW.translate(-0.63, 0.06, 0);
  const merged = mergeIndexed([rimN, rimS, rimE, rimW]);
  rimN.dispose();
  rimS.dispose();
  rimE.dispose();
  rimW.dispose();
  return merged;
}

function buildBusShelterFrame(): THREE.BufferGeometry {
  const p1 = new THREE.BoxGeometry(0.14, 2.55, 0.14);
  p1.translate(-1.8, 1.275, -0.55);
  const p2 = new THREE.BoxGeometry(0.14, 2.55, 0.14);
  p2.translate(1.8, 1.275, -0.55);
  const roof = new THREE.BoxGeometry(4.1, 0.14, 1.75);
  roof.translate(0, 2.6, 0.1);
  const bench = new THREE.BoxGeometry(2.6, 0.12, 0.48);
  bench.translate(0, 0.5, -0.25);
  const merged = mergeIndexed([p1, p2, roof, bench]);
  p1.dispose();
  p2.dispose();
  roof.dispose();
  bench.dispose();
  return merged;
}

function buildBusShelterGlass(): THREE.BufferGeometry {
  const back = new THREE.BoxGeometry(3.45, 2.25, 0.08);
  back.translate(0, 1.35, -0.55);
  return back;
}

function buildRoadSignPost(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.06, 0.08, 3.2, 5, 1, true);
  pole.translate(0, 1.6, 0);
  return pole;
}

function buildRoadSignBoard(): THREE.BufferGeometry {
  const blade = new THREE.BoxGeometry(1.15, 0.55, 0.08);
  blade.translate(0, 2.95, 0.06);
  return blade;
}

function buildHighwayGantryFrame(): THREE.BufferGeometry {
  const legL = new THREE.BoxGeometry(0.45, 7.6, 0.45);
  legL.translate(-6.2, 3.8, 0);
  const legR = new THREE.BoxGeometry(0.45, 7.6, 0.45);
  legR.translate(6.2, 3.8, 0);
  const truss = new THREE.BoxGeometry(13.0, 0.65, 0.55);
  truss.translate(0, 7.2, 0);
  const merged = mergeIndexed([legL, legR, truss]);
  legL.dispose();
  legR.dispose();
  truss.dispose();
  return merged;
}

function buildHighwayGantrySign(): THREE.BufferGeometry {
  const board = new THREE.BoxGeometry(6.4, 1.65, 0.14);
  board.translate(0, 7.25, 0.36);
  return board;
}

export function createStreetscapeTemplates(): StreetscapeTemplates {
  const broadleafTrunk = new THREE.CylinderGeometry(0.14, 0.28, 2.8, 5, 1, true);
  broadleafTrunk.translate(0, 1.4, 0);

  const pineTrunk = new THREE.CylinderGeometry(0.11, 0.24, 2.2, 5, 1, true);
  pineTrunk.translate(0, 1.1, 0);

  const lampLantern = new THREE.SphereGeometry(0.22, 5, 3);
  lampLantern.translate(0, 4.58, 0.78);

  const ancientLanternGlow = new THREE.SphereGeometry(0.32, 5, 3);
  ancientLanternGlow.scale(0.92, 1.28, 0.92);
  ancientLanternGlow.translate(0, 3.62, 0.72);

  const trafficSignalLights = new THREE.BoxGeometry(0.36, 0.72, 0.14);
  trafficSignalLights.translate(0, 5.35, 2.88);

  const bollard = new THREE.CylinderGeometry(0.15, 0.19, 0.95, 6);
  bollard.translate(0, 0.475, 0);

  const templates: StreetscapeTemplates = {
    broadleafTrunk,
    broadleafCrown: buildBroadleafCrown(),
    pineTrunk,
    pineCrown: buildPineCrown(),
    palmTrunk: buildPalmTrunk(),
    palmFronds: buildPalmFronds(),
    willowTrunk: buildWillowTrunk(),
    willowCanopy: buildWillowCanopy(),
    lampPost: buildLampPost(),
    lampLantern,
    ancientLanternPost: buildAncientLanternPost(),
    ancientLanternGlow,
    trafficSignalPole: buildTrafficSignalPole(),
    trafficSignalLights,
    boatHull: buildBoatHull(),
    boatCabin: buildBoatCabin(),
    paifangWood: buildPaifangWood(),
    paifangRoof: buildPaifangRoof(),
    bollard,
    bench: buildBench(),
    railing: buildRailing(),
    treeGrate: buildTreeGrate(),
    busShelterFrame: buildBusShelterFrame(),
    busShelterGlass: buildBusShelterGlass(),
    roadSignPost: buildRoadSignPost(),
    roadSignBoard: buildRoadSignBoard(),
    highwayGantryFrame: buildHighwayGantryFrame(),
    highwayGantrySign: buildHighwayGantrySign(),
    dispose() {
      broadleafTrunk.dispose();
      templates.broadleafCrown.dispose();
      pineTrunk.dispose();
      templates.pineCrown.dispose();
      templates.palmTrunk.dispose();
      templates.palmFronds.dispose();
      templates.willowTrunk.dispose();
      templates.willowCanopy.dispose();
      templates.lampPost.dispose();
      lampLantern.dispose();
      templates.ancientLanternPost.dispose();
      ancientLanternGlow.dispose();
      templates.trafficSignalPole.dispose();
      trafficSignalLights.dispose();
      templates.boatHull.dispose();
      templates.boatCabin.dispose();
      templates.paifangWood.dispose();
      templates.paifangRoof.dispose();
      bollard.dispose();
      templates.bench.dispose();
      templates.railing.dispose();
      templates.treeGrate.dispose();
      templates.busShelterFrame.dispose();
      templates.busShelterGlass.dispose();
      templates.roadSignPost.dispose();
      templates.roadSignBoard.dispose();
      templates.highwayGantryFrame.dispose();
      templates.highwayGantrySign.dispose();
    },
  };
  return templates;
}

export const PROP_PALETTES = {
  broadleaf: ['#4b7e42', '#5b904c', '#699c52', '#44713e', '#759c4d', '#50854a'],
  pine: ['#2d563f', '#356347', '#274c39', '#3d6b4c'],
  palm: ['#558c44', '#639b4c', '#4c803d', '#6fa450'],
  willow: ['#5d994e', '#6ca859', '#528e49', '#77b261'],
  boat: ['#f3f5f8', '#e6edf4', '#f2e8da', '#dce6f0'],
} as const;

export function groupStreetProps(
  props: ReadonlyArray<StreetProp>,
): Record<StreetPropKind, StreetProp[]> {
  const map: Record<StreetPropKind, StreetProp[]> = {
    tree_broadleaf: [],
    tree_pine: [],
    palm_tree: [],
    willow_tree: [],
    lamp: [],
    ancient_lantern: [],
    traffic_signal: [],
    dock_boat: [],
    paifang: [],
    bollard: [],
    bench: [],
    railing: [],
    tree_grate: [],
    bus_shelter: [],
    road_sign: [],
    highway_gantry: [],
  };
  for (const p of props) {
    map[p.kind]?.push(p);
  }
  return map;
}

export function populateInstancedProps(
  mesh: THREE.InstancedMesh | null,
  items: ReadonlyArray<StreetProp>,
  seed: number,
  palette?: ReadonlyArray<string>,
): void {
  if (!mesh || items.length === 0) return;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  for (let i = 0; i < items.length; i++) {
    const prop = items[i];
    dummy.position.set(prop.position.x, prop.position.y, prop.position.z);
    dummy.rotation.set(0, prop.rotationY, 0);
    const s = Math.max(0.4, prop.scale || 1);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);

    if (palette && palette.length > 0) {
      const h = hash32([seed, 'propcol2', prop.id, i]);
      const baseHex = prop.color ?? palette[h % palette.length];
      col.set(baseHex);
      const jitter = ((h >>> 8) % 100) / 100 - 0.5;
      col.offsetHSL(jitter * 0.03, jitter * 0.07, jitter * 0.06);
      mesh.setColorAt(i, col);
    }
  }

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}
