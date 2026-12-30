/**
 * Automated 2.5D Spatial, Classical 《营造法式》 & CS2 Municipal Road Invariant Verifier (V3).
 *
 * Enforces 4-corner footprint safety across terrain, hydrology, city walls/barbicans, roads,
 * expressways, and ramps, plus all 12 V3 architectural & road engineering invariants with
 * machine-readable `suggestedOps?: PatchOp[]` for closed-loop Agent self-repair.
 */
import {
  boundsOf,
  boundsOverlap,
  distanceToSegment,
  isSimple,
  pointInPolygon,
  segmentsProperlyIntersect,
  v,
  type Vec2,
} from '../geom/polygon';
import {
  sampleTerrainElevation,
  sampleTerrainTriangleElevation,
  type BuildingInstance,
  type CityScene,
  type RoadEdge,
  type ValidationIssue,
  type ValidationReport,
} from '../schema/scene';
import { isJuzheMonotonicConcave } from './yingzao';

export interface ValidateOptions {
  strict?: boolean;
}

function isFiniteNum(n: number): boolean {
  return Number.isFinite(n);
}

function footprintSamplePts(b: BuildingInstance): Vec2[] {
  return [v(b.center.x, b.center.z), ...b.footprint];
}

/** Runs all hard spatial, numeric, 《营造法式》, and CS2 road invariants on a compiled 2.5D CityScene. */
export function validateCityScene(
  scene: Omit<CityScene, 'validation'>,
  options?: ValidateOptions,
): ValidationReport {
  const strict = Boolean(options?.strict);
  const issues: ValidationIssue[] = [];

  // 1. Non-empty urban layers
  if (
    scene.roadEdges.length === 0 ||
    scene.blocks.length === 0 ||
    scene.parcels.length === 0 ||
    scene.buildings.length === 0
  ) {
    issues.push({
      code: 'NON_EMPTY_CITY',
      severity: 'error',
      message: `Incomplete city output: roads=${scene.roadEdges.length}, blocks=${scene.blocks.length}, parcels=${scene.parcels.length}, buildings=${scene.buildings.length}`,
      advice: 'Ensure district density > 0, world size >= 300m, and terrain slopes stay below cliff limit.',
    });
  }

  // 2. Finite coordinates across terrain, roads, bridges, retaining walls, buildings & props
  let nonFiniteCount = 0;
  for (const e of scene.terrain.elevations) {
    if (!isFiniteNum(e)) nonFiniteCount++;
  }
  for (const m of scene.terrain.moisture) {
    if (!isFiniteNum(m)) nonFiniteCount++;
  }
  for (const s of scene.terrain.sediment) {
    if (!isFiniteNum(s)) nonFiniteCount++;
  }
  for (const r of scene.roadEdges) {
    for (const pt of r.points) {
      if (!isFiniteNum(pt.x) || !isFiniteNum(pt.y) || !isFiniteNum(pt.z)) nonFiniteCount++;
    }
  }
  for (const b of scene.buildings) {
    if (!isFiniteNum(b.center.x) || !isFiniteNum(b.center.y) || !isFiniteNum(b.center.z)) {
      nonFiniteCount++;
    }
    for (const p of b.parts) {
      if (!isFiniteNum(p.x) || !isFiniteNum(p.baseY) || !isFiniteNum(p.z) || !isFiniteNum(p.height)) {
        nonFiniteCount++;
      }
    }
  }
  for (const pr of scene.props) {
    if (!isFiniteNum(pr.position.x) || !isFiniteNum(pr.position.y) || !isFiniteNum(pr.position.z)) {
      nonFiniteCount++;
    }
  }
  if (nonFiniteCount > 0) {
    issues.push({
      code: 'FINITE_COORDINATES',
      severity: 'error',
      message: `Detected ${nonFiniteCount} NaN/Infinity coordinate values in compiled scene`,
      advice: 'Check division-by-zero guards in terrain erosion, fillet solver, and massing stages.',
    });
  }

  // 3. Zero building footprints (center + 4 corners) inside river water surface (including Y-branches!)
  if (scene.river.enabled) {
    const riverWaterPolys = [
      ...(scene.river.waterPolygon.length >= 3 ? [scene.river.waterPolygon] : []),
      ...(scene.river.branches ?? [])
        .filter((br) => br.waterPolygon.length >= 3)
        .map((br) => br.waterPolygon),
    ];
    if (riverWaterPolys.length > 0) {
      const wetBuildings: string[] = [];
      for (const b of scene.buildings) {
        const pts = footprintSamplePts(b);
        if (riverWaterPolys.some((wp) => pts.some((pt) => pointInPolygon(wp, pt.x, pt.z, -0.1)))) {
          wetBuildings.push(b.id);
        }
      }
      if (wetBuildings.length > 0) {
        issues.push({
          code: 'BUILDING_IN_RIVER',
          severity: 'error',
          message: `${wetBuildings.length} building(s) have footprint corners inside the river channel`,
          entityIds: wetBuildings.slice(0, 10),
          advice: 'Subtract river.bankBufferPolygon (and river.branches) from blocks and enforce riverbank setback on footprints.',
        });
      }
    }
  }

  // 3b. Zero building footprints inside ocean bay water surface
  if (scene.coast?.enabled && scene.coast.waterPolygon.length >= 3) {
    const oceanBuildings: string[] = [];
    for (const b of scene.buildings) {
      if (footprintSamplePts(b).some((pt) => pointInPolygon(scene.coast!.waterPolygon, pt.x, pt.z, -0.1))) {
        oceanBuildings.push(b.id);
      }
    }
    if (oceanBuildings.length > 0) {
      issues.push({
        code: 'BUILDING_IN_OCEAN',
        severity: 'error',
        message: `${oceanBuildings.length} building(s) overlap the ocean bay water polygon`,
        entityIds: oceanBuildings.slice(0, 10),
        advice: 'Subtract coast.waterPolygon and shoreline buffer from blocks before parceling.',
      });
    }
  }

  // 3c. Zero building footprints inside ancient moat or colliding with city walls / barbicans
  if (scene.cityWalls?.enabled) {
    const moatBuildings: string[] = [];
    const wallBuildings: string[] = [];
    const allWallSegs = [
      ...scene.cityWalls.wallSegments,
      ...(scene.cityWalls.barbicans?.flatMap((bb) => bb.wallSegments) ?? []),
    ];

    for (const b of scene.buildings) {
      const pts = footprintSamplePts(b);
      if (
        scene.cityWalls.moatPolygon?.some((mp) =>
          pts.some((pt) => pointInPolygon(mp, pt.x, pt.z, -0.1)),
        )
      ) {
        moatBuildings.push(b.id);
      }
      let hitWall = false;
      for (const seg of allWallSegs) {
        const minClear = (seg.baseWidth ?? seg.width) * 0.5 + 0.4;
        for (const pt of pts) {
          const d = distanceToSegment(
            pt.x,
            pt.z,
            v(seg.start.x, seg.start.z),
            v(seg.end.x, seg.end.z),
          );
          if (d < minClear) {
            hitWall = true;
            break;
          }
        }
        if (hitWall) break;
      }
      if (hitWall) wallBuildings.push(b.id);
    }

    if (moatBuildings.length > 0) {
      issues.push({
        code: 'BUILDING_IN_MOAT',
        severity: 'error',
        message: `${moatBuildings.length} building(s) overlap the city moat`,
        entityIds: moatBuildings.slice(0, 10),
        advice: 'Subtract cityWalls.moatPolygon from blocks before parceling.',
      });
    }
    if (wallBuildings.length > 0) {
      issues.push({
        code: 'BUILDING_ON_CITY_WALL',
        severity: 'error',
        message: `${wallBuildings.length} building(s) collide with fortified city wall or barbican segments`,
        entityIds: wallBuildings.slice(0, 10),
        advice: 'Subtract buffered cityWalls & barbican segments from blocks and maintain inner ring clearance.',
      });
    }
  }

  // 4. Zero building footprints inside ground road corridors
  const groundRoadCorridors = scene.roadEdges
    .filter((r) => !r.isBridge && !r.elevated && r.layer === 0 && r.corridorPolygon.length >= 3)
    .map((r) => ({ id: r.id, poly: r.corridorPolygon, bounds: boundsOf(r.corridorPolygon) }));

  const roadOverlapBuildings: string[] = [];
  for (const b of scene.buildings) {
    const pts = footprintSamplePts(b);
    const bBox = boundsOf(pts);
    let hitRoad = false;
    for (const rc of groundRoadCorridors) {
      if (!boundsOverlap(bBox, rc.bounds, 0)) continue;
      if (pts.some((pt) => pointInPolygon(rc.poly, pt.x, pt.z, -0.05))) {
        hitRoad = true;
        break;
      }
    }
    if (hitRoad) roadOverlapBuildings.push(b.id);
  }
  if (roadOverlapBuildings.length > 0) {
    issues.push({
      code: 'BUILDING_ON_ROAD',
      severity: 'error',
      message: `${roadOverlapBuildings.length} building(s) overlap ground road corridors`,
      entityIds: roadOverlapBuildings.slice(0, 10),
      advice: 'Ensure blocks subtract all ground road corridors via subtractCorridors() before parceling.',
    });
  }

  // 4b. Zero buildings colliding with elevated expressway viaducts OR Elevated Steel "L" Loop rails
  const expresswayEdges = scene.roadEdges.filter(
    (r) => r.tier === 'expressway' || r.tier === 'elevated_rail',
  );
  if (expresswayEdges.length > 0) {
    const viaductCollisions: string[] = [];
    for (const b of scene.buildings) {
      const pts = footprintSamplePts(b);
      let hit = false;
      for (const e of expresswayEdges) {
        const minClear = e.width * 0.5 + (e.tier === 'elevated_rail' ? 1.0 : 1.8);
        for (const pt of pts) {
          for (let i = 0; i < e.points.length - 1; i++) {
            const d = distanceToSegment(
              pt.x,
              pt.z,
              v(e.points[i].x, e.points[i].z),
              v(e.points[i + 1].x, e.points[i + 1].z),
            );
            if (d < minClear) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit) break;
      }
      if (hit) viaductCollisions.push(b.id);
    }
    if (viaductCollisions.length > 0) {
      issues.push({
        code: 'BUILDING_ON_EXPRESSWAY',
        severity: 'error',
        message: `${viaductCollisions.length} building(s) collide with elevated expressway viaduct clearance corridor`,
        entityIds: viaductCollisions.slice(0, 10),
        advice: 'Include buffered expressway corridors in building footprint clearance checks.',
      });
    }
  }

  // 4c (V3 #11). Zero buildings colliding with sloped expressway ramps (`BUILDING_ON_RAMP`)
  const rampEdges = scene.roadEdges.filter((r) => r.tier === 'ramp');
  if (rampEdges.length > 0) {
    const rampCollisions: string[] = [];
    for (const b of scene.buildings) {
      const pts = footprintSamplePts(b);
      let hit = false;
      for (const e of rampEdges) {
        const minClear = e.width * 0.5 + 1.8;
        for (const pt of pts) {
          for (let i = 0; i < e.points.length - 1; i++) {
            const d = distanceToSegment(
              pt.x,
              pt.z,
              v(e.points[i].x, e.points[i].z),
              v(e.points[i + 1].x, e.points[i + 1].z),
            );
            if (d < minClear) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit) break;
      }
      if (hit) rampCollisions.push(b.id);
    }
    if (rampCollisions.length > 0) {
      issues.push({
        code: 'BUILDING_ON_RAMP',
        severity: 'error',
        message: `${rampCollisions.length} building(s) collide with expressway ramp clearance corridor`,
        entityIds: rampCollisions.slice(0, 10),
        advice: 'Include buffered tier=ramp corridors in building footprint clearance checks.',
      });
    }
  }

  // 5. Valid parcel frontage vectors on all buildable parcels
  const badFrontage: string[] = [];
  for (const p of scene.parcels) {
    if (p.landUse === 'park' || p.landUse === 'plaza') continue;
    const nLen = Math.hypot(p.frontNormal.x, p.frontNormal.z);
    if (p.frontageWidth <= 1.0 || Math.abs(nLen - 1) > 0.05) {
      badFrontage.push(p.id);
    }
  }
  if (badFrontage.length > 0) {
    issues.push({
      code: 'PARCEL_FRONTAGE_VALID',
      severity: 'error',
      message: `${badFrontage.length} buildable parcel(s) have invalid frontEdge width or non-unit frontNormal`,
      entityIds: badFrontage.slice(0, 10),
      advice: 'Ensure frontage-aware parcel subdivision assigns normalized outward frontNormal vectors.',
    });
  }

  // 6. Grounded 3-band terrain plinths (zero floating corners on sloped terrain)
  const floatingBuildings: string[] = [];
  for (const b of scene.buildings) {
    if (b.plinthBands.length === 0) {
      floatingBuildings.push(b.id);
      continue;
    }
    let lowestPlinthY = Infinity;
    for (const band of b.plinthBands) {
      if (band.baseY < lowestPlinthY) lowestPlinthY = band.baseY;
    }
    let minCornerTerrain = sampleTerrainElevation(scene.terrain, b.center.x, b.center.z);
    for (const pt of b.footprint) {
      const ty = sampleTerrainElevation(scene.terrain, pt.x, pt.z);
      if (ty < minCornerTerrain) minCornerTerrain = ty;
    }
    if (lowestPlinthY > minCornerTerrain + 0.05) {
      floatingBuildings.push(b.id);
    }
  }
  if (floatingBuildings.length > 0) {
    issues.push({
      code: 'PLINTH_GROUNDED',
      severity: 'error',
      message: `${floatingBuildings.length} building(s) have plinth bases above lowest footprint terrain corner`,
      entityIds: floatingBuildings.slice(0, 10),
      advice: 'Embed lowest plinth band strictly below min(footprint corner elevations).',
    });
  }

  // 7. Bridge & viaduct clearance above water surface
  if (scene.bridges.length > 0 && scene.terrain.waterLevel > 0) {
    const lowBridges: string[] = [];
    for (const brg of scene.bridges) {
      const midPt = brg.deckPoints[Math.floor(brg.deckPoints.length / 2)];
      if (!midPt || midPt.y < scene.terrain.waterLevel + 2.5) {
        lowBridges.push(brg.id);
      }
    }
    if (lowBridges.length > 0) {
      issues.push({
        code: 'BRIDGE_CLEARANCE',
        severity: 'error',
        message: `${lowBridges.length} bridge(s) have insufficient vertical clearance above waterLevel`,
        entityIds: lowBridges,
        advice: 'Raise mid-span bridge deck arch above terrain.waterLevel + 3.5m.',
      });
    }
  }

  // -------------------------------------------------------------------------
  // V3 Classical 《营造法式》 Invariants (#1 - #6)
  // -------------------------------------------------------------------------
  const oddBayBad: string[] = [];
  const caiGradeBad: string[] = [];
  const colPropBad: string[] = [];
  const juzheBad: string[] = [];

  for (const b of scene.buildings) {
    const yz = b.yingzao;
    if (yz) {
      // V3 #1: YINGZAO_ODD_BAYS
      if (
        yz.bays % 2 !== 1 ||
        yz.bays < 1 ||
        yz.bays > 9 ||
        !(yz.mingJian > yz.ciJian && yz.ciJian > yz.shaoJian)
      ) {
        oddBayBad.push(b.id);
      }
      // V3 #2: YINGZAO_CAI_GRADE_MATCH
      if ((b.typology === 'imperial_hall' || b.typology === 'pagoda') && yz.caiGrade > 3) {
        caiGradeBad.push(b.id);
      }
      if (
        (b.typology === 'siheyuan_compound' ||
          b.typology === 'pitched_old_town' ||
          b.typology === 'mansion_multi_court' ||
          b.typology === 'qilou_shophouse') &&
        yz.caiGrade < 5
      ) {
        caiGradeBad.push(b.id);
      }
      // V3 #3: YINGZAO_COL_PROPORTION
      const slenderness = yz.colHeight / Math.max(1e-4, yz.colDiam);
      if (yz.colHeight > yz.mingJian * 1.02 || slenderness < 8.0 || slenderness > 15.0) {
        colPropBad.push(b.id);
      }
      // V3 #4: YINGZAO_JUZHE_CONCAVE
      if (!isJuzheMonotonicConcave(yz.purlins)) {
        juzheBad.push(b.id);
      }
    }

    for (const part of b.parts) {
      if (part.roofProfile && !isJuzheMonotonicConcave(part.roofProfile.purlins)) {
        juzheBad.push(b.id);
        break;
      }
    }
  }

  if (oddBayBad.length > 0) {
    issues.push({
      code: 'YINGZAO_ODD_BAYS',
      severity: 'error',
      message: `${oddBayBad.length} classical building(s) violate odd-bay count or mingJian > ciJian > shaoJian`,
      entityIds: oddBayBad.slice(0, 10),
      advice: 'Ensure solveYingzaoStructure() assigns odd bays (1/3/5/7/9) with monotonic bay taper.',
    });
  }
  if (caiGradeBad.length > 0) {
    issues.push({
      code: 'YINGZAO_CAI_GRADE_MATCH',
      severity: 'error',
      message: `${caiGradeBad.length} classical building(s) violate Yingzao Cai grade hierarchy (imperial <= 3, residential >= 5)`,
      entityIds: caiGradeBad.slice(0, 10),
      advice: 'Keep imperial halls/pagodas in Cai grades 1-3 and residential Siheyuan in grades 5-8.',
      suggestedOps: [{ op: 'set_ancient_standards', patch: { imperialCaiGrade: 1, residentialCaiGrade: 6 } }],
    });
  }
  if (colPropBad.length > 0) {
    issues.push({
      code: 'YINGZAO_COL_PROPORTION',
      severity: 'error',
      message: `${colPropBad.length} classical building(s) violate column proportions ("柱高不过明间广", 8..15x diameter)`,
      entityIds: colPropBad.slice(0, 10),
      advice: 'Clamp colHeight <= mingJian and colHeight/colDiam within [8.5, 14.5].',
    });
  }
  if (juzheBad.length > 0) {
    issues.push({
      code: 'YINGZAO_JUZHE_CONCAVE',
      severity: 'error',
      message: `${juzheBad.length} classical roof profile(s) fail strictly monotonically concave Juzhe purlin slope`,
      entityIds: juzheBad.slice(0, 10),
      advice: 'Generate purlin stations via buildJuzhePurlins() with strictly increasing slope eave -> ridge.',
      suggestedOps: [{ op: 'set_ancient_standards', patch: { juzheStrength: 0.75 } }],
    });
  }

  // V3 #5: YINGZAO_SOUTH_FACING (>= 85% south-facing classical compounds when strictSouthFacing enabled)
  if (
    scene.spec.geography.fortifications?.enabled &&
    scene.spec.ancientStandards?.enabled !== false &&
    scene.spec.ancientStandards?.strictSouthFacing !== false
  ) {
    const classicalCompounds = scene.buildings.filter(
      (b) =>
        b.yingzao &&
        (b.typology === 'siheyuan_compound' ||
          b.typology === 'imperial_hall' ||
          b.typology === 'mansion_multi_court'),
    );
    if (classicalCompounds.length > 0) {
      const southCount = classicalCompounds.filter((b) => b.yingzao?.southFacing).length;
      const ratio = southCount / classicalCompounds.length;
      if (ratio < 0.85) {
        issues.push({
          code: 'YINGZAO_SOUTH_FACING',
          severity: 'error',
          message: `Only ${(ratio * 100).toFixed(1)}% of classical compounds are south-facing (坐北朝南 target >= 85%)`,
          advice: 'Align classical Siheyuan & imperial hall main axes to rotY = 0 (North hall facing South).',
          suggestedOps: [{ op: 'set_ancient_standards', patch: { strictSouthFacing: true } }],
        });
      }
    }
  }

  // V3 #6: FORTIFICATION_MOAT_BUFFER (battered walls, horsePathWidth >= 8m, cardinal barbicans)
  if (scene.cityWalls?.enabled) {
    const badWalls = scene.cityWalls.wallSegments.filter(
      (s) =>
        !s.isGateOpening &&
        ((s.baseWidth ?? s.width) <= (s.topWidth ?? s.width) ||
          (s.outerBatter ?? 0.2) >= (s.innerBatter ?? 0.2)),
    );
    const missingHorsePath =
      Boolean(scene.cityWalls.moatPolygon?.length) && (scene.cityWalls.horsePathWidth ?? 0) < 8.0;
    const expectBarbicans =
      scene.spec.ancientStandards?.enabled !== false &&
      scene.spec.ancientStandards?.barbicanEnabled !== false;
    const missingBarbicans =
      expectBarbicans &&
      (scene.cityWalls.barbicans?.length ?? 0) < scene.cityWalls.gatehouses.length;

    if (badWalls.length > 0 || missingHorsePath || missingBarbicans) {
      issues.push({
        code: 'FORTIFICATION_MOAT_BUFFER',
        severity: 'error',
        message: `Fortification geometry violation: unbatteredWalls=${badWalls.length}, horsePathWidth=${scene.cityWalls.horsePathWidth ?? 0}m, barbicans=${scene.cityWalls.barbicans?.length ?? 0}/${scene.cityWalls.gatehouses.length}`,
        advice: 'Enforce asymmetric outer-steep battered walls, 4 cardinal barbicans, and >= 8m 护城马道 moat buffer.',
        suggestedOps: [
          { op: 'set_fortifications', patch: { wallRadiusX: 244, wallRadiusZ: 244, moatWidth: 22 } },
        ],
      });
    }
  }

  // -------------------------------------------------------------------------
  // V3 CS2 Municipal Road Engineering Invariants (#7 - #12)
  // -------------------------------------------------------------------------
  const edgeById = new Map<string, RoadEdge>(scene.roadEdges.map((e) => [e.id, e]));

  // V3 #7: INTERSECTION_FILLET_VALID
  const badFillets: string[] = [];
  for (const ix of scene.intersections) {
    const polyOk = ix.junctionPolygon.length >= 3 && isSimple(ix.junctionPolygon);
    const arcsOk = ix.curbArcs.every((ca) => ca.radius >= 1.49 && ca.points.length >= 2);
    if (!polyOk || !arcsOk) {
      badFillets.push(ix.id);
    }
  }
  if (badFillets.length > 0) {
    issues.push({
      code: 'INTERSECTION_FILLET_VALID',
      severity: 'error',
      message: `${badFillets.length} intersection(s) have non-simple junctionPolygon or invalid curb fillet arcs`,
      entityIds: badFillets.slice(0, 10),
      advice: 'Clamp fillet radius safely to >= 1.5m and guarantee simple CCW junctionPolygon.',
      suggestedOps: [{ op: 'set_road_engineering', patch: { filletScale: 0.85 } }],
    });
  }

  // V3 #8: ROAD_ARM_NO_JUNCTION_OVERLAP
  const badTrims: string[] = [];
  for (const e of scene.roadEdges) {
    if (e.isBridge || e.elevated || e.layer > 0) continue;
    const rawLen = e.rawLength ?? Infinity;
    const totalTrim = (e.trimStart ?? 0) + (e.trimEnd ?? 0);
    if (e.points.length < 2 || totalTrim >= rawLen) {
      badTrims.push(e.id);
    }
  }
  if (badTrims.length > 0) {
    issues.push({
      code: 'ROAD_ARM_NO_JUNCTION_OVERLAP',
      severity: 'error',
      message: `${badTrims.length} road arm(s) have over-trimmed start/end lengths exceeding raw edge length`,
      entityIds: badTrims.slice(0, 10),
      advice: 'Ensure trimStart + trimEnd stays strictly below rawLength - 1.5m.',
      suggestedOps: [{ op: 'set_road_engineering', patch: { filletScale: 0.8 } }],
    });
  }

  // V3 #9: CROSSWALK_OUTSIDE_FILLET
  const badCrosswalks: string[] = [];
  for (const ix of scene.intersections) {
    for (const cw of ix.crosswalks) {
      if (cw.distFromNode === undefined || !cw.armEdgeId) continue;
      const arm = edgeById.get(cw.armEdgeId);
      if (!arm) continue;
      const dFrom = Math.hypot(
        (arm.points[0]?.x ?? 0) - ix.x,
        (arm.points[0]?.z ?? 0) - ix.z,
      );
      const last = arm.points[arm.points.length - 1];
      const dTo = Math.hypot((last?.x ?? 0) - ix.x, (last?.z ?? 0) - ix.z);
      const armTrim = dFrom <= dTo ? (arm.trimStart ?? 0) : (arm.trimEnd ?? 0);
      if (cw.distFromNode < armTrim + 0.6) {
        badCrosswalks.push(ix.id);
        break;
      }
    }
  }
  if (badCrosswalks.length > 0) {
    issues.push({
      code: 'CROSSWALK_OUTSIDE_FILLET',
      severity: 'error',
      message: `${badCrosswalks.length} intersection(s) have crosswalks intruding inside curb fillet arcs`,
      entityIds: badCrosswalks.slice(0, 10),
      advice: 'Offset every crosswalk by at least armTrim + crosswalkSetback (>= 1.0m) from node center.',
      suggestedOps: [{ op: 'set_road_engineering', patch: { crosswalkSetback: 2.0 } }],
    });
  }

  // V3 #10: RAMP_GRADE_LIMIT
  if (rampEdges.length > 0) {
    const maxGradeAllowed =
      (scene.spec.roadEngineering?.maxRoadGrade ?? 0.07) + (strict ? 0.008 : 0.015);
    const steepRamps: string[] = [];
    for (const r of rampEdges) {
      let maxSegGrade = 0;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i];
        const b = r.points[i + 1];
        const dh = Math.hypot(b.x - a.x, b.z - a.z);
        if (dh < 0.5) continue;
        const g = Math.abs(b.y - a.y) / dh;
        if (g > maxSegGrade) maxSegGrade = g;
      }
      if (maxSegGrade > maxGradeAllowed) {
        steepRamps.push(r.id);
      }
    }
    if (steepRamps.length > 0) {
      issues.push({
        code: 'RAMP_GRADE_LIMIT',
        severity: 'error',
        message: `${steepRamps.length} expressway ramp(s) exceed longitudinal grade limit ${(maxGradeAllowed * 100).toFixed(1)}%`,
        entityIds: steepRamps,
        advice: 'Increase horizontal ramp run length so max longitudinal slope stays within maxRoadGrade.',
        suggestedOps: [{ op: 'set_road_engineering', patch: { maxRoadGrade: 0.07 } }],
      });
    }
  }

  // V3 #10b: RAMP_EXPRESSWAY_SELF_CROSS (zero 2D X-crossings between ramps and expressway deck!)
  if (rampEdges.length > 0 && expresswayEdges.length > 0) {
    const crossingRamps: string[] = [];
    for (const r of rampEdges) {
      let crosses = false;
      for (const exp of expresswayEdges) {
        for (let s = 2; s < r.points.length - 1 && !crosses; s++) {
          const r0 = v(r.points[s].x, r.points[s].z);
          const r1 = v(r.points[s + 1].x, r.points[s + 1].z);
          for (let k = 0; k < exp.points.length - 1; k++) {
            const e0 = v(exp.points[k].x, exp.points[k].z);
            const e1 = v(exp.points[k + 1].x, exp.points[k + 1].z);
            if (segmentsProperlyIntersect(r0, r1, e0, e1)) {
              crosses = true;
              break;
            }
          }
        }
      }
      if (crosses) crossingRamps.push(r.id);
    }
    if (crossingRamps.length > 0) {
      issues.push({
        code: 'RAMP_EXPRESSWAY_SELF_CROSS',
        severity: 'error',
        message: `${crossingRamps.length} expressway ramp(s) cross the expressway centerline in 2D`,
        entityIds: crossingRamps,
        advice: 'Keep slip ramps strictly offset on one side of the viaduct without crossing the expressway deck.',
        suggestedOps: [{ op: 'set_road_engineering', patch: { expresswayRamps: true, maxRoadGrade: 0.068 } }],
      });
    }
  }

  // V3 #12: ROAD_TERRAIN_FLUSH (exact triangle-plane check across roadbeds & intersection pads!)
  if (scene.spec.roadEngineering?.roadGradingCutFill !== false) {
    let sumErr = 0;
    let maxErr = 0;
    let sampleCount = 0;
    for (const e of scene.roadEdges) {
      if (e.isBridge || e.elevated || e.layer > 0) continue;
      for (const pt of e.points) {
        const err = Math.abs(pt.y - sampleTerrainTriangleElevation(scene.terrain, pt.x, pt.z));
        sumErr += err;
        if (err > maxErr) maxErr = err;
        sampleCount++;
      }
    }

    const buriedIntersections: string[] = [];
    for (const ix of scene.intersections) {
      const centerTriY = sampleTerrainTriangleElevation(scene.terrain, ix.x, ix.z);
      const centerErr = Math.abs(ix.y - centerTriY);
      if (centerErr > maxErr) maxErr = centerErr;
      const poly = ix.junctionPolygon;
      if (poly.length >= 3) {
        let perimSum = 0;
        for (const p of poly) perimSum += sampleTerrainTriangleElevation(scene.terrain, p.x, p.z);
        const avgPerim = perimSum / poly.length;
        // Detect un-graded hill humps poking above junction perimeter plane (> 0.18m exceeds road lift!)
        if (centerTriY - avgPerim > 0.18) {
          buriedIntersections.push(ix.id);
        }
      }
    }

    const meanErr = sampleCount > 0 ? sumErr / sampleCount : 0;
    if (meanErr > 0.15 || maxErr > 0.35 || buriedIntersections.length > 0) {
      issues.push({
        code: 'ROAD_TERRAIN_FLUSH',
        severity: 'error',
        message: `Ground road/intersection elevation drift vs rendered terrain triangles: mean=${meanErr.toFixed(3)}m, max=${maxErr.toFixed(3)}m, buriedIntersections=${buriedIntersections.length}`,
        ...(buriedIntersections.length > 0 ? { entityIds: buriedIntersections.slice(0, 10) } : {}),
        advice: 'Grade coplanar pads under all intersections and un-trimmed road spans, then re-sync Y via sampleTerrainTriangleElevation().',
        suggestedOps: [{ op: 'set_road_engineering', patch: { roadGradingCutFill: true } }],
      });
    }
  }

  // -------------------------------------------------------------------------
  // V4 Urban Grids Quantitative Anti-Monotony Gates (#13 - #17)
  // -------------------------------------------------------------------------
  const isAncientWorld = Boolean(scene.spec.geography.fortifications?.enabled);
  const morphSeverity = strict ? 'error' : 'warning';

  const flatSkylineDistricts: string[] = [];
  const typoMonoDistricts: string[] = [];
  const facadeMonoDistricts: string[] = [];

  for (const district of scene.spec.districts) {
    if (district.style === 'waterfront_park') continue;
    const dBlds = scene.buildings.filter((b) => b.districtId === district.id);
    if (dBlds.length < 12) continue;

    // V4 #13: SKYLINE_FLATNESS (height CV < 0.25, or CBD p90/median < 1.75)
    const heights = dBlds.map((b) => b.totalHeight).sort((a, b) => a - b);
    const meanH = heights.reduce((acc, h) => acc + h, 0) / heights.length;
    const varianceH = heights.reduce((acc, h) => acc + (h - meanH) ** 2, 0) / heights.length;
    const cvH = Math.sqrt(varianceH) / Math.max(1e-4, meanH);
    const medianH = heights[Math.floor(heights.length * 0.5)];
    const p90H = heights[Math.min(heights.length - 1, Math.floor(heights.length * 0.9))];
    const p90Ratio = p90H / Math.max(1e-4, medianH);
    const isCbdStyle = district.style === 'cbd' || district.style === 'coastal_cbd';

    if (cvH < 0.25 || (isCbdStyle && p90Ratio < 1.75)) {
      flatSkylineDistricts.push(
        `${district.id}(cv=${cvH.toFixed(2)},p90/p50=${p90Ratio.toFixed(2)})`,
      );
    }

    // V4 #14: TYPOLOGY_MONOCULTURE (dominant share > 72% OR Shannon entropy H_typo < 0.75)
    const typoCounts = new Map<string, number>();
    for (const b of dBlds) typoCounts.set(b.typology, (typoCounts.get(b.typology) ?? 0) + 1);
    let maxTypoShare = 0;
    let shannonH = 0;
    for (const cnt of typoCounts.values()) {
      const p = cnt / dBlds.length;
      if (p > maxTypoShare) maxTypoShare = p;
      if (p > 0) shannonH -= p * Math.log(p);
    }
    if (maxTypoShare > 0.72 || shannonH < 0.75) {
      typoMonoDistricts.push(
        `${district.id}(max=${(maxTypoShare * 100).toFixed(0)}%,H=${shannonH.toFixed(2)})`,
      );
    }

    // V4 #15: FACADE_MONOCULTURE (dominant share > 70% OR < 3 distinct styles modern / < 2 ancient)
    const facadeCounts = new Map<string, number>();
    for (const b of dBlds) {
      facadeCounts.set(b.facadeStyle, (facadeCounts.get(b.facadeStyle) ?? 0) + 1);
    }
    let maxFacadeShare = 0;
    for (const cnt of facadeCounts.values()) {
      const p = cnt / dBlds.length;
      if (p > maxFacadeShare) maxFacadeShare = p;
    }
    const isAncientWard =
      district.style === 'ancient_imperial' ||
      district.style === 'ancient_canal' ||
      (isAncientWorld && district.style === 'old_town');
    const minDistinctFacades = isAncientWard ? 2 : 3;
    if (maxFacadeShare > 0.7 || facadeCounts.size < minDistinctFacades) {
      facadeMonoDistricts.push(
        `${district.id}(max=${(maxFacadeShare * 100).toFixed(0)}%,distinct=${facadeCounts.size})`,
      );
    }
  }

  if (flatSkylineDistricts.length > 0) {
    issues.push({
      code: 'SKYLINE_FLATNESS',
      severity: morphSeverity,
      message: `Tabletop flat skyline detected in ${flatSkylineDistricts.length} major district(s): ${flatSkylineDistricts.join(', ')}`,
      entityIds: flatSkylineDistricts,
      advice:
        'Use multimodal streetwall/midrise/sparse-tower height curves and wider floor spans (minFloors <= 4 in CBD).',
      suggestedOps: [{ op: 'set_morphology', patch: { skylineContrast: 0.88 } }],
    });
  }

  if (typoMonoDistricts.length > 0) {
    issues.push({
      code: 'TYPOLOGY_MONOCULTURE',
      severity: morphSeverity,
      message: `Building typology monoculture in ${typoMonoDistricts.length} major district(s): ${typoMonoDistricts.join(', ')}`,
      entityIds: typoMonoDistricts,
      advice:
        'Mix >= 3-5 architectural typologies per district keyed to parcel grain, road tier, corner status & landUse.',
      suggestedOps: [{ op: 'set_morphology', patch: { typologyMixing: 0.88 } }],
    });
  }

  if (facadeMonoDistricts.length > 0) {
    issues.push({
      code: 'FACADE_MONOCULTURE',
      severity: morphSeverity,
      message: `Architectural facade monoculture in ${facadeMonoDistricts.length} major district(s): ${facadeMonoDistricts.join(', ')}`,
      entityIds: facadeMonoDistricts,
      advice:
        'Apply multi-era facade palettes (>= 3 modern / >= 2 ancient distinct FacadeStyles, max share <= 70%).',
      suggestedOps: [{ op: 'set_morphology', patch: { typologyMixing: 0.88 } }],
    });
  }

  // V4 #16: FIGURE_GROUND_VOID_DEFICIT (0 pocket parks/plazas across >= 10 urban blocks)
  const districtStyleById = new Map(scene.spec.districts.map((d) => [d.id, d.style]));
  const fort = scene.spec.geography.fortifications;
  const urbanBlocks = scene.blocks.filter((blk) => {
    if (districtStyleById.get(blk.districtId) === 'waterfront_park') return false;
    if (
      fort?.enabled &&
      (Math.abs(blk.centroid.x) > fort.wallRadiusX - 10 ||
        Math.abs(blk.centroid.z) > fort.wallRadiusZ - 10)
    ) {
      return false;
    }
    return true;
  });
  if (urbanBlocks.length >= 10) {
    const pocketVoidBlocks = urbanBlocks.filter((blk) => blk.isPocketPark || blk.isParkBlock);
    if (pocketVoidBlocks.length === 0) {
      issues.push({
        code: 'FIGURE_GROUND_VOID_DEFICIT',
        severity: morphSeverity,
        message: `Zero cellular pocket parks/plazas across ${urbanBlocks.length} urban blocks`,
        advice:
          'Carve Savannah-style cellular neighborhood squares & plazas (~12-18% of urban blocks) via morphology.voidRatio.',
        suggestedOps: [{ op: 'set_morphology', patch: { voidRatio: 0.18 } }],
      });
    }
  }

  // V4 #17: TOWER_WALL_CLUSTERING (two >= 18F towers closer than 30 m center-to-center)
  const tallTowers = scene.buildings.filter((b) => b.floors >= 18);
  const clusteredTowers = new Set<string>();
  let minPairDist = Infinity;
  for (let i = 0; i < tallTowers.length; i++) {
    for (let j = i + 1; j < tallTowers.length; j++) {
      const d = Math.hypot(
        tallTowers[i].center.x - tallTowers[j].center.x,
        tallTowers[i].center.z - tallTowers[j].center.z,
      );
      if (d < minPairDist) minPairDist = d;
      if (d < 30.0) {
        clusteredTowers.add(tallTowers[i].id);
        clusteredTowers.add(tallTowers[j].id);
      }
    }
  }
  if (clusteredTowers.size > 0) {
    issues.push({
      code: 'TOWER_WALL_CLUSTERING',
      severity: morphSeverity,
      message: `${clusteredTowers.size} tall tower(s) (>= 18F) cluster closer than 30m (min spacing=${minPairDist.toFixed(1)}m)`,
      entityIds: Array.from(clusteredTowers).slice(0, 10),
      advice:
        'Enforce Vancouverism greedy tower separation >= 36m between tall towers so skyline peaks read individually.',
      suggestedOps: [{ op: 'set_morphology', patch: { towerSeparationM: 40 } }],
    });
  }

  // 8. Interactive compile latency budget (warning in default mode)
  if (scene.metrics.totalMs > 1500) {
    issues.push({
      code: 'COMPILE_BUDGET',
      severity: 'warning',
      message: `Full compile took ${scene.metrics.totalMs.toFixed(1)} ms (> 1500 ms interactive budget)`,
      advice: 'Check erosion iterations, road streamline count, or block boolean corridor filtering.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    ok: errorCount === 0,
    checkedAt: new Date().toISOString(),
    errorCount,
    warningCount,
    issues,
  };
}
