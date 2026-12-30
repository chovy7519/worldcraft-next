/**
 * Locked Compiled 2.5D CityScene Intermediate Representation (IR — V3 Yingzao Fashi & CS2 Engineering).
 *
 * Produced by headless `pcg-core` stages and consumed by `studio-3d` (R3F PBR renderer + GLB export),
 * `llm-engine` (spatial summaries), and Agent CLI (`inspect` / `validate --strict` / `generate`).
 * Zero React/Three imports allowed here.
 */
import type { Polygon, Vec2 } from '../geom/polygon';
import type { AncientDynasty, BarbicanShape, DistrictStyle, PatchOp, WorldSpec } from './worldSpec';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

// ---------------------------------------------------------------------------
// Layer 1: Continuous 2.5D Eroded Terrain, Hydrology, Coast & Fortifications
// ---------------------------------------------------------------------------

export interface TerrainGrid {
  size: number;
  resolution: number;
  cellSize: number;
  elevations: number[];
  slopes: number[];
  moisture: number[];
  sediment: number[];
  waterLevel: number;
  minElevation: number;
  maxElevation: number;
}

function bilinearSample(grid: TerrainGrid, arr: ReadonlyArray<number>, x: number, z: number): number {
  const half = grid.size / 2;
  const maxIdx = grid.resolution - 1;
  const fx = Math.max(0, Math.min(maxIdx, ((x + half) / grid.size) * maxIdx));
  const fz = Math.max(0, Math.min(maxIdx, ((z + half) / grid.size) * maxIdx));
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const ix1 = Math.min(maxIdx, ix0 + 1);
  const iz1 = Math.min(maxIdx, iz0 + 1);
  const tx = fx - ix0;
  const tz = fz - iz0;

  const r = grid.resolution;
  const v00 = arr[iz0 * r + ix0] ?? 0;
  const v10 = arr[iz0 * r + ix1] ?? 0;
  const v01 = arr[iz1 * r + ix0] ?? 0;
  const v11 = arr[iz1 * r + ix1] ?? 0;

  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * tz;
}

export function sampleTerrainElevation(grid: TerrainGrid, x: number, z: number): number {
  return bilinearSample(grid, grid.elevations, x, z);
}

export function sampleTerrainSlope(grid: TerrainGrid, x: number, z: number): number {
  return bilinearSample(grid, grid.slopes, x, z);
}

export function sampleTerrainMoisture(grid: TerrainGrid, x: number, z: number): number {
  return bilinearSample(grid, grid.moisture, x, z);
}

export function sampleTerrainSediment(grid: TerrainGrid, x: number, z: number): number {
  return bilinearSample(grid, grid.sediment, x, z);
}

/**
 * Exact elevation of the rendered 2.5D terrain mesh triangle at `(x, z)`, matching
 * `terrainBuilder.ts`'s cell anti-diagonal split `u + v <= 1` (`(a,c,b)` and `(b,c,d)`).
 * Both PCG grading/validation and 3D road/hardscape builders share this single ground truth.
 */
export function sampleTerrainTriangleElevation(grid: TerrainGrid, x: number, z: number): number {
  const half = grid.size / 2;
  const maxIdx = grid.resolution - 1;
  const fx = Math.max(0, Math.min(maxIdx - 1e-6, ((x + half) / grid.size) * maxIdx));
  const fz = Math.max(0, Math.min(maxIdx - 1e-6, ((z + half) / grid.size) * maxIdx));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const vCoord = fz - iz;
  const r = grid.resolution;
  const a = grid.elevations[iz * r + ix] ?? 0;
  const b = grid.elevations[iz * r + (ix + 1)] ?? a;
  const c = grid.elevations[(iz + 1) * r + ix] ?? a;
  const d = grid.elevations[(iz + 1) * r + (ix + 1)] ?? a;

  if (u + vCoord <= 1) {
    return a + (b - a) * u + (c - a) * vCoord;
  }
  return d + (c - d) * (1 - u) + (b - d) * (1 - vCoord);
}

/**
 * Returns the maximum rendered terrain triangle elevation along the 2D line segment
 * `(x0, z0) -> (x1, z1)`, sampled at most every `step` meters (including endpoints).
 */
export function maxTerrainTriangleElevationOnSegment(
  grid: TerrainGrid,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  step = 2.5,
): number {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const raw = Math.max(2, Math.ceil(len / Math.max(0.5, step)));
  const samples = raw % 2 === 0 ? raw : raw + 1;
  let maxY = -Infinity;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = sampleTerrainTriangleElevation(grid, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
    if (y > maxY) maxY = y;
  }
  return maxY;
}

export interface RiverBranchData {
  id: string;
  width: number;
  centerline: Vec2[];
  leftBank: Vec2[];
  rightBank: Vec2[];
  waterPolygon: Polygon;
  bankBufferPolygon: Polygon;
}

export interface RiverMeshData {
  enabled: boolean;
  waterLevel: number;
  width: number;
  centerline: Vec2[];
  leftBank: Vec2[];
  rightBank: Vec2[];
  waterPolygon: Polygon;
  bankBufferPolygon: Polygon;
  /** Optional tributary branches (e.g., Chicago River North Branch meeting Main + South at Wolf Point). */
  branches?: RiverBranchData[];
}

export interface RiverwalkSegment {
  id: string;
  polygon: Vec2[];
  elevation: number;
  bankWallLine: Vec3[];
  hasRailings: boolean;
}

export interface FountainFeature {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface TransitStationData {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  length: number;
  width: number;
  rotationY: number;
}

export interface PierData {
  id: string;
  points: Vec3[];
  width: number;
  deckY: number;
  berths: Vec3[];
}

export interface CoastData {
  enabled: boolean;
  waterLevel: number;
  waterPolygon: Vec2[];
  beachStrip: Vec2[][];
  seawallPolylines: Vec3[][];
  piers: PierData[];
}

export interface WallSegmentData {
  id: string;
  start: Vec3;
  end: Vec3;
  width: number;
  /** Battered wall width at foundation toe (m). */
  baseWidth?: number;
  /** Battered wall width at parapet deck (m). */
  topWidth?: number;
  /** Exterior face batter slope (horizontal/vertical, steeper than innerBatter). */
  outerBatter?: number;
  /** Interior face batter slope (horizontal/vertical, gentler than outerBatter). */
  innerBatter?: number;
  height: number;
  hasCrenellations: boolean;
  isGateOpening?: boolean;
}

export interface WallBastionData {
  id: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY: number;
}

export interface GatehouseData {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY: number;
  archWidth: number;
  archHeight: number;
}

export interface CornerTowerData {
  id: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  rotationY: number;
  roofStyle?: 'cruciform_xieshan' | 'xieshan';
}

export interface BarbicanData {
  id: string;
  gateName: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY: number;
  shape: BarbicanShape;
  wallSegments: WallSegmentData[];
  arrowTowerGate: GatehouseData;
}

export interface CityWallData {
  enabled: boolean;
  moatPolygon?: Vec2[][];
  /** Clear military berm width (`护城马道`) between outer wall/barbican toe and inner moat bank (m). */
  horsePathWidth?: number;
  wallSegments: WallSegmentData[];
  bastions: WallBastionData[];
  gatehouses: GatehouseData[];
  cornerTowers: CornerTowerData[];
  barbicans?: BarbicanData[];
}

export interface BridgeSegment {
  id: string;
  roadEdgeId: string;
  start: Vec3;
  end: Vec3;
  deckPoints: Vec3[];
  width: number;
  clearance: number;
  piers: Vec3[];
  bridgeStyle?: 'modern_girder' | 'stone_arch' | 'chicago_bascule';
  hasBridgehouses?: boolean;
  archCount?: number;
  hasParapet?: boolean;
}

export interface RetainingWallSegment {
  id: string;
  roadEdgeId: string;
  start: Vec3;
  end: Vec3;
  topY: number;
  baseY: number;
  side: 'cut' | 'fill';
  material: 'concrete' | 'stone';
}

// ---------------------------------------------------------------------------
// Layer 2: CS2 5-Tier Roads, Ramps, Filleted Intersections & Roundabouts
// ---------------------------------------------------------------------------

export type RoadTier =
  | 'expressway'
  | 'elevated_rail'
  | 'ramp'
  | 'avenue'
  | 'arterial'
  | 'collector'
  | 'local'
  | 'alley'
  | 'waterfront';

export type RoadSurface = 'asphalt' | 'stone_flag' | 'cobble' | 'boardwalk';

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  z: number;
  boundary?: boolean;
  isIntersection: boolean;
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  tier: RoadTier;
  width: number;
  sidewalkWidth: number;
  districtId: string;
  layer: number;
  isBridge: boolean;
  lanes?: number;
  hasMedian?: boolean;
  hasSidewalk?: boolean;
  hasBikeLane?: boolean;
  elevated?: boolean;
  clearanceY?: number;
  surface?: RoadSurface;
  /** Un-trimmed center-to-center road arm length in meters. */
  rawLength?: number;
  /** Fillet trim-back distance at `from` junction in meters. */
  trimStart?: number;
  /** Fillet trim-back distance at `to` junction in meters. */
  trimEnd?: number;
  /** Trimmed 3D centerline points (starting at `trimStart` and ending at `rawLength - trimEnd`). */
  points: Vec3[];
  /** 2D footprint corridor polygon (roadway + sidewalks) used for boolean block carving. */
  corridorPolygon: Polygon;
}

export interface CrosswalkData {
  center: Vec3;
  angleY: number;
  width: number;
  length: number;
  /** Distance from intersection node center along arm (m), strictly >= arm trim + setback. */
  distFromNode?: number;
  armEdgeId?: string;
}

export interface CurbArcData {
  points: Vec3[];
  radius: number;
  armA: string;
  armB: string;
  /** Cosine of tangent continuity check (close to 1.0). */
  tangentDot?: number;
}

export interface StopLineData {
  start: Vec3;
  end: Vec3;
  width: number;
}

export type LaneArrowKind = 'straight' | 'left' | 'right' | 'straight_right';

export interface LaneArrowData {
  position: Vec3;
  angleY: number;
  kind: LaneArrowKind;
}

export interface IntersectionData {
  id: string;
  kind: 'standard' | 'roundabout';
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: RoadTier;
  isSignalized: boolean;
  /** Exact simple closed asphalt/stone polygon bounded by trimmed arm caps & tangent curb fillet arcs. */
  junctionPolygon: Vec2[];
  /** Smooth sampled 3D curb fillet arcs connecting adjacent road arms. */
  curbArcs: CurbArcData[];
  /** Concentric outer sidewalk arcs wrapping around each curb fillet. */
  sidewalkArcs: Vec3[][];
  crosswalks: CrosswalkData[];
  stopLines: StopLineData[];
  medianNoses: Vec2[][];
  laneArrows: LaneArrowData[];
  /** Present when `kind === 'roundabout'`. */
  centralIsland?: { radius: number; polygon: Vec2[] };
}

// ---------------------------------------------------------------------------
// Layer 3: Urban Morphology (Blocks, Curb-Aligned Parcels & Parcel Hardscape)
// ---------------------------------------------------------------------------

export interface CityBlock {
  id: string;
  districtId: string;
  rawFace: Polygon;
  polygon: Polygon;
  holes: Polygon[];
  area: number;
  centroid: Vec2;
  meanElevation: number;
  meanSlope: number;
  isWaterfront: boolean;
  isParkBlock: boolean;
  /** True when carved deterministically as a Savannah-style cellular pocket square / neighborhood plaza. */
  isPocketPark?: boolean;
  /** True when downtown block sits on continuous paved urban stone/concrete ground (zero suburban grass). */
  isUrbanGround?: boolean;
}

export type ParcelLandUse = 'commercial' | 'residential' | 'civic' | 'park' | 'plaza' | 'landmark';

export interface CityParcel {
  id: string;
  blockId: string;
  districtId: string;
  style: DistrictStyle;
  landUse: ParcelLandUse;
  polygon: Polygon;
  area: number;
  centroid: Vec2;
  elevation: number;
  slope: number;
  frontEdge: [Vec2, Vec2];
  frontNormal: Vec2;
  frontageWidth: number;
  depth: number;
  frontRoadId: string | null;
  frontRoadTier?: RoadTier | null;
  isCornerLot?: boolean;
  /** True when preserved as a consolidated corner/avenue mega-lot for towers, courtyards, or noble mansions. */
  isConsolidated?: boolean;
  landmarkId?: string;
  locked?: boolean;
}

export type ParcelHardscapeSurface =
  | 'plaza_paving'
  | 'concrete_apron'
  | 'asphalt_parking'
  | 'courtyard_stone'
  | 'garden_lawn';

export interface ParkingBayData {
  center: Vec2;
  width: number;
  depth: number;
  rotationY: number;
}

export interface ParcelHardscape {
  parcelId: string;
  districtId: string;
  polygon: Polygon;
  surface: ParcelHardscapeSurface;
  elevation: number;
  driveway?: Vec2[];
  parkingBays?: ParkingBayData[];
  hedgeSegments?: Array<[Vec2, Vec2]>;
}

// ---------------------------------------------------------------------------
// Layer 4: 《营造法式》 Metadata, CGA Architecture & Streetscape Props
// ---------------------------------------------------------------------------

export type CaiGrade = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type ClassicalRoofStyle =
  | 'double_wudian'
  | 'double_xieshan'
  | 'wudian'
  | 'xieshan'
  | 'xuanshan'
  | 'yingshan'
  | 'juanpeng'
  | 'cruciform_xieshan';

export interface RoofProfileData {
  roofStyle: ClassicalRoofStyle;
  /** Overall ridge rise / roof depth ratio (`举高 / 进深`, typically 0.25..0.34). */
  juzheRatio: number;
  /** Ordered normalized [tNorm, yNorm] purlin stations from eave (0,0) to ridge (1,1). */
  purlins: Array<[number, number]>;
  /** Corner upturned `翼角起翘` vertical lift in meters. */
  cornerLift: number;
  /** Corner outward `翼角冲出` diagonal flare in meters. */
  cornerFlare: number;
  hasChiwen: boolean;
  beastCount: number;
}

export interface YingzaoMeta {
  caiGrade: CaiGrade;
  dynasty: AncientDynasty;
  /** Song `分°` modular unit in meters (e.g. Grade 1 = 0.01872 m). */
  fenMeters: number;
  /** Odd bay count (`面阔间数`: 1, 3, 5, 7, 9). */
  bays: number;
  /** Central bay width (`明间`) in meters. */
  mingJian: number;
  /** Secondary bay width (`次间`) in meters. */
  ciJian: number;
  /** Outer bay width (`梢间`) in meters. */
  shaoJian: number;
  colDiam: number;
  colHeight: number;
  /** Column inward lean (`侧脚`) in meters. */
  ceJiao: number;
  /** Corner column upward rise (`生起`) in meters. */
  shengQi: number;
  dougongHeight: number;
  eaveOverhang: number;
  plinthHeight: number;
  roofStyle: ClassicalRoofStyle;
  juzheRatio: number;
  purlins: Array<[number, number]>;
  cornerLift: number;
  cornerFlare: number;
  hasChiwen: boolean;
  beastCount: number;
  southFacing: boolean;
}

export type BuildingTypology =
  | 'podium_tower'
  | 'courtyard_block'
  | 'pitched_old_town'
  | 'midrise_slab'
  | 'hillside_villa'
  | 'civic_landmark'
  | 'pagoda'
  | 'siheyuan_compound'
  | 'imperial_hall'
  | 'coastal_skyscraper'
  | 'oceanfront_terrace'
  | 'slender_point_tower'
  | 'perimeter_courtyard'
  | 'qilou_shophouse'
  | 'civic_pavilion'
  | 'mansion_multi_court'
  | 'chicago_school_block'
  | 'art_deco_setback'
  | 'miesian_plaza_tower'
  | 'bundled_tube_supertall';

export type FacadeStyle =
  | 'glass_curtain'
  | 'stone_modern'
  | 'plaster_timber'
  | 'brick_courtyard'
  | 'warm_stucco'
  | 'civic_stone'
  | 'coastal_glass'
  | 'coastal_white_concrete'
  | 'ancient_grey_brick'
  | 'ancient_vermilion_wood'
  | 'fortress_stone'
  | 'bronze_curtain'
  | 'terracotta_brick'
  | 'suzhou_white_plaster'
  | 'warm_limestone'
  | 'miesian_dark_steel'
  | 'chicago_terracotta'
  | 'art_deco_limestone';

export type BuildingPartKind =
  | 'podium'
  | 'shaft'
  | 'crown'
  | 'wing'
  | 'pitched_gable_roof'
  | 'pitched_hip_roof'
  | 'parapet_roof'
  | 'hvac_unit'
  | 'pagoda_eave'
  | 'spire'
  | 'flying_eave_gable'
  | 'flying_eave_hip'
  | 'double_eave_roof'
  | 'courtyard_wall'
  | 'gatehouse'
  | 'veranda_colonnade'
  | 'stone_terrace'
  | 'chamfered_tower'
  | 'terraced_balcony'
  | 'crown_fins'
  | 'helipad'
  | 'colonnade_base'
  | 'paifang_arch'
  | 'dougong_band'
  | 'xumizuo_plinth'
  | 'balustrade'
  | 'danbi_ramp'
  | 'yingbi_screen'
  | 'chuihua_gate'
  | 'ear_room'
  | 'corridor_veranda'
  | 'lifang_wall'
  | 'fangmen_gate'
  | 'colonnade_bay';

export interface PlinthBand {
  x: number;
  z: number;
  baseY: number;
  topY: number;
  width: number;
  depth: number;
  rotationY: number;
  color: string;
}

export interface BuildingPart {
  kind: BuildingPartKind;
  x: number;
  z: number;
  baseY: number;
  width: number;
  height: number;
  depth: number;
  rotationY: number;
  floors: number;
  color: string;
  accentColor?: string;
  hasWindows: boolean;
  /** Optional explicit 《营造法式》 concave purlin roof profile for classical roof parts. */
  roofProfile?: RoofProfileData;
  /** Optional bay count for colonnade_bay / dougong_band parts. */
  bays?: number;
}

export type BuildingSkylineTier =
  | 'landmark_tower'
  | 'avenue_midrise'
  | 'streetwall'
  | 'low_civic'
  | 'mansion'
  | 'shophouse'
  | 'courtyard';

export interface BuildingInstance {
  id: string;
  parcelId: string;
  blockId: string;
  districtId: string;
  typology: BuildingTypology;
  facadeStyle: FacadeStyle;
  /** V4 morphological skyline & urban role classification. */
  skylineTier?: BuildingSkylineTier;
  /** V4 architectural era / material palette tag for multi-era visual diversity. */
  eraPalette?: string;
  center: Vec3;
  rotationY: number;
  footprint: Polygon;
  totalHeight: number;
  floors: number;
  plinthBands: PlinthBand[];
  parts: BuildingPart[];
  entrySteps?: PlinthBand[];
  /** Present on classical Chinese buildings synthesized via the 《营造法式》 modular engine. */
  yingzao?: YingzaoMeta;
  landmarkId?: string;
  locked?: boolean;
}

export type StreetPropKind =
  | 'tree_broadleaf'
  | 'tree_pine'
  | 'lamp'
  | 'bollard'
  | 'bench'
  | 'railing'
  | 'palm_tree'
  | 'willow_tree'
  | 'ancient_lantern'
  | 'traffic_signal'
  | 'dock_boat'
  | 'paifang'
  | 'tree_grate'
  | 'bus_shelter'
  | 'road_sign'
  | 'highway_gantry';

export interface StreetProp {
  id: string;
  kind: StreetPropKind;
  districtId: string;
  position: Vec3;
  rotationY: number;
  scale: number;
  color?: string;
}

// ---------------------------------------------------------------------------
// Camera Presets, Validation, Metrics & Root CityScene Output
// ---------------------------------------------------------------------------

export interface SceneCameraPreset {
  id: 'overview' | 'intersection_closeup' | 'ancient_eaves' | 'waterfront_low';
  label: string;
  position: Vec3;
  target: Vec3;
  fov: number;
}

export type IssueSeverity = 'error' | 'warning';

export interface ValidationIssue {
  code: string;
  severity: IssueSeverity;
  message: string;
  entityIds?: string[];
  advice?: string;
  /** Optional machine-readable repair PatchOps for Agent CLI self-repair loops. */
  suggestedOps?: PatchOp[];
}

export interface ValidationReport {
  ok: boolean;
  checkedAt: string;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
}

export interface CompileMetrics {
  totalMs: number;
  stageMs: Record<string, number>;
  counts: {
    districts: number;
    roadNodes: number;
    roadEdges: number;
    bridges: number;
    intersections?: number;
    retainingWalls?: number;
    parcelHardscapes?: number;
    blocks: number;
    parcels: number;
    buildings: number;
    buildingParts: number;
    props: number;
  };
}

export interface CityScene {
  spec: WorldSpec;
  fingerprint: string;
  terrain: TerrainGrid;
  river: RiverMeshData;
  coast?: CoastData;
  riverwalks?: RiverwalkSegment[];
  fountains?: FountainFeature[];
  transitStations?: TransitStationData[];
  cityWalls?: CityWallData;
  lifangWalls?: WallSegmentData[];
  bridges: BridgeSegment[];
  retainingWalls: RetainingWallSegment[];
  roadNodes: RoadNode[];
  roadEdges: RoadEdge[];
  intersections: IntersectionData[];
  blocks: CityBlock[];
  parcels: CityParcel[];
  parcelHardscapes: ParcelHardscape[];
  buildings: BuildingInstance[];
  props: StreetProp[];
  cameraPresets: SceneCameraPreset[];
  validation: ValidationReport;
  metrics: CompileMetrics;
}
