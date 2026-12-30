import { describe, expect, it } from 'vitest';
import { distanceToSegment, isSimple, segmentsProperlyIntersect, v } from '../src/core/geom/polygon';
import { DEFAULT_WORLD_SPEC, WORLD_PRESETS } from '../src/core/schema/worldSpec';
import {
  maxTerrainTriangleElevationOnSegment,
  sampleTerrainTriangleElevation,
  type RoadEdge,
  type RoadNode,
  type TerrainGrid,
} from '../src/core/schema/scene';
import {
  compileCity,
  polylineLength2D,
  sampleRiverDistance,
  solveFilletedIntersections,
  validateCityScene,
} from '../src/core/pcg';

function makeFlatTerrain(size = 400, elev = 10): TerrainGrid {
  const res = 17;
  return {
    size,
    resolution: res,
    cellSize: size / (res - 1),
    elevations: new Array(res * res).fill(elev),
    slopes: new Array(res * res).fill(0),
    moisture: new Array(res * res).fill(0.3),
    sediment: new Array(res * res).fill(0.1),
    waterLevel: 2,
    minElevation: elev,
    maxElevation: elev,
  };
}

function makeEdge(
  id: string,
  from: RoadNode,
  to: RoadNode,
  tier: RoadEdge['tier'],
  width: number,
  hasMedian = false,
): RoadEdge {
  const pts = [
    { x: from.x, y: from.y, z: from.z },
    { x: (from.x + to.x) * 0.5, y: (from.y + to.y) * 0.5, z: (from.z + to.z) * 0.5 },
    { x: to.x, y: to.y, z: to.z },
  ];
  return {
    id,
    from: from.id,
    to: to.id,
    tier,
    width,
    sidewalkWidth: 2.4,
    districtId: 'd0',
    layer: 0,
    isBridge: false,
    lanes: tier === 'avenue' ? 4 : 2,
    hasMedian,
    hasSidewalk: true,
    elevated: false,
    surface: 'asphalt',
    points: pts,
    corridorPolygon: [],
  };
}

describe('V3 CS2 Road Engineering — Tangent-Arc Curb Fillets, Roundabouts, Ramps & Grading', () => {
  it('solves clean tangent-arc curb fillets on synthetic 4-way, 3-way T, acute (< 40 deg), and short-arm junctions', () => {
    const terrain = makeFlatTerrain();
    const specNoRoundabout = {
      ...DEFAULT_WORLD_SPEC,
      roadEngineering: {
        ...DEFAULT_WORLD_SPEC.roadEngineering!,
        roundaboutEnabled: false,
      },
    };

    // Case A: 4-way orthogonal avenue intersection
    const nC: RoadNode = { id: 'c', x: 0, y: 10, z: 0, isIntersection: true };
    const nN: RoadNode = { id: 'n', x: 0, y: 10, z: -90, boundary: true, isIntersection: false };
    const nS: RoadNode = { id: 's', x: 0, y: 10, z: 90, boundary: true, isIntersection: false };
    const nE: RoadNode = { id: 'e', x: 90, y: 10, z: 0, boundary: true, isIntersection: false };
    const nW: RoadNode = { id: 'w', x: -90, y: 10, z: 0, boundary: true, isIntersection: false };

    const edges4 = [
      makeEdge('e.n', nC, nN, 'avenue', 14.8, true),
      makeEdge('e.s', nC, nS, 'avenue', 14.8, true),
      makeEdge('e.e', nC, nE, 'arterial', 12.0, false),
      makeEdge('e.w', nC, nW, 'arterial', 12.0, false),
    ];
    const res4 = solveFilletedIntersections([nC, nN, nS, nE, nW], edges4, terrain, specNoRoundabout, false);
    expect(res4.intersections.length).toBe(1);
    const ix4 = res4.intersections[0];
    expect(ix4.kind).toBe('standard');
    expect(ix4.isSignalized).toBe(true);
    expect(isSimple(ix4.junctionPolygon)).toBe(true);
    expect(ix4.curbArcs.length).toBe(4);
    expect(ix4.sidewalkArcs.length).toBe(4);
    expect(ix4.crosswalks.length).toBe(4);
    expect(ix4.stopLines.length).toBe(4);
    expect(ix4.medianNoses.length).toBe(2);
    expect(ix4.laneArrows.length).toBe(4);
    for (const ca of ix4.curbArcs) {
      expect(ca.radius).toBeGreaterThanOrEqual(8.0);
      expect(ca.points.length).toBeGreaterThanOrEqual(6);
    }
    for (const te of res4.trimmedEdges) {
      expect(te.trimStart!).toBeGreaterThan(10);
      expect(polylineLength2D(te.points)).toBeLessThan(te.rawLength! - 9);
    }

    // Case B: Acute 32-degree Y-junction + short 24m arm (must clamp safely without self-intersection!)
    const aC: RoadNode = { id: 'ac', x: 0, y: 10, z: 0, isIntersection: true };
    const a1: RoadNode = { id: 'a1', x: 24, y: 10, z: 0, boundary: true, isIntersection: false };
    const rad32 = (32 * Math.PI) / 180;
    const a2: RoadNode = {
      id: 'a2',
      x: Math.cos(rad32) * 32,
      y: 10,
      z: Math.sin(rad32) * 32,
      boundary: true,
      isIntersection: false,
    };
    const a3: RoadNode = { id: 'a3', x: -75, y: 10, z: -10, boundary: true, isIntersection: false };
    const edgesAcute = [
      makeEdge('ac.1', aC, a1, 'collector', 10.6),
      makeEdge('ac.2', aC, a2, 'collector', 10.6),
      makeEdge('ac.3', aC, a3, 'arterial', 12.0),
    ];
    const resAcute = solveFilletedIntersections(
      [aC, a1, a2, a3],
      edgesAcute,
      terrain,
      specNoRoundabout,
      false,
    );
    expect(resAcute.intersections.length).toBe(1);
    const ixA = resAcute.intersections[0];
    expect(isSimple(ixA.junctionPolygon)).toBe(true);
    expect(ixA.curbArcs.every((c) => c.radius >= 1.5 && c.points.length >= 2)).toBe(true);
    for (const te of resAcute.trimmedEdges) {
      expect((te.trimStart ?? 0) + (te.trimEnd ?? 0)).toBeLessThan(te.rawLength!);
    }

    // Case C: 3-way T-junction (straight arm + perpendicular stem)
    const tC: RoadNode = { id: 'tc', x: 0, y: 10, z: 0, isIntersection: true };
    const tL: RoadNode = { id: 'tl', x: -80, y: 10, z: 0, boundary: true, isIntersection: false };
    const tR: RoadNode = { id: 'tr', x: 80, y: 10, z: 0, boundary: true, isIntersection: false };
    const tB: RoadNode = { id: 'tb', x: 0, y: 10, z: 75, boundary: true, isIntersection: false };
    const resT = solveFilletedIntersections(
      [tC, tL, tR, tB],
      [
        makeEdge('t.l', tC, tL, 'arterial', 12.0),
        makeEdge('t.r', tC, tR, 'arterial', 12.0),
        makeEdge('t.b', tC, tB, 'collector', 10.0),
      ],
      terrain,
      specNoRoundabout,
      false,
    );
    expect(resT.intersections.length).toBe(1);
    expect(isSimple(resT.intersections[0].junctionPolygon)).toBe(true);
    expect(resT.intersections[0].curbArcs.length).toBe(3);
  });

  it('compiles modern_coastal_city (Chicago Loop) & coastal_future_city with filleted intersections, roundabouts, ramps, bascule bridges, Elevated "L", grading & urban hardscapes', () => {
    const scene = compileCity(WORLD_PRESETS.modern_coastal_city, { strictValidation: true });
    expect(
      scene.validation.ok,
      `modern_coastal_city strict validation failed: ${JSON.stringify(scene.validation.issues)}`,
    ).toBe(true);

    // 1. Filleted Chicago Jefferson grid intersections with curb arcs, sidewalk arcs, stop lines, lane arrows & outside-fillet crosswalks
    expect(scene.intersections.length).toBeGreaterThan(50);
    expect(scene.intersections.every((ix) => isSimple(ix.junctionPolygon))).toBe(true);
    expect(scene.intersections.some((ix) => ix.stopLines.length > 0)).toBe(true);
    expect(scene.intersections.some((ix) => ix.laneArrows.length > 0)).toBe(true);
    // Zero bowtie/crosswalk median-nose overlaps across short alley-split avenue arms!
    const allCrosswalks = scene.intersections.flatMap((ix) => ix.crosswalks);
    for (const ix of scene.intersections) {
      for (const nose of ix.medianNoses) {
        for (const pt of nose) {
          for (const cw of allCrosswalks) {
            expect(Math.hypot(pt.x - cw.center.x, pt.z - cw.center.z)).toBeGreaterThan(1.55);
          }
        }
      }
    }

    // Lake Michigan seawall polylines must break cleanly across the Chicago River mouth (zero vertices in river channel)
    expect(scene.coast?.seawallPolylines.length).toBeGreaterThanOrEqual(2);
    for (const line of scene.coast!.seawallPolylines) {
      for (const pt of line) {
        const rs = sampleRiverDistance(pt.x, pt.z, scene.river);
        expect(rs.distance).toBeGreaterThanOrEqual(rs.halfWidth + 2.5);
      }
    }

    // 2. Elevated Steel "L" Loop + 4 CTA stations + 13 Chicago bascule bridges (zero dead-ends, zero building collisions!)
    const lRails = scene.roadEdges.filter((e) => e.tier === 'elevated_rail');
    expect(lRails.length).toBe(1);
    expect(scene.transitStations?.length).toBe(4);
    expect(scene.bridges.some((b) => b.id === 'brg.coastal.mouth')).toBe(true);
    expect(scene.bridges.filter((b) => b.bridgeStyle === 'chicago_bascule').length).toBeGreaterThanOrEqual(10);

    // Balanced Chicago Loop metropolitan districts (zero suburban hillside villas!)
    expect(scene.buildings.length).toBeGreaterThanOrEqual(200);
    const loopBlds = scene.buildings.filter((b) => b.districtId === 'd_coastal_cbd');
    const riverNorthBlds = scene.buildings.filter((b) => b.districtId === 'd_marina_promenade');
    const southMichBlds = scene.buildings.filter((b) => b.districtId === 'd_bay_resort');
    const westLoopBlds = scene.buildings.filter((b) => b.districtId === 'd_north_hills');
    expect(loopBlds.length).toBeGreaterThanOrEqual(38);
    expect(riverNorthBlds.length).toBeGreaterThanOrEqual(60);
    expect(southMichBlds.length).toBeGreaterThanOrEqual(40);
    expect(westLoopBlds.length).toBeGreaterThanOrEqual(55);
    expect(scene.buildings.every((b) => b.typology !== 'hillside_villa')).toBe(true);

    // Zero buried intersections against exact rendered terrain triangle plane!
    for (const ix of scene.intersections) {
      const centerTri = sampleTerrainTriangleElevation(scene.terrain, ix.x, ix.z);
      const avgPerim =
        ix.junctionPolygon.reduce(
          (acc, p) => acc + sampleTerrainTriangleElevation(scene.terrain, p.x, p.z),
          0,
        ) / ix.junctionPolygon.length;
      expect(centerTri - avgPerim).toBeLessThanOrEqual(0.18);
    }
    expect(
      maxTerrainTriangleElevationOnSegment(scene.terrain, -100, 106, 80, 106, 2.5),
    ).toBeGreaterThan(scene.terrain.waterLevel);

    // 3. Bike lanes, full-coverage urban paving hardscapes & streetscape furniture
    expect(scene.roadEdges.some((e) => e.hasBikeLane === true)).toBe(true);
    expect(scene.parcelHardscapes.length).toBeGreaterThan(200);
    expect(scene.parcelHardscapes.some((h) => Boolean(h.driveway))).toBe(true);
    expect(scene.parcelHardscapes.some((h) => (h.parkingBays?.length ?? 0) > 0)).toBe(true);
    const propKinds = new Set(scene.props.map((p) => p.kind));
    expect(propKinds.has('tree_grate')).toBe(true);
    expect(propKinds.has('bus_shelter')).toBe(true);
    expect(propKinds.has('road_sign')).toBe(true);
    expect(propKinds.has('traffic_signal')).toBe(true);

    // 4. 4 deterministic camera presets
    expect(scene.cameraPresets.map((c) => c.id)).toEqual([
      'overview',
      'intersection_closeup',
      'ancient_eaves',
      'waterfront_low',
    ]);

    // 5. Roundabout hubs + elevated ring highway expressway + compact sloped ramps (<= 7.8%, 0 2D X-crossing!) on coastal_future_city
    const futureScene = compileCity(WORLD_PRESETS.coastal_future_city, { strictValidation: true });
    expect(futureScene.validation.ok).toBe(true);
    const roundabouts = futureScene.intersections.filter((ix) => ix.kind === 'roundabout');
    expect(roundabouts.length).toBeGreaterThanOrEqual(1);
    for (const rb of roundabouts) {
      expect(rb.centralIsland?.radius).toBeGreaterThanOrEqual(5);
      if (futureScene.river.enabled) {
        const rs = sampleRiverDistance(rb.x, rb.z, futureScene.river);
        expect(rs.distance).toBeGreaterThan(rb.radius + rs.halfWidth + 10);
      }
      for (const brg of futureScene.bridges) {
        for (let i = 0; i < brg.deckPoints.length - 1; i++) {
          const d = distanceToSegment(
            rb.x,
            rb.z,
            v(brg.deckPoints[i].x, brg.deckPoints[i].z),
            v(brg.deckPoints[i + 1].x, brg.deckPoints[i + 1].z),
          );
          expect(d).toBeGreaterThan(rb.radius + brg.width * 0.5 + 12);
        }
      }
      for (const nose of rb.medianNoses) {
        for (const pt of nose) {
          for (const cw of rb.crosswalks) {
            expect(Math.hypot(pt.x - cw.center.x, pt.z - cw.center.z)).toBeGreaterThan(1.55);
          }
        }
      }
    }
    const expressways = futureScene.roadEdges.filter((e) => e.tier === 'expressway');
    expect(expressways.length).toBe(1);
    const ramps = futureScene.roadEdges.filter((e) => e.tier === 'ramp');
    expect(ramps.length).toBeGreaterThanOrEqual(1);
    for (const r of ramps) {
      let maxSegGrade = 0;
      for (let i = 0; i < r.points.length - 1; i++) {
        const dh = Math.hypot(
          r.points[i + 1].x - r.points[i].x,
          r.points[i + 1].z - r.points[i].z,
        );
        if (dh < 0.5) continue;
        const g = Math.abs(r.points[i + 1].y - r.points[i].y) / dh;
        if (g > maxSegGrade) maxSegGrade = g;
      }
      expect(maxSegGrade).toBeLessThanOrEqual(0.078);
      for (const exp of expressways) {
        for (let s = 2; s < r.points.length - 1; s++) {
          for (let k = 0; k < exp.points.length - 1; k++) {
            expect(
              segmentsProperlyIntersect(
                v(r.points[s].x, r.points[s].z),
                v(r.points[s + 1].x, r.points[s + 1].z),
                v(exp.points[k].x, exp.points[k].z),
                v(exp.points[k + 1].x, exp.points[k + 1].z),
              ),
            ).toBe(false);
          }
        }
      }
    }
    expect(futureScene.props.some((p) => p.kind === 'highway_gantry')).toBe(true);

    // 6. Mountain city generates hillside cut/fill retaining walls on steep slopes
    const mtnScene = compileCity(WORLD_PRESETS.binjiang_mountain_city, { strictValidation: true });
    expect(mtnScene.validation.ok).toBe(true);
    expect(mtnScene.retainingWalls.length).toBeGreaterThan(0);

    // Verify validator catches un-flushed road terrain drift
    const drifted = {
      ...scene,
      roadEdges: scene.roadEdges.map((e, i) =>
        i === 0 && !e.isBridge
          ? { ...e, points: e.points.map((p) => ({ ...p, y: p.y + 3.5 })) }
          : e,
      ),
    };
    const driftReport = validateCityScene(drifted, { strict: true });
    expect(driftReport.ok).toBe(false);
    expect(driftReport.issues.some((i) => i.code === 'ROAD_TERRAIN_FLUSH')).toBe(true);
  });
});
