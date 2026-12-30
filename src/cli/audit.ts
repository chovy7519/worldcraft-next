/**
 * V3/V4 Classical 《营造法式》, CS2 Municipal Road Engineering & Busquets Urban Grids Morphology Audits.
 *
 * Powers `worldcraft inspect --audit-yingzao`, `--audit-roads`, `--audit-morphology`,
 * `--intersection <id>`, and `--building <id>` with deterministic quantitative metrics.
 */
import { polygonArea } from '../core/geom/polygon';
import { generateTerrain, sampleCoastDistance } from '../core/pcg/terrain';
import { validateCityScene } from '../core/pcg/validate';
import { isJuzheMonotonicConcave } from '../core/pcg/yingzao';
import {
  sampleTerrainElevation,
  type CityScene,
  type RoadEdge,
  type ValidationIssue,
} from '../core/schema/scene';
import { ANCIENT_DYNASTY_LABELS, type AncientDynasty, type WorldSpec } from '../core/schema/worldSpec';

const YINGZAO_ISSUE_CODES = new Set([
  'YINGZAO_ODD_BAYS',
  'YINGZAO_CAI_GRADE_MATCH',
  'YINGZAO_COL_PROPORTION',
  'YINGZAO_JUZHE_CONCAVE',
  'YINGZAO_SOUTH_FACING',
  'FORTIFICATION_MOAT_BUFFER',
  'BUILDING_IN_MOAT',
  'BUILDING_ON_CITY_WALL',
]);

const ROAD_ISSUE_CODES = new Set([
  'INTERSECTION_FILLET_VALID',
  'ROAD_ARM_NO_JUNCTION_OVERLAP',
  'CROSSWALK_OUTSIDE_FILLET',
  'RAMP_GRADE_LIMIT',
  'RAMP_EXPRESSWAY_SELF_CROSS',
  'BUILDING_ON_RAMP',
  'ROAD_TERRAIN_FLUSH',
  'BUILDING_ON_ROAD',
  'BUILDING_ON_EXPRESSWAY',
  'BRIDGE_CLEARANCE',
]);

const MORPHOLOGY_ISSUE_CODES = new Set([
  'SKYLINE_FLATNESS',
  'TYPOLOGY_MONOCULTURE',
  'FACADE_MONOCULTURE',
  'FIGURE_GROUND_VOID_DEFICIT',
  'TOWER_WALL_CLUSTERING',
]);

function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function computeDistributionStats(values: ReadonlyArray<number>): {
  mean: number;
  cv: number;
  median: number;
  p90: number;
  p90ToMedian: number;
} {
  if (values.length === 0) {
    return { mean: 0, cv: 0, median: 0, p90: 0, p90ToMedian: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((acc, x) => acc + x, 0) / sorted.length;
  const variance = sorted.reduce((acc, x) => acc + (x - mean) ** 2, 0) / sorted.length;
  const std = Math.sqrt(variance);
  const median = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0;
  return {
    mean,
    cv: mean > 1e-6 ? std / mean : 0,
    median,
    p90,
    p90ToMedian: median > 1e-6 ? p90 / median : 0,
  };
}

function computeDiversity(items: ReadonlyArray<string>): {
  distinct: number;
  shannonEntropy: number;
  dominantKey: string | null;
  dominantShare: number;
  counts: Record<string, number>;
} {
  if (items.length === 0) {
    return { distinct: 0, shannonEntropy: 0, dominantKey: null, dominantShare: 0, counts: {} };
  }
  const map = new Map<string, number>();
  for (const item of items) {
    map.set(item, (map.get(item) ?? 0) + 1);
  }
  let shannonEntropy = 0;
  let dominantKey: string | null = null;
  let dominantShare = 0;
  const counts: Record<string, number> = {};
  for (const [k, cnt] of map.entries()) {
    counts[k] = cnt;
    const p = cnt / items.length;
    if (p > dominantShare) {
      dominantShare = p;
      dominantKey = k;
    }
    if (p > 0) shannonEntropy -= p * Math.log(p);
  }
  return {
    distinct: map.size,
    shannonEntropy,
    dominantKey,
    dominantShare,
    counts,
  };
}

export interface YingzaoAuditReport {
  enabled: boolean;
  dynasty: AncientDynasty;
  dynastyLabel: string;
  totalAncientBuildings: number;
  gradeDistribution: Record<string, number>;
  oddBayComplianceRate: number;
  colProportionComplianceRate: number;
  juzheConcaveComplianceRate: number;
  southFacingComplianceRate: number;
  dougongBuildingCount: number;
  xumizuoBuildingCount: number;
  barbicanCount: number;
  horsePathWidth: number;
  batteredWallSegmentCount: number;
  lifangWallCount: number;
  stoneArchBridgeCount: number;
  strictOk: boolean;
  strictIssues: ValidationIssue[];
}

export interface RoadsAuditReport {
  totalRoads: number;
  trimmedArms: number;
  intersectionsTotal: number;
  roundaboutCount: number;
  signalizedIntersections: number;
  filletArcCount: number;
  minFilletRadius: number;
  avgFilletRadius: number;
  maxFilletRadius: number;
  crosswalkCount: number;
  stopLineCount: number;
  laneArrowCount: number;
  bikeLaneEdges: number;
  rampCount: number;
  maxRampGrade: number;
  retainingWallCount: number;
  parcelHardscapeCount: number;
  parkingBayTotal: number;
  basculeBridgeCount: number;
  elevatedRailCount: number;
  transitStationCount: number;
  riverwalkCount: number;
  urbanGroundBlockCount: number;
  fountainCount: number;
  strictOk: boolean;
  strictIssues: ValidationIssue[];
}

export interface DistrictMorphologySummary {
  id: string;
  name: string;
  style: string;
  archetypeId: string | null;
  buildingCount: number;
  frontageWidthCV: number;
  heightCV: number;
  p90ToMedian: number;
  typologyShannonEntropy: number;
  distinctTypologies: number;
  dominantTypology: string | null;
  dominantTypologyShare: number;
  distinctFacadeStyles: number;
  dominantFacadeStyle: string | null;
  dominantFacadeShare: number;
  builtCoverage: number;
  pocketParkCount: number;
}

export interface AncientRoleCounts {
  qilou_shophouse: number;
  mansion_multi_court: number;
  suzhou_white_plaster: number;
  siheyuan_compound: number;
  civic_anchors: number;
}

export interface ChicagoEraCounts {
  chicago_school_block: number;
  art_deco_setback: number;
  miesian_plaza_tower: number;
  bundled_tube_supertall: number;
}

export interface MorphologyAuditReport {
  archetypeId: string | null;
  morphologyConfig: WorldSpec['morphology'] | null;
  buildingCount: number;
  frontageWidthCV: number;
  heightCV: number;
  p90ToMedian: number;
  typologyShannonEntropy: number;
  dominantTypologyShare: number;
  distinctFacadeStyles: number;
  dominantFacadeShare: number;
  builtCoverage: number;
  pocketParkCount: number;
  tallTowerCount: number;
  minTowerSeparationM: number | null;
  waterfrontStepUpRatio: number | null;
  basculeBridgeCount: number;
  elevatedRailCount: number;
  transitStationCount: number;
  riverwalkCount: number;
  urbanGroundBlockCount: number;
  fountainCount: number;
  chicagoEraCounts: ChicagoEraCounts;
  ancientRoleCounts: AncientRoleCounts;
  districts: DistrictMorphologySummary[];
  strictOk: boolean;
  strictIssues: ValidationIssue[];
}

export interface IntersectionArmDetail {
  edgeId: string;
  tier: RoadEdge['tier'];
  width: number;
  lanes: number | null;
  surface: string | null;
  hasBikeLane: boolean;
  rawLength: number | null;
  trimBack: number;
}

export interface IntersectionMicroDetail {
  id: string;
  kind: 'standard' | 'roundabout';
  isRoundabout: boolean;
  position: { x: number; y: number; z: number };
  radius: number;
  tier: RoadEdge['tier'];
  isSignalized: boolean;
  armCount: number;
  arms: IntersectionArmDetail[];
  junctionPolygonVertices: number;
  curbArcs: Array<{
    armA: string;
    armB: string;
    radius: number;
    tangentDot: number | null;
    pointCount: number;
  }>;
  sidewalkArcCount: number;
  crosswalks: CityScene['intersections'][number]['crosswalks'];
  stopLines: CityScene['intersections'][number]['stopLines'];
  medianNosesCount: number;
  laneArrows: CityScene['intersections'][number]['laneArrows'];
  centralIsland: CityScene['intersections'][number]['centralIsland'] | null;
}

export interface BuildingMicroDetail {
  id: string;
  parcelId: string;
  blockId: string;
  districtId: string;
  districtName: string | null;
  typology: string;
  facadeStyle: string;
  skylineTier: string | null;
  eraPalette: string | null;
  center: { x: number; y: number; z: number };
  rotationY: number;
  floors: number;
  totalHeight: number;
  footprintVertexCount: number;
  footprint: CityScene['buildings'][number]['footprint'];
  plinthCount: number;
  plinthBands: CityScene['buildings'][number]['plinthBands'];
  plinthEmbedDepthM: number;
  yingzao:
    | (NonNullable<CityScene['buildings'][number]['yingzao']> & {
        oddBayValid: boolean;
        colProportionValid: boolean;
        juzheConcaveValid: boolean;
      })
    | null;
  partCount: number;
  parts: Array<{
    kind: string;
    baseY: number;
    width: number;
    height: number;
    depth: number;
    floors: number;
    bays: number | null;
    hasRoofProfile: boolean;
    roofStyle: string | null;
    juzheRatio: number | null;
  }>;
  hardscape: {
    surface: string;
    hasDriveway: boolean;
    parkingBayCount: number;
    hedgeCount: number;
  } | null;
  landmarkId: string | null;
  locked: boolean;
  lock: WorldSpec['locks'][number] | null;
}

/** Computes a quantitative 《营造法式》 & classical city-fortification audit across `scene`. */
export function buildYingzaoAudit(spec: WorldSpec, scene: CityScene): YingzaoAuditReport {
  const dynasty: AncientDynasty = spec.ancientStandards?.dynasty ?? 'song_yingzao';
  const strictReport = validateCityScene(scene, { strict: true });
  const strictIssues = strictReport.issues.filter((i) => YINGZAO_ISSUE_CODES.has(i.code));

  const ancientBuildings = scene.buildings.filter((b) => b.yingzao !== undefined);
  const totalAncientBuildings = ancientBuildings.length;
  const gradeDistribution: Record<string, number> = {};

  let oddBayPass = 0;
  let colPropPass = 0;
  let juzhePass = 0;
  let dougongBuildingCount = 0;
  let xumizuoBuildingCount = 0;

  for (const b of ancientBuildings) {
    const yz = b.yingzao!;
    const gKey = String(yz.caiGrade);
    gradeDistribution[gKey] = (gradeDistribution[gKey] ?? 0) + 1;

    if (
      yz.bays % 2 === 1 &&
      yz.bays >= 1 &&
      yz.bays <= 9 &&
      yz.mingJian > yz.ciJian &&
      yz.ciJian > yz.shaoJian
    ) {
      oddBayPass += 1;
    }

    const slenderness = yz.colHeight / Math.max(1e-4, yz.colDiam);
    if (yz.colHeight <= yz.mingJian * 1.02 && slenderness >= 8.0 && slenderness <= 15.0) {
      colPropPass += 1;
    }

    const partRoofsOk = b.parts.every(
      (p) => !p.roofProfile || isJuzheMonotonicConcave(p.roofProfile.purlins),
    );
    if (isJuzheMonotonicConcave(yz.purlins) && partRoofsOk) {
      juzhePass += 1;
    }

    if (yz.dougongHeight > 0 || b.parts.some((p) => p.kind === 'dougong_band')) {
      dougongBuildingCount += 1;
    }
    if (b.parts.some((p) => p.kind === 'xumizuo_plinth')) {
      xumizuoBuildingCount += 1;
    }
  }

  const compoundPool = ancientBuildings.filter(
    (b) =>
      b.typology === 'siheyuan_compound' ||
      b.typology === 'imperial_hall' ||
      b.typology === 'mansion_multi_court',
  );
  const southPool = compoundPool.length > 0 ? compoundPool : ancientBuildings;
  const southFacingCount = southPool.filter((b) => b.yingzao?.southFacing).length;

  const batteredWallSegmentCount =
    scene.cityWalls?.wallSegments.filter(
      (s) =>
        !s.isGateOpening &&
        (s.baseWidth ?? s.width) > (s.topWidth ?? s.width) &&
        (s.outerBatter ?? 1) < (s.innerBatter ?? 0),
    ).length ?? 0;

  const enabled = Boolean(
    spec.ancientStandards?.enabled !== false &&
      (totalAncientBuildings > 0 || spec.geography.fortifications?.enabled),
  );

  return {
    enabled,
    dynasty,
    dynastyLabel: ANCIENT_DYNASTY_LABELS[dynasty],
    totalAncientBuildings,
    gradeDistribution,
    oddBayComplianceRate:
      totalAncientBuildings > 0 ? roundTo(oddBayPass / totalAncientBuildings, 4) : 1,
    colProportionComplianceRate:
      totalAncientBuildings > 0 ? roundTo(colPropPass / totalAncientBuildings, 4) : 1,
    juzheConcaveComplianceRate:
      totalAncientBuildings > 0 ? roundTo(juzhePass / totalAncientBuildings, 4) : 1,
    southFacingComplianceRate:
      southPool.length > 0 ? roundTo(southFacingCount / southPool.length, 4) : 1,
    dougongBuildingCount,
    xumizuoBuildingCount,
    barbicanCount: scene.cityWalls?.barbicans?.length ?? 0,
    horsePathWidth: roundTo(scene.cityWalls?.horsePathWidth ?? 0, 2),
    batteredWallSegmentCount,
    lifangWallCount: scene.lifangWalls?.length ?? 0,
    stoneArchBridgeCount: scene.bridges.filter((br) => br.bridgeStyle === 'stone_arch').length,
    strictOk: strictIssues.every((i) => i.severity !== 'error'),
    strictIssues,
  };
}

/** Computes a quantitative CS2 municipal road, fillet, ramp, grading & hardscape audit across `scene`. */
export function buildRoadsAudit(_spec: WorldSpec, scene: CityScene): RoadsAuditReport {
  const strictReport = validateCityScene(scene, { strict: true });
  const strictIssues = strictReport.issues.filter((i) => ROAD_ISSUE_CODES.has(i.code));

  const trimmedArms = scene.roadEdges.filter(
    (e) => (e.trimStart ?? 0) > 0 || (e.trimEnd ?? 0) > 0,
  ).length;
  const bikeLaneEdges = scene.roadEdges.filter((e) => e.hasBikeLane).length;
  const rampEdges = scene.roadEdges.filter((e) => e.tier === 'ramp');

  let maxRampGrade = 0;
  for (const r of rampEdges) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const dh = Math.hypot(b.x - a.x, b.z - a.z);
      if (dh < 0.5) continue;
      const grade = Math.abs(b.y - a.y) / dh;
      if (grade > maxRampGrade) maxRampGrade = grade;
    }
  }

  let roundaboutCount = 0;
  let signalizedIntersections = 0;
  let filletArcCount = 0;
  let minFilletRadius = Infinity;
  let maxFilletRadius = 0;
  let sumFilletRadius = 0;
  let crosswalkCount = 0;
  let stopLineCount = 0;
  let laneArrowCount = 0;

  for (const ix of scene.intersections) {
    if (ix.kind === 'roundabout') roundaboutCount += 1;
    if (ix.isSignalized) signalizedIntersections += 1;
    crosswalkCount += ix.crosswalks.length;
    stopLineCount += ix.stopLines.length;
    laneArrowCount += ix.laneArrows.length;
    for (const ca of ix.curbArcs) {
      filletArcCount += 1;
      sumFilletRadius += ca.radius;
      if (ca.radius < minFilletRadius) minFilletRadius = ca.radius;
      if (ca.radius > maxFilletRadius) maxFilletRadius = ca.radius;
    }
  }

  const parkingBayTotal = scene.parcelHardscapes.reduce(
    (sum, h) => sum + (h.parkingBays?.length ?? 0),
    0,
  );
  const basculeBridgeCount = scene.bridges.filter(
    (br) => br.bridgeStyle === 'chicago_bascule',
  ).length;
  const elevatedRailCount = scene.roadEdges.filter((e) => e.tier === 'elevated_rail').length;
  const transitStationCount = scene.transitStations?.length ?? 0;
  const riverwalkCount = scene.riverwalks?.length ?? 0;
  const urbanGroundBlockCount = scene.blocks.filter((blk) => blk.isUrbanGround).length;
  const fountainCount = scene.fountains?.length ?? 0;

  return {
    totalRoads: scene.roadEdges.length,
    trimmedArms,
    intersectionsTotal: scene.intersections.length,
    roundaboutCount,
    signalizedIntersections,
    filletArcCount,
    minFilletRadius: filletArcCount > 0 ? roundTo(minFilletRadius, 2) : 0,
    avgFilletRadius: filletArcCount > 0 ? roundTo(sumFilletRadius / filletArcCount, 2) : 0,
    maxFilletRadius: filletArcCount > 0 ? roundTo(maxFilletRadius, 2) : 0,
    crosswalkCount,
    stopLineCount,
    laneArrowCount,
    bikeLaneEdges,
    rampCount: rampEdges.length,
    maxRampGrade: roundTo(maxRampGrade, 4),
    retainingWallCount: scene.retainingWalls.length,
    parcelHardscapeCount: scene.parcelHardscapes.length,
    parkingBayTotal,
    basculeBridgeCount,
    elevatedRailCount,
    transitStationCount,
    riverwalkCount,
    urbanGroundBlockCount,
    fountainCount,
    strictOk: strictIssues.every((i) => i.severity !== 'error'),
    strictIssues,
  };
}

/**
 * Computes Joan Busquets *Urban Grids* anti-monotony morphology metrics city-wide and per district.
 */
export function buildMorphologyAudit(spec: WorldSpec, scene: CityScene): MorphologyAuditReport {
  const strictReport = validateCityScene(scene, { strict: true });
  const strictIssues = strictReport.issues.filter((i) => MORPHOLOGY_ISSUE_CODES.has(i.code));

  const buildableParcels = scene.parcels.filter(
    (p) => p.landUse !== 'park' && p.landUse !== 'plaza',
  );
  const cityFrontageStats = computeDistributionStats(buildableParcels.map((p) => p.frontageWidth));
  const cityHeightStats = computeDistributionStats(scene.buildings.map((b) => b.totalHeight));
  const cityTypoDiv = computeDiversity(scene.buildings.map((b) => b.typology));
  const cityFacadeDiv = computeDiversity(scene.buildings.map((b) => b.facadeStyle));

  const districtStyleById = new Map(spec.districts.map((d) => [d.id, d.style]));
  const blocksWithBuildings = new Set(scene.buildings.map((b) => b.blockId));
  const builtBlocks = scene.blocks.filter(
    (blk) =>
      !blk.isParkBlock &&
      !blk.isPocketPark &&
      blk.area <= 25_000 &&
      districtStyleById.get(blk.districtId) !== 'waterfront_park' &&
      blocksWithBuildings.has(blk.id),
  );
  const urbanBuiltBlockIds = new Set(builtBlocks.map((blk) => blk.id));
  const totalBuiltBlockArea = builtBlocks.reduce((s, blk) => s + blk.area, 0);
  const totalFootprintArea = scene.buildings
    .filter((b) => urbanBuiltBlockIds.has(b.blockId))
    .reduce((s, b) => s + polygonArea(b.footprint), 0);
  const cityBuiltCoverage =
    totalBuiltBlockArea > 1 ? Math.min(1, totalFootprintArea / totalBuiltBlockArea) : 0;

  const pocketParkCount = scene.blocks.filter((blk) => blk.isPocketPark).length;

  const tallTowers = scene.buildings.filter((b) => b.floors >= 18);
  let minTowerSeparationM: number | null = null;
  if (tallTowers.length >= 2) {
    let minD = Infinity;
    for (let i = 0; i < tallTowers.length; i++) {
      for (let j = i + 1; j < tallTowers.length; j++) {
        const d = Math.hypot(
          tallTowers[i].center.x - tallTowers[j].center.x,
          tallTowers[i].center.z - tallTowers[j].center.z,
        );
        if (d < minD) minD = d;
      }
    }
    if (Number.isFinite(minD)) minTowerSeparationM = roundTo(minD, 2);
  }

  let waterfrontStepUpRatio: number | null = null;
  if (spec.geography.coast?.enabled) {
    const tOut = generateTerrain(spec);
    if (tOut.shorelineCurve && tOut.shorelineCurve.length >= 2) {
      const frontHeights: number[] = [];
      const inlandHeights: number[] = [];
      for (const b of scene.buildings) {
        const dStyle = districtStyleById.get(b.districtId);
        if (dStyle === 'waterfront_park' || dStyle === 'residential_hill') continue;
        const sd = sampleCoastDistance(b.center.x, b.center.z, spec, tOut.shorelineCurve).signedDistance;
        if (sd < 65) frontHeights.push(b.totalHeight);
        else if (sd >= 120) inlandHeights.push(b.totalHeight);
      }
      if (frontHeights.length > 0 && inlandHeights.length > 0) {
        const frontMean = frontHeights.reduce((a, x) => a + x, 0) / frontHeights.length;
        const inlandMean = inlandHeights.reduce((a, x) => a + x, 0) / inlandHeights.length;
        if (frontMean > 1e-4) {
          waterfrontStepUpRatio = roundTo(inlandMean / frontMean, 2);
        }
      }
    }
  }

  const basculeBridgeCount = scene.bridges.filter(
    (br) => br.bridgeStyle === 'chicago_bascule',
  ).length;
  const elevatedRailCount = scene.roadEdges.filter((e) => e.tier === 'elevated_rail').length;
  const transitStationCount = scene.transitStations?.length ?? 0;
  const riverwalkCount = scene.riverwalks?.length ?? 0;
  const urbanGroundBlockCount = scene.blocks.filter((blk) => blk.isUrbanGround).length;
  const fountainCount = scene.fountains?.length ?? 0;

  const chicagoEraCounts: ChicagoEraCounts = {
    chicago_school_block: scene.buildings.filter((b) => b.typology === 'chicago_school_block')
      .length,
    art_deco_setback: scene.buildings.filter((b) => b.typology === 'art_deco_setback').length,
    miesian_plaza_tower: scene.buildings.filter((b) => b.typology === 'miesian_plaza_tower')
      .length,
    bundled_tube_supertall: scene.buildings.filter((b) => b.typology === 'bundled_tube_supertall')
      .length,
  };

  const ancientRoleCounts: AncientRoleCounts = {
    qilou_shophouse: scene.buildings.filter((b) => b.typology === 'qilou_shophouse').length,
    mansion_multi_court: scene.buildings.filter((b) => b.typology === 'mansion_multi_court').length,
    suzhou_white_plaster: scene.buildings.filter((b) => b.facadeStyle === 'suzhou_white_plaster')
      .length,
    siheyuan_compound: scene.buildings.filter((b) => b.typology === 'siheyuan_compound').length,
    civic_anchors: scene.buildings.filter(
      (b) =>
        b.typology === 'civic_landmark' ||
        b.typology === 'imperial_hall' ||
        b.typology === 'pagoda',
    ).length,
  };

  const districts: DistrictMorphologySummary[] = spec.districts
    .filter((d) => d.style !== 'waterfront_park')
    .map((d) => {
      const dBlds = scene.buildings.filter((b) => b.districtId === d.id);
      const dParcels = buildableParcels.filter((p) => p.districtId === d.id);
      const dBlocks = scene.blocks.filter((blk) => blk.districtId === d.id);
      const dNonParkBlocks = dBlocks.filter((blk) => !blk.isParkBlock);
      const dUrbanBlocks = dNonParkBlocks.filter((blk) => blk.area <= 25_000);
      const dBuiltBlocks = dUrbanBlocks.length > 0 ? dUrbanBlocks : dNonParkBlocks;
      const dBuiltBlockIds = new Set(dBuiltBlocks.map((blk) => blk.id));
      const dBlockArea = dBuiltBlocks.reduce((s, blk) => s + blk.area, 0);
      const dFootprintArea = dBlds
        .filter((b) => dBuiltBlockIds.has(b.blockId))
        .reduce((s, b) => s + polygonArea(b.footprint), 0);

      const fStats = computeDistributionStats(dParcels.map((p) => p.frontageWidth));
      const hStats = computeDistributionStats(dBlds.map((b) => b.totalHeight));
      const tDiv = computeDiversity(dBlds.map((b) => b.typology));
      const mDiv = computeDiversity(dBlds.map((b) => b.facadeStyle));

      return {
        id: d.id,
        name: d.name,
        style: d.style,
        archetypeId: d.archetypeId ?? null,
        buildingCount: dBlds.length,
        frontageWidthCV: roundTo(fStats.cv, 3),
        heightCV: roundTo(hStats.cv, 3),
        p90ToMedian: roundTo(hStats.p90ToMedian, 2),
        typologyShannonEntropy: roundTo(tDiv.shannonEntropy, 3),
        distinctTypologies: tDiv.distinct,
        dominantTypology: tDiv.dominantKey,
        dominantTypologyShare: roundTo(tDiv.dominantShare, 3),
        distinctFacadeStyles: mDiv.distinct,
        dominantFacadeStyle: mDiv.dominantKey,
        dominantFacadeShare: roundTo(mDiv.dominantShare, 3),
        builtCoverage: dBlockArea > 1 ? roundTo(Math.min(1, dFootprintArea / dBlockArea), 3) : 0,
        pocketParkCount: dBlocks.filter((blk) => blk.isPocketPark).length,
      };
    });

  return {
    archetypeId: spec.morphology?.archetypeId ?? null,
    morphologyConfig: spec.morphology ?? null,
    buildingCount: scene.buildings.length,
    frontageWidthCV: roundTo(cityFrontageStats.cv, 3),
    heightCV: roundTo(cityHeightStats.cv, 3),
    p90ToMedian: roundTo(cityHeightStats.p90ToMedian, 2),
    typologyShannonEntropy: roundTo(cityTypoDiv.shannonEntropy, 3),
    dominantTypologyShare: roundTo(cityTypoDiv.dominantShare, 3),
    distinctFacadeStyles: cityFacadeDiv.distinct,
    dominantFacadeShare: roundTo(cityFacadeDiv.dominantShare, 3),
    builtCoverage: roundTo(cityBuiltCoverage, 3),
    pocketParkCount,
    tallTowerCount: tallTowers.length,
    minTowerSeparationM,
    waterfrontStepUpRatio,
    basculeBridgeCount,
    elevatedRailCount,
    transitStationCount,
    riverwalkCount,
    urbanGroundBlockCount,
    fountainCount,
    chicagoEraCounts,
    ancientRoleCounts,
    districts,
    strictOk: strictIssues.every((i) => i.severity !== 'error'),
    strictIssues,
  };
}

/** Extracts micro-engineering telemetry for a single intersection by ID. */
export function inspectIntersectionDetail(
  scene: CityScene,
  id: string,
): IntersectionMicroDetail | null {
  const ix = scene.intersections.find((item) => item.id === id);
  if (!ix) return null;

  const nodeId = ix.id.startsWith('ix.') ? ix.id.slice(3) : ix.id;
  const arcEdgeIds = new Set<string>();
  for (const ca of ix.curbArcs) {
    if (ca.armA) arcEdgeIds.add(ca.armA);
    if (ca.armB) arcEdgeIds.add(ca.armB);
  }
  for (const cw of ix.crosswalks) {
    if (cw.armEdgeId) arcEdgeIds.add(cw.armEdgeId);
  }
  const incident = scene.roadEdges.filter(
    (e) => e.from === nodeId || e.to === nodeId || arcEdgeIds.has(e.id),
  );
  const arms: IntersectionArmDetail[] = incident.map((e) => {
    let isFrom = e.from === nodeId;
    if (e.from !== nodeId && e.to !== nodeId && e.points.length >= 2) {
      const p0 = e.points[0];
      const p1 = e.points[e.points.length - 1];
      isFrom =
        Math.hypot(p0.x - ix.x, p0.z - ix.z) <= Math.hypot(p1.x - ix.x, p1.z - ix.z);
    }
    return {
      edgeId: e.id,
      tier: e.tier,
      width: roundTo(e.width, 2),
      lanes: e.lanes ?? null,
      surface: e.surface ?? null,
      hasBikeLane: Boolean(e.hasBikeLane),
      rawLength: e.rawLength !== undefined ? roundTo(e.rawLength, 2) : null,
      trimBack: roundTo(isFrom ? (e.trimStart ?? 0) : (e.trimEnd ?? 0), 2),
    };
  });

  return {
    id: ix.id,
    kind: ix.kind,
    isRoundabout: ix.kind === 'roundabout',
    position: {
      x: roundTo(ix.x, 2),
      y: roundTo(ix.y, 2),
      z: roundTo(ix.z, 2),
    },
    radius: roundTo(ix.radius, 2),
    tier: ix.tier,
    isSignalized: ix.isSignalized,
    armCount: arms.length,
    arms,
    junctionPolygonVertices: ix.junctionPolygon.length,
    curbArcs: ix.curbArcs.map((ca) => ({
      armA: ca.armA,
      armB: ca.armB,
      radius: roundTo(ca.radius, 2),
      tangentDot: ca.tangentDot !== undefined ? roundTo(ca.tangentDot, 4) : null,
      pointCount: ca.points.length,
    })),
    sidewalkArcCount: ix.sidewalkArcs.length,
    crosswalks: ix.crosswalks,
    stopLines: ix.stopLines,
    medianNosesCount: ix.medianNoses.length,
    laneArrows: ix.laneArrows,
    centralIsland: ix.centralIsland ?? null,
  };
}

/** Extracts micro-architectural & 《营造法式》 telemetry for a single building by ID. */
export function inspectBuildingDetail(
  scene: CityScene,
  id: string,
): BuildingMicroDetail | null {
  const b = scene.buildings.find((item) => item.id === id);
  if (!b) return null;

  const district = scene.spec.districts.find((d) => d.id === b.districtId);
  const lock =
    scene.spec.locks.find((l) => l.entityId === b.id) ??
    (b.landmarkId ? scene.spec.locks.find((l) => l.entityId === b.landmarkId) : undefined) ??
    scene.spec.locks.find((l) => l.entityId === b.districtId) ??
    null;

  let lowestPlinthY = Infinity;
  for (const band of b.plinthBands) {
    if (band.baseY < lowestPlinthY) lowestPlinthY = band.baseY;
  }
  let minCornerTerrain = sampleTerrainElevation(scene.terrain, b.center.x, b.center.z);
  for (const pt of b.footprint) {
    const ty = sampleTerrainElevation(scene.terrain, pt.x, pt.z);
    if (ty < minCornerTerrain) minCornerTerrain = ty;
  }
  const plinthEmbedDepthM = Number.isFinite(lowestPlinthY)
    ? roundTo(minCornerTerrain - lowestPlinthY, 3)
    : 0;

  const yz = b.yingzao;
  const yingzaoDetail = yz
    ? {
        ...yz,
        oddBayValid:
          yz.bays % 2 === 1 &&
          yz.bays >= 1 &&
          yz.bays <= 9 &&
          yz.mingJian > yz.ciJian &&
          yz.ciJian > yz.shaoJian,
        colProportionValid:
          yz.colHeight <= yz.mingJian * 1.02 &&
          yz.colHeight / Math.max(1e-4, yz.colDiam) >= 8.0 &&
          yz.colHeight / Math.max(1e-4, yz.colDiam) <= 15.0,
        juzheConcaveValid:
          isJuzheMonotonicConcave(yz.purlins) &&
          b.parts.every((p) => !p.roofProfile || isJuzheMonotonicConcave(p.roofProfile.purlins)),
      }
    : null;

  const hs = scene.parcelHardscapes.find((item) => item.parcelId === b.parcelId);

  return {
    id: b.id,
    parcelId: b.parcelId,
    blockId: b.blockId,
    districtId: b.districtId,
    districtName: district?.name ?? null,
    typology: b.typology,
    facadeStyle: b.facadeStyle,
    skylineTier: b.skylineTier ?? null,
    eraPalette: b.eraPalette ?? null,
    center: {
      x: roundTo(b.center.x, 2),
      y: roundTo(b.center.y, 2),
      z: roundTo(b.center.z, 2),
    },
    rotationY: roundTo(b.rotationY, 4),
    floors: b.floors,
    totalHeight: roundTo(b.totalHeight, 2),
    footprintVertexCount: b.footprint.length,
    footprint: b.footprint,
    plinthCount: b.plinthBands.length,
    plinthBands: b.plinthBands,
    plinthEmbedDepthM,
    yingzao: yingzaoDetail,
    partCount: b.parts.length,
    parts: b.parts.map((p) => ({
      kind: p.kind,
      baseY: roundTo(p.baseY, 2),
      width: roundTo(p.width, 2),
      height: roundTo(p.height, 2),
      depth: roundTo(p.depth, 2),
      floors: p.floors,
      bays: p.bays ?? null,
      hasRoofProfile: Boolean(p.roofProfile),
      roofStyle: p.roofProfile?.roofStyle ?? null,
      juzheRatio: p.roofProfile ? roundTo(p.roofProfile.juzheRatio, 4) : null,
    })),
    hardscape: hs
      ? {
          surface: hs.surface,
          hasDriveway: Boolean(hs.driveway && hs.driveway.length > 0),
          parkingBayCount: hs.parkingBays?.length ?? 0,
          hedgeCount: hs.hedgeSegments?.length ?? 0,
        }
      : null,
    landmarkId: b.landmarkId ?? null,
    locked: Boolean(b.locked || lock),
    lock,
  };
}
