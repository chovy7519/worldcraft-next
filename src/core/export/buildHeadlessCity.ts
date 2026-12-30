/**
 * 100% DOM-Free & React-Free Headless Three.js City Scene Builder & Compact GLB Exporter (V3).
 *
 * Shared identically by Node.js Agent CLI (`worldcraft generate --out-glb`) and Web Studio
 * (`一键导出 GLB`). Embeds all V3 layers (《营造法式》 architecture, barbicans, stone arch
 * bridges, CS2 filleted intersections/ramps/hardscapes, 16 prop kinds, 5-map PBR DataTextures)
 * PLUS optional embedded glTF 2.0 inspection `cameras[]` (`embedCameras = true` by default).
 */
import * as THREE from 'three';
import type { CityScene } from '../schema/scene';
import { getCityTextureBank, type ProceduralPbrSet, type SurfaceTextureSet } from '../../render/textures';
import { countExportStats, exportCityObjectToGlb } from '../../render/exportGlb';
import { buildAllTerrainAndHydro } from '../../render/builders/terrainBuilder';
import { buildFortificationsGeometry } from '../../render/builders/fortificationsBuilder';
import { buildAllRoadsAndPlazas } from '../../render/builders/roadsBuilder';
import { compileBuildingsRenderData } from '../../render/builders/buildingsBuilder';
import {
  PROP_PALETTES,
  createStreetscapeTemplates,
  groupStreetProps,
  populateInstancedProps,
} from '../../render/builders/streetscapeBuilder';

export interface HeadlessExportOptions {
  /** Embed `scene.cameraPresets` as named glTF 2.0 `cameras[]` nodes (default `true`). */
  embedCameras?: boolean;
}

export interface HeadlessGlbExportResult {
  buffer: ArrayBuffer;
  bytes: number;
  meshes: number;
  triangles: number;
  cameras: number;
}

function makeSurfaceMaterial(
  surface: SurfaceTextureSet,
  opts?: {
    color?: string;
    vertexColors?: boolean;
    side?: THREE.Side;
    polygonOffsetFactor?: number;
  },
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: opts?.color ?? '#ffffff',
    vertexColors: opts?.vertexColors ?? false,
    map: surface.map,
    normalMap: surface.normalMap,
    normalScale: new THREE.Vector2(surface.normalScale, surface.normalScale),
    roughnessMap: surface.roughnessMap,
    metalnessMap: surface.metalnessMap,
    aoMap: surface.aoMap,
    aoMapIntensity: surface.aoIntensity,
    roughness: 1.0,
    metalness: 1.0,
    side: opts?.side ?? THREE.FrontSide,
    polygonOffset: opts?.polygonOffsetFactor !== undefined,
    polygonOffsetFactor: opts?.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts?.polygonOffsetFactor ?? 0,
  });
}

function makeFacadeMaterial(
  pbr: ProceduralPbrSet,
  emissiveIntensity: number,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(pbr.normalScale, pbr.normalScale),
    roughnessMap: pbr.roughnessMap,
    metalnessMap: pbr.metalnessMap,
    aoMap: pbr.aoMap,
    aoMapIntensity: pbr.aoIntensity,
    emissiveMap: pbr.emissiveMap,
    emissive: new THREE.Color(pbr.emissiveColor),
    emissiveIntensity,
    roughness: 1.0,
    metalness: 1.0,
  });
}

export function buildHeadlessCityGroup(
  scene: CityScene,
  options?: HeadlessExportOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'WorldCraftCity';
  const embedCameras = options?.embedCameras ?? true;

  const textures = getCityTextureBank();
  const atm = scene.spec.atmosphere;
  const emissiveIntensity = atm === 'night' ? 1.65 : atm === 'golden' ? 0.78 : 0.08;
  const lampGlow = atm === 'night' ? 3.2 : atm === 'golden' ? 1.5 : 0.18;
  const lanternGlow = atm === 'night' ? 3.6 : atm === 'golden' ? 1.85 : 0.35;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry | null>(g: T): T => {
    if (g) ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const addMesh = (
    parent: THREE.Group,
    name: string,
    geo: THREE.BufferGeometry | null,
    mat: THREE.Material,
  ) => {
    if (!geo) return;
    trackGeo(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    parent.add(mesh);
  };

  // 1. Eroded 2.5D Terrain, Coast, Bridges (Modern + Stone Arch) & Retaining Walls
  const hydro = buildAllTerrainAndHydro(scene);
  if (hydro.reflectorWaterGeo) hydro.reflectorWaterGeo.dispose();

  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'TerrainAndHydrology';
  addMesh(
    terrainGroup,
    'CityTerrain',
    hydro.terrainGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02 })),
  );
  addMesh(
    terrainGroup,
    'TerrainDioramaSkirt',
    hydro.skirtGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.88, metalness: 0.06 })),
  );
  addMesh(
    terrainGroup,
    'CoastBeaches',
    hydro.beachGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#e5d5ad', roughness: 0.94, metalness: 0.02 })),
  );
  addMesh(
    terrainGroup,
    'CoastSeawalls',
    hydro.seawallGeo,
    trackMat(makeSurfaceMaterial(textures.seawallGranite, { color: '#c4c1ba' })),
  );
  addMesh(
    terrainGroup,
    'MarinaPierDecks',
    hydro.pierDeckGeo,
    trackMat(makeSurfaceMaterial(textures.boardwalk, { color: '#d8c3a5' })),
  );
  addMesh(
    terrainGroup,
    'MarinaPierPilings',
    hydro.pierPilingGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#5c4b3c', roughness: 0.9, metalness: 0.05 })),
  );
  addMesh(
    terrainGroup,
    'RiverEmbankments',
    hydro.embankmentGeo,
    trackMat(makeSurfaceMaterial(textures.seawallGranite, { color: '#b4afa4' })),
  );
  addMesh(
    terrainGroup,
    'ChicagoRiverwalkDecks',
    hydro.riverwalkDeckGeo,
    trackMat(makeSurfaceMaterial(textures.plazaStone, { color: '#dcd5c8' })),
  );
  addMesh(
    terrainGroup,
    'ChicagoRiverwalkWalls',
    hydro.riverwalkWallGeo,
    trackMat(makeSurfaceMaterial(textures.marbleCarved, { color: '#ccc6b9' })),
  );
  addMesh(
    terrainGroup,
    'ChicagoRiverwalkRailings',
    hydro.riverwalkRailGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#2e343d', roughness: 0.42, metalness: 0.62 })),
  );
  addMesh(
    terrainGroup,
    'GrantParkFountainStone',
    hydro.fountainStoneGeo,
    trackMat(makeSurfaceMaterial(textures.marbleCarved, { color: '#e9dcd2' })),
  );
  addMesh(
    terrainGroup,
    'GrantParkFountainWater',
    hydro.fountainWaterGeo,
    trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.12,
        metalness: 0.18,
        transparent: true,
        opacity: 0.86,
      }),
    ),
  );
  addMesh(
    terrainGroup,
    'CityWaterSurface',
    hydro.portableWaterGeo,
    trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.12,
        metalness: 0.28,
        transparent: true,
        opacity: 0.88,
      }),
    ),
  );
  addMesh(
    terrainGroup,
    'BridgeStructures',
    hydro.bridgeStructGeo,
    trackMat(makeSurfaceMaterial(textures.concrete, { color: '#d8dce1' })),
  );
  addMesh(
    terrainGroup,
    'BridgeDecks',
    hydro.bridgeRoadGeo,
    trackMat(makeSurfaceMaterial(textures.asphalt, { color: '#6b717b', polygonOffsetFactor: -1 })),
  );
  addMesh(
    terrainGroup,
    'BridgeMarkings',
    hydro.bridgeMarkGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#efe5c8', roughness: 0.72, metalness: 0.02 })),
  );
  addMesh(
    terrainGroup,
    'ChicagoBasculeTrusses',
    hydro.basculeSteelGeo,
    trackMat(new THREE.MeshStandardMaterial({ color: '#313944', roughness: 0.44, metalness: 0.68 })),
  );
  addMesh(
    terrainGroup,
    'ChicagoBridgehouses',
    hydro.basculeHouseGeo,
    trackMat(makeSurfaceMaterial(textures.marbleCarved, { color: '#dfd7c8' })),
  );
  addMesh(
    terrainGroup,
    'ChicagoBridgehouseRoofs',
    hydro.basculeRoofGeo,
    trackMat(makeSurfaceMaterial(textures.roofSlate, { color: '#4a6c64' })),
  );
  addMesh(
    terrainGroup,
    'StoneArchBridgeBodies',
    hydro.stoneBridgeBodyGeo,
    trackMat(makeSurfaceMaterial(textures.marbleCarved, { color: '#dcd6ca' })),
  );
  addMesh(
    terrainGroup,
    'StoneArchBridgeDecks',
    hydro.stoneBridgeDeckGeo,
    trackMat(makeSurfaceMaterial(textures.stoneFlag, { color: '#cacbd0', polygonOffsetFactor: -1 })),
  );
  addMesh(
    terrainGroup,
    'RetainingWallsConcrete',
    hydro.retainingConcreteGeo,
    trackMat(makeSurfaceMaterial(textures.concrete, { color: '#d0d4da' })),
  );
  addMesh(
    terrainGroup,
    'RetainingWallsStone',
    hydro.retainingStoneGeo,
    trackMat(makeSurfaceMaterial(textures.seawallGranite, { color: '#ada99f' })),
  );
  root.add(terrainGroup);

  // 2. Ancient Capital Fortifications (Walls, Barbicans, Gates, Corner Towers & Lifang Walls)
  const fort = buildFortificationsGeometry(scene.cityWalls, scene.lifangWalls);
  if (fort) {
    const fortGroup = new THREE.Group();
    fortGroup.name = 'AncientFortifications';
    addMesh(
      fortGroup,
      'FortressWallsAndBastions',
      fort.fortressStoneGeo,
      trackMat(makeFacadeMaterial(textures.facades.fortress_stone, 0)),
    );
    addMesh(
      fortGroup,
      'GatehouseAndCornerTowerTimber',
      fort.vermilionWoodGeo,
      trackMat(makeFacadeMaterial(textures.facades.ancient_vermilion_wood, emissiveIntensity)),
    );
    addMesh(
      fortGroup,
      'FortressFlyingEaveRoofs',
      fort.roofTileGeo,
      trackMat(makeSurfaceMaterial(textures.roofSlate, { vertexColors: true })),
    );
    addMesh(
      fortGroup,
      'FortressRoofRidges',
      fort.ridgeTrimGeo,
      trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35 })),
    );
    addMesh(
      fortGroup,
      'LifangWardWalls',
      fort.lifangWallGeo,
      trackMat(makeSurfaceMaterial(textures.plinth, { vertexColors: true })),
    );
    addMesh(
      fortGroup,
      'LifangWardWallCopings',
      fort.lifangRoofGeo,
      trackMat(makeSurfaceMaterial(textures.roofSlate, { vertexColors: true })),
    );
    root.add(fortGroup);
  }

  // 3. CS2 Filleted Roads, Ramps, Roundabouts, Markings & Parcel Hardscapes
  const roads = buildAllRoadsAndPlazas(scene);
  const roadsGroup = new THREE.Group();
  roadsGroup.name = 'RoadsAndPlazas';
  addMesh(
    roadsGroup,
    'RoadSidewalks',
    roads.sidewalkGeo,
    trackMat(makeSurfaceMaterial(textures.plazaStone, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'RoadsAsphalt',
    roads.asphaltGeo,
    trackMat(makeSurfaceMaterial(textures.asphalt, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'RoadsStoneFlag',
    roads.stoneFlagGeo,
    trackMat(makeSurfaceMaterial(textures.stoneFlag, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'RoadsCobble',
    roads.cobbleGeo,
    trackMat(makeSurfaceMaterial(textures.cobble, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'RoadsBoardwalk',
    roads.boardwalkGeo,
    trackMat(makeSurfaceMaterial(textures.boardwalk, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'ViaductAndRampStructures',
    roads.viaductStructGeo,
    trackMat(makeSurfaceMaterial(textures.concrete, { vertexColors: true })),
  );
  addMesh(
    roadsGroup,
    'ChicagoElevatedRailSteel',
    roads.lRailSteelGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.68 })),
  );
  addMesh(
    roadsGroup,
    'CTATransitStations',
    roads.lStationCanopyGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.56, metalness: 0.38 })),
  );
  addMesh(
    roadsGroup,
    'CTATransitStationLights',
    roads.lStationGlowGeo,
    trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        emissive: '#ffdc94',
        emissiveIntensity: atm === 'night' ? 3.2 : atm === 'golden' ? 1.85 : 0.4,
        roughness: 0.25,
      }),
    ),
  );
  addMesh(
    roadsGroup,
    'AvenueGreenMedians',
    roads.medianGreenGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 })),
  );
  addMesh(
    roadsGroup,
    'RoadBikeLanes',
    roads.bikeLaneGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 })),
  );
  addMesh(
    roadsGroup,
    'RoadMarkingsWhite',
    roads.markingsWhiteGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 })),
  );
  addMesh(
    roadsGroup,
    'RoadMarkingsYellow',
    roads.markingsYellowGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 })),
  );
  addMesh(
    roadsGroup,
    'ParcelHardscapePaving',
    roads.hardscapeStoneGeo,
    trackMat(makeSurfaceMaterial(textures.plazaStone, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'ParcelHardscapeParking',
    roads.hardscapeAsphaltGeo,
    trackMat(makeSurfaceMaterial(textures.asphalt, { vertexColors: true, polygonOffsetFactor: -1 })),
  );
  addMesh(
    roadsGroup,
    'ParcelHardscapeHedges',
    roads.hardscapeHedgeGeo,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02 })),
  );
  if (roads.plazaMeshes.length > 0) {
    const plazaMat = trackMat(
      makeSurfaceMaterial(textures.plazaStone, {
        color: '#dad2c4',
        side: THREE.DoubleSide,
        polygonOffsetFactor: -1,
      }),
    );
    for (const pm of roads.plazaMeshes) {
      addMesh(roadsGroup, `Plaza_${pm.parcel.id}`, pm.geo, plazaMat);
    }
  }
  root.add(roadsGroup);

  // 4. Multi-Part V3 Architecture (11 FacadeStyles + Marble Xumizuo + Lattice Doors + 4 Roof Tile Types)
  const bData = compileBuildingsRenderData(scene);
  const buildingsGroup = new THREE.Group();
  buildingsGroup.name = 'CityBuildings';
  for (const { style, entry } of bData.facadeBatches) {
    addMesh(
      buildingsGroup,
      entry.key,
      entry.geo,
      trackMat(makeFacadeMaterial(textures.facades[style], emissiveIntensity)),
    );
  }
  addMesh(
    buildingsGroup,
    'Buildings_Plinths',
    bData.plinthBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.plinth, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_MarbleCarved',
    bData.marbleCarvedBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.marbleCarved, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_LatticeDoors',
    bData.latticeDoorBatch?.geo ?? null,
    trackMat(makeFacadeMaterial(textures.ancientLatticeDoor, emissiveIntensity)),
  );
  addMesh(
    buildingsGroup,
    'Buildings_RoofsClay',
    bData.roofClayBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.roofClay, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_RoofsSlate',
    bData.roofSlateBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.roofSlate, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_RoofsImperialGold',
    bData.roofImperialGoldBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.roofImperialGold, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_RoofsGreenGlaze',
    bData.roofGreenGlazeBatch?.geo ?? null,
    trackMat(makeSurfaceMaterial(textures.roofGreenGlaze, { vertexColors: true })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_RoofsFlat',
    bData.roofFlatBatch?.geo ?? null,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.06 })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_SpiresAndFins',
    bData.accentMetalBatch?.geo ?? null,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.56 })),
  );
  addMesh(
    buildingsGroup,
    'Buildings_VermilionTrim',
    bData.vermilionTrimBatch?.geo ?? null,
    trackMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.12 })),
  );
  root.add(buildingsGroup);

  // 5. Compact Indexed Streetscape Props (All 16 StreetPropKinds)
  const propGroups = groupStreetProps(scene.props);
  const templates = createStreetscapeTemplates();
  const propsGroup = new THREE.Group();
  propsGroup.name = 'StreetscapeProps';
  const seed = scene.spec.seed;

  const addInstanced = (
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: typeof scene.props,
    palette?: ReadonlyArray<string>,
  ) => {
    if (items.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    im.name = name;
    populateInstancedProps(im, items, seed, palette);
    propsGroup.add(im);
  };

  const barkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#684e3c', roughness: 0.94, metalness: 0.02 }));
  const leafMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86, metalness: 0.02 }));
  const poleMat = trackMat(new THREE.MeshStandardMaterial({ color: '#343b44', roughness: 0.48, metalness: 0.62 }));

  addInstanced('Trees_Broadleaf_Trunks', templates.broadleafTrunk, barkMat, propGroups.tree_broadleaf);
  addInstanced('Trees_Broadleaf_Canopies', templates.broadleafCrown, leafMat, propGroups.tree_broadleaf, PROP_PALETTES.broadleaf);
  addInstanced('Trees_Pine_Trunks', templates.pineTrunk, barkMat, propGroups.tree_pine);
  addInstanced('Trees_Pine_Canopies', templates.pineCrown, leafMat, propGroups.tree_pine, PROP_PALETTES.pine);
  addInstanced('Trees_Palm_Trunks', templates.palmTrunk, barkMat, propGroups.palm_tree);
  addInstanced('Trees_Palm_Fronds', templates.palmFronds, leafMat, propGroups.palm_tree, PROP_PALETTES.palm);
  addInstanced('Trees_Willow_Trunks', templates.willowTrunk, barkMat, propGroups.willow_tree);
  addInstanced('Trees_Willow_Canopies', templates.willowCanopy, leafMat, propGroups.willow_tree, PROP_PALETTES.willow);

  addInstanced('StreetLamps_Poles', templates.lampPost, poleMat, propGroups.lamp);
  addInstanced(
    'StreetLamps_Lanterns',
    templates.lampLantern,
    trackMat(new THREE.MeshStandardMaterial({ color: '#fff1cf', emissive: '#ffca6a', emissiveIntensity: lampGlow, roughness: 0.25 })),
    propGroups.lamp,
  );
  addInstanced(
    'AncientLanterns_Posts',
    templates.ancientLanternPost,
    trackMat(new THREE.MeshStandardMaterial({ color: '#4d2b22', roughness: 0.82, metalness: 0.08 })),
    propGroups.ancient_lantern,
  );
  addInstanced(
    'AncientLanterns_Globes',
    templates.ancientLanternGlow,
    trackMat(new THREE.MeshStandardMaterial({ color: '#d93226', emissive: '#ff4824', emissiveIntensity: lanternGlow, roughness: 0.32 })),
    propGroups.ancient_lantern,
  );
  addInstanced('TrafficSignals_Poles', templates.trafficSignalPole, poleMat, propGroups.traffic_signal);
  addInstanced(
    'TrafficSignals_Lights',
    templates.trafficSignalLights,
    trackMat(new THREE.MeshStandardMaterial({ color: '#2b3036', emissive: '#58d67a', emissiveIntensity: 0.9, roughness: 0.3 })),
    propGroups.traffic_signal,
  );
  addInstanced(
    'MarinaBoats_Hulls',
    templates.boatHull,
    trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.32, metalness: 0.12 })),
    propGroups.dock_boat,
    PROP_PALETTES.boat,
  );
  addInstanced(
    'MarinaBoats_Cabins',
    templates.boatCabin,
    trackMat(new THREE.MeshStandardMaterial({ color: '#2a4158', roughness: 0.22, metalness: 0.35 })),
    propGroups.dock_boat,
  );
  addInstanced(
    'StreetPaifang_Wood',
    templates.paifangWood,
    trackMat(new THREE.MeshStandardMaterial({ color: '#9c3228', roughness: 0.65, metalness: 0.1 })),
    propGroups.paifang,
  );
  addInstanced(
    'StreetPaifang_Roofs',
    templates.paifangRoof,
    trackMat(new THREE.MeshStandardMaterial({ color: '#58626d', roughness: 0.8, metalness: 0.08 })),
    propGroups.paifang,
  );
  addInstanced(
    'Waterfront_Bollards',
    templates.bollard,
    trackMat(new THREE.MeshStandardMaterial({ color: '#4c525b', roughness: 0.6, metalness: 0.35 })),
    propGroups.bollard,
  );
  addInstanced(
    'Park_Benches',
    templates.bench,
    trackMat(new THREE.MeshStandardMaterial({ color: '#8f6343', roughness: 0.82, metalness: 0.08 })),
    propGroups.bench,
  );
  addInstanced(
    'Waterfront_Railings',
    templates.railing,
    trackMat(new THREE.MeshStandardMaterial({ color: '#424952', roughness: 0.52, metalness: 0.55 })),
    propGroups.railing,
  );
  addInstanced(
    'Urban_TreeGrates',
    templates.treeGrate,
    trackMat(new THREE.MeshStandardMaterial({ color: '#4a4f56', roughness: 0.78, metalness: 0.24 })),
    propGroups.tree_grate,
  );
  addInstanced('Transit_BusShelterFrames', templates.busShelterFrame, poleMat, propGroups.bus_shelter);
  addInstanced(
    'Transit_BusShelterGlass',
    templates.busShelterGlass,
    trackMat(new THREE.MeshStandardMaterial({ color: '#9ac6de', roughness: 0.16, metalness: 0.2, transparent: true, opacity: 0.55 })),
    propGroups.bus_shelter,
  );
  addInstanced('Street_RoadSignPosts', templates.roadSignPost, poleMat, propGroups.road_sign);
  addInstanced(
    'Street_RoadSignBoards',
    templates.roadSignBoard,
    trackMat(new THREE.MeshStandardMaterial({ color: '#276a96', roughness: 0.45, metalness: 0.15 })),
    propGroups.road_sign,
  );
  addInstanced('Expressway_GantryFrames', templates.highwayGantryFrame, poleMat, propGroups.highway_gantry);
  addInstanced(
    'Expressway_GantrySigns',
    templates.highwayGantrySign,
    trackMat(new THREE.MeshStandardMaterial({ color: '#1d7a4c', roughness: 0.45, metalness: 0.12 })),
    propGroups.highway_gantry,
  );
  root.add(propsGroup);

  // 6. Optional Embedded glTF 2.0 Inspection Cameras (`scene.cameraPresets`)
  if (embedCameras && scene.cameraPresets && scene.cameraPresets.length > 0) {
    const camGroup = new THREE.Group();
    camGroup.name = 'InspectionCameras';
    for (const preset of scene.cameraPresets) {
      const cam = new THREE.PerspectiveCamera(preset.fov || 40, 16 / 9, 2, 5000);
      cam.name = `Cam_${preset.id}`;
      cam.position.set(preset.position.x, preset.position.y, preset.position.z);
      cam.lookAt(preset.target.x, preset.target.y, preset.target.z);
      cam.updateMatrixWorld(true);
      cam.userData.exportCamera = true;
      camGroup.add(cam);
    }
    root.add(camGroup);
  }

  root.userData._dispose = () => {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
    templates.dispose();
  };

  return root;
}

export async function exportSceneToGlbBuffer(
  scene: CityScene,
  options?: HeadlessExportOptions,
): Promise<HeadlessGlbExportResult> {
  const group = buildHeadlessCityGroup(scene, options);
  try {
    const { meshes, triangles, cameras } = countExportStats(group);
    const buffer = await exportCityObjectToGlb(group);
    return {
      buffer,
      bytes: buffer.byteLength,
      meshes,
      triangles,
      cameras,
    };
  } finally {
    const dispose = group.userData._dispose as (() => void) | undefined;
    dispose?.();
  }
}
