/**
 * Multi-Part 2.5D Architectural Renderer (V3 《营造法式》 & CS2 Edition).
 *
 * Renders ALL 11 `FacadeStyle`s + carved Hanbaiyu marble `须弥座`/`丹陛`/`勾栏` +
 * `六抹隔扇门窗` lattice doors + 4 glazed/clay/slate roof tile surfaces (`roofClay`,
 * `roofSlate`, `roofImperialGold`, `roofGreenGlaze`) + atmosphere-reactive window glow
 * and O(log N) triangle-exact clicking.
 */
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { BuildingInstance, CityScene, FacadeStyle } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import type { SelectedContext } from '../core/llm';
import { getCityTextureBank, type SurfaceTextureSet } from './textures';
import {
  ALL_FACADE_STYLES,
  compileBuildingsRenderData,
  findBuildingByTriangle,
} from './builders/buildingsBuilder';
import type { IndexedRange } from './builders/geomUtil';

export interface BuildingsMeshProps {
  scene: CityScene;
  atmosphere: Atmosphere;
  selection: SelectedContext | null;
  onSelect?: (selection: SelectedContext | null) => void;
}

function surfaceMatProps(s: SurfaceTextureSet) {
  return {
    map: s.map,
    normalMap: s.normalMap,
    normalScale: new THREE.Vector2(s.normalScale, s.normalScale),
    roughnessMap: s.roughnessMap,
    metalnessMap: s.metalnessMap,
    aoMap: s.aoMap,
    aoMapIntensity: s.aoIntensity,
    roughness: 1.0,
    metalness: 1.0,
  };
}

function SelectionHighlight({
  scene,
  selection,
}: {
  scene: CityScene;
  selection: SelectedContext | null;
}) {
  const highlight = useMemo(() => {
    if (!selection) return null;

    if (selection.kind === 'building') {
      const b = scene.buildings.find((item) => item.id === selection.id);
      if (!b) return null;
      let maxR = 8;
      for (const part of b.parts) {
        maxR = Math.max(maxR, Math.hypot(part.width * 0.5, part.depth * 0.5) + 2.2);
      }
      return {
        x: b.center.x,
        y: b.center.y + 0.5,
        z: b.center.z,
        radius: maxR,
        height: b.totalHeight + 2.5,
      };
    }

    if (selection.kind === 'parcel') {
      const p = scene.parcels.find((item) => item.id === selection.id);
      if (!p) return null;
      return {
        x: p.centroid.x,
        y: p.elevation + 0.6,
        z: p.centroid.z,
        radius: Math.max(8, Math.sqrt(p.area / Math.PI) + 2),
        height: 8,
      };
    }

    if (selection.kind === 'landmark') {
      const lm = scene.spec.landmarks.find((item) => item.id === selection.id);
      if (!lm) return null;
      const b = scene.buildings.find((item) => item.landmarkId === lm.id);
      return {
        x: lm.position[0],
        y: (b?.center.y ?? scene.terrain.waterLevel + 4) + 0.8,
        z: lm.position[1],
        radius: Math.max(12, lm.radius * 0.72),
        height: (b?.totalHeight ?? lm.height ?? 18) + 4,
      };
    }

    if (selection.kind === 'district') {
      const d = scene.spec.districts.find((item) => item.id === selection.id);
      if (!d) return null;
      return {
        x: d.center[0],
        y: scene.terrain.maxElevation + 1.5,
        z: d.center[1],
        radius: d.radius,
        height: 4,
      };
    }

    return null;
  }, [scene, selection]);

  if (!highlight) return null;

  return (
    <group
      name="SelectionHighlightHelper"
      userData={{ exportExclude: true }}
      position={[highlight.x, highlight.y, highlight.z]}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]} userData={{ exportExclude: true }}>
        <ringGeometry args={[highlight.radius * 0.94, highlight.radius * 1.04, 56]} />
        <meshBasicMaterial
          color="#5ec8e5"
          transparent
          opacity={0.94}
          side={THREE.DoubleSide}
          depthTest={false}
        />
      </mesh>
      <mesh position={[0, 0.45, 0]} userData={{ exportExclude: true }}>
        <cylinderGeometry
          args={[highlight.radius * 0.99, highlight.radius * 0.99, 0.9, 44, 1, true]}
        />
        <meshBasicMaterial
          color="#5ec8e5"
          transparent
          opacity={0.2}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function BuildingsMesh({ scene, atmosphere, selection, onSelect }: BuildingsMeshProps) {
  const textures = useMemo(() => getCityTextureBank(), []);
  const facadeMatRefs = useRef<Partial<Record<FacadeStyle, THREE.MeshStandardMaterial | null>>>({});
  const latticeMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  const compiled = useMemo(() => compileBuildingsRenderData(scene), [scene]);

  useEffect(() => {
    return () => {
      for (const b of compiled.facadeBatches) b.entry.geo.dispose();
      compiled.plinthBatch?.geo.dispose();
      compiled.marbleCarvedBatch?.geo.dispose();
      compiled.latticeDoorBatch?.geo.dispose();
      compiled.roofClayBatch?.geo.dispose();
      compiled.roofSlateBatch?.geo.dispose();
      compiled.roofImperialGoldBatch?.geo.dispose();
      compiled.roofGreenGlazeBatch?.geo.dispose();
      compiled.roofFlatBatch?.geo.dispose();
      compiled.accentMetalBatch?.geo.dispose();
      compiled.vermilionTrimBatch?.geo.dispose();
    };
  }, [compiled]);

  const surfMats = useMemo(
    () => ({
      plinth: surfaceMatProps(textures.plinth),
      marbleCarved: surfaceMatProps(textures.marbleCarved),
      roofClay: surfaceMatProps(textures.roofClay),
      roofSlate: surfaceMatProps(textures.roofSlate),
      roofImperialGold: surfaceMatProps(textures.roofImperialGold),
      roofGreenGlaze: surfaceMatProps(textures.roofGreenGlaze),
    }),
    [textures],
  );

  const facadeNormalScales = useMemo(() => {
    const out = {} as Record<FacadeStyle, THREE.Vector2>;
    for (const style of ALL_FACADE_STYLES) {
      const s = textures.facades[style].normalScale;
      out[style] = new THREE.Vector2(s, s);
    }
    return out;
  }, [textures]);

  const latticeNormalScale = useMemo(
    () =>
      new THREE.Vector2(
        textures.ancientLatticeDoor.normalScale,
        textures.ancientLatticeDoor.normalScale,
      ),
    [textures],
  );

  const emissiveIntensity =
    atmosphere === 'night' ? 1.75 : atmosphere === 'golden' ? 0.85 : 0.08;

  useEffect(() => {
    for (const style of ALL_FACADE_STYLES) {
      const mat = facadeMatRefs.current[style];
      if (mat) {
        mat.emissiveIntensity = emissiveIntensity;
        mat.needsUpdate = true;
      }
    }
    if (latticeMatRef.current) {
      latticeMatRef.current.emissiveIntensity = emissiveIntensity;
      latticeMatRef.current.needsUpdate = true;
    }
  }, [emissiveIntensity]);

  const makeClickHandler =
    (ranges: ReadonlyArray<IndexedRange<BuildingInstance>>) => (e: ThreeEvent<MouseEvent>) => {
      if (!onSelect) return;
      const b = findBuildingByTriangle(ranges, e.faceIndex);
      if (!b) return;
      e.stopPropagation();
      const district = scene.spec.districts.find((d) => d.id === b.districtId);
      const landmark = b.landmarkId
        ? scene.spec.landmarks.find((l) => l.id === b.landmarkId)
        : undefined;
      onSelect({
        kind: landmark ? 'landmark' : 'building',
        id: landmark ? landmark.id : b.id,
        districtId: b.districtId,
        label: landmark
          ? landmark.name
          : `${district?.name ?? '街区'} · ${b.floors}F 建筑`,
      });
    };

  const latticePbr = textures.ancientLatticeDoor;

  return (
    <group name="CityBuildings">
      {compiled.facadeBatches.map(({ style, entry }) => {
        const pbr = textures.facades[style];
        return (
          <mesh
            key={entry.key}
            name={entry.key}
            geometry={entry.geo}
            castShadow
            receiveShadow
            onClick={makeClickHandler(entry.ranges)}
          >
            <meshStandardMaterial
              ref={(m) => {
                facadeMatRefs.current[style] = m;
              }}
              vertexColors
              map={pbr.map}
              normalMap={pbr.normalMap}
              normalScale={facadeNormalScales[style]}
              roughnessMap={pbr.roughnessMap}
              metalnessMap={pbr.metalnessMap}
              aoMap={pbr.aoMap}
              aoMapIntensity={pbr.aoIntensity}
              emissiveMap={pbr.emissiveMap}
              emissive={pbr.emissiveColor}
              emissiveIntensity={emissiveIntensity}
              roughness={1.0}
              metalness={1.0}
            />
          </mesh>
        );
      })}

      {compiled.plinthBatch && (
        <mesh
          name={compiled.plinthBatch.key}
          geometry={compiled.plinthBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.plinthBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.plinth} />
        </mesh>
      )}

      {compiled.marbleCarvedBatch && (
        <mesh
          name={compiled.marbleCarvedBatch.key}
          geometry={compiled.marbleCarvedBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.marbleCarvedBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.marbleCarved} />
        </mesh>
      )}

      {compiled.latticeDoorBatch && (
        <mesh
          name={compiled.latticeDoorBatch.key}
          geometry={compiled.latticeDoorBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.latticeDoorBatch.ranges)}
        >
          <meshStandardMaterial
            ref={latticeMatRef}
            vertexColors
            map={latticePbr.map}
            normalMap={latticePbr.normalMap}
            normalScale={latticeNormalScale}
            roughnessMap={latticePbr.roughnessMap}
            metalnessMap={latticePbr.metalnessMap}
            aoMap={latticePbr.aoMap}
            aoMapIntensity={latticePbr.aoIntensity}
            emissiveMap={latticePbr.emissiveMap}
            emissive={latticePbr.emissiveColor}
            emissiveIntensity={emissiveIntensity}
            roughness={1.0}
            metalness={1.0}
          />
        </mesh>
      )}

      {compiled.roofClayBatch && (
        <mesh
          name={compiled.roofClayBatch.key}
          geometry={compiled.roofClayBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.roofClayBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.roofClay} />
        </mesh>
      )}

      {compiled.roofSlateBatch && (
        <mesh
          name={compiled.roofSlateBatch.key}
          geometry={compiled.roofSlateBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.roofSlateBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.roofSlate} />
        </mesh>
      )}

      {compiled.roofImperialGoldBatch && (
        <mesh
          name={compiled.roofImperialGoldBatch.key}
          geometry={compiled.roofImperialGoldBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.roofImperialGoldBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.roofImperialGold} />
        </mesh>
      )}

      {compiled.roofGreenGlazeBatch && (
        <mesh
          name={compiled.roofGreenGlazeBatch.key}
          geometry={compiled.roofGreenGlazeBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.roofGreenGlazeBatch.ranges)}
        >
          <meshStandardMaterial vertexColors {...surfMats.roofGreenGlaze} />
        </mesh>
      )}

      {compiled.roofFlatBatch && (
        <mesh
          name={compiled.roofFlatBatch.key}
          geometry={compiled.roofFlatBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.roofFlatBatch.ranges)}
        >
          <meshStandardMaterial vertexColors roughness={0.86} metalness={0.06} />
        </mesh>
      )}

      {compiled.accentMetalBatch && (
        <mesh
          name={compiled.accentMetalBatch.key}
          geometry={compiled.accentMetalBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.accentMetalBatch.ranges)}
        >
          <meshStandardMaterial vertexColors roughness={0.36} metalness={0.56} />
        </mesh>
      )}

      {compiled.vermilionTrimBatch && (
        <mesh
          name={compiled.vermilionTrimBatch.key}
          geometry={compiled.vermilionTrimBatch.geo}
          castShadow
          receiveShadow
          onClick={makeClickHandler(compiled.vermilionTrimBatch.ranges)}
        >
          <meshStandardMaterial vertexColors roughness={0.62} metalness={0.12} />
        </mesh>
      )}

      <SelectionHighlight scene={scene} selection={selection} />
    </group>
  );
}
