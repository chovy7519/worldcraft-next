/**
 * Machine-readable JSON Schema and contract catalog for `worldcraft schema` (V4).
 * Enables any AI agent to self-discover WorldSpec (with V3 Yingzao Fashi, CS2 Road Engineering,
 * Parcel Detail, and V4 Urban Grids Morphology), all 19 PatchOp types, all 17 strict audit codes,
 * all 12 Busquets archetypes, all BuildingTypology & FacadeStyle enums, and exit codes.
 */
import { GRID_ARCHETYPE_IDS, GRID_ARCHETYPE_LIST } from '../core/data/gridArchetypes';
import {
  ANCIENT_DYNASTY_LABELS,
  ATMOSPHERE_LABELS,
  AncientDynastySchema,
  AtmosphereSchema,
  BarbicanShapeSchema,
  CardinalGateSchema,
  CityLayoutModeSchema,
  CoastSideSchema,
  CourtyardModeSchema,
  DISTRICT_STYLE_LABELS,
  DistrictStyleSchema,
  ExpresswayStyleSchema,
  LandmarkKindSchema,
  LockScopeSchema,
  LockTargetKindSchema,
  ROAD_PATTERN_LABELS,
  RiverBranchModeSchema,
  RoadPatternSchema,
  WORLD_PRESET_LIST,
  WORLD_SPEC_VERSION,
} from '../core/schema/worldSpec';

export type SchemaTarget = 'spec' | 'patch' | 'audit' | 'all';

export const BUILDING_TYPOLOGY_VALUES = [
  'podium_tower',
  'courtyard_block',
  'pitched_old_town',
  'midrise_slab',
  'hillside_villa',
  'civic_landmark',
  'pagoda',
  'siheyuan_compound',
  'imperial_hall',
  'coastal_skyscraper',
  'oceanfront_terrace',
  'slender_point_tower',
  'perimeter_courtyard',
  'qilou_shophouse',
  'civic_pavilion',
  'mansion_multi_court',
  'chicago_school_block',
  'art_deco_setback',
  'miesian_plaza_tower',
  'bundled_tube_supertall',
] as const;

export const FACADE_STYLE_VALUES = [
  'glass_curtain',
  'stone_modern',
  'plaster_timber',
  'brick_courtyard',
  'warm_stucco',
  'civic_stone',
  'coastal_glass',
  'coastal_white_concrete',
  'ancient_grey_brick',
  'ancient_vermilion_wood',
  'fortress_stone',
  'bronze_curtain',
  'terracotta_brick',
  'suzhou_white_plaster',
  'warm_limestone',
  'miesian_dark_steel',
  'chicago_terracotta',
  'art_deco_limestone',
] as const;

export const ROAD_TIER_VALUES = [
  'expressway',
  'elevated_rail',
  'ramp',
  'avenue',
  'arterial',
  'collector',
  'local',
  'alley',
  'waterfront',
] as const;

export const SKYLINE_TIER_VALUES = [
  'landmark_tower',
  'avenue_midrise',
  'streetwall',
  'low_civic',
  'mansion',
  'shophouse',
  'courtyard',
] as const;

const VEC2_SCHEMA = {
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
  description: '[x, z] coordinates in meters relative to world origin (0, 0). +X=East, -X=West, -Z=North, +Z=South.',
};

const LAND_USE_MIX_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    commercial: { type: 'number', minimum: 0, maximum: 1 },
    residential: { type: 'number', minimum: 0, maximum: 1 },
    civic: { type: 'number', minimum: 0, maximum: 1 },
    park: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['commercial', 'residential', 'civic', 'park'],
};

const RIVER_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    enabled: { type: 'boolean', default: true },
    width: { type: 'number', minimum: 10, maximum: 140, default: 44, description: 'Channel width in meters' },
    meander: { type: 'number', minimum: 0, maximum: 1, default: 0.45, description: 'Sinuosity amplitude 0..1' },
    angle: { type: 'number', minimum: -180, maximum: 180, default: 10, description: 'Flow axis angle in degrees (0=N-S, 90=E-W)' },
    offset: { type: 'number', minimum: -280, maximum: 280, default: 0, description: 'Lateral offset from world center in meters' },
    bridges: { type: 'integer', minimum: 0, maximum: 14, default: 2, description: 'Number of grade-separated river bridges (up to 14 for Chicago bascule river canyons)' },
    branchMode: {
      type: 'string',
      enum: RiverBranchModeSchema.options,
      description: 'Optional river branch topology: single (default) or chicago_y (Main/South/North Y-confluence at Wolf Point)',
    },
  },
};

const COAST_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    enabled: { type: 'boolean', default: false },
    side: { type: 'string', enum: CoastSideSchema.options, default: 'bay' },
    shorelineOffset: { type: 'number', minimum: -150, maximum: 360, default: 155 },
    coveDepth: { type: 'number', minimum: 0, maximum: 160, default: 60 },
    beachWidth: { type: 'number', minimum: 0, maximum: 60, default: 22 },
    hasSeawall: { type: 'boolean', default: true },
    hasMarina: { type: 'boolean', default: true },
  },
};

const FORTIFICATIONS_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    enabled: { type: 'boolean', default: false },
    wallRadiusX: { type: 'number', minimum: 100, maximum: 360, default: 248 },
    wallRadiusZ: { type: 'number', minimum: 100, maximum: 360, default: 248 },
    wallHeight: { type: 'number', minimum: 6, maximum: 22, default: 12.5 },
    wallWidth: { type: 'number', minimum: 5, maximum: 18, default: 10.5 },
    moatWidth: { type: 'number', minimum: 0, maximum: 40, default: 22 },
    gates: {
      type: 'array',
      items: { type: 'string', enum: CardinalGateSchema.options },
      minItems: 1,
      maxItems: 4,
      default: ['north', 'south', 'east', 'west'],
    },
  },
};

const EXPRESSWAY_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    enabled: { type: 'boolean', default: false },
    style: { type: 'string', enum: ExpresswayStyleSchema.options, default: 'coastal_viaduct' },
    lanes: { type: 'integer', minimum: 2, maximum: 8, default: 4 },
    elevated: { type: 'boolean', default: true },
  },
};

const ELEVATED_LOOP_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'Chicago-style closed elevated steel "L" rail viaduct loop over core downtown streets with CTA stations.',
  properties: {
    enabled: { type: 'boolean', default: false },
    clearanceY: { type: 'number', minimum: 4.2, maximum: 12, default: 5.8, description: 'Clearance height above street deck in meters' },
  },
};

const ANCIENT_STANDARDS_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'Song 《营造法式》 / Ming-Qing 《工程做法》 classical architecture & fortification standards.',
  properties: {
    enabled: { type: 'boolean', default: true },
    dynasty: { type: 'string', enum: AncientDynastySchema.options, default: 'song_yingzao' },
    imperialCaiGrade: { type: 'integer', enum: [1, 2, 3], default: 1, description: 'Cai grade (1..3) for imperial halls, drum towers, and gatehouses' },
    residentialCaiGrade: { type: 'integer', enum: [5, 6, 7, 8], default: 6, description: 'Cai grade (5..8) for Siheyuan courtyards and residential houses' },
    juzheStrength: { type: 'number', minimum: 0, maximum: 1, default: 0.75, description: 'Concave Juzhe / Jujia roof curvature intensity' },
    dougongEnabled: { type: 'boolean', default: true },
    xumizuoEnabled: { type: 'boolean', default: true },
    barbicanEnabled: { type: 'boolean', default: true },
    barbicanShape: { type: 'string', enum: BarbicanShapeSchema.options, default: 'square' },
    strictSouthFacing: { type: 'boolean', default: true, description: 'Enforce 坐北朝南 orientation (>= 85% classical compounds)' },
    lifangWallEnabled: { type: 'boolean', default: true, description: 'Generate 里坊 ward perimeter walls and 坊门 gates' },
  },
};

const FILLET_RADII_BY_TIER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    avenue: { type: 'number', minimum: 4, maximum: 20, description: 'Default 12.0 m' },
    arterial: { type: 'number', minimum: 4, maximum: 18, description: 'Default 10.5 m' },
    collector: { type: 'number', minimum: 3, maximum: 14, description: 'Default 7.8 m' },
    local: { type: 'number', minimum: 2, maximum: 10, description: 'Default 5.0 m' },
    alley: { type: 'number', minimum: 1.5, maximum: 6, description: 'Default 2.6 m' },
    waterfront: { type: 'number', minimum: 2.5, maximum: 12, description: 'Default 6.5 m' },
  },
};

const ROAD_ENGINEERING_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'CS2 municipal road engineering: tangent-arc curb fillets, roundabouts, expressway ramps, terrain grading.',
  properties: {
    filletScale: { type: 'number', minimum: 0.6, maximum: 1.4, default: 1.0 },
    filletRadiiByTier: FILLET_RADII_BY_TIER_SCHEMA,
    roundaboutEnabled: { type: 'boolean', default: true },
    roundaboutRadius: { type: 'number', minimum: 14, maximum: 32, default: 18 },
    expresswayRamps: { type: 'boolean', default: true },
    maxRoadGrade: { type: 'number', minimum: 0.04, maximum: 0.12, default: 0.07 },
    roadGradingCutFill: { type: 'boolean', default: true },
    crosswalkSetback: { type: 'number', minimum: 1.0, maximum: 4.5, default: 1.8 },
    bikeLaneEnabled: { type: 'boolean', default: true },
  },
};

const PARCEL_DETAIL_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'Modern parcel hardscape aprons, driveways, surface parking bays, and Siheyuan courtyard mode.',
  properties: {
    hardscapeCoverage: { type: 'number', minimum: 0, maximum: 1, default: 0.78 },
    parkingEnabled: { type: 'boolean', default: true },
    drivewayEnabled: { type: 'boolean', default: true },
    courtyardMode: { type: 'string', enum: CourtyardModeSchema.options, default: 'auto' },
    fencingEnabled: { type: 'boolean', default: true },
  },
};

const URBAN_MORPHOLOGY_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'V4 Urban Grids morphological controls grounded in Joan Busquets & Dingliang Yang (2019).',
  properties: {
    archetypeId: {
      type: 'string',
      enum: [...GRID_ARCHETYPE_IDS],
      description: 'Reference canonical Busquets grid archetype ID (see `worldcraft archetypes`)',
    },
    parcelGrainDiversity: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      default: 0.75,
      description: 'Asymmetric lot splitting, narrow infill & corner consolidation intensity',
    },
    skylineContrast: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      default: 0.8,
      description: 'Multimodal height contrast (streetwall vs. avenue mid-rise vs. sparse landmark towers)',
    },
    typologyMixing: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      default: 0.8,
      description: 'Intra-district multi-typology & multi-era facade palette mixing intensity',
    },
    voidRatio: {
      type: 'number',
      minimum: 0,
      maximum: 0.38,
      default: 0.18,
      description: 'Target Savannah cellular pocket squares, plazas & interior block void ratio',
    },
    towerSeparationM: {
      type: 'number',
      minimum: 24,
      maximum: 65,
      default: 38,
      description: 'Minimum center-to-center spacing (m) enforced between >= 18F point towers',
    },
  },
};

const DISTRICT_FIELDS = {
  name: { type: 'string', minLength: 1, maxLength: 64 },
  center: VEC2_SCHEMA,
  radius: { type: 'number', minimum: 40, maximum: 500 },
  shape: { type: 'string', enum: ['circle', 'polygon'], default: 'circle' },
  polygon: {
    type: 'array',
    items: VEC2_SCHEMA,
    minItems: 3,
    description: 'Required when shape === "polygon"',
  },
  roadPattern: { type: 'string', enum: RoadPatternSchema.options },
  style: { type: 'string', enum: DistrictStyleSchema.options },
  archetypeId: {
    type: 'string',
    enum: [...GRID_ARCHETYPE_IDS],
    description: 'Optional per-district Busquets Urban Grid archetype override',
  },
  density: { type: 'number', minimum: 0.05, maximum: 1, default: 0.65 },
  minFloors: { type: 'integer', minimum: 1, maximum: 40, default: 2 },
  maxFloors: { type: 'integer', minimum: 1, maximum: 60, default: 12 },
  greenery: { type: 'number', minimum: 0, maximum: 1, default: 0.45 },
  targetUseMix: LAND_USE_MIX_SCHEMA,
};

const DISTRICT_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 64 },
    ...DISTRICT_FIELDS,
  },
  required: ['id', 'name', 'center', 'radius', 'roadPattern', 'style'],
  description: 'Invariant: maxFloors >= minFloors; polygon must have >= 3 vertices when shape === "polygon".',
};

const DISTRICT_PATCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: DISTRICT_FIELDS,
};

const LANDMARK_SPEC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 64 },
    name: { type: 'string', minLength: 1, maxLength: 64 },
    kind: { type: 'string', enum: LandmarkKindSchema.options },
    position: VEC2_SCHEMA,
    radius: { type: 'number', minimum: 14, maximum: 120, default: 34 },
    height: { type: 'number', minimum: 6, maximum: 260 },
    districtId: { type: 'string', minLength: 1, maxLength: 64 },
  },
  required: ['id', 'name', 'kind', 'position'],
};

const ENTITY_LOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entityId: { type: 'string', minLength: 1, maxLength: 64 },
    kind: { type: 'string', enum: LockTargetKindSchema.options },
    scope: { type: 'string', enum: LockScopeSchema.options, default: 'all' },
    reason: { type: 'string', maxLength: 160 },
  },
  required: ['entityId', 'kind'],
};

const WORLD_SPEC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'WorldSpec',
  type: 'object',
  additionalProperties: false,
  properties: {
    version: { type: 'string', const: WORLD_SPEC_VERSION },
    seed: { type: 'integer', minimum: 1, maximum: 999_999_999, default: 5208 },
    name: { type: 'string', minLength: 1, maxLength: 80 },
    size: { type: 'number', minimum: 300, maximum: 1400, default: 800 },
    atmosphere: { type: 'string', enum: AtmosphereSchema.options, default: 'day' },
    geography: {
      type: 'object',
      additionalProperties: false,
      properties: {
        cityLayoutMode: {
          type: 'string',
          enum: CityLayoutModeSchema.options,
          description: 'Optional macro city layout mode (coastal_hills | chicago_loop | ancient_capital | mountain_river)',
        },
        hilliness: { type: 'number', minimum: 0, maximum: 1, default: 0.55 },
        ridgeAngle: { type: 'number', minimum: -180, maximum: 180, default: 24 },
        relief: { type: 'number', minimum: 0, maximum: 90, default: 36 },
        erosionIterations: { type: 'integer', minimum: 0, maximum: 80, default: 24 },
        river: RIVER_SPEC_SCHEMA,
        coast: COAST_SPEC_SCHEMA,
        fortifications: FORTIFICATIONS_SPEC_SCHEMA,
        expressway: EXPRESSWAY_SPEC_SCHEMA,
        elevatedLoop: ELEVATED_LOOP_SPEC_SCHEMA,
      },
      required: ['hilliness', 'ridgeAngle', 'relief', 'river'],
    },
    ancientStandards: ANCIENT_STANDARDS_SPEC_SCHEMA,
    roadEngineering: ROAD_ENGINEERING_SPEC_SCHEMA,
    parcelDetail: PARCEL_DETAIL_SPEC_SCHEMA,
    morphology: URBAN_MORPHOLOGY_SPEC_SCHEMA,
    districts: {
      type: 'array',
      items: DISTRICT_SPEC_SCHEMA,
      minItems: 1,
      maxItems: 12,
    },
    landmarks: {
      type: 'array',
      items: LANDMARK_SPEC_SCHEMA,
      maxItems: 12,
      default: [],
    },
    locks: {
      type: 'array',
      items: ENTITY_LOCK_SCHEMA,
      maxItems: 64,
      default: [],
    },
  },
  required: ['version', 'name', 'geography', 'districts'],
};

const PATCH_OP_DEFINITIONS = [
  {
    op: 'set_geography',
    description: 'Update cityLayoutMode, terrain hilliness, ridgeAngle, vertical relief, hydraulic erosionIterations, or Chicago Elevated "L" Loop config.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_geography' },
        patch: {
          type: 'object',
          properties: {
            cityLayoutMode: { type: 'string', enum: CityLayoutModeSchema.options },
            hilliness: { type: 'number', minimum: 0, maximum: 1 },
            ridgeAngle: { type: 'number', minimum: -180, maximum: 180 },
            relief: { type: 'number', minimum: 0, maximum: 90 },
            erosionIterations: { type: 'integer', minimum: 0, maximum: 80 },
            elevatedLoop: ELEVATED_LOOP_SPEC_SCHEMA,
          },
        },
      },
    },
    example: {
      op: 'set_geography',
      patch: { cityLayoutMode: 'chicago_loop', elevatedLoop: { enabled: true, clearanceY: 5.8 } },
    },
  },
  {
    op: 'set_river',
    description: 'Enable/disable river or adjust channel width, meander, flow angle, offset, bridge count (0..14), and branchMode (single | chicago_y).',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_river' },
        patch: RIVER_SPEC_SCHEMA,
      },
    },
    example: { op: 'set_river', patch: { enabled: true, width: 44, bridges: 13, branchMode: 'chicago_y' } },
  },
  {
    op: 'set_coast',
    description: 'Configure ocean bay coastline, shorelineOffset, coveDepth, sandy beachWidth, seawall, and yacht marina.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_coast' },
        patch: COAST_SPEC_SCHEMA,
      },
    },
    example: { op: 'set_coast', patch: { enabled: true, side: 'bay', beachWidth: 32, hasMarina: true } },
  },
  {
    op: 'set_fortifications',
    description: 'Configure Chinese ancient city rampart walls, bastions, cardinal gates, and outer moat.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_fortifications' },
        patch: FORTIFICATIONS_SPEC_SCHEMA,
      },
    },
    example: { op: 'set_fortifications', patch: { enabled: true, wallHeight: 14, moatWidth: 28, gates: ['north', 'south', 'east', 'west'] } },
  },
  {
    op: 'set_expressway',
    description: 'Configure CS2-style elevated coastal viaduct, ring highway, or valley bypass.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_expressway' },
        patch: EXPRESSWAY_SPEC_SCHEMA,
      },
    },
    example: { op: 'set_expressway', patch: { enabled: true, style: 'coastal_viaduct', lanes: 6, elevated: true } },
  },
  {
    op: 'set_ancient_standards',
    description: 'Configure Song 《营造法式》 / Ming-Qing 《工程做法》 Cai-Fen grades, concave Juzhe strength, dougong, xumizuo, barbicans, south-facing Siheyuan, and Li-Fang walls.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_ancient_standards' },
        patch: ANCIENT_STANDARDS_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'set_ancient_standards',
      patch: {
        dynasty: 'song_yingzao',
        imperialCaiGrade: 1,
        residentialCaiGrade: 6,
        juzheStrength: 0.8,
        dougongEnabled: true,
        xumizuoEnabled: true,
        barbicanEnabled: true,
        barbicanShape: 'square',
        strictSouthFacing: true,
        lifangWallEnabled: true,
      },
    },
  },
  {
    op: 'set_road_engineering',
    description: 'Configure CS2 tangent-arc curb fillet radii, roundabouts, expressway on/off ramps, max longitudinal grade, terrain grading cut/fill, crosswalk setback, and bike lanes.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_road_engineering' },
        patch: ROAD_ENGINEERING_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'set_road_engineering',
      patch: {
        filletRadiiByTier: { avenue: 14, arterial: 12 },
        roundaboutEnabled: true,
        roundaboutRadius: 20,
        expresswayRamps: true,
        maxRoadGrade: 0.07,
        roadGradingCutFill: true,
      },
    },
  },
  {
    op: 'set_parcel_detail',
    description: 'Configure modern parcel hardscape coverage, driveways, surface parking bays, hedges/fencing, and Siheyuan courtyard mode.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_parcel_detail' },
        patch: PARCEL_DETAIL_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'set_parcel_detail',
      patch: {
        hardscapeCoverage: 0.85,
        parkingEnabled: true,
        drivewayEnabled: true,
        courtyardMode: 'authentic_siheyuan',
        fencingEnabled: true,
      },
    },
  },
  {
    op: 'set_morphology',
    description: 'Configure V4 Urban Grids morphological diversity: Busquets archetypeId, parcelGrainDiversity, skylineContrast, typologyMixing, cellular voidRatio, and Vancouverism towerSeparationM.',
    schema: {
      type: 'object',
      required: ['op', 'patch'],
      properties: {
        op: { const: 'set_morphology' },
        patch: URBAN_MORPHOLOGY_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'set_morphology',
      patch: {
        archetypeId: 'vancouver_false_creek',
        parcelGrainDiversity: 0.82,
        skylineContrast: 0.88,
        typologyMixing: 0.86,
        voidRatio: 0.2,
        towerSeparationM: 42,
      },
    },
  },
  {
    op: 'add_district',
    description: 'Add a new urban district (fails with DUPLICATE_ID if id already exists; max 12 districts).',
    schema: {
      type: 'object',
      required: ['op', 'district'],
      properties: {
        op: { const: 'add_district' },
        district: DISTRICT_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'add_district',
      district: {
        id: 'd_east_canal',
        name: '东关水巷',
        center: [160, 120],
        radius: 145,
        roadPattern: 'waterfront',
        style: 'ancient_canal',
        archetypeId: 'suzhou_water_grid',
        density: 0.82,
        minFloors: 1,
        maxFloors: 3,
        greenery: 0.65,
      },
    },
  },
  {
    op: 'update_district',
    description: 'Partially update an existing district by id. Respects entity locks (scope: all | geometry | style).',
    schema: {
      type: 'object',
      required: ['op', 'id', 'patch'],
      properties: {
        op: { const: 'update_district' },
        id: { type: 'string', minLength: 1, maxLength: 64 },
        patch: DISTRICT_PATCH_SCHEMA,
      },
    },
    example: { op: 'update_district', id: 'd_coastal_cbd', patch: { minFloors: 3, maxFloors: 36, archetypeId: 'vancouver_false_creek' } },
  },
  {
    op: 'remove_district',
    description: 'Remove a district by id (blocked if locked or if only 1 district remains).',
    schema: {
      type: 'object',
      required: ['op', 'id'],
      properties: {
        op: { const: 'remove_district' },
        id: { type: 'string', minLength: 1, maxLength: 64 },
      },
    },
    example: { op: 'remove_district', id: 'd_bay_resort' },
  },
  {
    op: 'set_atmosphere',
    description: 'Switch sky/lighting atmosphere preset (geometry-preserving < 2 ms incremental compile).',
    schema: {
      type: 'object',
      required: ['op', 'atmosphere'],
      properties: {
        op: { const: 'set_atmosphere' },
        atmosphere: { type: 'string', enum: AtmosphereSchema.options },
      },
    },
    example: { op: 'set_atmosphere', atmosphere: 'golden' },
  },
  {
    op: 'add_landmark',
    description: 'Place a focal landmark (plaza, tower, pagoda, museum, bridge_plaza, park_pavilion).',
    schema: {
      type: 'object',
      required: ['op', 'landmark'],
      properties: {
        op: { const: 'add_landmark' },
        landmark: LANDMARK_SPEC_SCHEMA,
      },
    },
    example: {
      op: 'add_landmark',
      landmark: {
        id: 'lm_bell_tower',
        name: '钟楼',
        kind: 'pagoda',
        position: [0, -60],
        radius: 28,
        height: 42,
        districtId: 'd_imperial_axis',
      },
    },
  },
  {
    op: 'remove_landmark',
    description: 'Remove an existing landmark by id (blocked if locked).',
    schema: {
      type: 'object',
      required: ['op', 'id'],
      properties: {
        op: { const: 'remove_landmark' },
        id: { type: 'string', minLength: 1, maxLength: 64 },
      },
    },
    example: { op: 'remove_landmark', id: 'lm_ocean_museum' },
  },
  {
    op: 'lock_entity',
    description: 'Protect a district, landmark, block, parcel, building, or bridge against conflicting edits.',
    schema: {
      type: 'object',
      required: ['op', 'lock'],
      properties: {
        op: { const: 'lock_entity' },
        lock: ENTITY_LOCK_SCHEMA,
      },
    },
    example: {
      op: 'lock_entity',
      lock: { entityId: 'd_imperial_axis', kind: 'district', scope: 'all', reason: '保护中轴皇城格局' },
    },
  },
  {
    op: 'unlock_entity',
    description: 'Release an entity lock by entityId.',
    schema: {
      type: 'object',
      required: ['op', 'entityId'],
      properties: {
        op: { const: 'unlock_entity' },
        entityId: { type: 'string', minLength: 1, maxLength: 64 },
      },
    },
    example: { op: 'unlock_entity', entityId: 'd_imperial_axis' },
  },
  {
    op: 'set_seed',
    description: 'Change deterministic PRNG seed (1..999999999).',
    schema: {
      type: 'object',
      required: ['op', 'seed'],
      properties: {
        op: { const: 'set_seed' },
        seed: { type: 'integer', minimum: 1, maximum: 999_999_999 },
      },
    },
    example: { op: 'set_seed', seed: 202605 },
  },
  {
    op: 'rename_world',
    description: 'Rename the city (1..80 characters).',
    schema: {
      type: 'object',
      required: ['op', 'name'],
      properties: {
        op: { const: 'rename_world' },
        name: { type: 'string', minLength: 1, maxLength: 80 },
      },
    },
    example: { op: 'rename_world', name: '盛唐长安古城' },
  },
] as const;

export const V4_STRICT_AUDIT_CODES = [
  {
    code: 'YINGZAO_ODD_BAYS',
    domain: 'yingzao',
    severity: 'error',
    rule: 'Classical buildings must have odd bays (1/3/5/7/9) and strict monotonic bay taper: mingJian > ciJian > shaoJian.',
  },
  {
    code: 'YINGZAO_CAI_GRADE_MATCH',
    domain: 'yingzao',
    severity: 'error',
    rule: 'Imperial halls & pagodas must use Cai grades 1..3; Siheyuan & residential old-town buildings must use grades 5..8.',
    repairOp: 'set_ancient_standards',
  },
  {
    code: 'YINGZAO_COL_PROPORTION',
    domain: 'yingzao',
    severity: 'error',
    rule: 'Column height must satisfy "柱高不过明间广" (colHeight <= 1.02 * mingJian) and slenderness colHeight/colDiam in [8.0, 15.0].',
  },
  {
    code: 'YINGZAO_JUZHE_CONCAVE',
    domain: 'yingzao',
    severity: 'error',
    rule: 'Roof purlin curve must have >= 4 stations with strictly increasing slope from eave (0,0) to ridge (1,1).',
    repairOp: 'set_ancient_standards',
  },
  {
    code: 'YINGZAO_SOUTH_FACING',
    domain: 'yingzao',
    severity: 'error',
    rule: 'When strictSouthFacing is enabled on a fortified ancient city, >= 85% of classical compounds must face South (坐北朝南).',
    repairOp: 'set_ancient_standards',
  },
  {
    code: 'FORTIFICATION_MOAT_BUFFER',
    domain: 'yingzao',
    severity: 'error',
    rule: 'City walls must have asymmetric batter (baseWidth > topWidth, outerBatter < innerBatter), horsePathWidth >= 8.0m, and cardinal barbicans when barbicanEnabled.',
    repairOp: 'set_fortifications',
  },
  {
    code: 'INTERSECTION_FILLET_VALID',
    domain: 'roads',
    severity: 'error',
    rule: 'Every intersection must have a simple (>= 3 vertex) junctionPolygon and valid curb fillet arcs (radius >= 1.5m).',
    repairOp: 'set_road_engineering',
  },
  {
    code: 'ROAD_ARM_NO_JUNCTION_OVERLAP',
    domain: 'roads',
    severity: 'error',
    rule: 'Ground road arms must trim cleanly before junctions (trimStart + trimEnd < rawLength, points.length >= 2).',
    repairOp: 'set_road_engineering',
  },
  {
    code: 'CROSSWALK_OUTSIDE_FILLET',
    domain: 'roads',
    severity: 'error',
    rule: 'Every crosswalk must sit strictly outside curb fillet tangent zones (distFromNode >= armTrim + 0.6m).',
    repairOp: 'set_road_engineering',
  },
  {
    code: 'RAMP_GRADE_LIMIT',
    domain: 'roads',
    severity: 'error',
    rule: 'Sloped expressway ramps must respect longitudinal maxRoadGrade (+0.8% strict tolerance / +1.5% default).',
    repairOp: 'set_road_engineering',
  },
  {
    code: 'BUILDING_ON_RAMP',
    domain: 'roads',
    severity: 'error',
    rule: 'Zero building centers or 4 footprint corners may collide with tier=ramp clearance corridors (width/2 + 1.8m).',
  },
  {
    code: 'ROAD_TERRAIN_FLUSH',
    domain: 'roads',
    severity: 'error',
    rule: 'When roadGradingCutFill is enabled, ground road/intersection vertices must sit flush with rendered terrain triangles (meanErr <= 0.15m, maxErr <= 0.35m, zero buried junctions).',
    repairOp: 'set_road_engineering',
  },
  {
    code: 'SKYLINE_FLATNESS',
    domain: 'morphology',
    severity: 'error',
    rule: 'Major urban districts (>= 12 buildings) must have height CV >= 0.25, and CBD districts must achieve p90/median >= 1.75.',
    repairOp: 'set_morphology',
  },
  {
    code: 'TYPOLOGY_MONOCULTURE',
    domain: 'morphology',
    severity: 'error',
    rule: 'No major district may have dominant typology share > 72% or Shannon entropy H_typo < 0.75.',
    repairOp: 'set_morphology',
  },
  {
    code: 'FACADE_MONOCULTURE',
    domain: 'morphology',
    severity: 'error',
    rule: 'No major district may have dominant facadeStyle share > 70% or fewer than 3 distinct modern / 2 distinct ancient facade styles.',
    repairOp: 'set_morphology',
  },
  {
    code: 'FIGURE_GROUND_VOID_DEFICIT',
    domain: 'morphology',
    severity: 'error',
    rule: 'Cities with >= 10 urban blocks must carve cellular pocket parks/plazas (zero pocket voids triggers error in strict mode).',
    repairOp: 'set_morphology',
  },
  {
    code: 'TOWER_WALL_CLUSTERING',
    domain: 'morphology',
    severity: 'error',
    rule: 'No two tall towers (>= 18F) may sit closer than 30.0 m center-to-center (Vancouverism separation).',
    repairOp: 'set_morphology',
  },
] as const;

const AUDIT_CONTRACT = {
  strictCodeCount: V4_STRICT_AUDIT_CODES.length,
  strictCodes: V4_STRICT_AUDIT_CODES,
  corePhysicalCodes: [
    'NON_EMPTY_CITY',
    'FINITE_COORDINATES',
    'BUILDING_IN_RIVER',
    'BUILDING_IN_OCEAN',
    'BUILDING_IN_MOAT',
    'BUILDING_ON_CITY_WALL',
    'BUILDING_ON_ROAD',
    'BUILDING_ON_EXPRESSWAY',
    'RAMP_EXPRESSWAY_SELF_CROSS',
    'PARCEL_FRONTAGE_VALID',
    'PLINTH_GROUNDED',
    'BRIDGE_CLEARANCE',
    'COMPILE_BUDGET',
  ],
  cliAuditCommands: {
    yingzao: 'worldcraft inspect <spec.json> --audit-yingzao --json',
    roads: 'worldcraft inspect <spec.json> --audit-roads --json',
    morphology: 'worldcraft inspect <spec.json> --audit-morphology --json',
    archetypes: 'worldcraft archetypes [--id <archetypeId>] --json',
    intersectionDetail: 'worldcraft inspect <spec.json> --intersection <intersectionId> --json',
    buildingDetail: 'worldcraft inspect <spec.json> --building <buildingId> --json',
    strictValidate: 'worldcraft validate <spec.json> --strict --json',
  },
  yingzaoAuditFields: [
    'enabled',
    'dynasty',
    'dynastyLabel',
    'totalAncientBuildings',
    'gradeDistribution',
    'oddBayComplianceRate',
    'colProportionComplianceRate',
    'juzheConcaveComplianceRate',
    'southFacingComplianceRate',
    'dougongBuildingCount',
    'xumizuoBuildingCount',
    'barbicanCount',
    'horsePathWidth',
    'batteredWallSegmentCount',
    'lifangWallCount',
    'stoneArchBridgeCount',
    'strictOk',
    'strictIssues',
  ],
  roadsAuditFields: [
    'totalRoads',
    'trimmedArms',
    'intersectionsTotal',
    'roundaboutCount',
    'signalizedIntersections',
    'filletArcCount',
    'minFilletRadius',
    'avgFilletRadius',
    'maxFilletRadius',
    'crosswalkCount',
    'stopLineCount',
    'laneArrowCount',
    'bikeLaneEdges',
    'rampCount',
    'maxRampGrade',
    'retainingWallCount',
    'parcelHardscapeCount',
    'parkingBayTotal',
    'basculeBridgeCount',
    'elevatedRailCount',
    'transitStationCount',
    'riverwalkCount',
    'urbanGroundBlockCount',
    'fountainCount',
    'strictOk',
    'strictIssues',
  ],
  morphologyAuditFields: [
    'archetypeId',
    'morphologyConfig',
    'buildingCount',
    'frontageWidthCV',
    'heightCV',
    'p90ToMedian',
    'typologyShannonEntropy',
    'dominantTypologyShare',
    'distinctFacadeStyles',
    'dominantFacadeShare',
    'builtCoverage',
    'pocketParkCount',
    'tallTowerCount',
    'minTowerSeparationM',
    'waterfrontStepUpRatio',
    'basculeBridgeCount',
    'elevatedRailCount',
    'transitStationCount',
    'riverwalkCount',
    'urbanGroundBlockCount',
    'fountainCount',
    'chicagoEraCounts',
    'ancientRoleCounts',
    'districts',
    'strictOk',
    'strictIssues',
  ],
};

export function buildSchemaContract(target: SchemaTarget = 'all'): Record<string, unknown> {
  const enums = {
    presets: WORLD_PRESET_LIST.map(({ id, spec }) => ({
      id,
      ...(id === 'modern_coastal_city' ? { aliases: ['chicago_loop'] } : {}),
      name: spec.name,
      atmosphere: spec.atmosphere,
      size: spec.size,
      seed: spec.seed,
    })),
    presetAliases: {
      chicago_loop: 'modern_coastal_city',
    },
    gridArchetypes: GRID_ARCHETYPE_LIST.map((a) => ({
      id: a.id,
      name: a.name,
      region: a.region,
      category: a.category,
    })),
    cityLayoutModes: [...CityLayoutModeSchema.options],
    riverBranchModes: [...RiverBranchModeSchema.options],
    bridgeStyles: ['modern_girder', 'stone_arch', 'chicago_bascule'],
    districtStyles: DistrictStyleSchema.options.map((value) => ({
      value,
      label: DISTRICT_STYLE_LABELS[value],
    })),
    buildingTypologies: [...BUILDING_TYPOLOGY_VALUES],
    facadeStyles: [...FACADE_STYLE_VALUES],
    roadTiers: [...ROAD_TIER_VALUES],
    skylineTiers: [...SKYLINE_TIER_VALUES],
    roadPatterns: RoadPatternSchema.options.map((value) => ({
      value,
      label: ROAD_PATTERN_LABELS[value],
    })),
    atmospheres: AtmosphereSchema.options.map((value) => ({
      value,
      label: ATMOSPHERE_LABELS[value],
    })),
    ancientDynasties: AncientDynastySchema.options.map((value) => ({
      value,
      label: ANCIENT_DYNASTY_LABELS[value],
    })),
    barbicanShapes: [...BarbicanShapeSchema.options],
    courtyardModes: [...CourtyardModeSchema.options],
    caiGrades: [1, 2, 3, 4, 5, 6, 7, 8],
    coastSides: [...CoastSideSchema.options],
    cardinalGates: [...CardinalGateSchema.options],
    expresswayStyles: [...ExpresswayStyleSchema.options],
    landmarkKinds: [...LandmarkKindSchema.options],
    lockTargetKinds: [...LockTargetKindSchema.options],
    lockScopes: [...LockScopeSchema.options],
  };

  const base: Record<string, unknown> = {
    ok: true,
    command: 'schema',
    target,
    worldSpecVersion: WORLD_SPEC_VERSION,
    coordinateSystem: {
      origin: [0, 0],
      bounds: '[-size/2, +size/2] in meters',
      axes: { '+X': 'East', '-X': 'West', '-Z': 'North', '+Z': 'South', '+Y': 'Up (meters)' },
    },
    exitCodes: {
      0: 'Success',
      1: 'Usage, IO, schema validation, or scene validation error',
      2: 'Transactional lock conflict (ENTITY_LOCKED) — rolled back, output file untouched',
    },
    enums,
  };

  if (target === 'spec' || target === 'all') {
    base.worldSpec = WORLD_SPEC_SCHEMA;
  }

  if (target === 'patch' || target === 'all') {
    base.patchOpCount = PATCH_OP_DEFINITIONS.length;
    base.patchOpTypes = PATCH_OP_DEFINITIONS.map((d) => d.op);
    base.patchBatchSchema = {
      type: 'object',
      properties: {
        ops: {
          type: 'array',
          minItems: 1,
          maxItems: 32,
          items: { oneOf: PATCH_OP_DEFINITIONS.map((d) => d.schema) },
        },
        summary: { type: 'string', maxLength: 300 },
      },
      required: ['ops'],
    };
    base.patchOps = PATCH_OP_DEFINITIONS;
  }

  if (target === 'audit' || target === 'all') {
    base.audit = AUDIT_CONTRACT;
  }

  return base;
}
