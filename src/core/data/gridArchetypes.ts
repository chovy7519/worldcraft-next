/**
 * Strongly-typed runtime bridge to the Urban Grids Knowledge Base (`grid-archetypes.json`).
 *
 * Uses static JSON import so Vite browser bundles, Vitest, and the esbuild Node CLI bundle
 * (`dist-cli/worldcraft.mjs`) consume all 12 canonical Joan Busquets / Dingliang Yang grid
 * archetypes deterministically with zero runtime filesystem reads.
 */
import rawData from '../../../docs/knowledge-base/urban-grids/grid-archetypes.json';

export type GridArchetypeId =
  | 'barcelona_eixample'
  | 'savannah_wards'
  | 'manhattan_avenues'
  | 'san_francisco_embarcadero'
  | 'vancouver_false_creek'
  | 'qingdao_fushan_bay'
  | 'xiamen_huandao'
  | 'shanghai_lujiazui_hybrid'
  | 'changan_lifang'
  | 'beijing_hutong_siheyuan'
  | 'suzhou_water_grid'
  | 'kyoto_machiya';

export interface BlockSizeProfile {
  widthMin: number;
  widthTypical: number;
  widthMax: number;
  depthMin: number;
  depthTypical: number;
  depthMax: number;
  shapeNote: string;
}

export interface StreetWidthProfile {
  arterial: number;
  collector: number;
  local: number;
  alley: number;
}

export interface ParcelGrainProfile {
  minWidth: number;
  typicalWidth: number;
  maxConsolidatedWidth: number;
  depth: number;
}

export interface FigureGroundProfile {
  min: number;
  target: number;
  max: number;
}

export interface HeightDistributionProfile {
  distributionType: string;
  streetwallFloors: number;
  medianFloors: number;
  p90Floors: number;
  peakFloors: number;
  landmarkRatio: number;
  targetHeightCV: number;
}

export interface GridArchetypeProfile {
  id: GridArchetypeId;
  name: string;
  region: string;
  category: string;
  blockSizeM: BlockSizeProfile;
  streetWidthM: StreetWidthProfile;
  parcelGrainM: ParcelGrainProfile;
  lotConsolidationProb: number;
  figureGroundCoverage: FigureGroundProfile;
  voidStrategy: string;
  heightDistribution: HeightDistributionProfile;
  typologyMix: Record<string, number>;
  materialPaletteMix: Record<string, number>;
  coastalOrTopographyAdaptation: string;
  provenanceNote: string;
}

export const GRID_ARCHETYPES_SCHEMA_VERSION: string = rawData.schemaVersion;

export const GRID_ARCHETYPES: Readonly<Record<GridArchetypeId, GridArchetypeProfile>> =
  rawData.archetypes as unknown as Record<GridArchetypeId, GridArchetypeProfile>;

export const GRID_ARCHETYPE_IDS: ReadonlyArray<GridArchetypeId> = Object.keys(
  GRID_ARCHETYPES,
) as GridArchetypeId[];

export const GRID_ARCHETYPE_LIST: ReadonlyArray<GridArchetypeProfile> = GRID_ARCHETYPE_IDS.map(
  (id) => GRID_ARCHETYPES[id],
);

/** Looks up a canonical Urban Grid archetype by id (returns undefined for unknown/unset ids). */
export function getGridArchetype(id?: string | null): GridArchetypeProfile | undefined {
  if (!id) return undefined;
  return (GRID_ARCHETYPES as Record<string, GridArchetypeProfile | undefined>)[id];
}
