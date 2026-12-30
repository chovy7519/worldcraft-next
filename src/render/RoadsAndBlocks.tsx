/**
 * V3 CS2 Seamless Filleted Intersections, Roundabouts, Ramps, 8-Tier Roads,
 * Green Bike Lanes, Parcel Hardscapes & Clickable Terrain-Draped Stone Plazas Renderer.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { CityParcel, CityScene } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import type { SelectedContext } from '../core/llm';
import { getCityTextureBank, type SurfaceTextureSet } from './textures';
import { buildAllRoadsAndPlazas } from './builders/roadsBuilder';

export interface RoadsAndBlocksProps {
  scene: CityScene;
  atmosphere?: Atmosphere;
  onSelect?: (selection: SelectedContext | null) => void;
}

function surfaceMaterialProps(surface: SurfaceTextureSet, polyOffset?: number) {
  return {
    map: surface.map,
    normalMap: surface.normalMap,
    normalScale: new THREE.Vector2(surface.normalScale, surface.normalScale),
    roughnessMap: surface.roughnessMap,
    metalnessMap: surface.metalnessMap,
    aoMap: surface.aoMap,
    aoMapIntensity: surface.aoIntensity,
    roughness: 1.0,
    metalness: 1.0,
    ...(polyOffset !== undefined
      ? {
          polygonOffset: true,
          polygonOffsetFactor: polyOffset,
          polygonOffsetUnits: polyOffset,
        }
      : {}),
  };
}

export function RoadsAndBlocks({ scene, atmosphere = 'day', onSelect }: RoadsAndBlocksProps) {
  const textures = useMemo(() => getCityTextureBank(), []);
  const roads = useMemo(() => buildAllRoadsAndPlazas(scene), [scene]);

  useEffect(() => {
    return () => {
      roads.asphaltGeo?.dispose();
      roads.stoneFlagGeo?.dispose();
      roads.cobbleGeo?.dispose();
      roads.boardwalkGeo?.dispose();
      roads.sidewalkGeo?.dispose();
      roads.viaductStructGeo?.dispose();
      roads.lRailSteelGeo?.dispose();
      roads.lStationCanopyGeo?.dispose();
      roads.lStationGlowGeo?.dispose();
      roads.medianGreenGeo?.dispose();
      roads.bikeLaneGeo?.dispose();
      roads.markingsWhiteGeo?.dispose();
      roads.markingsYellowGeo?.dispose();
      roads.hardscapeStoneGeo?.dispose();
      roads.hardscapeAsphaltGeo?.dispose();
      roads.hardscapeHedgeGeo?.dispose();
      for (const pm of roads.plazaMeshes) pm.geo.dispose();
    };
  }, [roads]);

  const stationGlowIntensity =
    atmosphere === 'night' ? 3.2 : atmosphere === 'golden' ? 1.85 : 0.4;

  const mats = useMemo(
    () => ({
      sidewalk: surfaceMaterialProps(textures.plazaStone, -1),
      asphalt: surfaceMaterialProps(textures.asphalt, -1),
      stoneFlag: surfaceMaterialProps(textures.stoneFlag, -1),
      cobble: surfaceMaterialProps(textures.cobble, -1),
      boardwalk: surfaceMaterialProps(textures.boardwalk, -1),
      viaduct: surfaceMaterialProps(textures.concrete),
      plaza: surfaceMaterialProps(textures.plazaStone, -1),
    }),
    [textures],
  );

  const handlePlazaClick = (parcel: CityParcel) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!onSelect) return;
    const district = scene.spec.districts.find((d) => d.id === parcel.districtId);
    onSelect({
      kind: parcel.landmarkId ? 'landmark' : 'parcel',
      id: parcel.landmarkId ?? parcel.id,
      districtId: parcel.districtId,
      label: parcel.landmarkId
        ? scene.spec.landmarks.find((l) => l.id === parcel.landmarkId)?.name ?? '城市地标'
        : `${district?.name ?? '街区'} · 广场地块`,
    });
  };

  return (
    <group name="RoadsAndPlazas">
      {roads.sidewalkGeo && (
        <mesh name="RoadSidewalks" geometry={roads.sidewalkGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.sidewalk} />
        </mesh>
      )}

      {roads.asphaltGeo && (
        <mesh name="RoadsAsphalt" geometry={roads.asphaltGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.asphalt} />
        </mesh>
      )}

      {roads.stoneFlagGeo && (
        <mesh name="RoadsStoneFlag" geometry={roads.stoneFlagGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.stoneFlag} />
        </mesh>
      )}

      {roads.cobbleGeo && (
        <mesh name="RoadsCobble" geometry={roads.cobbleGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.cobble} />
        </mesh>
      )}

      {roads.boardwalkGeo && (
        <mesh name="RoadsBoardwalk" geometry={roads.boardwalkGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.boardwalk} />
        </mesh>
      )}

      {roads.viaductStructGeo && (
        <mesh
          name="ViaductAndRampStructures"
          geometry={roads.viaductStructGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial vertexColors {...mats.viaduct} />
        </mesh>
      )}

      {roads.lRailSteelGeo && (
        <mesh
          name="ChicagoElevatedRailSteel"
          geometry={roads.lRailSteelGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial vertexColors roughness={0.46} metalness={0.68} />
        </mesh>
      )}

      {roads.lStationCanopyGeo && (
        <mesh
          name="CTATransitStations"
          geometry={roads.lStationCanopyGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial vertexColors roughness={0.56} metalness={0.38} />
        </mesh>
      )}

      {roads.lStationGlowGeo && (
        <mesh name="CTATransitStationLights" geometry={roads.lStationGlowGeo}>
          <meshStandardMaterial
            vertexColors
            emissive="#ffdc94"
            emissiveIntensity={stationGlowIntensity}
            roughness={0.25}
          />
        </mesh>
      )}

      {roads.medianGreenGeo && (
        <mesh name="AvenueGreenMedians" geometry={roads.medianGreenGeo} receiveShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.88}
            metalness={0.02}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-2}
          />
        </mesh>
      )}

      {roads.bikeLaneGeo && (
        <mesh name="RoadBikeLanes" geometry={roads.bikeLaneGeo} receiveShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.82}
            metalness={0.02}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-2}
          />
        </mesh>
      )}

      {roads.markingsWhiteGeo && (
        <mesh name="RoadMarkingsWhite" geometry={roads.markingsWhiteGeo}>
          <meshStandardMaterial
            vertexColors
            roughness={0.7}
            metalness={0.02}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-3}
          />
        </mesh>
      )}

      {roads.markingsYellowGeo && (
        <mesh name="RoadMarkingsYellow" geometry={roads.markingsYellowGeo}>
          <meshStandardMaterial
            vertexColors
            roughness={0.7}
            metalness={0.02}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-3}
          />
        </mesh>
      )}

      {roads.hardscapeStoneGeo && (
        <mesh name="ParcelHardscapePaving" geometry={roads.hardscapeStoneGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.plaza} />
        </mesh>
      )}

      {roads.hardscapeAsphaltGeo && (
        <mesh name="ParcelHardscapeParking" geometry={roads.hardscapeAsphaltGeo} receiveShadow>
          <meshStandardMaterial vertexColors {...mats.asphalt} />
        </mesh>
      )}

      {roads.hardscapeHedgeGeo && (
        <mesh
          name="ParcelHardscapeHedges"
          geometry={roads.hardscapeHedgeGeo}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial vertexColors roughness={0.9} metalness={0.02} />
        </mesh>
      )}

      {roads.plazaMeshes.length > 0 && (
        <group name="UrbanPlazas">
          {roads.plazaMeshes.map(({ parcel, geo }) => (
            <mesh
              key={parcel.id}
              name={`Plaza_${parcel.id}`}
              geometry={geo}
              receiveShadow
              castShadow
              onClick={handlePlazaClick(parcel)}
            >
              <meshStandardMaterial
                color={parcel.landUse === 'landmark' ? '#e0d7c7' : '#d8cfc2'}
                side={THREE.DoubleSide}
                {...mats.plaza}
              />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}
