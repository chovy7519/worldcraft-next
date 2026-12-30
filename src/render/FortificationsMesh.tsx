/**
 * V3 《营造法式》 Chinese Ancient Capital Fortifications & Lifang Ward Walls Renderer:
 * Asymmetric battered masonry city walls with 3D `垛口` crenellations, `马面` bastions,
 * arched `城门楼` gatehouses with 6-segment barrel-vault tunnels, `瓮城` barbicans,
 * cruciform `角楼` watchtowers, and interior `里坊坊墙` ward enclosures.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { CityScene } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import { getCityTextureBank } from './textures';
import { buildFortificationsGeometry } from './builders/fortificationsBuilder';

export interface FortificationsMeshProps {
  scene: CityScene;
  atmosphere: Atmosphere;
}

export function FortificationsMesh({ scene, atmosphere }: FortificationsMeshProps) {
  const textures = useMemo(() => getCityTextureBank(), []);
  const fort = useMemo(
    () => buildFortificationsGeometry(scene.cityWalls, scene.lifangWalls),
    [scene.cityWalls, scene.lifangWalls],
  );

  useEffect(() => {
    return () => {
      fort?.fortressStoneGeo?.dispose();
      fort?.vermilionWoodGeo?.dispose();
      fort?.roofTileGeo?.dispose();
      fort?.ridgeTrimGeo?.dispose();
      fort?.lifangWallGeo?.dispose();
      fort?.lifangRoofGeo?.dispose();
    };
  }, [fort]);

  const stonePbr = textures.facades.fortress_stone;
  const woodPbr = textures.facades.ancient_vermilion_wood;
  const slatePbr = textures.roofSlate;
  const plinthPbr = textures.plinth;

  const stoneNScale = useMemo(
    () => new THREE.Vector2(stonePbr.normalScale, stonePbr.normalScale),
    [stonePbr],
  );
  const woodNScale = useMemo(
    () => new THREE.Vector2(woodPbr.normalScale, woodPbr.normalScale),
    [woodPbr],
  );
  const roofNScale = useMemo(
    () => new THREE.Vector2(slatePbr.normalScale, slatePbr.normalScale),
    [slatePbr],
  );
  const plinthNScale = useMemo(
    () => new THREE.Vector2(plinthPbr.normalScale, plinthPbr.normalScale),
    [plinthPbr],
  );

  if (!fort) return null;
  const emissiveIntensity = atmosphere === 'night' ? 1.65 : atmosphere === 'golden' ? 0.82 : 0.1;

  return (
    <group name="AncientFortifications">
      {fort.fortressStoneGeo && (
        <mesh
          name="FortressWallsAndBastions"
          geometry={fort.fortressStoneGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            vertexColors
            map={stonePbr.map}
            normalMap={stonePbr.normalMap}
            normalScale={stoneNScale}
            roughnessMap={stonePbr.roughnessMap}
            metalnessMap={stonePbr.metalnessMap}
            aoMap={stonePbr.aoMap}
            aoMapIntensity={stonePbr.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {fort.vermilionWoodGeo && (
        <mesh
          name="GatehouseAndCornerTowerTimber"
          geometry={fort.vermilionWoodGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            vertexColors
            map={woodPbr.map}
            normalMap={woodPbr.normalMap}
            normalScale={woodNScale}
            roughnessMap={woodPbr.roughnessMap}
            metalnessMap={woodPbr.metalnessMap}
            aoMap={woodPbr.aoMap}
            aoMapIntensity={woodPbr.aoIntensity}
            emissiveMap={woodPbr.emissiveMap}
            emissive={woodPbr.emissiveColor}
            emissiveIntensity={emissiveIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {fort.roofTileGeo && (
        <mesh
          name="FortressFlyingEaveRoofs"
          geometry={fort.roofTileGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            vertexColors
            map={slatePbr.map}
            normalMap={slatePbr.normalMap}
            normalScale={roofNScale}
            roughnessMap={slatePbr.roughnessMap}
            metalnessMap={slatePbr.metalnessMap}
            aoMap={slatePbr.aoMap}
            aoMapIntensity={slatePbr.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {fort.ridgeTrimGeo && (
        <mesh name="FortressRoofRidges" geometry={fort.ridgeTrimGeo} castShadow>
          <meshStandardMaterial vertexColors roughness={0.42} metalness={0.38} />
        </mesh>
      )}

      {fort.lifangWallGeo && (
        <mesh name="LifangWardWalls" geometry={fort.lifangWallGeo} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={plinthPbr.map}
            normalMap={plinthPbr.normalMap}
            normalScale={plinthNScale}
            roughnessMap={plinthPbr.roughnessMap}
            metalnessMap={plinthPbr.metalnessMap}
            aoMap={plinthPbr.aoMap}
            aoMapIntensity={plinthPbr.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {fort.lifangRoofGeo && (
        <mesh name="LifangWardWallCopings" geometry={fort.lifangRoofGeo} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={slatePbr.map}
            normalMap={slatePbr.normalMap}
            normalScale={roofNScale}
            roughnessMap={slatePbr.roughnessMap}
            metalnessMap={slatePbr.metalnessMap}
            aoMap={slatePbr.aoMap}
            aoMapIntensity={slatePbr.aoIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}
    </group>
  );
}
