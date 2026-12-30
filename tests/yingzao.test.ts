import { describe, expect, it } from 'vitest';
import { WORLD_PRESETS, applyPatchOps } from '../src/core/schema/worldSpec';
import type { CaiGrade } from '../src/core/schema/scene';
import {
  CAI_GRADE_TABLE,
  SONG_CHI_METERS,
  buildJuzhePurlins,
  compileCity,
  isJuzheMonotonicConcave,
  solveYingzaoStructure,
  validateCityScene,
} from '../src/core/pcg';

describe('V3 Classical Chinese Architecture — Song 《营造法式》 & Ming-Qing 《工程做法》', () => {
  it('encodes all 8 authentic Song Cai-Fen grades monotonically decreasing with exact fenMeters', () => {
    const grades: CaiGrade[] = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(SONG_CHI_METERS).toBeCloseTo(0.312, 5);

    let prevFen = Infinity;
    let prevPlinthRatio = Infinity;
    for (const g of grades) {
      const row = CAI_GRADE_TABLE[g];
      expect(row.grade).toBe(g);
      expect(row.fenMeters).toBeLessThan(prevFen);
      expect(row.plinthRatio).toBeLessThan(prevPlinthRatio);
      prevFen = row.fenMeters;
      prevPlinthRatio = row.plinthRatio;

      const meta = solveYingzaoStructure({
        caiGrade: g,
        dynasty: 'song_yingzao',
        maxWidth: g <= 3 ? 28 : 16,
        maxDepth: g <= 3 ? 16 : 9,
      });

      // Odd bay count & bay width taper: 明间 > 次间 > 梢间
      expect(meta.bays % 2).toBe(1);
      expect(meta.bays).toBeGreaterThanOrEqual(1);
      expect(meta.bays).toBeLessThanOrEqual(9);
      expect(meta.mingJian).toBeGreaterThan(meta.ciJian);
      expect(meta.ciJian).toBeGreaterThan(meta.shaoJian);

      // Column rule: 柱高不过明间广 & slenderness ratio in [8.5, 14.5]
      expect(meta.colHeight).toBeLessThanOrEqual(meta.mingJian);
      const slenderness = meta.colHeight / meta.colDiam;
      expect(slenderness).toBeGreaterThanOrEqual(8.5);
      expect(slenderness).toBeLessThanOrEqual(14.5);

      // Dougong present on grades 1-5 and omitted on grades 6-8
      if (g <= 5) expect(meta.dougongHeight).toBeGreaterThan(0);
      else expect(meta.dougongHeight).toBe(0);

      // Strictly concave Juzhe roof profile
      expect(isJuzheMonotonicConcave(meta.purlins)).toBe(true);
      expect(meta.cornerLift).toBeGreaterThan(0);
      expect(meta.cornerFlare).toBeGreaterThan(0);
    }
  });

  it('produces strictly monotonically concave roof purlins for both Song 举折 and Qing 举架', () => {
    for (const dynasty of ['song_yingzao', 'ming_qing'] as const) {
      for (const strength of [0.2, 0.5, 0.75, 1.0]) {
        const purlins = buildJuzhePurlins(dynasty, strength, 5);
        expect(purlins[0]).toEqual([0, 0]);
        expect(purlins[purlins.length - 1]).toEqual([1, 1]);
        expect(isJuzheMonotonicConcave(purlins)).toBe(true);
      }
    }

    // Flat straight roof or convex roof must fail concavity check
    expect(isJuzheMonotonicConcave([[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]])).toBe(
      false,
    );
    expect(isJuzheMonotonicConcave([[0, 0], [0.25, 0.4], [0.5, 0.7], [0.75, 0.9], [1, 1]])).toBe(
      false,
    );
  });

  it('compiles chinese_ancient_city with strict 坐北朝南 Siheyuan compounds, 斗拱, 须弥座, 4 瓮城 barbicans, battered walls & 里坊 walls', () => {
    const scene = compileCity(WORLD_PRESETS.chinese_ancient_city, { strictValidation: true });
    expect(
      scene.validation.ok,
      `chinese_ancient_city strict validation failed: ${JSON.stringify(scene.validation.issues)}`,
    ).toBe(true);

    // 1. Fortifications: asymmetric battered walls (外陡内缓), >= 10m 护城马道, 4 cardinal 瓮城 barbicans, cruciform corner towers
    const cw = scene.cityWalls!;
    expect(cw.enabled).toBe(true);
    expect(cw.horsePathWidth).toBeGreaterThanOrEqual(10);
    expect(cw.barbicans?.length).toBe(4);
    for (const barb of cw.barbicans!) {
      expect(barb.wallSegments.length).toBeGreaterThanOrEqual(4);
      expect(barb.arrowTowerGate.name).toContain('箭楼');
    }
    const curtainSegs = cw.wallSegments.filter((s) => !s.isGateOpening);
    expect(curtainSegs.length).toBeGreaterThanOrEqual(8);
    for (const seg of curtainSegs) {
      expect(seg.baseWidth!).toBeGreaterThan(seg.topWidth!);
      expect(seg.outerBatter!).toBeLessThan(seg.innerBatter!);
    }
    expect(cw.cornerTowers.every((t) => t.roofStyle === 'cruciform_xieshan')).toBe(true);

    // 2. Stone-arch bridges & Lifang ward walls
    expect(scene.bridges.every((b) => b.bridgeStyle === 'stone_arch' && b.hasParapet)).toBe(true);
    expect((scene.lifangWalls?.length ?? 0)).toBeGreaterThan(16);

    // 3. Classical buildings carry YingzaoMeta + strict >= 85% 坐北朝南 compliance
    const yzBuildings = scene.buildings.filter((b) => Boolean(b.yingzao));
    expect(yzBuildings.length).toBeGreaterThan(80);
    const compounds = yzBuildings.filter(
      (b) => b.typology === 'siheyuan_compound' || b.typology === 'imperial_hall',
    );
    expect(compounds.length).toBeGreaterThan(20);
    const southRatio = compounds.filter((b) => b.yingzao!.southFacing).length / compounds.length;
    expect(southRatio).toBeGreaterThanOrEqual(0.85);

    // 4. All classical V3 part kinds present
    const partKinds = new Set(scene.buildings.flatMap((b) => b.parts.map((p) => p.kind)));
    expect(partKinds.has('colonnade_bay')).toBe(true);
    expect(partKinds.has('dougong_band')).toBe(true);
    expect(partKinds.has('xumizuo_plinth')).toBe(true);
    expect(partKinds.has('balustrade')).toBe(true);
    expect(partKinds.has('danbi_ramp')).toBe(true);
    expect(partKinds.has('yingbi_screen')).toBe(true);
    expect(partKinds.has('corridor_veranda')).toBe(true);

    // Every roof part with roofProfile passes concavity check
    const roofProfiledParts = scene.buildings.flatMap((b) =>
      b.parts.filter((p) => Boolean(p.roofProfile)),
    );
    expect(roofProfiledParts.length).toBeGreaterThan(100);
    for (const rp of roofProfiledParts) {
      expect(isJuzheMonotonicConcave(rp.roofProfile!.purlins)).toBe(true);
    }

    // 5. Patch to Ming-Qing dynasty + semicircular barbicans and verify strict validation still passes
    const patched = applyPatchOps(WORLD_PRESETS.chinese_ancient_city, [
      {
        op: 'set_ancient_standards',
        patch: { dynasty: 'ming_qing', barbicanShape: 'semicircular', juzheStrength: 0.85 },
      },
    ]);
    expect(patched.ok).toBe(true);
    const qingScene = compileCity(patched.spec, { strictValidation: true });
    expect(qingScene.validation.ok).toBe(true);
    expect(qingScene.cityWalls!.barbicans!.every((b) => b.shape === 'semicircular')).toBe(true);
    expect(
      qingScene.buildings.some((b) => b.yingzao?.dynasty === 'ming_qing'),
    ).toBe(true);

    // Verify validateCityScene rejects corrupted Yingzao bay count with suggestedOps/error
    const corrupted = {
      ...scene,
      buildings: scene.buildings.map((b, i) =>
        i === 0 && b.yingzao
          ? { ...b, yingzao: { ...b.yingzao, bays: 4, caiGrade: 8 as CaiGrade } }
          : b,
      ),
    };
    const badReport = validateCityScene(corrupted, { strict: true });
    expect(badReport.ok).toBe(false);
    expect(badReport.issues.some((i) => i.code === 'YINGZAO_ODD_BAYS')).toBe(true);
  });
});
