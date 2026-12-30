/**
 * Transactional Patch Applier (all 19 V4 PatchOps with Chinese diff summaries & lock-conflict rollback)
 * and Deterministic Conversational Offline Intent Parser
 * (Chinese + English, Joan Busquets Urban Grids Morphology + Song 《营造法式》 + CS2 Road Engineering).
 */
import type { GridArchetypeId } from '../data/gridArchetypes';
import { clamp, hash32 } from '../rng';
import {
  ANCIENT_DYNASTY_LABELS,
  ATMOSPHERE_LABELS,
  CoastSpecSchema,
  DISTRICT_STYLE_LABELS,
  ExpresswaySpecSchema,
  FortificationsSpecSchema,
  PatchOpSchema,
  ROAD_PATTERN_LABELS,
  UrbanMorphologySpecSchema,
  WORLD_PRESETS,
  WORLD_SPEC_VERSION,
  WorldSpecSchema,
  applyPatchOps,
  type AncientStandardsSpec,
  type Atmosphere,
  type CityLayoutMode,
  type CoastSpec,
  type DistrictPatch,
  type DistrictSpec,
  type DistrictStyle,
  type ElevatedLoopSpec,
  type ExpresswaySpec,
  type FilletRadiiByTier,
  type FortificationsSpec,
  type LandmarkKind,
  type LandmarkSpec,
  type LockScope,
  type ParcelDetailSpec,
  type PatchOp,
  type RiverSpec,
  type RoadEngineeringSpec,
  type RoadPattern,
  type UrbanMorphologySpec,
  type WorldSpec,
} from '../schema/worldSpec';
import {
  BARBICAN_SHAPE_LABELS,
  CARDINAL_GATE_LABELS,
  CITY_LAYOUT_MODE_LABELS,
  COAST_SIDE_LABELS,
  COURTYARD_MODE_LABELS,
  EXPRESSWAY_STYLE_LABELS,
  GRID_ARCHETYPE_LABELS,
  LANDMARK_KIND_LABELS,
  RIVER_BRANCH_MODE_LABELS,
  type SelectedContext,
} from './prompts';

export interface PatchConflictSummary {
  code: string;
  message: string;
  entityId?: string;
}

export interface TransactionalPatchResult {
  ok: boolean;
  spec: WorldSpec;
  appliedOps: PatchOp[];
  conflicts: PatchConflictSummary[];
  diffSummary: string[];
}

export interface OfflineIntentResult {
  mode: 'replace_spec' | 'patch';
  nextSpec?: WorldSpec;
  ops: PatchOp[];
  summary: string;
}

const LOCK_SCOPE_LABELS: Record<LockScope, string> = {
  all: '全部锁定',
  geometry: '几何锁定',
  style: '风格锁定',
};

const LOCK_KIND_LABELS = {
  district: '分区',
  landmark: '地标',
  block: '街区',
  parcel: '地块',
  building: '建筑',
  bridge: '桥梁',
} as const;

const FILLET_TIER_LABELS: Record<keyof FilletRadiiByTier, string> = {
  avenue: '大道',
  arterial: '主干道',
  collector: '次干道',
  local: '支路',
  alley: '坊巷',
  waterfront: '滨水路',
};

function archetypeName(id: string): string {
  return (GRID_ARCHETYPE_LABELS as Record<string, string | undefined>)[id] ?? id;
}

/**
 * Formats any of the 19 V4 PatchOps into a concise Chinese diff string using entity name maps.
 */
export function formatPatchOpSummary(
  op: PatchOp,
  districtNames: Map<string, string>,
  landmarkNames: Map<string, string>,
): string {
  switch (op.op) {
    case 'set_geography': {
      const parts: string[] = [];
      if (op.patch.cityLayoutMode !== undefined) {
        parts.push(`布局模式 → ${CITY_LAYOUT_MODE_LABELS[op.patch.cityLayoutMode]}`);
      }
      if (op.patch.hilliness !== undefined) parts.push(`起伏度 → ${op.patch.hilliness.toFixed(2)}`);
      if (op.patch.relief !== undefined) parts.push(`最大高差 → ${Math.round(op.patch.relief)}m`);
      if (op.patch.ridgeAngle !== undefined) parts.push(`山脊走向 → ${Math.round(op.patch.ridgeAngle)}°`);
      if (op.patch.erosionIterations !== undefined) {
        parts.push(`水力侵蚀 → ${op.patch.erosionIterations} 轮`);
      }
      if (op.patch.elevatedLoop !== undefined) {
        const el = op.patch.elevatedLoop;
        if (el.enabled === false) {
          parts.push('环形高架轻轨 (L线) → 关闭');
        } else {
          const detail =
            el.clearanceY !== undefined ? `（净空 ${el.clearanceY.toFixed(1)}m）` : '';
          parts.push(`环形高架轻轨 (L线) → ${el.enabled === true ? '开启' : '调整'}${detail}`);
        }
      }
      return parts.length > 0 ? `调整地形与空间结构：${parts.join('，')}` : '调整地形参数';
    }
    case 'set_river': {
      if (op.patch.enabled === false) {
        return '取消河流（改为陆地地形）';
      }
      const parts: string[] = [];
      if (op.patch.enabled === true) parts.push('启用河道');
      if (op.patch.branchMode !== undefined) {
        parts.push(`河道形态 → ${RIVER_BRANCH_MODE_LABELS[op.patch.branchMode]}`);
      }
      if (op.patch.width !== undefined) parts.push(`河宽 → ${Math.round(op.patch.width)}m`);
      if (op.patch.meander !== undefined) parts.push(`弯曲度 → ${op.patch.meander.toFixed(2)}`);
      if (op.patch.angle !== undefined) parts.push(`流向 → ${Math.round(op.patch.angle)}°`);
      if (op.patch.offset !== undefined) parts.push(`偏移 → ${Math.round(op.patch.offset)}m`);
      if (op.patch.bridges !== undefined) parts.push(`跨江桥梁 → ${op.patch.bridges} 座`);
      return parts.length > 0 ? `调整河流：${parts.join('，')}` : '调整河道参数';
    }
    case 'set_coast': {
      if (op.patch.enabled === false) {
        return '关闭海岸海湾（改为内陆地形）';
      }
      const parts: string[] = [];
      if (op.patch.enabled === true) parts.push('启用海湾');
      if (op.patch.side !== undefined) parts.push(`方位 → ${COAST_SIDE_LABELS[op.patch.side]}`);
      if (op.patch.shorelineOffset !== undefined) {
        parts.push(`海岸线偏移 → ${Math.round(op.patch.shorelineOffset)}m`);
      }
      if (op.patch.coveDepth !== undefined) parts.push(`海湾深度 → ${Math.round(op.patch.coveDepth)}m`);
      if (op.patch.beachWidth !== undefined) parts.push(`沙滩宽度 → ${Math.round(op.patch.beachWidth)}m`);
      if (op.patch.hasSeawall !== undefined) {
        parts.push(`海堤步道 → ${op.patch.hasSeawall ? '开启' : '关闭'}`);
      }
      if (op.patch.hasMarina !== undefined) {
        parts.push(`游艇码头 → ${op.patch.hasMarina ? '开启' : '关闭'}`);
      }
      return parts.length > 0 ? `调整海岸海湾：${parts.join('，')}` : '调整海岸参数';
    }
    case 'set_fortifications': {
      if (op.patch.enabled === false) {
        return '拆除古城墙与护城河';
      }
      const parts: string[] = [];
      if (op.patch.enabled === true) parts.push('启用古城防御体系');
      if (op.patch.wallRadiusX !== undefined || op.patch.wallRadiusZ !== undefined) {
        const rx = op.patch.wallRadiusX !== undefined ? `${Math.round(op.patch.wallRadiusX)}` : '原值';
        const rz = op.patch.wallRadiusZ !== undefined ? `${Math.round(op.patch.wallRadiusZ)}` : '原值';
        parts.push(`城垣半径 → ${rx}×${rz}m`);
      }
      if (op.patch.wallHeight !== undefined) parts.push(`城墙高 → ${op.patch.wallHeight.toFixed(1)}m`);
      if (op.patch.wallWidth !== undefined) parts.push(`墙厚 → ${op.patch.wallWidth.toFixed(1)}m`);
      if (op.patch.moatWidth !== undefined) {
        parts.push(
          op.patch.moatWidth === 0 ? '护城河 → 取消' : `护城河宽 → ${Math.round(op.patch.moatWidth)}m`,
        );
      }
      if (op.patch.gates !== undefined) {
        parts.push(`城门 → ${op.patch.gates.map((g) => CARDINAL_GATE_LABELS[g]).join('/')}`);
      }
      return parts.length > 0 ? `调整古城墙：${parts.join('，')}` : '调整古城墙参数';
    }
    case 'set_expressway': {
      if (op.patch.enabled === false) {
        return '关闭高架快速路';
      }
      const parts: string[] = [];
      if (op.patch.enabled === true) parts.push('启用快速路');
      if (op.patch.style !== undefined) {
        parts.push(`线型 → ${EXPRESSWAY_STYLE_LABELS[op.patch.style]}`);
      }
      if (op.patch.lanes !== undefined) parts.push(`车道 → ${op.patch.lanes} 车道`);
      if (op.patch.elevated !== undefined) {
        parts.push(`敷设 → ${op.patch.elevated ? '高架立交' : '地面快速路'}`);
      }
      return parts.length > 0 ? `调整快速路：${parts.join('，')}` : '调整快速路参数';
    }
    case 'set_ancient_standards': {
      if (op.patch.enabled === false) {
        return '关闭营造法式古建规制';
      }
      const parts: string[] = [];
      if (op.patch.dynasty !== undefined) {
        parts.push(`制式 → ${ANCIENT_DYNASTY_LABELS[op.patch.dynasty]}`);
      }
      if (op.patch.imperialCaiGrade !== undefined) {
        parts.push(`官式材等 → ${op.patch.imperialCaiGrade}等材`);
      }
      if (op.patch.residentialCaiGrade !== undefined) {
        parts.push(`民居材等 → ${op.patch.residentialCaiGrade}等材`);
      }
      if (op.patch.juzheStrength !== undefined) {
        parts.push(`举折曲率 → ${op.patch.juzheStrength.toFixed(2)}`);
      }
      if (op.patch.dougongEnabled !== undefined) {
        parts.push(`斗拱 → ${op.patch.dougongEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.xumizuoEnabled !== undefined) {
        parts.push(`须弥座 → ${op.patch.xumizuoEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.barbicanEnabled !== undefined) {
        parts.push(`瓮城 → ${op.patch.barbicanEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.barbicanShape !== undefined) {
        parts.push(`瓮城形制 → ${BARBICAN_SHAPE_LABELS[op.patch.barbicanShape]}`);
      }
      if (op.patch.strictSouthFacing !== undefined) {
        parts.push(`坐北朝南 → ${op.patch.strictSouthFacing ? '严格遵循' : '自由朝向'}`);
      }
      if (op.patch.lifangWallEnabled !== undefined) {
        parts.push(`里坊坊墙 → ${op.patch.lifangWallEnabled ? '开启' : '关闭'}`);
      }
      return parts.length > 0 ? `调整营造法式：${parts.join('，')}` : '启用营造法式古建规制';
    }
    case 'set_road_engineering': {
      const parts: string[] = [];
      if (op.patch.filletScale !== undefined) {
        parts.push(`倒角倍率 → ${op.patch.filletScale.toFixed(2)}×`);
      }
      if (op.patch.filletRadiiByTier) {
        const tierParts = (
          Object.entries(op.patch.filletRadiiByTier) as Array<
            [keyof FilletRadiiByTier, number | undefined]
          >
        )
          .filter(([, v]) => v !== undefined)
          .map(([tier, v]) => `${FILLET_TIER_LABELS[tier]} ${v}m`);
        if (tierParts.length > 0) parts.push(`倒角半径 → ${tierParts.join('/')}`);
      }
      if (op.patch.roundaboutEnabled !== undefined) {
        parts.push(`现代环岛 → ${op.patch.roundaboutEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.roundaboutRadius !== undefined) {
        parts.push(`环岛半径 → ${Math.round(op.patch.roundaboutRadius)}m`);
      }
      if (op.patch.expresswayRamps !== undefined) {
        parts.push(`高架上下匝道 → ${op.patch.expresswayRamps ? '开启' : '关闭'}`);
      }
      if (op.patch.maxRoadGrade !== undefined) {
        parts.push(`最大纵坡 → ${(op.patch.maxRoadGrade * 100).toFixed(1)}%`);
      }
      if (op.patch.roadGradingCutFill !== undefined) {
        parts.push(`路基整平挡土墙 → ${op.patch.roadGradingCutFill ? '开启' : '关闭'}`);
      }
      if (op.patch.crosswalkSetback !== undefined) {
        parts.push(`斑马线退距 → ${op.patch.crosswalkSetback.toFixed(1)}m`);
      }
      if (op.patch.bikeLaneEnabled !== undefined) {
        parts.push(`非机动车道 → ${op.patch.bikeLaneEnabled ? '开启' : '关闭'}`);
      }
      return parts.length > 0 ? `调整市政道路工程：${parts.join('，')}` : '调整市政道路工程参数';
    }
    case 'set_parcel_detail': {
      const parts: string[] = [];
      if (op.patch.hardscapeCoverage !== undefined) {
        parts.push(`硬质铺装率 → ${Math.round(op.patch.hardscapeCoverage * 100)}%`);
      }
      if (op.patch.parkingEnabled !== undefined) {
        parts.push(`地面停车场 → ${op.patch.parkingEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.drivewayEnabled !== undefined) {
        parts.push(`地块车道 → ${op.patch.drivewayEnabled ? '开启' : '关闭'}`);
      }
      if (op.patch.courtyardMode !== undefined) {
        parts.push(`院落模式 → ${COURTYARD_MODE_LABELS[op.patch.courtyardMode]}`);
      }
      if (op.patch.fencingEnabled !== undefined) {
        parts.push(`地块围界 → ${op.patch.fencingEnabled ? '开启' : '关闭'}`);
      }
      return parts.length > 0 ? `调整地块细部：${parts.join('，')}` : '调整地块细部参数';
    }
    case 'set_morphology': {
      const parts: string[] = [];
      if (op.patch.archetypeId !== undefined) {
        parts.push(`原型 → ${archetypeName(op.patch.archetypeId)}`);
      }
      if (op.patch.parcelGrainDiversity !== undefined) {
        parts.push(`地块粒度 ${op.patch.parcelGrainDiversity.toFixed(2)}`);
      }
      if (op.patch.skylineContrast !== undefined) {
        parts.push(`天际线反差 ${op.patch.skylineContrast.toFixed(2)}`);
      }
      if (op.patch.typologyMixing !== undefined) {
        parts.push(`风格混搭 ${op.patch.typologyMixing.toFixed(2)}`);
      }
      if (op.patch.towerSeparationM !== undefined) {
        parts.push(`塔楼间距 ${Math.round(op.patch.towerSeparationM)}m`);
      }
      if (op.patch.voidRatio !== undefined) {
        parts.push(`留白率 ${Math.round(op.patch.voidRatio * 100)}%`);
      }
      return parts.length > 0
        ? `调整城市形态 (Urban Grids)：${parts.join('，')}`
        : '调整城市形态 (Urban Grids) 参数';
    }
    case 'add_district': {
      districtNames.set(op.district.id, op.district.name);
      return `新增分区「${op.district.name}」：${DISTRICT_STYLE_LABELS[op.district.style]}，${ROAD_PATTERN_LABELS[op.district.roadPattern]}，${op.district.minFloors}–${op.district.maxFloors} 层`;
    }
    case 'update_district': {
      const name = districtNames.get(op.id) ?? op.id;
      if (op.patch.name) districtNames.set(op.id, op.patch.name);
      const parts: string[] = [];
      if (op.patch.name !== undefined) parts.push(`名称 →「${op.patch.name}」`);
      if (op.patch.archetypeId !== undefined) {
        parts.push(`原型 → ${archetypeName(op.patch.archetypeId)}`);
      }
      if (op.patch.style !== undefined) parts.push(`风格 → ${DISTRICT_STYLE_LABELS[op.patch.style]}`);
      if (op.patch.roadPattern !== undefined) parts.push(`路网 → ${ROAD_PATTERN_LABELS[op.patch.roadPattern]}`);
      if (op.patch.minFloors !== undefined || op.patch.maxFloors !== undefined) {
        const minF = op.patch.minFloors !== undefined ? `${op.patch.minFloors}` : '原值';
        const maxF = op.patch.maxFloors !== undefined ? `${op.patch.maxFloors}` : '原值';
        parts.push(`层高 → ${minF}–${maxF} 层`);
      }
      if (op.patch.density !== undefined) parts.push(`密度 → ${op.patch.density.toFixed(2)}`);
      if (op.patch.greenery !== undefined) parts.push(`绿化 → ${op.patch.greenery.toFixed(2)}`);
      if (op.patch.radius !== undefined) parts.push(`半径 → ${Math.round(op.patch.radius)}m`);
      if (op.patch.center !== undefined) {
        parts.push(`中心 → [${Math.round(op.patch.center[0])}, ${Math.round(op.patch.center[1])}]`);
      }
      return parts.length > 0 ? `更新分区「${name}」：${parts.join('，')}` : `更新分区「${name}」`;
    }
    case 'remove_district': {
      const name = districtNames.get(op.id) ?? op.id;
      districtNames.delete(op.id);
      return `移除分区「${name}」`;
    }
    case 'set_atmosphere':
      return `切换氛围光照 → ${ATMOSPHERE_LABELS[op.atmosphere]}`;
    case 'add_landmark': {
      landmarkNames.set(op.landmark.id, op.landmark.name);
      return `新增地标「${op.landmark.name}」（${LANDMARK_KIND_LABELS[op.landmark.kind]}，坐标 [${Math.round(op.landmark.position[0])}, ${Math.round(op.landmark.position[1])}]）`;
    }
    case 'remove_landmark': {
      const name = landmarkNames.get(op.id) ?? op.id;
      landmarkNames.delete(op.id);
      return `移除地标「${name}」`;
    }
    case 'lock_entity': {
      const entityName =
        districtNames.get(op.lock.entityId) ??
        landmarkNames.get(op.lock.entityId) ??
        op.lock.entityId;
      const scopeLabel = LOCK_SCOPE_LABELS[op.lock.scope];
      const kindLabel = LOCK_KIND_LABELS[op.lock.kind];
      return `锁定${kindLabel}「${entityName}」（${scopeLabel}${op.lock.reason ? `：${op.lock.reason}` : ''}）`;
    }
    case 'unlock_entity': {
      const entityName =
        districtNames.get(op.entityId) ?? landmarkNames.get(op.entityId) ?? op.entityId;
      return `解锁实体「${entityName}」`;
    }
    case 'set_seed':
      return `更新随机种子 → ${op.seed}`;
    case 'rename_world':
      return `重命名城市 →「${op.name}」`;
  }
}

/**
 * Wraps `applyPatchOps` with upfront per-op Zod validation, atomic rollback on any
 * lock conflict or schema error, and human-readable Chinese `diffSummary[]`.
 */
export function applyTransactionalPatch(
  spec: WorldSpec,
  ops: PatchOp[],
): TransactionalPatchResult {
  if (ops.length === 0) {
    return { ok: true, spec, appliedOps: [], conflicts: [], diffSummary: [] };
  }

  const validatedOps: PatchOp[] = [];
  const schemaConflicts: PatchConflictSummary[] = [];

  for (let i = 0; i < ops.length; i++) {
    const parsed = PatchOpSchema.safeParse(ops[i]);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'op'}: ${issue.message}`)
        .join('; ');
      schemaConflicts.push({
        code: 'SCHEMA_INVALID',
        message: `ops[${i}] 校验失败: ${detail}`,
      });
    } else {
      validatedOps.push(parsed.data);
    }
  }

  if (schemaConflicts.length > 0) {
    return {
      ok: false,
      spec,
      appliedOps: [],
      conflicts: schemaConflicts,
      diffSummary: [],
    };
  }

  const applied = applyPatchOps(spec, validatedOps);
  if (!applied.ok) {
    return {
      ok: false,
      spec,
      appliedOps: [],
      conflicts: applied.conflicts.map((c) => ({
        code: c.code,
        message: c.message,
        ...(c.entityId !== undefined ? { entityId: c.entityId } : {}),
      })),
      diffSummary: [],
    };
  }

  const districtNames = new Map<string, string>(spec.districts.map((d) => [d.id, d.name]));
  const landmarkNames = new Map<string, string>(spec.landmarks.map((l) => [l.id, l.name]));
  const diffSummary = applied.appliedOps.map((op) =>
    formatPatchOpSummary(op, districtNames, landmarkNames),
  );

  return {
    ok: true,
    spec: applied.spec,
    appliedOps: applied.appliedOps,
    conflicts: [],
    diffSummary,
  };
}

// ---------------------------------------------------------------------------
// Extended Curated Archetypes for Offline Full-City Generation
// ---------------------------------------------------------------------------

function buildJiangnanWaterTownSpec(seed: number, atmosphere: Atmosphere): WorldSpec {
  return WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed,
    name: '江南水乡',
    size: 640,
    atmosphere,
    geography: {
      hilliness: 0.14,
      ridgeAngle: 12,
      relief: 9,
      erosionIterations: 16,
      river: {
        enabled: true,
        width: 38,
        meander: 0.72,
        angle: 16,
        offset: -8,
        bridges: 4,
      },
    },
    ancientStandards: {
      enabled: true,
      dynasty: 'song_yingzao',
      imperialCaiGrade: 3,
      residentialCaiGrade: 7,
      juzheStrength: 0.76,
      dougongEnabled: true,
      xumizuoEnabled: false,
      barbicanEnabled: false,
      barbicanShape: 'square',
      strictSouthFacing: true,
      lifangWallEnabled: false,
    },
    parcelDetail: {
      hardscapeCoverage: 0.84,
      parkingEnabled: false,
      drivewayEnabled: false,
      courtyardMode: 'authentic_siheyuan',
      fencingEnabled: true,
    },
    morphology: {
      archetypeId: 'suzhou_water_grid',
      parcelGrainDiversity: 0.82,
      skylineContrast: 0.55,
      typologyMixing: 0.85,
      voidRatio: 0.18,
      towerSeparationM: 38,
    },
    districts: [
      {
        id: 'd_canal_old_town',
        name: '粉墙黛瓦水巷',
        center: [-115, -35],
        radius: 175,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'ancient_canal',
        archetypeId: 'suzhou_water_grid',
        density: 0.84,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.6,
        targetUseMix: { commercial: 0.34, residential: 0.5, civic: 0.06, park: 0.1 },
      },
      {
        id: 'd_east_courtyard',
        name: '东厢园林合院',
        center: [130, -25],
        radius: 170,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'courtyard',
        density: 0.74,
        minFloors: 2,
        maxFloors: 4,
        greenery: 0.66,
        targetUseMix: { commercial: 0.2, residential: 0.58, civic: 0.08, park: 0.14 },
      },
      {
        id: 'd_willow_waterfront',
        name: '烟雨垂柳水岸',
        center: [0, 15],
        radius: 120,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.18,
        minFloors: 1,
        maxFloors: 2,
        greenery: 0.9,
        targetUseMix: { commercial: 0.12, residential: 0.04, civic: 0.16, park: 0.68 },
      },
      {
        id: 'd_south_market',
        name: '南渡茶肆坊',
        center: [75, 165],
        radius: 150,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'ancient_canal',
        density: 0.78,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.58,
        targetUseMix: { commercial: 0.42, residential: 0.42, civic: 0.06, park: 0.1 },
      },
    ],
    landmarks: [
      {
        id: 'lm_water_pavilion',
        name: '听雨亭',
        kind: 'park_pavilion',
        position: [-26, 20],
        radius: 24,
        height: 14,
        districtId: 'd_willow_waterfront',
      },
      {
        id: 'lm_canal_pagoda',
        name: '云溪古塔',
        kind: 'pagoda',
        position: [155, -80],
        radius: 26,
        height: 38,
        districtId: 'd_east_courtyard',
      },
    ],
    locks: [],
  });
}

function buildMountainVillageSpec(seed: number, atmosphere: Atmosphere): WorldSpec {
  return WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed,
    name: '山地村落',
    size: 620,
    atmosphere,
    geography: {
      hilliness: 0.88,
      ridgeAngle: -28,
      relief: 62,
      erosionIterations: 34,
      river: {
        enabled: true,
        width: 20,
        meander: 0.62,
        angle: -20,
        offset: 18,
        bridges: 2,
      },
    },
    districts: [
      {
        id: 'd_upper_terraces',
        name: '云岭梯田民居',
        center: [-125, -110],
        radius: 175,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'residential_hill',
        density: 0.56,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.74,
        targetUseMix: { commercial: 0.1, residential: 0.68, civic: 0.06, park: 0.16 },
      },
      {
        id: 'd_valley_hamlet',
        name: '溪谷石屋古村',
        center: [95, -20],
        radius: 165,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'old_town',
        density: 0.68,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.65,
        targetUseMix: { commercial: 0.24, residential: 0.56, civic: 0.06, park: 0.14 },
      },
      {
        id: 'd_stream_meadow',
        name: '林溪草甸谷',
        center: [5, 70],
        radius: 120,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.14,
        minFloors: 1,
        maxFloors: 2,
        greenery: 0.92,
        targetUseMix: { commercial: 0.06, residential: 0.04, civic: 0.12, park: 0.78 },
      },
      {
        id: 'd_south_slope',
        name: '南坡竹院村',
        center: [-100, 145],
        radius: 150,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'residential_hill',
        density: 0.52,
        minFloors: 1,
        maxFloors: 2,
        greenery: 0.78,
        targetUseMix: { commercial: 0.08, residential: 0.7, civic: 0.04, park: 0.18 },
      },
    ],
    landmarks: [
      {
        id: 'lm_ridge_pavilion',
        name: '观山亭',
        kind: 'park_pavilion',
        position: [-140, -125],
        radius: 22,
        height: 13,
        districtId: 'd_upper_terraces',
      },
      {
        id: 'lm_village_square',
        name: '古树晒秋广场',
        kind: 'plaza',
        position: [72, -10],
        radius: 26,
        districtId: 'd_valley_hamlet',
      },
    ],
    locks: [],
  });
}

function buildCyberMetropolisSpec(seed: number, atmosphere: Atmosphere): WorldSpec {
  return WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed,
    name: '未来赛博都市',
    size: 840,
    atmosphere,
    geography: {
      hilliness: 0.22,
      ridgeAngle: 35,
      relief: 14,
      erosionIterations: 16,
      river: {
        enabled: true,
        width: 62,
        meander: 0.22,
        angle: 14,
        offset: 0,
        bridges: 3,
      },
      expressway: {
        enabled: true,
        style: 'ring_highway',
        lanes: 6,
        elevated: true,
      },
    },
    roadEngineering: {
      filletScale: 1.15,
      roundaboutEnabled: true,
      roundaboutRadius: 20,
      expresswayRamps: true,
      maxRoadGrade: 0.07,
      roadGradingCutFill: true,
      crosswalkSetback: 2.0,
      bikeLaneEnabled: true,
    },
    parcelDetail: {
      hardscapeCoverage: 0.88,
      parkingEnabled: true,
      drivewayEnabled: true,
      courtyardMode: 'auto',
      fencingEnabled: true,
    },
    morphology: {
      archetypeId: 'shanghai_lujiazui_hybrid',
      parcelGrainDiversity: 0.84,
      skylineContrast: 0.92,
      typologyMixing: 0.88,
      voidRatio: 0.2,
      towerSeparationM: 42,
    },
    districts: [
      {
        id: 'd_neon_core',
        name: '中央霓虹摩天核',
        center: [-165, -40],
        radius: 215,
        shape: 'circle',
        roadPattern: 'radial',
        style: 'coastal_cbd',
        archetypeId: 'shanghai_lujiazui_hybrid',
        density: 0.9,
        minFloors: 4,
        maxFloors: 42,
        greenery: 0.22,
        targetUseMix: { commercial: 0.74, residential: 0.12, civic: 0.08, park: 0.06 },
      },
      {
        id: 'd_cyber_east',
        name: '东岸量子商务港',
        center: [175, -55],
        radius: 195,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'cbd',
        density: 0.86,
        minFloors: 4,
        maxFloors: 34,
        greenery: 0.28,
        targetUseMix: { commercial: 0.65, residential: 0.18, civic: 0.1, park: 0.07 },
      },
      {
        id: 'd_eco_canal',
        name: '光影滨水长廊',
        center: [0, 30],
        radius: 135,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.22,
        minFloors: 1,
        maxFloors: 4,
        greenery: 0.8,
        targetUseMix: { commercial: 0.18, residential: 0.04, civic: 0.22, park: 0.56 },
      },
      {
        id: 'd_tech_courtyard',
        name: '南区科创合院带',
        center: [120, 195],
        radius: 175,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'courtyard',
        density: 0.74,
        minFloors: 4,
        maxFloors: 15,
        greenery: 0.48,
        targetUseMix: { commercial: 0.38, residential: 0.42, civic: 0.08, park: 0.12 },
      },
    ],
    landmarks: [
      {
        id: 'lm_cyber_spire',
        name: '天穹数据塔',
        kind: 'tower',
        position: [-165, -40],
        radius: 38,
        height: 165,
        districtId: 'd_neon_core',
      },
      {
        id: 'lm_future_museum',
        name: '未来科技艺术馆',
        kind: 'museum',
        position: [145, 35],
        radius: 36,
        height: 28,
        districtId: 'd_cyber_east',
      },
    ],
    locks: [],
  });
}

// ---------------------------------------------------------------------------
// Offline Natural-Language Intent Parser Helpers
// ---------------------------------------------------------------------------

function detectAtmosphere(text: string): Atmosphere | null {
  if (/黄昏|日落|夕阳|傍晚|金色时刻|金色|落日|晚霞|golden|sunset|dusk/i.test(text)) {
    return 'golden';
  }
  if (/夜晚|夜景|红灯笼|深夜|黑夜|夜间|灯火|霓虹|璀璨夜|夜色|night|midnight/i.test(text)) {
    return 'night';
  }
  if (/白天|正午|晴朗|晴天|日间|上午|清晨|daytime|daylight|noon|sunny/i.test(text)) {
    return 'day';
  }
  return null;
}

function detectGridArchetype(text: string): GridArchetypeId | null {
  if (/barcelona_eixample|巴塞罗那|拓展区|塞尔达|\beixample\b|\bbarcelona\b/i.test(text)) {
    return 'barcelona_eixample';
  }
  if (/savannah_wards|萨凡纳|\bsavannah\b|\boglethorpe\b/i.test(text)) {
    return 'savannah_wards';
  }
  if (/manhattan_avenues|曼哈顿|\bmanhattan\b/i.test(text)) {
    return 'manhattan_avenues';
  }
  if (/san_francisco_embarcadero|旧金山|三藩市|\bembarcadero\b|san[\s_]*francisco/i.test(text)) {
    return 'san_francisco_embarcadero';
  }
  if (/vancouver_false_creek|温哥华|福溪|\bvancouver\b/i.test(text)) {
    return 'vancouver_false_creek';
  }
  if (/qingdao_fushan_bay|青岛|浮山湾|\bqingdao\b/i.test(text)) {
    return 'qingdao_fushan_bay';
  }
  if (/xiamen_huandao|厦门|环岛路|\bxiamen\b/i.test(text)) {
    return 'xiamen_huandao';
  }
  if (/shanghai_lujiazui_hybrid|陆家嘴|上海外滩|上海租界|\blujiazui\b/i.test(text)) {
    return 'shanghai_lujiazui_hybrid';
  }
  if (/changan_lifang|唐长安|长安里坊|参考长安|按长安/i.test(text)) {
    return 'changan_lifang';
  }
  if (/beijing_hutong_siheyuan|北京胡同|元大都|参考北京|按北京/i.test(text)) {
    return 'beijing_hutong_siheyuan';
  }
  if (/suzhou_water_grid|苏州|苏式|平江水陆|水陆双棋盘|粉墙黛瓦水巷|\bsuzhou\b/i.test(text)) {
    return 'suzhou_water_grid';
  }
  if (/kyoto_machiya|京都|京町家|町家|\bkyoto\b|\bmachiya\b/i.test(text)) {
    return 'kyoto_machiya';
  }
  return null;
}

function defaultMorphologyForArchetype(archetypeId: GridArchetypeId): Partial<UrbanMorphologySpec> {
  switch (archetypeId) {
    case 'barcelona_eixample':
      return {
        archetypeId,
        parcelGrainDiversity: 0.78,
        skylineContrast: 0.52,
        typologyMixing: 0.84,
        voidRatio: 0.24,
        towerSeparationM: 40,
      };
    case 'savannah_wards':
      return {
        archetypeId,
        parcelGrainDiversity: 0.78,
        skylineContrast: 0.58,
        typologyMixing: 0.82,
        voidRatio: 0.3,
        towerSeparationM: 42,
      };
    case 'manhattan_avenues':
      return {
        archetypeId,
        parcelGrainDiversity: 0.86,
        skylineContrast: 0.94,
        typologyMixing: 0.86,
        voidRatio: 0.16,
        towerSeparationM: 36,
      };
    case 'san_francisco_embarcadero':
      return {
        archetypeId,
        parcelGrainDiversity: 0.82,
        skylineContrast: 0.86,
        typologyMixing: 0.86,
        voidRatio: 0.2,
        towerSeparationM: 40,
      };
    case 'vancouver_false_creek':
      return {
        archetypeId,
        parcelGrainDiversity: 0.8,
        skylineContrast: 0.92,
        typologyMixing: 0.88,
        voidRatio: 0.24,
        towerSeparationM: 46,
      };
    case 'qingdao_fushan_bay':
      return {
        archetypeId,
        parcelGrainDiversity: 0.82,
        skylineContrast: 0.86,
        typologyMixing: 0.88,
        voidRatio: 0.2,
        towerSeparationM: 40,
      };
    case 'xiamen_huandao':
      return {
        archetypeId,
        parcelGrainDiversity: 0.84,
        skylineContrast: 0.76,
        typologyMixing: 0.88,
        voidRatio: 0.22,
        towerSeparationM: 40,
      };
    case 'shanghai_lujiazui_hybrid':
      return {
        archetypeId,
        parcelGrainDiversity: 0.84,
        skylineContrast: 0.95,
        typologyMixing: 0.88,
        voidRatio: 0.22,
        towerSeparationM: 44,
      };
    case 'changan_lifang':
      return {
        archetypeId,
        parcelGrainDiversity: 0.8,
        skylineContrast: 0.72,
        typologyMixing: 0.84,
        voidRatio: 0.22,
        towerSeparationM: 38,
      };
    case 'beijing_hutong_siheyuan':
      return {
        archetypeId,
        parcelGrainDiversity: 0.84,
        skylineContrast: 0.68,
        typologyMixing: 0.88,
        voidRatio: 0.18,
        towerSeparationM: 38,
      };
    case 'suzhou_water_grid':
      return {
        archetypeId,
        parcelGrainDiversity: 0.85,
        skylineContrast: 0.64,
        typologyMixing: 0.9,
        voidRatio: 0.2,
        towerSeparationM: 38,
      };
    case 'kyoto_machiya':
      return {
        archetypeId,
        parcelGrainDiversity: 0.9,
        skylineContrast: 0.66,
        typologyMixing: 0.86,
        voidRatio: 0.18,
        towerSeparationM: 38,
      };
  }
}

function detectStyle(text: string): DistrictStyle | null {
  if (/皇城|宫殿|礼制|中轴|官署|紫禁|ancient[\s_]*imperial|imperial/i.test(text)) {
    return 'ancient_imperial';
  }
  if (/四合院水巷|江南水巷|中式水乡|水乡古坊|粉墙黛瓦水巷|水巷|运河古街|ancient[\s_]*canal/i.test(text)) {
    return 'ancient_canal';
  }
  if (/游艇码头|游艇港|港湾新城|码头滨海|滨海游艇|coastal[\s_]*marina|\bmarina\b/i.test(text)) {
    return 'coastal_marina';
  }
  if (/海滨度假|度假台地|海景度假|沙滩度假|coastal[\s_]*resort|\bresort\b/i.test(text)) {
    return 'coastal_resort';
  }
  if (/海滨\s*cbd|滨海\s*cbd|滨海摩天|海湾\s*cbd|海湾(?:中央)?商务|coastal[\s_]*cbd/i.test(text)) {
    return 'coastal_cbd';
  }
  if (/滨水公园|滨江公园|滨海(?:生态)?公园|江畔公园|生态公园|水岸公园|公园带|waterfront\s*park|waterfront_park/i.test(text)) {
    return 'waterfront_park';
  }
  if (/老城|古镇|坡屋顶|青瓦|胡同|历史街区|传统街区|old[\s_]*town|pitched/i.test(text)) {
    return 'old_town';
  }
  if (/cbd|商务区|商业中心|金融区|摩天|写字楼|现代高层|downtown|skyscraper/i.test(text)) {
    return 'cbd';
  }
  if (/合院|四合院|围合街区|院落|里弄|中式住区|courtyard/i.test(text)) {
    return 'courtyard';
  }
  if (/坡地住宅|台地住宅|山坡民居|山地住宅|山居|别墅|低密住宅|hillside|residential[\s_]*hill/i.test(text)) {
    return 'residential_hill';
  }
  return null;
}

function detectRoadPattern(text: string): RoadPattern | null {
  if (/方格|网格|棋盘|规整路网|grid/i.test(text)) return 'grid';
  if (/有机|曲折|自然路网|山地路网|自由路网|organic/i.test(text)) return 'organic';
  if (/放射|环路|环形(?!高架|轻轨|L线)|同心圆|radial/i.test(text)) return 'radial';
  if (/滨水路|顺岸路|沿江路|waterfront\s*(?:road|pattern)/i.test(text)) return 'waterfront';
  return null;
}

function parseChineseSmallInt(raw: string): number {
  const map: Record<string, number> = {
    一: 1,
    两: 2,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
  };
  if (raw in map) return map[raw];
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 1;
}

function isKeepClause(clause: string): boolean {
  return /^(?:并|且|同时|但)?(?:保留|保持|维持|不要改|不改|不动|沿用|keep|preserve|retain)/i.test(
    clause.trim(),
  );
}

function hasDeicticReference(text: string): boolean {
  return /这里|此处|这片|这个分区|该分区|该区域|此区域|这个区域|当前选中|选中(?:的)?(?:分区|区域|地块|街区|建筑|地标)?|当前分区|当前区域|\b(?:here|this district|this area|selected)\b/i.test(
    text,
  );
}

function resolveDistrictByCompass(clause: string, districts: ReadonlyArray<DistrictSpec>): DistrictSpec | null {
  if (districts.length === 0) return null;

  const nonPark = districts.filter((d) => d.style !== 'waterfront_park');
  const pool = nonPark.length > 0 ? nonPark : districts;

  if (/东岸|东侧|东边|东部|东区|\beast\b/i.test(clause)) {
    return [...pool].sort((a, b) => b.center[0] - a.center[0])[0];
  }
  if (/西岸|西侧|西边|西部|西区|\bwest\b/i.test(clause)) {
    return [...pool].sort((a, b) => a.center[0] - b.center[0])[0];
  }
  if (/北岸|北坡|北侧|北边|北部|北区|\bnorth\b/i.test(clause)) {
    return [...pool].sort((a, b) => a.center[1] - b.center[1])[0];
  }
  if (/南岸|南坡|南侧|南边|南部|南区|\bsouth\b/i.test(clause)) {
    return [...pool].sort((a, b) => b.center[1] - a.center[1])[0];
  }
  if (/市中心|中心区|中央|核心区|\b(?:center|central)\b/i.test(clause)) {
    return [...districts].sort(
      (a, b) => Math.hypot(a.center[0], a.center[1]) - Math.hypot(b.center[0], b.center[1]),
    )[0];
  }
  return null;
}

function resolveTargetDistricts(
  clause: string,
  spec: WorldSpec,
  selection?: SelectedContext | null,
  allowExistingStyleMatch = true,
  fallbackDistricts?: ReadonlyArray<DistrictSpec>,
): DistrictSpec[] {
  if (/全城|所有分区|全部区域|整个城市|all districts/i.test(clause)) {
    return [...spec.districts];
  }

  // 1. Selection grounding for deictic words ("这里 / 选中区域 / 当前分区")
  if (hasDeicticReference(clause) && selection) {
    const targetId =
      selection.districtId ??
      (selection.kind === 'district'
        ? selection.id
        : selection.kind === 'landmark'
          ? spec.landmarks.find((l) => l.id === selection.id)?.districtId
          : undefined);
    if (targetId) {
      const found = spec.districts.find((d) => d.id === targetId);
      if (found) return [found];
    }
  }

  // 2. Explicit district ID or exact name match
  for (const d of spec.districts) {
    if (clause.includes(d.id) || clause.includes(d.name)) {
      return [d];
    }
  }

  // 3. Compass / bank match
  const byCompass = resolveDistrictByCompass(clause, spec.districts);
  if (byCompass) return [byCompass];

  // 4. Existing district style role match (e.g. "把 CBD 拔高", "老城增加绿化")
  if (allowExistingStyleMatch) {
    const mentionedStyle = detectStyle(clause);
    if (mentionedStyle) {
      const matched = spec.districts.filter((d) => d.style === mentionedStyle);
      if (matched.length > 0) return [matched[0]];
      if (mentionedStyle === 'cbd' || mentionedStyle === 'coastal_cbd') {
        const anyCbd = spec.districts.find((d) => d.style === 'cbd' || d.style === 'coastal_cbd');
        if (anyCbd) return [anyCbd];
      }
    }
  }

  // 5. Carry-over topic district from an earlier clause in the same compound prompt
  if (fallbackDistricts && fallbackDistricts.length > 0) {
    return [...fallbackDistricts];
  }

  // 6. Implicit fallback to current selection if user is inspecting a region
  if (selection) {
    const targetId =
      selection.districtId ?? (selection.kind === 'district' ? selection.id : undefined);
    if (targetId) {
      const found = spec.districts.find((d) => d.id === targetId);
      if (found) return [found];
    }
  }

  return spec.districts.length > 0 ? [spec.districts[0]] : [];
}

function resolvePositionFromClause(
  clause: string,
  spec: WorldSpec,
  selection?: SelectedContext | null,
  salt = 'pos',
): [number, number] {
  const limit = spec.size / 2 - 48;
  const clampCoord = (v: number) => Math.round(clamp(v, -limit, limit));

  if (/市中心|中心|中央|\bcenter\b/i.test(clause)) {
    const jitterX = (hash32([spec.seed, salt, clause, 'x']) % 37) - 18;
    const jitterZ = (hash32([spec.seed, salt, clause, 'z']) % 37) - 18;
    return [clampCoord(jitterX), clampCoord(jitterZ)];
  }
  if (/东岸|东侧|东边|\beast\b/i.test(clause)) {
    return [clampCoord(spec.size * 0.24), clampCoord(-20)];
  }
  if (/西岸|西侧|西边|\bwest\b/i.test(clause)) {
    return [clampCoord(-spec.size * 0.24), clampCoord(-20)];
  }
  if (/北岸|北坡|北侧|北边|\bnorth\b/i.test(clause)) {
    return [clampCoord(15), clampCoord(-spec.size * 0.24)];
  }
  if (/南岸|南坡|南侧|南边|\bsouth\b/i.test(clause)) {
    return [clampCoord(15), clampCoord(spec.size * 0.24)];
  }
  if (selection) {
    const did = selection.districtId ?? (selection.kind === 'district' ? selection.id : undefined);
    const d = did ? spec.districts.find((item) => item.id === did) : undefined;
    if (d) {
      return [clampCoord(d.center[0] + 18), clampCoord(d.center[1] - 18)];
    }
  }
  return [0, 0];
}

function uniqueId(prefix: string, seed: number, salt: string, existing: Set<string>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const hex = hash32([seed, salt, attempt]).toString(16).padStart(8, '0').slice(0, 6);
    const candidate = `${prefix}_${hex}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
  }
  const fallback = `${prefix}_${existing.size + 1}`;
  existing.add(fallback);
  return fallback;
}

function isSameStyleFamily(detected: DistrictStyle, current: DistrictStyle): boolean {
  if (detected === current) return true;
  if (detected === 'cbd' && current === 'coastal_cbd') return true;
  if (detected === 'old_town' && (current === 'ancient_canal' || current === 'ancient_imperial')) {
    return true;
  }
  return false;
}

function defaultProfileForStyle(style: DistrictStyle): Partial<DistrictPatch> {
  switch (style) {
    case 'old_town':
      return {
        roadPattern: 'organic',
        density: 0.84,
        minFloors: 2,
        maxFloors: 5,
        greenery: 0.52,
      };
    case 'cbd':
      return {
        roadPattern: 'grid',
        density: 0.86,
        minFloors: 4,
        maxFloors: 28,
        greenery: 0.3,
      };
    case 'courtyard':
      return {
        roadPattern: 'grid',
        density: 0.74,
        minFloors: 3,
        maxFloors: 7,
        greenery: 0.56,
      };
    case 'waterfront_park':
      return {
        roadPattern: 'waterfront',
        density: 0.2,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.88,
      };
    case 'residential_hill':
      return {
        roadPattern: 'organic',
        density: 0.68,
        minFloors: 1,
        maxFloors: 4,
        greenery: 0.68,
      };
    case 'ancient_imperial':
      return {
        roadPattern: 'grid',
        density: 0.86,
        minFloors: 2,
        maxFloors: 4,
        greenery: 0.48,
      };
    case 'ancient_canal':
      return {
        roadPattern: 'waterfront',
        density: 0.84,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.62,
      };
    case 'coastal_cbd':
      return {
        roadPattern: 'grid',
        density: 0.88,
        minFloors: 3,
        maxFloors: 34,
        greenery: 0.34,
      };
    case 'coastal_marina':
      return {
        roadPattern: 'waterfront',
        density: 0.82,
        minFloors: 2,
        maxFloors: 14,
        greenery: 0.52,
      };
    case 'coastal_resort':
      return {
        roadPattern: 'organic',
        density: 0.78,
        minFloors: 2,
        maxFloors: 10,
        greenery: 0.62,
      };
  }
}

function tryParseFullCityGeneration(prompt: string, spec: WorldSpec): OfflineIntentResult | null {
  const trimmed = prompt.trim();
  const hasLocalRegionAnchor =
    /东岸|西岸|东侧|西侧|北坡|北侧|南岸|南侧|这里|当前选中|这个分区|该区域|保留/i.test(trimmed);
  const isMorphologyReference =
    /参考|借鉴|采用.*原型|按.*原型|\b(?:inspired\s+by|modeled\s+after|like|refer\s+to)\b/i.test(
      trimmed,
    );
  const isChicagoInfraPatchOnly =
    /(?:关闭|取消|拆除|开启|启用).*(?:轻轨|L线|elevated\s*loop)|(?:Y\s*形|Y字形|三岔|单干道|单河道|branch\s*mode)/i.test(
      trimmed,
    ) && !/切换为芝加哥|生成.*芝加哥|新建.*芝加哥/i.test(trimmed);

  if (hasLocalRegionAnchor || isMorphologyReference || isChicagoInfraPatchOnly) {
    return null;
  }

  const atmOverride = detectAtmosphere(trimmed);
  const nextSeed = (hash32([spec.seed, trimmed, 'gen']) % 899_999_000) + 1000;

  const isChineseAncientMention =
    /中式古城|中国古城|长安|平遥|古都|古代城池|chinese\s*ancient(?:\s*city)?|ancient\s*capital|walled\s*ancient\s*city/i.test(
      trimmed,
    );
  const isChicagoLoopMention =
    /芝加哥卢普区|芝加哥|卢普区|密歇根湖|chicago\s*loop|\bchicago\b|lake\s*michigan/i.test(
      trimmed,
    );
  const isModernCoastalMention =
    /现代海滨城市|现代海滨城|海滨城市|天际线海滨城|海湾城市|滨海都市|modern\s*coastal(?:\s*city)?|coastal\s*city|skylines\s*coastal/i.test(
      trimmed,
    );
  const isShortCoastalMention = /海滨城/i.test(trimmed);

  const hasExplicitSwitchVerb =
    /生成|打造|重塑|新建(?:一座|一个)?.*(?:城|镇|水乡|村|都市|卢普区)|建一座|来一座|切换(?:到|为)?(?:预设|城市|芝加哥|卢普区|中式|现代|滨江|山谷|滨海|江南|山地|赛博)|换成.*(?:芝加哥|卢普区|古城|古镇|水乡|未来城|海滨|山城|村落|赛博|都市)|\b(?:generate|create|build|switch\s+to)\b/i.test(
      trimmed,
    );
  const isBareArchetypeName =
    /^(?:芝加哥|芝加哥卢普区|卢普区|密歇根湖|chicago\s*loop|chicago|中式古城|中国古城|长安|平遥|古都|古代城池|现代海滨城市|现代海滨城|海滨城市|天际线海滨城|海湾城市|滨海都市|山谷古镇|滨海未来城|滨江山城|江南水乡|山地村落|未来赛博都市|chinese\s*ancient(?:\s*city)?|modern\s*coastal(?:\s*city)?)$/i.test(
      trimmed,
    );

  const needsAncientSwitch =
    isChineseAncientMention &&
    (hasExplicitSwitchVerb || isBareArchetypeName || !spec.geography.fortifications?.enabled);
  const needsChicagoSwitch =
    isChicagoLoopMention &&
    (hasExplicitSwitchVerb ||
      isBareArchetypeName ||
      spec.geography.cityLayoutMode !== 'chicago_loop');
  const needsCoastalSwitch =
    (isModernCoastalMention &&
      (hasExplicitSwitchVerb || isBareArchetypeName || !spec.geography.coast?.enabled)) ||
    (isShortCoastalMention && !spec.geography.coast?.enabled && !/滨海未来城/.test(trimmed));

  if (
    !needsAncientSwitch &&
    !needsChicagoSwitch &&
    !needsCoastalSwitch &&
    !hasExplicitSwitchVerb &&
    !isBareArchetypeName
  ) {
    return null;
  }

  let nextSpec: WorldSpec | null = null;
  let label = '';

  if (needsAncientSwitch) {
    nextSpec = structuredClone(WORLD_PRESETS.chinese_ancient_city);
    label = '中式古城';
  } else if (needsChicagoSwitch) {
    nextSpec = structuredClone(WORLD_PRESETS.modern_coastal_city);
    label = '芝加哥卢普区 · 滨水城';
  } else if (/滨海未来城|future\s*city/i.test(trimmed)) {
    nextSpec = structuredClone(WORLD_PRESETS.coastal_future_city);
    label = '滨海未来城';
  } else if (needsCoastalSwitch || isModernCoastalMention) {
    nextSpec = structuredClone(WORLD_PRESETS.modern_coastal_city);
    label = WORLD_PRESETS.modern_coastal_city.name;
  } else if (/山谷古镇|古镇|valley\s*ancient|ancient\s*town/i.test(trimmed)) {
    nextSpec = structuredClone(WORLD_PRESETS.valley_ancient_town);
    label = '山谷古镇';
  } else if (/江南水乡|水乡|粉墙黛瓦|江南|water\s*town|jiangnan/i.test(trimmed)) {
    nextSpec = buildJiangnanWaterTownSpec(nextSeed, atmOverride ?? 'golden');
    label = '江南水乡';
  } else if (/山地村落|山村|梯田|坡地村|mountain\s*village|hill\s*village/i.test(trimmed)) {
    nextSpec = buildMountainVillageSpec(nextSeed, atmOverride ?? 'day');
    label = '山地村落';
  } else if (/赛博|科幻|摩天都市|超级都会|cyberpunk|cyber|metropolis/i.test(trimmed)) {
    nextSpec = buildCyberMetropolisSpec(nextSeed, atmOverride ?? 'night');
    label = '未来赛博都市';
  } else if (/滨江山城|山城|mountain\s*city/i.test(trimmed)) {
    nextSpec = structuredClone(WORLD_PRESETS.binjiang_mountain_city);
    label = '滨江山城';
  } else if (/滨海|海湾|coastal|bay\s*city/i.test(trimmed)) {
    nextSpec = structuredClone(WORLD_PRESETS.modern_coastal_city);
    label = WORLD_PRESETS.modern_coastal_city.name;
  }

  if (!nextSpec) return null;

  if (atmOverride) {
    nextSpec = { ...nextSpec, atmosphere: atmOverride };
  }
  if (/无河|取消河流|不要河|no river/i.test(trimmed)) {
    nextSpec = {
      ...nextSpec,
      geography: {
        ...nextSpec.geography,
        river: { ...nextSpec.geography.river, enabled: false, bridges: 0 },
      },
    };
  }
  if (/加宽护城河|护城河.*更宽|widen moat/i.test(trimmed) && nextSpec.geography.fortifications) {
    nextSpec = {
      ...nextSpec,
      geography: {
        ...nextSpec.geography,
        fortifications: {
          ...nextSpec.geography.fortifications,
          enabled: true,
          moatWidth: clamp(nextSpec.geography.fortifications.moatWidth + 10, 0, 40),
        },
      },
    };
  }
  if (/水乡运河|加宽水巷/i.test(trimmed)) {
    nextSpec = {
      ...nextSpec,
      geography: {
        ...nextSpec.geography,
        river: {
          ...nextSpec.geography.river,
          enabled: true,
          width: clamp(nextSpec.geography.river.width + 10, 10, 140),
        },
      },
    };
  }

  const validated = WorldSpecSchema.parse(nextSpec);
  return {
    mode: 'replace_spec',
    nextSpec: validated,
    ops: [],
    summary: `已生成「${label}」（${validated.districts.length} 个分区，氛围：${ATMOSPHERE_LABELS[validated.atmosphere]}）`,
  };
}

/**
 * Rich deterministic Chinese + English conversational intent interpreter (V4: 19 PatchOps).
 * Used directly in `offline` mode, by the CLI `--prompt`, and as an honest fallback when LLM API is unavailable.
 */
export function parseOfflineIntent(
  prompt: string,
  spec: WorldSpec,
  selection?: SelectedContext | null,
): OfflineIntentResult {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return {
      mode: 'patch',
      ops: [],
      summary: '请输入城市生成或编辑指令。',
    };
  }

  // 1. Full-city generation / flagship archetype replacement
  const fullCity = tryParseFullCityGeneration(trimmed, spec);
  if (fullCity) return fullCity;

  const ops: PatchOp[] = [];
  const usedDistrictIds = new Set(spec.districts.map((d) => d.id));
  const usedLandmarkIds = new Set(spec.landmarks.map((l) => l.id));

  // Split compound prompts into semantic clauses while keeping order intact
  const clauses = trimmed
    .split(/[，,；;。\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  // Track aggregated world/geography/infrastructure/V3-engineering/V4-morphology/district updates
  const riverPatch: Partial<RiverSpec> = {};
  const coastPatch: Partial<CoastSpec> = {};
  const fortificationsPatch: Partial<FortificationsSpec> = {};
  const expresswayPatch: Partial<ExpresswaySpec> = {};
  const ancientStandardsPatch: Partial<AncientStandardsSpec> = {};
  const roadEngineeringPatch: Partial<RoadEngineeringSpec> = {};
  const filletRadiiPatch: FilletRadiiByTier = {};
  const parcelDetailPatch: Partial<ParcelDetailSpec> = {};
  const morphologyPatch: Partial<UrbanMorphologySpec> = {};
  const geoPatch: {
    cityLayoutMode?: CityLayoutMode;
    hilliness?: number;
    ridgeAngle?: number;
    relief?: number;
    erosionIterations?: number;
    elevatedLoop?: Partial<ElevatedLoopSpec>;
  } = {};
  let nextAtmosphere: Atmosphere | null = null;
  let nextSeed: number | null = null;
  let nextWorldName: string | null = null;

  const unlockOps: PatchOp[] = [];
  const lockOps: PatchOp[] = [];
  const districtUpdateMap = new Map<string, DistrictPatch>();
  const addedDistricts: DistrictSpec[] = [];
  const removedDistrictIds = new Set<string>();
  const addedLandmarks: LandmarkSpec[] = [];
  const removedLandmarkIds = new Set<string>();
  let lastTargetDistricts: DistrictSpec[] = [];
  let missingSelectionHint: string | null = null;

  const mergeDistrictPatch = (district: DistrictSpec, patch: DistrictPatch) => {
    const prev = districtUpdateMap.get(district.id) ?? {};
    const merged: DistrictPatch = { ...prev, ...patch };
    const effectiveMin = merged.minFloors ?? district.minFloors;
    const effectiveMax = merged.maxFloors ?? district.maxFloors;
    if (effectiveMax < effectiveMin) {
      if (patch.maxFloors !== undefined && patch.minFloors === undefined) {
        merged.minFloors = clamp(effectiveMax, 1, 40);
      } else {
        merged.maxFloors = clamp(effectiveMin, 1, 60);
      }
    }
    districtUpdateMap.set(district.id, merged);
  };

  const curMorph = spec.morphology ?? UrbanMorphologySpecSchema.parse({});

  for (const clause of clauses) {
    if (isKeepClause(clause)) {
      continue;
    }

    let clauseTouchedInfra = false;
    let clauseTouchedMorphology = false;

    // --- Atmosphere ---
    const atm = detectAtmosphere(clause);
    if (atm) {
      nextAtmosphere = atm;
    }

    // --- Rename world ---
    const renameMatch = clause.match(
      /(?:重命名(?:城市)?(?:为)?|城市名(?:改为|设为)|改名为|改名叫|rename\s+(?:city|world)\s+to)\s*[「《"']?([^「」《》"'\n，。]+?)[」》"']?$/i,
    );
    if (renameMatch && renameMatch[1]?.trim()) {
      nextWorldName = renameMatch[1].trim().slice(0, 80);
    }

    // --- Seed ---
    const explicitSeedMatch = clause.match(/(?:种子|seed)\s*(?:改为|设为|换成|=|：|:)?\s*(\d{1,9})/i);
    if (explicitSeedMatch) {
      const parsedSeed = Number.parseInt(explicitSeedMatch[1], 10);
      if (parsedSeed >= 1 && parsedSeed <= 999_999_999) {
        nextSeed = parsedSeed;
      }
    } else if (/随机种子|换一个?种子|换个种子|重新随机|换一版|new seed|reroll|random seed/i.test(clause)) {
      const candidate = (hash32([spec.seed, trimmed, 'reroll']) % 899_999_000) + 1000;
      nextSeed = candidate === spec.seed ? candidate + 1 : candidate;
    }

    // --- Unlock entity (must run BEFORE district/landmark updates) ---
    if (/解锁|取消锁定|解除锁定|\bunlock\b/i.test(clause)) {
      if (/全部解锁|解锁全部|解锁所有|unlock all/i.test(clause)) {
        for (const l of spec.locks) {
          unlockOps.push({ op: 'unlock_entity', entityId: l.entityId });
        }
      } else {
        let unlockedEntityId: string | null = null;
        if (hasDeicticReference(clause) && selection) {
          unlockedEntityId =
            /分区|区域|district/i.test(clause) && selection.districtId
              ? selection.districtId
              : selection.id;
        }
        if (!unlockedEntityId) {
          const matchedLm = spec.landmarks.find(
            (l) => clause.includes(l.id) || clause.includes(l.name),
          );
          if (matchedLm) unlockedEntityId = matchedLm.id;
        }
        if (!unlockedEntityId) {
          const targets = resolveTargetDistricts(clause, spec, selection, true);
          if (targets[0]) unlockedEntityId = targets[0].id;
        }
        if (unlockedEntityId) {
          unlockOps.push({ op: 'unlock_entity', entityId: unlockedEntityId });
        }
      }
    } else if (/锁定|锁住|防止(?:后续)?修改|\block\b/i.test(clause)) {
      const scope: LockScope = /几何|位置|路网|geometry/i.test(clause)
        ? 'geometry'
        : /风格|样式|层高|style/i.test(clause)
          ? 'style'
          : 'all';

      let entityId: string | null = null;
      let kind: 'district' | 'landmark' | 'block' | 'parcel' | 'building' | 'bridge' = 'district';
      const explicitlyRequestsSelection = /当前选中|选中(?:的)?(?:分区|区域|地块|街区|建筑|地标)?|\bselected\b/i.test(
        clause,
      );

      if (explicitlyRequestsSelection && !selection) {
        missingSelectionHint =
          '当前未选中任何 3D 实体，请先点击场景中的建筑/地块，或在指令中指定分区名称（如「锁定东岸老城」）。';
      } else {
        if ((hasDeicticReference(clause) || !/东|西|南|北|中心|塔|广场|馆|亭/.test(clause)) && selection) {
          if (/分区|区域|district/i.test(clause)) {
            entityId =
              selection.districtId ?? (selection.kind === 'district' ? selection.id : null);
            kind = 'district';
          } else {
            entityId = selection.id;
            kind = selection.kind;
          }
        }
        if (!entityId) {
          const matchedLm = spec.landmarks.find(
            (l) => clause.includes(l.id) || clause.includes(l.name),
          );
          if (matchedLm) {
            entityId = matchedLm.id;
            kind = 'landmark';
          }
        }
        if (!entityId) {
          const targets = resolveTargetDistricts(
            clause,
            spec,
            selection,
            true,
            lastTargetDistricts,
          );
          if (targets[0]) {
            entityId = targets[0].id;
            kind = 'district';
          }
        }
        if (entityId) {
          lockOps.push({
            op: 'lock_entity',
            lock: {
              entityId,
              kind,
              scope,
              reason: '对话指令锁定保护',
            },
          });
        }
      }
    }

    // --- V4 Urban Grids Morphology (`set_morphology` + optional district `archetypeId`) ---
    const detectedArchetype = detectGridArchetype(clause);
    if (detectedArchetype) {
      const defaults = defaultMorphologyForArchetype(detectedArchetype);
      Object.assign(morphologyPatch, defaults);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;

      // If clause also names a specific region/selection, attach archetypeId to that target district
      const hasRegionTarget =
        hasDeicticReference(clause) ||
        resolveDistrictByCompass(clause, spec.districts) !== null ||
        spec.districts.some((d) => clause.includes(d.id) || clause.includes(d.name));
      if (hasRegionTarget) {
        let targets = resolveTargetDistricts(clause, spec, selection, false, lastTargetDistricts);
        // When user explicitly targets CBD (e.g. "拉开西岸CBD天际线层次" on Chicago Loop where CBD is central),
        // prefer the actual CBD district over a western residential/warehouse district.
        if (/\bcbd\b|商务区|卢普核心/i.test(clause) && targets[0] && targets[0].style !== 'cbd' && targets[0].style !== 'coastal_cbd') {
          const actualCbd = spec.districts.find(
            (d) => d.style === 'coastal_cbd' || d.style === 'cbd',
          );
          if (actualCbd) targets = [actualCbd];
        }
        if (targets.length > 0) {
          lastTargetDistricts = targets;
          for (const t of targets) {
            const dPatch: DistrictPatch = { archetypeId: detectedArchetype };
            if (detectedArchetype === 'barcelona_eixample' && /围合|街区|改造/.test(clause)) {
              dPatch.style = 'courtyard';
              dPatch.roadPattern = 'grid';
            } else if (detectedArchetype === 'suzhou_water_grid' && /水巷|粉墙黛瓦/.test(clause)) {
              dPatch.style = 'ancient_canal';
              dPatch.roadPattern = 'waterfront';
            } else if (
              detectedArchetype === 'vancouver_false_creek' &&
              /天际线|拉开|层次/.test(clause)
            ) {
              dPatch.minFloors = Math.min(t.minFloors, 3);
              dPatch.maxFloors = Math.max(t.maxFloors, 34);
            }
            mergeDistrictPatch(t, dPatch);
          }
        }
      }
    }

    // Ancient commercial shophouses (`前店后宅`) + Jiangnan white-plaster water lanes
    if (/前店后宅|两层.*商铺|临街商铺|shophouse/i.test(clause)) {
      morphologyPatch.typologyMixing = Math.max(morphologyPatch.typologyMixing ?? curMorph.typologyMixing, 0.9);
      morphologyPatch.parcelGrainDiversity = Math.max(
        morphologyPatch.parcelGrainDiversity ?? curMorph.parcelGrainDiversity,
        0.85,
      );
      if (/古城|主街|四合院|水巷|粉墙黛瓦/.test(clause) || spec.ancientStandards?.enabled) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.strictSouthFacing = true;
        ancientStandardsPatch.lifangWallEnabled = true;
        parcelDetailPatch.courtyardMode = 'authentic_siheyuan';
      }
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // Explicit / qualitative skyline contrast
    const skylineNum = clause.match(/(?:天际线反差|天际线层次|skyline\s*contrast)\s*(?:改为|设为|调到|至|to|=)?\s*(0?\.\d+|\d{2,3}%)/i);
    if (skylineNum) {
      const raw = skylineNum[1];
      const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
      morphologyPatch.skylineContrast = clamp(+val.toFixed(2), 0, 1);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/增大.*天际线|拉开.*天际线|天际线反差|天际线层次|高低错落|skyline\s*contrast|skyline\s*rhythm/i.test(clause)) {
      morphologyPatch.skylineContrast = clamp(
        +Math.max((morphologyPatch.skylineContrast ?? curMorph.skylineContrast) + 0.12, 0.9).toFixed(2),
        0,
        1,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/降低.*天际线反差|天际线更平缓|flatter\s*skyline/i.test(clause)) {
      morphologyPatch.skylineContrast = clamp(
        +(curMorph.skylineContrast - 0.25).toFixed(2),
        0,
        1,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // Explicit / qualitative typology & style mixing
    const mixNum = clause.match(/(?:风格混搭|类型混搭|混搭度|typology\s*mix(?:ing)?)\s*(?:改为|设为|调到|至|to|=)?\s*(0?\.\d+|\d{2,3}%)/i);
    if (mixNum) {
      const raw = mixNum[1];
      const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
      morphologyPatch.typologyMixing = clamp(+val.toFixed(2), 0, 1);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/风格混搭|类型混搭|建筑混搭|建筑多样|多时代立面|typology\s*mix|architectural\s*diversity/i.test(clause)) {
      morphologyPatch.typologyMixing = clamp(
        +Math.max((morphologyPatch.typologyMixing ?? curMorph.typologyMixing) + 0.12, 0.92).toFixed(2),
        0,
        1,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // Explicit / qualitative parcel grain diversity
    const grainNum = clause.match(/(?:地块粒度|粒度多样度|parcel\s*grain)\s*(?:改为|设为|调到|至|to|=)?\s*(0?\.\d+|\d{2,3}%)/i);
    if (grainNum) {
      const raw = grainNum[1];
      const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
      morphologyPatch.parcelGrainDiversity = clamp(+val.toFixed(2), 0, 1);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/地块粒度|大小地块|非对称地块|地块合并|parcel\s*grain|lot\s*consolidation/i.test(clause)) {
      morphologyPatch.parcelGrainDiversity = clamp(
        +Math.max((morphologyPatch.parcelGrainDiversity ?? curMorph.parcelGrainDiversity) + 0.14, 0.88).toFixed(2),
        0,
        1,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // Explicit / qualitative tower separation (24..65m)
    const towerSepNum = clause.match(/(?:塔楼间距|高塔间距|tower\s*separation|tower\s*spacing)\s*(?:改为|设为|调到|拉大到|至|to|=)?\s*(\d{2})\s*m?/i);
    if (towerSepNum) {
      morphologyPatch.towerSeparationM = clamp(Number.parseInt(towerSepNum[1], 10), 24, 65);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/拉开.*塔楼|塔楼间距|避免塔楼墙|点式塔楼|tower\s*separation|tower\s*spacing/i.test(clause)) {
      morphologyPatch.towerSeparationM = clamp(
        Math.max(Math.round((morphologyPatch.towerSeparationM ?? curMorph.towerSeparationM) + 8), 46),
        24,
        65,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // Explicit / qualitative void ratio / Savannah cellular pocket parks (0..0.38)
    const voidNum = clause.match(/(?:图底留白率?|留白率?|void\s*ratio)\s*(?:改为|设为|提高到|调到|至|to|=)?\s*(0?\.\d+|\d{1,2}%)/i);
    if (voidNum) {
      const raw = voidNum[1];
      const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
      morphologyPatch.voidRatio = clamp(+val.toFixed(2), 0, 0.38);
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    } else if (/口袋公园|街区广场|图底留白|提高留白|增加留白|pocket\s*parks?|cellular\s*squares?|open\s*voids?/i.test(clause)) {
      morphologyPatch.voidRatio = clamp(
        +Math.max((morphologyPatch.voidRatio ?? curMorph.voidRatio) + 0.08, 0.26).toFixed(2),
        0,
        0.38,
      );
      clauseTouchedInfra = true;
      clauseTouchedMorphology = true;
    }

    // --- V3 Ancient Standards (`set_ancient_standards`) ---
    if (/关闭营造法式|取消营造法式|disable\s+yingzao|disable\s+ancient\s+standards/i.test(clause)) {
      ancientStandardsPatch.enabled = false;
      clauseTouchedInfra = true;
    } else {
      if (/明清|工程做法|清代|清式|ming[\s_]*qing/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.dynasty = 'ming_qing';
        clauseTouchedInfra = true;
      } else if (/宋代|宋式|宋《营造法式》|营造法式|song[\s_]*yingzao|\byingzao\b/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.dynasty = 'song_yingzao';
        clauseTouchedInfra = true;
      }

      const impGradeMatch = clause.match(/([一二三1-3])\s*等材|imperial\s*(?:cai\s*)?grade\s*([1-3])/i);
      if (impGradeMatch) {
        const g = parseChineseSmallInt(impGradeMatch[1] ?? impGradeMatch[2] ?? '1') as 1 | 2 | 3;
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.imperialCaiGrade = g;
        clauseTouchedInfra = true;
      }

      const resGradeMatch = clause.match(/([五六七八5-8])\s*等材|residential\s*(?:cai\s*)?grade\s*([5-8])/i);
      if (resGradeMatch) {
        const g = parseChineseSmallInt(resGradeMatch[1] ?? resGradeMatch[2] ?? '6') as 5 | 6 | 7 | 8;
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.residentialCaiGrade = g;
        clauseTouchedInfra = true;
      }

      if (
        (ancientStandardsPatch.dynasty === 'song_yingzao' ||
          ancientStandardsPatch.imperialCaiGrade !== undefined) &&
        /正殿|皇城|大殿|重建|官式|palace|hall/i.test(clause)
      ) {
        ancientStandardsPatch.dougongEnabled = true;
        ancientStandardsPatch.xumizuoEnabled = true;
      }

      if (/关闭斗拱|取消斗拱|去掉斗拱|disable\s+dougong|no\s+dougong/i.test(clause)) {
        ancientStandardsPatch.dougongEnabled = false;
        clauseTouchedInfra = true;
      } else if (/斗拱|dougong/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.dougongEnabled = true;
        clauseTouchedInfra = true;
      }

      if (/关闭须弥座|取消须弥座|去掉须弥座|disable\s+xumizuo|no\s+xumizuo/i.test(clause)) {
        ancientStandardsPatch.xumizuoEnabled = false;
        clauseTouchedInfra = true;
      } else if (/须弥座|xumizuo/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.xumizuoEnabled = true;
        clauseTouchedInfra = true;
      }

      if (/拆除瓮城|关闭瓮城|取消瓮城|去掉瓮城|disable\s+barbican|no\s+barbican/i.test(clause)) {
        ancientStandardsPatch.barbicanEnabled = false;
        clauseTouchedInfra = true;
      } else if (/瓮城|barbican/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.barbicanEnabled = true;
        if (/半圆|圆弧|semicircular/i.test(clause)) {
          ancientStandardsPatch.barbicanShape = 'semicircular';
        } else if (/方形|方瓮|square/i.test(clause)) {
          ancientStandardsPatch.barbicanShape = 'square';
        }
        clauseTouchedInfra = true;
      }

      if (/取消坐北朝南|关闭坐北朝南|不强制坐北朝南|disable\s+south\s*facing/i.test(clause)) {
        ancientStandardsPatch.strictSouthFacing = false;
        clauseTouchedInfra = true;
      } else if (/坐北朝南|south[\s-]*facing/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.strictSouthFacing = true;
        clauseTouchedInfra = true;
      }

      if (/拆除坊墙|关闭坊墙|取消里坊|disable\s+lifang|no\s+lifang/i.test(clause)) {
        ancientStandardsPatch.lifangWallEnabled = false;
        clauseTouchedInfra = true;
      } else if (/里坊|坊墙|lifang/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        ancientStandardsPatch.lifangWallEnabled = true;
        clauseTouchedInfra = true;
      }

      if (/举折|举架|屋顶曲率|屋面曲线|juzhe/i.test(clause)) {
        ancientStandardsPatch.enabled = true;
        const pct = clause.match(/(?:举折|举架|曲率)\s*(?:改为|设为|调到)?\s*(0?\.\d+|\d{2,3}%)/);
        if (pct) {
          const raw = pct[1];
          const val = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
          ancientStandardsPatch.juzheStrength = clamp(+val.toFixed(2), 0, 1);
        } else if (/平缓|减小|降低|gentler/i.test(clause)) {
          ancientStandardsPatch.juzheStrength = 0.45;
        } else {
          ancientStandardsPatch.juzheStrength = 0.9;
        }
        clauseTouchedInfra = true;
      }
    }

    // --- V3 Road Engineering (`set_road_engineering`) ---
    if (/倒角|转弯半径|转角半径|交叉口.*半径|\bfillet/i.test(clause)) {
      const radMatch = clause.match(
        /(?:至|到|改为|设为|半径为?|radius\s*(?:to|=)?\s*)(\d{1,2}(?:\.\d)?)\s*m?/i,
      );
      if (radMatch) {
        const val = Number.parseFloat(radMatch[1]);
        if (/主干道|arterial/i.test(clause)) {
          filletRadiiPatch.arterial = clamp(val, 4, 18);
          filletRadiiPatch.avenue = clamp(val + 2, 4, 20);
        } else if (/大道|林荫道|avenue/i.test(clause)) {
          filletRadiiPatch.avenue = clamp(val, 4, 20);
        } else if (/次干道|collector/i.test(clause)) {
          filletRadiiPatch.collector = clamp(val, 3, 14);
        } else if (/支路|local/i.test(clause)) {
          filletRadiiPatch.local = clamp(val, 2, 10);
        } else if (/胡同|坊巷|alley/i.test(clause)) {
          filletRadiiPatch.alley = clamp(val, 1.5, 6);
        } else if (/滨水|waterfront/i.test(clause)) {
          filletRadiiPatch.waterfront = clamp(val, 2.5, 12);
        } else {
          filletRadiiPatch.arterial = clamp(val, 4, 18);
          filletRadiiPatch.avenue = clamp(val + 2, 4, 20);
        }
      } else if (/加大|增大|更大|wider|larger/i.test(clause)) {
        roadEngineeringPatch.filletScale = 1.25;
      } else if (/减小|收小|更紧凑|tighter|smaller/i.test(clause)) {
        roadEngineeringPatch.filletScale = 0.75;
      }
      clauseTouchedInfra = true;
    }

    if (/关闭环岛|取消环岛|拆除环岛|disable\s+roundabout|no\s+roundabout/i.test(clause)) {
      roadEngineeringPatch.roundaboutEnabled = false;
      clauseTouchedInfra = true;
    } else if (/环岛|roundabout/i.test(clause)) {
      roadEngineeringPatch.roundaboutEnabled = true;
      const rbRad = clause.match(/环岛.*?(?:半径)?\s*(\d{2})\s*m?|roundabout.*?(\d{2})\s*m?/i);
      if (rbRad) {
        const raw = rbRad[1] ?? rbRad[2];
        if (raw) roadEngineeringPatch.roundaboutRadius = clamp(Number.parseInt(raw, 10), 14, 32);
      }
      clauseTouchedInfra = true;
    }

    if (/关闭.*匝道|取消.*匝道|拆除.*匝道|disable\s+ramps?|no\s+ramps?/i.test(clause)) {
      roadEngineeringPatch.expresswayRamps = false;
      clauseTouchedInfra = true;
    } else if (/匝道|上下匝道|on[- /]?off\s*ramps?|\bramps?\b/i.test(clause)) {
      roadEngineeringPatch.expresswayRamps = true;
      clauseTouchedInfra = true;
    }

    if (/关闭.*(?:路基整平|挡土墙)|取消.*(?:路基整平|挡土墙)|disable\s+(?:grading|retaining)/i.test(clause)) {
      roadEngineeringPatch.roadGradingCutFill = false;
      clauseTouchedInfra = true;
    } else if (/路基整平|挡土墙|挖填方|retaining\s*walls?|road\s*grading|cut[- /]?fill/i.test(clause)) {
      roadEngineeringPatch.roadGradingCutFill = true;
      clauseTouchedInfra = true;
    }

    if (/关闭.*(?:非机动车道|自行车道)|取消.*(?:非机动车道|自行车道)|disable\s+bike\s*lane|no\s+bike\s*lane/i.test(clause)) {
      roadEngineeringPatch.bikeLaneEnabled = false;
      clauseTouchedInfra = true;
    } else if (/非机动车道|自行车道|bike\s*lanes?/i.test(clause)) {
      roadEngineeringPatch.bikeLaneEnabled = true;
      clauseTouchedInfra = true;
    }

    const gradeMatch = clause.match(/(?:最大纵坡|纵坡|坡度上限|max\s*(?:road\s*)?grade)\s*(?:改为|设为|调到|至)?\s*(\d{1,2}(?:\.\d)?)\s*%/i);
    if (gradeMatch) {
      roadEngineeringPatch.maxRoadGrade = clamp(
        +(Number.parseFloat(gradeMatch[1]) / 100).toFixed(3),
        0.04,
        0.12,
      );
      clauseTouchedInfra = true;
    }

    const setbackMatch = clause.match(/(?:斑马线退距|crosswalk\s*setback)\s*(?:改为|设为|调到|至)?\s*(\d(?:\.\d)?)\s*m?/i);
    if (setbackMatch) {
      roadEngineeringPatch.crosswalkSetback = clamp(Number.parseFloat(setbackMatch[1]), 1.0, 4.5);
      clauseTouchedInfra = true;
    }

    // --- V3 Parcel Detail (`set_parcel_detail`) ---
    if (/关闭.*停车场|取消.*停车场|去掉.*停车场|disable\s+parking|no\s+parking/i.test(clause)) {
      parcelDetailPatch.parkingEnabled = false;
      clauseTouchedInfra = true;
    } else if (/停车场|停车位|\bparking\b/i.test(clause)) {
      parcelDetailPatch.parkingEnabled = true;
      clauseTouchedInfra = true;
    }

    if (/关闭.*(?:地块)?车道|取消.*(?:地块)?车道|disable\s+driveways?|no\s+driveways?/i.test(clause)) {
      parcelDetailPatch.drivewayEnabled = false;
      clauseTouchedInfra = true;
    } else if (
      /(?:地块|入户|停车.*和|补充.*|增加.*)车道|\bdriveways?\b/i.test(clause) &&
      !/非机动车道|自行车道|[2-8]\s*车道/.test(clause)
    ) {
      parcelDetailPatch.drivewayEnabled = true;
      clauseTouchedInfra = true;
    }

    const hardscapeMatch = clause.match(/(?:硬质铺装率?|铺装率|hardscape)\s*(?:改为|设为|调到|至)?\s*(\d{2,3})\s*%/i);
    if (hardscapeMatch) {
      parcelDetailPatch.hardscapeCoverage = clamp(
        +(Number.parseInt(hardscapeMatch[1], 10) / 100).toFixed(2),
        0,
        1,
      );
      clauseTouchedInfra = true;
    } else if (
      (parcelDetailPatch.parkingEnabled === true && parcelDetailPatch.drivewayEnabled === true) ||
      /增加硬质铺装|补齐硬质铺装|高硬质铺装/i.test(clause)
    ) {
      parcelDetailPatch.hardscapeCoverage = 0.85;
      clauseTouchedInfra = true;
    }

    if (
      (/四合院/.test(clause) &&
        /严格|标准|规整|authentic|补齐|坐北朝南|里坊/.test(clause)) ||
      /authentic[\s_]*siheyuan/i.test(clause)
    ) {
      parcelDetailPatch.courtyardMode = 'authentic_siheyuan';
      clauseTouchedInfra = true;
    } else if (/简洁院落|简化院落|simple[\s_]*block/i.test(clause)) {
      parcelDetailPatch.courtyardMode = 'simple_block';
      clauseTouchedInfra = true;
    }

    if (/关闭围界|取消围栏|去掉围墙|disable\s+fencing|no\s+fencing/i.test(clause)) {
      parcelDetailPatch.fencingEnabled = false;
      clauseTouchedInfra = true;
    } else if (/地块围界|开启围界|围栏|fencing/i.test(clause)) {
      parcelDetailPatch.fencingEnabled = true;
      clauseTouchedInfra = true;
    }

    // --- Coast / Beach / Marina / Seawall (`set_coast`) ---
    const curCoast = spec.geography.coast ?? CoastSpecSchema.parse({});
    if (/关闭海岸|取消海岸|去掉海岸|去掉海湾|取消海湾|取消海洋|不要海|disable coast|remove coast|no ocean/i.test(clause)) {
      coastPatch.enabled = false;
      clauseTouchedInfra = true;
    } else {
      if (/开启海岸|开启海湾|增加海湾|添加海湾|加海湾|enable coast|add coast|add bay/i.test(clause)) {
        coastPatch.enabled = true;
        clauseTouchedInfra = true;
      }
      const explicitBeach = clause.match(/沙滩(?:宽|宽度)?(?:改为|设为|调到|至)?\s*(\d{1,2})\s*m?/);
      if (explicitBeach) {
        coastPatch.enabled = true;
        coastPatch.beachWidth = clamp(Number.parseInt(explicitBeach[1], 10), 0, 60);
        clauseTouchedInfra = true;
      } else if (/加宽沙滩|沙滩(?:更)?宽|扩大沙滩|拓宽沙滩|wider beach|widen beach/i.test(clause)) {
        coastPatch.enabled = true;
        coastPatch.beachWidth = clamp(Math.round((coastPatch.beachWidth ?? curCoast.beachWidth) + 14), 0, 60);
        clauseTouchedInfra = true;
      } else if (/收窄沙滩|减少沙滩|去掉沙滩|narrow beach|no beach/i.test(clause)) {
        coastPatch.beachWidth = /去掉|no /.test(clause)
          ? 0
          : clamp(Math.round((coastPatch.beachWidth ?? curCoast.beachWidth) - 12), 0, 60);
        clauseTouchedInfra = true;
      }

      if (/加宽.*海湾|扩大海湾|加深海湾|海湾(?:更)?深|游艇海湾|deeper bay|widen bay|expand bay/i.test(clause)) {
        coastPatch.enabled = true;
        coastPatch.coveDepth = clamp(Math.round((coastPatch.coveDepth ?? curCoast.coveDepth) + 24), 0, 160);
        if (/游艇/.test(clause)) coastPatch.hasMarina = true;
        clauseTouchedInfra = true;
      }

      if (/关闭.*游艇码头|取消.*游艇码头|拆除.*码头|不要码头|disable marina|remove marina/i.test(clause)) {
        coastPatch.hasMarina = false;
        clauseTouchedInfra = true;
      } else if (
        /(?:增加|新增|开启|建造|加上|add|enable|build).*(?:游艇)?码头|海湾游艇码头/i.test(clause) &&
        !/改成|改为|变成|变为/.test(clause)
      ) {
        coastPatch.enabled = true;
        coastPatch.hasMarina = true;
        clauseTouchedInfra = true;
      }

      if (/关闭海堤|取消海堤|拆除海堤|不要海堤|disable seawall|remove seawall/i.test(clause)) {
        coastPatch.hasSeawall = false;
        clauseTouchedInfra = true;
      } else if (/开启海堤|修筑海堤|增加海堤|加上海堤|enable seawall|add seawall/i.test(clause)) {
        coastPatch.enabled = true;
        coastPatch.hasSeawall = true;
        clauseTouchedInfra = true;
      }

      if (/海岸线.*(?:往北|向北|北移|北推|内移|推进)|push.*shoreline.*north/i.test(clause)) {
        coastPatch.enabled = true;
        coastPatch.shorelineOffset = clamp(
          Math.round((coastPatch.shorelineOffset ?? curCoast.shorelineOffset) - 35),
          -150,
          360,
        );
        clauseTouchedInfra = true;
      } else if (/海岸线.*(?:往南|向南|南移|南推|外推|退后)|push.*shoreline.*south/i.test(clause)) {
        coastPatch.enabled = true;
        coastPatch.shorelineOffset = clamp(
          Math.round((coastPatch.shorelineOffset ?? curCoast.shorelineOffset) + 35),
          -150,
          360,
        );
        clauseTouchedInfra = true;
      }
    }

    // --- Fortifications / City Walls / Moat (`set_fortifications`) ---
    const curFort = spec.geography.fortifications ?? FortificationsSpecSchema.parse({});
    if (/拆除(?:古)?城墙|拆城墙|去掉城墙|取消城墙|关闭城墙|demolish wall|remove wall|disable fortifications/i.test(clause)) {
      fortificationsPatch.enabled = false;
      clauseTouchedInfra = true;
    } else {
      if (/修筑(?:古)?城墙|建造(?:古)?城墙|增加(?:古)?城墙|加上(?:古)?城墙|开启(?:古)?城墙|围起城墙|build.*wall|enable fortifications|add.*city wall/i.test(clause)) {
        fortificationsPatch.enabled = true;
        clauseTouchedInfra = true;
      }
      const explicitWallH = clause.match(/城墙(?:高|高度)?(?:改为|设为|加高到|至)?\s*(\d{1,2})\s*m?/);
      if (explicitWallH) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.wallHeight = clamp(Number.parseInt(explicitWallH[1], 10), 6, 22);
        clauseTouchedInfra = true;
      } else if (/加高(?:古)?城墙|城墙(?:更)?高|城墙加高|taller wall|raise wall/i.test(clause)) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.wallHeight = clamp(
          +((fortificationsPatch.wallHeight ?? curFort.wallHeight) + 4).toFixed(1),
          6,
          22,
        );
        clauseTouchedInfra = true;
      } else if (/降低城墙|城墙变矮|lower wall/i.test(clause)) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.wallHeight = clamp(
          +((fortificationsPatch.wallHeight ?? curFort.wallHeight) - 3).toFixed(1),
          6,
          22,
        );
        clauseTouchedInfra = true;
      }

      const explicitMoat = clause.match(/护城河(?:宽|宽度)?(?:改为|设为|拓宽到|至)?\s*(\d{1,2})\s*m?/);
      if (explicitMoat) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.moatWidth = clamp(Number.parseInt(explicitMoat[1], 10), 0, 40);
        clauseTouchedInfra = true;
      } else if (/加宽护城河|护城河(?:更)?宽|拓宽护城河|加深护城河|widen moat|wider moat/i.test(clause)) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.moatWidth = clamp(
          Math.round((fortificationsPatch.moatWidth ?? curFort.moatWidth) + 10),
          0,
          40,
        );
        clauseTouchedInfra = true;
      } else if (/取消护城河|去掉护城河|填平护城河|no moat|remove moat/i.test(clause)) {
        fortificationsPatch.moatWidth = 0;
        clauseTouchedInfra = true;
      } else if (/收窄护城河|narrow moat/i.test(clause)) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.moatWidth = clamp(
          Math.round((fortificationsPatch.moatWidth ?? curFort.moatWidth) - 8),
          0,
          40,
        );
        clauseTouchedInfra = true;
      }

      if (/扩大城墙|城墙范围更大|expand wall/i.test(clause)) {
        fortificationsPatch.enabled = true;
        fortificationsPatch.wallRadiusX = clamp(Math.round(curFort.wallRadiusX + 30), 100, 360);
        fortificationsPatch.wallRadiusZ = clamp(Math.round(curFort.wallRadiusZ + 30), 100, 360);
        clauseTouchedInfra = true;
      }
    }

    // --- Chicago Elevated "L" Loop (`set_geography.elevatedLoop`) ---
    if (
      /轻轨|L线|L\s*loop|elevated\s*(?:rail|loop)|环形高架/i.test(clause) ||
      ((geoPatch.elevatedLoop !== undefined || spec.geography.elevatedLoop?.enabled) &&
        /净空|\bclearance\b/i.test(clause))
    ) {
      const nextLoop: Partial<ElevatedLoopSpec> = { ...(geoPatch.elevatedLoop ?? {}) };
      if (/关闭|取消|拆除|去掉|停用|disable|remove|no\s+/i.test(clause)) {
        nextLoop.enabled = false;
      } else if (/开启|启用|新增|增加|恢复|修筑|保留|enable|add/i.test(clause)) {
        nextLoop.enabled = true;
      }
      const clearMatch = clause.match(/(?:净空|高度|clearance)\s*(?:改为|设为|调到|至|to|=)?\s*(\d{1,2}(?:\.\d)?)\s*m?/i);
      if (clearMatch) {
        nextLoop.enabled = nextLoop.enabled ?? true;
        nextLoop.clearanceY = clamp(Number.parseFloat(clearMatch[1]), 4.2, 12);
      }
      if (Object.keys(nextLoop).length > 0) {
        geoPatch.elevatedLoop = nextLoop;
        clauseTouchedInfra = true;
      }
    }

    // --- Expressway / Viaduct (`set_expressway`) ---
    const curExp = spec.geography.expressway ?? ExpresswaySpecSchema.parse({});
    if (/关闭.*(?:高架|快速路|高速)|取消.*(?:高架|快速路|高速)|拆除.*(?:高架|快速路)|不要高架|disable expressway|remove expressway|no highway/i.test(clause)) {
      if (!/匝道|ramp|轻轨|L线|elevated\s*loop/i.test(clause)) {
        expresswayPatch.enabled = false;
        clauseTouchedInfra = true;
      }
    } else if (/高架|快速路|环城高速|expressway|viaduct|highway/i.test(clause) && !/轻轨|L线|elevated\s*loop/i.test(clause)) {
      if (
        /开启|新增|增加|建造|修|加上|enable|add|build/i.test(clause) &&
        !/匝道|ramp/i.test(clause)
      ) {
        expresswayPatch.enabled = true;
        clauseTouchedInfra = true;
      }
      const lanesMatch = clause.match(/([2-8])\s*(?:车道|lanes?)/i);
      if (lanesMatch) {
        expresswayPatch.enabled = true;
        expresswayPatch.lanes = clamp(Number.parseInt(lanesMatch[1], 10), 2, 8);
        clauseTouchedInfra = true;
      }
      if (/环城|环线|ring[\s_]*highway/i.test(clause)) {
        expresswayPatch.enabled = true;
        expresswayPatch.style = 'ring_highway';
        clauseTouchedInfra = true;
      } else if (/山谷绕城|绕城|valley[\s_]*bypass/i.test(clause)) {
        expresswayPatch.enabled = true;
        expresswayPatch.style = 'valley_bypass';
        clauseTouchedInfra = true;
      } else if (/海滨高架|滨海高架|coastal[\s_]*viaduct/i.test(clause)) {
        expresswayPatch.enabled = true;
        expresswayPatch.style = 'coastal_viaduct';
        clauseTouchedInfra = true;
      }
      if (/地面快速路|改(?:为)?地面|降到地面|ground\s*level|not\s*elevated/i.test(clause)) {
        expresswayPatch.enabled = true;
        expresswayPatch.elevated = false;
        clauseTouchedInfra = true;
      } else if (/改(?:为)?高架|高架化|\belevated\b/i.test(clause) && !curExp.elevated) {
        expresswayPatch.enabled = true;
        expresswayPatch.elevated = true;
        clauseTouchedInfra = true;
      }
    }

    // --- River & Bridges (`set_river`) ---
    const curRiver = spec.geography.river;
    if (/取消河流|去掉河流|不要河|无河|填平河|remove river|no river|disable river/i.test(clause)) {
      riverPatch.enabled = false;
      riverPatch.bridges = 0;
      clauseTouchedInfra = true;
    } else if (!/护城河/.test(clause)) {
      if (/增加河流|加上河流|恢复河流|开凿河流|add river|enable river/i.test(clause)) {
        riverPatch.enabled = true;
        if (riverPatch.width === undefined) riverPatch.width = Math.max(36, curRiver.width);
        clauseTouchedInfra = true;
      }
      const explicitWidth = clause.match(/河(?:宽|道宽|面宽)(?:改为|设为|调到|至)?\s*(\d{2,3})/);
      if (explicitWidth) {
        riverPatch.enabled = true;
        riverPatch.width = clamp(Number.parseInt(explicitWidth[1], 10), 10, 140);
        clauseTouchedInfra = true;
      } else if (/加宽河|河.*加宽|河.*更宽|拓宽.*(?:河|江)|宽一点.*河|wider river|widen river/i.test(clause)) {
        riverPatch.enabled = true;
        riverPatch.width = clamp(Math.round((riverPatch.width ?? curRiver.width) + 20), 10, 140);
        clauseTouchedInfra = true;
      } else if (/收窄河|河.*变窄|窄一点.*河|变成溪流|narrow.*river/i.test(clause)) {
        riverPatch.enabled = true;
        riverPatch.width = clamp(Math.round((riverPatch.width ?? curRiver.width) - 16), 10, 140);
        clauseTouchedInfra = true;
      }

      if (/更弯曲|蜿蜒|九曲|S弯|more meander|curvier/i.test(clause)) {
        riverPatch.enabled = true;
        riverPatch.meander = clamp(+(curRiver.meander + 0.25).toFixed(2), 0, 1);
        clauseTouchedInfra = true;
      } else if (/拉直|更直|笔直|straight.*river/i.test(clause)) {
        riverPatch.meander = clamp(+(curRiver.meander - 0.25).toFixed(2), 0, 1);
        clauseTouchedInfra = true;
      }

      if (/Y\s*形|Y字形|三岔|汇流|chicago[\s_]*y/i.test(clause)) {
        riverPatch.enabled = true;
        riverPatch.branchMode = 'chicago_y';
        clauseTouchedInfra = true;
      } else if (/单干道|单河道|取消分叉|单支流|single\s*(?:branch|channel)/i.test(clause)) {
        riverPatch.enabled = true;
        riverPatch.branchMode = 'single';
        clauseTouchedInfra = true;
      }

      const addBridgeMatch = clause.match(
        /(?:新增|新建|加建|增加|多建|造|架设|\badd\b|\bnew\b|\bbuild\b)\s*(?:a\s+|an\s+|one\s+)?([一两二三四五六\d])?\s*(?:座|条)?\s*(?:跨江|跨河)?(?:大?桥|bridges?)|more bridges?/i,
      );
      const removeBridgeMatch = clause.match(
        /(?:减少|拆除|去掉|移除|\bremove\b|\bfewer\b)\s*([一两二三四五六\d])?\s*(?:座|条)?\s*(?:跨江|跨河)?(?:大?桥|bridges?)/i,
      );
      const exactBridgeMatch = clause.match(/(?:桥梁(?:改为|设为|数量)?\s*(\d{1,2})\s*座?|(\d{1,2})\s*bridges?\b)/i);

      if (addBridgeMatch) {
        const delta = addBridgeMatch[1] ? parseChineseSmallInt(addBridgeMatch[1]) : 1;
        riverPatch.enabled = true;
        riverPatch.bridges = clamp((riverPatch.bridges ?? curRiver.bridges) + delta, 0, 14);
        clauseTouchedInfra = true;
      } else if (removeBridgeMatch) {
        const delta = removeBridgeMatch[1] ? parseChineseSmallInt(removeBridgeMatch[1]) : 1;
        riverPatch.bridges = clamp((riverPatch.bridges ?? curRiver.bridges) - delta, 0, 14);
        clauseTouchedInfra = true;
      } else if (exactBridgeMatch) {
        const countRaw = exactBridgeMatch[1] ?? exactBridgeMatch[2] ?? '2';
        riverPatch.enabled = true;
        riverPatch.bridges = clamp(Number.parseInt(countRaw, 10), 0, 14);
        clauseTouchedInfra = true;
      }
    }

    // --- Geography / Terrain / Hydraulic Erosion (`set_geography`) ---
    const curGeo = spec.geography;
    const explicitErosion = clause.match(/侵蚀\s*(?:改为|设为|迭代)?\s*(\d{1,2})\s*(?:轮|次)?/);
    if (explicitErosion) {
      geoPatch.erosionIterations = clamp(Number.parseInt(explicitErosion[1], 10), 0, 80);
      clauseTouchedInfra = true;
    } else if (/关闭侵蚀|取消侵蚀|无侵蚀|no erosion/i.test(clause)) {
      geoPatch.erosionIterations = 0;
      clauseTouchedInfra = true;
    } else if (/减少侵蚀|降低侵蚀|less erosion/i.test(clause)) {
      geoPatch.erosionIterations = clamp((curGeo.erosionIterations ?? 24) - 14, 0, 80);
      clauseTouchedInfra = true;
    } else if (/水力侵蚀|加强.*侵蚀|增加.*侵蚀|侵蚀更强|erosion/i.test(clause)) {
      geoPatch.erosionIterations = clamp((curGeo.erosionIterations ?? 24) + 22, 0, 80);
      clauseTouchedInfra = true;
    }

    if (/更陡|陡峭|险峻|起伏(?:更)?大|山势更险|高差大|山地化|steeper|hillier|mountainous|rugged/i.test(clause)) {
      geoPatch.hilliness = clamp(+(curGeo.hilliness + 0.22).toFixed(2), 0, 1);
      geoPatch.relief = clamp(Math.round(curGeo.relief + 18), 0, 90);
      clauseTouchedInfra = true;
    } else if (/平缓|平坦|平原|平地|起伏(?:更)?小|降低起伏|地形平|flatter|flat terrain|gentle/i.test(clause)) {
      geoPatch.hilliness = clamp(+(curGeo.hilliness - 0.3).toFixed(2), 0, 1);
      geoPatch.relief = clamp(Math.round(curGeo.relief - 20), 0, 90);
      clauseTouchedInfra = true;
    }

    // --- Add Landmark ---
    const wantsAdd = /新增|新建|添加|建造|建一座|加一座|放一座|设立|\b(?:add|build|place)\b/i.test(clause);
    if (
      wantsAdd &&
      !clauseTouchedMorphology &&
      !/城墙|高架|快速路|海堤|码头|瓮城|匝道|停车场|挡土墙|坊墙|口袋公园|商铺|轻轨|L线/.test(clause)
    ) {
      let lmKind: LandmarkKind | null = null;
      let lmName = '';
      let lmHeight: number | undefined;

      if (/古塔|宝塔|佛塔|文昌塔|大雁塔|pagoda/i.test(clause)) {
        lmKind = 'pagoda';
        lmName = '望城古塔';
        lmHeight = 46;
      } else if (/地标塔|文化(?:地标)?塔|高塔|观光塔|电视塔|摩天塔|尖塔|\btower\b|\bspire\b/i.test(clause)) {
        lmKind = 'tower';
        lmName = /文化/.test(clause) ? '城市文化地标塔' : '城市地标塔';
        lmHeight = 118;
      } else if (/博物馆|艺术馆|美术馆|文化馆|歌剧院|鼓楼|\bmuseum\b|\bgallery\b/i.test(clause)) {
        lmKind = 'museum';
        lmName = /鼓楼/.test(clause) ? '古城鼓楼' : /艺术/.test(clause) ? '城市艺术馆' : '城市博物馆';
        lmHeight = 24;
      } else if (/桥头广场|bridge\s*plaza/i.test(clause)) {
        lmKind = 'bridge_plaza';
        lmName = '江畔桥头广场';
      } else if (/亭子|凉亭|水榭|观景亭|pavilion/i.test(clause)) {
        lmKind = 'park_pavilion';
        lmName = '滨水观景亭';
        lmHeight = 14;
      } else if (/广场|\bplaza\b|\bsquare\b/i.test(clause)) {
        lmKind = 'plaza';
        lmName = '市民中心广场';
      }

      if (lmKind && spec.landmarks.length + addedLandmarks.length < 12) {
        const pos = resolvePositionFromClause(clause, spec, selection, `lm_${lmKind}`);
        const id = uniqueId(`lm_${lmKind}`, spec.seed, `${clause}_${addedLandmarks.length}`, usedLandmarkIds);
        const nearestDistrict = [...spec.districts].sort(
          (a, b) =>
            Math.hypot(a.center[0] - pos[0], a.center[1] - pos[1]) -
            Math.hypot(b.center[0] - pos[0], b.center[1] - pos[1]),
        )[0];
        addedLandmarks.push({
          id,
          name: lmName,
          kind: lmKind,
          position: pos,
          radius: lmKind === 'tower' || lmKind === 'museum' ? 34 : 28,
          ...(lmHeight !== undefined ? { height: lmHeight } : {}),
          ...(nearestDistrict ? { districtId: nearestDistrict.id } : {}),
        });
      }

      const wantsNewParkDistrict = /滨水公园|滨江公园|滨海公园|生态公园|中心公园|城市公园|waterfront\s*park/i.test(clause);
      const wantsNewGenericDistrict = /新增(?:一个|一片)?(?:分区|片区|新区|住区|老城|商务区)|add\s+district/i.test(clause);
      if (
        (wantsNewParkDistrict || wantsNewGenericDistrict) &&
        spec.districts.length + addedDistricts.length < 12
      ) {
        const newStyle: DistrictStyle = wantsNewParkDistrict
          ? 'waterfront_park'
          : (detectStyle(clause) ?? 'courtyard');
        const profile = defaultProfileForStyle(newStyle);
        const basePos = resolvePositionFromClause(clause, spec, selection, `dist_${newStyle}`);
        const pos: [number, number] =
          addedLandmarks.length > 0
            ? [
                clamp(basePos[0] + 45, -spec.size / 2 + 60, spec.size / 2 - 60),
                clamp(basePos[1] + 40, -spec.size / 2 + 60, spec.size / 2 - 60),
              ]
            : basePos;
        const id = uniqueId(`d_${newStyle}`, spec.seed, `${clause}_${addedDistricts.length}`, usedDistrictIds);
        const name = wantsNewParkDistrict
          ? '中心滨水公园'
          : `新建${DISTRICT_STYLE_LABELS[newStyle].split(' ')[0]}`;
        addedDistricts.push({
          id,
          name,
          center: pos,
          radius: wantsNewParkDistrict ? 115 : 145,
          shape: 'circle',
          roadPattern: detectRoadPattern(clause) ?? profile.roadPattern ?? 'waterfront',
          style: newStyle,
          density: profile.density ?? 0.5,
          minFloors: profile.minFloors ?? 1,
          maxFloors: profile.maxFloors ?? 4,
          greenery: profile.greenery ?? 0.85,
          targetUseMix:
            newStyle === 'waterfront_park'
              ? { commercial: 0.12, residential: 0.04, civic: 0.18, park: 0.66 }
              : { commercial: 0.3, residential: 0.45, civic: 0.1, park: 0.15 },
        });
      }
    }

    // --- Remove Landmark / District ---
    if (
      /删除|移除|拆除|去掉|\b(?:remove|delete)\b/i.test(clause) &&
      !/河|桥|锁|城墙|海堤|高架|快速路|码头|沙滩|海湾|瓮城|坊墙|斗拱|须弥座|环岛|匝道|停车场|挡土墙/.test(clause)
    ) {
      const matchedLm = spec.landmarks.find(
        (l) => clause.includes(l.id) || clause.includes(l.name),
      );
      if (matchedLm) {
        removedLandmarkIds.add(matchedLm.id);
      } else if (selection?.kind === 'landmark' && hasDeicticReference(clause)) {
        removedLandmarkIds.add(selection.id);
      } else if (/分区|区域|片区|district/i.test(clause)) {
        const targets = resolveTargetDistricts(clause, spec, selection, true);
        if (targets[0]) removedDistrictIds.add(targets[0].id);
      }
    }

    // --- District Mutations (Style / RoadPattern / Floors / Density / Greenery) ---
    const isStyleConversion =
      /改成|改为|变成|变为|换成|改造成|调整为|转为|\b(?:change|convert|turn)\b|\bmake\b[^，,;。]*\b(?:into|a|an)\b/i.test(
        clause,
      );
    const detectedStyle = detectStyle(clause);
    const detectedRoad = detectRoadPattern(clause);

    const floorRangeMatch = clause.match(/(\d{1,2})\s*[-~～到至]\s*(\d{1,2})\s*层/);
    const maxFloorMatch = clause.match(/(?:最高|上限|不超过|提高到|提升到|降到|压低到|调到)\s*(\d{1,2})\s*层/);
    const minFloorMatch = clause.match(/(?:最低|至少|不低于)\s*(\d{1,2})\s*层/);
    const wantsTaller = /拔高|增高|更高|变高|拉高|超高层|再高|\b(?:taller|higher)\b/i.test(clause);
    const wantsLower = /低层|降低(?:建筑)?高度|变矮|压低|矮一点|low[- ]?rise|shorter|lower\s+buildings/i.test(clause);
    const wantsDenser = /更密|高密度|加密|紧凑|denser|higher density/i.test(clause);
    const wantsSparser = /稀疏|低密|疏朗|开阔|sparser|lower density/i.test(clause);
    const wantsGreener = /增加绿化|更多绿化|绿化(?:更)?高|更多树|绿意|林荫|greener|more trees/i.test(clause);
    const wantsLessGreen = /减少绿化|少一点树|降低绿化|less green/i.test(clause);

    const hasSpecificModifier =
      floorRangeMatch !== null ||
      maxFloorMatch !== null ||
      minFloorMatch !== null ||
      wantsTaller ||
      wantsLower ||
      wantsDenser ||
      wantsSparser ||
      wantsGreener ||
      wantsLessGreen;

    const hasExplicitAttributeMutation =
      isStyleConversion || detectedRoad !== null || hasSpecificModifier;

    const isPureLockOrRemove =
      /锁定|锁住|解锁|解除锁定|取消锁定|删除|移除|拆除|\b(?:lock|unlock|remove|delete)\b/i.test(
        clause,
      ) && !hasExplicitAttributeMutation;

    // Avoid falsely mutating a district on pure V2/V3/V4 infrastructure & morphology clauses
    const isPureInfraClause =
      clauseTouchedInfra &&
      !hasSpecificModifier &&
      detectedRoad === null &&
      !(isStyleConversion && detectedStyle !== null);

    const hasDistrictPatchSignal =
      !wantsAdd &&
      !isPureLockOrRemove &&
      !isPureInfraClause &&
      !clauseTouchedMorphology &&
      (hasExplicitAttributeMutation ||
        (detectedStyle !== null &&
          (hasDeicticReference(clause) || resolveDistrictByCompass(clause, spec.districts) !== null)));

    if (hasDistrictPatchSignal) {
      const targets = resolveTargetDistricts(
        clause,
        spec,
        selection,
        !(isStyleConversion && detectedStyle !== null),
        lastTargetDistricts,
      );
      if (targets.length > 0) {
        lastTargetDistricts = targets;
      }

      for (const target of targets) {
        const patch: DistrictPatch = {};

        if (detectedStyle) {
          const sameFamily = isSameStyleFamily(detectedStyle, target.style);
          if (!sameFamily) {
            if (isStyleConversion || !hasSpecificModifier) {
              patch.style = detectedStyle;
              Object.assign(patch, defaultProfileForStyle(detectedStyle));
            }
          } else if (isStyleConversion && !hasSpecificModifier) {
            patch.style = target.style;
            Object.assign(patch, defaultProfileForStyle(target.style));
          } else if (isStyleConversion && /改成|改为|变成|变为|换成|改造成|convert|turn/i.test(clause)) {
            patch.style = detectedStyle;
          }
        }

        if (detectedRoad) {
          patch.roadPattern = detectedRoad;
        }

        if (floorRangeMatch) {
          const a = clamp(Number.parseInt(floorRangeMatch[1], 10), 1, 40);
          const b = clamp(Number.parseInt(floorRangeMatch[2], 10), 1, 60);
          patch.minFloors = Math.min(a, b);
          patch.maxFloors = Math.max(a, b);
        } else {
          if (minFloorMatch) {
            patch.minFloors = clamp(Number.parseInt(minFloorMatch[1], 10), 1, 40);
          }
          if (maxFloorMatch) {
            patch.maxFloors = clamp(Number.parseInt(maxFloorMatch[1], 10), 1, 60);
          }
          if (!minFloorMatch && !maxFloorMatch) {
            if (wantsTaller) {
              const baseMax = patch.maxFloors ?? target.maxFloors;
              const baseMin = patch.minFloors ?? target.minFloors;
              const nextMax = clamp(baseMax + 10, 4, 60);
              const nextMin = clamp(Math.min(baseMin + 3, nextMax), 1, 40);
              patch.minFloors = nextMin;
              patch.maxFloors = nextMax;
            } else if (wantsLower) {
              const baseMax = patch.maxFloors ?? target.maxFloors;
              const baseMin = patch.minFloors ?? target.minFloors;
              const nextMax = clamp(Math.min(Math.round(baseMax * 0.5), 4), 2, 5);
              const nextMin = clamp(Math.min(baseMin, 2, nextMax), 1, 40);
              patch.minFloors = nextMin;
              patch.maxFloors = nextMax;
            }
          }
        }

        if (wantsDenser) {
          patch.density = clamp(+((patch.density ?? target.density) + 0.16).toFixed(2), 0.05, 0.96);
        } else if (wantsSparser) {
          patch.density = clamp(+((patch.density ?? target.density) - 0.18).toFixed(2), 0.12, 1);
        }

        if (wantsGreener) {
          patch.greenery = clamp(+((patch.greenery ?? target.greenery) + 0.22).toFixed(2), 0, 0.96);
        } else if (wantsLessGreen) {
          patch.greenery = clamp(+((patch.greenery ?? target.greenery) - 0.2).toFixed(2), 0.08, 1);
        }

        if (Object.keys(patch).length > 0) {
          mergeDistrictPatch(target, patch);
        }
      }
    }
  }

  if (Object.keys(filletRadiiPatch).length > 0) {
    roadEngineeringPatch.filletRadiiByTier = filletRadiiPatch;
  }

  // Assemble ordered ops: unlocks -> world/geo/water/coast/forts/expressway/V3/V4/atmosphere -> district/landmark edits -> locks
  ops.push(...unlockOps);
  if (nextWorldName) ops.push({ op: 'rename_world', name: nextWorldName });
  if (nextSeed !== null) ops.push({ op: 'set_seed', seed: nextSeed });
  if (Object.keys(geoPatch).length > 0) ops.push({ op: 'set_geography', patch: geoPatch });
  if (Object.keys(riverPatch).length > 0) ops.push({ op: 'set_river', patch: riverPatch });
  if (Object.keys(coastPatch).length > 0) ops.push({ op: 'set_coast', patch: coastPatch });
  if (Object.keys(fortificationsPatch).length > 0) {
    ops.push({ op: 'set_fortifications', patch: fortificationsPatch });
  }
  if (Object.keys(expresswayPatch).length > 0) {
    ops.push({ op: 'set_expressway', patch: expresswayPatch });
  }
  if (Object.keys(ancientStandardsPatch).length > 0) {
    ops.push({ op: 'set_ancient_standards', patch: ancientStandardsPatch });
  }
  if (Object.keys(roadEngineeringPatch).length > 0) {
    ops.push({ op: 'set_road_engineering', patch: roadEngineeringPatch });
  }
  if (Object.keys(parcelDetailPatch).length > 0) {
    ops.push({ op: 'set_parcel_detail', patch: parcelDetailPatch });
  }
  if (Object.keys(morphologyPatch).length > 0) {
    ops.push({ op: 'set_morphology', patch: morphologyPatch });
  }
  if (nextAtmosphere) ops.push({ op: 'set_atmosphere', atmosphere: nextAtmosphere });

  for (const [id, patch] of districtUpdateMap.entries()) {
    ops.push({ op: 'update_district', id, patch });
  }
  for (const d of addedDistricts) {
    ops.push({ op: 'add_district', district: d });
  }
  for (const id of removedDistrictIds) {
    ops.push({ op: 'remove_district', id });
  }
  for (const lm of addedLandmarks) {
    ops.push({ op: 'add_landmark', landmark: lm });
  }
  for (const id of removedLandmarkIds) {
    ops.push({ op: 'remove_landmark', id });
  }
  ops.push(...lockOps);

  if (ops.length === 0) {
    return {
      mode: 'patch',
      ops: [],
      summary:
        missingSelectionHint ??
        '未匹配到可执行的离线规则指令，可尝试描述现代海滨城市、中式古城、巴塞罗那/温哥华/萨凡纳城市形态、营造法式材等/瓮城/里坊、交叉口倒角/环岛/高架匝道或昼夜氛围。',
    };
  }

  const districtNames = new Map<string, string>(spec.districts.map((d) => [d.id, d.name]));
  const landmarkNames = new Map<string, string>(spec.landmarks.map((l) => [l.id, l.name]));
  const summaryParts = ops.map((op) => formatPatchOpSummary(op, districtNames, landmarkNames));

  return {
    mode: 'patch',
    ops,
    summary: summaryParts.join('；'),
  };
}
