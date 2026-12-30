/**
 * Layer 3 (V2 Frontier): CS2 Curb-Aligned Zoning Lots & Concave Block Carving.
 *
 * - Extracts slit-free topological faces via hardened `extractFaces`.
 * - Subtracts ALL ground road corridors, river banks, ocean bay water/beaches, and
 *   fortified city walls + outer moats via `subtractCorridors` -> ZERO water/road/wall overlap.
 * - Subdivides blocks recursively perpendicular to real street frontage (`frontEdge`),
 *   detecting `isCornerLot`, binding landmarks, and propagating `spec.locks`.
 */
import { clamp, sample } from '../rng';
import {
  GEO_EPS,
  add,
  boundsOf,
  boundsOverlap,
  centroid,
  dist,
  distanceToSegment,
  dot,
  ensureCCW,
  isSimple,
  normalize,
  perpLeft,
  pointInPolygon,
  polygonArea,
  scale,
  splitPolygonByLine,
  sub,
  v,
  type Bounds,
  type Polygon,
  type Vec2,
} from '../geom/polygon';
import { bufferPolyline, subtractCorridors } from '../geom/boolean';
import { extractFaces, stableSpatialId } from '../geom/planar';
import {
  sampleTerrainElevation,
  sampleTerrainSlope,
  type CityBlock,
  type CityParcel,
  type ParcelLandUse,
  type RoadEdge,
  type RoadTier,
  type TerrainGrid,
} from '../schema/scene';
import type { DistrictSpec, WorldSpec } from '../schema/worldSpec';
import { getGridArchetype } from '../data/gridArchetypes';
import {
  classifyDistrict,
  sampleCoastDistance,
  sampleRiverDistance,
  type TerrainStageOutput,
} from './terrain';
import type { RoadsStageOutput } from './roads';
import type { GradingStageOutput } from './grading';

export interface ParcelsStageOutput {
  blocks: CityBlock[];
  parcels: CityParcel[];
}

interface FrontageInfo {
  frontEdge: [Vec2, Vec2];
  frontNormal: Vec2;
  frontageWidth: number;
  frontRoadId: string | null;
  frontRoadTier: RoadTier | null;
  hasBackStreet: boolean;
  isCornerLot: boolean;
}

const STEEP_PARK_SLOPE = Math.tan((31 * Math.PI) / 180);

// ---------------------------------------------------------------------------
// Street-Frontage & Corner-Lot Detection on Arbitrary Polygons
// ---------------------------------------------------------------------------

interface IndexedRoad {
  edge: RoadEdge;
  bounds: Bounds;
  reach: number;
}

function findParcelFrontage(
  poly: Polygon,
  roads: ReadonlyArray<IndexedRoad>,
): FrontageInfo {
  const ccw = ensureCCW(poly);
  const c = centroid(ccw);
  const pBounds = boundsOf(ccw);
  const nearbyRoads = roads.filter((r) => boundsOverlap(pBounds, r.bounds, r.reach + 4));

  let bestEdge: [Vec2, Vec2] = [ccw[0], ccw[1]];
  let bestNormal = v(0, 1);
  let bestWidth = dist(ccw[0], ccw[1]);
  let bestRoadId: string | null = null;
  let bestRoadTier: RoadTier | null = null;
  let bestScore = -Infinity;

  const streetEdges: Array<{ dir: Vec2; roadId: string }> = [];

  for (let i = 0; i < ccw.length; i++) {
    const a = ccw[i];
    const b = ccw[(i + 1) % ccw.length];
    const edgeLen = dist(a, b);
    if (edgeLen < 1.5) continue;

    const mid = v((a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
    const dir = normalize(sub(b, a));
    let outN = perpLeft(dir);
    const probe = add(mid, scale(outN, 0.4));
    if (pointInPolygon(ccw, probe.x, probe.z, -1e-4)) {
      outN = scale(outN, -1);
    }

    let matchedRoad: RoadEdge | null = null;
    let minRoadDist = Infinity;
    for (const ir of nearbyRoads) {
      const pts = ir.edge.points;
      for (let k = 0; k < pts.length - 1; k++) {
        const d = distanceToSegment(mid.x, mid.z, v(pts[k].x, pts[k].z), v(pts[k + 1].x, pts[k + 1].z));
        if (d <= ir.reach && d < minRoadDist) {
          minRoadDist = d;
          matchedRoad = ir.edge;
        }
      }
    }

    if (matchedRoad) {
      streetEdges.push({ dir, roadId: matchedRoad.id });
      const tierBonus =
        matchedRoad.tier === 'avenue' || matchedRoad.tier === 'arterial' || matchedRoad.tier === 'waterfront'
          ? 1.3
          : 1.0;
      const score = edgeLen * tierBonus - minRoadDist * 0.4;
      if (score > bestScore) {
        bestScore = score;
        bestEdge = [a, b];
        bestNormal = outN;
        bestWidth = edgeLen;
        bestRoadId = matchedRoad.id;
        bestRoadTier = matchedRoad.tier;
      }
    } else if (bestRoadId === null && edgeLen > bestWidth) {
      bestEdge = [a, b];
      bestNormal = outN;
      bestWidth = edgeLen;
    }
  }

  if (Math.hypot(bestNormal.x, bestNormal.z) < GEO_EPS) {
    const mid = v((bestEdge[0].x + bestEdge[1].x) * 0.5, (bestEdge[0].z + bestEdge[1].z) * 0.5);
    bestNormal = normalize(sub(mid, c));
  }

  const primaryDir = normalize(sub(bestEdge[1], bestEdge[0]));
  const hasBackStreet = streetEdges.some(
    (se) => se.roadId !== bestRoadId && Math.abs(dot(se.dir, primaryDir)) > 0.65,
  );
  const isCornerLot = streetEdges.some(
    (se) => se.roadId !== bestRoadId && Math.abs(dot(se.dir, primaryDir)) < 0.55,
  );

  return {
    frontEdge: bestEdge,
    frontNormal: normalize(bestNormal),
    frontageWidth: bestWidth,
    frontRoadId: bestRoadId,
    frontRoadTier: bestRoadTier,
    hasBackStreet,
    isCornerLot,
  };
}

// ---------------------------------------------------------------------------
// V4 Conzen/Busquets Asymmetric Grain, Lot Consolidation & Frontage Subdivision
// ---------------------------------------------------------------------------

interface SubdivisionTarget {
  targetArea: number;
  minArea: number;
  minFrontage: number;
  minDepth: number;
  maxDepth: number;
  /** Maximum lot area eligible for prime corner/avenue consolidation (m^2). */
  maxConsolidatedArea: number;
  /** Base probability of consolidating a prime corner/avenue parcel. */
  consolidationProb: number;
}

function targetsForStyle(
  style: DistrictSpec['style'],
  isAncientCity: boolean,
  archetypeConsolidationProb?: number,
  isChicagoLoop = false,
): SubdivisionTarget {
  const cBias = archetypeConsolidationProb ?? 0.2;
  if (isChicagoLoop) {
    switch (style) {
      case 'coastal_cbd':
        return {
          targetArea: 480,
          minArea: 175,
          minFrontage: 10.5,
          minDepth: 11.5,
          maxDepth: 4,
          maxConsolidatedArea: 2800,
          consolidationProb: 0.26,
        };
      case 'coastal_marina':
        return {
          targetArea: 820,
          minArea: 240,
          minFrontage: 12.5,
          minDepth: 13.5,
          maxDepth: 4,
          maxConsolidatedArea: 2700,
          consolidationProb: 0.24,
        };
      case 'coastal_resort':
        return {
          targetArea: 540,
          minArea: 185,
          minFrontage: 10.5,
          minDepth: 11.5,
          maxDepth: 4,
          maxConsolidatedArea: 2500,
          consolidationProb: 0.28,
        };
      case 'residential_hill':
        // West Loop / Fulton Market: chunky historic brick warehouse loft lots (NOT tiny cottages!)
        return {
          targetArea: 980,
          minArea: 300,
          minFrontage: 14.5,
          minDepth: 14.5,
          maxDepth: 3,
          maxConsolidatedArea: 2600,
          consolidationProb: 0.24,
        };
      default:
        break;
    }
  }
  switch (style) {
    case 'cbd':
      return {
        targetArea: 680,
        minArea: 175,
        minFrontage: 10.5,
        minDepth: 12,
        maxDepth: 5,
        maxConsolidatedArea: 2600,
        consolidationProb: clamp(cBias, 0.16, 0.3),
      };
    case 'coastal_cbd':
      return {
        targetArea: 720,
        minArea: 180,
        minFrontage: 10.5,
        minDepth: 12,
        maxDepth: 4,
        maxConsolidatedArea: 2800,
        consolidationProb: clamp(cBias, 0.18, 0.32),
      };
    case 'coastal_marina':
      return {
        targetArea: 560,
        minArea: 155,
        minFrontage: 9.5,
        minDepth: 11,
        maxDepth: 5,
        maxConsolidatedArea: 2100,
        consolidationProb: clamp(cBias, 0.15, 0.26),
      };
    case 'coastal_resort':
      return {
        targetArea: 520,
        minArea: 150,
        minFrontage: 9.5,
        minDepth: 11,
        maxDepth: 5,
        maxConsolidatedArea: 1950,
        consolidationProb: clamp(cBias, 0.14, 0.24),
      };
    case 'ancient_imperial':
      return {
        targetArea: 980,
        minArea: 240,
        minFrontage: 13,
        minDepth: 14,
        maxDepth: 4,
        maxConsolidatedArea: 2400,
        consolidationProb: clamp(cBias, 0.2, 0.32),
      };
    case 'ancient_canal':
      return {
        targetArea: 455,
        minArea: 145,
        minFrontage: 9.0,
        minDepth: 11.0,
        maxDepth: 4,
        maxConsolidatedArea: 1480,
        consolidationProb: clamp(cBias, 0.18, 0.28),
      };
    case 'old_town':
      return isAncientCity
        ? {
            targetArea: 520,
            minArea: 180,
            minFrontage: 10.5,
            minDepth: 12.0,
            maxDepth: 4,
            maxConsolidatedArea: 1600,
            consolidationProb: clamp(cBias, 0.18, 0.3),
          }
        : {
            targetArea: 210,
            minArea: 80,
            minFrontage: 8.0,
            minDepth: 8.5,
            maxDepth: 5,
            maxConsolidatedArea: 920,
            consolidationProb: 0.14,
          };
    case 'courtyard':
      return {
        targetArea: 500,
        minArea: 165,
        minFrontage: 10.5,
        minDepth: 11.5,
        maxDepth: 5,
        maxConsolidatedArea: 1900,
        consolidationProb: clamp(cBias, 0.16, 0.26),
      };
    case 'residential_hill':
      return {
        targetArea: 260,
        minArea: 95,
        minFrontage: 9.5,
        minDepth: 9.5,
        maxDepth: 5,
        maxConsolidatedArea: 900,
        consolidationProb: 0.12,
      };
    case 'waterfront_park':
      return {
        targetArea: 2000,
        minArea: 420,
        minFrontage: 20,
        minDepth: 16,
        maxDepth: 2,
        maxConsolidatedArea: 4000,
        consolidationProb: 0.2,
      };
  }
}

interface SubdividedLot {
  polygon: Polygon;
  isConsolidated: boolean;
}

function projectSpan(poly: Polygon, axis: Vec2): { min: number; max: number; span: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const proj = dot(p, axis);
    if (proj < min) min = proj;
    if (proj > max) max = proj;
  }
  return { min, max, span: max - min };
}

function subdivideBlockParcels(
  poly: Polygon,
  roads: ReadonlyArray<IndexedRoad>,
  target: SubdivisionTarget,
  seed: number,
  blockId: string,
  grainDiversity: number,
  depth = 0,
): SubdividedLot[] {
  const area = polygonArea(poly);
  const frontage = findParcelFrontage(poly, roads);
  const frontAxis = normalize(sub(frontage.frontEdge[1], frontage.frontEdge[0]));
  if (Math.hypot(frontAxis.x, frontAxis.z) < GEO_EPS) {
    return [{ polygon: poly, isConsolidated: false }];
  }
  const depthAxis = normalize(perpLeft(frontAxis));
  const frontProj = projectSpan(poly, frontAxis);
  const depthProj = projectSpan(poly, depthAxis);

  // V4 Prime Corner / Avenue Lot Consolidation (preserves ~18-25% larger lots for point towers,
  // Cerdà perimeter courtyards, or 二进/三进 noble mansions side-by-side with narrow infill lots!)
  const isPrimeFrontage =
    frontage.isCornerLot ||
    frontage.frontRoadTier === 'avenue' ||
    frontage.frontRoadTier === 'arterial' ||
    frontage.frontRoadTier === 'waterfront';
  if (
    grainDiversity > 0.15 &&
    depth <= 1 &&
    isPrimeFrontage &&
    area >= target.targetArea * 1.15 &&
    area <= target.maxConsolidatedArea &&
    frontProj.span >= 24 &&
    frontProj.span <= 70
  ) {
    const consolProb = target.consolidationProb * clamp(grainDiversity, 0.25, 1.0);
    if (sample(seed, 'lot_consol', blockId, depth) < consolProb) {
      return [{ polygon: poly, isConsolidated: true }];
    }
  }

  // Fine-grain mid-block bias: allow narrow infill lots to split one extra tier below targetArea
  const fineGrainRoll = sample(seed, 'fine_grain', blockId, depth);
  const effectiveStopArea =
    grainDiversity > 0.2 && fineGrainRoll < 0.42 * grainDiversity
      ? target.targetArea * 0.62
      : target.targetArea * 1.22;

  if (depth >= target.maxDepth || area <= effectiveStopArea) {
    return [{ polygon: poly, isConsolidated: area >= target.targetArea * 1.65 }];
  }

  const canSplitFrontage = frontProj.span >= target.minFrontage * 1.85;
  const canSplitDepth =
    depthProj.span >= target.minDepth * 2.05 &&
    (frontage.hasBackStreet || depthProj.span > frontProj.span * 1.28);

  if (!canSplitFrontage && !canSplitDepth) {
    return [{ polygon: poly, isConsolidated: area >= target.targetArea * 1.65 }];
  }

  const splitAlongDepthAxis =
    canSplitFrontage && (!canSplitDepth || frontProj.span >= depthProj.span * 0.78);

  // V4 3-tier Conzen/Busquets asymmetric split ratio:
  // mixes narrow (0.29..0.41) & wide (0.59..0.71) cuts instead of uniform [0.44, 0.56] bisection!
  const uSplit = sample(seed, 'parcel_split', blockId, depth, Math.round(area));
  let splitRatio: number;
  if (grainDiversity > 0.15) {
    const bandRoll = sample(seed, 'split_band', blockId, depth);
    if (bandRoll < 0.4 * grainDiversity) {
      splitRatio = 0.29 + uSplit * 0.12; // 0.29..0.41 (creates narrow infill + large corner pair!)
    } else if (bandRoll < 0.8 * grainDiversity) {
      splitRatio = 0.59 + uSplit * 0.12; // 0.59..0.71 (mirror asymmetric pair!)
    } else {
      splitRatio = 0.44 + uSplit * 0.12;
    }
  } else {
    splitRatio = 0.44 + uSplit * 0.12;
  }

  let cutA: Vec2;
  let cutB: Vec2;

  if (splitAlongDepthAxis) {
    const cutF = frontProj.min + frontProj.span * splitRatio;
    const midD = (depthProj.min + depthProj.max) * 0.5;
    const origin = add(scale(frontAxis, cutF), scale(depthAxis, midD));
    cutA = add(origin, scale(depthAxis, -depthProj.span));
    cutB = add(origin, scale(depthAxis, depthProj.span));
  } else {
    const cutD = depthProj.min + depthProj.span * splitRatio;
    const midF = (frontProj.min + frontProj.max) * 0.5;
    const origin = add(scale(frontAxis, midF), scale(depthAxis, cutD));
    cutA = add(origin, scale(frontAxis, -frontProj.span));
    cutB = add(origin, scale(frontAxis, frontProj.span));
  }

  const split = splitPolygonByLine(poly, cutA, cutB);
  if (!split) return [{ polygon: poly, isConsolidated: area >= target.targetArea * 1.65 }];

  const [p1, p2] = split;
  if (polygonArea(p1) < target.minArea || polygonArea(p2) < target.minArea) {
    return [{ polygon: poly, isConsolidated: area >= target.targetArea * 1.65 }];
  }

  if (frontage.frontRoadId !== null) {
    const f1 = findParcelFrontage(p1, roads);
    const f2 = findParcelFrontage(p2, roads);
    if (f1.frontRoadId === null || f2.frontRoadId === null) {
      return [{ polygon: poly, isConsolidated: area >= target.targetArea * 1.65 }];
    }
  }

  return [
    ...subdivideBlockParcels(p1, roads, target, seed, `${blockId}.a`, grainDiversity, depth + 1),
    ...subdivideBlockParcels(p2, roads, target, seed, `${blockId}.b`, grainDiversity, depth + 1),
  ];
}

// ---------------------------------------------------------------------------
// Land Use & Lock Assignment
// ---------------------------------------------------------------------------

function chooseParcelLandUse(
  district: DistrictSpec,
  isParkBlock: boolean,
  isPocketPark: boolean,
  seed: number,
  parcelId: string,
): ParcelLandUse {
  if (isPocketPark) {
    const plazaBias =
      district.style === 'coastal_cbd' ||
      district.style === 'cbd' ||
      district.style === 'ancient_imperial'
        ? 0.58
        : 0.35;
    return sample(seed, 'pocket_plaza', parcelId) < plazaBias ? 'plaza' : 'park';
  }
  if (isParkBlock) {
    return sample(seed, 'park_plaza', parcelId) < 0.22 ? 'plaza' : 'park';
  }
  const mix = district.targetUseMix;
  const total = mix.commercial + mix.residential + mix.civic + mix.park;
  if (total <= 0) return 'residential';
  const r = sample(seed, 'parcel_use', parcelId) * total;
  if (r < mix.commercial) return 'commercial';
  if (r < mix.commercial + mix.residential) return 'residential';
  if (r < mix.commercial + mix.residential + mix.civic) return 'civic';
  return 'park';
}

function sampleBlockTerrainStats(poly: Polygon, terrain: TerrainGrid): { meanElev: number; meanSlope: number } {
  const c = centroid(poly);
  let sumE = sampleTerrainElevation(terrain, c.x, c.z);
  let sumS = sampleTerrainSlope(terrain, c.x, c.z);
  const n = poly.length;
  for (const pt of poly) {
    sumE += sampleTerrainElevation(terrain, pt.x, pt.z);
    sumS += sampleTerrainSlope(terrain, pt.x, pt.z);
  }
  return {
    meanElev: sumE / (n + 1),
    meanSlope: sumS / (n + 1),
  };
}

// ---------------------------------------------------------------------------
// Main Stage: Blocks & Frontage-Aware Parcels
// ---------------------------------------------------------------------------

function expandPolygonRadial(poly: Polygon, cx: number, cz: number, pad: number): Polygon {
  return poly.map((pt) => {
    const dx = pt.x - cx;
    const dz = pt.z - cz;
    const len = Math.hypot(dx, dz);
    if (len < GEO_EPS) return pt;
    const s = (len + pad) / len;
    return v(cx + dx * s, cz + dz * s);
  });
}

export function generateParcels(
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  roadsOut: RoadsStageOutput,
  gradingOut?: GradingStageOutput,
): ParcelsStageOutput {
  const terrain = gradingOut?.terrain ?? terrainOut.terrain;
  const roadEdges = gradingOut?.roadEdges ?? roadsOut.roadEdges;
  const intersections = gradingOut?.intersections ?? roadsOut.intersections;
  const { river, coast, cityWalls, shorelineCurve } = terrainOut;
  const half = spec.size / 2;
  const site: Bounds = { minX: -half, maxX: half, minZ: -half, maxZ: half };
  const fort = spec.geography.fortifications;

  // 1. Extract planar block faces (dead-end filaments pruned, bridges/expressways exempt!)
  const extracted = extractFaces(roadsOut.planarGraph, site, 110, 10);

  // 2. Gather ALL obstacle corridors (ground roads + filleted/roundabout junctions + river + coast + walls/barbicans/moat)
  const groundRoads = roadEdges.filter(
    (e) => !e.isBridge && !e.elevated && e.layer === 0 && e.corridorPolygon.length >= 3,
  );
  const corridorPolygons: Polygon[] = groundRoads.map((e) => e.corridorPolygon);

  for (const ix of intersections) {
    if (ix.junctionPolygon.length >= 3) {
      const pad = ix.kind === 'roundabout' ? 3.2 : 1.6;
      corridorPolygons.push(expandPolygonRadial(ix.junctionPolygon, ix.x, ix.z, pad));
    }
  }

  if (river.enabled && river.bankBufferPolygon.length >= 3) {
    corridorPolygons.push(river.bankBufferPolygon);
  }
  if (river.enabled && river.branches && river.branches.length > 0) {
    for (const br of river.branches) {
      if (br.bankBufferPolygon.length >= 3) corridorPolygons.push(br.bankBufferPolygon);
    }
  }

  if (coast?.enabled && coast.waterPolygon.length >= 3) {
    corridorPolygons.push(coast.waterPolygon);
    if (shorelineCurve && shorelineCurve.length >= 2) {
      const shoreBuf = bufferPolyline(shorelineCurve, 8.5, 3);
      if (shoreBuf) corridorPolygons.push(shoreBuf);
    }
  }

  if (cityWalls?.enabled) {
    for (const seg of cityWalls.wallSegments) {
      const wallBuf = bufferPolyline(
        [v(seg.start.x, seg.start.z), v(seg.end.x, seg.end.z)],
        (seg.baseWidth ?? seg.width) * 0.5 + 7.5,
        3,
      );
      if (wallBuf) corridorPolygons.push(wallBuf);
    }
    if (cityWalls.barbicans) {
      for (const barb of cityWalls.barbicans) {
        for (const seg of barb.wallSegments) {
          const bBuf = bufferPolyline(
            [v(seg.start.x, seg.start.z), v(seg.end.x, seg.end.z)],
            (seg.baseWidth ?? seg.width) * 0.5 + 5.5,
            3,
          );
          if (bBuf) corridorPolygons.push(bBuf);
        }
      }
    }
    if (cityWalls.moatPolygon) {
      for (const mp of cityWalls.moatPolygon) {
        if (mp.length >= 3) corridorPolygons.push(mp);
      }
    }
  }

  const indexedRoads: IndexedRoad[] = groundRoads.map((edge) => ({
    edge,
    bounds: boundsOf(edge.corridorPolygon),
    reach: edge.width * 0.5 + edge.sidewalkWidth + 8.0,
  }));

  const blocks: CityBlock[] = [];
  const usedBlockIds = new Set<string>();

  for (const face of extracted.faces) {
    const carved = subtractCorridors(face.polygon, corridorPolygons, 105);
    if (carved.shapes.length === 0) continue;

    const sortedShapes = carved.shapes
      .slice()
      .sort((a, b) => polygonArea(b.outer) - polygonArea(a.outer));

    for (let k = 0; k < sortedShapes.length; k++) {
      const shape = sortedShapes[k];
      const poly = ensureCCW(shape.outer);
      const area = polygonArea(poly);
      if (area < 110 || !isSimple(poly)) continue;

      const c = centroid(poly);
      // Reject any fragment inside river channel, ocean bay, or moat
      if (river.enabled) {
        const rs = sampleRiverDistance(c.x, c.z, river);
        if (rs.distance < rs.halfWidth + 4) continue;
      }
      if (coast?.enabled && shorelineCurve) {
        const cs = sampleCoastDistance(c.x, c.z, spec, shorelineCurve);
        if (cs.signedDistance < 6) continue;
      }
      if (cityWalls?.enabled && cityWalls.moatPolygon) {
        if (cityWalls.moatPolygon.some((mp) => pointInPolygon(mp, c.x, c.z, 2))) continue;
      }

      let id = k === 0 ? face.id : `${face.id}.${k}`;
      while (usedBlockIds.has(id)) id = `${id}.x`;
      usedBlockIds.add(id);

      const district = classifyDistrict(c.x, c.z, spec);
      const stats = sampleBlockTerrainStats(poly, terrain);

      const nearRiver = river.enabled
        ? sampleRiverDistance(c.x, c.z, river).distance < river.width * 0.5 + 48
        : false;
      const nearCoast =
        coast?.enabled && shorelineCurve
          ? sampleCoastDistance(c.x, c.z, spec, shorelineCurve).signedDistance < 60
          : false;
      const isWaterfront = nearRiver || nearCoast;

      // In walled ancient cities, keep outside-the-walls countryside natural woodland/hills
      // (skip giant hollow outer-moat donut rings so they can never be paved as solid plazas or claim inner landmarks!).
      const outsideVerts = fort?.enabled
        ? poly.filter(
            (pt) => Math.abs(pt.x) > fort.wallRadiusX - 6 || Math.abs(pt.z) > fort.wallRadiusZ - 6,
          ).length
        : 0;
      const outsideWalledCity =
        Boolean(fort?.enabled) &&
        (Math.abs(c.x) > fort!.wallRadiusX - 8 ||
          Math.abs(c.z) > fort!.wallRadiusZ - 8 ||
          outsideVerts > poly.length * 0.5);

      if (outsideWalledCity && (shape.holes.length > 0 || area > 25_000)) {
        continue;
      }

      const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
      const hasLandmarkInside =
        !outsideWalledCity &&
        shape.holes.length === 0 &&
        area <= 20_000 &&
        spec.landmarks.some((lm) => pointInPolygon(poly, lm.position[0], lm.position[1], 16));
      const hasFountainInside = Boolean(
        terrainOut.fountains?.some((f) => pointInPolygon(poly, f.x, f.z, f.radius)),
      );
      const parkRoll = sample(spec.seed, 'block_park', id);
      const isParkBlock =
        outsideWalledCity ||
        hasFountainInside ||
        (isChicagoLoop && district.style === 'waterfront_park' && !hasLandmarkInside) ||
        (!hasLandmarkInside &&
          (district.style === 'waterfront_park'
            ? parkRoll < 0.68
            : stats.meanSlope > STEEP_PARK_SLOPE));
      const isUrbanGround = Boolean(
        isChicagoLoop && !isParkBlock && district.style !== 'waterfront_park',
      );

      blocks.push({
        id,
        districtId: district.id,
        rawFace: face.polygon,
        polygon: poly,
        holes: shape.holes,
        area,
        centroid: c,
        meanElevation: stats.meanElev,
        meanSlope: stats.meanSlope,
        isWaterfront,
        isParkBlock,
        ...(isUrbanGround ? { isUrbanGround: true } : {}),
      });
    }
  }

  // 2B. V4 Savannah-Style Cellular Pocket Squares & Cerdà Neighborhood Plazas
  // Replaces the old `targetUseMix.park * 0.2` choke that left 0/44 urban blocks as breathing voids!
  const voidRatio = spec.morphology?.voidRatio ?? 0.18;
  const grainDiversity = spec.morphology?.parcelGrainDiversity ?? 0.75;
  if (voidRatio > 0.02) {
    const landmarkBlocks = new Set<string>();
    for (const blk of blocks) {
      if (
        spec.landmarks.some((lm) => pointInPolygon(blk.polygon, lm.position[0], lm.position[1], 24))
      ) {
        landmarkBlocks.add(blk.id);
      }
    }

    const chosenPocketCentroids: Vec2[] = [];
    for (const district of spec.districts) {
      if (district.style === 'waterfront_park') continue;
      const urbanCandidates = blocks.filter((b) => {
        if (b.districtId !== district.id || b.isParkBlock || b.holes.length > 0) return false;
        if (landmarkBlocks.has(b.id)) return false;
        if (b.area < 320 || b.area > 5800) return false;
        if (
          fort?.enabled &&
          (Math.abs(b.centroid.x) > fort.wallRadiusX - 18 ||
            Math.abs(b.centroid.z) > fort.wallRadiusZ - 18)
        ) {
          return false;
        }
        return true;
      });
      if (urbanCandidates.length < 4) continue;

      const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
      const targetCount =
        isChicagoLoop && district.style === 'coastal_cbd'
          ? 1
          : Math.max(
              1,
              Math.round(urbanCandidates.length * clamp(voidRatio * 0.72, 0.1, 0.22)),
            );
      const minSpacing = fort?.enabled ? 78 : 92;

      // Score blocks favoring compact neighborhood-scale squares evenly dispersed across the district
      const scored = urbanCandidates
        .map((blk) => ({
          blk,
          pref:
            (blk.area >= 480 && blk.area <= 2800 ? 1.0 : 0.45) +
            sample(spec.seed, 'savannah_sq', blk.id) * 0.85,
        }))
        .sort((a, b) => b.pref - a.pref);

      let picked = 0;
      for (const { blk } of scored) {
        if (picked >= targetCount) break;
        const farEnough = chosenPocketCentroids.every(
          (pt) => dist(pt, blk.centroid) >= minSpacing,
        );
        if (!farEnough) continue;
        blk.isParkBlock = true;
        blk.isPocketPark = true;
        blk.isUrbanGround = false;
        chosenPocketCentroids.push(blk.centroid);
        picked++;
      }
      // Guarantee at least 1 pocket square in major urban districts (>= 8 blocks) even if tight
      if (picked === 0 && urbanCandidates.length >= 8 && scored.length > 0) {
        scored[0].blk.isParkBlock = true;
        scored[0].blk.isPocketPark = true;
        scored[0].blk.isUrbanGround = false;
        chosenPocketCentroids.push(scored[0].blk.centroid);
      }
    }
  }

  // 3. Subdivide each block into asymmetric Conzen/Busquets frontage-aware lots
  const lockedIds = new Set(spec.locks.map((l) => l.entityId));
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const parcels: CityParcel[] = [];
  const usedParcelIds = new Set<string>();

  for (const block of blocks) {
    // Never turn a holed donut block directly into a solid hole-free parcel
    if (block.holes.length > 0 && block.isParkBlock) continue;

    const district = spec.districts.find((d) => d.id === block.districtId) ?? spec.districts[0];
    const arch = getGridArchetype(district.archetypeId ?? spec.morphology?.archetypeId);
    const target = targetsForStyle(
      district.style,
      Boolean(fort?.enabled),
      arch?.lotConsolidationProb,
      spec.geography.cityLayoutMode === 'chicago_loop',
    );
    const subLots: SubdividedLot[] = block.isParkBlock
      ? [{ polygon: block.polygon, isConsolidated: false }]
      : subdivideBlockParcels(
          block.polygon,
          indexedRoads,
          target,
          spec.seed,
          block.id,
          grainDiversity,
          0,
        );

    for (const lot of subLots) {
      const poly = ensureCCW(lot.polygon);
      const area = polygonArea(poly);
      if (area < 75 || !isSimple(poly)) continue;

      const c = centroid(poly);
      const elev = sampleTerrainElevation(terrain, c.x, c.z);
      const slope = sampleTerrainSlope(terrain, c.x, c.z);
      const frontage = findParcelFrontage(poly, indexedRoads);

      let pid = stableSpatialId('pcl', c.x, c.z, 6);
      let suffix = 1;
      while (usedParcelIds.has(pid)) pid = `${pid}.${suffix++}`;
      usedParcelIds.add(pid);

      const parcelOutsideWalls =
        Boolean(fort?.enabled) &&
        (Math.abs(c.x) > fort!.wallRadiusX - 8 ||
          Math.abs(c.z) > fort!.wallRadiusZ - 8 ||
          poly.some(
            (pt) => Math.abs(pt.x) > fort!.wallRadiusX - 4 || Math.abs(pt.z) > fort!.wallRadiusZ - 4,
          ));

      let landUse = chooseParcelLandUse(
        district,
        block.isParkBlock || parcelOutsideWalls,
        Boolean(block.isPocketPark) && !parcelOutsideWalls,
        spec.seed,
        pid,
      );
      // Keep Chicago Grant & Millennium Park green lawn strictly green 'park' (Buckingham Fountain & bosques!)
      if (
        spec.geography.cityLayoutMode === 'chicago_loop' &&
        district.style === 'waterfront_park' &&
        block.isParkBlock
      ) {
        landUse = 'park';
      }
      // Giant park blocks (> 12,000 m^2) or countryside outside walls are always green 'park', never paved 'plaza'
      if (landUse === 'plaza' && (parcelOutsideWalls || area > 12_000 || block.holes.length > 0)) {
        landUse = 'park';
      }

      const depth = area / Math.max(frontage.frontageWidth, 1);
      const locked = lockedIds.has(pid) || lockedIds.has(block.id) || lockedIds.has(district.id);

      parcels.push({
        id: pid,
        blockId: block.id,
        districtId: district.id,
        style: district.style,
        landUse,
        polygon: poly,
        area,
        centroid: c,
        elevation: elev,
        slope,
        frontEdge: frontage.frontEdge,
        frontNormal: frontage.frontNormal,
        frontageWidth: frontage.frontageWidth,
        depth,
        frontRoadId: frontage.frontRoadId,
        ...(frontage.frontRoadTier ? { frontRoadTier: frontage.frontRoadTier } : {}),
        ...(frontage.isCornerLot ? { isCornerLot: true } : {}),
        ...(lot.isConsolidated ? { isConsolidated: true } : {}),
        ...(locked ? { locked: true } : {}),
      });
    }
  }

  // 4. Bind explicit LandmarkSpecs to their closest eligible inner-city parcels
  const claimedParcels = new Set<string>();
  for (const lm of spec.landmarks) {
    let bestParcel: CityParcel | null = null;
    let bestD = Infinity;
    for (const p of parcels) {
      if (claimedParcels.has(p.id)) continue;
      // Reject giant park sheets, hollow donut blocks, or non-convex centroids outside the parcel polygon
      if (p.area > 15_000) continue;
      if ((blockById.get(p.blockId)?.holes.length ?? 0) > 0) continue;
      if (!pointInPolygon(p.polygon, p.centroid.x, p.centroid.z, -0.1)) continue;
      if (
        fort?.enabled &&
        (Math.abs(p.centroid.x) > fort.wallRadiusX - 12 ||
          Math.abs(p.centroid.z) > fort.wallRadiusZ - 12 ||
          p.polygon.some(
            (pt) => Math.abs(pt.x) > fort.wallRadiusX - 4 || Math.abs(pt.z) > fort.wallRadiusZ - 4,
          ))
      ) {
        continue;
      }
      const d = Math.hypot(p.centroid.x - lm.position[0], p.centroid.z - lm.position[1]);
      if (d < bestD) {
        bestD = d;
        bestParcel = p;
      }
    }
    if (bestParcel && bestD < Math.max(150, lm.radius * 4.5)) {
      claimedParcels.add(bestParcel.id);
      bestParcel.landmarkId = lm.id;
      bestParcel.landUse = lm.kind === 'plaza' || lm.kind === 'bridge_plaza' ? 'plaza' : 'landmark';
      if (lockedIds.has(lm.id)) bestParcel.locked = true;
    }
  }

  return { blocks, parcels };
}
