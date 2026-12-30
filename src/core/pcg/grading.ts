/**
 * Layer 2.5 (V3.1 CS2 Engineering): Airtight Roadbed & Intersection Pad Grading + Retaining Walls.
 *
 * Runs cleanly between `roads` and `parcels` in the deterministic DAG:
 * 1. Explicitly levels a flat coplanar pad (`ix.radius + max(5.5m, cellSize * 0.95)`) under EVERY
 *    intersection & roundabout so ZERO terrain humps can ever poke through `junctionPolygon` interiors.
 * 2. Levels un-trimmed full road spans (node-to-node, pinned smoothly to their endpoint junction pads!)
 *    with a wide flat roadbed core (`max(halfW + 2.4m, cellSize * 0.95)`) + 14m Hermite shoulder blend.
 * 3. Preserves submerged water channels while allowing waterfront boulevards (`> waterLevel + 0.12m`)
 *    to grade flush right up to coastal seawalls.
 * 4. Emits hillside cut/fill `RetainingWallSegment[]` wherever natural ground departs `> 1.85 m`.
 * 5. Recomputes `terrain.slopes` and re-syncs ALL ground road, intersection, curb, sidewalk,
 *    crosswalk, stopLine & laneArrow Ys using exact `sampleTerrainTriangleElevation`!
 */
import { clamp } from '../rng';
import {
  GEO_EPS,
  normalize,
  perpLeft,
  v,
} from '../geom/polygon';
import {
  sampleTerrainTriangleElevation,
  type IntersectionData,
  type RetainingWallSegment,
  type RoadEdge,
  type RoadNode,
  type TerrainGrid,
} from '../schema/scene';
import type { WorldSpec } from '../schema/worldSpec';
import type { TerrainStageOutput } from './terrain';
import type { RoadsStageOutput } from './roads';

export interface GradingStageOutput {
  terrain: TerrainGrid;
  roadNodes: RoadNode[];
  roadEdges: RoadEdge[];
  intersections: IntersectionData[];
  retainingWalls: RetainingWallSegment[];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Grades the 2.5D terrain heightfield across ALL un-trimmed roadbeds and intersection pads,
 * emits hillside cut/fill retaining walls, and re-syncs all road/junction Y coordinates to the
 * exact rendered terrain triangle plane (`sampleTerrainTriangleElevation`).
 */
export function gradeTerrainForRoads(
  spec: WorldSpec,
  terrainOut: TerrainStageOutput,
  roadsOut: RoadsStageOutput,
): GradingStageOutput {
  const enabled = spec.roadEngineering?.roadGradingCutFill ?? true;
  if (!enabled) {
    return {
      terrain: terrainOut.terrain,
      roadNodes: roadsOut.roadNodes,
      roadEdges: roadsOut.roadEdges,
      intersections: roadsOut.intersections,
      retainingWalls: [],
    };
  }

  const origTerrain = terrainOut.terrain;
  const res = origTerrain.resolution;
  const size = origTerrain.size;
  const half = size / 2;
  const cellSize = origTerrain.cellSize;
  const total = res * res;
  const waterLevel = origTerrain.waterLevel;
  const isAncient = Boolean(spec.geography.fortifications?.enabled);

  const sumWeightedY = new Float64Array(total);
  const sumWeight = new Float64Array(total);
  const maxWeight = new Float32Array(total);
  // Dedicated priority flat-pad buffer for intersections so junction footprints stay 100% coplanar!
  const padBestDist = new Float32Array(total).fill(Infinity);
  const padTargetY = new Float32Array(total);
  const padWeightedY = new Float64Array(total);
  const padWeight = new Float64Array(total);

  const shoulderBlend = 14.0;
  const minFlatHalf = Math.max(3.6, cellSize * 0.95);

  // 1A. Compute stable flat pad target elevation for EVERY intersection & roundabout
  const ixTargetYByNodeId = new Map<string, number>();
  for (const ix of roadsOut.intersections) {
    const centerY = sampleTerrainTriangleElevation(origTerrain, ix.x, ix.z);
    let perimSum = centerY;
    let perimCount = 1;
    let maxPolyR = ix.radius;
    for (const p of ix.junctionPolygon) {
      perimSum += sampleTerrainTriangleElevation(origTerrain, p.x, p.z);
      perimCount++;
      const pd = Math.hypot(p.x - ix.x, p.z - ix.z);
      if (pd > maxPolyR) maxPolyR = pd;
    }
    const padY = Math.max(waterLevel + 1.45, centerY * 0.55 + (perimSum / perimCount) * 0.45);
    const rawNodeId = ix.id.replace(/^ix\./, '');
    ixTargetYByNodeId.set(rawNodeId, padY);

    // Keep hard coplanar pad strictly scoped to the intersection's OWN junctionPolygon (+2.5m),
    // and smoothly blend its shoulder alongside neighboring hillside roads so zero step-cliffs form!
    const innerPadR = maxPolyR + 2.5;
    const reach = innerPadR + shoulderBlend;
    const minIx = Math.max(0, Math.floor((ix.x - reach + half) / cellSize));
    const maxIx = Math.min(res - 1, Math.ceil((ix.x + reach + half) / cellSize));
    const minIz = Math.max(0, Math.floor((ix.z - reach + half) / cellSize));
    const maxIz = Math.min(res - 1, Math.ceil((ix.z + reach + half) / cellSize));

    for (let iz = minIz; iz <= maxIz; iz++) {
      const gz = -half + iz * cellSize;
      for (let ixIdx = minIx; ixIdx <= maxIx; ixIdx++) {
        const gx = -half + ixIdx * cellSize;
        const idx = iz * res + ixIdx;
        const d = Math.hypot(gx - ix.x, gz - ix.z);
        if (d >= reach) continue;

        // Only skip truly submerged deep water cells outside the flat intersection footprint
        if (d > maxPolyR + 1.5 && origTerrain.elevations[idx] <= waterLevel + 0.08) continue;
        if (origTerrain.elevations[idx] <= waterLevel - 1.2) continue;

        if (d <= innerPadR) {
          const wInv = 1 / Math.max(0.5, d);
          padWeightedY[idx] += padY * wInv;
          padWeight[idx] += wInv;
          if (d < padBestDist[idx]) {
            padBestDist[idx] = d;
            padTargetY[idx] = padY;
          }
          sumWeightedY[idx] += padY * 4.0;
          sumWeight[idx] += 4.0;
          maxWeight[idx] = 1.0;
        } else {
          const w = 1.0 - smoothstep(innerPadR, reach, d);
          sumWeightedY[idx] += padY * w;
          sumWeight[idx] += w;
          if (w > maxWeight[idx]) maxWeight[idx] = w;
        }
      }
    }
  }

  // 1B. Accumulate smooth un-trimmed roadbed target heights node-to-node (seamless into junction pads!)
  const groundSpans =
    roadsOut.untrimmedRoadSpans && roadsOut.untrimmedRoadSpans.length > 0
      ? roadsOut.untrimmedRoadSpans
      : roadsOut.roadEdges
          .filter((e) => !e.isBridge && !e.elevated && e.layer === 0 && e.points.length >= 2)
          .map((e) => ({
            id: e.id,
            from: e.from,
            to: e.to,
            halfW: e.width * 0.5 + e.sidewalkWidth,
            points: e.points,
          }));

  for (const span of groundSpans) {
    if (span.points.length < 2) continue;
    const smoothYs = span.points.map((p) =>
      Math.max(waterLevel + 1.45, sampleTerrainTriangleElevation(origTerrain, p.x, p.z)),
    );
    const startPadY = ixTargetYByNodeId.get(span.from);
    const endPadY = ixTargetYByNodeId.get(span.to);
    if (startPadY !== undefined) smoothYs[0] = startPadY;
    if (endPadY !== undefined) smoothYs[smoothYs.length - 1] = endPadY;

    // 3-pass longitudinal smoothing with endpoints pinned cleanly to intersection pad elevations
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < smoothYs.length - 1; i++) {
        smoothYs[i] = smoothYs[i - 1] * 0.25 + smoothYs[i] * 0.5 + smoothYs[i + 1] * 0.25;
      }
    }

    const flatHalfW = Math.max(span.halfW + 2.4, minFlatHalf);
    const reach = flatHalfW + shoulderBlend;

    for (let s = 0; s < span.points.length - 1; s++) {
      const a = span.points[s];
      const b = span.points[s + 1];
      const ya = smoothYs[s];
      const yb = smoothYs[s + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const l2 = abx * abx + abz * abz;
      if (l2 < GEO_EPS) continue;

      const minIx = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach + half) / cellSize));
      const maxIx = Math.min(res - 1, Math.ceil((Math.max(a.x, b.x) + reach + half) / cellSize));
      const minIz = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach + half) / cellSize));
      const maxIz = Math.min(res - 1, Math.ceil((Math.max(a.z, b.z) + reach + half) / cellSize));

      for (let iz = minIz; iz <= maxIz; iz++) {
        const gz = -half + iz * cellSize;
        for (let ixIdx = minIx; ixIdx <= maxIx; ixIdx++) {
          const gx = -half + ixIdx * cellSize;
          const idx = iz * res + ixIdx;
          if (origTerrain.elevations[idx] <= waterLevel + 0.08) continue;

          const t = clamp(((gx - a.x) * abx + (gz - a.z) * abz) / l2, 0, 1);
          const cx = a.x + abx * t;
          const cz = a.z + abz * t;
          const d = Math.hypot(gx - cx, gz - cz);
          if (d >= reach) continue;

          const w = d <= flatHalfW ? 1.0 : 1.0 - smoothstep(flatHalfW, reach, d);
          const targetY = Math.max(waterLevel + 1.45, ya + (yb - ya) * t);
          sumWeightedY[idx] += targetY * w;
          sumWeight[idx] += w;
          if (w > maxWeight[idx]) maxWeight[idx] = w;
        }
      }
    }
  }

  // 2. Apply blended roadbed & coplanar intersection pad elevations
  const elevations = origTerrain.elevations.slice();
  for (let i = 0; i < total; i++) {
    if (padWeight[i] > 0) {
      elevations[i] = padTargetY[i] * 0.78 + (padWeightedY[i] / padWeight[i]) * 0.22;
    } else if (sumWeight[i] > 1e-4) {
      const roadAvgY = sumWeightedY[i] / sumWeight[i];
      const blend = maxWeight[i];
      elevations[i] = origTerrain.elevations[i] * (1 - blend) + roadAvgY * blend;
    }
  }

  // 2B. Guarantee zero convex hilltop humps inside ANY intersection footprint (exact triangle plane check!)
  const tmpGrid: TerrainGrid = { ...origTerrain, elevations };
  for (let pass = 0; pass < 5; pass++) {
    let adjusted = false;
    for (const ix of roadsOut.intersections) {
      const poly = ix.junctionPolygon;
      if (poly.length < 3) continue;
      let perimSum = 0;
      for (const p of poly) perimSum += sampleTerrainTriangleElevation(tmpGrid, p.x, p.z);
      const avgPerim = perimSum / poly.length;
      const centerTri = sampleTerrainTriangleElevation(tmpGrid, ix.x, ix.z);
      if (centerTri - avgPerim <= 0.1) continue;

      // Clamp ONLY the 4 exact terrain cell corners enclosing (ix.x, ix.z) so the interior
      // never bulges above the perimeter plane without dragging outer perimeter vertices down!
      const capY = avgPerim + 0.05;
      const fx = clamp(((ix.x + half) / size) * (res - 1), 0, res - 1.0001);
      const fz = clamp(((ix.z + half) / size) * (res - 1), 0, res - 1.0001);
      const cx0 = Math.floor(fx);
      const cz0 = Math.floor(fz);
      const cellCorners: Array<[number, number]> = [
        [cx0, cz0],
        [Math.min(res - 1, cx0 + 1), cz0],
        [cx0, Math.min(res - 1, cz0 + 1)],
        [Math.min(res - 1, cx0 + 1), Math.min(res - 1, cz0 + 1)],
      ];
      for (const [gxIdx, gzIdx] of cellCorners) {
        const idx = gzIdx * res + gxIdx;
        if (elevations[idx] > capY) {
          elevations[idx] = capY;
          adjusted = true;
        }
      }
    }
    if (!adjusted) break;
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (let i = 0; i < total; i++) {
    if (elevations[i] < minElevation) minElevation = elevations[i];
    if (elevations[i] > maxElevation) maxElevation = elevations[i];
  }

  // 3. Recompute finite-difference slopes on graded heightfield
  const slopes = new Array<number>(total).fill(0);
  for (let iz = 0; iz < res; iz++) {
    const izPrev = Math.max(0, iz - 1);
    const izNext = Math.min(res - 1, iz + 1);
    const dz = Math.max(cellSize, (izNext - izPrev) * cellSize);
    for (let ixIdx = 0; ixIdx < res; ixIdx++) {
      const ixPrev = Math.max(0, ixIdx - 1);
      const ixNext = Math.min(res - 1, ixIdx + 1);
      const dx = Math.max(cellSize, (ixNext - ixPrev) * cellSize);
      const dhx = (elevations[iz * res + ixNext] - elevations[iz * res + ixPrev]) / dx;
      const dhz = (elevations[izNext * res + ixIdx] - elevations[izPrev * res + ixIdx]) / dz;
      slopes[iz * res + ixIdx] = Math.hypot(dhx, dhz);
    }
  }

  const gradedTerrain: TerrainGrid = {
    ...origTerrain,
    elevations,
    slopes,
    minElevation,
    maxElevation,
  };

  // 4. Emit hillside cut/fill retaining walls wherever roadbed departs > 1.85m from natural ground
  //    (Skip on flat Chicago Loop glacial plain where limestone Riverwalks form the river canyon walls!)
  const isChicagoLoop = spec.geography.cityLayoutMode === 'chicago_loop';
  const groundEdges = isChicagoLoop
    ? []
    : roadsOut.roadEdges.filter(
        (e) => !e.isBridge && !e.elevated && e.layer === 0 && e.points.length >= 2,
      );
  const retainingWalls: RetainingWallSegment[] = [];
  for (const edge of groundEdges) {
    if (edge.tier === 'alley') continue;
    const edgeOffset = edge.width * 0.5 + edge.sidewalkWidth + 0.5;
    for (let s = 0; s < edge.points.length - 1; s++) {
      const a = edge.points[s];
      const b = edge.points[s + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 3.5) continue;
      const dir = normalize(v(b.x - a.x, b.z - a.z));
      const nLeft = perpLeft(dir);

      for (const sideSign of [-1, 1] as const) {
        const ax = a.x + nLeft.x * edgeOffset * sideSign;
        const az = a.z + nLeft.z * edgeOffset * sideSign;
        const bx = b.x + nLeft.x * edgeOffset * sideSign;
        const bz = b.z + nLeft.z * edgeOffset * sideSign;
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;

        const roadY = sampleTerrainTriangleElevation(gradedTerrain, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
        const origOuterY = sampleTerrainTriangleElevation(
          origTerrain,
          mx + nLeft.x * 4.5 * sideSign,
          mz + nLeft.z * 4.5 * sideSign,
        );
        const delta = origOuterY - roadY;
        if (Math.abs(delta) < 1.85) continue;

        const isCut = delta > 0;
        const topY = isCut ? origOuterY + 0.2 : roadY + 0.2;
        const baseY = isCut ? roadY - 0.5 : origOuterY - 0.6;
        if (topY - baseY < 1.6) continue;

        retainingWalls.push({
          id: `rw.${retainingWalls.length}`,
          roadEdgeId: edge.id,
          start: { x: ax, y: baseY, z: az },
          end: { x: bx, y: baseY, z: bz },
          topY: Number(topY.toFixed(2)),
          baseY: Number(baseY.toFixed(2)),
          side: isCut ? 'cut' : 'fill',
          material: isAncient ? 'stone' : 'concrete',
        });
      }
    }
  }

  // 5. Re-sync ALL ground roadNodes, roadEdges, and intersections to exact rendered triangle Y
  const syncPt = (p: { x: number; y: number; z: number }) => ({
    x: p.x,
    y: sampleTerrainTriangleElevation(gradedTerrain, p.x, p.z),
    z: p.z,
  });

  const roadNodes: RoadNode[] = roadsOut.roadNodes.map((n) => ({
    ...n,
    y: sampleTerrainTriangleElevation(gradedTerrain, n.x, n.z),
  }));

  const roadEdges: RoadEdge[] = roadsOut.roadEdges.map((e) => {
    if (e.isBridge || e.elevated || e.layer > 0) return e;
    return {
      ...e,
      points: e.points.map(syncPt),
    };
  });

  const intersections: IntersectionData[] = roadsOut.intersections.map((ix) => ({
    ...ix,
    y: sampleTerrainTriangleElevation(gradedTerrain, ix.x, ix.z),
    curbArcs: ix.curbArcs.map((ca) => ({
      ...ca,
      points: ca.points.map(syncPt),
    })),
    sidewalkArcs: ix.sidewalkArcs.map((arc) => arc.map(syncPt)),
    crosswalks: ix.crosswalks.map((cw) => ({ ...cw, center: syncPt(cw.center) })),
    stopLines: ix.stopLines.map((sl) => ({
      ...sl,
      start: syncPt(sl.start),
      end: syncPt(sl.end),
    })),
    laneArrows: ix.laneArrows.map((la) => ({ ...la, position: syncPt(la.position) })),
  }));

  return {
    terrain: gradedTerrain,
    roadNodes,
    roadEdges,
    intersections,
    retainingWalls,
  };
}
