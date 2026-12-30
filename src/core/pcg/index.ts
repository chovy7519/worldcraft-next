export { compileCity, type CompileOptions } from './compile';
export {
  generateTerrain,
  classifyDistrict,
  districtWeights,
  sampleRiverDistance,
  sampleCoastDistance,
  isPointInRiverZone,
  computeMoatGeometry,
  type TerrainStageOutput,
  type RiverDistanceSample,
  type CoastDistanceSample,
  type MoatGeometryInfo,
} from './terrain';
export { generateRoads, type RoadsStageOutput, type UntrimmedRoadSpan } from './roads';
export {
  solveFilletedIntersections,
  polylineLength2D,
  sampleAlongPolyline,
  slicePolyline,
} from './intersections';
export { gradeTerrainForRoads, type GradingStageOutput } from './grading';
export { generateParcels, type ParcelsStageOutput } from './parcels';
export { generateBuildings, type BuildingsStageOutput } from './buildings';
export {
  CAI_GRADE_TABLE,
  SONG_CHI_METERS,
  buildJuzhePurlins,
  isJuzheMonotonicConcave,
  solveYingzaoStructure,
  roofProfileFromYingzao,
  type CaiGradeSpec,
  type SolveYingzaoParams,
} from './yingzao';
export {
  PlacedTowerTracker,
  evaluateParcelUrbanContext,
  buildBundledTubeSupertallGrammar,
  buildArtDecoSetbackGrammar,
  buildMiesianPlazaTowerGrammar,
  buildChicagoSchoolBlockGrammar,
  type MassingResult,
  type ParcelUrbanContext,
} from './morphology';
export {
  GRID_ARCHETYPES,
  GRID_ARCHETYPE_IDS,
  GRID_ARCHETYPE_LIST,
  getGridArchetype,
  type GridArchetypeId,
  type GridArchetypeProfile,
} from '../data/gridArchetypes';
export { validateCityScene, type ValidateOptions } from './validate';
