/**
 * GPU InstancedMesh Streetscape Renderer for ALL 16 `StreetPropKind`s (V3):
 * Broadleaf, Pine, Coastal Palm, Weeping Willow, Streetlamps, Ancient Chinese Lanterns,
 * CS2 Traffic Signals, Marina Yachts & Canal Boats, Paifang Archways, Bollards, Benches,
 * Railings, Tree Grates, Bus Shelters, Road Signs, and Expressway Highway Gantries —
 * plus zero-point-light instanced additive ground-glow pools at Golden Hour & Night!
 */
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CityScene, StreetProp } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import {
  PROP_PALETTES,
  createStreetscapeTemplates,
  groupStreetProps,
  populateInstancedProps,
} from './builders/streetscapeBuilder';

export interface StreetscapeProps {
  scene: CityScene;
  atmosphere: Atmosphere;
}

/** Builds a smooth radial falloff DataTexture for additive streetlamp ground light pools. */
function createRadialGlowTexture(): THREE.DataTexture {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S * 2 - 1;
      const dy = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(dx, dy);
      const falloff = r >= 1 ? 0 : Math.pow(1 - r, 2.2);
      const p4 = (y * S + x) * 4;
      data[p4] = 255;
      data[p4 + 1] = 255;
      data[p4 + 2] = 255;
      data[p4 + 3] = Math.round(falloff * 255);
    }
  }
  const tex = new THREE.DataTexture(
    data as unknown as BufferSource,
    S,
    S,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function populateGroundGlowPools(
  mesh: THREE.InstancedMesh | null,
  items: ReadonlyArray<StreetProp>,
  radius: number,
): void {
  if (!mesh || items.length === 0) return;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    const s = Math.max(0.65, p.scale || 1) * radius;
    dummy.position.set(p.position.x, p.position.y + 0.16, p.position.z);
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.set(s, s, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export function Streetscape({ scene, atmosphere }: StreetscapeProps) {
  const groups = useMemo(() => groupStreetProps(scene.props), [scene.props]);
  const geos = useMemo(() => createStreetscapeTemplates(), []);
  const glowTex = useMemo(() => createRadialGlowTexture(), []);
  const glowPlaneGeo = useMemo(() => new THREE.PlaneGeometry(2, 2), []);

  useEffect(() => {
    return () => {
      geos.dispose();
      glowTex.dispose();
      glowPlaneGeo.dispose();
    };
  }, [geos, glowTex, glowPlaneGeo]);

  const blTrunkRef = useRef<THREE.InstancedMesh>(null);
  const blCrownRef = useRef<THREE.InstancedMesh>(null);
  const pineTrunkRef = useRef<THREE.InstancedMesh>(null);
  const pineCrownRef = useRef<THREE.InstancedMesh>(null);
  const palmTrunkRef = useRef<THREE.InstancedMesh>(null);
  const palmFrondRef = useRef<THREE.InstancedMesh>(null);
  const willowTrunkRef = useRef<THREE.InstancedMesh>(null);
  const willowCanopyRef = useRef<THREE.InstancedMesh>(null);
  const lampPostRef = useRef<THREE.InstancedMesh>(null);
  const lampGlobeRef = useRef<THREE.InstancedMesh>(null);
  const lampPoolRef = useRef<THREE.InstancedMesh>(null);
  const ancPostRef = useRef<THREE.InstancedMesh>(null);
  const ancGlowRef = useRef<THREE.InstancedMesh>(null);
  const ancPoolRef = useRef<THREE.InstancedMesh>(null);
  const sigPoleRef = useRef<THREE.InstancedMesh>(null);
  const sigLightRef = useRef<THREE.InstancedMesh>(null);
  const boatHullRef = useRef<THREE.InstancedMesh>(null);
  const boatCabinRef = useRef<THREE.InstancedMesh>(null);
  const pfWoodRef = useRef<THREE.InstancedMesh>(null);
  const pfRoofRef = useRef<THREE.InstancedMesh>(null);
  const bollardRef = useRef<THREE.InstancedMesh>(null);
  const benchRef = useRef<THREE.InstancedMesh>(null);
  const railingRef = useRef<THREE.InstancedMesh>(null);
  const treeGrateRef = useRef<THREE.InstancedMesh>(null);
  const busFrameRef = useRef<THREE.InstancedMesh>(null);
  const busGlassRef = useRef<THREE.InstancedMesh>(null);
  const signPostRef = useRef<THREE.InstancedMesh>(null);
  const signBoardRef = useRef<THREE.InstancedMesh>(null);
  const gantryFrameRef = useRef<THREE.InstancedMesh>(null);
  const gantrySignRef = useRef<THREE.InstancedMesh>(null);

  const showGroundPools = atmosphere === 'night' || atmosphere === 'golden';

  useEffect(() => {
    const seed = scene.spec.seed;
    populateInstancedProps(blTrunkRef.current, groups.tree_broadleaf, seed);
    populateInstancedProps(blCrownRef.current, groups.tree_broadleaf, seed, PROP_PALETTES.broadleaf);
    populateInstancedProps(pineTrunkRef.current, groups.tree_pine, seed);
    populateInstancedProps(pineCrownRef.current, groups.tree_pine, seed, PROP_PALETTES.pine);
    populateInstancedProps(palmTrunkRef.current, groups.palm_tree, seed);
    populateInstancedProps(palmFrondRef.current, groups.palm_tree, seed, PROP_PALETTES.palm);
    populateInstancedProps(willowTrunkRef.current, groups.willow_tree, seed);
    populateInstancedProps(willowCanopyRef.current, groups.willow_tree, seed, PROP_PALETTES.willow);
    populateInstancedProps(lampPostRef.current, groups.lamp, seed);
    populateInstancedProps(lampGlobeRef.current, groups.lamp, seed);
    populateInstancedProps(ancPostRef.current, groups.ancient_lantern, seed);
    populateInstancedProps(ancGlowRef.current, groups.ancient_lantern, seed);
    populateInstancedProps(sigPoleRef.current, groups.traffic_signal, seed);
    populateInstancedProps(sigLightRef.current, groups.traffic_signal, seed);
    populateInstancedProps(boatHullRef.current, groups.dock_boat, seed, PROP_PALETTES.boat);
    populateInstancedProps(boatCabinRef.current, groups.dock_boat, seed);
    populateInstancedProps(pfWoodRef.current, groups.paifang, seed);
    populateInstancedProps(pfRoofRef.current, groups.paifang, seed);
    populateInstancedProps(bollardRef.current, groups.bollard, seed);
    populateInstancedProps(benchRef.current, groups.bench, seed);
    populateInstancedProps(railingRef.current, groups.railing, seed);
    populateInstancedProps(treeGrateRef.current, groups.tree_grate, seed);
    populateInstancedProps(busFrameRef.current, groups.bus_shelter, seed);
    populateInstancedProps(busGlassRef.current, groups.bus_shelter, seed);
    populateInstancedProps(signPostRef.current, groups.road_sign, seed);
    populateInstancedProps(signBoardRef.current, groups.road_sign, seed);
    populateInstancedProps(gantryFrameRef.current, groups.highway_gantry, seed);
    populateInstancedProps(gantrySignRef.current, groups.highway_gantry, seed);
  }, [scene.spec.seed, groups]);

  useEffect(() => {
    if (!showGroundPools) return;
    populateGroundGlowPools(lampPoolRef.current, groups.lamp, 4.4);
    populateGroundGlowPools(ancPoolRef.current, groups.ancient_lantern, 3.9);
  }, [showGroundPools, groups.lamp, groups.ancient_lantern]);

  const lampGlow = atmosphere === 'night' ? 3.4 : atmosphere === 'golden' ? 1.65 : 0.2;
  const lanternGlow = atmosphere === 'night' ? 3.8 : atmosphere === 'golden' ? 2.1 : 0.45;
  const signalGlow = atmosphere === 'night' ? 2.4 : 1.05;
  const poolOpacity = atmosphere === 'night' ? 0.44 : 0.22;

  return (
    <group name="StreetscapeProps">
      {groups.tree_broadleaf.length > 0 && (
        <>
          <instancedMesh
            key={`bl-t-${groups.tree_broadleaf.length}`}
            ref={blTrunkRef}
            name="Trees_Broadleaf_Trunks"
            args={[geos.broadleafTrunk, undefined, groups.tree_broadleaf.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#684d3b" roughness={0.94} metalness={0.02} />
          </instancedMesh>
          <instancedMesh
            key={`bl-c-${groups.tree_broadleaf.length}`}
            ref={blCrownRef}
            name="Trees_Broadleaf_Canopies"
            args={[geos.broadleafCrown, undefined, groups.tree_broadleaf.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#ffffff" roughness={0.86} metalness={0.02} flatShading />
          </instancedMesh>
        </>
      )}

      {groups.tree_pine.length > 0 && (
        <>
          <instancedMesh
            key={`pn-t-${groups.tree_pine.length}`}
            ref={pineTrunkRef}
            name="Trees_Pine_Trunks"
            args={[geos.pineTrunk, undefined, groups.tree_pine.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#594132" roughness={0.94} metalness={0.02} />
          </instancedMesh>
          <instancedMesh
            key={`pn-c-${groups.tree_pine.length}`}
            ref={pineCrownRef}
            name="Trees_Pine_Canopies"
            args={[geos.pineCrown, undefined, groups.tree_pine.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#ffffff" roughness={0.88} metalness={0.02} flatShading />
          </instancedMesh>
        </>
      )}

      {groups.palm_tree.length > 0 && (
        <>
          <instancedMesh
            key={`pm-t-${groups.palm_tree.length}`}
            ref={palmTrunkRef}
            name="Trees_Palm_Trunks"
            args={[geos.palmTrunk, undefined, groups.palm_tree.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#876a52" roughness={0.92} metalness={0.02} />
          </instancedMesh>
          <instancedMesh
            key={`pm-f-${groups.palm_tree.length}`}
            ref={palmFrondRef}
            name="Trees_Palm_Fronds"
            args={[geos.palmFronds, undefined, groups.palm_tree.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#ffffff" roughness={0.82} metalness={0.02} flatShading />
          </instancedMesh>
        </>
      )}

      {groups.willow_tree.length > 0 && (
        <>
          <instancedMesh
            key={`wl-t-${groups.willow_tree.length}`}
            ref={willowTrunkRef}
            name="Trees_Willow_Trunks"
            args={[geos.willowTrunk, undefined, groups.willow_tree.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#604b39" roughness={0.94} metalness={0.02} />
          </instancedMesh>
          <instancedMesh
            key={`wl-c-${groups.willow_tree.length}`}
            ref={willowCanopyRef}
            name="Trees_Willow_Canopies"
            args={[geos.willowCanopy, undefined, groups.willow_tree.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#ffffff" roughness={0.85} metalness={0.02} flatShading />
          </instancedMesh>
        </>
      )}

      {groups.lamp.length > 0 && (
        <>
          <instancedMesh
            key={`lp-p-${groups.lamp.length}`}
            ref={lampPostRef}
            name="StreetLamps_Poles"
            args={[geos.lampPost, undefined, groups.lamp.length]}
            castShadow
          >
            <meshStandardMaterial color="#30363e" roughness={0.48} metalness={0.62} />
          </instancedMesh>
          <instancedMesh
            key={`lp-g-${groups.lamp.length}`}
            ref={lampGlobeRef}
            name="StreetLamps_Lanterns"
            args={[geos.lampLantern, undefined, groups.lamp.length]}
          >
            <meshStandardMaterial
              color="#fff1cf"
              emissive="#ffca6a"
              emissiveIntensity={lampGlow}
              roughness={0.22}
              metalness={0.05}
            />
          </instancedMesh>
          {showGroundPools && (
            <instancedMesh
              key={`lp-pool-${groups.lamp.length}`}
              ref={lampPoolRef}
              name="StreetLamps_GroundPools"
              userData={{ exportExclude: true }}
              args={[glowPlaneGeo, undefined, groups.lamp.length]}
            >
              <meshBasicMaterial
                map={glowTex}
                color="#ffbe68"
                transparent
                opacity={poolOpacity}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-3}
              />
            </instancedMesh>
          )}
        </>
      )}

      {groups.ancient_lantern.length > 0 && (
        <>
          <instancedMesh
            key={`al-p-${groups.ancient_lantern.length}`}
            ref={ancPostRef}
            name="AncientLanterns_Posts"
            args={[geos.ancientLanternPost, undefined, groups.ancient_lantern.length]}
            castShadow
          >
            <meshStandardMaterial color="#4e2c22" roughness={0.82} metalness={0.08} />
          </instancedMesh>
          <instancedMesh
            key={`al-g-${groups.ancient_lantern.length}`}
            ref={ancGlowRef}
            name="AncientLanterns_Globes"
            args={[geos.ancientLanternGlow, undefined, groups.ancient_lantern.length]}
          >
            <meshStandardMaterial
              color="#e03224"
              emissive="#ff4c26"
              emissiveIntensity={lanternGlow}
              roughness={0.3}
              metalness={0.04}
            />
          </instancedMesh>
          {showGroundPools && (
            <instancedMesh
              key={`al-pool-${groups.ancient_lantern.length}`}
              ref={ancPoolRef}
              name="AncientLanterns_GroundPools"
              userData={{ exportExclude: true }}
              args={[glowPlaneGeo, undefined, groups.ancient_lantern.length]}
            >
              <meshBasicMaterial
                map={glowTex}
                color="#ff6e3a"
                transparent
                opacity={poolOpacity * 1.15}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-3}
              />
            </instancedMesh>
          )}
        </>
      )}

      {groups.traffic_signal.length > 0 && (
        <>
          <instancedMesh
            key={`ts-p-${groups.traffic_signal.length}`}
            ref={sigPoleRef}
            name="TrafficSignals_Poles"
            args={[geos.trafficSignalPole, undefined, groups.traffic_signal.length]}
            castShadow
          >
            <meshStandardMaterial color="#38404a" roughness={0.46} metalness={0.65} />
          </instancedMesh>
          <instancedMesh
            key={`ts-l-${groups.traffic_signal.length}`}
            ref={sigLightRef}
            name="TrafficSignals_Lights"
            args={[geos.trafficSignalLights, undefined, groups.traffic_signal.length]}
          >
            <meshStandardMaterial
              color="#22282e"
              emissive="#5ee080"
              emissiveIntensity={signalGlow}
              roughness={0.28}
            />
          </instancedMesh>
        </>
      )}

      {groups.dock_boat.length > 0 && (
        <>
          <instancedMesh
            key={`bt-h-${groups.dock_boat.length}`}
            ref={boatHullRef}
            name="MarinaBoats_Hulls"
            args={[geos.boatHull, undefined, groups.dock_boat.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#ffffff" roughness={0.32} metalness={0.12} />
          </instancedMesh>
          <instancedMesh
            key={`bt-c-${groups.dock_boat.length}`}
            ref={boatCabinRef}
            name="MarinaBoats_Cabins"
            args={[geos.boatCabin, undefined, groups.dock_boat.length]}
            castShadow
          >
            <meshStandardMaterial color="#2a435a" roughness={0.22} metalness={0.35} />
          </instancedMesh>
        </>
      )}

      {groups.paifang.length > 0 && (
        <>
          <instancedMesh
            key={`pf-w-${groups.paifang.length}`}
            ref={pfWoodRef}
            name="StreetPaifang_Wood"
            args={[geos.paifangWood, undefined, groups.paifang.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#9e3228" roughness={0.64} metalness={0.1} />
          </instancedMesh>
          <instancedMesh
            key={`pf-r-${groups.paifang.length}`}
            ref={pfRoofRef}
            name="StreetPaifang_Roofs"
            args={[geos.paifangRoof, undefined, groups.paifang.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#58636f" roughness={0.78} metalness={0.1} />
          </instancedMesh>
        </>
      )}

      {groups.bollard.length > 0 && (
        <instancedMesh
          key={`bol-${groups.bollard.length}`}
          ref={bollardRef}
          name="Waterfront_Bollards"
          args={[geos.bollard, undefined, groups.bollard.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#4c525b" roughness={0.6} metalness={0.35} />
        </instancedMesh>
      )}

      {groups.bench.length > 0 && (
        <instancedMesh
          key={`bnc-${groups.bench.length}`}
          ref={benchRef}
          name="Park_Benches"
          args={[geos.bench, undefined, groups.bench.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#8f6343" roughness={0.82} metalness={0.08} />
        </instancedMesh>
      )}

      {groups.railing.length > 0 && (
        <instancedMesh
          key={`rl-${groups.railing.length}`}
          ref={railingRef}
          name="Waterfront_Railings"
          args={[geos.railing, undefined, groups.railing.length]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#424952" roughness={0.52} metalness={0.55} />
        </instancedMesh>
      )}

      {groups.tree_grate.length > 0 && (
        <instancedMesh
          key={`tg-${groups.tree_grate.length}`}
          ref={treeGrateRef}
          name="Urban_TreeGrates"
          args={[geos.treeGrate, undefined, groups.tree_grate.length]}
          receiveShadow
        >
          <meshStandardMaterial color="#4a4f56" roughness={0.78} metalness={0.24} />
        </instancedMesh>
      )}

      {groups.bus_shelter.length > 0 && (
        <>
          <instancedMesh
            key={`bs-f-${groups.bus_shelter.length}`}
            ref={busFrameRef}
            name="Transit_BusShelterFrames"
            args={[geos.busShelterFrame, undefined, groups.bus_shelter.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#343b44" roughness={0.46} metalness={0.64} />
          </instancedMesh>
          <instancedMesh
            key={`bs-g-${groups.bus_shelter.length}`}
            ref={busGlassRef}
            name="Transit_BusShelterGlass"
            args={[geos.busShelterGlass, undefined, groups.bus_shelter.length]}
          >
            <meshStandardMaterial
              color="#9ac6de"
              roughness={0.14}
              metalness={0.22}
              transparent
              opacity={0.52}
            />
          </instancedMesh>
        </>
      )}

      {groups.road_sign.length > 0 && (
        <>
          <instancedMesh
            key={`rs-p-${groups.road_sign.length}`}
            ref={signPostRef}
            name="Street_RoadSignPosts"
            args={[geos.roadSignPost, undefined, groups.road_sign.length]}
            castShadow
          >
            <meshStandardMaterial color="#3b424c" roughness={0.48} metalness={0.62} />
          </instancedMesh>
          <instancedMesh
            key={`rs-b-${groups.road_sign.length}`}
            ref={signBoardRef}
            name="Street_RoadSignBoards"
            args={[geos.roadSignBoard, undefined, groups.road_sign.length]}
            castShadow
          >
            <meshStandardMaterial color="#276a96" roughness={0.42} metalness={0.18} />
          </instancedMesh>
        </>
      )}

      {groups.highway_gantry.length > 0 && (
        <>
          <instancedMesh
            key={`hg-f-${groups.highway_gantry.length}`}
            ref={gantryFrameRef}
            name="Expressway_GantryFrames"
            args={[geos.highwayGantryFrame, undefined, groups.highway_gantry.length]}
            castShadow
          >
            <meshStandardMaterial color="#58616c" roughness={0.45} metalness={0.68} />
          </instancedMesh>
          <instancedMesh
            key={`hg-s-${groups.highway_gantry.length}`}
            ref={gantrySignRef}
            name="Expressway_GantrySigns"
            args={[geos.highwayGantrySign, undefined, groups.highway_gantry.length]}
            castShadow
          >
            <meshStandardMaterial color="#1d7a4c" roughness={0.42} metalness={0.14} />
          </instancedMesh>
        </>
      )}
    </group>
  );
}
