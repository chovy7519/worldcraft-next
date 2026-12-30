import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRID_ARCHETYPE_IDS } from '../src/core/data/gridArchetypes';
import { canonicalize, fingerprintOf } from '../src/core/rng';
import type { CityScene } from '../src/core/schema/scene';
import {
  DEFAULT_WORLD_SPEC,
  PatchBatchSchema,
  WORLD_PRESETS,
  WorldSpecSchema,
  type PatchOp,
  type WorldSpec,
} from '../src/core/schema/worldSpec';
import {
  LLM_TOOLS,
  QUICK_PROMPTS,
  SYSTEM_PROMPT,
  applyTransactionalPatch,
  buildSpatialSummary,
  executeCityChatTurn,
  parseOfflineIntent,
  type ChatTurnMessage,
  type LlmConfig,
  type SelectedContext,
} from '../src/core/llm';

/** Minimal valid V4 CityScene fixture (includes YingzaoMeta, filleted intersections, pocket parks, multi-tier towers & facades). */
function makeStubScene(spec: WorldSpec = DEFAULT_WORLD_SPEC): CityScene {
  const firstDistrict = spec.districts[0];
  const dx = firstDistrict?.center[0] ?? -160;
  const dz = firstDistrict?.center[1] ?? -40;
  const did = firstDistrict?.id ?? 'd_coastal_cbd';
  const isAncient = Boolean(spec.ancientStandards?.enabled || spec.geography.fortifications?.enabled);

  const isChicago = spec.geography.cityLayoutMode === 'chicago_loop';

  return {
    spec,
    fingerprint: fingerprintOf(spec),
    terrain: {
      size: spec.size,
      resolution: 3,
      cellSize: spec.size / 2,
      elevations: [2, 8, 18, 3, 10, 22, 1, 7, 16],
      slopes: [0.05, 0.1, 0.14, 0.04, 0.08, 0.15, 0.03, 0.07, 0.12],
      moisture: [0.8, 0.5, 0.3, 0.7, 0.45, 0.25, 0.9, 0.6, 0.4],
      sediment: [0.6, 0.4, 0.2, 0.55, 0.35, 0.18, 0.7, 0.48, 0.28],
      waterLevel: 4.5,
      minElevation: 1,
      maxElevation: 22,
    },
    river: {
      enabled: spec.geography.river.enabled,
      waterLevel: 4.5,
      width: spec.geography.river.width,
      centerline: [
        { x: 0, z: -spec.size / 2 },
        { x: 0, z: spec.size / 2 },
      ],
      leftBank: [],
      rightBank: [],
      waterPolygon: [],
      bankBufferPolygon: [],
      ...(spec.geography.river.branchMode === 'chicago_y'
        ? {
            branches: [
              {
                id: 'river_north_branch',
                width: 35,
                centerline: [
                  { x: -134, z: -48 },
                  { x: -240, z: -380 },
                ],
                leftBank: [],
                rightBank: [],
                waterPolygon: [],
                bankBufferPolygon: [],
              },
            ],
          }
        : {}),
    },
    ...(isChicago
      ? {
          riverwalks: [
            {
              id: 'rw_south_main',
              polygon: [],
              elevation: 5.35,
              bankWallLine: [],
              hasRailings: true,
            },
            {
              id: 'rw_north_main',
              polygon: [],
              elevation: 5.35,
              bankWallLine: [],
              hasRailings: true,
            },
          ],
          fountains: [
            { id: 'fountain.buckingham', x: 199, y: 7.8, z: 106, radius: 14.5 },
          ],
          transitStations: [
            { id: 'st_1', name: 'State/Lake', x: 10, y: 13.4, z: -40, length: 42, width: 8, rotationY: 0 },
            { id: 'st_2', name: 'Adams/Wabash', x: 90, y: 13.4, z: 45, length: 42, width: 8, rotationY: Math.PI / 2 },
          ],
        }
      : {}),
    ...(spec.geography.coast?.enabled
      ? {
          coast: {
            enabled: true,
            waterLevel: 2.5,
            waterPolygon: [],
            beachStrip: [],
            seawallPolylines: [],
            piers: [
              {
                id: 'pier_1',
                points: [
                  { x: 100, y: 3.5, z: 150 },
                  { x: 100, y: 3.5, z: 210 },
                ],
                width: 6,
                deckY: 3.5,
                berths: [
                  { x: 92, y: 2.5, z: 170 },
                  { x: 108, y: 2.5, z: 190 },
                ],
              },
              {
                id: 'pier_2',
                points: [
                  { x: 160, y: 3.5, z: 150 },
                  { x: 160, y: 3.5, z: 205 },
                ],
                width: 6,
                deckY: 3.5,
                berths: [{ x: 152, y: 2.5, z: 175 }],
              },
            ],
          },
        }
      : {}),
    ...(spec.geography.fortifications?.enabled
      ? {
          cityWalls: {
            enabled: true,
            moatPolygon: [],
            horsePathWidth: 12.0,
            wallSegments: Array.from({ length: 12 }, (_, idx) => ({
              id: `wall_${idx}`,
              start: { x: -246, y: 4, z: -246 },
              end: { x: 246, y: 4, z: -246 },
              width: 10.5,
              baseWidth: 13.5,
              topWidth: 9.0,
              outerBatter: 0.12,
              innerBatter: 0.22,
              height: 12.5,
              hasCrenellations: true,
            })),
            bastions: Array.from({ length: 16 }, (_, idx) => ({
              id: `bastion_${idx}`,
              x: 0,
              y: 4,
              z: -246,
              width: 12,
              depth: 8,
              height: 12.5,
              rotationY: 0,
            })),
            gatehouses: [
              {
                id: 'gate_south',
                name: '朱雀门',
                x: 0,
                y: 4,
                z: 246,
                width: 28,
                depth: 16,
                height: 22,
                rotationY: 0,
                archWidth: 10,
                archHeight: 8,
              },
            ],
            cornerTowers: Array.from({ length: 4 }, (_, idx) => ({
              id: `tower_${idx}`,
              x: 246,
              y: 4,
              z: 246,
              width: 18,
              height: 20,
              rotationY: 0,
              roofStyle: 'cruciform_xieshan' as const,
            })),
            barbicans: Array.from({ length: 4 }, (_, idx) => ({
              id: `barb_${idx}`,
              gateName: `门_${idx}`,
              x: 0,
              y: 4,
              z: 266,
              width: 36,
              depth: 26,
              height: 12.5,
              rotationY: 0,
              shape: 'square' as const,
              wallSegments: [],
              arrowTowerGate: {
                id: `arrow_${idx}`,
                name: `箭楼_${idx}`,
                x: 0,
                y: 4,
                z: 280,
                width: 22,
                depth: 12,
                height: 19,
                rotationY: 0,
                archWidth: 8,
                archHeight: 7,
              },
            })),
          },
          lifangWalls: Array.from({ length: 12 }, (_, idx) => ({
            id: `lf_${idx}`,
            start: { x: -120, y: 4, z: -80 + idx * 10 },
            end: { x: -40, y: 4, z: -80 + idx * 10 },
            width: 0.8,
            height: 3.4,
            hasCrenellations: false,
          })),
        }
      : {}),
    bridges: [
      {
        id: 'br_1',
        roadEdgeId: 're_bridge_1',
        start: { x: -30, y: 4, z: 0 },
        end: { x: 30, y: 4, z: 0 },
        deckPoints: [
          { x: -30, y: 4, z: 0 },
          { x: 0, y: 8, z: 0 },
          { x: 30, y: 4, z: 0 },
        ],
        width: 12,
        clearance: 5.5,
        piers: [],
        bridgeStyle: isAncient ? 'stone_arch' : isChicago ? 'chicago_bascule' : 'modern_girder',
        ...(isChicago ? { hasBridgehouses: true } : {}),
      },
    ],
    retainingWalls: [
      {
        id: 'rw_1',
        roadEdgeId: 're_1',
        start: { x: dx - 20, y: 9.2, z: dz },
        end: { x: dx + 20, y: 9.2, z: dz },
        topY: 9.2,
        baseY: 6.4,
        side: 'fill',
        material: isAncient ? 'stone' : 'concrete',
      },
    ],
    roadNodes: [],
    roadEdges: spec.geography.expressway?.enabled
      ? [
          {
            id: 're_ramp_1',
            from: 'rn_a',
            to: 'rn_b',
            tier: 'ramp',
            width: 7.5,
            sidewalkWidth: 0,
            districtId: did,
            layer: 1,
            isBridge: true,
            elevated: true,
            points: [
              { x: -100, y: 14, z: 40 },
              { x: -50, y: 9.5, z: 40 },
            ],
            corridorPolygon: [],
          },
        ]
      : [],
    intersections: [
      {
        id: 'ix_1',
        kind: spec.roadEngineering?.roundaboutEnabled ? 'roundabout' : 'standard',
        x: dx,
        y: 9.2,
        z: dz,
        radius: 14,
        tier: 'avenue',
        isSignalized: !spec.roadEngineering?.roundaboutEnabled,
        junctionPolygon: [
          { x: dx - 12, z: dz - 12 },
          { x: dx + 12, z: dz - 12 },
          { x: dx + 12, z: dz + 12 },
          { x: dx - 12, z: dz + 12 },
        ],
        curbArcs: [
          {
            points: [
              { x: dx + 6, y: 9.2, z: dz + 12 },
              { x: dx + 10, y: 9.2, z: dz + 10 },
              { x: dx + 12, y: 9.2, z: dz + 6 },
            ],
            radius: 10,
            armA: 're_1',
            armB: 're_2',
            tangentDot: 0.99,
          },
        ],
        sidewalkArcs: [],
        crosswalks: [
          { center: { x: dx + 8, y: 9.2, z: dz }, angleY: 0, width: 3.2, length: 12 },
          { center: { x: dx - 8, y: 9.2, z: dz }, angleY: 0, width: 3.2, length: 12 },
        ],
        stopLines: [
          {
            start: { x: dx + 10, y: 9.2, z: dz - 6 },
            end: { x: dx + 10, y: 9.2, z: dz },
            width: 0.5,
          },
        ],
        medianNoses: [],
        laneArrows: [{ position: { x: dx + 14, y: 9.2, z: dz - 3 }, angleY: 0, kind: 'straight' }],
        ...(spec.roadEngineering?.roundaboutEnabled
          ? { centralIsland: { radius: 8, polygon: [] } }
          : {}),
      },
      {
        id: 'ix_2',
        kind: 'standard',
        x: dx + 45,
        y: 9.0,
        z: dz + 30,
        radius: 8,
        tier: 'collector',
        isSignalized: true,
        junctionPolygon: [
          { x: dx + 37, z: dz + 22 },
          { x: dx + 53, z: dz + 22 },
          { x: dx + 53, z: dz + 38 },
          { x: dx + 37, z: dz + 38 },
        ],
        curbArcs: [
          {
            points: [
              { x: dx + 49, y: 9.0, z: dz + 36 },
              { x: dx + 51, y: 9.0, z: dz + 34 },
            ],
            radius: 6,
            armA: 're_2',
            armB: 're_3',
            tangentDot: 0.99,
          },
        ],
        sidewalkArcs: [],
        crosswalks: [
          {
            center: { x: dx + 45, y: 9.0, z: dz + 36 },
            angleY: Math.PI / 2,
            width: 2.8,
            length: 9,
          },
        ],
        stopLines: [],
        medianNoses: [],
        laneArrows: [],
      },
    ],
    blocks: [
      {
        id: 'blk.primary01',
        districtId: did,
        rawFace: [],
        polygon: [],
        holes: [],
        area: 4800,
        centroid: { x: dx, z: dz },
        meanElevation: 9.2,
        meanSlope: 0.06,
        isWaterfront: false,
        isParkBlock: false,
        ...(isChicago ? { isUrbanGround: true } : {}),
      },
      {
        id: 'blk.pocket01',
        districtId: did,
        rawFace: [],
        polygon: [],
        holes: [],
        area: 1800,
        centroid: { x: dx + 70, z: dz + 10 },
        meanElevation: 8.8,
        meanSlope: 0.04,
        isWaterfront: false,
        isParkBlock: true,
        isPocketPark: true,
      },
    ],
    parcels: [
      {
        id: 'pcl.primary01',
        blockId: 'blk.primary01',
        districtId: did,
        style: firstDistrict?.style ?? 'coastal_cbd',
        landUse: 'commercial',
        polygon: [],
        area: 920,
        centroid: { x: dx, z: dz },
        elevation: 9.2,
        slope: 0.06,
        frontEdge: [
          { x: dx - 13, z: dz + 12 },
          { x: dx + 13, z: dz + 12 },
        ],
        frontNormal: { x: 0, z: 1 },
        frontageWidth: 26,
        depth: 35,
        frontRoadId: 're_1',
        isConsolidated: true,
      },
    ],
    parcelHardscapes: [
      {
        parcelId: 'pcl.primary01',
        districtId: did,
        polygon: [],
        surface: isAncient ? 'courtyard_stone' : 'asphalt_parking',
        elevation: 9.2,
        parkingBays: isAncient
          ? []
          : [
              { center: { x: dx + 5, z: dz + 5 }, width: 2.6, depth: 5.2, rotationY: 0 },
              { center: { x: dx + 8, z: dz + 5 }, width: 2.6, depth: 5.2, rotationY: 0 },
              { center: { x: dx + 11, z: dz + 5 }, width: 2.6, depth: 5.2, rotationY: 0 },
            ],
      },
    ],
    buildings: isAncient
      ? [
          {
            id: 'bld.primary01',
            parcelId: 'pcl.primary01',
            blockId: 'blk.primary01',
            districtId: did,
            typology: 'imperial_hall',
            facadeStyle: 'ancient_vermilion_wood',
            skylineTier: 'low_civic',
            eraPalette: 'imperial_song',
            center: { x: dx, y: 9.2, z: dz },
            rotationY: 0,
            footprint: [],
            totalHeight: 18,
            floors: 2,
            plinthBands: [],
            parts: [],
            yingzao: {
              caiGrade: spec.ancientStandards?.imperialCaiGrade ?? 1,
              dynasty: spec.ancientStandards?.dynasty ?? 'song_yingzao',
              fenMeters: 0.01872,
              bays: 7,
              mingJian: 4.8,
              ciJian: 3.9,
              shaoJian: 3.2,
              colDiam: 0.65,
              colHeight: 4.5,
              ceJiao: 0.04,
              shengQi: 0.18,
              dougongHeight: 1.4,
              eaveOverhang: 2.4,
              plinthHeight: 1.8,
              roofStyle: 'double_wudian',
              juzheRatio: 0.3,
              purlins: [
                [0, 0],
                [0.33, 0.24],
                [0.67, 0.58],
                [1, 1],
              ],
              cornerLift: 0.65,
              cornerFlare: 0.8,
              hasChiwen: true,
              beastCount: 7,
              southFacing: true,
            },
          },
          {
            id: 'bld.shop01',
            parcelId: 'pcl.primary01',
            blockId: 'blk.primary01',
            districtId: did,
            typology: 'qilou_shophouse',
            facadeStyle: 'suzhou_white_plaster',
            skylineTier: 'shophouse',
            eraPalette: 'jiangnan_canal',
            center: { x: dx + 25, y: 9.0, z: dz + 10 },
            rotationY: 0,
            footprint: [],
            totalHeight: 8.5,
            floors: 2,
            plinthBands: [],
            parts: [],
          },
        ]
      : [
          {
            id: 'bld.primary01',
            parcelId: 'pcl.primary01',
            blockId: 'blk.primary01',
            districtId: did,
            typology: 'slender_point_tower',
            facadeStyle: 'bronze_curtain',
            skylineTier: 'landmark_tower',
            eraPalette: 'contemporary_bronze',
            center: { x: dx, y: 9.2, z: dz },
            rotationY: 0,
            footprint: [],
            totalHeight: 96,
            floors: 26,
            plinthBands: [],
            parts: [],
          },
          {
            id: 'bld.tower02',
            parcelId: 'pcl.primary01',
            blockId: 'blk.primary01',
            districtId: did,
            typology: 'coastal_skyscraper',
            facadeStyle: 'coastal_glass',
            skylineTier: 'landmark_tower',
            eraPalette: 'contemporary_glass',
            center: { x: dx + 48, y: 9.0, z: dz + 10 },
            rotationY: 0,
            footprint: [],
            totalHeight: 78,
            floors: 21,
            plinthBands: [],
            parts: [],
          },
          {
            id: 'bld.mid01',
            parcelId: 'pcl.primary01',
            blockId: 'blk.primary01',
            districtId: did,
            typology: 'perimeter_courtyard',
            facadeStyle: 'terracotta_brick',
            skylineTier: 'streetwall',
            eraPalette: 'historic_masonry',
            center: { x: dx - 28, y: 9.0, z: dz + 18 },
            rotationY: 0,
            footprint: [],
            totalHeight: 18,
            floors: 5,
            plinthBands: [],
            parts: [],
          },
        ],
    props: [],
    cameraPresets: [
      {
        id: 'overview',
        label: '全景鸟瞰',
        position: { x: 420, y: 310, z: 420 },
        target: { x: 0, y: 12, z: 0 },
        fov: 40,
      },
    ],
    validation: {
      ok: true,
      checkedAt: '2026-12-30T00:00:00.000Z',
      errorCount: 0,
      warningCount: 0,
      issues: [],
    },
    metrics: {
      totalMs: 42,
      stageMs: { terrain: 10, roads: 12, grading: 4, parcels: 8, buildings: 8 },
      counts: {
        districts: spec.districts.length,
        roadNodes: 48,
        roadEdges: 72,
        bridges: spec.geography.river.bridges,
        intersections: 2,
        retainingWalls: 1,
        parcelHardscapes: 1,
        blocks: 26,
        parcels: 138,
        buildings: 134,
        buildingParts: 615,
        props: 260,
      },
    },
  };
}

function makeToolCallResponse(
  name: string,
  args: unknown,
  options?: { id?: string; content?: string },
): Response {
  const payload = {
    choices: [
      {
        message: {
          role: 'assistant',
          content: options?.content ?? '',
          tool_calls: [
            {
              id: options?.id ?? 'call_test_1',
              type: 'function',
              function: {
                name,
                arguments: typeof args === 'string' ? args : JSON.stringify(args),
              },
            },
          ],
        },
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('T1 — V4/Chicago Determinism, flagship archetypes, Zod validation & quick prompts', () => {
  it('defaults to Chicago Loop (modern_coastal_city) and deterministically crafts all archetypes', () => {
    expect(DEFAULT_WORLD_SPEC.name).toBe('芝加哥卢普区 · 滨水城');
    expect(DEFAULT_WORLD_SPEC.geography.cityLayoutMode).toBe('chicago_loop');
    expect(DEFAULT_WORLD_SPEC.geography.river.branchMode).toBe('chicago_y');
    expect(DEFAULT_WORLD_SPEC.geography.elevatedLoop?.enabled).toBe(true);
    expect(DEFAULT_WORLD_SPEC.morphology?.archetypeId).toBe('manhattan_avenues');

    const archetypePrompts: Array<{ prompt: string; expectedName: string }> = [
      { prompt: '切换为芝加哥卢普区（密歇根湖+Y形芝加哥河+L线轻轨）', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: '芝加哥', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: 'Chicago Loop', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: '密歇根湖', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: '切换为中式古城（护城河+城墙+四合院+黄昏）', expectedName: '中式古城' },
      { prompt: '长安', expectedName: '中式古城' },
      { prompt: '平遥', expectedName: '中式古城' },
      { prompt: 'Build a Chinese ancient city', expectedName: '中式古城' },
      { prompt: '现代海滨城市', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: 'Generate a modern coastal city', expectedName: '芝加哥卢普区 · 滨水城' },
      { prompt: '生成一座依山傍水的山谷古镇', expectedName: '山谷古镇' },
      { prompt: '生成一座滨海未来城', expectedName: '滨海未来城' },
      { prompt: '生成一座滨江山城', expectedName: '滨江山城' },
      { prompt: '生成一座粉墙黛瓦的江南水乡，并切换为璀璨夜景', expectedName: '江南水乡' },
      { prompt: '生成一座梯田山地村落', expectedName: '山地村落' },
      { prompt: '打造一座未来赛博都市', expectedName: '未来赛博都市' },
    ];

    for (const { prompt, expectedName } of archetypePrompts) {
      const a = parseOfflineIntent(prompt, DEFAULT_WORLD_SPEC);
      const b = parseOfflineIntent(prompt, DEFAULT_WORLD_SPEC);
      expect(a.mode, `Prompt "${prompt}" expected replace_spec`).toBe('replace_spec');
      expect(a.nextSpec?.name).toBe(expectedName);
      expect(WorldSpecSchema.safeParse(a.nextSpec).success).toBe(true);
      expect(canonicalize(a.nextSpec)).toBe(canonicalize(b.nextSpec));
    }
  });

  it('executes all 8 curated V4 QUICK_PROMPTS cleanly from both flagship presets', async () => {
    expect(QUICK_PROMPTS).toHaveLength(8);

    const presets = [
      {
        spec: WORLD_PRESETS.modern_coastal_city,
        selection: {
          kind: 'building' as const,
          id: 'bld.primary01',
          districtId: 'd_coastal_cbd',
          label: '海湾商务塔',
        },
      },
      {
        spec: WORLD_PRESETS.chinese_ancient_city,
        selection: {
          kind: 'building' as const,
          id: 'bld.primary01',
          districtId: 'd_imperial_axis',
          label: '中轴正殿',
        },
      },
    ];

    for (const { spec, selection } of presets) {
      const scene = makeStubScene(spec);
      for (const item of QUICK_PROMPTS) {
        const res = await executeCityChatTurn({
          prompt: item.prompt,
          spec,
          scene,
          history: [],
          selection,
          config: { mode: 'offline' },
        });
        expect(res.ok, `[${spec.name}] Quick prompt "${item.label}" failed: ${res.summary}`).toBe(
          true,
        );
        expect(res.modeUsed).toBe('offline-fallback');
        expect(res.warning).toBeUndefined();
        expect(WorldSpecSchema.safeParse(res.nextSpec).success).toBe(true);
      }
    }
  });

  it('exposes whitelisted tools & documents all 19 V4 PatchOps and 12 Busquets Grid Archetypes', () => {
    const toolNames = LLM_TOOLS.map((t) => t.function.name);
    expect(toolNames).toEqual(['patch_world_spec', 'generate_world_spec']);
    const patchTool = LLM_TOOLS[0].function.parameters as {
      properties: { ops: { items: { properties: { op: { enum: string[] } } } } };
    };
    expect(patchTool.properties.ops.items.properties.op.enum).toHaveLength(19);
    expect(patchTool.properties.ops.items.properties.op.enum).toContain('set_morphology');
    expect(SYSTEM_PROMPT).toContain('set_morphology');
    for (const id of GRID_ARCHETYPE_IDS) {
      expect(SYSTEM_PROMPT).toContain(id);
    }
  });
});

describe('T2 / T6 — V4 Transactional patch engine (all 19 ops) & atomic lock protection', () => {
  it('applies 19th PatchOp set_morphology with crisp Chinese diffSummary and validates bounds', () => {
    const res = applyTransactionalPatch(DEFAULT_WORLD_SPEC, [
      {
        op: 'set_morphology',
        patch: {
          archetypeId: 'barcelona_eixample',
          parcelGrainDiversity: 0.84,
          skylineContrast: 0.85,
          typologyMixing: 0.9,
          voidRatio: 0.22,
          towerSeparationM: 42,
        },
      },
    ]);

    expect(res.ok).toBe(true);
    expect(res.appliedOps).toHaveLength(1);
    expect(res.diffSummary[0]).toContain('调整城市形态 (Urban Grids)');
    expect(res.diffSummary[0]).toContain('巴塞罗那拓展区');
    expect(res.diffSummary[0]).toContain('天际线反差 0.85');
    expect(res.diffSummary[0]).toContain('塔楼间距 42m');
    expect(res.diffSummary[0]).toContain('留白率 22%');
    expect(res.spec.morphology?.archetypeId).toBe('barcelona_eixample');
    expect(res.spec.morphology?.towerSeparationM).toBe(42);
    expect(res.spec.morphology?.voidRatio).toBe(0.22);

    // Out-of-range voidRatio or towerSeparationM fails upfront without mutating spec
    const badMorph = {
      op: 'set_morphology',
      patch: { voidRatio: 0.9, towerSeparationM: 10 },
    } as unknown as PatchOp;
    const rejected = applyTransactionalPatch(DEFAULT_WORLD_SPEC, [badMorph]);
    expect(rejected.ok).toBe(false);
    expect(rejected.spec).toBe(DEFAULT_WORLD_SPEC);
    expect(rejected.conflicts[0]?.code).toBe('SCHEMA_INVALID');
  });

  it('rolls back multi-op V4 set_morphology + locked update_district atomically bit-for-bit', () => {
    // In Chicago Loop preset, east-most non-park district is d_marina_promenade (x=40)
    const locked = applyTransactionalPatch(DEFAULT_WORLD_SPEC, [
      {
        op: 'lock_entity',
        lock: {
          entityId: 'd_marina_promenade',
          kind: 'district',
          scope: 'all',
          reason: '锁定北河滨金融区',
        },
      },
    ]);
    expect(locked.ok).toBe(true);

    const beforeCanonical = canonicalize(locked.spec);
    const beforeFingerprint = fingerprintOf(locked.spec);

    // "参考巴塞罗那拓展区围合街区改造东岸" emits set_morphology + update_district(d_marina_promenade) -> MUST roll back!
    const intent = parseOfflineIntent('参考巴塞罗那拓展区围合街区改造东岸', locked.spec);
    expect(intent.ops.some((o) => o.op === 'set_morphology')).toBe(true);
    expect(intent.ops.some((o) => o.op === 'update_district')).toBe(true);

    const blocked = applyTransactionalPatch(locked.spec, intent.ops);
    expect(blocked.ok).toBe(false);
    expect(blocked.appliedOps).toEqual([]);
    expect(blocked.diffSummary).toEqual([]);
    expect(blocked.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ENTITY_LOCKED',
          entityId: 'd_marina_promenade',
        }),
      ]),
    );
    expect(blocked.spec).toBe(locked.spec);
    expect(canonicalize(blocked.spec)).toBe(beforeCanonical);
    expect(fingerprintOf(blocked.spec)).toBe(beforeFingerprint);
  });

  it('applies Chicago Loop elevatedLoop & river branchMode patches cleanly', () => {
    const res = applyTransactionalPatch(DEFAULT_WORLD_SPEC, [
      { op: 'set_geography', patch: { elevatedLoop: { enabled: false } } },
      { op: 'set_river', patch: { branchMode: 'single' } },
    ]);
    expect(res.ok).toBe(true);
    expect(res.diffSummary[0]).toContain('环形高架轻轨 (L线) → 关闭');
    expect(res.diffSummary[1]).toContain('单干道河道');
    expect(res.spec.geography.elevatedLoop?.enabled).toBe(false);
    expect(res.spec.geography.river.branchMode).toBe('single');
  });

  it('applies V3 set_ancient_standards, set_road_engineering & set_parcel_detail cleanly', () => {
    const res = applyTransactionalPatch(WORLD_PRESETS.chinese_ancient_city, [
      {
        op: 'set_ancient_standards',
        patch: {
          enabled: true,
          dynasty: 'ming_qing',
          imperialCaiGrade: 2,
          barbicanEnabled: true,
          barbicanShape: 'semicircular',
        },
      },
      {
        op: 'set_road_engineering',
        patch: {
          filletRadiiByTier: { arterial: 12, avenue: 14 },
          roundaboutEnabled: true,
          expresswayRamps: true,
        },
      },
      {
        op: 'set_parcel_detail',
        patch: {
          hardscapeCoverage: 0.88,
          parkingEnabled: true,
          drivewayEnabled: true,
          courtyardMode: 'authentic_siheyuan',
        },
      },
    ]);

    expect(res.ok).toBe(true);
    expect(res.diffSummary[0]).toContain('明清《工程做法》');
    expect(res.diffSummary[1]).toContain('大道 14m');
    expect(res.diffSummary[1]).toContain('主干道 12m');
    expect(res.diffSummary[2]).toContain('硬质铺装率 → 88%');
  });
});

describe('T3 — V4 Urban Grids Spatial Summary & CN+EN Conversational Intents', () => {
  it('buildSpatialSummary includes the compact 城市形态 line alongside 营造法式 & 市政工程', () => {
    const coastalScene = makeStubScene(WORLD_PRESETS.modern_coastal_city);
    const coastalSel: SelectedContext = {
      kind: 'building',
      id: 'bld.primary01',
      districtId: 'd_coastal_cbd',
      label: '海湾金融塔',
    };
    const coastalSummary = buildSpatialSummary(
      WORLD_PRESETS.modern_coastal_city,
      coastalScene,
      coastalSel,
    );
    expect(coastalSummary).toContain('芝加哥卢普区 · 滨水城');
    expect(coastalSummary).toContain('chicago_loop');
    expect(coastalSummary).toContain('chicago_y');
    expect(coastalSummary).toContain('芝加哥滨水与轨交:');
    expect(coastalSummary).toContain('滨河步道=2段');
    expect(coastalSummary).toContain('钢桁架开启桥=1座');
    expect(coastalSummary).toContain('环形高架L线=开启(净空5.8m)');
    expect(coastalSummary).toContain('CTA高架站=2座(State/Lake/Adams/Wabash)');
    expect(coastalSummary).toContain('湖滨喷泉=1座');
    expect(coastalSummary).toContain('城市形态:');
    expect(coastalSummary).toContain('曼哈顿大道网格(manhattan_avenues)');
    expect(coastalSummary).toContain('高度CV=');
    expect(coastalSummary).toContain('建筑类型=3种/立面=3种');
    expect(coastalSummary).toContain('口袋公园=1座');
    expect(coastalSummary).toContain('高塔(2座)间距=实测min=49.0m');
    expect(coastalSummary).toContain('tier=landmark_tower');
    expect(coastalSummary).toContain('era=contemporary_bronze');
    expect(coastalSummary).toContain('市政工程:');

    const ancientScene = makeStubScene(WORLD_PRESETS.chinese_ancient_city);
    const ancientSummary = buildSpatialSummary(
      WORLD_PRESETS.chinese_ancient_city,
      ancientScene,
      null,
    );
    expect(ancientSummary).toContain('营造法式:');
    expect(ancientSummary).toContain('城市形态:');
    expect(ancientSummary).toContain('口袋公园=1座');
  });

  it('parses all V4 Busquets Urban Grids CN+EN conversational prompts accurately', () => {
    // 1. Barcelona Eixample east-bank courtyard transformation
    const barca = parseOfflineIntent(
      '参考巴塞罗那拓展区围合街区改造东岸',
      WORLD_PRESETS.modern_coastal_city,
    );
    expect(barca.mode).toBe('patch');
    expect(PatchBatchSchema.safeParse({ ops: barca.ops }).success).toBe(true);
    const barcaApplied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, barca.ops);
    expect(barcaApplied.ok).toBe(true);
    expect(barcaApplied.spec.morphology?.archetypeId).toBe('barcelona_eixample');
    expect(
      barcaApplied.spec.districts.some(
        (d) => d.archetypeId === 'barcelona_eixample' && d.style === 'courtyard',
      ),
    ).toBe(true);

    // 2. Vancouver False Creek tower separation & West CBD skyline rhythm
    const vanc = parseOfflineIntent(
      '参考温哥华塔楼间距拉开西岸CBD天际线层次',
      WORLD_PRESETS.modern_coastal_city,
    );
    const vancApplied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, vanc.ops);
    expect(vancApplied.ok).toBe(true);
    expect(vancApplied.spec.morphology?.archetypeId).toBe('vancouver_false_creek');
    expect(vancApplied.spec.morphology?.towerSeparationM).toBeGreaterThanOrEqual(46);
    expect(vancApplied.spec.morphology?.skylineContrast).toBeGreaterThanOrEqual(0.9);
    expect(
      vancApplied.spec.districts.find((d) => d.id === 'd_coastal_cbd')?.archetypeId,
    ).toBe('vancouver_false_creek');

    // 3. Savannah cellular pocket parks & figure-ground void ratio
    const sav = parseOfflineIntent(
      '参考萨凡纳增加街区口袋公园提高图底留白',
      WORLD_PRESETS.modern_coastal_city,
    );
    expect(sav.ops).toHaveLength(1);
    expect(sav.ops[0]?.op).toBe('set_morphology');
    const savApplied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, sav.ops);
    expect(savApplied.ok).toBe(true);
    expect(savApplied.spec.morphology?.archetypeId).toBe('savannah_wards');
    expect(savApplied.spec.morphology?.voidRatio).toBeGreaterThanOrEqual(0.28);

    // 4. Increase skyline contrast & typology mixing
    const contrastMix = parseOfflineIntent(
      '增大天际线反差和建筑风格混搭',
      WORLD_PRESETS.modern_coastal_city,
    );
    expect(contrastMix.ops).toHaveLength(1);
    const cmApplied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, contrastMix.ops);
    expect(cmApplied.ok).toBe(true);
    expect(cmApplied.spec.morphology?.skylineContrast).toBeGreaterThanOrEqual(0.9);
    expect(cmApplied.spec.morphology?.typologyMixing).toBeGreaterThanOrEqual(0.92);

    // 5. Ancient city main-street shophouses + Suzhou white-plaster water lanes
    const ancientMix = parseOfflineIntent(
      '古城主街增加两层前店后宅商铺与苏式粉墙黛瓦水巷',
      WORLD_PRESETS.chinese_ancient_city,
    );
    const ancientApplied = applyTransactionalPatch(WORLD_PRESETS.chinese_ancient_city, ancientMix.ops);
    expect(ancientApplied.ok).toBe(true);
    expect(ancientApplied.spec.morphology?.archetypeId).toBe('suzhou_water_grid');
    expect(ancientApplied.spec.morphology?.typologyMixing).toBeGreaterThanOrEqual(0.9);
    expect(ancientApplied.spec.parcelDetail?.courtyardMode).toBe('authentic_siheyuan');

    // 6. Named Busquets archetype mapping sweep (CN + EN)
    const archetypeChecks: Array<[string, string]> = [
      ['参考曼哈顿增大地块粒度', 'manhattan_avenues'],
      ['参考旧金山滨水网格', 'san_francisco_embarcadero'],
      ['参考青岛浮山湾拉开天际线', 'qingdao_fushan_bay'],
      ['参考厦门环岛路骑楼街区', 'xiamen_huandao'],
      ['参考陆家嘴混合核心', 'shanghai_lujiazui_hybrid'],
      ['参考唐长安里坊制布局', 'changan_lifang'],
      ['参考北京胡同四合院肌理', 'beijing_hutong_siheyuan'],
      ['参考京都京町家细粒度地块', 'kyoto_machiya'],
    ];
    for (const [prompt, expectedId] of archetypeChecks) {
      const parsed = parseOfflineIntent(prompt, WORLD_PRESETS.modern_coastal_city);
      expect(parsed.mode, `Prompt "${prompt}" should patch morphology`).toBe('patch');
      const applied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, parsed.ops);
      expect(applied.ok).toBe(true);
      expect(applied.spec.morphology?.archetypeId).toBe(expectedId);
    }

    // 7. English Urban Grids morphology prompt
    const enMorph = parseOfflineIntent(
      'Inspired by Vancouver, set tower separation to 52m, void ratio to 28%, increase skyline contrast and typology mixing',
      WORLD_PRESETS.modern_coastal_city,
    );
    const enApplied = applyTransactionalPatch(WORLD_PRESETS.modern_coastal_city, enMorph.ops);
    expect(enApplied.ok).toBe(true);
    expect(enApplied.spec.morphology?.archetypeId).toBe('vancouver_false_creek');
    expect(enApplied.spec.morphology?.towerSeparationM).toBe(52);
    expect(enApplied.spec.morphology?.voidRatio).toBe(0.28);
    expect(enApplied.spec.morphology?.skylineContrast).toBeGreaterThanOrEqual(0.9);
  });

  it('retains V3 《营造法式》 & CS2 municipal road engineering intent parsing', () => {
    const song = parseOfflineIntent(
      '按宋代营造法式一等材重建皇城正殿并加修瓮城',
      WORLD_PRESETS.chinese_ancient_city,
    );
    expect(song.ops).toEqual([
      {
        op: 'set_ancient_standards',
        patch: expect.objectContaining({
          dynasty: 'song_yingzao',
          imperialCaiGrade: 1,
          dougongEnabled: true,
          xumizuoEnabled: true,
          barbicanEnabled: true,
        }),
      },
    ]);

    const road = parseOfflineIntent(
      '加大主干道交叉口转弯倒角半径至12m，中心改为现代环岛，补齐高架上下匝道',
      WORLD_PRESETS.modern_coastal_city,
    );
    expect(road.ops).toEqual([
      {
        op: 'set_road_engineering',
        patch: {
          filletRadiiByTier: { arterial: 12, avenue: 14 },
          roundaboutEnabled: true,
          expresswayRamps: true,
        },
      },
    ]);

    // Chicago Loop incremental commands
    const closeLoop = parseOfflineIntent('关闭环形高架轻轨 (L线)', DEFAULT_WORLD_SPEC);
    expect(closeLoop.mode).toBe('patch');
    expect(closeLoop.ops).toEqual([
      { op: 'set_geography', patch: { elevatedLoop: { enabled: false } } },
    ]);

    const openLoop = parseOfflineIntent('开启高架轻轨 L线，净空改为 6.5m', DEFAULT_WORLD_SPEC);
    expect(openLoop.mode).toBe('patch');
    expect(openLoop.ops).toEqual([
      { op: 'set_geography', patch: { elevatedLoop: { enabled: true, clearanceY: 6.5 } } },
    ]);

    const singleRiver = parseOfflineIntent('芝加哥河切换单干道', DEFAULT_WORLD_SPEC);
    expect(singleRiver.mode).toBe('patch');
    expect(singleRiver.ops).toEqual([
      { op: 'set_river', patch: { enabled: true, branchMode: 'single' } },
    ]);

    const yRiver = parseOfflineIntent('芝加哥河切换 Y 形汇流', DEFAULT_WORLD_SPEC);
    expect(yRiver.mode).toBe('patch');
    expect(yRiver.ops).toEqual([
      { op: 'set_river', patch: { enabled: true, branchMode: 'chicago_y' } },
    ]);

    // Contextual Chicago night lighting: patches on Chicago Loop, replaces when starting on ancient city
    const chicagoNightOnLoop = parseOfflineIntent(
      '切到夜景看芝加哥河倒影和威利斯大厦',
      DEFAULT_WORLD_SPEC,
    );
    expect(chicagoNightOnLoop.mode).toBe('patch');
    expect(chicagoNightOnLoop.ops).toEqual([{ op: 'set_atmosphere', atmosphere: 'night' }]);

    const chicagoNightFromAncient = parseOfflineIntent(
      '切到夜景看芝加哥河倒影和威利斯大厦',
      WORLD_PRESETS.chinese_ancient_city,
    );
    expect(chicagoNightFromAncient.mode).toBe('replace_spec');
    expect(chicagoNightFromAncient.nextSpec?.geography.cityLayoutMode).toBe('chicago_loop');
    expect(chicagoNightFromAncient.nextSpec?.atmosphere).toBe('night');
  });
});

describe('T4 / T5 — Mocked fetch LLM client (V4 set_morphology, self-repair, lock rejection & fallback)', () => {
  const scene = makeStubScene(DEFAULT_WORLD_SPEC);

  it('executes llm-proxy patch_world_spec happy path with V4 set_morphology & 城市形态 context', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeToolCallResponse(
        'patch_world_spec',
        {
          ops: [
            {
              op: 'set_morphology',
              patch: {
                archetypeId: 'vancouver_false_creek',
                skylineContrast: 0.92,
                towerSeparationM: 48,
                voidRatio: 0.25,
              },
            },
            {
              op: 'update_district',
              id: 'd_coastal_cbd',
              patch: { archetypeId: 'vancouver_false_creek', minFloors: 3, maxFloors: 36 },
            },
          ],
          summary: '按温哥华点式塔楼原型拉开西岸天际线反差与塔楼间距',
        },
        { content: '按 Urban Grids 温哥华原型调节塔楼间距与留白率。' },
      ),
    );

    const longHistory: ChatTurnMessage[] = Array.from({ length: 18 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `历史消息 #${i + 1}`,
    }));

    const config: LlmConfig = { mode: 'proxy', proxyUrl: '/api/llm', model: 'gpt-4o-mini' };
    const res = await executeCityChatTurn({
      prompt: '参考温哥华塔楼间距拉开西岸CBD天际线层次',
      spec: DEFAULT_WORLD_SPEC,
      scene,
      history: longHistory,
      selection: { kind: 'district', id: 'd_coastal_cbd', districtId: 'd_coastal_cbd' },
      config,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      messages: Array<{ role: string; content: string }>;
      tools: Array<{ function: { name: string } }>;
    };
    expect(body.messages).toHaveLength(14);
    expect(body.messages[body.messages.length - 1].content).toContain('城市形态:');

    expect(res.ok).toBe(true);
    expect(res.modeUsed).toBe('llm-proxy');
    expect(res.nextSpec.morphology?.archetypeId).toBe('vancouver_false_creek');
    expect(res.nextSpec.morphology?.towerSeparationM).toBe(48);
    expect(res.nextSpec.districts.find((d) => d.id === 'd_coastal_cbd')?.archetypeId).toBe(
      'vancouver_false_creek',
    );
  });

  it('performs 1 automatic Zod self-repair retry when V4 set_morphology fails validation', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeToolCallResponse(
          'patch_world_spec',
          {
            ops: [{ op: 'set_morphology', patch: { voidRatio: 0.95, towerSeparationM: 5 } }],
          },
          { id: 'call_bad_v4' },
        ),
      )
      .mockResolvedValueOnce(
        makeToolCallResponse(
          'patch_world_spec',
          {
            ops: [
              {
                op: 'set_morphology',
                patch: { archetypeId: 'savannah_wards', voidRatio: 0.28, towerSeparationM: 42 },
              },
            ],
            summary: '已修正留白率至 28% 并按萨凡纳原型增设口袋公园',
          },
          { id: 'call_fixed_v4' },
        ),
      );

    const res = await executeCityChatTurn({
      prompt: '参考萨凡纳提高留白率',
      spec: DEFAULT_WORLD_SPEC,
      scene,
      history: [],
      config: { mode: 'proxy' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.ok).toBe(true);
    expect(res.modeUsed).toBe('llm-proxy');
    expect(res.nextSpec.morphology?.voidRatio).toBe(0.28);
    expect(res.nextSpec.morphology?.towerSeparationM).toBe(42);
  });

  it('enforces entity locks strictly on LLM proxy V4 outputs and falls back honestly on 503', async () => {
    const lockedSpec = applyTransactionalPatch(DEFAULT_WORLD_SPEC, [
      {
        op: 'lock_entity',
        lock: {
          entityId: 'd_coastal_cbd',
          kind: 'district',
          scope: 'all',
          reason: '锁定海湾商务区',
        },
      },
    ]).spec;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeToolCallResponse('patch_world_spec', {
        ops: [
          { op: 'set_morphology', patch: { skylineContrast: 0.95 } },
          { op: 'update_district', id: 'd_coastal_cbd', patch: { style: 'ancient_canal' } },
        ],
        summary: '修改海湾商务区风格',
      }),
    );

    const blocked = await executeCityChatTurn({
      prompt: '把西岸改成水乡',
      spec: lockedSpec,
      scene: makeStubScene(lockedSpec),
      history: [],
      config: { mode: 'proxy' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(blocked.ok).toBe(false);
    expect(blocked.conflicts[0]?.code).toBe('ENTITY_LOCKED');
    expect(canonicalize(blocked.nextSpec)).toBe(canonicalize(lockedSpec));

    // Proxy 503 -> honest offline fallback still handles V4 Urban Grids prompts
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Server missing OPENAI_API_KEY' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const fallback = await executeCityChatTurn({
      prompt: '参考萨凡纳增加街区口袋公园提高图底留白',
      spec: DEFAULT_WORLD_SPEC,
      scene,
      history: [],
      config: { mode: 'proxy' },
    });
    expect(fallback.ok).toBe(true);
    expect(fallback.modeUsed).toBe('offline-fallback');
    expect(fallback.warning).toContain('503');
    expect(fallback.nextSpec.morphology?.archetypeId).toBe('savannah_wards');
  });
});
