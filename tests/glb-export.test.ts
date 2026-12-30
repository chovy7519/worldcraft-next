import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WORLD_PRESETS } from '../src/core/schema/worldSpec';
import { sampleTerrainTriangleElevation } from '../src/core/schema/scene';
import { compileCity } from '../src/core/pcg/compile';
import { buildAllRoadsAndPlazas } from '../src/render/builders/roadsBuilder';
import { exportCityObjectToGlb } from '../src/render/exportGlb';
import { exportSceneToGlbBuffer } from '../src/core/export/buildHeadlessCity';

const GLB_MAGIC_GLTF = 0x46546c67; // "glTF" little-endian
const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON" little-endian

interface ParsedGlbJson {
  asset?: { version?: string };
  nodes?: Array<{ name?: string; mesh?: number; camera?: number }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{ attributes?: Record<string, number> }>;
  }>;
  cameras?: Array<{ name?: string; type?: string }>;
  images?: Array<{ mimeType?: string; bufferView?: number }>;
}

function parseGlbJsonChunk(buffer: ArrayBuffer): ParsedGlbJson {
  const view = new DataView(buffer);
  const chunk0Length = view.getUint32(12, true);
  const chunk0Type = view.getUint32(16, true);
  expect(chunk0Type).toBe(GLB_CHUNK_JSON);
  const jsonBytes = new Uint8Array(buffer, 20, chunk0Length);
  const jsonText = new TextDecoder('utf-8').decode(jsonBytes).trim();
  return JSON.parse(jsonText) as ParsedGlbJson;
}

describe('One-Click & Headless GLB Export (V3 Compact Indexed Pipeline + Embedded Cameras)', () => {
  it('produces valid binary glTF 2.0 with indexed InstancedMesh and excludes exportExclude helpers', async () => {
    const root = new THREE.Group();
    root.name = 'WorldCraftCity';

    const buildingGeo = new THREE.BoxGeometry(12, 24, 10);
    const buildingMat = new THREE.MeshStandardMaterial({
      color: '#d9d2c5',
      roughness: 0.7,
      metalness: 0.1,
    });
    const buildingMesh = new THREE.Mesh(buildingGeo, buildingMat);
    buildingMesh.name = 'TowerSampleMesh';
    buildingMesh.position.set(10, 12, -5);
    root.add(buildingMesh);

    const treeGeo = new THREE.IcosahedronGeometry(2.5, 0);
    const treeMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.85,
    });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, 3);
    trees.name = 'StreetscapeTrees';
    const dummy = new THREE.Object3D();
    const palette = [new THREE.Color('#4a7c45'), new THREE.Color('#5f9250'), new THREE.Color('#3b6a3b')];
    for (let i = 0; i < 3; i++) {
      dummy.position.set(i * 15, 3, i * -8);
      dummy.scale.setScalar(0.9 + i * 0.15);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      trees.setColorAt(i, palette[i]);
    }
    trees.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
    root.add(trees);

    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 2, 5000);
    cam.name = 'Cam_overview';
    cam.position.set(200, 150, 200);
    cam.lookAt(0, 0, 0);
    cam.userData.exportCamera = true;
    root.add(cam);

    const selectionHelper = new THREE.Mesh(
      new THREE.RingGeometry(8, 9, 24),
      new THREE.MeshBasicMaterial({ color: '#5ec8e5' }),
    );
    selectionHelper.name = 'SelectionRingHelper';
    selectionHelper.userData.exportExclude = true;
    root.add(selectionHelper);

    const helperGroup = new THREE.Group();
    helperGroup.name = 'SkyAndGizmos';
    helperGroup.userData.exportExclude = true;
    const skySphere = new THREE.Mesh(
      new THREE.SphereGeometry(500, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#87b8f0' }),
    );
    skySphere.name = 'ProceduralSkyDome';
    helperGroup.add(skySphere);
    root.add(helperGroup);

    const buffer = await exportCityObjectToGlb(root);

    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBeGreaterThan(128);

    const header = new DataView(buffer);
    expect(header.getUint32(0, true)).toBe(GLB_MAGIC_GLTF);
    expect(header.getUint32(4, true)).toBe(2);
    expect(header.getUint32(8, true)).toBe(buffer.byteLength);

    const gltf = parseGlbJsonChunk(buffer);
    expect(gltf.asset?.version).toBe('2.0');
    expect((gltf.cameras ?? []).length).toBe(1);

    const nodeNames = (gltf.nodes ?? []).map((n) => n.name ?? '');
    expect(nodeNames).toContain('TowerSampleMesh');
    expect(nodeNames).toContain('StreetscapeTrees');
    expect(nodeNames).toContain('Cam_overview');
    expect(nodeNames).not.toContain('SelectionRingHelper');
    expect(nodeNames).not.toContain('SkyAndGizmos');
    expect(nodeNames).not.toContain('ProceduralSkyDome');

    const treeNode = (gltf.nodes ?? []).find((n) => n.name === 'StreetscapeTrees');
    expect(treeNode?.mesh).toBeDefined();
    const treeMeshDef = gltf.meshes?.[treeNode!.mesh!];
    expect(treeMeshDef?.primitives?.[0]?.attributes?.COLOR_0).toBeDefined();

    buildingGeo.dispose();
    buildingMat.dispose();
    treeGeo.dispose();
    treeMat.dispose();
    selectionHelper.geometry.dispose();
    (selectionHelper.material as THREE.Material).dispose();
    skySphere.geometry.dispose();
    (skySphere.material as THREE.Material).dispose();
  });

  it('sanitizes degenerate/non-unit normals before GLTFExporter runs (zero normal warnings)', async () => {
    const root = new THREE.Group();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0, 4, 0, 0, 0, 0, 4], 3),
    );
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 3.5, 0, 0, 0.2, 0], 3),
    );
    const mat = new THREE.MeshStandardMaterial({ color: '#cccccc' });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'SliverMesh';
    root.add(mesh);

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const buffer = await exportCityObjectToGlb(root);
      expect(buffer.byteLength).toBeGreaterThan(64);
      expect(warnings.some((w) => w.includes('normalized normal'))).toBe(false);
    } finally {
      console.warn = origWarn;
      geo.dispose();
      mat.dispose();
    }
  });

  it('exports full modern_coastal_city (Chicago Loop) headlessly within budget (<= 12 MB, <= 185k tris, >= 4 cameras)', async () => {
    const scene = compileCity(WORLD_PRESETS.modern_coastal_city);

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const res = await exportSceneToGlbBuffer(scene);
      console.info(
        `[V3 GLB modern_coastal_city] ${(res.bytes / (1024 * 1024)).toFixed(2)} MB | ${res.triangles} tris | ${res.meshes} meshes | ${res.cameras} cameras`,
      );
      expect(res.bytes).toBeGreaterThan(200_000);
      expect(res.bytes).toBeLessThanOrEqual(12 * 1024 * 1024);
      expect(res.meshes).toBeGreaterThan(15);
      expect(res.triangles).toBeGreaterThan(10_000);
      expect(res.triangles).toBeLessThanOrEqual(185_000);
      expect(res.cameras).toBeGreaterThanOrEqual(4);

      const header = new DataView(res.buffer);
      expect(header.getUint32(0, true)).toBe(GLB_MAGIC_GLTF);
      expect(header.getUint32(4, true)).toBe(2);
      expect(header.getUint32(8, true)).toBe(res.bytes);

      const gltf = parseGlbJsonChunk(res.buffer);
      expect(gltf.asset?.version).toBe('2.0');
      expect((gltf.images ?? []).length).toBeGreaterThan(8);
      expect((gltf.cameras ?? []).length).toBeGreaterThanOrEqual(4);
      const nodeNames = (gltf.nodes ?? []).map((n) => n.name ?? '');
      expect(nodeNames).toContain('ChicagoBasculeTrusses');
      expect(nodeNames).toContain('ChicagoBridgehouses');
      expect(nodeNames).toContain('ChicagoRiverwalkDecks');
      expect(nodeNames).toContain('ChicagoElevatedRailSteel');
      expect(nodeNames).toContain('CTATransitStations');
      expect(nodeNames).toContain('GrantParkFountainStone');
      expect(warnings.some((w) => w.includes('normalized normal'))).toBe(false);
      expect(warnings.some((w) => w.includes('Merged metalnessMap'))).toBe(false);

      // Verify embedCameras: false omits cameras cleanly
      const noCam = await exportSceneToGlbBuffer(scene, { embedCameras: false });
      expect(noCam.cameras).toBe(0);
      const noCamGltf = parseGlbJsonChunk(noCam.buffer);
      expect((noCamGltf.cameras ?? []).length).toBe(0);
    } finally {
      console.warn = origWarn;
    }
  });

  it('exports full chinese_ancient_city headlessly within V3 budget (<= 16 MB, <= 240k tris, >= 4 cameras)', async () => {
    const scene = compileCity(WORLD_PRESETS.chinese_ancient_city);

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const res = await exportSceneToGlbBuffer(scene);
      console.info(
        `[V3 GLB chinese_ancient_city] ${(res.bytes / (1024 * 1024)).toFixed(2)} MB | ${res.triangles} tris | ${res.meshes} meshes | ${res.cameras} cameras`,
      );
      expect(res.bytes).toBeGreaterThan(200_000);
      expect(res.bytes).toBeLessThanOrEqual(16 * 1024 * 1024);
      expect(res.meshes).toBeGreaterThan(15);
      expect(res.triangles).toBeGreaterThan(20_000);
      expect(res.triangles).toBeLessThanOrEqual(240_000);
      expect(res.cameras).toBeGreaterThanOrEqual(4);

      const header = new DataView(res.buffer);
      expect(header.getUint32(0, true)).toBe(GLB_MAGIC_GLTF);
      expect(header.getUint32(4, true)).toBe(2);
      expect(header.getUint32(8, true)).toBe(res.bytes);

      const gltf = parseGlbJsonChunk(res.buffer);
      expect((gltf.cameras ?? []).length).toBeGreaterThanOrEqual(4);
      const nodeNames = (gltf.nodes ?? []).map((n) => n.name ?? '');
      expect(nodeNames).toContain('FortressWallsAndBastions');
      expect(nodeNames).toContain('FortressFlyingEaveRoofs');
      expect(nodeNames).toContain('LifangWardWalls');
      expect(nodeNames).toContain('StoneArchBridgeBodies');
      expect(warnings.some((w) => w.includes('normalized normal'))).toBe(false);
      expect(warnings.some((w) => w.includes('Merged metalnessMap'))).toBe(false);
    } finally {
      console.warn = origWarn;
    }
  });

  it('guarantees ZERO terrain-clipped road, sidewalk, marking, or hardscape triangles on both flagship cities', () => {
    const checkZeroClipping = (presetId: 'modern_coastal_city' | 'chinese_ancient_city') => {
      const scene = compileCity(WORLD_PRESETS[presetId]);
      const roads = buildAllRoadsAndPlazas(scene);
      const targets: Array<[string, THREE.BufferGeometry | null]> = [
        ['RoadsAsphalt', roads.asphaltGeo],
        ['RoadsStoneFlag', roads.stoneFlagGeo],
        ['RoadsCobble', roads.cobbleGeo],
        ['RoadsBoardwalk', roads.boardwalkGeo],
        ['RoadSidewalks', roads.sidewalkGeo],
        ['RoadBikeLanes', roads.bikeLaneGeo],
        ['RoadMarkingsWhite', roads.markingsWhiteGeo],
        ['RoadMarkingsYellow', roads.markingsYellowGeo],
        ['ParcelHardscapePaving', roads.hardscapeStoneGeo],
        ['ParcelHardscapeParking', roads.hardscapeAsphaltGeo],
      ];

      let totalCheckedDeckTris = 0;
      const failures: string[] = [];

      for (const [label, geo] of targets) {
        if (!geo) continue;
        const pos = geo.getAttribute('position');
        const idx = geo.getIndex();
        if (!pos || !idx) continue;

        let clippedTris = 0;
        let worstPen = 0;
        let worstInfo = '';

        for (let k = 0; k < idx.count; k += 3) {
          const ia = idx.getX(k);
          const ib = idx.getX(k + 1);
          const ic = idx.getX(k + 2);
          const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
          const bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib);
          const cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);

          // Skip vertical curb faces / retaining skirts (only inspect upward-facing surface decks!)
          const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
          const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
          const nx = e1y * e2z - e1z * e2y;
          const ny = e1z * e2x - e1x * e2z;
          const nz = e1x * e2y - e1y * e2x;
          const nlen = Math.hypot(nx, ny, nz);
          if (nlen < 1e-6 || Math.abs(ny) / nlen < 0.7) continue;

          totalCheckedDeckTris++;

          // Check all 3 vertices, 3 edge midpoints, and centroid against exact rendered terrain triangle plane
          const pts: Array<[number, number, number]> = [
            [ax, ay, az],
            [bx, by, bz],
            [cx, cy, cz],
            [(ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5],
            [(bx + cx) * 0.5, (by + cy) * 0.5, (bz + cz) * 0.5],
            [(cx + ax) * 0.5, (cy + ay) * 0.5, (cz + az) * 0.5],
            [(ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3],
          ];

          let triHit = false;
          for (const [px, py, pz] of pts) {
            const meshY = sampleTerrainTriangleElevation(scene.terrain, px, pz);
            const pen = meshY - py;
            if (pen > 0.01) {
              triHit = true;
              if (pen > worstPen) {
                worstPen = pen;
                worstInfo = `(${px.toFixed(1)}, z=${pz.toFixed(1)}) y=${py.toFixed(2)} < meshY=${meshY.toFixed(2)}`;
              }
            }
          }
          if (triHit) clippedTris++;
        }

        if (clippedTris > 0) {
          failures.push(`${presetId}:${label} clipped=${clippedTris} worst=${worstPen.toFixed(3)}m @ ${worstInfo}`);
        }
        geo.dispose();
      }

      roads.viaductStructGeo?.dispose();
      roads.lRailSteelGeo?.dispose();
      roads.lStationCanopyGeo?.dispose();
      roads.lStationGlowGeo?.dispose();
      roads.medianGreenGeo?.dispose();
      roads.hardscapeHedgeGeo?.dispose();
      for (const pm of roads.plazaMeshes) pm.geo.dispose();

      console.info(`[Zero-Clip Audit ${presetId}] checked ${totalCheckedDeckTris} deck tris -> ${failures.length === 0 ? '0 clipped' : failures.join('; ')}`);
      expect(totalCheckedDeckTris).toBeGreaterThan(500);
      expect(failures).toEqual([]);
    };

    checkZeroClipping('modern_coastal_city');
    checkZeroClipping('chinese_ancient_city');
  });

  it('keeps Chicago Loop Elevated "L" steel portal bents strictly clear of every street intersection', () => {
    const scene = compileCity(WORLD_PRESETS.modern_coastal_city);
    const roads = buildAllRoadsAndPlazas(scene);
    try {
      expect(roads.lRailSteelGeo).not.toBeNull();
      const pos = roads.lRailSteelGeo!.getAttribute('position');
      const idx = roads.lRailSteelGeo!.getIndex();
      expect(pos).toBeDefined();
      expect(idx).toBeDefined();

      // Open-web Warren truss + vertical web stiffeners + portal knee-braces should have rich riveted detail
      const lRailTris = idx!.count / 3;
      expect(lRailTris).toBeGreaterThan(7500);

      let groundColumnVerts = 0;
      const violations: string[] = [];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        // Column bases descend slightly below ground elevation (~7.5m), well below elevated deck (~13.5m)
        const gY = sampleTerrainTriangleElevation(scene.terrain, x, z);
        if (y < gY + 1.5) {
          groundColumnVerts++;
          for (const ix of scene.intersections) {
            const dist = Math.hypot(x - ix.x, z - ix.z);
            if (dist < ix.radius + 2.2) {
              violations.push(
                `col(${x.toFixed(1)},${z.toFixed(1)}) dist=${dist.toFixed(1)}m < ix(${ix.x.toFixed(0)},${ix.z.toFixed(0)}) r+2.2=${(ix.radius + 2.2).toFixed(1)}m`,
              );
              break;
            }
          }
        }
      }
      // At least 14 portal bents (28 curb H-columns * 8 base verts = 224 ground verts) around the 616m Loop
      console.info(
        `[Chicago L Bent Audit] tris=${lRailTris} | groundColVerts=${groundColumnVerts} (~${Math.round(groundColumnVerts / 16)} bents) | ixViolations=${violations.length}`,
      );
      expect(groundColumnVerts).toBeGreaterThanOrEqual(224);
      expect(violations).toEqual([]);
    } finally {
      roads.asphaltGeo?.dispose();
      roads.stoneFlagGeo?.dispose();
      roads.cobbleGeo?.dispose();
      roads.boardwalkGeo?.dispose();
      roads.sidewalkGeo?.dispose();
      roads.viaductStructGeo?.dispose();
      roads.lRailSteelGeo?.dispose();
      roads.lStationCanopyGeo?.dispose();
      roads.lStationGlowGeo?.dispose();
      roads.medianGreenGeo?.dispose();
      roads.bikeLaneGeo?.dispose();
      roads.markingsWhiteGeo?.dispose();
      roads.markingsYellowGeo?.dispose();
      roads.hardscapeStoneGeo?.dispose();
      roads.hardscapeAsphaltGeo?.dispose();
      roads.hardscapeHedgeGeo?.dispose();
      for (const pm of roads.plazaMeshes) pm.geo.dispose();
    }
  });
});
