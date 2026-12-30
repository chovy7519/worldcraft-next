/**
 * 2.5D Eroded Terrain Renderer with World-Space Procedural fBm Micro-Noise Shader,
 * Diorama Skirt, Sandy Beaches, Granite Seawalls, Marina Piers, River Embankments,
 * Modern & Stone-Arch Bridges, and Cut/Fill Retaining Walls (V3).
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { CityScene } from '../core/schema/scene';
import { getCityTextureBank } from './textures';
import { buildAllTerrainAndHydro } from './builders/terrainBuilder';

export interface TerrainMeshProps {
  scene: CityScene;
}

/**
 * Creates a MeshStandardMaterial enhanced with a deterministic world-space multi-octave
 * fBm procedural micro-noise shader (albedo grain + micro-roughness variation) so terrain
 * looks richly detailed up close instead of smooth vertex-color plastic.
 */
function createMicroNoiseTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWcWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 wcWp = modelMatrix * vec4(transformed, 1.0);
vWcWorldPos = wcWp.xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWcWorldPos;
float wcHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float wcNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = wcHash21(i);
  float b = wcHash21(i + vec2(1.0, 0.0));
  float c = wcHash21(i + vec2(0.0, 1.0));
  float d = wcHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float wcFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  v += wcNoise2(p) * a; p *= 2.03; a *= 0.5;
  v += wcNoise2(p) * a; p *= 2.07; a *= 0.5;
  v += wcNoise2(p) * a;
  return v;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float wcMacro = wcFbm(vWcWorldPos.xz * 0.045) - 0.44;
float wcFine = wcNoise2(vWcWorldPos.xz * 0.32) - 0.5;
float wcGrain = clamp(1.0 + wcMacro * 0.22 + wcFine * 0.09, 0.82, 1.18);
diffuseColor.rgb *= wcGrain;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float wcRoughMod = (wcNoise2(vWcWorldPos.xz * 0.16) - 0.5) * 0.16;
roughnessFactor = clamp(roughnessFactor + wcRoughMod, 0.65, 0.98);`,
      );
  };
  mat.customProgramCacheKey = () => 'wc-terrain-fbm-v3';
  return mat;
}

export function TerrainMesh({ scene }: TerrainMeshProps) {
  const textures = useMemo(() => getCityTextureBank(), []);
  const terrainMat = useMemo(() => createMicroNoiseTerrainMaterial(), []);
  const hydro = useMemo(() => buildAllTerrainAndHydro(scene), [scene]);

  useEffect(() => {
    return () => {
      hydro.terrainGeo.dispose();
      hydro.skirtGeo.dispose();
      hydro.beachGeo?.dispose();
      hydro.seawallGeo?.dispose();
      hydro.pierDeckGeo?.dispose();
      hydro.pierPilingGeo?.dispose();
      hydro.embankmentGeo?.dispose();
      hydro.riverwalkDeckGeo?.dispose();
      hydro.riverwalkWallGeo?.dispose();
      hydro.riverwalkRailGeo?.dispose();
      hydro.portableWaterGeo?.dispose();
      hydro.reflectorWaterGeo?.dispose();
      hydro.bridgeRoadGeo?.dispose();
      hydro.bridgeStructGeo?.dispose();
      hydro.bridgeMarkGeo?.dispose();
      hydro.basculeSteelGeo?.dispose();
      hydro.basculeHouseGeo?.dispose();
      hydro.basculeRoofGeo?.dispose();
      hydro.stoneBridgeBodyGeo?.dispose();
      hydro.stoneBridgeDeckGeo?.dispose();
      hydro.fountainStoneGeo?.dispose();
      hydro.fountainWaterGeo?.dispose();
      hydro.retainingConcreteGeo?.dispose();
      hydro.retainingStoneGeo?.dispose();
    };
  }, [hydro]);

  useEffect(() => {
    return () => {
      terrainMat.dispose();
    };
  }, [terrainMat]);

  const seawallNScale = useMemo(
    () => new THREE.Vector2(textures.seawallGranite.normalScale, textures.seawallGranite.normalScale),
    [textures],
  );
  const boardwalkNScale = useMemo(
    () => new THREE.Vector2(textures.boardwalk.normalScale, textures.boardwalk.normalScale),
    [textures],
  );
  const concreteNScale = useMemo(
    () => new THREE.Vector2(textures.concrete.normalScale, textures.concrete.normalScale),
    [textures],
  );
  const asphaltNScale = useMemo(
    () => new THREE.Vector2(textures.asphalt.normalScale, textures.asphalt.normalScale),
    [textures],
  );
  const marbleNScale = useMemo(
    () => new THREE.Vector2(textures.marbleCarved.normalScale, textures.marbleCarved.normalScale),
    [textures],
  );
  const stoneFlagNScale = useMemo(
    () => new THREE.Vector2(textures.stoneFlag.normalScale, textures.stoneFlag.normalScale),
    [textures],
  );
  const plazaNScale = useMemo(
    () => new THREE.Vector2(textures.plazaStone.normalScale, textures.plazaStone.normalScale),
    [textures],
  );
  const roofSlateNScale = useMemo(
    () => new THREE.Vector2(textures.roofSlate.normalScale, textures.roofSlate.normalScale),
    [textures],
  );

  const hasBridges = Boolean(
    hydro.bridgeRoadGeo ||
      hydro.bridgeStructGeo ||
      hydro.basculeSteelGeo ||
      hydro.stoneBridgeBodyGeo ||
      hydro.stoneBridgeDeckGeo,
  );

  return (
    <group name="TerrainAndHydrology">
      <mesh name="CityTerrain" geometry={hydro.terrainGeo} material={terrainMat} receiveShadow />

      <mesh name="TerrainDioramaSkirt" geometry={hydro.skirtGeo} receiveShadow>
        <meshStandardMaterial color="#2a2f38" roughness={0.88} metalness={0.06} />
      </mesh>

      {hydro.beachGeo && (
        <mesh name="CoastBeaches" geometry={hydro.beachGeo} receiveShadow>
          <meshStandardMaterial
            color="#e7d7ae"
            roughness={0.94}
            metalness={0.02}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}

      {hydro.seawallGeo && (
        <mesh name="CoastSeawalls" geometry={hydro.seawallGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#c6c2ba"
            map={textures.seawallGranite.map}
            normalMap={textures.seawallGranite.normalMap}
            normalScale={seawallNScale}
            roughnessMap={textures.seawallGranite.roughnessMap}
            metalnessMap={textures.seawallGranite.metalnessMap}
            aoMap={textures.seawallGranite.aoMap}
            aoMapIntensity={textures.seawallGranite.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.pierDeckGeo && (
        <mesh name="MarinaPierDecks" geometry={hydro.pierDeckGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#dac5a6"
            map={textures.boardwalk.map}
            normalMap={textures.boardwalk.normalMap}
            normalScale={boardwalkNScale}
            roughnessMap={textures.boardwalk.roughnessMap}
            metalnessMap={textures.boardwalk.metalnessMap}
            aoMap={textures.boardwalk.aoMap}
            aoMapIntensity={textures.boardwalk.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.pierPilingGeo && (
        <mesh name="MarinaPierPilings" geometry={hydro.pierPilingGeo} castShadow receiveShadow>
          <meshStandardMaterial color="#5c4b3c" roughness={0.9} metalness={0.05} />
        </mesh>
      )}

      {hydro.embankmentGeo && (
        <mesh name="RiverEmbankments" geometry={hydro.embankmentGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#b4afa4"
            map={textures.seawallGranite.map}
            normalMap={textures.seawallGranite.normalMap}
            normalScale={seawallNScale}
            roughnessMap={textures.seawallGranite.roughnessMap}
            metalnessMap={textures.seawallGranite.metalnessMap}
            aoMap={textures.seawallGranite.aoMap}
            aoMapIntensity={textures.seawallGranite.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.riverwalkDeckGeo && (
        <mesh name="ChicagoRiverwalkDecks" geometry={hydro.riverwalkDeckGeo} receiveShadow>
          <meshStandardMaterial
            color="#dcd5c8"
            map={textures.plazaStone.map}
            normalMap={textures.plazaStone.normalMap}
            normalScale={plazaNScale}
            roughnessMap={textures.plazaStone.roughnessMap}
            metalnessMap={textures.plazaStone.metalnessMap}
            aoMap={textures.plazaStone.aoMap}
            aoMapIntensity={textures.plazaStone.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.riverwalkWallGeo && (
        <mesh name="ChicagoRiverwalkWalls" geometry={hydro.riverwalkWallGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#ccc6b9"
            map={textures.marbleCarved.map}
            normalMap={textures.marbleCarved.normalMap}
            normalScale={marbleNScale}
            roughnessMap={textures.marbleCarved.roughnessMap}
            metalnessMap={textures.marbleCarved.metalnessMap}
            aoMap={textures.marbleCarved.aoMap}
            aoMapIntensity={textures.marbleCarved.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.riverwalkRailGeo && (
        <mesh name="ChicagoRiverwalkRailings" geometry={hydro.riverwalkRailGeo} castShadow>
          <meshStandardMaterial color="#2e343d" roughness={0.42} metalness={0.62} />
        </mesh>
      )}

      {hydro.fountainStoneGeo && (
        <mesh name="GrantParkFountainStone" geometry={hydro.fountainStoneGeo} castShadow receiveShadow>
          <meshStandardMaterial
            color="#e9dcd2"
            map={textures.marbleCarved.map}
            normalMap={textures.marbleCarved.normalMap}
            normalScale={marbleNScale}
            roughnessMap={textures.marbleCarved.roughnessMap}
            metalnessMap={textures.marbleCarved.metalnessMap}
            aoMap={textures.marbleCarved.aoMap}
            aoMapIntensity={textures.marbleCarved.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.fountainWaterGeo && (
        <mesh name="GrantParkFountainWater" geometry={hydro.fountainWaterGeo}>
          <meshStandardMaterial
            vertexColors
            roughness={0.12}
            metalness={0.18}
            transparent
            opacity={0.86}
          />
        </mesh>
      )}

      {hydro.retainingConcreteGeo && (
        <mesh
          name="RetainingWallsConcrete"
          geometry={hydro.retainingConcreteGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            color="#d0d4da"
            map={textures.concrete.map}
            normalMap={textures.concrete.normalMap}
            normalScale={concreteNScale}
            roughnessMap={textures.concrete.roughnessMap}
            metalnessMap={textures.concrete.metalnessMap}
            aoMap={textures.concrete.aoMap}
            aoMapIntensity={textures.concrete.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hydro.retainingStoneGeo && (
        <mesh
          name="RetainingWallsStone"
          geometry={hydro.retainingStoneGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            color="#ada99f"
            map={textures.seawallGranite.map}
            normalMap={textures.seawallGranite.normalMap}
            normalScale={seawallNScale}
            roughnessMap={textures.seawallGranite.roughnessMap}
            metalnessMap={textures.seawallGranite.metalnessMap}
            aoMap={textures.seawallGranite.aoMap}
            aoMapIntensity={textures.seawallGranite.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {hasBridges && (
        <group name="RiverBridges">
          {hydro.bridgeStructGeo && (
            <mesh
              name="BridgeStructures"
              geometry={hydro.bridgeStructGeo}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial
                color="#d8dce1"
                map={textures.concrete.map}
                normalMap={textures.concrete.normalMap}
                normalScale={concreteNScale}
                roughnessMap={textures.concrete.roughnessMap}
                metalnessMap={textures.concrete.metalnessMap}
                aoMap={textures.concrete.aoMap}
                aoMapIntensity={textures.concrete.aoIntensity}
                roughness={1.0}
                metalness={1.0}
              />
            </mesh>
          )}
          {hydro.bridgeRoadGeo && (
            <mesh name="BridgeDecks" geometry={hydro.bridgeRoadGeo} receiveShadow>
              <meshStandardMaterial
                color="#6a707a"
                map={textures.asphalt.map}
                normalMap={textures.asphalt.normalMap}
                normalScale={asphaltNScale}
                roughnessMap={textures.asphalt.roughnessMap}
                metalnessMap={textures.asphalt.metalnessMap}
                aoMap={textures.asphalt.aoMap}
                aoMapIntensity={textures.asphalt.aoIntensity}
                roughness={1.0}
                metalness={1.0}
                polygonOffset
                polygonOffsetFactor={-1}
                polygonOffsetUnits={-1}
              />
            </mesh>
          )}
          {hydro.bridgeMarkGeo && (
            <mesh name="BridgeMarkings" geometry={hydro.bridgeMarkGeo}>
              <meshStandardMaterial
                color="#eee4c4"
                roughness={0.72}
                metalness={0.02}
                polygonOffset
                polygonOffsetFactor={-2}
                polygonOffsetUnits={-2}
              />
            </mesh>
          )}
          {hydro.basculeSteelGeo && (
            <mesh
              name="ChicagoBasculeTrusses"
              geometry={hydro.basculeSteelGeo}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial color="#313944" roughness={0.44} metalness={0.68} />
            </mesh>
          )}
          {hydro.basculeHouseGeo && (
            <mesh
              name="ChicagoBridgehouses"
              geometry={hydro.basculeHouseGeo}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial
                color="#dfd7c8"
                map={textures.marbleCarved.map}
                normalMap={textures.marbleCarved.normalMap}
                normalScale={marbleNScale}
                roughnessMap={textures.marbleCarved.roughnessMap}
                metalnessMap={textures.marbleCarved.metalnessMap}
                aoMap={textures.marbleCarved.aoMap}
                aoMapIntensity={textures.marbleCarved.aoIntensity}
                roughness={1.0}
                metalness={1.0}
              />
            </mesh>
          )}
          {hydro.basculeRoofGeo && (
            <mesh
              name="ChicagoBridgehouseRoofs"
              geometry={hydro.basculeRoofGeo}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial
                color="#4a6c64"
                map={textures.roofSlate.map}
                normalMap={textures.roofSlate.normalMap}
                normalScale={roofSlateNScale}
                roughnessMap={textures.roofSlate.roughnessMap}
                metalnessMap={textures.roofSlate.metalnessMap}
                aoMap={textures.roofSlate.aoMap}
                aoMapIntensity={textures.roofSlate.aoIntensity}
                roughness={1.0}
                metalness={1.0}
              />
            </mesh>
          )}
          {hydro.stoneBridgeBodyGeo && (
            <mesh
              name="StoneArchBridgeBodies"
              geometry={hydro.stoneBridgeBodyGeo}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial
                color="#dcd6ca"
                map={textures.marbleCarved.map}
                normalMap={textures.marbleCarved.normalMap}
                normalScale={marbleNScale}
                roughnessMap={textures.marbleCarved.roughnessMap}
                metalnessMap={textures.marbleCarved.metalnessMap}
                aoMap={textures.marbleCarved.aoMap}
                aoMapIntensity={textures.marbleCarved.aoIntensity}
                roughness={1.0}
                metalness={1.0}
              />
            </mesh>
          )}
          {hydro.stoneBridgeDeckGeo && (
            <mesh name="StoneArchBridgeDecks" geometry={hydro.stoneBridgeDeckGeo} receiveShadow>
              <meshStandardMaterial
                color="#cacbd0"
                map={textures.stoneFlag.map}
                normalMap={textures.stoneFlag.normalMap}
                normalScale={stoneFlagNScale}
                roughnessMap={textures.stoneFlag.roughnessMap}
                metalnessMap={textures.stoneFlag.metalnessMap}
                aoMap={textures.stoneFlag.aoMap}
                aoMapIntensity={textures.stoneFlag.aoIntensity}
                roughness={1.0}
                metalness={1.0}
                polygonOffset
                polygonOffsetFactor={-1}
                polygonOffsetUnits={-1}
              />
            </mesh>
          )}
        </group>
      )}
    </group>
  );
}
