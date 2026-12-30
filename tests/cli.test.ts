import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runCli, type CliIo } from '../src/cli/commands';
import * as validateMod from '../src/core/pcg/validate';
import { WORLD_SPEC_VERSION, WorldSpecSchema } from '../src/core/schema/worldSpec';

const REPO_ROOT = resolve(__dirname, '..');
const BIN_PATH = resolve(REPO_ROOT, 'bin', 'worldcraft.mjs');
const BUNDLE_PATH = resolve(REPO_ROOT, 'dist-cli', 'worldcraft.mjs');

let workDir = '';

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'worldcraft-cli-test-'));
});

afterAll(() => {
  if (workDir && existsSync(workDir)) {
    rmSync(workDir, { recursive: true, force: true });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function invokeCli(
  argv: string[],
  overrides?: Partial<CliIo>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    cwd: workDir,
    env: {},
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
    ...overrides,
  });
  return { code, stdout, stderr };
}

function runCliSubprocess(argv: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [BIN_PATH, ...argv], {
    cwd: workDir,
    encoding: 'utf8',
    timeout: 60_000,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

/** Extracts the JSON chunk from a glTF 2.0 binary `.glb` buffer. */
function readGlbJsonChunk(glbBuf: Buffer): Record<string, unknown> {
  expect(glbBuf.readUInt32LE(0)).toBe(0x46546c67); // "glTF"
  expect(glbBuf.readUInt32LE(4)).toBe(2);
  expect(glbBuf.readUInt32LE(8)).toBe(glbBuf.byteLength);
  const jsonLen = glbBuf.readUInt32LE(12);
  const jsonType = glbBuf.readUInt32LE(16);
  expect(jsonType).toBe(0x4e4f534a); // "JSON"
  const rawJson = glbBuf.subarray(20, 20 + jsonLen).toString('utf8').trim();
  return JSON.parse(rawJson) as Record<string, unknown>;
}

describe('Agent CLI — presets, archetypes, schema (19 PatchOps + 17 strict codes), skill-path & help', () => {
  it('lists all 5 presets with V3/V4 classical, road & morphology metadata', async () => {
    const res = await invokeCli(['presets', '--json']);
    expect(res.code).toBe(0);
    const data = JSON.parse(res.stdout) as {
      ok: boolean;
      count: number;
      presets: Array<{
        id: string;
        aliases: string[];
        name: string;
        isDefault: boolean;
        cityLayoutMode: string | null;
        features: string[];
      }>;
    };
    expect(data.ok).toBe(true);
    expect(data.count).toBe(5);
    const ids = data.presets.map((p) => p.id);
    expect(ids).toEqual([
      'modern_coastal_city',
      'chinese_ancient_city',
      'binjiang_mountain_city',
      'valley_ancient_town',
      'coastal_future_city',
    ]);
    expect(data.presets[0].isDefault).toBe(true);
    expect(data.presets[0].name).toBe('芝加哥卢普区 · 滨水城');
    expect(data.presets[0].aliases).toContain('chicago_loop');
    expect(data.presets[0].cityLayoutMode).toBe('chicago_loop');
    expect(data.presets[0].features.some((f) => f === 'layout(chicago_loop)')).toBe(true);
    expect(data.presets[0].features.some((f) => f.startsWith('elevatedLoop('))).toBe(true);
    expect(data.presets[0].features.some((f) => f.startsWith('river(chicago_y,'))).toBe(true);
    expect(data.presets[0].features.some((f) => f.startsWith('roadEng('))).toBe(true);
    expect(data.presets[0].features.some((f) => f.startsWith('morphology('))).toBe(true);
    expect(data.presets[1].name).toBe('中式古城');
    expect(data.presets[1].features.some((f) => f.startsWith('fortifications('))).toBe(true);
    expect(data.presets[1].features.some((f) => f.startsWith('yingzao('))).toBe(true);
  });

  it('lists all 12 Busquets Urban Grid archetypes and prints full quantitative profile via --id', async () => {
    const listRes = await invokeCli(['archetypes', '--json']);
    expect(listRes.code).toBe(0);
    const listData = JSON.parse(listRes.stdout) as {
      ok: boolean;
      count: number;
      archetypes: Array<{ id: string; name: string; typologyCount: number; materialCount: number }>;
    };
    expect(listData.ok).toBe(true);
    expect(listData.count).toBe(12);
    const ids = listData.archetypes.map((a) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'barcelona_eixample',
        'savannah_wards',
        'manhattan_avenues',
        'vancouver_false_creek',
        'qingdao_fushan_bay',
        'changan_lifang',
        'beijing_hutong_siheyuan',
        'suzhou_water_grid',
      ]),
    );

    const detailRes = await invokeCli(['archetypes', '--id', 'vancouver_false_creek', '--json']);
    expect(detailRes.code).toBe(0);
    const detailData = JSON.parse(detailRes.stdout) as {
      ok: boolean;
      archetype: {
        id: string;
        typologyMix: Record<string, number>;
        materialPaletteMix: Record<string, number>;
        provenanceNote: string;
      };
    };
    expect(detailData.ok).toBe(true);
    expect(detailData.archetype.id).toBe('vancouver_false_creek');
    expect(Object.keys(detailData.archetype.typologyMix).length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(detailData.archetype.materialPaletteMix).length).toBeGreaterThanOrEqual(3);
    expect(detailData.archetype.provenanceNote.length).toBeGreaterThan(10);

    const badRes = await invokeCli(['archetypes', '--id', 'atlantis_grid']);
    expect(badRes.code).toBe(1);
    expect(JSON.parse(badRes.stdout).code).toBe('UNKNOWN_ARCHETYPE');
  });

  it('outputs complete WorldSpec, all 19 PatchOps, 20 typologies, 18 facades, 9 roadTiers & --target audit (17 strict codes)', async () => {
    const allRes = await invokeCli(['schema', '--target', 'all']);
    expect(allRes.code).toBe(0);
    const allData = JSON.parse(allRes.stdout) as {
      ok: boolean;
      worldSpecVersion: string;
      patchOpCount: number;
      patchOpTypes: string[];
      worldSpec: {
        properties: {
          geography: { properties: Record<string, unknown> };
          [key: string]: unknown;
        };
      };
      audit: { strictCodeCount: number; strictCodes: Array<{ code: string }> };
      enums: {
        presets: Array<{ id: string }>;
        presetAliases: Record<string, string>;
        gridArchetypes: Array<{ id: string }>;
        cityLayoutModes: string[];
        riverBranchModes: string[];
        districtStyles: Array<{ value: string }>;
        buildingTypologies: string[];
        facadeStyles: string[];
        roadTiers: string[];
        roadPatterns: Array<{ value: string }>;
        atmospheres: Array<{ value: string }>;
        ancientDynasties: Array<{ value: string }>;
      };
    };
    expect(allData.ok).toBe(true);
    expect(allData.worldSpecVersion).toBe(WORLD_SPEC_VERSION);
    expect(allData.patchOpCount).toBe(19);
    expect(allData.patchOpTypes).toContain('set_morphology');
    expect(allData.patchOpTypes).toContain('set_ancient_standards');
    expect(allData.patchOpTypes).toContain('set_road_engineering');
    expect(allData.patchOpTypes).toContain('set_parcel_detail');
    expect(allData.worldSpec.properties).toHaveProperty('morphology');
    expect(allData.worldSpec.properties).toHaveProperty('ancientStandards');
    expect(allData.worldSpec.properties).toHaveProperty('roadEngineering');
    expect(allData.worldSpec.properties).toHaveProperty('parcelDetail');
    expect(allData.worldSpec.properties.geography.properties).toHaveProperty('cityLayoutMode');
    expect(allData.worldSpec.properties.geography.properties).toHaveProperty('elevatedLoop');
    expect(allData.audit.strictCodeCount).toBe(17);
    expect(allData.enums.gridArchetypes).toHaveLength(12);
    expect(allData.enums.presetAliases).toEqual({ chicago_loop: 'modern_coastal_city' });
    expect(allData.enums.cityLayoutModes).toContain('chicago_loop');
    expect(allData.enums.riverBranchModes).toEqual(['single', 'chicago_y']);
    expect(allData.enums.roadTiers).toHaveLength(9);
    expect(allData.enums.roadTiers).toContain('elevated_rail');
    expect(allData.enums.buildingTypologies).toHaveLength(20);
    expect(allData.enums.buildingTypologies).toEqual(
      expect.arrayContaining([
        'slender_point_tower',
        'perimeter_courtyard',
        'qilou_shophouse',
        'civic_pavilion',
        'mansion_multi_court',
        'chicago_school_block',
        'art_deco_setback',
        'miesian_plaza_tower',
        'bundled_tube_supertall',
      ]),
    );
    expect(allData.enums.facadeStyles).toHaveLength(18);
    expect(allData.enums.facadeStyles).toEqual(
      expect.arrayContaining([
        'bronze_curtain',
        'terracotta_brick',
        'suzhou_white_plaster',
        'warm_limestone',
        'miesian_dark_steel',
        'chicago_terracotta',
        'art_deco_limestone',
      ]),
    );
    expect(allData.enums.districtStyles).toHaveLength(10);
    expect(allData.enums.roadPatterns).toHaveLength(4);
    expect(allData.enums.atmospheres).toHaveLength(3);
    expect(allData.enums.ancientDynasties).toHaveLength(2);
    expect(allData.enums.presets).toHaveLength(5);

    const auditOnly = await invokeCli(['schema', '--target', 'audit']);
    expect(auditOnly.code).toBe(0);
    const auditData = JSON.parse(auditOnly.stdout) as {
      audit: { strictCodeCount: number; strictCodes: Array<{ code: string }> };
      worldSpec?: unknown;
      patchOps?: unknown;
    };
    expect(auditData.audit.strictCodeCount).toBe(17);
    expect(auditData.audit.strictCodes.map((c) => c.code)).toEqual(
      expect.arrayContaining([
        'YINGZAO_ODD_BAYS',
        'YINGZAO_JUZHE_CONCAVE',
        'YINGZAO_SOUTH_FACING',
        'FORTIFICATION_MOAT_BUFFER',
        'INTERSECTION_FILLET_VALID',
        'CROSSWALK_OUTSIDE_FILLET',
        'RAMP_GRADE_LIMIT',
        'ROAD_TERRAIN_FLUSH',
        'SKYLINE_FLATNESS',
        'TYPOLOGY_MONOCULTURE',
        'FACADE_MONOCULTURE',
        'FIGURE_GROUND_VOID_DEFICIT',
        'TOWER_WALL_CLUSTERING',
      ]),
    );
    expect(auditData.worldSpec).toBeUndefined();
    expect(auditData.patchOps).toBeUndefined();
  });

  it('resolves existing skills/worldcraft-city/SKILL.md and all V4 reference docs, and prints command help', async () => {
    const rawRes = await invokeCli(['skill-path']);
    expect(rawRes.code).toBe(0);
    const skillFile = rawRes.stdout.trim();
    expect(skillFile.endsWith(join('skills', 'worldcraft-city', 'SKILL.md'))).toBe(true);
    expect(existsSync(skillFile)).toBe(true);

    const jsonRes = await invokeCli(['skill-path', '--json']);
    expect(jsonRes.code).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      ok: boolean;
      exists: boolean;
      skillPath: string;
      referencesDir: string;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.exists).toBe(true);
    expect(existsSync(join(parsed.referencesDir, 'YINGZAO_FASHI_RULES.md'))).toBe(true);
    expect(existsSync(join(parsed.referencesDir, 'CS2_ROAD_ENGINEERING.md'))).toBe(true);
    expect(existsSync(join(parsed.referencesDir, 'URBAN_GRIDS_MORPHOLOGY.md'))).toBe(true);

    const inspectHelp = await invokeCli(['inspect', '--help']);
    expect(inspectHelp.code).toBe(0);
    expect(inspectHelp.stdout).toContain('--audit-yingzao');
    expect(inspectHelp.stdout).toContain('--audit-roads');
    expect(inspectHelp.stdout).toContain('--audit-morphology');

    const archHelp = await invokeCli(['archetypes', '--help']);
    expect(archHelp.code).toBe(0);
    expect(archHelp.stdout).toContain('--id <archetypeId>');
  });
});

describe('Agent CLI — init, inspect, V3/V4 audits, set_morphology patch, lock rollback & strict validate', () => {
  it('initializes Chinese ancient city via --preset and modern coastal city via --prompt', async () => {
    const ancientPath = join(workDir, 'ancient-init.json');
    const ancientRes = await invokeCli([
      'init',
      '--preset',
      'chinese_ancient_city',
      '--seed',
      '6188',
      '--atmosphere',
      'night',
      '--name',
      '长安古城测试',
      '--out',
      ancientPath,
      '--json',
    ]);
    expect(ancientRes.code).toBe(0);
    const ancientSpec = WorldSpecSchema.parse(JSON.parse(readFileSync(ancientPath, 'utf8')));
    expect(ancientSpec.name).toBe('长安古城测试');
    expect(ancientSpec.seed).toBe(6188);
    expect(ancientSpec.atmosphere).toBe('night');
    expect(ancientSpec.geography.fortifications?.enabled).toBe(true);

    const coastalPath = join(workDir, 'coastal-prompt.json');
    const coastalRes = await invokeCli([
      'init',
      '--prompt',
      '现代海滨城市',
      '--out',
      coastalPath,
      '--json',
    ]);
    expect(coastalRes.code).toBe(0);
    const coastalSpec = WorldSpecSchema.parse(JSON.parse(readFileSync(coastalPath, 'utf8')));
    expect(coastalSpec.name).toBe('芝加哥卢普区 · 滨水城');
    expect(coastalSpec.geography.cityLayoutMode).toBe('chicago_loop');
    expect(coastalSpec.geography.coast?.enabled).toBe(true);
    expect(coastalSpec.geography.river.branchMode).toBe('chicago_y');
    expect(coastalSpec.geography.elevatedLoop?.enabled).toBe(true);
    expect(coastalSpec.districts.some((d) => d.style === 'coastal_cbd')).toBe(true);

    // Alias `--preset chicago_loop` resolves cleanly to modern_coastal_city ("芝加哥卢普区 · 滨水城")
    const aliasPath = join(workDir, 'chicago-alias.json');
    const aliasRes = await invokeCli([
      'init',
      '--preset',
      'chicago_loop',
      '--out',
      aliasPath,
      '--json',
    ]);
    expect(aliasRes.code).toBe(0);
    const aliasOut = JSON.parse(aliasRes.stdout) as {
      ok: boolean;
      preset: string;
      presetAlias?: string;
      spec: { name: string };
    };
    expect(aliasOut.ok).toBe(true);
    expect(aliasOut.preset).toBe('modern_coastal_city');
    expect(aliasOut.presetAlias).toBe('chicago_loop');
    expect(aliasOut.spec.name).toBe('芝加哥卢普区 · 滨水城');
    const aliasSpec = WorldSpecSchema.parse(JSON.parse(readFileSync(aliasPath, 'utf8')));
    expect(aliasSpec.geography.cityLayoutMode).toBe('chicago_loop');
    expect(aliasSpec.geography.elevatedLoop?.enabled).toBe(true);
  });

  it('audits both flagship cities via --audit-morphology (Chicago Loop infrastructure + era counts, grain, skyline, typologies, facades, tower spacing & ancient 5-role)', async () => {
    const coastalPath = join(workDir, 'morph-coastal.json');
    const ancientPath = join(workDir, 'morph-ancient.json');
    await invokeCli(['init', '--preset', 'chicago_loop', '--out', coastalPath]);
    await invokeCli(['init', '--preset', 'chinese_ancient_city', '--out', ancientPath]);

    const cMorphRes = await invokeCli(['inspect', coastalPath, '--audit-morphology', '--json']);
    expect(cMorphRes.code).toBe(0);
    const cMorph = JSON.parse(cMorphRes.stdout) as {
      ok: boolean;
      mode: string;
      morphology: {
        frontageWidthCV: number;
        heightCV: number;
        p90ToMedian: number;
        typologyShannonEntropy: number;
        distinctFacadeStyles: number;
        builtCoverage: number;
        pocketParkCount: number;
        tallTowerCount: number;
        minTowerSeparationM: number | null;
        basculeBridgeCount: number;
        elevatedRailCount: number;
        transitStationCount: number;
        riverwalkCount: number;
        urbanGroundBlockCount: number;
        fountainCount: number;
        chicagoEraCounts: {
          chicago_school_block: number;
          art_deco_setback: number;
          miesian_plaza_tower: number;
          bundled_tube_supertall: number;
        };
        districts: Array<{ id: string; heightCV: number; p90ToMedian: number; distinctFacadeStyles: number; builtCoverage: number }>;
        strictOk: boolean;
        strictIssues: unknown[];
      };
    };
    expect(cMorph.ok).toBe(true);
    expect(cMorph.mode).toBe('audit-morphology');
    expect(cMorph.morphology.frontageWidthCV).toBeGreaterThanOrEqual(0.28);
    expect(cMorph.morphology.heightCV).toBeGreaterThanOrEqual(0.45);
    expect(cMorph.morphology.p90ToMedian).toBeGreaterThanOrEqual(2.0);
    expect(cMorph.morphology.typologyShannonEntropy).toBeGreaterThanOrEqual(1.1);
    expect(cMorph.morphology.distinctFacadeStyles).toBeGreaterThanOrEqual(5);
    expect(cMorph.morphology.builtCoverage).toBeGreaterThanOrEqual(0.32);
    expect(cMorph.morphology.builtCoverage).toBeLessThanOrEqual(0.62);
    expect(cMorph.morphology.pocketParkCount).toBeGreaterThanOrEqual(5);
    expect(cMorph.morphology.tallTowerCount).toBeGreaterThanOrEqual(12);
    expect(cMorph.morphology.minTowerSeparationM).not.toBeNull();
    expect(cMorph.morphology.minTowerSeparationM!).toBeGreaterThanOrEqual(36);
    expect(cMorph.morphology.basculeBridgeCount).toBeGreaterThanOrEqual(10);
    expect(cMorph.morphology.elevatedRailCount).toBeGreaterThanOrEqual(1);
    expect(cMorph.morphology.transitStationCount).toBe(4);
    expect(cMorph.morphology.riverwalkCount).toBeGreaterThanOrEqual(4);
    expect(cMorph.morphology.urbanGroundBlockCount).toBeGreaterThanOrEqual(65);
    expect(cMorph.morphology.fountainCount).toBe(1);
    expect(cMorph.morphology.chicagoEraCounts.chicago_school_block).toBeGreaterThan(0);
    expect(cMorph.morphology.chicagoEraCounts.art_deco_setback).toBeGreaterThan(0);
    expect(cMorph.morphology.chicagoEraCounts.miesian_plaza_tower).toBeGreaterThan(0);
    expect(cMorph.morphology.chicagoEraCounts.bundled_tube_supertall).toBeGreaterThanOrEqual(2);
    expect(cMorph.morphology.strictOk).toBe(true);
    expect(cMorph.morphology.strictIssues).toEqual([]);
    const cbdRow = cMorph.morphology.districts.find((d) => d.id === 'd_coastal_cbd');
    expect(cbdRow?.heightCV).toBeGreaterThanOrEqual(0.45);
    expect(cbdRow?.distinctFacadeStyles).toBeGreaterThanOrEqual(5);
    expect(cbdRow?.builtCoverage).toBeGreaterThanOrEqual(0.45);
    expect(cbdRow?.builtCoverage).toBeLessThanOrEqual(0.74);

    const aMorphRes = await invokeCli(['inspect', ancientPath, '--audit-morphology', '--json']);
    expect(aMorphRes.code).toBe(0);
    const aMorph = JSON.parse(aMorphRes.stdout) as {
      ok: boolean;
      mode: string;
      morphology: {
        pocketParkCount: number;
        typologyShannonEntropy: number;
        distinctFacadeStyles: number;
        ancientRoleCounts: {
          qilou_shophouse: number;
          mansion_multi_court: number;
          suzhou_white_plaster: number;
          siheyuan_compound: number;
          civic_anchors: number;
        };
        strictOk: boolean;
        strictIssues: unknown[];
      };
    };
    expect(aMorph.ok).toBe(true);
    expect(aMorph.mode).toBe('audit-morphology');
    expect(aMorph.morphology.pocketParkCount).toBeGreaterThanOrEqual(10);
    expect(aMorph.morphology.typologyShannonEntropy).toBeGreaterThanOrEqual(1.1);
    expect(aMorph.morphology.distinctFacadeStyles).toBeGreaterThanOrEqual(3);
    expect(aMorph.morphology.ancientRoleCounts.qilou_shophouse).toBeGreaterThan(0);
    expect(aMorph.morphology.ancientRoleCounts.mansion_multi_court).toBeGreaterThan(0);
    expect(aMorph.morphology.ancientRoleCounts.suzhou_white_plaster).toBeGreaterThan(0);
    expect(aMorph.morphology.ancientRoleCounts.siheyuan_compound).toBeGreaterThan(0);
    expect(aMorph.morphology.ancientRoleCounts.civic_anchors).toBeGreaterThan(0);
    expect(aMorph.morphology.strictOk).toBe(true);
    expect(aMorph.morphology.strictIssues).toEqual([]);
  });

  it('audits Chinese ancient city via --audit-yingzao and micro-inspects a classical building via --building', async () => {
    const specPath = join(workDir, 'audit-ancient.json');
    await invokeCli(['init', '--preset', 'chinese_ancient_city', '--out', specPath]);

    const yzRes = await invokeCli(['inspect', specPath, '--audit-yingzao', '--json']);
    expect(yzRes.code).toBe(0);
    const yzData = JSON.parse(yzRes.stdout) as {
      ok: boolean;
      mode: string;
      yingzao: {
        enabled: boolean;
        dynasty: string;
        totalAncientBuildings: number;
        gradeDistribution: Record<string, number>;
        oddBayComplianceRate: number;
        colProportionComplianceRate: number;
        juzheConcaveComplianceRate: number;
        southFacingComplianceRate: number;
        barbicanCount: number;
        horsePathWidth: number;
        lifangWallCount: number;
        stoneArchBridgeCount: number;
        strictOk: boolean;
        strictIssues: unknown[];
      };
    };
    expect(yzData.ok).toBe(true);
    expect(yzData.mode).toBe('audit-yingzao');
    expect(yzData.yingzao.enabled).toBe(true);
    expect(yzData.yingzao.dynasty).toBe('song_yingzao');
    expect(yzData.yingzao.totalAncientBuildings).toBeGreaterThan(100);
    expect(Object.keys(yzData.yingzao.gradeDistribution).length).toBeGreaterThan(0);
    expect(yzData.yingzao.oddBayComplianceRate).toBe(1);
    expect(yzData.yingzao.colProportionComplianceRate).toBe(1);
    expect(yzData.yingzao.juzheConcaveComplianceRate).toBe(1);
    expect(yzData.yingzao.southFacingComplianceRate).toBeGreaterThanOrEqual(0.85);
    expect(yzData.yingzao.barbicanCount).toBe(4);
    expect(yzData.yingzao.horsePathWidth).toBeGreaterThanOrEqual(8);
    expect(yzData.yingzao.lifangWallCount).toBeGreaterThan(0);
    expect(yzData.yingzao.stoneArchBridgeCount).toBeGreaterThan(0);
    expect(yzData.yingzao.strictOk).toBe(true);
    expect(yzData.yingzao.strictIssues).toEqual([]);

    const baseInspect = await invokeCli(['inspect', specPath, '--json']);
    const sampleBuildingId = (
      JSON.parse(baseInspect.stdout) as { sampleEntityIds: { buildings: string[] } }
    ).sampleEntityIds.buildings[0];
    expect(sampleBuildingId).toBeTruthy();

    const bldRes = await invokeCli(['inspect', specPath, '--building', sampleBuildingId, '--json']);
    expect(bldRes.code).toBe(0);
    const bldData = JSON.parse(bldRes.stdout) as {
      ok: boolean;
      mode: string;
      building: {
        id: string;
        partCount: number;
        plinthCount: number;
        yingzao: {
          caiGrade: number;
          bays: number;
          oddBayValid: boolean;
          colProportionValid: boolean;
          juzheConcaveValid: boolean;
        } | null;
      };
    };
    expect(bldData.ok).toBe(true);
    expect(bldData.mode).toBe('building');
    expect(bldData.building.id).toBe(sampleBuildingId);
    expect(bldData.building.partCount).toBeGreaterThan(0);
    expect(bldData.building.plinthCount).toBeGreaterThan(0);
    expect(bldData.building.yingzao).not.toBeNull();
    expect(bldData.building.yingzao?.oddBayValid).toBe(true);
    expect(bldData.building.yingzao?.colProportionValid).toBe(true);
    expect(bldData.building.yingzao?.juzheConcaveValid).toBe(true);

    const missBld = await invokeCli(['inspect', specPath, '--building', 'bld_nonexistent']);
    expect(missBld.code).toBe(1);
    expect(JSON.parse(missBld.stdout).code).toBe('NOT_FOUND');
  });

  it('audits Chicago Loop via --audit-roads (bascule bridges, L-rail, stations, riverwalks, urban ground, fillets) and micro-inspects a filleted intersection', async () => {
    const specPath = join(workDir, 'audit-coastal.json');
    await invokeCli(['init', '--preset', 'modern_coastal_city', '--out', specPath]);

    const rdRes = await invokeCli(['inspect', specPath, '--audit-roads', '--json']);
    expect(rdRes.code).toBe(0);
    const rdData = JSON.parse(rdRes.stdout) as {
      ok: boolean;
      mode: string;
      roads: {
        totalRoads: number;
        trimmedArms: number;
        intersectionsTotal: number;
        roundaboutCount: number;
        filletArcCount: number;
        minFilletRadius: number;
        avgFilletRadius: number;
        crosswalkCount: number;
        stopLineCount: number;
        laneArrowCount: number;
        rampCount: number;
        maxRampGrade: number;
        retainingWallCount: number;
        parcelHardscapeCount: number;
        parkingBayTotal: number;
        basculeBridgeCount: number;
        elevatedRailCount: number;
        transitStationCount: number;
        riverwalkCount: number;
        urbanGroundBlockCount: number;
        fountainCount: number;
        strictOk: boolean;
        strictIssues: unknown[];
      };
    };
    expect(rdData.ok).toBe(true);
    expect(rdData.mode).toBe('audit-roads');
    expect(rdData.roads.totalRoads).toBeGreaterThan(50);
    expect(rdData.roads.trimmedArms).toBeGreaterThan(20);
    expect(rdData.roads.intersectionsTotal).toBeGreaterThan(50);
    expect(rdData.roads.filletArcCount).toBeGreaterThan(100);
    expect(rdData.roads.minFilletRadius).toBeGreaterThanOrEqual(1.5);
    expect(rdData.roads.avgFilletRadius).toBeGreaterThan(3);
    expect(rdData.roads.crosswalkCount).toBeGreaterThan(50);
    expect(rdData.roads.stopLineCount).toBeGreaterThan(0);
    expect(rdData.roads.laneArrowCount).toBeGreaterThan(0);
    expect(rdData.roads.parcelHardscapeCount).toBeGreaterThan(200);
    expect(rdData.roads.parkingBayTotal).toBeGreaterThan(0);
    expect(rdData.roads.basculeBridgeCount).toBeGreaterThanOrEqual(10);
    expect(rdData.roads.elevatedRailCount).toBeGreaterThanOrEqual(1);
    expect(rdData.roads.transitStationCount).toBe(4);
    expect(rdData.roads.riverwalkCount).toBeGreaterThanOrEqual(4);
    expect(rdData.roads.urbanGroundBlockCount).toBeGreaterThanOrEqual(65);
    expect(rdData.roads.fountainCount).toBe(1);
    expect(rdData.roads.strictOk).toBe(true);
    expect(rdData.roads.strictIssues).toEqual([]);

    const baseInspect = await invokeCli(['inspect', specPath, '--selection', 'd_coastal_cbd', '--json']);
    const baseData = JSON.parse(baseInspect.stdout) as {
      spatialSummary: string;
      geography: { cityLayoutMode: string | null; elevatedLoop: { enabled: boolean } };
      counts: { basculeBridges: number; transitStations: number; riverwalks: number };
      sampleEntityIds: { intersections: string[] };
    };
    expect(baseData.spatialSummary).toContain('d_coastal_cbd');
    expect(baseData.geography.cityLayoutMode).toBe('chicago_loop');
    expect(baseData.geography.elevatedLoop.enabled).toBe(true);
    expect(baseData.counts.basculeBridges).toBeGreaterThanOrEqual(10);
    expect(baseData.counts.transitStations).toBe(4);
    expect(baseData.counts.riverwalks).toBeGreaterThanOrEqual(4);
    const ixId = baseData.sampleEntityIds.intersections[0];
    expect(ixId).toBeTruthy();

    const ixRes = await invokeCli(['inspect', specPath, '--intersection', ixId, '--json']);
    expect(ixRes.code).toBe(0);
    const ixData = JSON.parse(ixRes.stdout) as {
      ok: boolean;
      mode: string;
      intersection: {
        id: string;
        armCount: number;
        arms: Array<{ edgeId: string; trimBack: number }>;
        curbArcs: Array<{ radius: number }>;
        junctionPolygonVertices: number;
      };
    };
    expect(ixData.ok).toBe(true);
    expect(ixData.mode).toBe('intersection');
    expect(ixData.intersection.id).toBe(ixId);
    expect(ixData.intersection.armCount).toBeGreaterThanOrEqual(2);
    expect(ixData.intersection.curbArcs.length).toBeGreaterThan(0);
    expect(ixData.intersection.junctionPolygonVertices).toBeGreaterThanOrEqual(3);

    const missIx = await invokeCli(['inspect', specPath, '--intersection', 'ix_nonexistent']);
    expect(missIx.code).toBe(1);
    expect(JSON.parse(missIx.stdout).code).toBe('NOT_FOUND');
  });

  it('supports V4 set_morphology patch, --dry-run, and strict exit-code-2 lock rollback without mutating files', async () => {
    const specPath = join(workDir, 'patch-target.json');
    await invokeCli(['init', '--preset', 'chinese_ancient_city', '--out', specPath]);

    // 1. --dry-run leaves file untouched
    const beforeDryRun = readFileSync(specPath, 'utf8');
    const dryRes = await invokeCli([
      'patch',
      specPath,
      '--op',
      JSON.stringify({
        op: 'set_morphology',
        patch: { archetypeId: 'suzhou_water_grid', voidRatio: 0.24, skylineContrast: 0.85 },
      }),
      '--dry-run',
      '--json',
    ]);
    expect(dryRes.code).toBe(0);
    const dryData = JSON.parse(dryRes.stdout) as { ok: boolean; dryRun: boolean; written: boolean };
    expect(dryData.ok).toBe(true);
    expect(dryData.dryRun).toBe(true);
    expect(dryData.written).toBe(false);
    expect(readFileSync(specPath, 'utf8')).toBe(beforeDryRun);

    // 2. Lock d_imperial_axis then attempt conflicting multi-op batch -> exit code 2, zero mutation!
    const lockRes = await invokeCli([
      'patch',
      specPath,
      '--op',
      JSON.stringify({
        op: 'lock_entity',
        lock: { entityId: 'd_imperial_axis', kind: 'district', scope: 'all', reason: '严禁修改中轴皇城' },
      }),
      '--out',
      specPath,
    ]);
    expect(lockRes.code).toBe(0);
    const lockedContents = readFileSync(specPath, 'utf8');
    const blockedOutPath = join(workDir, 'must-not-be-written.json');

    const conflictRes = await invokeCli([
      'patch',
      specPath,
      '--ops',
      JSON.stringify([
        { op: 'set_morphology', patch: { voidRatio: 0.22 } },
        { op: 'update_district', id: 'd_imperial_axis', patch: { style: 'cbd', maxFloors: 30 } },
      ]),
      '--out',
      blockedOutPath,
      '--json',
    ]);
    expect(conflictRes.code).toBe(2);
    const conflictData = JSON.parse(conflictRes.stdout) as {
      ok: boolean;
      code: string;
      rolledBack: boolean;
      written: boolean;
      conflicts: Array<{ code: string; entityId?: string }>;
    };
    expect(conflictData.ok).toBe(false);
    expect(conflictData.code).toBe('ENTITY_LOCKED');
    expect(conflictData.rolledBack).toBe(true);
    expect(conflictData.written).toBe(false);
    expect(existsSync(blockedOutPath)).toBe(false);
    expect(readFileSync(specPath, 'utf8')).toBe(lockedContents);

    // 3. Apply V4 set_morphology + set_ancient_standards via --ops-file
    const opsFilePath = join(workDir, 'v4-morph-ops.json');
    writeFileSync(
      opsFilePath,
      JSON.stringify({
        ops: [
          {
            op: 'set_morphology',
            patch: {
              archetypeId: 'beijing_hutong_siheyuan',
              parcelGrainDiversity: 0.84,
              skylineContrast: 0.85,
              typologyMixing: 0.88,
              voidRatio: 0.22,
              towerSeparationM: 42,
            },
          },
          {
            op: 'set_ancient_standards',
            patch: { dynasty: 'ming_qing', barbicanShape: 'semicircular', juzheStrength: 0.85 },
          },
          { op: 'set_atmosphere', atmosphere: 'night' },
        ],
      }),
      'utf8',
    );
    const opsFileRes = await invokeCli(['patch', specPath, '--ops-file', opsFilePath, '--out', specPath]);
    expect(opsFileRes.code).toBe(0);
    const afterOpsSpec = WorldSpecSchema.parse(JSON.parse(readFileSync(specPath, 'utf8')));
    expect(afterOpsSpec.morphology?.archetypeId).toBe('beijing_hutong_siheyuan');
    expect(afterOpsSpec.morphology?.voidRatio).toBe(0.22);
    expect(afterOpsSpec.morphology?.towerSeparationM).toBe(42);
    expect(afterOpsSpec.ancientStandards?.dynasty).toBe('ming_qing');
    expect(afterOpsSpec.atmosphere).toBe('night');
  });

  it('wires --prompt --llm with OPENAI_API_KEY / OPENAI_BASE_URL / OPENAI_MODEL env vars', async () => {
    const specPath = join(workDir, 'llm-target.json');
    await invokeCli(['init', '--preset', 'modern_coastal_city', '--out', specPath]);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_cli_llm_v4',
                    type: 'function',
                    function: {
                      name: 'patch_world_spec',
                      arguments: JSON.stringify({
                        ops: [
                          {
                            op: 'set_morphology',
                            patch: { archetypeId: 'vancouver_false_creek', towerSeparationM: 44 },
                          },
                        ],
                        summary: 'LLM 参考温哥华模式拉开塔楼间距至 44m',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await invokeCli(
      ['patch', specPath, '--prompt', '参考温哥华拉开塔楼间距至44米', '--llm', '--out', specPath],
      {
        env: {
          OPENAI_API_KEY: 'sk-cli-test',
          OPENAI_BASE_URL: 'https://llm.example.test/v1',
          OPENAI_MODEL: 'gpt-4o',
        },
      },
    );
    expect(res.code).toBe(0);
    const data = JSON.parse(res.stdout) as { ok: boolean; modeUsed: string };
    expect(data.ok).toBe(true);
    expect(data.modeUsed).toBe('llm-direct');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://llm.example.test/v1/chat/completions');
  });

  it('validates clean flagships with --strict (exit 0) and reports suggestedOps on strict defects (exit 1)', async () => {
    const coastalPath = join(workDir, 'strict-coastal.json');
    const ancientPath = join(workDir, 'strict-ancient.json');
    await invokeCli(['init', '--preset', 'modern_coastal_city', '--out', coastalPath]);
    await invokeCli(['init', '--preset', 'chinese_ancient_city', '--out', ancientPath]);

    const cRes = await invokeCli(['validate', coastalPath, '--strict', '--json']);
    expect(cRes.code).toBe(0);
    const cData = JSON.parse(cRes.stdout) as { ok: boolean; strict: boolean; errorCount: number };
    expect(cData.ok).toBe(true);
    expect(cData.strict).toBe(true);
    expect(cData.errorCount).toBe(0);

    const aRes = await invokeCli(['validate', ancientPath, '--strict', '--json']);
    expect(aRes.code).toBe(0);
    const aData = JSON.parse(aRes.stdout) as { ok: boolean; strict: boolean; errorCount: number };
    expect(aData.ok).toBe(true);
    expect(aData.strict).toBe(true);
    expect(aData.errorCount).toBe(0);

    vi.spyOn(validateMod, 'validateCityScene').mockReturnValueOnce({
      ok: false,
      checkedAt: new Date().toISOString(),
      errorCount: 1,
      warningCount: 0,
      issues: [
        {
          code: 'SKYLINE_FLATNESS',
          severity: 'error',
          message: 'Injected flat skyline for CLI strict test',
          entityIds: ['d_coastal_cbd(cv=0.14,p90/p50=1.20)'],
          advice: 'Increase skylineContrast.',
          suggestedOps: [{ op: 'set_morphology', patch: { skylineContrast: 0.88 } }],
        },
      ],
    });
    const defectRes = await invokeCli(['validate', coastalPath, '--strict', '--json']);
    expect(defectRes.code).toBe(1);
    const defectData = JSON.parse(defectRes.stdout) as {
      ok: boolean;
      strict: boolean;
      errorCount: number;
      issues: Array<{ code: string; suggestedOps?: unknown[] }>;
      suggestedOps: Array<{ op: string }>;
    };
    expect(defectData.ok).toBe(false);
    expect(defectData.strict).toBe(true);
    expect(defectData.errorCount).toBe(1);
    expect(defectData.issues[0].code).toBe('SKYLINE_FLATNESS');
    expect(defectData.suggestedOps).toEqual([
      { op: 'set_morphology', patch: { skylineContrast: 0.88 } },
    ]);
  });
});

describe('Agent CLI — generate --out-glb --embed-cameras --camera-presets-out + subprocess', () => {
  it('generates scene JSON, camera presets JSON, and binary GLB with embedded glTF 2.0 cameras[]', async () => {
    const specPath = join(workDir, 'gen-coastal.json');
    const scenePath = join(workDir, 'gen-coastal-scene.json');
    const camerasPath = join(workDir, 'gen-coastal-cameras.json');
    const glbPath = join(workDir, 'gen-coastal.glb');

    await invokeCli(['init', '--preset', 'modern_coastal_city', '--out', specPath]);
    const res = await invokeCli([
      'generate',
      specPath,
      '--out-scene',
      scenePath,
      '--out-glb',
      glbPath,
      '--embed-cameras',
      '--camera-presets-out',
      camerasPath,
      '--json',
    ]);
    expect(res.code).toBe(0);
    const data = JSON.parse(res.stdout) as {
      ok: boolean;
      validationOk: boolean;
      compileMs: number;
      embedCameras: boolean;
      cameraPresetCount: number;
      cameraPresetsPath: string;
      scenePath: string;
      glbPath: string;
      bytes: number;
      meshes: number;
      triangles: number;
      cameras: number;
    };
    expect(data.ok).toBe(true);
    expect(data.validationOk).toBe(true);
    expect(data.compileMs).toBeGreaterThan(0);
    expect(data.embedCameras).toBe(true);
    expect(data.cameraPresetCount).toBe(4);
    expect(existsSync(scenePath)).toBe(true);
    expect(existsSync(camerasPath)).toBe(true);
    expect(existsSync(glbPath)).toBe(true);
    expect(data.bytes).toBeGreaterThan(1024);
    expect(data.meshes).toBeGreaterThan(0);
    expect(data.triangles).toBeGreaterThan(0);

    const camFile = JSON.parse(readFileSync(camerasPath, 'utf8')) as {
      count: number;
      cameras: Array<{ id: string }>;
    };
    expect(camFile.count).toBe(4);
    expect(camFile.cameras.map((c) => c.id)).toEqual([
      'overview',
      'intersection_closeup',
      'ancient_eaves',
      'waterfront_low',
    ]);

    const glbBuf = readFileSync(glbPath);
    expect(glbBuf.byteLength).toBe(data.bytes);
    const gltfJson = readGlbJsonChunk(glbBuf);
    expect(Array.isArray(gltfJson.cameras)).toBe(true);
    expect((gltfJson.cameras as unknown[]).length).toBeGreaterThanOrEqual(4);
  }, 60_000);

  it('passes embedCameras: false when --no-embed-cameras is specified', async () => {
    const specPath = join(workDir, 'gen-no-cam.json');
    const glbPath = join(workDir, 'gen-no-cam.glb');
    await invokeCli(['init', '--preset', 'modern_coastal_city', '--out', specPath]);

    let receivedEmbedCameras: boolean | undefined;
    const res = await invokeCli(
      ['generate', specPath, '--out-glb', glbPath, '--no-embed-cameras', '--json'],
      {
        exportGlb: async (_scene, opts) => {
          receivedEmbedCameras = opts?.embedCameras;
          const stub = Buffer.alloc(12);
          stub.writeUInt32LE(0x46546c67, 0);
          stub.writeUInt32LE(2, 4);
          stub.writeUInt32LE(12, 8);
          return {
            buffer: stub.buffer.slice(stub.byteOffset, stub.byteOffset + 12),
            bytes: 12,
            meshes: 1,
            triangles: 2,
            cameras: 0,
          };
        },
      },
    );
    expect(res.code).toBe(0);
    expect(receivedEmbedCameras).toBe(false);
    const data = JSON.parse(res.stdout) as { embedCameras: boolean; cameras: number };
    expect(data.embedCameras).toBe(false);
    expect(data.cameras).toBe(0);
  });

  it('executes bundled bin/worldcraft.mjs end-to-end as a real child process (archetypes, morphology/yingzao audits, strict validate, lock exit-2, GLB)', () => {
    expect(existsSync(BUNDLE_PATH), 'Run `npm run build:cli` to generate dist-cli/worldcraft.mjs').toBe(
      true,
    );

    const archProc = runCliSubprocess(['archetypes', '--json']);
    expect(archProc.status).toBe(0);
    expect(JSON.parse(archProc.stdout).count).toBe(12);

    const chicagoPath = join(workDir, 'subproc-chicago.json');
    const chicagoInit = runCliSubprocess([
      'init',
      '--preset',
      'chicago_loop',
      '--out',
      chicagoPath,
    ]);
    expect(chicagoInit.status).toBe(0);
    expect(JSON.parse(chicagoInit.stdout).preset).toBe('modern_coastal_city');

    const chicagoRoadProc = runCliSubprocess(['inspect', chicagoPath, '--audit-roads', '--json']);
    expect(chicagoRoadProc.status).toBe(0);
    const chicagoRoad = JSON.parse(chicagoRoadProc.stdout).roads as {
      basculeBridgeCount: number;
      elevatedRailCount: number;
      transitStationCount: number;
      riverwalkCount: number;
    };
    expect(chicagoRoad.basculeBridgeCount).toBeGreaterThanOrEqual(10);
    expect(chicagoRoad.elevatedRailCount).toBeGreaterThanOrEqual(1);
    expect(chicagoRoad.transitStationCount).toBe(4);
    expect(chicagoRoad.riverwalkCount).toBeGreaterThanOrEqual(4);

    const specPath = join(workDir, 'subproc-ancient.json');
    const initProc = runCliSubprocess([
      'init',
      '--preset',
      'chinese_ancient_city',
      '--out',
      specPath,
    ]);
    expect(initProc.status).toBe(0);

    const yzProc = runCliSubprocess(['inspect', specPath, '--audit-yingzao', '--json']);
    expect(yzProc.status).toBe(0);
    expect(JSON.parse(yzProc.stdout).yingzao.barbicanCount).toBe(4);

    const morphProc = runCliSubprocess(['inspect', specPath, '--audit-morphology', '--json']);
    expect(morphProc.status).toBe(0);
    expect(JSON.parse(morphProc.stdout).morphology.strictOk).toBe(true);

    const strictProc = runCliSubprocess(['validate', specPath, '--strict', '--json']);
    expect(strictProc.status).toBe(0);
    expect(JSON.parse(strictProc.stdout).ok).toBe(true);

    const beforeLockedEdit = readFileSync(specPath, 'utf8');
    const lockConflictProc = runCliSubprocess([
      'patch',
      specPath,
      '--op',
      JSON.stringify({ op: 'remove_landmark', id: 'lm_grand_pagoda' }),
      '--out',
      specPath,
    ]);
    expect(lockConflictProc.status).toBe(2);
    expect(JSON.parse(lockConflictProc.stdout).code).toBe('ENTITY_LOCKED');
    expect(readFileSync(specPath, 'utf8')).toBe(beforeLockedEdit);

    const glbPath = join(workDir, 'subproc-ancient.glb');
    const camPath = join(workDir, 'subproc-ancient-cams.json');
    const genProc = runCliSubprocess([
      'generate',
      specPath,
      '--out-glb',
      glbPath,
      '--embed-cameras',
      '--camera-presets-out',
      camPath,
    ]);
    expect(genProc.status).toBe(0);
    const genOut = JSON.parse(genProc.stdout) as { ok: boolean; bytes: number; cameras: number };
    expect(genOut.ok).toBe(true);
    expect(genOut.bytes).toBeGreaterThan(1024);
    expect(existsSync(camPath)).toBe(true);
    const gltfJson = readGlbJsonChunk(readFileSync(glbPath));
    expect(Array.isArray(gltfJson.cameras)).toBe(true);
    expect((gltfJson.cameras as unknown[]).length).toBeGreaterThanOrEqual(4);
  }, 60_000);
});
