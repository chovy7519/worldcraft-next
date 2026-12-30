import { describe, expect, it } from 'vitest';
import {
  canonicalize,
  fingerprintOf,
  hash32,
  sample,
  sampleRange,
  stream,
} from '../src/core/rng';
import {
  isSimple,
  polygonArea,
  v,
  type Bounds,
  type Polygon,
} from '../src/core/geom/polygon';
import {
  bufferPolyline,
  bufferPolylineWithHoles,
  subtractCorridors,
} from '../src/core/geom/boolean';
import {
  extractFaces,
  normalizeGraph,
  pruneDeadEndEdges,
  stableBlockId,
  totalFaceArea,
  type PlanarGraph,
} from '../src/core/geom/planar';
import {
  DEFAULT_WORLD_SPEC,
  PatchBatchSchema,
  WORLD_PRESETS,
  WORLD_SPEC_VERSION,
  WorldSpecSchema,
  applyPatchOps,
} from '../src/core/schema/worldSpec';
import {
  maxTerrainTriangleElevationOnSegment,
  sampleTerrainElevation,
  sampleTerrainMoisture,
  sampleTerrainSediment,
  sampleTerrainSlope,
  sampleTerrainTriangleElevation,
  type TerrainGrid,
} from '../src/core/schema/scene';
import { DagDependencyError, runDag, type StageDefinition } from '../src/core/dag';

describe('rng.ts — deterministic spatial hashing', () => {
  it('produces bit-identical samples independent of draw order', () => {
    const a1 = sample(4201, 'building_height', 'blk.west', 3);
    const b1 = sample(4201, 'building_height', 'blk.east', 9);
    const b2 = sample(4201, 'building_height', 'blk.east', 9);
    const a2 = sample(4201, 'building_height', 'blk.west', 3);
    expect(a1).toBe(a2);
    expect(b1).toBe(b2);
    expect(a1).not.toBe(b1);
    expect(a1).toBeGreaterThanOrEqual(0);
    expect(a1).toBeLessThan(1);

    const ranged = sampleRange(4201, 'floors', 4, 12, 'p.1');
    expect(ranged).toBeGreaterThanOrEqual(4);
    expect(ranged).toBeLessThan(12);
  });

  it('prevents tuple boundary collisions and generates stable canonical fingerprints', () => {
    expect(hash32([1, 23])).not.toBe(hash32([12, 3]));
    expect(fingerprintOf({ b: 2, a: 1.00001 })).toBe(fingerprintOf({ a: 1, b: 2 }));
    expect(canonicalize({ z: 1, a: [true, false] })).toBe('{"a":[1,0],"z":1}');

    const s1 = stream(99, 'facade', 'b.1');
    const s2 = stream(99, 'facade', 'b.1');
    expect([s1(), s1(), s1()]).toEqual([s2(), s2(), s2()]);
  });
});

describe('planar.ts — hardened dead-end pruning, bridge exemption & stable IDs', () => {
  const site: Bounds = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };

  it('iteratively prunes multi-hop dead-end filaments so extracted faces have zero hairpin slits', () => {
    const graph: PlanarGraph = {
      nodes: [
        // Vertical road splitting site into West and East halves
        { id: 'top', x: 0, z: -100, boundary: true },
        { id: 'mid', x: 0, z: 0 },
        { id: 'bot', x: 0, z: 100, boundary: true },
        // Multi-hop organic cul-de-sac tree jutting into East block
        { id: 'cul1', x: 35, z: 0 },
        { id: 'cul2', x: 60, z: 20 },
        { id: 'cul_branch', x: 35, z: -30 },
      ],
      edges: [
        { id: 'main_n', from: 'top', to: 'mid', cls: 'arterial', width: 14 },
        { id: 'main_s', from: 'mid', to: 'bot', cls: 'arterial', width: 14 },
        { id: 'dead_1', from: 'mid', to: 'cul1', cls: 'local', width: 7 },
        { id: 'dead_2', from: 'cul1', to: 'cul2', cls: 'alley', width: 5 },
        { id: 'dead_3', from: 'cul1', to: 'cul_branch', cls: 'alley', width: 5 },
      ],
    };

    const result = extractFaces(graph, site);
    expect(result.prunedDeadEndEdges.length).toBe(3);
    expect(result.faces.length).toBe(2);
    for (const face of result.faces) {
      expect(isSimple(face.polygon)).toBe(true);
      expect(face.id).toMatch(/^blk\.[0-9a-f]{8}/);
    }
    expect(totalFaceArea(result.faces)).toBeCloseTo(200 * 200, 1);

    const prunedCheck = pruneDeadEndEdges(result.groundEdges);
    expect(prunedCheck.prunedEdges.length).toBe(3);
  });

  it('exempts bridges (isBridge / layer > 0) from splitting layer-0 river edges', () => {
    const graph: PlanarGraph = {
      nodes: [
        // Layer-0 river channel running North-South along x = 0
        { id: 'r_top', x: 0, z: -100, boundary: true },
        { id: 'r_bot', x: 0, z: 100, boundary: true },
        // West and East abutments for a bridge crossing directly over x = 0 at z = 0
        { id: 'w_abut', x: -60, z: 0 },
        { id: 'e_abut', x: 60, z: 0 },
        // Ground connectors from abutments to site edges so abutments sit on ground network
        { id: 'w_edge', x: -100, z: 0, boundary: true },
        { id: 'e_edge', x: 100, z: 0, boundary: true },
      ],
      edges: [
        { id: 'river_axis', from: 'r_top', to: 'r_bot', cls: 'waterfront', width: 20, layer: 0 },
        { id: 'west_approach', from: 'w_edge', to: 'w_abut', cls: 'arterial', width: 12, layer: 0 },
        { id: 'east_approach', from: 'e_abut', to: 'e_edge', cls: 'arterial', width: 12, layer: 0 },
        { id: 'bridge_span', from: 'w_abut', to: 'e_abut', cls: 'arterial', width: 12, isBridge: true, layer: 1 },
      ],
    };

    const norm = normalizeGraph(graph, site);
    // Bridge must remain 1 intact edge in bridgeEdges and NOT split river_axis at (0, 0)
    expect(norm.bridgeEdges.length).toBe(1);
    expect(norm.bridgeEdges[0].id).toBe('bridge_span');
    expect(norm.bridgeEdges[0].isBridge).toBe(true);

    const riverSegments = norm.groundEdges.filter((e) => e.id.startsWith('river_axis'));
    expect(riverSegments.length).toBe(1);
    expect(norm.nodes.some((n) => Math.abs(n.x) < 1e-3 && Math.abs(n.z) < 1e-3)).toBe(false);

    const extracted = extractFaces(graph, site);
    expect(extracted.bridgeEdges.length).toBe(1);
    expect(extracted.faces.length).toBe(2);
    expect(extracted.faces.every((f) => isSimple(f.polygon))).toBe(true);
  });

  it('extracts concave faces cleanly and preserves stable block IDs when unrelated east blocks split', () => {
    const baseGraph: PlanarGraph = {
      nodes: [
        // Central divider at x = 0
        { id: 'c_n', x: 0, z: -100, boundary: true },
        { id: 'c_s', x: 0, z: 100, boundary: true },
        // Concave notch cut into the West block
        { id: 'n1', x: -100, z: -20, boundary: true },
        { id: 'n2', x: -45, z: -20 },
        { id: 'n3', x: -45, z: 30 },
        { id: 'n4', x: -100, z: 30, boundary: true },
      ],
      edges: [
        { id: 'div', from: 'c_n', to: 'c_s', cls: 'arterial', width: 12 },
        { id: 'notch_top', from: 'n1', to: 'n2', cls: 'local', width: 8 },
        { id: 'notch_right', from: 'n2', to: 'n3', cls: 'local', width: 8 },
        { id: 'notch_bot', from: 'n3', to: 'n4', cls: 'local', width: 8 },
      ],
    };

    const resBefore = extractFaces(baseGraph, site);
    expect(resBefore.faces.length).toBe(3); // 1 concave C-block on west + 1 notch rect + 1 east block
    const concaveWest = resBefore.faces.find((f) => f.polygon.length >= 6);
    expect(concaveWest).toBeDefined();
    expect(isSimple(concaveWest!.polygon)).toBe(true);

    // Now split the EAST half with a new horizontal road — West concave block ID must NOT shift!
    const editedGraph: PlanarGraph = {
      nodes: [
        ...baseGraph.nodes,
        { id: 'e_l', x: 0, z: 10 },
        { id: 'e_r', x: 100, z: 10, boundary: true },
      ],
      edges: [
        ...baseGraph.edges,
        { id: 'east_split', from: 'e_l', to: 'e_r', cls: 'collector', width: 10 },
      ],
    };

    const resAfter = extractFaces(editedGraph, site);
    expect(resAfter.faces.length).toBe(4);
    const concaveWestAfter = resAfter.faces.find((f) => f.id === concaveWest!.id);
    expect(concaveWestAfter).toBeDefined();
    expect(concaveWestAfter!.area).toBeCloseTo(concaveWest!.area, 1);

    // Direct helper check
    const used = new Set<string>();
    const id1 = stableBlockId(concaveWest!.polygon, used);
    const id2 = stableBlockId(concaveWest!.polygon, used);
    expect(id1).not.toBe(id2);
  });
});

describe('boolean.ts — concave corridor subtraction & polyline buffering', () => {
  it('carves road corridors cleanly out of an L-shaped concave block without collapsing reflex corners', () => {
    // L-shaped concave block (100x100 bounding box minus 50x50 top-right cutout)
    const lBlock: Polygon = [
      v(0, 0),
      v(50, 0),
      v(50, 50),
      v(100, 50),
      v(100, 100),
      v(0, 100),
    ];
    expect(polygonArea(lBlock)).toBeCloseTo(7500, 1);

    // Curved road running along the concave L-step + outer left edge
    const stepRoad = bufferPolyline([v(50, 0), v(50, 50), v(100, 50)], 6);
    const westRoad = bufferPolyline([v(0, 0), v(0, 100)], 6);
    expect(stepRoad).not.toBeNull();
    expect(westRoad).not.toBeNull();

    const carved = subtractCorridors(lBlock, [stepRoad!, westRoad!]);
    expect(carved.polygons.length).toBe(1);
    const inner = carved.polygons[0];
    expect(isSimple(inner)).toBe(true);
    // Still concave (more than 4 vertices) and strictly smaller than original 7500 m^2
    expect(inner.length).toBeGreaterThan(4);
    expect(polygonArea(inner)).toBeLessThan(7500);
    expect(polygonArea(inner)).toBeGreaterThan(5500);
  });

  it('splits a concave block cleanly when a road corridor cuts through it and preserves interior holes', () => {
    const bigBlock: Polygon = [v(0, 0), v(100, 0), v(100, 100), v(0, 100)];
    const bisect = bufferPolyline([v(-10, 50), v(110, 50)], 5);
    expect(bisect).not.toBeNull();

    const split = subtractCorridors(bigBlock, [bisect!]);
    expect(split.polygons.length).toBe(2);
    expect(split.polygons.every((p) => isSimple(p))).toBe(true);

    // Ring road inside block leaves an interior hole in `shapes`
    const innerPond: Polygon = [v(35, 35), v(65, 35), v(65, 65), v(35, 65)];
    const withHole = subtractCorridors(bigBlock, [innerPond]);
    expect(withHole.shapes.length).toBe(1);
    expect(withHole.shapes[0].holes.length).toBe(1);
    expect(polygonArea(withHole.shapes[0].holes[0])).toBeCloseTo(900, 1);

    // Closed polyline buffer retains its own interior hole
    const ringRoad = bufferPolylineWithHoles(
      [v(20, 20), v(80, 20), v(80, 80), v(20, 80), v(20, 20)],
      4,
    );
    expect(ringRoad).not.toBeNull();
    expect(ringRoad!.holes.length).toBe(1);
  });
});

describe('worldSpec.ts & scene.ts — Zod validation, presets & lock-safe patching', () => {
  it('validates all 5 curated presets (including V2 flagships) against WorldSpecSchema', () => {
    expect(Object.keys(WORLD_PRESETS)).toEqual(
      expect.arrayContaining([
        'modern_coastal_city',
        'chinese_ancient_city',
        'binjiang_mountain_city',
        'valley_ancient_town',
        'coastal_future_city',
      ]),
    );
    for (const [key, preset] of Object.entries(WORLD_PRESETS)) {
      const parsed = WorldSpecSchema.safeParse(preset);
      expect(parsed.success, `preset ${key} failed schema validation`).toBe(true);
      expect(preset.version).toBe(WORLD_SPEC_VERSION);
      expect(preset.districts.length).toBeGreaterThanOrEqual(4);
    }
    expect(DEFAULT_WORLD_SPEC.name).toBe('芝加哥卢普区 · 滨水城');
    expect(DEFAULT_WORLD_SPEC.size).toBe(800);
    expect(WORLD_PRESETS.chinese_ancient_city.geography.fortifications?.enabled).toBe(true);
    expect(WORLD_PRESETS.modern_coastal_city.geography.cityLayoutMode).toBe('chicago_loop');
    expect(WORLD_PRESETS.modern_coastal_city.geography.river.branchMode).toBe('chicago_y');
    expect(WORLD_PRESETS.modern_coastal_city.geography.coast?.enabled).toBe(true);
    expect(WORLD_PRESETS.modern_coastal_city.geography.elevatedLoop?.enabled).toBe(true);
    expect(WORLD_PRESETS.coastal_future_city.geography.expressway?.enabled).toBe(true);
  });

  it('rejects invalid WorldSpec payloads (minFloors > maxFloors, missing polygon vertices)', () => {
    const badFloors = WorldSpecSchema.safeParse({
      ...DEFAULT_WORLD_SPEC,
      districts: [
        { ...DEFAULT_WORLD_SPEC.districts[0], minFloors: 15, maxFloors: 5 },
      ],
    });
    expect(badFloors.success).toBe(false);

    const badPoly = WorldSpecSchema.safeParse({
      ...DEFAULT_WORLD_SPEC,
      districts: [
        { ...DEFAULT_WORLD_SPEC.districts[0], shape: 'polygon', polygon: undefined },
      ],
    });
    expect(badPoly.success).toBe(false);
  });

  it('validates PatchOp batches (including V2 set_coast/set_fortifications/set_expressway) and lock protection (T2/T6)', () => {
    const baseSpec = WORLD_PRESETS.binjiang_mountain_city;
    const batch = PatchBatchSchema.parse({
      ops: [
        { op: 'set_atmosphere', atmosphere: 'night' },
        { op: 'set_coast', patch: { enabled: true, side: 'bay', hasMarina: true } },
        { op: 'set_expressway', patch: { enabled: true, style: 'coastal_viaduct', lanes: 4 } },
        { op: 'set_fortifications', patch: { enabled: false, moatWidth: 20 } },
        { op: 'lock_entity', lock: { entityId: 'd_old_town_east', kind: 'district', scope: 'all', reason: '保护老城风貌' } },
      ],
    });
    const step1 = applyPatchOps(baseSpec, batch.ops);
    expect(step1.ok).toBe(true);
    expect(step1.spec.atmosphere).toBe('night');
    expect(step1.spec.geography.coast?.enabled).toBe(true);
    expect(step1.spec.geography.expressway?.enabled).toBe(true);
    expect(step1.spec.geography.fortifications?.moatWidth).toBe(20);

    // Attempt to mutate locked district + change seed in one batch -> atomic rollback!
    const blocked = applyPatchOps(step1.spec, [
      { op: 'set_seed', seed: 9999 },
      { op: 'update_district', id: 'd_old_town_east', patch: { style: 'cbd', maxFloors: 30 } },
    ]);
    expect(blocked.ok).toBe(false);
    expect(blocked.conflicts.some((c) => c.code === 'ENTITY_LOCKED')).toBe(true);
    expect(blocked.spec.seed).toBe(step1.spec.seed); // Rolled back cleanly

    // Unlock and retry succeeds
    const unlocked = applyPatchOps(step1.spec, [
      { op: 'unlock_entity', entityId: 'd_old_town_east' },
      { op: 'update_district', id: 'd_old_town_east', patch: { maxFloors: 7 } },
    ]);
    expect(unlocked.ok).toBe(true);
    expect(unlocked.spec.districts.find((d) => d.id === 'd_old_town_east')?.maxFloors).toBe(7);

    // V3 semantic PatchOps: set_ancient_standards, set_road_engineering, set_parcel_detail
    const v3Batch = PatchBatchSchema.parse({
      ops: [
        {
          op: 'set_ancient_standards',
          patch: {
            dynasty: 'ming_qing',
            imperialCaiGrade: 2,
            residentialCaiGrade: 5,
            barbicanShape: 'semicircular',
            strictSouthFacing: true,
          },
        },
        {
          op: 'set_road_engineering',
          patch: {
            filletScale: 1.15,
            roundaboutEnabled: true,
            roundaboutRadius: 20,
            expresswayRamps: true,
            maxRoadGrade: 0.065,
            crosswalkSetback: 2.2,
          },
        },
        {
          op: 'set_parcel_detail',
          patch: {
            hardscapeCoverage: 0.85,
            parkingEnabled: true,
            drivewayEnabled: true,
            courtyardMode: 'authentic_siheyuan',
            fencingEnabled: true,
          },
        },
      ],
    });
    const v3Applied = applyPatchOps(WORLD_PRESETS.chinese_ancient_city, v3Batch.ops);
    expect(v3Applied.ok).toBe(true);
    expect(v3Applied.spec.ancientStandards?.dynasty).toBe('ming_qing');
    expect(v3Applied.spec.ancientStandards?.barbicanShape).toBe('semicircular');
    expect(v3Applied.spec.roadEngineering?.filletScale).toBe(1.15);
    expect(v3Applied.spec.roadEngineering?.roundaboutRadius).toBe(20);
    expect(v3Applied.spec.parcelDetail?.courtyardMode).toBe('authentic_siheyuan');
  });

  it('bilinearly samples TerrainGrid elevation, slope, moisture, and sediment consistently', () => {
    const grid: TerrainGrid = {
      size: 100,
      resolution: 3,
      cellSize: 50,
      elevations: [
        0, 10, 20,
        0, 10, 20,
        0, 10, 20,
      ],
      slopes: [
        0.2, 0.2, 0.2,
        0.2, 0.2, 0.2,
        0.2, 0.2, 0.2,
      ],
      moisture: [
        0.1, 0.5, 0.9,
        0.1, 0.5, 0.9,
        0.1, 0.5, 0.9,
      ],
      sediment: [
        0.0, 0.4, 0.8,
        0.0, 0.4, 0.8,
        0.0, 0.4, 0.8,
      ],
      waterLevel: 2,
      minElevation: 0,
      maxElevation: 20,
    };
    expect(sampleTerrainElevation(grid, -50, 0)).toBeCloseTo(0, 5);
    expect(sampleTerrainElevation(grid, 0, 0)).toBeCloseTo(10, 5);
    expect(sampleTerrainElevation(grid, 25, 0)).toBeCloseTo(15, 5);
    expect(sampleTerrainSlope(grid, 10, -10)).toBeCloseTo(0.2, 5);
    expect(sampleTerrainMoisture(grid, 0, 0)).toBeCloseTo(0.5, 5);
    expect(sampleTerrainSediment(grid, 25, 0)).toBeCloseTo(0.6, 5);

    // Exact anti-diagonal triangle plane check (a=0, b=10, c=10, d=0 -> ridge along b-c diagonal = 10!)
    const ridgeGrid: TerrainGrid = {
      ...grid,
      size: 10,
      resolution: 2,
      cellSize: 10,
      elevations: [0, 10, 10, 0],
    };
    // Center (0,0) lies on anti-diagonal u=0.5, v=0.5 -> triangle height is 10, whereas bilinear is 5!
    expect(sampleTerrainElevation(ridgeGrid, 0, 0)).toBeCloseTo(5, 5);
    expect(sampleTerrainTriangleElevation(ridgeGrid, 0, 0)).toBeCloseTo(10, 5);
    expect(maxTerrainTriangleElevationOnSegment(ridgeGrid, -5, -5, 5, 5, 1.0)).toBeCloseTo(10, 5);
  });
});

describe('dag.ts — topological ordering, runtime upstream guards & incremental cache', () => {
  interface TestOutputs {
    terrain: { base: number };
    roads: number;
    buildings: string;
  }

  it('executes stages in topological order and enforces undeclared upstream reads', () => {
    const stages: Array<StageDefinition<{ seed: number }, TestOutputs>> = [
      {
        id: 'buildings',
        label: 'Buildings',
        deps: ['roads'],
        run: (ctx) => `bld:${ctx.upstream('roads') * 2}`,
      },
      {
        id: 'terrain',
        label: 'Terrain',
        deps: [],
        run: (ctx) => ({ base: ctx.input.seed + 10 }),
      },
      {
        id: 'roads',
        label: 'Roads',
        deps: ['terrain'],
        run: (ctx) => ctx.upstream('terrain').base + 5,
      },
    ];

    const res = runDag(stages, { seed: 1 });
    expect(res.order).toEqual(['terrain', 'roads', 'buildings']);
    expect(res.outputs).toEqual({ terrain: { base: 11 }, roads: 16, buildings: 'bld:32' });
    expect(res.stageMs.terrain).toBeGreaterThanOrEqual(0);

    // Stage reading undeclared upstream throws DagDependencyError
    const badStages: Array<StageDefinition<{ seed: number }, TestOutputs>> = [
      ...stages.slice(1),
      {
        id: 'buildings',
        label: 'Buildings',
        deps: ['roads'],
        run: (ctx) => `bad:${ctx.upstream('terrain').base}`, // undeclared!
      },
    ];
    expect(() => runDag(badStages, { seed: 1 })).toThrow(DagDependencyError);
  });

  it('detects cycles and supports incremental dirty-stage caching', () => {
    const cyclic: Array<StageDefinition<null, { a: number; b: number }>> = [
      { id: 'a', label: 'A', deps: ['b'], run: () => 1 },
      { id: 'b', label: 'B', deps: ['a'], run: () => 2 },
    ];
    expect(() => runDag(cyclic, null)).toThrow(DagDependencyError);

    let terrainRuns = 0;
    let roadRuns = 0;
    let bldRuns = 0;
    const stages: Array<StageDefinition<{ mul: number }, TestOutputs>> = [
      { id: 'terrain', label: 'T', deps: [], run: () => { terrainRuns++; return { base: 10 }; } },
      { id: 'roads', label: 'R', deps: ['terrain'], run: (ctx) => { roadRuns++; return ctx.upstream('terrain').base + 5; } },
      { id: 'buildings', label: 'B', deps: ['roads'], run: (ctx) => { bldRuns++; return `bld:${ctx.upstream('roads') * ctx.input.mul}`; } },
    ];

    const first = runDag(stages, { mul: 2 });
    expect(first.outputs.buildings).toBe('bld:30');
    expect([terrainRuns, roadRuns, bldRuns]).toEqual([1, 1, 1]);

    // Only buildings dirty -> terrain and roads reused from cache!
    const second = runDag(stages, { mul: 4 }, {
      previousOutputs: first.outputs,
      dirtyStages: new Set(['buildings']),
    });
    expect(second.outputs.buildings).toBe('bld:60');
    expect(second.cachedStages).toEqual(['terrain', 'roads']);
    expect([terrainRuns, roadRuns, bldRuns]).toEqual([1, 1, 2]);
  });

  it('supports V4 set_morphology PatchOp atomically with Zod validation', () => {
    const res = applyPatchOps(DEFAULT_WORLD_SPEC, [
      {
        op: 'set_morphology',
        patch: {
          archetypeId: 'barcelona_eixample',
          parcelGrainDiversity: 0.82,
          skylineContrast: 0.78,
          typologyMixing: 0.85,
          voidRatio: 0.22,
          towerSeparationM: 44,
        },
      },
    ]);
    expect(res.ok).toBe(true);
    expect(res.spec.morphology?.archetypeId).toBe('barcelona_eixample');
    expect(res.spec.morphology?.voidRatio).toBe(0.22);
    expect(res.spec.morphology?.towerSeparationM).toBe(44);

    // Out-of-bounds towerSeparationM (< 24) fails schema validation cleanly
    const bad = PatchBatchSchema.safeParse({
      ops: [{ op: 'set_morphology', patch: { towerSeparationM: 10 } }],
    });
    expect(bad.success).toBe(false);
  });
});
