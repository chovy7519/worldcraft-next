import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORLD_SPEC,
  WORLD_PRESETS,
  type WorldSpec,
} from '../src/core/schema/worldSpec';
import { compileCity } from '../src/core/pcg/compile';
import { sampleTerrainTriangleElevation } from '../src/core/schema/scene';
import { sampleRiverDistance } from '../src/core/pcg/terrain';
import { pointInPolygon } from '../src/core/geom/polygon';
import {
  generateBuildings,
  generateParcels,
  generateRoads,
  generateTerrain,
  gradeTerrainForRoads,
  validateCityScene,
} from '../src/core/pcg';

describe('2.5D Frontier PCG Urban Core (V2) — Flagship Archetypes, Erosion, CS2 Roads & Invariants', () => {
  it('compiles all 5 curated WORLD_PRESETS cleanly with zero validation errors and hydraulic erosion data', () => {
    for (const [presetName, spec] of Object.entries(WORLD_PRESETS)) {
      const scene = compileCity(spec, { strictValidation: true });

      expect(
        scene.validation.ok,
        `preset "${presetName}" failed strict validation: ${JSON.stringify(scene.validation.issues)}`,
      ).toBe(true);
      expect(scene.validation.errorCount).toBe(0);
      expect(scene.cameraPresets.length).toBe(4);
      expect(scene.parcelHardscapes.length).toBeGreaterThan(20);

      // 97x97 (fortified flat basin) or 105x105 (open coastal/mountain) eroded terrain
      const expectedRes = spec.geography.fortifications?.enabled ? 97 : 105;
      expect(scene.terrain.resolution).toBe(expectedRes);
      expect(scene.terrain.moisture.length).toBe(expectedRes * expectedRes);
      expect(scene.terrain.sediment.length).toBe(expectedRes * expectedRes);
      expect(Math.max(...scene.terrain.moisture)).toBeGreaterThan(0.5);
      expect(Math.max(...scene.terrain.sediment)).toBeGreaterThan(0.3);
      expect(scene.terrain.maxElevation - scene.terrain.minElevation).toBeGreaterThan(8);

      // Non-trivial urban output & stepped plinth grounding
      expect(scene.roadEdges.length).toBeGreaterThan(40);
      expect(scene.blocks.length).toBeGreaterThan(10);
      expect(scene.parcels.length).toBeGreaterThan(30);
      expect(scene.buildings.length).toBeGreaterThan(60);
      expect(scene.props.length).toBeGreaterThan(150);

      for (const b of scene.buildings) {
        expect(b.plinthBands.length).toBe(3);
        expect(b.parts.length).toBeGreaterThanOrEqual(2);
      }

      // Interactive speed budget (4500 ms ceiling tolerates 8-worker parallel Vitest CPU contention; solo compile < 800 ms)
      expect(scene.metrics.totalMs).toBeLessThan(4500);
    }
  });

  it('Flagship 1 — modern_coastal_city (芝加哥卢普区 · 滨水城): flat Lake Michigan plain, Chicago River Y-confluence & Riverwalks, 13 bascule bridges, Elevated "L" Loop & grounded Chicago architecture', () => {
    expect(DEFAULT_WORLD_SPEC.name).toBe('芝加哥卢普区 · 滨水城');
    expect(DEFAULT_WORLD_SPEC.atmosphere).toBe('day');
    expect(DEFAULT_WORLD_SPEC.geography.cityLayoutMode).toBe('chicago_loop');

    const scene = compileCity(DEFAULT_WORLD_SPEC, { strictValidation: true });
    expect(scene.validation.ok).toBe(true);

    // Flat glacial Lake Michigan plain (zero fake mountains behind downtown!) + dramatic 3.1m river canyon drop
    expect(scene.terrain.maxElevation).toBeLessThan(9.5);
    expect(scene.terrain.maxElevation - scene.terrain.minElevation).toBeGreaterThan(8.0);

    // Lake Michigan east shoreline, continuous granite seawall, Oak St beach, and 4 Monroe Harbor yacht piers
    expect(scene.coast?.enabled).toBe(true);
    expect(scene.coast!.waterPolygon.length).toBeGreaterThan(30);
    expect(scene.coast!.beachStrip.length).toBeGreaterThanOrEqual(1);
    expect(scene.coast!.seawallPolylines.length).toBeGreaterThanOrEqual(2);
    expect(scene.coast!.piers.length).toBeGreaterThanOrEqual(4);
    expect(scene.coast!.piers.every((p) => p.berths.length >= 4)).toBe(true);

    // Chicago River Y-Confluence (Main + South + North Branch) + stepped limestone Riverwalks + Buckingham Fountain
    expect(scene.river.enabled).toBe(true);
    expect(scene.river.width).toBeGreaterThanOrEqual(40);
    expect(scene.river.branches?.length).toBe(1);
    expect(scene.riverwalks?.length).toBeGreaterThanOrEqual(4);
    expect(scene.riverwalks!.every((rw) => rw.hasRailings && rw.elevation > scene.terrain.waterLevel)).toBe(true);
    expect(scene.fountains?.length).toBe(1);
    expect(scene.fountains![0].id).toBe('fountain.buckingham');

    // 13 rhythmic Chicago bascule truss bridges with bridgehouses + Elevated Steel "L" Loop + 4 CTA Stations + Loop alleys
    const bascules = scene.bridges.filter((b) => b.bridgeStyle === 'chicago_bascule');
    expect(bascules.length).toBeGreaterThanOrEqual(10);
    expect(bascules.every((b) => b.hasBridgehouses === true)).toBe(true);
    const lRails = scene.roadEdges.filter((e) => e.tier === 'elevated_rail' && e.elevated);
    expect(lRails.length).toBeGreaterThanOrEqual(1);
    expect(scene.transitStations?.length).toBe(4);
    expect(scene.roadEdges.filter((e) => e.tier === 'alley').length).toBeGreaterThanOrEqual(8);
    expect(scene.validation.issues.some((i) => i.code === 'BUILDING_ON_EXPRESSWAY')).toBe(false);

    const avenues = scene.roadEdges.filter((e) => e.tier === 'avenue');
    expect(avenues.length).toBeGreaterThan(20);
    const signalized = scene.intersections.filter((ix) => ix.isSignalized);
    expect(signalized.length).toBeGreaterThan(25);
    expect(signalized.some((ix) => ix.crosswalks.length >= 3)).toBe(true);

    // 100% grounded urban ground blocks (zero suburban grass under downtown buildings!)
    const urbanBlocks = scene.blocks.filter((b) => b.isUrbanGround);
    expect(urbanBlocks.length).toBeGreaterThanOrEqual(60);
    expect(scene.parcelHardscapes.every((h) => h.surface !== 'garden_lawn')).toBe(true);

    // Loop interior strictly inside Elevated "L" ring (Wells -54..Wabash +94, Lake +26..Van Buren +186) is densely built!
    const loopInteriorBlds = scene.buildings.filter(
      (b) => b.center.x > -54 && b.center.x < 94 && b.center.z > 26 && b.center.z < 186,
    );
    expect(loopInteriorBlds.length).toBeGreaterThanOrEqual(15);

    // Showcase camera framing invariants: Willis spire headroom in overview, Buckingham Fountain inside ancient_eaves, low canyon pitch in intersection_closeup
    const camPitchDeg = (p: { x: number; y: number; z: number }, t: { x: number; y: number; z: number }) =>
      (Math.atan2(t.y - p.y, Math.hypot(t.x - p.x, t.z - p.z)) * 180) / Math.PI;
    const ovCam = scene.cameraPresets.find((c) => c.id === 'overview')!;
    const ovTopEdge = camPitchDeg(ovCam.position, ovCam.target) + ovCam.fov * 0.5;
    for (const st of scene.buildings.filter((b) => b.typology === 'bundled_tube_supertall')) {
      const spirePitch = camPitchDeg(ovCam.position, {
        x: st.center.x,
        y: st.center.y + st.totalHeight,
        z: st.center.z,
      });
      expect(ovTopEdge - spirePitch).toBeGreaterThan(2.5);
    }
    const ftCam = scene.cameraPresets.find((c) => c.id === 'ancient_eaves')!;
    const ftBotEdge = camPitchDeg(ftCam.position, ftCam.target) - ftCam.fov * 0.5;
    const ft = scene.fountains![0];
    expect(camPitchDeg(ftCam.position, { x: ft.x + 11, y: ft.y, z: ft.z + 9 }) - ftBotEdge).toBeGreaterThan(3.0);
    const ixCam = scene.cameraPresets.find((c) => c.id === 'intersection_closeup')!;
    expect(camPitchDeg(ixCam.position, ixCam.target)).toBeGreaterThan(-14.0);

    // All 4 authentic Chicago architectural typologies + all 3 new Chicago facade styles
    const typologies = new Set(scene.buildings.map((b) => b.typology));
    expect(typologies.has('bundled_tube_supertall')).toBe(true);
    expect(typologies.has('art_deco_setback')).toBe(true);
    expect(typologies.has('miesian_plaza_tower')).toBe(true);
    expect(typologies.has('chicago_school_block')).toBe(true);
    const facades = new Set(scene.buildings.map((b) => b.facadeStyle));
    expect(facades.has('miesian_dark_steel')).toBe(true);
    expect(facades.has('chicago_terracotta')).toBe(true);
    expect(facades.has('art_deco_limestone')).toBe(true);

    const partKinds = new Set(scene.buildings.flatMap((b) => b.parts.map((p) => p.kind)));
    expect(partKinds.has('colonnade_base')).toBe(true);
    expect(partKinds.has('spire')).toBe(true);
    expect(partKinds.has('crown_fins')).toBe(true);

    // Temperate Chicago streetscape (broadleaf oaks/elms, tree grates, traffic signals, Monroe Harbor yachts; ZERO palms!)
    const propKinds = new Set(scene.props.map((p) => p.kind));
    expect(propKinds.has('tree_broadleaf')).toBe(true);
    expect(propKinds.has('tree_grate')).toBe(true);
    expect(propKinds.has('traffic_signal')).toBe(true);
    expect(propKinds.has('dock_boat')).toBe(true);
    expect(propKinds.has('palm_tree')).toBe(false);
  });

  it('Flagship 2 — chinese_ancient_city (中式古城): fortified walls/moat/gates/bastions, Lifang/hutongs, Siheyuan courtyards & flying eaves', () => {
    const scene = compileCity(WORLD_PRESETS.chinese_ancient_city);
    expect(scene.validation.ok).toBe(true);

    // Complete fortifications: moat, walls with crenellations, 4 gatehouses, 4 corner towers, bastions
    expect(scene.cityWalls?.enabled).toBe(true);
    expect(scene.cityWalls!.moatPolygon?.length).toBe(4);
    expect(scene.cityWalls!.gatehouses.length).toBe(4);
    expect(scene.cityWalls!.cornerTowers.length).toBe(4);
    expect(scene.cityWalls!.bastions.length).toBeGreaterThanOrEqual(12);
    expect(scene.cityWalls!.wallSegments.length).toBeGreaterThanOrEqual(8);

    // 4 moat gate bridges + inner canal bridges + stone_flag & cobble surfaces
    expect(scene.bridges.length).toBeGreaterThanOrEqual(6);
    const surfaces = new Set(scene.roadEdges.map((e) => e.surface));
    expect(surfaces.has('stone_flag')).toBe(true);
    expect(surfaces.has('cobble')).toBe(true);

    // Zero stray buildings outside fortified city walls (outer hills stay lush green woodland)
    const fort = WORLD_PRESETS.chinese_ancient_city.geography.fortifications!;
    const strayOutside = scene.buildings.filter(
      (b) => Math.abs(b.center.x) >= fort.wallRadiusX || Math.abs(b.center.z) >= fort.wallRadiusZ,
    );
    expect(strayOutside.length).toBe(0);

    // Zero oversized plaza/landmark slabs (prevent outer-moat donut paving regression) & all 3 landmarks claim sane inner parcels
    const oversizedPlazas = scene.parcels.filter(
      (p) => (p.landUse === 'plaza' || p.landUse === 'landmark') && p.area > 15_000,
    );
    expect(oversizedPlazas.length).toBe(0);
    const landmarkParcels = scene.parcels.filter((p) => Boolean(p.landmarkId));
    expect(landmarkParcels.length).toBe(3);
    for (const lp of landmarkParcels) {
      expect(lp.area).toBeLessThan(8_000);
      expect(
        lp.polygon.every(
          (pt) => Math.abs(pt.x) < fort.wallRadiusX && Math.abs(pt.z) < fort.wallRadiusZ,
        ),
      ).toBe(true);
    }

    // Complete multi-part Siheyuan / Imperial compounds + flying eaves + pagoda
    const typologies = new Set(scene.buildings.map((b) => b.typology));
    expect(typologies.has('siheyuan_compound')).toBe(true);
    expect(typologies.has('imperial_hall')).toBe(true);
    expect(typologies.has('pagoda')).toBe(true);

    const partKinds = new Set(scene.buildings.flatMap((b) => b.parts.map((p) => p.kind)));
    expect(partKinds.has('courtyard_wall')).toBe(true);
    expect(partKinds.has('gatehouse')).toBe(true);
    expect(partKinds.has('stone_terrace')).toBe(true);
    expect(partKinds.has('flying_eave_gable')).toBe(true);
    expect(partKinds.has('flying_eave_hip') || partKinds.has('double_eave_roof')).toBe(true);

    // Weeping willows, ancient lanterns, paifang archways, and canal boats
    const propKinds = new Set(scene.props.map((p) => p.kind));
    expect(propKinds.has('willow_tree')).toBe(true);
    expect(propKinds.has('ancient_lantern')).toBe(true);
    expect(propKinds.has('paifang')).toBe(true);
    expect(propKinds.has('dock_boat')).toBe(true);
  });

  it('preserves binjiang_mountain_city richness, strict determinism, and incremental DAG caching', () => {
    const baseSpec = WORLD_PRESETS.binjiang_mountain_city;
    expect(baseSpec.atmosphere).toBe('day');

    const first = compileCity(baseSpec);
    const second = compileCity(baseSpec);

    expect(first.validation.ok).toBe(true);
    expect(first.fingerprint).toBe(second.fingerprint);
    expect(first.buildings.length).toBeGreaterThanOrEqual(130);
    const treeCount = first.props.filter(
      (p) =>
        p.kind === 'tree_broadleaf' ||
        p.kind === 'tree_pine' ||
        p.kind === 'palm_tree' ||
        p.kind === 'willow_tree',
    ).length;
    expect(treeCount).toBeGreaterThanOrEqual(500);

    // Atmosphere-only change hits 100% geometry cache
    const nightSpec: WorldSpec = { ...baseSpec, atmosphere: 'night' };
    const nightScene = compileCity(nightSpec, {
      previousScene: first,
      previousSpec: baseSpec,
    });
    expect(nightScene.terrain).toBe(first.terrain);
    expect(nightScene.roadEdges).toBe(first.roadEdges);
    expect(nightScene.parcels).toBe(first.parcels);
    expect(nightScene.buildings).toBe(first.buildings);
    expect(nightScene.metrics.totalMs).toBeLessThan(100);

    // District height/density-only change reuses terrain, roads, and parcels from cache!
    const tallerSpec: WorldSpec = {
      ...baseSpec,
      districts: baseSpec.districts.map((d) =>
        d.id === 'd_cbd_west' ? { ...d, maxFloors: 34, density: 0.92 } : d,
      ),
    };
    const tallerScene = compileCity(tallerSpec, {
      previousScene: first,
      previousSpec: baseSpec,
    });
    expect(tallerScene.terrain).toBe(first.terrain);
    expect(tallerScene.roadEdges).toBe(first.roadEdges);
    expect(tallerScene.parcels).toBe(first.parcels);
    expect(tallerScene.buildings).not.toBe(first.buildings);
    expect(tallerScene.validation.ok).toBe(true);
  });

  it('exports composable stages and passes a 10-seed stress sweep across coastal, ancient walled & mountain worlds', () => {
    // Stage-by-stage composability check (5-stage V3 DAG)
    const tOut = generateTerrain(DEFAULT_WORLD_SPEC);
    const rOut = generateRoads(DEFAULT_WORLD_SPEC, tOut);
    const gOut = gradeTerrainForRoads(DEFAULT_WORLD_SPEC, tOut, rOut);
    const pOut = generateParcels(DEFAULT_WORLD_SPEC, tOut, rOut, gOut);
    const bOut = generateBuildings(DEFAULT_WORLD_SPEC, tOut, rOut, pOut, gOut);
    const report = validateCityScene(
      {
        spec: DEFAULT_WORLD_SPEC,
        fingerprint: 'TESTV3',
        terrain: gOut.terrain,
        river: tOut.river,
        coast: tOut.coast,
        cityWalls: tOut.cityWalls,
        lifangWalls: rOut.lifangWalls,
        bridges: rOut.bridges,
        retainingWalls: gOut.retainingWalls,
        roadNodes: gOut.roadNodes,
        roadEdges: gOut.roadEdges,
        intersections: gOut.intersections,
        blocks: pOut.blocks,
        parcels: pOut.parcels,
        parcelHardscapes: bOut.parcelHardscapes,
        buildings: bOut.buildings,
        props: bOut.props,
        cameraPresets: [],
        metrics: {
          totalMs: 120,
          stageMs: {},
          counts: {
            districts: DEFAULT_WORLD_SPEC.districts.length,
            roadNodes: gOut.roadNodes.length,
            roadEdges: gOut.roadEdges.length,
            bridges: rOut.bridges.length,
            intersections: gOut.intersections.length,
            retainingWalls: gOut.retainingWalls.length,
            parcelHardscapes: bOut.parcelHardscapes.length,
            blocks: pOut.blocks.length,
            parcels: pOut.parcels.length,
            buildings: bOut.buildings.length,
            buildingParts: bOut.buildings.reduce((s, b) => s + b.parts.length, 0),
            props: bOut.props.length,
          },
        },
      },
      { strict: true },
    );
    expect(report.ok, `composable strict validation failed: ${JSON.stringify(report.issues)}`).toBe(
      true,
    );

    // 10-seed stress sweep across all 3 archetype families with strict V3 validation
    const baseSpecs = [
      WORLD_PRESETS.modern_coastal_city,
      WORLD_PRESETS.chinese_ancient_city,
      WORLD_PRESETS.binjiang_mountain_city,
    ];
    for (let i = 0; i < 10; i++) {
      const base = baseSpecs[i % baseSpecs.length];
      const spec: WorldSpec = {
        ...base,
        seed: 2100 + i * 137,
        geography: {
          ...base.geography,
          erosionIterations: 12 + (i % 3) * 10,
        },
      };
      const scene = compileCity(spec, { strictValidation: true });
      expect(
        scene.validation.ok,
        `sweep #${i} (${base.name}, seed=${spec.seed}) failed strict validation: ${JSON.stringify(scene.validation.issues)}`,
      ).toBe(true);
      expect(scene.buildings.length).toBeGreaterThan(40);
      expect(scene.metrics.totalMs).toBeLessThan(4500);
    }
  });

  it('keeps all showcase camera presets unobstructed by buildings and clears coastal river estuary under mouth bridge', () => {
    // 1. Every camera preset across all 5 WORLD_PRESETS must stay strictly above terrain
    // and outside every building footprint/height (no skyscraper curtain-wall occlusion!).
    for (const [presetName, spec] of Object.entries(WORLD_PRESETS)) {
      const scene = compileCity(spec, { strictValidation: true });
      for (const cam of scene.cameraPresets) {
        const ty = sampleTerrainTriangleElevation(scene.terrain, cam.position.x, cam.position.z);
        expect(
          cam.position.y,
          `${presetName}.${cam.id} camera clipped below terrain`,
        ).toBeGreaterThan(ty + 1.5);

        for (const b of scene.buildings) {
          if (cam.position.y <= b.center.y + b.totalHeight + 1.5) {
            expect(
              pointInPolygon(b.footprint, cam.position.x, cam.position.z, 2.0),
              `${presetName}.${cam.id} camera trapped inside building ${b.id} (${b.typology}, H=${b.totalHeight.toFixed(1)}m)`,
            ).toBe(false);
          }
        }

        // For intersection_closeup, also verify the sightline midpoint clears every building
        if (cam.id === 'intersection_closeup') {
          for (const frac of [0.2, 0.4, 0.6, 0.8]) {
            const sx = cam.position.x + (cam.target.x - cam.position.x) * frac;
            const sy = cam.position.y + (cam.target.y - cam.position.y) * frac;
            const sz = cam.position.z + (cam.target.z - cam.position.z) * frac;
            for (const b of scene.buildings) {
              if (sy <= b.center.y + b.totalHeight + 1.0) {
                expect(
                  pointInPolygon(b.footprint, sx, sz, 1.0),
                  `${presetName}.intersection_closeup sightline (t=${frac}) blocked by ${b.id}`,
                ).toBe(false);
              }
            }
          }
        }
      }
    }

    // 2. Modern coastal city estuary mouth: beachStrip breaks cleanly across river mouth,
    // and terrain directly under brg.coastal.mouth & seaward estuary stays deeply submerged!
    const coastal = compileCity(WORLD_PRESETS.modern_coastal_city, { strictValidation: true });
    expect(coastal.coast?.enabled).toBe(true);
    for (const poly of coastal.coast?.beachStrip ?? []) {
      for (const pt of poly) {
        const rs = sampleRiverDistance(pt.x, pt.z, coastal.river);
        expect(
          rs.distance,
          `beachStrip vertex (${pt.x.toFixed(1)},${pt.z.toFixed(1)}) intrudes into river mouth`,
        ).toBeGreaterThan(rs.halfWidth + 4.0);
      }
    }

    const mouthBridge = coastal.bridges.find((b) => b.id === 'brg.coastal.mouth');
    expect(mouthBridge).toBeDefined();
    const midX = (mouthBridge!.start.x + mouthBridge!.end.x) * 0.5;
    const midZ = (mouthBridge!.start.z + mouthBridge!.end.z) * 0.5;
    const underBridgeY = sampleTerrainTriangleElevation(coastal.terrain, midX, midZ);
    expect(underBridgeY).toBeLessThan(coastal.terrain.waterLevel - 1.5);

    // River mouth station + seaward Lake Michigan continuation must stay deeply submerged (no sandbar dam!)
    const cl = coastal.river.centerline;
    const d0 = Math.hypot(cl[0].x - midX, cl[0].z - midZ);
    const dEnd = Math.hypot(cl[cl.length - 1].x - midX, cl[cl.length - 1].z - midZ);
    const mouthPt = d0 <= dEnd ? cl[0] : cl[cl.length - 1];
    const prevPt = d0 <= dEnd ? cl[1] : cl[cl.length - 2];
    const mLen = Math.hypot(mouthPt.x - prevPt.x, mouthPt.z - prevPt.z);
    const ux = (mouthPt.x - prevPt.x) / mLen;
    const uz = (mouthPt.z - prevPt.z) / mLen;
    for (const ext of [0, 8, 16, 24]) {
      const y = sampleTerrainTriangleElevation(
        coastal.terrain,
        mouthPt.x + ux * ext,
        mouthPt.z + uz * ext,
      );
      expect(
        y,
        `estuary channel +${ext}m seaward has shallow sandbar (${y.toFixed(2)}m vs water=${coastal.terrain.waterLevel}m)`,
      ).toBeLessThan(coastal.terrain.waterLevel - 1.2);
    }
  });
});
