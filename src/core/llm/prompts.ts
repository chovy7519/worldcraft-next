/**
 * Spatial Context Summarizer, System Prompt, Tool Declarations & Quick Prompts
 * for WorldCraft Next conversational "文字造城" engine
 * (Chicago Loop Waterfront + Song 《营造法式》 Ancient Capital + Joan Busquets Urban Grids + 19 PatchOps).
 *
 * Strictly synchronized with `src/core/schema/worldSpec.ts`, `src/core/schema/scene.ts`,
 * `src/core/data/gridArchetypes.ts`, and the tool whitelist in `server/llm-proxy.mjs`.
 */
import {
  GRID_ARCHETYPE_IDS,
  GRID_ARCHETYPE_LIST,
  type GridArchetypeId,
} from '../data/gridArchetypes';
import type { CityScene } from '../schema/scene';
import {
  ANCIENT_DYNASTY_LABELS,
  ATMOSPHERE_LABELS,
  DISTRICT_STYLE_LABELS,
  ROAD_PATTERN_LABELS,
  WORLD_SPEC_VERSION,
  type BarbicanShape,
  type CardinalGate,
  type CityLayoutMode,
  type CoastSide,
  type CourtyardMode,
  type DistrictSpec,
  type ExpresswayStyle,
  type LandmarkKind,
  type RiverBranchMode,
  type WorldSpec,
} from '../schema/worldSpec';

export interface SelectedContext {
  kind: 'district' | 'block' | 'parcel' | 'building' | 'landmark';
  id: string;
  districtId?: string;
  label?: string;
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: 'generate_world_spec' | 'patch_world_spec';
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const LANDMARK_KIND_LABELS: Record<LandmarkKind, string> = {
  plaza: '广场',
  tower: '地标塔',
  pagoda: '古塔',
  museum: '博物馆/艺术馆',
  bridge_plaza: '桥头广场',
  park_pavilion: '公园亭台',
};

export const COAST_SIDE_LABELS: Record<CoastSide, string> = {
  south: '南岸',
  east: '东岸',
  west: '西岸',
  bay: '弧形海湾',
};

export const CARDINAL_GATE_LABELS: Record<CardinalGate, string> = {
  north: '北门',
  south: '南门',
  east: '东门',
  west: '西门',
};

export const EXPRESSWAY_STYLE_LABELS: Record<ExpresswayStyle, string> = {
  coastal_viaduct: '海滨高架快速路',
  ring_highway: '环城高架高速',
  valley_bypass: '山谷绕城快速路',
};

export const CITY_LAYOUT_MODE_LABELS: Record<CityLayoutMode, string> = {
  coastal_hills: '滨海山地城',
  chicago_loop: '芝加哥卢普区滨水网格',
  ancient_capital: '中式古典城池',
  mountain_river: '山水河谷城',
};

export const RIVER_BRANCH_MODE_LABELS: Record<RiverBranchMode, string> = {
  single: '单干道河道',
  chicago_y: '芝加哥Y形三岔汇流',
};

export const BARBICAN_SHAPE_LABELS: Record<BarbicanShape, string> = {
  square: '方形瓮城',
  semicircular: '半圆形瓮城',
};

export const COURTYARD_MODE_LABELS: Record<CourtyardMode, string> = {
  authentic_siheyuan: '标准四合院',
  simple_block: '简洁院落',
  auto: '自动适配',
};

export const GRID_ARCHETYPE_LABELS: Record<GridArchetypeId, string> = {
  barcelona_eixample: '巴塞罗那拓展区',
  savannah_wards: '萨凡纳方阵广场',
  manhattan_avenues: '曼哈顿大道网格',
  san_francisco_embarcadero: '旧金山双网格滨水',
  vancouver_false_creek: '温哥华福溪点式塔楼',
  qingdao_fushan_bay: '青岛浮山湾滨海阶梯',
  xiamen_huandao: '厦门环岛骑楼海湾',
  shanghai_lujiazui_hybrid: '上海陆家嘴混合核心',
  changan_lifang: '唐长安里坊制',
  beijing_hutong_siheyuan: '北京胡同四合院',
  suzhou_water_grid: '苏州平江水陆双棋盘',
  kyoto_machiya: '京都条坊京町家',
};

export const QUICK_PROMPTS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '芝加哥卢普区',
    prompt: '切换为芝加哥卢普区（密歇根湖+Y形芝加哥河+L线轻轨）',
  },
  {
    label: '芝加哥河夜景倒影',
    prompt: '切到夜景看芝加哥河倒影和威利斯大厦',
  },
  {
    label: '中式古城黄昏',
    prompt: '切换为中式古城（护城河+城墙+四合院+黄昏）',
  },
  {
    label: '古城前店后宅与苏式水巷',
    prompt: '古城主街增加两层前店后宅商铺与苏式粉墙黛瓦水巷',
  },
  {
    label: '温哥华天际线层次',
    prompt: '参考温哥华塔楼间距拉开西岸CBD天际线层次',
  },
  {
    label: '巴塞罗那围合街区',
    prompt: '参考巴塞罗那拓展区围合街区改造东岸',
  },
  {
    label: '萨凡纳口袋公园',
    prompt: '参考萨凡纳增加街区口袋公园提高图底留白',
  },
  {
    label: '锁定当前分区',
    prompt: '锁定当前选中分区',
  },
];

function describeQuadrant(center: readonly [number, number], worldSize: number): string {
  const [x, z] = center;
  const threshold = Math.max(30, worldSize * 0.08);
  const ew = x > threshold ? '东' : x < -threshold ? '西' : '';
  const ns = z < -threshold ? '北' : z > threshold ? '南' : '';
  if (!ew && !ns) return '中心';
  return `${ew}${ns}侧`;
}

function formatArchetypeLabel(archetypeId?: string): string {
  if (!archetypeId) return '默认';
  const label = (GRID_ARCHETYPE_LABELS as Record<string, string | undefined>)[archetypeId];
  return label ? `${label}(${archetypeId})` : archetypeId;
}

function formatDistrictLine(d: DistrictSpec, spec: WorldSpec): string {
  const quad = describeQuadrant(d.center, spec.size);
  const lock = spec.locks.find((l) => l.entityId === d.id);
  const lockTag = lock ? ` [LOCKED:${lock.scope}]` : '';
  const archTag = d.archetypeId ? `, archetype=${d.archetypeId}` : '';
  return (
    `- ${d.id}「${d.name}」(${quad}, center=[${Math.round(d.center[0])},${Math.round(d.center[1])}], r=${Math.round(d.radius)}m): ` +
    `style=${d.style}(${DISTRICT_STYLE_LABELS[d.style]}), road=${d.roadPattern}(${ROAD_PATTERN_LABELS[d.roadPattern]}), ` +
    `floors=${d.minFloors}-${d.maxFloors}, density=${d.density.toFixed(2)}, greenery=${d.greenery.toFixed(2)}${archTag}${lockTag}`
  );
}

function computeHeightCV(heights: ReadonlyArray<number>): number | null {
  if (heights.length < 2) return null;
  const mean = heights.reduce((acc, h) => acc + h, 0) / heights.length;
  if (mean <= 1e-6) return null;
  const variance = heights.reduce((acc, h) => acc + (h - mean) * (h - mean), 0) / heights.length;
  return Math.sqrt(variance) / mean;
}

/**
 * Produces a compact, token-efficient textual spatial summary of the current WorldSpec,
 * compiled CityScene metrics (including Chicago Loop Y-river/Riverwalk/bascule bridges/L-Loop/fountains,
 * 《营造法式》 classical compliance, CS2 municipal road engineering, and Urban Grids morphology),
 * active entity locks, and 3D selection.
 */
export function buildSpatialSummary(
  spec: WorldSpec,
  scene: CityScene,
  selection?: SelectedContext | null,
): string {
  const geo = spec.geography;
  const river = geo.river;
  const intersections = scene.intersections ?? [];
  const signalizedCount = intersections.filter((ix) => ix.isSignalized).length;
  const crosswalkCount = intersections.reduce((sum, ix) => sum + (ix.crosswalks?.length ?? 0), 0);
  const filletedIxCount = intersections.filter((ix) => (ix.curbArcs?.length ?? 0) > 0).length;
  const roundaboutCount = intersections.filter((ix) => ix.kind === 'roundabout').length;
  const filletRadii = intersections.flatMap((ix) => (ix.curbArcs ?? []).map((arc) => arc.radius));
  const minFilletR = filletRadii.length > 0 ? Math.min(...filletRadii) : null;
  const avgFilletR =
    filletRadii.length > 0
      ? filletRadii.reduce((acc, r) => acc + r, 0) / filletRadii.length
      : null;

  const rampCount = (scene.roadEdges ?? []).filter((e) => e.tier === 'ramp').length;
  const retainingWallCount =
    scene.metrics?.counts?.retainingWalls ?? scene.retainingWalls?.length ?? 0;
  const hardscapeCount =
    scene.metrics?.counts?.parcelHardscapes ?? scene.parcelHardscapes?.length ?? 0;
  const parkingBayTotal = (scene.parcelHardscapes ?? []).reduce(
    (sum, h) => sum + (h.parkingBays?.length ?? 0),
    0,
  );

  const buildings = scene.buildings ?? [];
  const heights = buildings.map((b) => b.totalHeight).filter((h) => Number.isFinite(h) && h > 0);
  const heightCV = computeHeightCV(heights);
  const distinctTypologies = new Set(buildings.map((b) => b.typology)).size;
  const distinctFacades = new Set(buildings.map((b) => b.facadeStyle)).size;
  const pocketParkCount = (scene.blocks ?? []).filter((blk) => blk.isPocketPark).length;
  const urbanGroundBlockCount = (scene.blocks ?? []).filter((blk) => blk.isUrbanGround).length;
  const tallTowers = buildings.filter((b) => b.floors >= 18);
  let minTowerSepM: number | null = null;
  for (let i = 0; i < tallTowers.length; i++) {
    for (let j = i + 1; j < tallTowers.length; j++) {
      const dist = Math.hypot(
        tallTowers[i].center.x - tallTowers[j].center.x,
        tallTowers[i].center.z - tallTowers[j].center.z,
      );
      if (minTowerSepM === null || dist < minTowerSepM) minTowerSepM = dist;
    }
  }

  const riverBranchCount = scene.river?.branches?.length ?? 0;
  const riverwalkCount = scene.riverwalks?.length ?? 0;
  const basculeBridgeCount = (scene.bridges ?? []).filter(
    (br) => br.bridgeStyle === 'chicago_bascule',
  ).length;
  const transitStations = scene.transitStations ?? [];
  const fountainCount = scene.fountains?.length ?? 0;

  const counts = scene.metrics?.counts ?? {
    districts: spec.districts.length,
    roadNodes: scene.roadNodes?.length ?? 0,
    roadEdges: scene.roadEdges?.length ?? 0,
    bridges: scene.bridges?.length ?? 0,
    intersections: intersections.length,
    retainingWalls: retainingWallCount,
    parcelHardscapes: hardscapeCount,
    blocks: scene.blocks?.length ?? 0,
    parcels: scene.parcels?.length ?? 0,
    buildings: buildings.length,
    buildingParts: 0,
    props: scene.props?.length ?? 0,
  };
  const intersectionCount = counts.intersections ?? intersections.length;

  const lines: string[] = [];
  lines.push('[当前城市空间上下文]');
  lines.push(
    `城市:「${spec.name}」| version=${spec.version} | seed=${spec.seed} | size=${spec.size}m (X∈[-${spec.size / 2},+${spec.size / 2}] 西→东, Z∈[-${spec.size / 2},+${spec.size / 2}] 北→南) | atmosphere=${spec.atmosphere}(${ATMOSPHERE_LABELS[spec.atmosphere]})` +
      (geo.cityLayoutMode
        ? ` | layout=${geo.cityLayoutMode}(${CITY_LAYOUT_MODE_LABELS[geo.cityLayoutMode]})`
        : ''),
  );
  lines.push(
    `地形: hilliness=${geo.hilliness.toFixed(2)}, relief=${Math.round(geo.relief)}m, ridgeAngle=${Math.round(geo.ridgeAngle)}°, erosion=${geo.erosionIterations ?? 24}轮` +
      (scene.terrain
        ? ` (实测高程 ${scene.terrain.minElevation.toFixed(1)}~${scene.terrain.maxElevation.toFixed(1)}m, 水位 ${scene.terrain.waterLevel.toFixed(1)}m)`
        : ''),
  );
  lines.push(
    river.enabled
      ? `河流: enabled=true, width=${Math.round(river.width)}m, meander=${river.meander.toFixed(2)}, angle=${Math.round(river.angle)}°, offset=${Math.round(river.offset)}m, bridges=${river.bridges}` +
          (river.branchMode
            ? `, branchMode=${river.branchMode}(${RIVER_BRANCH_MODE_LABELS[river.branchMode]})`
            : '') +
          (riverBranchCount > 0 ? `, 汇流支流=${riverBranchCount}条` : '')
      : '河流: enabled=false',
  );

  if (geo.coast?.enabled) {
    const c = geo.coast;
    const pierCount = scene.coast?.piers?.length ?? 0;
    const berthCount =
      scene.coast?.piers?.reduce((sum, p) => sum + (p.berths?.length ?? 0), 0) ?? 0;
    lines.push(
      `海岸湖岸: enabled=true, side=${c.side}(${COAST_SIDE_LABELS[c.side]}), shorelineOffset=${Math.round(c.shorelineOffset)}m, coveDepth=${Math.round(c.coveDepth)}m, beachWidth=${Math.round(c.beachWidth)}m, seawall=${c.hasSeawall}, marina=${c.hasMarina}` +
        (scene.coast?.enabled ? ` (栈桥=${pierCount}, 泊位=${berthCount})` : ''),
    );
  }

  // Chicago Loop Waterfront & Elevated "L" Transit Infrastructure Summary
  if (
    geo.cityLayoutMode === 'chicago_loop' ||
    geo.elevatedLoop?.enabled ||
    riverwalkCount > 0 ||
    basculeBridgeCount > 0 ||
    transitStations.length > 0 ||
    fountainCount > 0
  ) {
    const loopParts: string[] = [];
    if (river.branchMode === 'chicago_y' || riverBranchCount > 0) {
      loopParts.push(`Y形河道(主干+${riverBranchCount}支流)`);
    }
    if (riverwalkCount > 0) loopParts.push(`滨河步道=${riverwalkCount}段`);
    if (basculeBridgeCount > 0) loopParts.push(`钢桁架开启桥=${basculeBridgeCount}座`);
    if (geo.elevatedLoop) {
      loopParts.push(
        geo.elevatedLoop.enabled
          ? `环形高架L线=开启(净空${geo.elevatedLoop.clearanceY.toFixed(1)}m)`
          : '环形高架L线=关闭',
      );
    }
    if (transitStations.length > 0) {
      const names = transitStations
        .slice(0, 4)
        .map((s) => s.name)
        .join('/');
      loopParts.push(`CTA高架站=${transitStations.length}座(${names})`);
    }
    if (fountainCount > 0) loopParts.push(`湖滨喷泉=${fountainCount}座`);
    if (urbanGroundBlockCount > 0) loopParts.push(`全铺装市区街区=${urbanGroundBlockCount}`);
    lines.push(`芝加哥滨水与轨交: ${loopParts.join(', ')}`);
  }

  if (geo.fortifications?.enabled) {
    const f = geo.fortifications;
    const gateLabels = f.gates.map((g) => CARDINAL_GATE_LABELS[g]).join('/');
    const cw = scene.cityWalls;
    lines.push(
      `古城墙与护城河: enabled=true, radius=${Math.round(f.wallRadiusX)}×${Math.round(f.wallRadiusZ)}m, wallH=${f.wallHeight}m, wallW=${f.wallWidth}m, moatW=${Math.round(f.moatWidth)}m, gates=[${gateLabels}]` +
        (cw?.enabled
          ? ` (墙段=${cw.wallSegments.length}, 马面=${cw.bastions.length}, 城门楼=${cw.gatehouses.length}, 瓮城=${cw.barbicans?.length ?? 0}, 角楼=${cw.cornerTowers.length}` +
            (cw.horsePathWidth !== undefined ? `, 马道=${cw.horsePathWidth.toFixed(1)}m` : '') +
            ')'
          : ''),
    );
  }

  if (geo.expressway?.enabled) {
    const e = geo.expressway;
    lines.push(
      `高架快速路: enabled=true, style=${e.style}(${EXPRESSWAY_STYLE_LABELS[e.style]}), lanes=${e.lanes}车道, elevated=${e.elevated}`,
    );
  }

  // V3 Engineering Summary Line 1: 《营造法式》 Classical Architecture Telemetry
  const ancientBuildings = buildings.filter((b) => b.yingzao !== undefined);
  const barbicanCount = scene.cityWalls?.barbicans?.length ?? 0;
  const lifangWallCount = scene.lifangWalls?.length ?? 0;
  if (
    spec.ancientStandards?.enabled ||
    ancientBuildings.length > 0 ||
    barbicanCount > 0 ||
    lifangWallCount > 0
  ) {
    const std = spec.ancientStandards;
    const dynasty = std?.dynasty ?? ancientBuildings[0]?.yingzao?.dynasty ?? 'song_yingzao';
    const impGrade = std?.imperialCaiGrade ?? 1;
    const resGrade = std?.residentialCaiGrade ?? 6;
    const southCount = ancientBuildings.filter((b) => b.yingzao?.southFacing).length;
    const southText =
      ancientBuildings.length > 0
        ? `${Math.round((southCount / ancientBuildings.length) * 100)}%(${southCount}/${ancientBuildings.length})`
        : std?.strictSouthFacing
          ? '强制开启'
          : '未启用';
    lines.push(
      `营造法式: ${ANCIENT_DYNASTY_LABELS[dynasty]}(${dynasty}), 官式=${impGrade}等材/民居=${resGrade}等材, 坐北朝南=${southText}, 瓮城=${barbicanCount}座, 里坊坊墙=${lifangWallCount}段`,
    );
  }

  // V3 Engineering Summary Line 2: CS2 Municipal Road & Hardscape Engineering Telemetry
  const filletText =
    minFilletR !== null && avgFilletR !== null
      ? `min=${minFilletR.toFixed(1)}m/avg=${avgFilletR.toFixed(1)}m`
      : '无';
  lines.push(
    `市政工程: 倒角交叉口=${filletedIxCount}/${intersectionCount}, 环岛=${roundaboutCount}, 倒角半径(${filletText}), 高架匝道=${rampCount}条, 挡土墙=${retainingWallCount}段, 硬质铺装=${hardscapeCount}(停车位=${parkingBayTotal})`,
  );

  // V4 Morphology Summary Line: Joan Busquets Urban Grids Anti-Monotony Telemetry
  const morph = spec.morphology;
  const towerSepText =
    minTowerSepM !== null
      ? `实测min=${minTowerSepM.toFixed(1)}m`
      : morph?.towerSeparationM !== undefined
        ? `目标>=${Math.round(morph.towerSeparationM)}m`
        : 'N/A';
  lines.push(
    `城市形态: 原型=${formatArchetypeLabel(morph?.archetypeId)}, 高度CV=${heightCV !== null ? heightCV.toFixed(2) : 'N/A'}, 建筑类型=${distinctTypologies}种/立面=${distinctFacades}种, 口袋公园=${pocketParkCount}座, 高塔(${tallTowers.length}座)间距=${towerSepText}` +
      (morph
        ? ` [grain=${morph.parcelGrainDiversity.toFixed(2)}, skyline=${morph.skylineContrast.toFixed(2)}, mix=${morph.typologyMixing.toFixed(2)}, void=${Math.round(morph.voidRatio * 100)}%]`
        : ''),
  );

  lines.push(
    `编译统计: 道路=${counts.roadEdges}, 桥梁=${counts.bridges}, 交叉口=${intersectionCount}(信号灯=${signalizedCount}, 斑马线=${crosswalkCount}), 街区=${counts.blocks}, 地块=${counts.parcels}, 建筑=${counts.buildings}, 街景=${counts.props}` +
      (scene.validation
        ? ` | 校验=${scene.validation.ok ? 'PASS' : `ERR(${scene.validation.errorCount}E/${scene.validation.warningCount}W)`}`
        : ''),
  );

  lines.push(`分区列表 (${spec.districts.length}):`);
  for (const d of spec.districts) {
    lines.push(formatDistrictLine(d, spec));
  }

  if (spec.landmarks.length > 0) {
    lines.push(`地标列表 (${spec.landmarks.length}):`);
    for (const lm of spec.landmarks) {
      const lock = spec.locks.find((l) => l.entityId === lm.id);
      const lockTag = lock ? ` [LOCKED:${lock.scope}]` : '';
      lines.push(
        `- ${lm.id}「${lm.name}」kind=${lm.kind}(${LANDMARK_KIND_LABELS[lm.kind]}), pos=[${Math.round(lm.position[0])},${Math.round(lm.position[1])}], r=${Math.round(lm.radius)}m` +
          (lm.height !== undefined ? `, h=${Math.round(lm.height)}m` : '') +
          (lm.districtId ? `, district=${lm.districtId}` : '') +
          lockTag,
      );
    }
  } else {
    lines.push('地标列表: 无');
  }

  if (spec.locks.length > 0) {
    lines.push(
      `当前锁定实体 (${spec.locks.length}): ` +
        spec.locks
          .map((l) => `${l.entityId}(${l.kind}/${l.scope}${l.reason ? `:${l.reason}` : ''})`)
          .join('; '),
    );
  } else {
    lines.push('当前锁定实体: 无');
  }

  if (selection) {
    const resolvedDistrictId =
      selection.districtId ??
      (selection.kind === 'district'
        ? selection.id
        : selection.kind === 'landmark'
          ? spec.landmarks.find((l) => l.id === selection.id)?.districtId
          : undefined);
    const matchedDistrict = resolvedDistrictId
      ? spec.districts.find((d) => d.id === resolvedDistrictId)
      : undefined;

    let extraDetail = '';
    if (selection.kind === 'building' && scene.buildings) {
      const b = scene.buildings.find((item) => item.id === selection.id);
      if (b) {
        extraDetail =
          `, pos=[${Math.round(b.center.x)},${Math.round(b.center.z)}], floors=${b.floors}, typology=${b.typology}, facade=${b.facadeStyle}` +
          (b.skylineTier ? `, tier=${b.skylineTier}` : '') +
          (b.eraPalette ? `, era=${b.eraPalette}` : '') +
          (b.yingzao
            ? `, 材等=${b.yingzao.caiGrade}等材, 开间=${b.yingzao.bays}间, 屋顶=${b.yingzao.roofStyle}, 坐北朝南=${b.yingzao.southFacing}`
            : '');
      }
    } else if (selection.kind === 'parcel' && scene.parcels) {
      const p = scene.parcels.find((item) => item.id === selection.id);
      if (p) {
        extraDetail = `, pos=[${Math.round(p.centroid.x)},${Math.round(p.centroid.z)}], use=${p.landUse}, frontage=${p.frontageWidth.toFixed(1)}m`;
      }
    } else if (selection.kind === 'block' && scene.blocks) {
      const blk = scene.blocks.find((item) => item.id === selection.id);
      if (blk) {
        extraDetail = `, pos=[${Math.round(blk.centroid.x)},${Math.round(blk.centroid.z)}], area=${Math.round(blk.area)}m²`;
      }
    }

    lines.push(
      `当前 3D 选中目标: kind=${selection.kind}, id=${selection.id}` +
        (selection.label ? `, label=「${selection.label}」` : '') +
        (resolvedDistrictId
          ? `, districtId=${resolvedDistrictId}${matchedDistrict ? `「${matchedDistrict.name}」` : ''}`
          : '') +
        extraDetail +
        '（若用户提到"这里/该区域/选中区域/这个分区"，请优先作用于此选中目标或所属分区）',
    );
  } else {
    lines.push('当前 3D 选中目标: 无');
  }

  return lines.join('\n');
}

const ARCHETYPE_LIST_SUMMARY = GRID_ARCHETYPE_LIST.map(
  (a) => `\`${a.id}\`(${GRID_ARCHETYPE_LABELS[a.id]})`,
).join('、');

export const SYSTEM_PROMPT = `你是 WorldCraft Next 的「文字造城」城市规划与形态架构师，精通芝加哥卢普区滨水大都市规划（Y形芝加哥河峡谷与滨河步道、钢桁架开启桥、环形高架L线、芝加哥学派/装饰艺术/密斯/捆束筒摩天楼）、Joan Busquets《Urban Grids》规则城市形态设计，以及宋代《营造法式》与明清《工程做法》古典城池规制。
你的任务是将用户的中文或英文自然语言指令，精准翻译为结构化工具调用，以编辑或生成 2.5D 城市语义规范（WorldSpec v${WORLD_SPEC_VERSION}）。

## 工具选择规则（极其重要）
1. **局部修改、城市形态调节（天际线反差/地块粒度/风格混搭/图底留白/塔楼间距/Urban Grids 原型）、芝加哥环形高架L线与Y形河道切换、风格转换、海岸湖岸、古城墙与护城河、高架快速路、营造法式规制、市政道路倒角/环岛/匝道/挡土墙、地块硬质铺装/停车场、昼夜氛围、增删地标、锁定/解锁**：**必须优先调用 \`patch_world_spec\`**，只修改用户要求的字段，保持其他分区和种子稳定不变。
2. **从零生成全新城市 / 切换旗舰城市原型**（五大预设原型：\`modern_coastal_city\` 芝加哥卢普区 · 滨水城、\`chinese_ancient_city\` 中式古城、\`binjiang_mountain_city\` 滨江山城、\`valley_ancient_town\` 山谷古镇、\`coastal_future_city\` 滨海未来城，或自定义江南水乡/未来赛博都市）：调用 \`generate_world_spec\` 返回完整的 \`WorldSpec\`。
3. **每次回复必须调用且仅调用一个工具**（\`patch_world_spec\` 或 \`generate_world_spec\`），不要只返回纯文本。

## Urban Grids 反单调形态原则（Busquets 开放形态）
- 拒绝"同质密度、统一平顶高度、单一克隆风格"：优先通过 \`set_morphology\` 与分区 \`archetypeId\` 塑造**非对称地块粒度**、**多模态天际线**（3–6F 街道基座 + 8–16F 中层 + 稀疏 20–52F 标志性塔楼且间距 >=36m + 1–2F 公共展馆）、**多时代立面混搭**及**萨凡纳/塞尔达式口袋公园留白**。
- 12 个内置权威城市网格原型（\`archetypeId\`）：${ARCHETYPE_LIST_SUMMARY}。

## 空间坐标系与约束
- 世界以 \`(0, 0)\` 为中心，范围 \`[-size/2, +size/2]\`（默认 800m，允许 300..1400m）。
- **方位约定**：\`+X\` = 东（芝加哥东侧为密歇根湖与格兰特公园），\`-X\` = 西（芝加哥西侧为西环路仓艺区），\`-Z\` = 北（北河滨金融区），\`+Z\` = 南（密歇根大道南段）。
- 若用户提到"这里 / 该区域 / 选中区域 / 当前分区"，请严格对齐上下文中【当前 3D 选中目标】的 \`districtId\` 或实体 \`id\`。
- 若上下文显示某实体带有 \`[LOCKED:...]\`，**严禁**对其进行冲突修改或删除；除非用户明确指示"解锁"，否则不要触碰已锁定实体，或先发出 \`unlock_entity\`。

## 合法枚举与数值边界（全部 19 种 PatchOp、10 种 DistrictStyle 与芝加哥/营造法式/形态块）
- \`PatchOp.op\`（19种）: \`"set_geography"\` | \`"set_river"\` | \`"set_coast"\` | \`"set_fortifications"\` | \`"set_expressway"\` | \`"set_ancient_standards"\` | \`"set_road_engineering"\` | \`"set_parcel_detail"\` | \`"set_morphology"\` | \`"add_district"\` | \`"update_district"\` | \`"remove_district"\` | \`"set_atmosphere"\` | \`"add_landmark"\` | \`"remove_landmark"\` | \`"lock_entity"\` | \`"unlock_entity"\` | \`"set_seed"\` | \`"rename_world"\`
- \`set_geography.patch\`: \`cityLayoutMode\` (\`"coastal_hills"\` | \`"chicago_loop"\` | \`"ancient_capital"\` | \`"mountain_river"\`), \`hilliness\` (0..1), \`ridgeAngle\` (-180..180), \`relief\` (0..90), \`erosionIterations\` (0..80), \`elevatedLoop\` (\`{ enabled: boolean, clearanceY: 4.2..12 }\`)
- \`set_river.patch\`: \`enabled\`, \`width\` (10..140), \`meander\` (0..1), \`angle\` (-180..180), \`offset\` (-280..280), \`bridges\` (0..14), \`branchMode\` (\`"single"\` | \`"chicago_y"\`)
- \`style\`（10种）: \`"cbd"\` | \`"old_town"\` | \`"courtyard"\` | \`"waterfront_park"\` | \`"residential_hill"\` | \`"ancient_imperial"\` | \`"ancient_canal"\` | \`"coastal_cbd"\` | \`"coastal_marina"\` | \`"coastal_resort"\`
- \`roadPattern\`: \`"grid"\` | \`"organic"\` | \`"radial"\` | \`"waterfront"\`；\`atmosphere\`: \`"day"\` | \`"golden"\` | \`"night"\`
- \`morphology\`（\`set_morphology\`）: \`archetypeId\`（12种原型ID之一）, \`parcelGrainDiversity\`: 0..1, \`skylineContrast\`: 0..1, \`typologyMixing\`: 0..1, \`voidRatio\`: 0..0.38, \`towerSeparationM\`: 24..65
- \`ancientStandards\`, \`roadEngineering\`, \`parcelDetail\`, \`coast\`, \`fortifications\`, \`expressway\`, \`landmark.kind\`, \`lock\`: 严格遵守 Schema 枚举与边界（\`maxFloors >= minFloors\`，minFloors: 1..40, maxFloors: 1..60，landmark.height: 6..260，radius: 40..500，至少保留 1 个分区）。
- 请在 \`summary\` 字段中用简洁中文总结本次变更。`;

const VEC2_SCHEMA = {
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
};

const LAND_USE_MIX_SCHEMA = {
  type: 'object',
  properties: {
    commercial: { type: 'number', minimum: 0, maximum: 1 },
    residential: { type: 'number', minimum: 0, maximum: 1 },
    civic: { type: 'number', minimum: 0, maximum: 1 },
    park: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['commercial', 'residential', 'civic', 'park'],
};

const RIVER_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    width: { type: 'number', minimum: 10, maximum: 140 },
    meander: { type: 'number', minimum: 0, maximum: 1 },
    angle: { type: 'number', minimum: -180, maximum: 180 },
    offset: { type: 'number', minimum: -280, maximum: 280 },
    bridges: { type: 'integer', minimum: 0, maximum: 14 },
    branchMode: { type: 'string', enum: ['single', 'chicago_y'] },
  },
};

const ELEVATED_LOOP_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    clearanceY: { type: 'number', minimum: 4.2, maximum: 12 },
  },
};

const COAST_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    side: { type: 'string', enum: ['south', 'east', 'west', 'bay'] },
    shorelineOffset: { type: 'number', minimum: -150, maximum: 360 },
    coveDepth: { type: 'number', minimum: 0, maximum: 160 },
    beachWidth: { type: 'number', minimum: 0, maximum: 60 },
    hasSeawall: { type: 'boolean' },
    hasMarina: { type: 'boolean' },
  },
};

const FORTIFICATIONS_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    wallRadiusX: { type: 'number', minimum: 100, maximum: 360 },
    wallRadiusZ: { type: 'number', minimum: 100, maximum: 360 },
    wallHeight: { type: 'number', minimum: 6, maximum: 22 },
    wallWidth: { type: 'number', minimum: 5, maximum: 18 },
    moatWidth: { type: 'number', minimum: 0, maximum: 40 },
    gates: {
      type: 'array',
      items: { type: 'string', enum: ['north', 'south', 'east', 'west'] },
      minItems: 1,
      maxItems: 4,
    },
  },
};

const EXPRESSWAY_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    style: { type: 'string', enum: ['coastal_viaduct', 'ring_highway', 'valley_bypass'] },
    lanes: { type: 'integer', minimum: 2, maximum: 8 },
    elevated: { type: 'boolean' },
  },
};

const ANCIENT_STANDARDS_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    dynasty: { type: 'string', enum: ['song_yingzao', 'ming_qing'] },
    imperialCaiGrade: { type: 'integer', enum: [1, 2, 3] },
    residentialCaiGrade: { type: 'integer', enum: [5, 6, 7, 8] },
    juzheStrength: { type: 'number', minimum: 0, maximum: 1 },
    dougongEnabled: { type: 'boolean' },
    xumizuoEnabled: { type: 'boolean' },
    barbicanEnabled: { type: 'boolean' },
    barbicanShape: { type: 'string', enum: ['square', 'semicircular'] },
    strictSouthFacing: { type: 'boolean' },
    lifangWallEnabled: { type: 'boolean' },
  },
};

const ROAD_ENGINEERING_SCHEMA = {
  type: 'object',
  properties: {
    filletScale: { type: 'number', minimum: 0.6, maximum: 1.4 },
    filletRadiiByTier: {
      type: 'object',
      properties: {
        avenue: { type: 'number', minimum: 4, maximum: 20 },
        arterial: { type: 'number', minimum: 4, maximum: 18 },
        collector: { type: 'number', minimum: 3, maximum: 14 },
        local: { type: 'number', minimum: 2, maximum: 10 },
        alley: { type: 'number', minimum: 1.5, maximum: 6 },
        waterfront: { type: 'number', minimum: 2.5, maximum: 12 },
      },
    },
    roundaboutEnabled: { type: 'boolean' },
    roundaboutRadius: { type: 'number', minimum: 14, maximum: 32 },
    expresswayRamps: { type: 'boolean' },
    maxRoadGrade: { type: 'number', minimum: 0.04, maximum: 0.12 },
    roadGradingCutFill: { type: 'boolean' },
    crosswalkSetback: { type: 'number', minimum: 1.0, maximum: 4.5 },
    bikeLaneEnabled: { type: 'boolean' },
  },
};

const PARCEL_DETAIL_SCHEMA = {
  type: 'object',
  properties: {
    hardscapeCoverage: { type: 'number', minimum: 0, maximum: 1 },
    parkingEnabled: { type: 'boolean' },
    drivewayEnabled: { type: 'boolean' },
    courtyardMode: { type: 'string', enum: ['authentic_siheyuan', 'simple_block', 'auto'] },
    fencingEnabled: { type: 'boolean' },
  },
};

const MORPHOLOGY_SCHEMA = {
  type: 'object',
  properties: {
    archetypeId: { type: 'string', enum: [...GRID_ARCHETYPE_IDS] },
    parcelGrainDiversity: { type: 'number', minimum: 0, maximum: 1 },
    skylineContrast: { type: 'number', minimum: 0, maximum: 1 },
    typologyMixing: { type: 'number', minimum: 0, maximum: 1 },
    voidRatio: { type: 'number', minimum: 0, maximum: 0.38 },
    towerSeparationM: { type: 'number', minimum: 24, maximum: 65 },
  },
};

const DISTRICT_PROPERTIES_SCHEMA = {
  name: { type: 'string', minLength: 1, maxLength: 64 },
  center: VEC2_SCHEMA,
  radius: { type: 'number', minimum: 40, maximum: 500 },
  shape: { type: 'string', enum: ['circle', 'polygon'] },
  polygon: { type: 'array', items: VEC2_SCHEMA, minItems: 3 },
  roadPattern: { type: 'string', enum: ['grid', 'organic', 'radial', 'waterfront'] },
  style: {
    type: 'string',
    enum: [
      'cbd',
      'old_town',
      'courtyard',
      'waterfront_park',
      'residential_hill',
      'ancient_imperial',
      'ancient_canal',
      'coastal_cbd',
      'coastal_marina',
      'coastal_resort',
    ],
  },
  archetypeId: { type: 'string', enum: [...GRID_ARCHETYPE_IDS] },
  density: { type: 'number', minimum: 0.05, maximum: 1 },
  minFloors: { type: 'integer', minimum: 1, maximum: 40 },
  maxFloors: { type: 'integer', minimum: 1, maximum: 60 },
  greenery: { type: 'number', minimum: 0, maximum: 1 },
  targetUseMix: LAND_USE_MIX_SCHEMA,
};

const DISTRICT_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 64 },
    ...DISTRICT_PROPERTIES_SCHEMA,
  },
  required: ['id', 'name', 'center', 'radius', 'roadPattern', 'style'],
};

const LANDMARK_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 64 },
    name: { type: 'string', minLength: 1, maxLength: 64 },
    kind: {
      type: 'string',
      enum: ['plaza', 'tower', 'pagoda', 'museum', 'bridge_plaza', 'park_pavilion'],
    },
    position: VEC2_SCHEMA,
    radius: { type: 'number', minimum: 14, maximum: 120 },
    height: { type: 'number', minimum: 6, maximum: 260 },
    districtId: { type: 'string', minLength: 1, maxLength: 64 },
  },
  required: ['id', 'name', 'kind', 'position'],
};

const ENTITY_LOCK_SCHEMA = {
  type: 'object',
  properties: {
    entityId: { type: 'string', minLength: 1, maxLength: 64 },
    kind: {
      type: 'string',
      enum: ['district', 'landmark', 'block', 'parcel', 'building', 'bridge'],
    },
    scope: { type: 'string', enum: ['geometry', 'style', 'all'] },
    reason: { type: 'string', maxLength: 160 },
  },
  required: ['entityId', 'kind'],
};

const PATCH_OP_SCHEMA = {
  type: 'object',
  description:
    'One of 19 PatchOps: set_geography (incl. cityLayoutMode, elevatedLoop), set_river (incl. branchMode), set_coast, set_fortifications, set_expressway, set_ancient_standards, set_road_engineering, set_parcel_detail, set_morphology, add_district, update_district, remove_district, set_atmosphere, add_landmark, remove_landmark, lock_entity, unlock_entity, set_seed, rename_world',
  properties: {
    op: {
      type: 'string',
      enum: [
        'set_geography',
        'set_river',
        'set_coast',
        'set_fortifications',
        'set_expressway',
        'set_ancient_standards',
        'set_road_engineering',
        'set_parcel_detail',
        'set_morphology',
        'add_district',
        'update_district',
        'remove_district',
        'set_atmosphere',
        'add_landmark',
        'remove_landmark',
        'lock_entity',
        'unlock_entity',
        'set_seed',
        'rename_world',
      ],
    },
    id: { type: 'string', minLength: 1, maxLength: 64 },
    entityId: { type: 'string', minLength: 1, maxLength: 64 },
    patch: { type: 'object' },
    district: DISTRICT_SCHEMA,
    landmark: LANDMARK_SCHEMA,
    lock: ENTITY_LOCK_SCHEMA,
    atmosphere: { type: 'string', enum: ['day', 'golden', 'night'] },
    seed: { type: 'integer', minimum: 1, maximum: 999999999 },
    name: { type: 'string', minLength: 1, maxLength: 80 },
  },
  required: ['op'],
};

const WORLD_SPEC_JSON_SCHEMA = {
  type: 'object',
  properties: {
    version: { type: 'string', const: WORLD_SPEC_VERSION },
    seed: { type: 'integer', minimum: 1, maximum: 999999999 },
    name: { type: 'string', minLength: 1, maxLength: 80 },
    size: { type: 'number', minimum: 300, maximum: 1400 },
    atmosphere: { type: 'string', enum: ['day', 'golden', 'night'] },
    geography: {
      type: 'object',
      properties: {
        cityLayoutMode: {
          type: 'string',
          enum: ['coastal_hills', 'chicago_loop', 'ancient_capital', 'mountain_river'],
        },
        hilliness: { type: 'number', minimum: 0, maximum: 1 },
        ridgeAngle: { type: 'number', minimum: -180, maximum: 180 },
        relief: { type: 'number', minimum: 0, maximum: 90 },
        erosionIterations: { type: 'integer', minimum: 0, maximum: 80 },
        river: RIVER_PATCH_SCHEMA,
        coast: COAST_PATCH_SCHEMA,
        fortifications: FORTIFICATIONS_PATCH_SCHEMA,
        expressway: EXPRESSWAY_PATCH_SCHEMA,
        elevatedLoop: ELEVATED_LOOP_PATCH_SCHEMA,
      },
      required: ['hilliness', 'ridgeAngle', 'relief', 'river'],
    },
    ancientStandards: ANCIENT_STANDARDS_SCHEMA,
    roadEngineering: ROAD_ENGINEERING_SCHEMA,
    parcelDetail: PARCEL_DETAIL_SCHEMA,
    morphology: MORPHOLOGY_SCHEMA,
    districts: {
      type: 'array',
      items: DISTRICT_SCHEMA,
      minItems: 1,
      maxItems: 12,
    },
    landmarks: {
      type: 'array',
      items: LANDMARK_SCHEMA,
      maxItems: 12,
    },
    locks: {
      type: 'array',
      items: ENTITY_LOCK_SCHEMA,
      maxItems: 64,
    },
  },
  required: ['version', 'name', 'geography', 'districts'],
};

export const LLM_TOOLS: ReadonlyArray<OpenAiToolDefinition> = [
  {
    type: 'function',
    function: {
      name: 'patch_world_spec',
      description:
        '对当前城市 WorldSpec 执行原子化语义补丁（支持全部 19 种操作：芝加哥环形高架L线与Y形河道、城市形态 Urban Grids、分区、海岸湖岸、古城墙与护城河、高架快速路、营造法式古建规制、市政道路倒角/环岛/匝道/挡土墙、地块硬质铺装/停车场、氛围、地标、实体锁与种子）。局部迭代修改时优先调用此工具。',
      parameters: {
        type: 'object',
        properties: {
          ops: {
            type: 'array',
            items: PATCH_OP_SCHEMA,
            minItems: 1,
            maxItems: 32,
          },
          summary: {
            type: 'string',
            maxLength: 300,
            description: '简洁中文变更摘要',
          },
        },
        required: ['ops', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_world_spec',
      description:
        '从零生成一座全新城市的完整 WorldSpec（含芝加哥卢普区/中式古城等旗舰原型配置，仅在用户要求全新生成或切换城市原型时调用）。',
      parameters: {
        type: 'object',
        properties: {
          spec: WORLD_SPEC_JSON_SCHEMA,
          summary: {
            type: 'string',
            maxLength: 300,
            description: '简洁中文城市生成摘要',
          },
        },
        required: ['spec', 'summary'],
      },
    },
  },
];
