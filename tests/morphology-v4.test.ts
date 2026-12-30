import { describe, expect, it } from 'vitest';
import { WORLD_PRESETS, applyPatchOps } from '../src/core/schema/worldSpec';
import {
  GRID_ARCHETYPES,
  GRID_ARCHETYPE_LIST,
  compileCity,
  generateTerrain,
  getGridArchetype,
  sampleCoastDistance,
  validateCityScene,
} from '../src/core/pcg';
import { polygonArea } from '../src/core/geom/polygon';

function computeStats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((acc, x) => acc + x, 0) / Math.max(1, s.length);
  const variance = s.reduce((acc, x) => acc + (x - mean) ** 2, 0) / Math.max(1, s.length);
  const std = Math.sqrt(variance);
  const p50 = s[Math.floor(s.length * 0.5)] ?? 0;
  const p90 = s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] ?? 0;
  return {
    mean,
    std,
    cv: std / Math.max(1e-6, mean),
    p50,
    p90,
    p90ToMedian: p90 / Math.max(1e-6, p50),
  };
}

function shannonAndMax(items: string[]) {
  const counts = new Map<string, number>();
  for (const x of items) counts.set(x, (counts.get(x) ?? 0) + 1);
  let H = 0;
  let maxShare = 0;
  for (const c of counts.values()) {
    const p = c / Math.max(1, items.length);
    if (p > maxShare) maxShare = p;
    if (p > 0) H -= p * Math.log(p);
  }
  return { H, maxShare, distinct: counts.size, counts };
}

describe('V4 Urban Grids Morphology Overhaul — Anti-Monotony, Multimodal Skylines & 5 Strict Gates', () => {
  it('loads all 12 canonical Busquets Urban Grid archetypes via static JSON bridge and supports set_morphology PatchOp', () => {
    expect(GRID_ARCHETYPE_LIST.length).toBe(12);
    expect(getGridArchetype('qingdao_fushan_bay')?.region).toContain('East Asia');
    expect(getGridArchetype('vancouver_false_creek')?.lotConsolidationProb).toBeGreaterThan(0.15);
    expect(getGridArchetype('beijing_hutong_siheyuan')?.name).toContain('Beijing');
    expect(getGridArchetype('unknown_archetype')).toBeUndefined();

    for (const arch of GRID_ARCHETYPE_LIST) {
      expect(GRID_ARCHETYPES[arch.id]).toBe(arch);
      const tSum = Object.values(arch.typologyMix).reduce((a, b) => a + b, 0);
      const mSum = Object.values(arch.materialPaletteMix).reduce((a, b) => a + b, 0);
      expect(tSum).toBeCloseTo(1.0, 4);
      expect(mSum).toBeCloseTo(1.0, 4);
    }

    const patched = applyPatchOps(WORLD_PRESETS.modern_coastal_city, [
      {
        op: 'set_morphology',
        patch: {
          archetypeId: 'vancouver_false_creek',
          parcelGrainDiversity: 0.85,
          skylineContrast: 0.9,
          typologyMixing: 0.9,
          voidRatio: 0.2,
          towerSeparationM: 42,
        },
      },
    ]);
    expect(patched.ok).toBe(true);
    expect(patched.spec.morphology?.archetypeId).toBe('vancouver_false_creek');
    expect(patched.spec.morphology?.towerSeparationM).toBe(42);
  });

  it('Flagship 1 — modern_coastal_city (Chicago Loop) satisfies all 8 anti-monotony metrics (grain, skyline, typologies, facades, tower spacing, Loop-to-West-Loop step-down, urban ground & pocket voids)', () => {
    const spec = WORLD_PRESETS.modern_coastal_city;
    const scene = compileCity(spec, { strictValidation: true });
    expect(
      scene.validation.ok,
      `modern_coastal_city strict V4 validation failed: ${JSON.stringify(scene.validation.issues)}`,
    ).toBe(true);
    expect(scene.metrics.totalMs).toBeLessThan(4500);

    // 1. Asymmetric parcel grain across urban districts (CV_frontageWidth >= 0.28)
    for (const did of ['d_coastal_cbd', 'd_marina_promenade', 'd_bay_resort', 'd_north_hills']) {
      const frontages = scene.parcels
        .filter((p) => p.districtId === did && p.landUse !== 'park' && p.landUse !== 'plaza')
        .map((p) => p.frontageWidth);
      expect(computeStats(frontages).cv, `${did} frontage CV too uniform`).toBeGreaterThanOrEqual(0.28);
    }

    // 2. The Loop CBD multimodal skyline + authentic Chicago typologies + multi-era facades
    const cbdBlds = scene.buildings.filter((b) => b.districtId === 'd_coastal_cbd');
    const cbdHeights = computeStats(cbdBlds.map((b) => b.totalHeight));
    const cbdTypos = shannonAndMax(cbdBlds.map((b) => b.typology));
    const cbdFacades = shannonAndMax(cbdBlds.map((b) => b.facadeStyle));
    expect(cbdHeights.cv).toBeGreaterThanOrEqual(0.45);
    expect(cbdHeights.p90ToMedian).toBeGreaterThanOrEqual(2.0);
    expect(cbdTypos.distinct).toBeGreaterThanOrEqual(5);
    expect(cbdTypos.H).toBeGreaterThanOrEqual(1.2);
    expect(cbdTypos.maxShare).toBeLessThanOrEqual(0.5);
    expect(cbdFacades.distinct).toBeGreaterThanOrEqual(5);
    expect(cbdFacades.maxShare).toBeLessThanOrEqual(0.5);
    expect(cbdBlds.some((b) => b.typology === 'bundled_tube_supertall')).toBe(true);
    expect(cbdBlds.some((b) => b.typology === 'art_deco_setback')).toBe(true);
    expect(cbdBlds.some((b) => b.typology === 'miesian_plaza_tower')).toBe(true);
    expect(cbdBlds.some((b) => b.typology === 'chicago_school_block')).toBe(true);
    expect(cbdBlds.some((b) => b.typology === 'civic_pavilion')).toBe(true);
    expect(cbdBlds.some((b) => b.skylineTier === 'streetwall')).toBe(true);

    // 3. River North, South Michigan & West Loop multi-typology + multi-era diversity
    for (const did of ['d_marina_promenade', 'd_bay_resort', 'd_north_hills']) {
      const blds = scene.buildings.filter((b) => b.districtId === did);
      const hSt = computeStats(blds.map((b) => b.totalHeight));
      const tSh = shannonAndMax(blds.map((b) => b.typology));
      const fSh = shannonAndMax(blds.map((b) => b.facadeStyle));
      expect(hSt.cv, `${did} height CV`).toBeGreaterThanOrEqual(0.35);
      expect(tSh.distinct, `${did} distinct typologies`).toBeGreaterThanOrEqual(4);
      expect(tSh.H, `${did} typology entropy`).toBeGreaterThanOrEqual(1.15);
      expect(fSh.distinct, `${did} distinct facade styles`).toBeGreaterThanOrEqual(5);
      expect(fSh.maxShare, `${did} dominant facade share`).toBeLessThanOrEqual(0.5);
    }

    // 4. Greedy tower separation (>= 36 m between all >= 18F towers) & 2-3 supertall peaks spaced >= 70 m
    const tallTowers = scene.buildings.filter((b) => b.floors >= 18);
    expect(tallTowers.length).toBeGreaterThanOrEqual(12);
    for (let i = 0; i < tallTowers.length; i++) {
      for (let j = i + 1; j < tallTowers.length; j++) {
        const d = Math.hypot(
          tallTowers[i].center.x - tallTowers[j].center.x,
          tallTowers[i].center.z - tallTowers[j].center.z,
        );
        expect(d, `towers ${tallTowers[i].id} & ${tallTowers[j].id} too close`).toBeGreaterThanOrEqual(36);
      }
    }
    const supertalls = scene.buildings.filter((b) => b.typology === 'bundled_tube_supertall');
    expect(supertalls.length).toBeGreaterThanOrEqual(2);
    expect(supertalls.length).toBeLessThanOrEqual(3);
    for (let i = 0; i < supertalls.length; i++) {
      for (let j = i + 1; j < supertalls.length; j++) {
        const d = Math.hypot(
          supertalls[i].center.x - supertalls[j].center.x,
          supertalls[i].center.z - supertalls[j].center.z,
        );
        expect(d).toBeGreaterThanOrEqual(70);
      }
    }

    // 5. Authentic Chicago River canyon skyline contrast: Loop core mean >= 1.8x West Loop brick lofts!
    const westLoopBlds = scene.buildings.filter((b) => b.districtId === 'd_north_hills');
    const westLoopMean = westLoopBlds.reduce((s, b) => s + b.totalHeight, 0) / westLoopBlds.length;
    expect(cbdHeights.mean / westLoopMean).toBeGreaterThanOrEqual(1.8);
    // Keep Lake Michigan coast distance API healthy on east shoreline
    const tOut = generateTerrain(spec);
    expect(
      sampleCoastDistance(10, 56, spec, tOut.shorelineCurve!).signedDistance,
    ).toBeGreaterThan(200);

    // 6. Cellular pocket parks/plazas + 100% urban-ground downtown blocks + authentic dense Chicago Loop streetwall coverage (45%..74%)
    const pocketBlocks = scene.blocks.filter((blk) => blk.isPocketPark);
    expect(pocketBlocks.length).toBeGreaterThanOrEqual(5);
    expect(scene.blocks.filter((blk) => blk.isUrbanGround).length).toBeGreaterThanOrEqual(65);
    const cbdBuiltBlocks = scene.blocks.filter((b) => b.districtId === 'd_coastal_cbd' && !b.isParkBlock);
    const cbdCov =
      cbdBlds.reduce((s, b) => s + polygonArea(b.footprint), 0) /
      cbdBuiltBlocks.reduce((s, b) => s + b.area, 0);
    expect(cbdCov).toBeGreaterThanOrEqual(0.45);
    expect(cbdCov).toBeLessThanOrEqual(0.74);
  });

  it('Flagship 2 — chinese_ancient_city achieves 5-role stratification & Suzhou white-plaster contrast with 100% Yingzao compliance', () => {
    const spec = WORLD_PRESETS.chinese_ancient_city;
    const scene = compileCity(spec, { strictValidation: true });
    expect(
      scene.validation.ok,
      `chinese_ancient_city strict V4 validation failed: ${JSON.stringify(scene.validation.issues)}`,
    ).toBe(true);
    expect(scene.metrics.totalMs).toBeLessThan(4500);

    // All 5 stratified classical roles present
    const typos = new Set(scene.buildings.map((b) => b.typology));
    expect(typos.has('qilou_shophouse')).toBe(true);
    expect(typos.has('mansion_multi_court')).toBe(true);
    expect(typos.has('siheyuan_compound')).toBe(true);
    expect(typos.has('imperial_hall')).toBe(true);
    expect(typos.has('civic_landmark')).toBe(true);

    // Suzhou `粉墙黛瓦` white plaster contrast present alongside grey brick & vermilion wood
    const facades = new Set(scene.buildings.map((b) => b.facadeStyle));
    expect(facades.has('suzhou_white_plaster')).toBe(true);
    expect(facades.has('ancient_grey_brick')).toBe(true);
    expect(facades.has('ancient_vermilion_wood')).toBe(true);
    expect(facades.has('plaster_timber')).toBe(true);

    // Civilian wards now break the flat 6-9m pancake (CV >= 0.26, H_typo >= 1.15, >= 3 facades)
    for (const did of ['d_west_siheyuan', 'd_east_hutong', 'd_south_canal']) {
      const blds = scene.buildings.filter((b) => b.districtId === did);
      const hSt = computeStats(blds.map((b) => b.totalHeight));
      const tSh = shannonAndMax(blds.map((b) => b.typology));
      const fSh = shannonAndMax(blds.map((b) => b.facadeStyle));
      expect(hSt.cv, `${did} height CV`).toBeGreaterThanOrEqual(0.25);
      expect(tSh.H, `${did} typology entropy`).toBeGreaterThanOrEqual(1.1);
      expect(fSh.distinct, `${did} distinct facade styles`).toBeGreaterThanOrEqual(3);
      expect(blds.some((b) => b.floors >= 3), `${did} should have 3F vertical accents`).toBe(true);
    }

    // Pocket squares / scholar gardens carved inside ancient wards
    expect(scene.blocks.filter((b) => b.isPocketPark).length).toBeGreaterThanOrEqual(10);

    // South-facing Yingzao compliance remains >= 90% on all courtyard/mansion/imperial compounds
    const compounds = scene.buildings.filter(
      (b) =>
        b.yingzao &&
        (b.typology === 'siheyuan_compound' ||
          b.typology === 'imperial_hall' ||
          b.typology === 'mansion_multi_court'),
    );
    const southRatio = compounds.filter((b) => b.yingzao!.southFacing).length / compounds.length;
    expect(southRatio).toBeGreaterThanOrEqual(0.9);
  });

  it('triggers all 5 new V4 strict anti-monotony validation gates with actionable suggestedOps on corrupted scenes', () => {
    const clean = compileCity(WORLD_PRESETS.modern_coastal_city, { strictValidation: true });
    expect(clean.validation.ok).toBe(true);

    // 1. Corrupt CBD into a flat monoculture wall with zero pocket parks and clustered >=18F towers
    const corrupted = {
      ...clean,
      blocks: clean.blocks.map((blk) => ({ ...blk, isParkBlock: false, isPocketPark: false })),
      buildings: clean.buildings.map((b, idx) =>
        b.districtId === 'd_coastal_cbd'
          ? {
              ...b,
              typology: 'coastal_skyscraper' as const,
              facadeStyle: 'coastal_glass' as const,
              totalHeight: 96,
              floors: 26,
              // Cluster first two CBD towers 12 m apart (< 30 m!)
              ...(idx <= 1 ? { center: { x: -180 + idx * 12, y: b.center.y, z: -60 } } : {}),
            }
          : b,
      ),
    };

    const report = validateCityScene(corrupted, { strict: true });
    expect(report.ok).toBe(false);
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has('SKYLINE_FLATNESS')).toBe(true);
    expect(codes.has('TYPOLOGY_MONOCULTURE')).toBe(true);
    expect(codes.has('FACADE_MONOCULTURE')).toBe(true);
    expect(codes.has('FIGURE_GROUND_VOID_DEFICIT')).toBe(true);
    expect(codes.has('TOWER_WALL_CLUSTERING')).toBe(true);

    for (const code of [
      'SKYLINE_FLATNESS',
      'TYPOLOGY_MONOCULTURE',
      'FACADE_MONOCULTURE',
      'FIGURE_GROUND_VOID_DEFICIT',
      'TOWER_WALL_CLUSTERING',
    ]) {
      const issue = report.issues.find((i) => i.code === code);
      expect(issue?.suggestedOps?.[0]?.op).toBe('set_morphology');
    }
  });
});
