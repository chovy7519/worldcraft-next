/**
 * Locked WorldSpec & PatchOp Schema Contract (v2.0.0 — V3 Yingzao Fashi & CS2 Engineering Upgrade).
 *
 * 100% backward-compatible with V1/V2 WorldSpec JSONs while adding optional V3 engineering blocks:
 *   - `ancientStandards` (Song 《营造法式》 / Ming-Qing 《工程做法》 Cai-Fen, Juzhe, Barbican, Li-Fang)
 *   - `roadEngineering`  (CS2 tangent-arc curb fillets, roundabouts, expressway ramps, terrain grading)
 *   - `parcelDetail`     (modern hardscape paving, driveways, surface parking, courtyard topology)
 */
import { z } from 'zod';

export const WORLD_SPEC_VERSION = '2.0.0' as const;

export const Vec2TupleSchema = z.tuple([z.number().finite(), z.number().finite()]);
export type Vec2Tuple = z.infer<typeof Vec2TupleSchema>;

export const RoadPatternSchema = z.enum(['grid', 'organic', 'radial', 'waterfront']);
export type RoadPattern = z.infer<typeof RoadPatternSchema>;

export const DistrictStyleSchema = z.enum([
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
]);
export type DistrictStyle = z.infer<typeof DistrictStyleSchema>;

export const AtmosphereSchema = z.enum(['day', 'golden', 'night']);
export type Atmosphere = z.infer<typeof AtmosphereSchema>;

export const LandUseMixSchema = z.object({
  commercial: z.number().min(0).max(1),
  residential: z.number().min(0).max(1),
  civic: z.number().min(0).max(1),
  park: z.number().min(0).max(1),
});
export type LandUseMix = z.infer<typeof LandUseMixSchema>;

export const RiverBranchModeSchema = z.enum(['single', 'chicago_y']);
export type RiverBranchMode = z.infer<typeof RiverBranchModeSchema>;

export const RiverSpecSchema = z.object({
  enabled: z.boolean().default(true),
  width: z.number().min(10).max(140).default(44),
  meander: z.number().min(0).max(1).default(0.45),
  angle: z.number().min(-180).max(180).default(10),
  offset: z.number().min(-280).max(280).default(0),
  bridges: z.number().int().min(0).max(14).default(2),
  branchMode: RiverBranchModeSchema.optional(),
});
export type RiverSpec = z.infer<typeof RiverSpecSchema>;

export const CoastSideSchema = z.enum(['south', 'east', 'west', 'bay']);
export type CoastSide = z.infer<typeof CoastSideSchema>;

export const CoastSpecSchema = z.object({
  enabled: z.boolean().default(false),
  side: CoastSideSchema.default('bay'),
  shorelineOffset: z.number().min(-150).max(360).default(155),
  coveDepth: z.number().min(0).max(160).default(60),
  beachWidth: z.number().min(0).max(60).default(22),
  hasSeawall: z.boolean().default(true),
  hasMarina: z.boolean().default(true),
});
export type CoastSpec = z.infer<typeof CoastSpecSchema>;

export const CardinalGateSchema = z.enum(['north', 'south', 'east', 'west']);
export type CardinalGate = z.infer<typeof CardinalGateSchema>;

export const FortificationsSpecSchema = z.object({
  enabled: z.boolean().default(false),
  wallRadiusX: z.number().min(100).max(360).default(248),
  wallRadiusZ: z.number().min(100).max(360).default(248),
  wallHeight: z.number().min(6).max(22).default(12.5),
  wallWidth: z.number().min(5).max(18).default(10.5),
  moatWidth: z.number().min(0).max(40).default(22),
  gates: z.array(CardinalGateSchema).min(1).max(4).default(['north', 'south', 'east', 'west']),
});
export type FortificationsSpec = z.infer<typeof FortificationsSpecSchema>;

export const ExpresswayStyleSchema = z.enum(['coastal_viaduct', 'ring_highway', 'valley_bypass']);
export type ExpresswayStyle = z.infer<typeof ExpresswayStyleSchema>;

export const ExpresswaySpecSchema = z.object({
  enabled: z.boolean().default(false),
  style: ExpresswayStyleSchema.default('coastal_viaduct'),
  lanes: z.number().int().min(2).max(8).default(4),
  elevated: z.boolean().default(true),
});
export type ExpresswaySpec = z.infer<typeof ExpresswaySpecSchema>;

export const CityLayoutModeSchema = z.enum([
  'coastal_hills',
  'chicago_loop',
  'ancient_capital',
  'mountain_river',
]);
export type CityLayoutMode = z.infer<typeof CityLayoutModeSchema>;

export const ElevatedLoopSpecSchema = z.object({
  enabled: z.boolean().default(false),
  clearanceY: z.number().min(4.2).max(12).default(5.8),
});
export type ElevatedLoopSpec = z.infer<typeof ElevatedLoopSpecSchema>;

export const GeographySpecSchema = z.object({
  cityLayoutMode: CityLayoutModeSchema.optional(),
  hilliness: z.number().min(0).max(1).default(0.55),
  ridgeAngle: z.number().min(-180).max(180).default(24),
  relief: z.number().min(0).max(90).default(36),
  erosionIterations: z.number().int().min(0).max(80).default(24).optional(),
  river: RiverSpecSchema.default({}),
  coast: CoastSpecSchema.optional(),
  fortifications: FortificationsSpecSchema.optional(),
  expressway: ExpresswaySpecSchema.optional(),
  elevatedLoop: ElevatedLoopSpecSchema.optional(),
});
export type GeographySpec = z.infer<typeof GeographySpecSchema>;

// ---------------------------------------------------------------------------
// V3 Classical Standards, CS2 Road Engineering & Parcel Detail Specs
// ---------------------------------------------------------------------------

export const AncientDynastySchema = z.enum(['song_yingzao', 'ming_qing']);
export type AncientDynasty = z.infer<typeof AncientDynastySchema>;

export const BarbicanShapeSchema = z.enum(['square', 'semicircular']);
export type BarbicanShape = z.infer<typeof BarbicanShapeSchema>;

export const AncientStandardsSpecSchema = z.object({
  enabled: z.boolean().default(true),
  dynasty: AncientDynastySchema.default('song_yingzao'),
  /** Song Yingzao Fashi Cai grade (1..3) for imperial halls, drum towers, and gatehouses. */
  imperialCaiGrade: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
  /** Song Yingzao Fashi Cai grade (5..8) for Siheyuan courtyards and residential houses. */
  residentialCaiGrade: z.union([z.literal(5), z.literal(6), z.literal(7), z.literal(8)]).default(6),
  /** Concave roof Juzhe / Jujia curvature intensity (0..1, default 0.75). */
  juzheStrength: z.number().min(0).max(1).default(0.75),
  dougongEnabled: z.boolean().default(true),
  xumizuoEnabled: z.boolean().default(true),
  barbicanEnabled: z.boolean().default(true),
  barbicanShape: BarbicanShapeSchema.default('square'),
  strictSouthFacing: z.boolean().default(true),
  lifangWallEnabled: z.boolean().default(true),
});
export type AncientStandardsSpec = z.infer<typeof AncientStandardsSpecSchema>;

export const FilletRadiiByTierSchema = z.object({
  avenue: z.number().min(4).max(20).optional(),
  arterial: z.number().min(4).max(18).optional(),
  collector: z.number().min(3).max(14).optional(),
  local: z.number().min(2).max(10).optional(),
  alley: z.number().min(1.5).max(6).optional(),
  waterfront: z.number().min(2.5).max(12).optional(),
});
export type FilletRadiiByTier = z.infer<typeof FilletRadiiByTierSchema>;

export const RoadEngineeringSpecSchema = z.object({
  /** Global multiplier on per-tier tangent-arc curb fillet radii (0.6..1.4). */
  filletScale: z.number().min(0.6).max(1.4).default(1.0),
  filletRadiiByTier: FilletRadiiByTierSchema.optional(),
  /** Promote major 4-way modern avenue hubs into circular roundabouts. */
  roundaboutEnabled: z.boolean().default(true),
  roundaboutRadius: z.number().min(14).max(32).default(18),
  /** Connect elevated expressways down to surface avenues via sloped on/off ramps. */
  expresswayRamps: z.boolean().default(true),
  /** Max permissible longitudinal ramp grade (0.04..0.12, default 0.07 = 7%). */
  maxRoadGrade: z.number().min(0.04).max(0.12).default(0.07),
  /** Post-road terrain grading & hillside cut/fill retaining walls. */
  roadGradingCutFill: z.boolean().default(true),
  /** Crosswalk setback distance strictly outside curb fillet tangent points (1.0..4.5 m). */
  crosswalkSetback: z.number().min(1.0).max(4.5).default(1.8),
  bikeLaneEnabled: z.boolean().default(true),
});
export type RoadEngineeringSpec = z.infer<typeof RoadEngineeringSpecSchema>;

export const CourtyardModeSchema = z.enum(['authentic_siheyuan', 'simple_block', 'auto']);
export type CourtyardMode = z.infer<typeof CourtyardModeSchema>;

export const ParcelDetailSpecSchema = z.object({
  hardscapeCoverage: z.number().min(0).max(1).default(0.78),
  parkingEnabled: z.boolean().default(true),
  drivewayEnabled: z.boolean().default(true),
  courtyardMode: CourtyardModeSchema.default('auto'),
  fencingEnabled: z.boolean().default(true),
});
export type ParcelDetailSpec = z.infer<typeof ParcelDetailSpecSchema>;

/** V4 Urban Morphology controls grounded in Busquets' *Urban Grids* Knowledge Base. */
export const UrbanMorphologySpecSchema = z.object({
  /** Optional reference archetype ID from `grid-archetypes.json` (e.g. `qingdao_fushan_bay`, `beijing_hutong_siheyuan`). */
  archetypeId: z.string().min(1).max(64).optional(),
  /** 0..1 asymmetric parcel grain, narrow infill & corner consolidation intensity (default 0.75). */
  parcelGrainDiversity: z.number().min(0).max(1).default(0.75),
  /** 0..1 multimodal height contrast: streetwall vs. avenue mid-rise vs. sparse landmark towers (default 0.8). */
  skylineContrast: z.number().min(0).max(1).default(0.8),
  /** 0..1 intra-district multi-typology & multi-era facade palette mixing (default 0.8). */
  typologyMixing: z.number().min(0).max(1).default(0.8),
  /** 0..0.38 target cellular pocket parks, neighborhood plazas & interior block void ratio (default 0.18). */
  voidRatio: z.number().min(0).max(0.38).default(0.18),
  /** 24..65m minimum center-to-center spacing enforced between >=18F point towers (default 38m). */
  towerSeparationM: z.number().min(24).max(65).default(38),
});
export type UrbanMorphologySpec = z.infer<typeof UrbanMorphologySpecSchema>;

// ---------------------------------------------------------------------------
// Districts, Landmarks, Locks & Root WorldSpec
// ---------------------------------------------------------------------------

const DistrictSpecBaseSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  center: Vec2TupleSchema,
  radius: z.number().min(40).max(500),
  shape: z.enum(['circle', 'polygon']).default('circle'),
  polygon: z.array(Vec2TupleSchema).min(3).optional(),
  roadPattern: RoadPatternSchema,
  style: DistrictStyleSchema,
  /** Optional canonical Urban Grid archetype ID overriding world-level archetype for this district. */
  archetypeId: z.string().min(1).max(64).optional(),
  density: z.number().min(0.05).max(1).default(0.65),
  minFloors: z.number().int().min(1).max(40).default(2),
  maxFloors: z.number().int().min(1).max(60).default(12),
  greenery: z.number().min(0).max(1).default(0.45),
  targetUseMix: LandUseMixSchema.default({
    commercial: 0.35,
    residential: 0.4,
    civic: 0.1,
    park: 0.15,
  }),
});

export const DistrictSpecSchema = DistrictSpecBaseSchema.refine(
  (d) => d.maxFloors >= d.minFloors,
  { message: 'maxFloors must be >= minFloors', path: ['maxFloors'] },
).refine(
  (d) => d.shape !== 'polygon' || (Array.isArray(d.polygon) && d.polygon.length >= 3),
  { message: 'polygon districts require at least 3 polygon vertices', path: ['polygon'] },
);
export type DistrictSpec = z.infer<typeof DistrictSpecSchema>;

export const DistrictPatchSchema = DistrictSpecBaseSchema.omit({ id: true }).partial();
export type DistrictPatch = z.infer<typeof DistrictPatchSchema>;

export const LandmarkKindSchema = z.enum([
  'plaza',
  'tower',
  'pagoda',
  'museum',
  'bridge_plaza',
  'park_pavilion',
]);
export type LandmarkKind = z.infer<typeof LandmarkKindSchema>;

export const LandmarkSpecSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  kind: LandmarkKindSchema,
  position: Vec2TupleSchema,
  radius: z.number().min(14).max(120).default(34),
  height: z.number().min(6).max(260).optional(),
  districtId: z.string().min(1).max(64).optional(),
});
export type LandmarkSpec = z.infer<typeof LandmarkSpecSchema>;

export const LockScopeSchema = z.enum(['geometry', 'style', 'all']);
export type LockScope = z.infer<typeof LockScopeSchema>;

export const LockTargetKindSchema = z.enum([
  'district',
  'landmark',
  'block',
  'parcel',
  'building',
  'bridge',
]);
export type LockTargetKind = z.infer<typeof LockTargetKindSchema>;

export const EntityLockSchema = z.object({
  entityId: z.string().min(1).max(64),
  kind: LockTargetKindSchema,
  scope: LockScopeSchema.default('all'),
  reason: z.string().max(160).optional(),
});
export type EntityLock = z.infer<typeof EntityLockSchema>;

export const WorldSpecSchema = z.object({
  version: z.literal(WORLD_SPEC_VERSION).default(WORLD_SPEC_VERSION),
  seed: z.number().int().min(1).max(999_999_999).default(5208),
  name: z.string().min(1).max(80),
  size: z.number().min(300).max(1400).default(800),
  geography: GeographySpecSchema,
  ancientStandards: AncientStandardsSpecSchema.optional(),
  roadEngineering: RoadEngineeringSpecSchema.optional(),
  parcelDetail: ParcelDetailSpecSchema.optional(),
  morphology: UrbanMorphologySpecSchema.optional(),
  districts: z.array(DistrictSpecSchema).min(1).max(12),
  landmarks: z.array(LandmarkSpecSchema).max(12).default([]),
  locks: z.array(EntityLockSchema).max(64).default([]),
  atmosphere: AtmosphereSchema.default('day'),
});
export type WorldSpec = z.infer<typeof WorldSpecSchema>;

// ---------------------------------------------------------------------------
// Conversational Semantic Patch Operations (19 Ops Total — V4 adds `set_morphology`)
// ---------------------------------------------------------------------------

export const PatchOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_geography'),
    patch: z.object({
      cityLayoutMode: CityLayoutModeSchema.optional(),
      hilliness: z.number().min(0).max(1).optional(),
      ridgeAngle: z.number().min(-180).max(180).optional(),
      relief: z.number().min(0).max(90).optional(),
      erosionIterations: z.number().int().min(0).max(80).optional(),
      elevatedLoop: ElevatedLoopSpecSchema.partial().optional(),
    }),
  }),
  z.object({
    op: z.literal('set_river'),
    patch: RiverSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_coast'),
    patch: CoastSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_fortifications'),
    patch: FortificationsSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_expressway'),
    patch: ExpresswaySpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_ancient_standards'),
    patch: AncientStandardsSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_road_engineering'),
    patch: RoadEngineeringSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_parcel_detail'),
    patch: ParcelDetailSpecSchema.partial(),
  }),
  z.object({
    op: z.literal('set_morphology'),
    patch: UrbanMorphologySpecSchema.partial(),
  }),
  z.object({
    op: z.literal('add_district'),
    district: DistrictSpecSchema,
  }),
  z.object({
    op: z.literal('update_district'),
    id: z.string().min(1).max(64),
    patch: DistrictPatchSchema,
  }),
  z.object({
    op: z.literal('remove_district'),
    id: z.string().min(1).max(64),
  }),
  z.object({
    op: z.literal('set_atmosphere'),
    atmosphere: AtmosphereSchema,
  }),
  z.object({
    op: z.literal('add_landmark'),
    landmark: LandmarkSpecSchema,
  }),
  z.object({
    op: z.literal('remove_landmark'),
    id: z.string().min(1).max(64),
  }),
  z.object({
    op: z.literal('lock_entity'),
    lock: EntityLockSchema,
  }),
  z.object({
    op: z.literal('unlock_entity'),
    entityId: z.string().min(1).max(64),
  }),
  z.object({
    op: z.literal('set_seed'),
    seed: z.number().int().min(1).max(999_999_999),
  }),
  z.object({
    op: z.literal('rename_world'),
    name: z.string().min(1).max(80),
  }),
]);
export type PatchOp = z.infer<typeof PatchOpSchema>;

export const PatchBatchSchema = z.object({
  ops: z.array(PatchOpSchema).min(1).max(32),
  summary: z.string().max(300).optional(),
});
export type PatchBatch = z.infer<typeof PatchBatchSchema>;

export interface PatchConflict {
  opIndex: number;
  op: PatchOp['op'];
  entityId?: string;
  code: 'ENTITY_LOCKED' | 'NOT_FOUND' | 'DUPLICATE_ID' | 'MIN_DISTRICTS' | 'SCHEMA_INVALID';
  message: string;
}

export interface PatchApplyResult {
  ok: boolean;
  spec: WorldSpec;
  appliedOps: PatchOp[];
  conflicts: PatchConflict[];
}

function findLock(locks: ReadonlyArray<EntityLock>, entityId: string): EntityLock | undefined {
  return locks.find((l) => l.entityId === entityId);
}

/**
 * Pure transactional patch applier with T2/T6 lock conflict checks and atomic rollback.
 */
export function applyPatchOps(spec: WorldSpec, ops: ReadonlyArray<PatchOp>): PatchApplyResult {
  const conflicts: PatchConflict[] = [];
  let draft: WorldSpec = structuredClone(spec);

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    switch (op.op) {
      case 'set_geography': {
        const { elevatedLoop, ...geoRest } = op.patch;
        draft = {
          ...draft,
          geography: {
            ...draft.geography,
            ...geoRest,
            ...(elevatedLoop
              ? {
                  elevatedLoop: {
                    ...(draft.geography.elevatedLoop ?? ElevatedLoopSpecSchema.parse({})),
                    ...elevatedLoop,
                  },
                }
              : {}),
          },
        };
        break;
      }
      case 'set_river':
        draft = {
          ...draft,
          geography: {
            ...draft.geography,
            river: { ...draft.geography.river, ...op.patch },
          },
        };
        break;
      case 'set_coast': {
        const baseCoast = draft.geography.coast ?? CoastSpecSchema.parse({});
        draft = {
          ...draft,
          geography: {
            ...draft.geography,
            coast: { ...baseCoast, ...op.patch },
          },
        };
        break;
      }
      case 'set_fortifications': {
        const baseFort = draft.geography.fortifications ?? FortificationsSpecSchema.parse({});
        draft = {
          ...draft,
          geography: {
            ...draft.geography,
            fortifications: { ...baseFort, ...op.patch },
          },
        };
        break;
      }
      case 'set_expressway': {
        const baseExp = draft.geography.expressway ?? ExpresswaySpecSchema.parse({});
        draft = {
          ...draft,
          geography: {
            ...draft.geography,
            expressway: { ...baseExp, ...op.patch },
          },
        };
        break;
      }
      case 'set_ancient_standards': {
        const base = draft.ancientStandards ?? AncientStandardsSpecSchema.parse({});
        draft = {
          ...draft,
          ancientStandards: { ...base, ...op.patch },
        };
        break;
      }
      case 'set_road_engineering': {
        const base = draft.roadEngineering ?? RoadEngineeringSpecSchema.parse({});
        draft = {
          ...draft,
          roadEngineering: {
            ...base,
            ...op.patch,
            ...(op.patch.filletRadiiByTier
              ? {
                  filletRadiiByTier: {
                    ...(base.filletRadiiByTier ?? {}),
                    ...op.patch.filletRadiiByTier,
                  },
                }
              : {}),
          },
        };
        break;
      }
      case 'set_parcel_detail': {
        const base = draft.parcelDetail ?? ParcelDetailSpecSchema.parse({});
        draft = {
          ...draft,
          parcelDetail: { ...base, ...op.patch },
        };
        break;
      }
      case 'set_morphology': {
        const base = draft.morphology ?? UrbanMorphologySpecSchema.parse({});
        draft = {
          ...draft,
          morphology: { ...base, ...op.patch },
        };
        break;
      }
      case 'add_district':
        if (draft.districts.some((d) => d.id === op.district.id)) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.district.id,
            code: 'DUPLICATE_ID',
            message: `District "${op.district.id}" already exists`,
          });
          break;
        }
        draft = { ...draft, districts: [...draft.districts, op.district] };
        break;
      case 'update_district': {
        const idx = draft.districts.findIndex((d) => d.id === op.id);
        if (idx < 0) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'NOT_FOUND',
            message: `District "${op.id}" not found`,
          });
          break;
        }
        const lock = findLock(draft.locks, op.id);
        if (lock) {
          const touchingGeo =
            op.patch.center !== undefined ||
            op.patch.radius !== undefined ||
            op.patch.shape !== undefined ||
            op.patch.polygon !== undefined ||
            op.patch.roadPattern !== undefined;
          const touchingStyle =
            op.patch.style !== undefined ||
            op.patch.density !== undefined ||
            op.patch.minFloors !== undefined ||
            op.patch.maxFloors !== undefined ||
            op.patch.greenery !== undefined ||
            op.patch.targetUseMix !== undefined;
          if (
            lock.scope === 'all' ||
            (lock.scope === 'geometry' && touchingGeo) ||
            (lock.scope === 'style' && touchingStyle)
          ) {
            conflicts.push({
              opIndex: i,
              op: op.op,
              entityId: op.id,
              code: 'ENTITY_LOCKED',
              message: `District "${op.id}" is locked (scope=${lock.scope})${lock.reason ? `: ${lock.reason}` : ''}`,
            });
            break;
          }
        }
        const merged = { ...draft.districts[idx], ...op.patch };
        const nextDistricts = draft.districts.slice();
        nextDistricts[idx] = merged;
        draft = { ...draft, districts: nextDistricts };
        break;
      }
      case 'remove_district': {
        if (!draft.districts.some((d) => d.id === op.id)) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'NOT_FOUND',
            message: `District "${op.id}" not found`,
          });
          break;
        }
        const lock = findLock(draft.locks, op.id);
        if (lock) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'ENTITY_LOCKED',
            message: `Cannot remove locked district "${op.id}"`,
          });
          break;
        }
        if (draft.districts.length <= 1) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'MIN_DISTRICTS',
            message: 'World must keep at least 1 district',
          });
          break;
        }
        draft = { ...draft, districts: draft.districts.filter((d) => d.id !== op.id) };
        break;
      }
      case 'set_atmosphere':
        draft = { ...draft, atmosphere: op.atmosphere };
        break;
      case 'add_landmark':
        if (draft.landmarks.some((l) => l.id === op.landmark.id)) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.landmark.id,
            code: 'DUPLICATE_ID',
            message: `Landmark "${op.landmark.id}" already exists`,
          });
          break;
        }
        draft = { ...draft, landmarks: [...draft.landmarks, op.landmark] };
        break;
      case 'remove_landmark': {
        if (!draft.landmarks.some((l) => l.id === op.id)) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'NOT_FOUND',
            message: `Landmark "${op.id}" not found`,
          });
          break;
        }
        const lock = findLock(draft.locks, op.id);
        if (lock) {
          conflicts.push({
            opIndex: i,
            op: op.op,
            entityId: op.id,
            code: 'ENTITY_LOCKED',
            message: `Cannot remove locked landmark "${op.id}"`,
          });
          break;
        }
        draft = { ...draft, landmarks: draft.landmarks.filter((l) => l.id !== op.id) };
        break;
      }
      case 'lock_entity': {
        const filtered = draft.locks.filter((l) => l.entityId !== op.lock.entityId);
        draft = { ...draft, locks: [...filtered, op.lock] };
        break;
      }
      case 'unlock_entity':
        draft = {
          ...draft,
          locks: draft.locks.filter((l) => l.entityId !== op.entityId),
        };
        break;
      case 'set_seed':
        draft = { ...draft, seed: op.seed };
        break;
      case 'rename_world':
        draft = { ...draft, name: op.name };
        break;
    }
  }

  if (conflicts.length > 0) {
    return { ok: false, spec, appliedOps: [], conflicts };
  }

  const parsed = WorldSpecSchema.safeParse(draft);
  if (!parsed.success) {
    return {
      ok: false,
      spec,
      appliedOps: [],
      conflicts: parsed.error.issues.map((issue) => ({
        opIndex: 0,
        op: ops[0]?.op ?? 'set_seed',
        code: 'SCHEMA_INVALID',
        message: `${issue.path.join('.')}: ${issue.message}`,
      })),
    };
  }

  return { ok: true, spec: parsed.data, appliedOps: [...ops], conflicts: [] };
}

// ---------------------------------------------------------------------------
// Display Labels
// ---------------------------------------------------------------------------

export const DISTRICT_STYLE_LABELS: Record<DistrictStyle, string> = {
  cbd: '现代商务区 (CBD)',
  old_town: '传统老城坊巷',
  courtyard: '中式合院住区',
  waterfront_park: '滨水生态公园',
  residential_hill: '坡地台地住宅',
  ancient_imperial: '皇城礼制中轴',
  ancient_canal: '江南水巷古坊',
  coastal_cbd: '滨海摩天商务区',
  coastal_marina: '游艇港湾新城',
  coastal_resort: '海滨度假台地',
};

export const ROAD_PATTERN_LABELS: Record<RoadPattern, string> = {
  grid: '方格路网',
  organic: '有机山地路网',
  radial: '放射环路',
  waterfront: '滨水顺岸路网',
};

export const ATMOSPHERE_LABELS: Record<Atmosphere, string> = {
  day: '晴朗正午',
  golden: '金色黄昏',
  night: '璀璨夜景',
};

export const ANCIENT_DYNASTY_LABELS: Record<AncientDynasty, string> = {
  song_yingzao: '宋《营造法式》',
  ming_qing: '明清《工程做法》',
};

// ---------------------------------------------------------------------------
// Flagship & Curated Presets (All schema-validated at load time)
// ---------------------------------------------------------------------------

export const WORLD_PRESETS = {
  modern_coastal_city: WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed: 5208,
    name: '芝加哥卢普区 · 滨水城',
    size: 800,
    atmosphere: 'day',
    geography: {
      cityLayoutMode: 'chicago_loop',
      hilliness: 0.08,
      ridgeAngle: 0,
      relief: 2.4,
      erosionIterations: 8,
      river: {
        enabled: true,
        width: 44,
        meander: 0.05,
        angle: 90,
        offset: -82,
        bridges: 13,
        branchMode: 'chicago_y',
      },
      coast: {
        enabled: true,
        side: 'east',
        shorelineOffset: 262,
        coveDepth: 14,
        beachWidth: 16,
        hasSeawall: true,
        hasMarina: true,
      },
      expressway: {
        enabled: false,
        style: 'coastal_viaduct',
        lanes: 4,
        elevated: false,
      },
      elevatedLoop: {
        enabled: true,
        clearanceY: 5.8,
      },
    },
    roadEngineering: {
      filletScale: 0.88,
      roundaboutEnabled: false,
      roundaboutRadius: 16,
      expresswayRamps: false,
      maxRoadGrade: 0.06,
      roadGradingCutFill: true,
      crosswalkSetback: 1.8,
      bikeLaneEnabled: true,
    },
    parcelDetail: {
      hardscapeCoverage: 0.96,
      parkingEnabled: true,
      drivewayEnabled: true,
      courtyardMode: 'auto',
      fencingEnabled: false,
    },
    morphology: {
      archetypeId: 'manhattan_avenues',
      parcelGrainDiversity: 0.82,
      skylineContrast: 0.92,
      typologyMixing: 0.9,
      voidRatio: 0.14,
      towerSeparationM: 42,
    },
    districts: [
      {
        id: 'd_coastal_cbd',
        name: '卢普核心区 · The Loop',
        center: [10, 56],
        radius: 175,
        shape: 'polygon',
        polygon: [
          [-168, -82],
          [154, -82],
          [154, 186],
          [-168, 186],
        ],
        roadPattern: 'grid',
        style: 'coastal_cbd',
        archetypeId: 'manhattan_avenues',
        density: 0.92,
        minFloors: 6,
        maxFloors: 52,
        greenery: 0.25,
        targetUseMix: { commercial: 0.68, residential: 0.14, civic: 0.1, park: 0.08 },
      },
      {
        id: 'd_marina_promenade',
        name: '北河滨金融区 · River North',
        center: [40, -230],
        radius: 210,
        shape: 'polygon',
        polygon: [
          [-256, -400],
          [400, -400],
          [400, -82],
          [-168, -82],
        ],
        roadPattern: 'grid',
        style: 'coastal_marina',
        archetypeId: 'vancouver_false_creek',
        density: 0.88,
        minFloors: 5,
        maxFloors: 34,
        greenery: 0.34,
        targetUseMix: { commercial: 0.52, residential: 0.3, civic: 0.08, park: 0.1 },
      },
      {
        id: 'd_bay_resort',
        name: '密歇根大道南段 · South Michigan',
        center: [12, 285],
        radius: 165,
        shape: 'polygon',
        polygon: [
          [-168, 186],
          [154, 186],
          [154, 400],
          [-168, 400],
        ],
        roadPattern: 'grid',
        style: 'coastal_resort',
        archetypeId: 'barcelona_eixample',
        density: 0.86,
        minFloors: 6,
        maxFloors: 26,
        greenery: 0.34,
        targetUseMix: { commercial: 0.44, residential: 0.38, civic: 0.08, park: 0.1 },
      },
      {
        id: 'd_north_hills',
        name: '西环路仓艺区 · West Loop',
        center: [-285, 25],
        radius: 220,
        shape: 'polygon',
        polygon: [
          [-400, -400],
          [-256, -400],
          [-168, -82],
          [-168, 400],
          [-400, 400],
        ],
        roadPattern: 'grid',
        style: 'residential_hill',
        archetypeId: 'barcelona_eixample',
        density: 0.84,
        minFloors: 4,
        maxFloors: 12,
        greenery: 0.36,
        targetUseMix: { commercial: 0.38, residential: 0.44, civic: 0.08, park: 0.1 },
      },
      {
        id: 'd_bay_park',
        name: '千禧与格兰特湖滨公园',
        center: [199, 120],
        radius: 170,
        shape: 'polygon',
        polygon: [
          [154, -82],
          [400, -82],
          [400, 400],
          [154, 400],
        ],
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        archetypeId: 'savannah_wards',
        density: 0.18,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.94,
        targetUseMix: { commercial: 0.05, residential: 0.02, civic: 0.18, park: 0.75 },
      },
    ],
    landmarks: [
      {
        id: 'lm_bay_spire',
        name: '威利斯捆束筒大厦',
        kind: 'tower',
        position: [-94, 146],
        radius: 36,
        height: 192,
        districtId: 'd_coastal_cbd',
      },
      {
        id: 'lm_ocean_museum',
        name: '千禧湖滨艺术亭',
        kind: 'museum',
        position: [199, -8],
        radius: 34,
        height: 18,
        districtId: 'd_bay_park',
      },
      {
        id: 'lm_harbor_plaza',
        name: '卢普市民中心广场',
        kind: 'plaza',
        position: [57, 66],
        radius: 32,
        districtId: 'd_coastal_cbd',
      },
    ],
    locks: [
      {
        entityId: 'lm_harbor_plaza',
        kind: 'landmark',
        scope: 'all',
        reason: '保留卢普区市民广场核心',
      },
    ],
  }),

  chinese_ancient_city: WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed: 6180,
    name: '中式古城',
    size: 800,
    atmosphere: 'golden',
    geography: {
      hilliness: 0.44,
      ridgeAngle: -16,
      relief: 34,
      erosionIterations: 24,
      river: {
        enabled: true,
        width: 20,
        meander: 0.44,
        angle: 82,
        offset: 88,
        bridges: 3,
      },
      fortifications: {
        enabled: true,
        wallRadiusX: 246,
        wallRadiusZ: 246,
        wallHeight: 12.5,
        wallWidth: 10.5,
        moatWidth: 22,
        gates: ['north', 'south', 'east', 'west'],
      },
    },
    ancientStandards: {
      enabled: true,
      dynasty: 'song_yingzao',
      imperialCaiGrade: 1,
      residentialCaiGrade: 6,
      juzheStrength: 0.78,
      dougongEnabled: true,
      xumizuoEnabled: true,
      barbicanEnabled: true,
      barbicanShape: 'square',
      strictSouthFacing: true,
      lifangWallEnabled: true,
    },
    roadEngineering: {
      filletScale: 0.8,
      roundaboutEnabled: false,
      roundaboutRadius: 16,
      expresswayRamps: false,
      maxRoadGrade: 0.08,
      roadGradingCutFill: true,
      crosswalkSetback: 1.5,
      bikeLaneEnabled: false,
    },
    parcelDetail: {
      hardscapeCoverage: 0.86,
      parkingEnabled: false,
      drivewayEnabled: false,
      courtyardMode: 'authentic_siheyuan',
      fencingEnabled: true,
    },
    morphology: {
      archetypeId: 'beijing_hutong_siheyuan',
      parcelGrainDiversity: 0.78,
      skylineContrast: 0.78,
      typologyMixing: 0.86,
      voidRatio: 0.16,
      towerSeparationM: 38,
    },
    districts: [
      {
        id: 'd_imperial_axis',
        name: '皇城礼制中轴',
        center: [0, -104],
        radius: 150,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'ancient_imperial',
        archetypeId: 'changan_lifang',
        density: 0.84,
        minFloors: 1,
        maxFloors: 4,
        greenery: 0.48,
        targetUseMix: { commercial: 0.24, residential: 0.4, civic: 0.26, park: 0.1 },
      },
      {
        id: 'd_west_siheyuan',
        name: '西市合院坊',
        center: [-142, -30],
        radius: 160,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'old_town',
        archetypeId: 'beijing_hutong_siheyuan',
        density: 0.86,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.46,
        targetUseMix: { commercial: 0.34, residential: 0.5, civic: 0.08, park: 0.08 },
      },
      {
        id: 'd_east_hutong',
        name: '东城胡同坊',
        center: [142, -34],
        radius: 160,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'old_town',
        archetypeId: 'beijing_hutong_siheyuan',
        density: 0.84,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.48,
        targetUseMix: { commercial: 0.3, residential: 0.54, civic: 0.08, park: 0.08 },
      },
      {
        id: 'd_south_canal',
        name: '南岸水巷坊',
        center: [8, 122],
        radius: 175,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'ancient_canal',
        archetypeId: 'suzhou_water_grid',
        density: 0.82,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.62,
        targetUseMix: { commercial: 0.36, residential: 0.46, civic: 0.08, park: 0.1 },
      },
      {
        id: 'd_outer_hills',
        name: '城外青峰林苑',
        center: [-325, -325],
        radius: 140,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'waterfront_park',
        density: 0.14,
        minFloors: 1,
        maxFloors: 2,
        greenery: 0.92,
        targetUseMix: { commercial: 0.05, residential: 0.05, civic: 0.1, park: 0.8 },
      },
    ],
    landmarks: [
      {
        id: 'lm_grand_pagoda',
        name: '大雁慈恩塔',
        kind: 'pagoda',
        position: [0, -124],
        radius: 34,
        height: 54,
        districtId: 'd_imperial_axis',
      },
      {
        id: 'lm_drum_tower',
        name: '中轴鼓楼',
        kind: 'museum',
        position: [0, -16],
        radius: 32,
        height: 28,
        districtId: 'd_imperial_axis',
      },
      {
        id: 'lm_imperial_plaza',
        name: '朱雀礼仪广场',
        kind: 'plaza',
        position: [0, 48],
        radius: 32,
        districtId: 'd_south_canal',
      },
    ],
    locks: [
      {
        entityId: 'lm_grand_pagoda',
        kind: 'landmark',
        scope: 'all',
        reason: '保护古城中轴地标古塔',
      },
    ],
  }),

  binjiang_mountain_city: WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed: 4201,
    name: '滨江山城',
    size: 700,
    atmosphere: 'day',
    geography: {
      hilliness: 0.62,
      ridgeAngle: 22,
      relief: 38,
      erosionIterations: 24,
      river: {
        enabled: true,
        width: 48,
        meander: 0.42,
        angle: 8,
        offset: -10,
        bridges: 2,
      },
    },
    roadEngineering: {
      filletScale: 1.0,
      roundaboutEnabled: false,
      roundaboutRadius: 16,
      expresswayRamps: false,
      maxRoadGrade: 0.08,
      roadGradingCutFill: true,
      crosswalkSetback: 1.8,
      bikeLaneEnabled: false,
    },
    parcelDetail: {
      hardscapeCoverage: 0.72,
      parkingEnabled: true,
      drivewayEnabled: true,
      courtyardMode: 'auto',
      fencingEnabled: true,
    },
    morphology: {
      archetypeId: 'shanghai_lujiazui_hybrid',
      parcelGrainDiversity: 0.78,
      skylineContrast: 0.84,
      typologyMixing: 0.84,
      voidRatio: 0.16,
      towerSeparationM: 38,
    },
    districts: [
      {
        id: 'd_cbd_west',
        name: '西岸中央商务区',
        center: [-165, -45],
        radius: 175,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'cbd',
        archetypeId: 'manhattan_avenues',
        density: 0.84,
        minFloors: 3,
        maxFloors: 28,
        greenery: 0.36,
        targetUseMix: { commercial: 0.58, residential: 0.2, civic: 0.1, park: 0.12 },
      },
      {
        id: 'd_old_town_east',
        name: '东岸山地老城',
        center: [175, -50],
        radius: 185,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'old_town',
        density: 0.85,
        minFloors: 2,
        maxFloors: 5,
        greenery: 0.56,
        targetUseMix: { commercial: 0.28, residential: 0.52, civic: 0.08, park: 0.12 },
      },
      {
        id: 'd_waterfront',
        name: '滨江文化公园带',
        center: [5, 10],
        radius: 130,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.22,
        minFloors: 1,
        maxFloors: 4,
        greenery: 0.86,
        targetUseMix: { commercial: 0.15, residential: 0.05, civic: 0.2, park: 0.6 },
      },
      {
        id: 'd_south_courtyard',
        name: '南岸合院住区',
        center: [-115, 180],
        radius: 165,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'courtyard',
        density: 0.78,
        minFloors: 4,
        maxFloors: 9,
        greenery: 0.58,
        targetUseMix: { commercial: 0.18, residential: 0.62, civic: 0.05, park: 0.15 },
      },
    ],
    landmarks: [
      {
        id: 'lm_river_plaza',
        name: '江畔中心广场',
        kind: 'plaza',
        position: [-78, 8],
        radius: 34,
        districtId: 'd_cbd_west',
      },
      {
        id: 'lm_east_pagoda',
        name: '望江古塔',
        kind: 'pagoda',
        position: [195, -85],
        radius: 26,
        height: 44,
        districtId: 'd_old_town_east',
      },
    ],
    locks: [
      {
        entityId: 'lm_river_plaza',
        kind: 'landmark',
        scope: 'all',
        reason: '保留滨江公共核心广场',
      },
    ],
  }),

  valley_ancient_town: WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed: 7319,
    name: '山谷古镇',
    size: 650,
    atmosphere: 'day',
    geography: {
      hilliness: 0.78,
      ridgeAngle: -18,
      relief: 48,
      erosionIterations: 26,
      river: {
        enabled: true,
        width: 28,
        meander: 0.65,
        angle: -14,
        offset: 12,
        bridges: 3,
      },
    },
    ancientStandards: {
      enabled: true,
      dynasty: 'song_yingzao',
      imperialCaiGrade: 3,
      residentialCaiGrade: 7,
      juzheStrength: 0.72,
      dougongEnabled: true,
      xumizuoEnabled: false,
      barbicanEnabled: false,
      barbicanShape: 'square',
      strictSouthFacing: false,
      lifangWallEnabled: false,
    },
    districts: [
      {
        id: 'd_ancient_core',
        name: '溪畔古镇核心',
        center: [-90, -10],
        radius: 175,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'old_town',
        density: 0.86,
        minFloors: 2,
        maxFloors: 4,
        greenery: 0.54,
        targetUseMix: { commercial: 0.35, residential: 0.48, civic: 0.07, park: 0.1 },
      },
      {
        id: 'd_north_hill_terraces',
        name: '北坡台地民居',
        center: [120, -135],
        radius: 170,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'residential_hill',
        density: 0.78,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.72,
        targetUseMix: { commercial: 0.1, residential: 0.7, civic: 0.05, park: 0.15 },
      },
      {
        id: 'd_creek_greenbelt',
        name: '水岸竹林长廊',
        center: [20, 45],
        radius: 115,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.18,
        minFloors: 1,
        maxFloors: 2,
        greenery: 0.9,
        targetUseMix: { commercial: 0.1, residential: 0.05, civic: 0.15, park: 0.7 },
      },
      {
        id: 'd_south_craft',
        name: '南坊合院手作街',
        center: [135, 130],
        radius: 155,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'courtyard',
        density: 0.78,
        minFloors: 2,
        maxFloors: 4,
        greenery: 0.58,
        targetUseMix: { commercial: 0.3, residential: 0.5, civic: 0.08, park: 0.12 },
      },
    ],
    landmarks: [
      {
        id: 'lm_market_square',
        name: '古戏台集市广场',
        kind: 'plaza',
        position: [-58, -15],
        radius: 30,
        districtId: 'd_ancient_core',
      },
      {
        id: 'lm_ridge_pagoda',
        name: '青峰文昌塔',
        kind: 'pagoda',
        position: [148, -148],
        radius: 24,
        height: 40,
        districtId: 'd_north_hill_terraces',
      },
    ],
    locks: [],
  }),

  coastal_future_city: WorldSpecSchema.parse({
    version: WORLD_SPEC_VERSION,
    seed: 9024,
    name: '滨海未来城',
    size: 800,
    atmosphere: 'night',
    geography: {
      hilliness: 0.28,
      ridgeAngle: 52,
      relief: 18,
      erosionIterations: 18,
      river: {
        enabled: true,
        width: 76,
        meander: 0.3,
        angle: 68,
        offset: 115,
        bridges: 2,
      },
      expressway: {
        enabled: true,
        style: 'ring_highway',
        lanes: 4,
        elevated: true,
      },
    },
    roadEngineering: {
      filletScale: 1.1,
      roundaboutEnabled: true,
      roundaboutRadius: 20,
      expresswayRamps: true,
      maxRoadGrade: 0.07,
      roadGradingCutFill: true,
      crosswalkSetback: 2.0,
      bikeLaneEnabled: true,
    },
    parcelDetail: {
      hardscapeCoverage: 0.85,
      parkingEnabled: true,
      drivewayEnabled: true,
      courtyardMode: 'auto',
      fencingEnabled: true,
    },
    morphology: {
      archetypeId: 'shanghai_lujiazui_hybrid',
      parcelGrainDiversity: 0.8,
      skylineContrast: 0.86,
      typologyMixing: 0.86,
      voidRatio: 0.18,
      towerSeparationM: 40,
    },
    districts: [
      {
        id: 'd_skyline_core',
        name: '湾区摩天核',
        center: [-75, -80],
        radius: 205,
        shape: 'circle',
        roadPattern: 'radial',
        style: 'coastal_cbd',
        archetypeId: 'vancouver_false_creek',
        density: 0.85,
        minFloors: 3,
        maxFloors: 36,
        greenery: 0.38,
        targetUseMix: { commercial: 0.58, residential: 0.2, civic: 0.1, park: 0.12 },
      },
      {
        id: 'd_innovation_court',
        name: '科创中庭园',
        center: [170, -105],
        radius: 180,
        shape: 'circle',
        roadPattern: 'grid',
        style: 'courtyard',
        density: 0.78,
        minFloors: 5,
        maxFloors: 12,
        greenery: 0.56,
        targetUseMix: { commercial: 0.4, residential: 0.38, civic: 0.08, park: 0.14 },
      },
      {
        id: 'd_baywalk',
        name: '星光滨海步道',
        center: [25, 105],
        radius: 165,
        shape: 'circle',
        roadPattern: 'waterfront',
        style: 'waterfront_park',
        density: 0.2,
        minFloors: 1,
        maxFloors: 4,
        greenery: 0.88,
        targetUseMix: { commercial: 0.15, residential: 0.05, civic: 0.2, park: 0.6 },
      },
      {
        id: 'd_south_hills',
        name: '南湾观海住区',
        center: [-140, 225],
        radius: 165,
        shape: 'circle',
        roadPattern: 'organic',
        style: 'coastal_resort',
        density: 0.74,
        minFloors: 3,
        maxFloors: 8,
        greenery: 0.68,
        targetUseMix: { commercial: 0.14, residential: 0.66, civic: 0.05, park: 0.15 },
      },
    ],
    landmarks: [
      {
        id: 'lm_future_spire',
        name: '海湾地标塔',
        kind: 'tower',
        position: [-75, -80],
        radius: 36,
        height: 140,
        districtId: 'd_skyline_core',
      },
      {
        id: 'lm_bay_museum',
        name: '海湾艺术馆',
        kind: 'museum',
        position: [35, 42],
        radius: 38,
        height: 22,
        districtId: 'd_baywalk',
      },
    ],
    locks: [
      {
        entityId: 'lm_future_spire',
        kind: 'landmark',
        scope: 'geometry',
        reason: '保持湾区中轴地标位置',
      },
    ],
  }),
} as const;

export type WorldPresetId = keyof typeof WORLD_PRESETS;
export const DEFAULT_WORLD_SPEC: WorldSpec = WORLD_PRESETS.modern_coastal_city;
export const WORLD_PRESET_LIST: Array<{ id: WorldPresetId; spec: WorldSpec }> = (
  Object.keys(WORLD_PRESETS) as WorldPresetId[]
).map((id) => ({ id, spec: WORLD_PRESETS[id] }));
