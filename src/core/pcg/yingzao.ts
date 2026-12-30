/**
 * Song 《营造法式》(Li Jie, 1103 CE) & Qing 《工程做法》 Modular Architectural Engine.
 *
 * Implements:
 * - Authentic 8-grade `材份制` (1 材 = 15 分 height × 10 分 width; 1 Song 尺 ≈ 0.312 m)
 * - Strict odd-bay (`1/3/5/7/9` 面阔间数) plan proportions (`明间 > 次间 > 梢间`)
 * - Column diameter/height limits (`柱高不过明间广`), `侧脚` (inward lean), `生起` (corner rise)
 * - `斗拱 / 铺作层` band & `出檐` eave overhang & `须弥座 / 台基` podium hierarchy
 * - Exact iterative Song `举折` & Qing `举架` concave purlin roof curve generator
 *   guaranteeing strictly monotonically increasing slope from eave (0,0) to ridge (1,1).
 */
import { clamp } from '../rng';
import type {
  CaiGrade,
  ClassicalRoofStyle,
  RoofProfileData,
  YingzaoMeta,
} from '../schema/scene';
import type { AncientDynasty } from '../schema/worldSpec';

/** 1 Song Chi (宋尺) in meters (~31.2 cm). */
export const SONG_CHI_METERS = 0.312;

export interface CaiGradeSpec {
  grade: CaiGrade;
  label: string;
  /** Single Cai height in Song Cun (寸, 1 寸 = 0.1 尺). */
  caiCun: number;
  /** Single Fen (分° = 1/15 Cai height) in meters. */
  fenMeters: number;
  /** Default odd bay counts for this grade. */
  typicalBays: ReadonlyArray<number>;
  defaultRoofStyle: ClassicalRoofStyle;
  /** Bracket set complexity (铺作数). */
  puzuo: number;
  /** Ridge roof-beast count (走兽数, always odd or 0). */
  beastCount: number;
  hasChiwen: boolean;
  /** Plinth height as fraction of column height (monotonic decreasing with grade). */
  plinthRatio: number;
  /** Base ridge rise / roof depth ratio (举高/进深). */
  baseJuzheRatio: number;
}

const makeFen = (caiCun: number): number => (caiCun * 0.1 * SONG_CHI_METERS) / 15;

export const CAI_GRADE_TABLE: Record<CaiGrade, CaiGradeSpec> = {
  1: {
    grade: 1,
    label: '一等材（皇城殿堂正殿）',
    caiCun: 9.0,
    fenMeters: makeFen(9.0),
    typicalBays: [7, 9],
    defaultRoofStyle: 'double_wudian',
    puzuo: 8,
    beastCount: 9,
    hasChiwen: true,
    plinthRatio: 0.56,
    baseJuzheRatio: 0.335,
  },
  2: {
    grade: 2,
    label: '二等材（鼓楼 / 大城门楼 / 宫殿配殿）',
    caiCun: 8.25,
    fenMeters: makeFen(8.25),
    typicalBays: [5, 7],
    defaultRoofStyle: 'double_xieshan',
    puzuo: 7,
    beastCount: 7,
    hasChiwen: true,
    plinthRatio: 0.5,
    baseJuzheRatio: 0.325,
  },
  3: {
    grade: 3,
    label: '三等材（坛庙大殿 / 角楼 / 礼制厅堂）',
    caiCun: 7.5,
    fenMeters: makeFen(7.5),
    typicalBays: [5],
    defaultRoofStyle: 'xieshan',
    puzuo: 6,
    beastCount: 5,
    hasChiwen: true,
    plinthRatio: 0.42,
    baseJuzheRatio: 0.31,
  },
  4: {
    grade: 4,
    label: '四等材（州府官署 / 牌坊楼阁）',
    caiCun: 7.2,
    fenMeters: makeFen(7.2),
    typicalBays: [5, 3],
    defaultRoofStyle: 'xieshan',
    puzuo: 5,
    beastCount: 5,
    hasChiwen: true,
    plinthRatio: 0.36,
    baseJuzheRatio: 0.3,
  },
  5: {
    grade: 5,
    label: '五等材（府第四合院正房 / 垂花门）',
    caiCun: 6.6,
    fenMeters: makeFen(6.6),
    typicalBays: [3, 5],
    defaultRoofStyle: 'xuanshan',
    puzuo: 4,
    beastCount: 3,
    hasChiwen: false,
    plinthRatio: 0.28,
    baseJuzheRatio: 0.285,
  },
  6: {
    grade: 6,
    label: '六等材（合院正房 / 东西厢房）',
    caiCun: 6.0,
    fenMeters: makeFen(6.0),
    typicalBays: [3],
    defaultRoofStyle: 'yingshan',
    puzuo: 0,
    beastCount: 0,
    hasChiwen: false,
    plinthRatio: 0.22,
    baseJuzheRatio: 0.27,
  },
  7: {
    grade: 7,
    label: '七等材（坊巷民居 / 倒座房 / 坊门）',
    caiCun: 5.25,
    fenMeters: makeFen(5.25),
    typicalBays: [3],
    defaultRoofStyle: 'yingshan',
    puzuo: 0,
    beastCount: 0,
    hasChiwen: false,
    plinthRatio: 0.17,
    baseJuzheRatio: 0.255,
  },
  8: {
    grade: 8,
    label: '八等材（抄手游廊 / 耳房 / 小门楼）',
    caiCun: 4.5,
    fenMeters: makeFen(4.5),
    typicalBays: [1, 3],
    defaultRoofStyle: 'juanpeng',
    puzuo: 0,
    beastCount: 0,
    hasChiwen: false,
    plinthRatio: 0.14,
    baseJuzheRatio: 0.245,
  },
};

/**
 * Generates exact concave purlin profile stations `[tNorm, yNorm]` from eave `(0, 0)` to ridge `(1, 1)`.
 * - `song_yingzao`: iterative Li Jie `举折` chord drops (`Δ_1 = H/10`, `Δ_k = Δ_{k-1}/2`).
 * - `ming_qing`: progressive `举架` rafter pitches (`五举 → 六五举 → 八举 → 九五举`).
 * Both guarantee strictly monotonically increasing slope from eave to ridge!
 */
export function buildJuzhePurlins(
  dynasty: AncientDynasty,
  juzheStrength: number,
  intervals = 4,
): Array<[number, number]> {
  const n = Math.max(4, Math.min(6, Math.round(intervals)));
  const s = clamp(0.45 + 0.55 * clamp(juzheStrength, 0, 1), 0.35, 1.0);

  if (dynasty === 'ming_qing') {
    // Progressive Qing 举架 step slopes normalized cleanly to [0, 1]
    const rawSlopes: number[] = [];
    for (let i = 0; i < n; i++) {
      const frac = i / Math.max(1, n - 1);
      // Base 0.50举 at eave accelerating smoothly to ~0.98举 near ridge
      rawSlopes.push(0.5 + frac * (0.36 + 0.22 * s) + frac * frac * 0.12 * s);
    }
    const sum = rawSlopes.reduce((a, b) => a + b, 0);
    const pts: Array<[number, number]> = [[0, 0]];
    let yAcc = 0;
    for (let i = 0; i < n; i++) {
      yAcc += rawSlopes[i] / sum;
      pts.push([(i + 1) / n, i === n - 1 ? 1 : Number(yAcc.toFixed(5))]);
    }
    return pts;
  }

  // Song 《营造法式》 iterative 举折 from ridge (t=1, y=1) down to eave (t=0, y=0)
  const ys = new Array<number>(n + 1).fill(0);
  ys[0] = 0;
  ys[n] = 1;

  let prevT = 1;
  let prevY = 1;
  let drop = 0.1 * s;

  for (let k = n - 1; k >= 1; k--) {
    const t = k / n;
    // Straight chord from eave (0, 0) to previous upper purlin (prevT, prevY)
    const chordY = (t / prevT) * prevY;
    const droppedY = Math.max(t * 0.35, chordY - drop);
    ys[k] = Number(droppedY.toFixed(5));
    prevT = t;
    prevY = droppedY;
    drop *= 0.5;
  }

  const pts: Array<[number, number]> = [];
  for (let k = 0; k <= n; k++) {
    pts.push([k / n, ys[k]]);
  }
  return pts;
}

/** Verifies strict concave monotonicity across purlin stations from eave to ridge. */
export function isJuzheMonotonicConcave(purlins: ReadonlyArray<[number, number]>): boolean {
  if (purlins.length < 4) return false;
  let prevSlope = -Infinity;
  for (let i = 0; i < purlins.length - 1; i++) {
    const dt = purlins[i + 1][0] - purlins[i][0];
    const dy = purlins[i + 1][1] - purlins[i][1];
    if (dt <= 1e-6 || dy <= 0) return false;
    const slope = dy / dt;
    if (slope <= prevSlope + 1e-4) return false;
    prevSlope = slope;
  }
  return true;
}

export interface SolveYingzaoParams {
  caiGrade: CaiGrade;
  dynasty?: AncientDynasty;
  maxWidth: number;
  maxDepth: number;
  juzheStrength?: number;
  dougongEnabled?: boolean;
  xumizuoEnabled?: boolean;
  southFacing?: boolean;
  roofStyleOverride?: ClassicalRoofStyle;
  preferredBays?: number;
}

/**
 * Solves a fully compliant 《营造法式》 structural envelope inside `(maxWidth, maxDepth)`.
 * Guarantees odd bays, `mingJian > ciJian > shaoJian`, `colHeight <= mingJian`,
 * proportional `斗拱` & `出檐`, and strictly concave `举折` roof purlins.
 */
export function solveYingzaoStructure(params: SolveYingzaoParams): YingzaoMeta {
  const gradeSpec = CAI_GRADE_TABLE[params.caiGrade];
  const dynasty = params.dynasty ?? 'song_yingzao';
  const fen = gradeSpec.fenMeters;
  const caiH = 15 * fen;
  const juzheStrength = params.juzheStrength ?? 0.75;
  const dougongEnabled = params.dougongEnabled ?? true;
  const xumizuoEnabled = params.xumizuoEnabled ?? true;

  // Choose largest odd bay count that keeps mingJian comfortably proportional inside maxWidth
  const idealMingJian = clamp(245 * fen, 2.8, 5.6);
  let bays = params.preferredBays ?? gradeSpec.typicalBays[0];
  if (bays % 2 === 0) bays = Math.max(1, bays - 1);

  const widthFactorForBays = (b: number): number => {
    if (b <= 1) return 1.0;
    if (b === 3) return 1.0 + 2 * 0.82; // 2.64
    if (b === 5) return 1.0 + 2 * 0.82 + 2 * 0.72; // 4.08
    if (b === 7) return 1.0 + 4 * 0.82 + 2 * 0.72; // 5.72
    return 1.0 + 6 * 0.82 + 2 * 0.72; // 9 bays = 7.36
  };

  // Step down odd bay counts cleanly if lot is narrower than grade's typical bay width
  const minMingForGrade = params.caiGrade <= 3 ? 3.0 : 2.2;
  while (bays > 3 && params.maxWidth / widthFactorForBays(bays) < minMingForGrade) {
    bays -= 2;
  }
  if (bays === 3 && params.maxWidth / widthFactorForBays(3) < 1.8) {
    bays = 1;
  }

  const wf = widthFactorForBays(bays);
  const mingJian = clamp(
    Math.min(params.maxWidth / wf, idealMingJian * 1.25),
    Math.min(params.maxWidth / wf, 1.8),
    Math.max(2.0, params.maxWidth / wf),
  );
  const ciJian = Number((mingJian * 0.82).toFixed(3));
  const shaoJian = Number((mingJian * 0.72).toFixed(3));

  // Column proportions strictly adhering to 《营造法式》 ("柱高不过明间广", 8.5..14.5× diameter)
  const rawColDiam = clamp(2.15 * caiH, 30 * fen, 45 * fen);
  const targetColH = clamp(
    rawColDiam * (params.caiGrade <= 3 ? 11.8 : 10.6),
    2.5,
    mingJian * 0.96,
  );
  const colDiam = clamp(rawColDiam, targetColH / 14.0, targetColH / 8.8);
  const colHeight = Number(clamp(targetColH, colDiam * 8.8, Math.min(colDiam * 14.0, mingJian * 0.98)).toFixed(3));

  const ceJiao = Number((colHeight * 0.009).toFixed(4));
  const shengQi = Number(clamp(bays >= 5 ? 0.18 : 0.09, 0.06, 0.24).toFixed(3));

  const hasDougong = dougongEnabled && params.caiGrade <= 5;
  const dougongHeight = hasDougong
    ? Number((colHeight * clamp(0.37 - (params.caiGrade - 1) * 0.022, 0.26, 0.38)).toFixed(3))
    : 0;

  const eaveHeight = colHeight + dougongHeight;
  const eaveOverhang = Number(
    (eaveHeight * clamp(0.28 - (params.caiGrade - 1) * 0.015, 0.17, 0.29)).toFixed(3),
  );

  const plinthScale = xumizuoEnabled && params.caiGrade <= 3 ? 1.0 : 0.72;
  const plinthHeight = Number((colHeight * gradeSpec.plinthRatio * plinthScale).toFixed(3));

  const juzheRatio = Number(
    clamp(
      gradeSpec.baseJuzheRatio + (dynasty === 'ming_qing' ? 0.02 : 0) + (juzheStrength - 0.75) * 0.05,
      0.24,
      0.36,
    ).toFixed(4),
  );
  const purlins = buildJuzhePurlins(dynasty, juzheStrength, params.caiGrade <= 3 ? 5 : 4);
  const roofH = Math.max(1.8, params.maxDepth * juzheRatio);
  const cornerLift = Number((roofH * (0.09 + 0.05 * juzheStrength)).toFixed(3));
  const cornerFlare = Number((eaveOverhang * (0.14 + 0.08 * juzheStrength)).toFixed(3));

  return {
    caiGrade: params.caiGrade,
    dynasty,
    fenMeters: Number(fen.toFixed(5)),
    bays,
    mingJian: Number(mingJian.toFixed(3)),
    ciJian,
    shaoJian,
    colDiam: Number(colDiam.toFixed(3)),
    colHeight,
    ceJiao,
    shengQi,
    dougongHeight,
    eaveOverhang,
    plinthHeight,
    roofStyle: params.roofStyleOverride ?? gradeSpec.defaultRoofStyle,
    juzheRatio,
    purlins,
    cornerLift,
    cornerFlare,
    hasChiwen: gradeSpec.hasChiwen,
    beastCount: gradeSpec.beastCount,
    southFacing: params.southFacing ?? true,
  };
}

/** Extracts a clean RoofProfileData slice from YingzaoMeta for attachment onto BuildingPart. */
export function roofProfileFromYingzao(meta: YingzaoMeta): RoofProfileData {
  return {
    roofStyle: meta.roofStyle,
    juzheRatio: meta.juzheRatio,
    purlins: meta.purlins,
    cornerLift: meta.cornerLift,
    cornerFlare: meta.cornerFlare,
    hasChiwen: meta.hasChiwen,
    beastCount: meta.beastCount,
  };
}
