/**
 * Full-Bleed V3 CS2 & 《营造法式》 R3F 3D City Viewport.
 *
 * - Physically-based Three.js `Sky` atmospheric scattering + real-time `PMREMGenerator` IBL
 *   + 1-draw-call scrolling fBm volumetric-feel sky clouds dome (`SkyCloudsDome`).
 * - **Texel-Snapped Dynamic Focus Shadow Rig** (up to `4096x4096` `PCFSoftShadowMap`):
 *   tracks `OrbitControls.target` and scales frustum extent dynamically with camera distance
 *   so street-level dougong brackets & filleted curbs get razor-sharp zero-shimmer shadows!
 * - Smooth damped camera fly-to presets (`SceneCameraPreset`), cancelling cleanly on user drag.
 * - Exposes imperative `exportGlb(filename)` (shared compact indexed GLB pipeline with embedded
 *   glTF 2.0 `cameras[]`), `resetCamera()`, and `flyToPreset(id)`.
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { CityScene, SceneCameraPreset } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import type { SelectedContext } from '../core/llm';
import { exportSceneToGlbBuffer } from '../core/export/buildHeadlessCity';
import type { GlbDownloadResult } from './exportGlb';
import { TerrainMesh } from './TerrainMesh';
import { WaterMesh } from './WaterMesh';
import { FortificationsMesh } from './FortificationsMesh';
import { RoadsAndBlocks } from './RoadsAndBlocks';
import { BuildingsMesh } from './BuildingsMesh';
import { Streetscape } from './Streetscape';
import { PostEffects } from './PostEffects';

export type RenderQuality = 'cinematic' | 'standard';

export interface CityViewportHandle {
  exportGlb: (filename: string) => Promise<GlbDownloadResult>;
  resetCamera: () => void;
  flyToPreset: (id: SceneCameraPreset['id'], instant?: boolean) => void;
}

export interface CityViewportProps {
  scene: CityScene;
  atmosphere: Atmosphere;
  renderQuality: RenderQuality;
  selection: SelectedContext | null;
  activeCameraId: SceneCameraPreset['id'];
  cameraFlyNonce: number;
  onSelect: (selection: SelectedContext | null) => void;
}

interface AtmosphereRig {
  bg: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  skyTurbidity: number;
  skyRayleigh: number;
  skyMieCoeff: number;
  skyMieDirG: number;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  fillPos: [number, number, number];
  fillColor: string;
  fillIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  ambientIntensity: number;
  exposure: number;
}

const ATMOSPHERE_RIGS: Record<Atmosphere, AtmosphereRig> = {
  day: {
    bg: '#b8d7f0',
    fogColor: '#cfe3f5',
    fogNear: 880,
    fogFar: 2650,
    sunElevationDeg: 44,
    sunAzimuthDeg: 42,
    skyTurbidity: 3.2,
    skyRayleigh: 1.4,
    skyMieCoeff: 0.004,
    skyMieDirG: 0.78,
    sunPos: [360, 460, 290],
    sunColor: '#fff7e8',
    sunIntensity: 2.65,
    fillPos: [-320, 210, -260],
    fillColor: '#9bc7f2',
    fillIntensity: 0.62,
    hemiSky: '#b4dcff',
    hemiGround: '#756b5d',
    hemiIntensity: 0.92,
    ambientIntensity: 0.22,
    exposure: 1.02,
  },
  golden: {
    bg: '#dfa778',
    fogColor: '#e2ae80',
    fogNear: 780,
    fogFar: 2420,
    // Place sunset just left of frame (-92 deg azimuth) so HDR sun disk doesn't clip sky white
    // while flooding the horizon with warm amber-peach glow & golden bay/moat specular reflections!
    sunElevationDeg: 8.2,
    sunAzimuthDeg: -92,
    skyTurbidity: 8.6,
    skyRayleigh: 2.8,
    skyMieCoeff: 0.008,
    skyMieDirG: 0.8,
    sunPos: [-540, 150, -35],
    sunColor: '#ffae5c',
    sunIntensity: 2.85,
    fillPos: [360, 210, 260],
    fillColor: '#9b8cc4',
    fillIntensity: 0.65,
    hemiSky: '#ffc388',
    hemiGround: '#544256',
    hemiIntensity: 0.82,
    ambientIntensity: 0.18,
    exposure: 0.92,
  },
  night: {
    bg: '#0c1426',
    fogColor: '#111b32',
    fogNear: 760,
    fogFar: 2350,
    sunElevationDeg: -4.5,
    sunAzimuthDeg: -135,
    skyTurbidity: 4.0,
    skyRayleigh: 0.55,
    skyMieCoeff: 0.004,
    skyMieDirG: 0.72,
    sunPos: [-290, 340, -270],
    sunColor: '#94bef8',
    sunIntensity: 1.05,
    fillPos: [260, 145, 280],
    fillColor: '#4c6496',
    fillIntensity: 0.44,
    hemiSky: '#406096',
    hemiGround: '#161b2c',
    hemiIntensity: 0.64,
    ambientIntensity: 0.18,
    exposure: 1.12,
  },
};

/**
 * Physically-based Three.js `Sky` atmospheric scattering dome + PMREM cube environment
 * baking real sky reflections onto glass curtain walls, marble terraces, and water.
 */
function PhysicalSkyAndIbl({
  rig,
  atmosphere,
}: {
  rig: AtmosphereRig;
  atmosphere: Atmosphere;
}) {
  const { gl, scene } = useThree();

  const skyObj = useMemo(() => {
    const s = new Sky();
    s.name = 'PhysicalSkyDome';
    s.userData.exportExclude = true;
    s.scale.setScalar(4200);
    return s;
  }, []);

  useEffect(() => {
    return () => {
      skyObj.geometry.dispose();
      skyObj.material.dispose();
    };
  }, [skyObj]);

  useEffect(() => {
    gl.toneMappingExposure = rig.exposure;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;

    const u = skyObj.material.uniforms;
    u.turbidity.value = rig.skyTurbidity;
    u.rayleigh.value = rig.skyRayleigh;
    u.mieCoefficient.value = rig.skyMieCoeff;
    u.mieDirectionalG.value = rig.skyMieDirG;

    const phi = THREE.MathUtils.degToRad(90 - rig.sunElevationDeg);
    const theta = THREE.MathUtils.degToRad(rig.sunAzimuthDeg);
    const sunVec = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(sunVec);

    // Bake physical sky into PMREM IBL environment texture
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(rig.bg);

    const envSky = new Sky();
    envSky.scale.setScalar(100);
    envSky.material.uniforms.turbidity.value = rig.skyTurbidity;
    envSky.material.uniforms.rayleigh.value = rig.skyRayleigh;
    envSky.material.uniforms.mieCoefficient.value = rig.skyMieCoeff;
    envSky.material.uniforms.mieDirectionalG.value = rig.skyMieDirG;
    envSky.material.uniforms.sunPosition.value.copy(sunVec);
    envScene.add(envSky);

    // Warm ground bounce disc inside IBL so building undersides never go pitch black
    const gGeo = new THREE.CircleGeometry(45, 24);
    const gMat = new THREE.MeshBasicMaterial({
      color: atmosphere === 'night' ? '#182236' : rig.hemiGround,
    });
    const gMesh = new THREE.Mesh(gGeo, gMat);
    gMesh.rotation.x = -Math.PI / 2;
    gMesh.position.y = -5;
    envScene.add(gMesh);

    const rt = pmrem.fromScene(envScene, 0.04);
    scene.environment = rt.texture;

    return () => {
      if (scene.environment === rt.texture) scene.environment = null;
      rt.dispose();
      pmrem.dispose();
      envSky.geometry.dispose();
      envSky.material.dispose();
      gGeo.dispose();
      gMat.dispose();
    };
  }, [gl, scene, skyObj, rig, atmosphere]);

  return atmosphere === 'night' ? null : <primitive object={skyObj} />;
}

/** Deep starry midnight twilight dome when `atmosphere === 'night'`. */
function NightSkyDome() {
  const mat = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color('#060c1b') },
        uHorizon: { value: new THREE.Color('#1c3158') },
        uBottom: { value: new THREE.Color('#0d1424') },
      },
      vertexShader: `
        varying vec3 vWp;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWp = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uBottom;
        varying vec3 vWp;
        void main() {
          float h = clamp(normalize(vWp).y + 0.14, -1.0, 1.0);
          vec3 col = h >= 0.0
            ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.52))
            : mix(uHorizon, uBottom, pow(clamp(-h, 0.0, 1.0), 0.72));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh
      name="NightTwilightDome"
      material={mat}
      userData={{ exportExclude: true }}
      renderOrder={-10}
    >
      <sphereGeometry args={[3200, 24, 16]} />
    </mesh>
  );
}

/** 1-draw-call scrolling procedural fBm sky clouds dome dynamically tinted by atmosphere. */
function SkyCloudsDome({ atmosphere }: { atmosphere: Atmosphere }) {
  const mat = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudLit: { value: new THREE.Color('#ffffff') },
        uCloudShadow: { value: new THREE.Color('#bfd2e6') },
        uOpacity: { value: 0.58 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCloudLit;
        uniform vec3 uCloudShadow;
        uniform float uOpacity;
        varying vec3 vDir;

        float cHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.12);
          return fract(p.x * p.y);
        }
        float cNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x),
            mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float cFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          v += cNoise(p) * a; p *= 2.04; a *= 0.5;
          v += cNoise(p) * a; p *= 2.07; a *= 0.5;
          v += cNoise(p) * a; p *= 2.02; a *= 0.5;
          v += cNoise(p) * a;
          return v;
        }

        void main() {
          float h = vDir.y;
          if (h < 0.04) discard;
          // Project dome direction onto planar cloud ceiling for perspective-correct depth
          vec2 uv = vDir.xz / (h + 0.24) * 1.45 + vec2(uTime * 0.012, uTime * 0.005);
          float d = cFbm(uv);
          float cov = smoothstep(0.47, 0.78, d);
          float horizonFade = smoothstep(0.04, 0.24, h) * (1.0 - smoothstep(0.84, 0.99, h) * 0.25);
          float alpha = cov * horizonFade * uOpacity;
          if (alpha < 0.008) discard;

          float shade = smoothstep(0.46, 0.76, cFbm(uv + vec2(0.18, 0.12)));
          vec3 col = mix(uCloudShadow, uCloudLit, shade);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  useEffect(() => {
    if (atmosphere === 'day') {
      mat.uniforms.uCloudLit.value.set('#ffffff');
      mat.uniforms.uCloudShadow.value.set('#bcd0e4');
      mat.uniforms.uOpacity.value = 0.56;
    } else if (atmosphere === 'golden') {
      mat.uniforms.uCloudLit.value.set('#ffd29b');
      mat.uniforms.uCloudShadow.value.set('#8f6c7d');
      mat.uniforms.uOpacity.value = 0.62;
    } else {
      mat.uniforms.uCloudLit.value.set('#2c4268');
      mat.uniforms.uCloudShadow.value.set('#142038');
      mat.uniforms.uOpacity.value = 0.24;
    }
  }, [mat, atmosphere]);

  useFrame((_, delta) => {
    mat.uniforms.uTime.value = (mat.uniforms.uTime.value + Math.min(delta, 0.05)) % 4000;
  });

  return (
    <mesh
      name="ProceduralSkyClouds"
      material={mat}
      userData={{ exportExclude: true }}
      renderOrder={-5}
    >
      <sphereGeometry args={[2850, 28, 16]} />
    </mesh>
  );
}

/**
 * Texel-Snapped Dynamic Focus Shadow Rig:
 * Automatically centers and tightens the directional shadow frustum around `OrbitControls.target`
 * based on camera distance, snapping in light-space texel increments to eliminate shadow shimmer!
 */
function DynamicFocusSun({
  rig,
  worldSize,
  controlsRef,
}: {
  rig: AtmosphereRig;
  worldSize: number;
  controlsRef: React.RefObject<OrbitControlsImpl>;
}) {
  const { gl, camera, scene: r3fScene } = useThree();
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const targetObj = useMemo(() => new THREE.Object3D(), []);
  const lastExtentRef = useRef<number>(0);

  const shadowMapSize = useMemo(() => {
    const maxTex = gl.capabilities?.maxTextureSize ?? 2048;
    return maxTex >= 4096 ? 4096 : 2048;
  }, [gl]);

  const sunDir = useMemo(() => new THREE.Vector3(...rig.sunPos).normalize(), [rig.sunPos]);
  const sunDist = useMemo(() => Math.max(680, worldSize * 0.9), [worldSize]);

  // Scratch vectors to avoid per-frame GC allocations
  const scratch = useMemo(
    () => ({
      up: new THREE.Vector3(0, 1, 0),
      right: new THREE.Vector3(),
      lightUp: new THREE.Vector3(),
      snapped: new THREE.Vector3(),
    }),
    [],
  );

  useEffect(() => {
    r3fScene.add(targetObj);
    if (lightRef.current) {
      lightRef.current.target = targetObj;
    }
    return () => {
      r3fScene.remove(targetObj);
    };
  }, [r3fScene, targetObj]);

  useFrame(() => {
    const light = lightRef.current;
    const ctrl = controlsRef.current;
    if (!light || !ctrl) return;

    const focus = ctrl.target;
    const camDist = camera.position.distanceTo(focus);
    const halfExtent = THREE.MathUtils.clamp(camDist * 0.78, 85, worldSize * 0.58);

    // Light-space orthonormal basis for exact texel-increment snapping (zero shadow swimming!)
    scratch.right.crossVectors(scratch.up, sunDir);
    if (scratch.right.lengthSq() < 1e-4) scratch.right.set(1, 0, 0);
    else scratch.right.normalize();
    scratch.lightUp.crossVectors(sunDir, scratch.right).normalize();

    const texelWorld = (halfExtent * 2) / shadowMapSize;
    const uProj = Math.round(focus.dot(scratch.right) / texelWorld) * texelWorld;
    const vProj = Math.round(focus.dot(scratch.lightUp) / texelWorld) * texelWorld;
    const wProj = focus.dot(sunDir);

    scratch.snapped
      .set(0, 0, 0)
      .addScaledVector(scratch.right, uProj)
      .addScaledVector(scratch.lightUp, vProj)
      .addScaledVector(sunDir, wProj);

    targetObj.position.copy(scratch.snapped);
    targetObj.updateMatrixWorld();
    light.position.copy(scratch.snapped).addScaledVector(sunDir, sunDist);

    if (Math.abs(halfExtent - lastExtentRef.current) > 1.5) {
      lastExtentRef.current = halfExtent;
      const sc = light.shadow.camera;
      sc.left = -halfExtent;
      sc.right = halfExtent;
      sc.top = halfExtent;
      sc.bottom = -halfExtent;
      sc.near = Math.max(20, sunDist - worldSize * 0.9);
      sc.far = sunDist + worldSize * 0.95;
      sc.updateProjectionMatrix();
    }
  });

  return (
    <directionalLight
      ref={lightRef}
      position={rig.sunPos}
      intensity={rig.sunIntensity}
      color={rig.sunColor}
      castShadow
      shadow-mapSize={[shadowMapSize, shadowMapSize]}
      shadow-bias={-0.00032}
      shadow-normalBias={0.28}
    />
  );
}

interface FlyRequest {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
  instant: boolean;
}

/** Smooth damped camera fly-to controller synchronized with `scene.cameraPresets`. */
function CameraFlyController({
  scene,
  activeCameraId,
  cameraFlyNonce,
  controlsRef,
  flyReqRef,
}: {
  scene: CityScene;
  activeCameraId: SceneCameraPreset['id'];
  cameraFlyNonce: number;
  controlsRef: React.RefObject<OrbitControlsImpl>;
  flyReqRef: React.MutableRefObject<FlyRequest | null>;
}) {
  const { camera } = useThree();
  const prevNonceRef = useRef<number>(cameraFlyNonce);

  useEffect(() => {
    if (cameraFlyNonce === prevNonceRef.current) return;
    prevNonceRef.current = cameraFlyNonce;
    const preset =
      scene.cameraPresets?.find((p) => p.id === activeCameraId) ?? scene.cameraPresets?.[0];
    if (!preset) return;
    flyReqRef.current = {
      pos: new THREE.Vector3(preset.position.x, preset.position.y, preset.position.z),
      target: new THREE.Vector3(preset.target.x, preset.target.y, preset.target.z),
      fov: preset.fov || 40,
      instant: false,
    };
  }, [cameraFlyNonce, activeCameraId, scene.cameraPresets, flyReqRef]);

  useFrame((_, delta) => {
    const req = flyReqRef.current;
    const ctrl = controlsRef.current;
    if (!req || !ctrl) return;

    const persp = camera as THREE.PerspectiveCamera;
    if (req.instant) {
      camera.position.copy(req.pos);
      ctrl.target.copy(req.target);
      if (persp.isPerspectiveCamera && Math.abs(persp.fov - req.fov) > 0.05) {
        persp.fov = req.fov;
        persp.updateProjectionMatrix();
      }
      ctrl.update();
      flyReqRef.current = null;
      return;
    }

    const alpha = 1 - Math.exp(-Math.min(delta, 0.05) * 6.8);
    camera.position.lerp(req.pos, alpha);
    ctrl.target.lerp(req.target, alpha);
    if (persp.isPerspectiveCamera && Math.abs(persp.fov - req.fov) > 0.05) {
      persp.fov = THREE.MathUtils.lerp(persp.fov, req.fov, alpha);
      persp.updateProjectionMatrix();
    }
    ctrl.update();

    if (
      camera.position.distanceToSquared(req.pos) < 0.25 &&
      ctrl.target.distanceToSquared(req.target) < 0.25
    ) {
      camera.position.copy(req.pos);
      ctrl.target.copy(req.target);
      if (persp.isPerspectiveCamera) {
        persp.fov = req.fov;
        persp.updateProjectionMatrix();
      }
      ctrl.update();
      flyReqRef.current = null;
    }
  });

  return null;
}

interface InnerSceneProps {
  scene: CityScene;
  atmosphere: Atmosphere;
  renderQuality: RenderQuality;
  selection: SelectedContext | null;
  activeCameraId: SceneCameraPreset['id'];
  cameraFlyNonce: number;
  onSelect: (selection: SelectedContext | null) => void;
  exportGroupRef: React.RefObject<THREE.Group>;
  controlsRef: React.RefObject<OrbitControlsImpl>;
  flyReqRef: React.MutableRefObject<FlyRequest | null>;
}

function CitySceneGraph({
  scene,
  atmosphere,
  renderQuality,
  selection,
  activeCameraId,
  cameraFlyNonce,
  onSelect,
  exportGroupRef,
  controlsRef,
  flyReqRef,
}: InnerSceneProps) {
  const rig = ATMOSPHERE_RIGS[atmosphere];

  return (
    <>
      <color attach="background" args={[rig.bg]} />
      <fog attach="fog" args={[rig.fogColor, rig.fogNear, rig.fogFar]} />

      <PhysicalSkyAndIbl rig={rig} atmosphere={atmosphere} />
      {atmosphere === 'night' && <NightSkyDome />}
      <SkyCloudsDome atmosphere={atmosphere} />

      <ambientLight intensity={rig.ambientIntensity} color={rig.hemiSky} />
      <hemisphereLight
        args={[rig.hemiSky, rig.hemiGround, rig.hemiIntensity]}
        position={[0, 320, 0]}
      />
      <DynamicFocusSun rig={rig} worldSize={scene.spec.size} controlsRef={controlsRef} />
      <directionalLight
        position={rig.fillPos}
        intensity={rig.fillIntensity}
        color={rig.fillColor}
      />

      <group ref={exportGroupRef} name="WorldCraftCity">
        <TerrainMesh scene={scene} />
        <WaterMesh scene={scene} atmosphere={atmosphere} renderQuality={renderQuality} />
        <FortificationsMesh scene={scene} atmosphere={atmosphere} />
        <RoadsAndBlocks scene={scene} atmosphere={atmosphere} onSelect={onSelect} />
        <BuildingsMesh
          scene={scene}
          atmosphere={atmosphere}
          selection={selection}
          onSelect={onSelect}
        />
        <Streetscape scene={scene} atmosphere={atmosphere} />
      </group>

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.07}
        rotateSpeed={0.75}
        panSpeed={0.9}
        zoomSpeed={0.95}
        minDistance={28}
        maxDistance={1650}
        maxPolarAngle={Math.PI * 0.485}
        target={[0, scene.terrain.waterLevel + 10, 0]}
        onStart={() => {
          // Cancel automatic camera fly-to immediately when user grabs the viewport
          flyReqRef.current = null;
        }}
      />

      <CameraFlyController
        scene={scene}
        activeCameraId={activeCameraId}
        cameraFlyNonce={cameraFlyNonce}
        controlsRef={controlsRef}
        flyReqRef={flyReqRef}
      />

      <PostEffects
        enabled={renderQuality === 'cinematic'}
        atmosphere={atmosphere}
        worldSize={scene.spec.size}
      />
    </>
  );
}

export const CityViewport = forwardRef<CityViewportHandle, CityViewportProps>(
  function CityViewport(
    { scene, atmosphere, renderQuality, selection, activeCameraId, cameraFlyNonce, onSelect },
    ref,
  ) {
    const exportGroupRef = useRef<THREE.Group>(null);
    const controlsRef = useRef<OrbitControlsImpl>(null);
    const flyReqRef = useRef<FlyRequest | null>(null);

    const overviewCam = scene.cameraPresets?.find((p) => p.id === 'overview') ?? scene.cameraPresets?.[0];
    const initialPos: [number, number, number] = overviewCam
      ? [overviewCam.position.x, overviewCam.position.y, overviewCam.position.z]
      : [440, 310, 440];
    const initialFov = overviewCam?.fov ?? 40;

    useImperativeHandle(
      ref,
      () => ({
        async exportGlb(filename: string) {
          const safeName = filename.toLowerCase().endsWith('.glb') ? filename : `${filename}.glb`;
          // Shared compact indexed headless builder with embedded glTF 2.0 inspection cameras!
          const { buffer, bytes, meshes } = await exportSceneToGlbBuffer(scene, {
            embedCameras: true,
          });
          if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
            const blob = new Blob([buffer], { type: 'model/gltf-binary' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = safeName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 4000);
          }
          return { bytes, meshes, filename: safeName };
        },
        resetCamera() {
          const preset =
            scene.cameraPresets?.find((p) => p.id === 'overview') ?? scene.cameraPresets?.[0];
          if (preset) {
            flyReqRef.current = {
              pos: new THREE.Vector3(preset.position.x, preset.position.y, preset.position.z),
              target: new THREE.Vector3(preset.target.x, preset.target.y, preset.target.z),
              fov: preset.fov || 40,
              instant: false,
            };
          } else if (controlsRef.current) {
            controlsRef.current.object.position.set(440, 310, 440);
            controlsRef.current.target.set(0, scene.terrain.waterLevel + 10, 0);
            controlsRef.current.update();
          }
        },
        flyToPreset(id: SceneCameraPreset['id'], instant = false) {
          const preset = scene.cameraPresets?.find((p) => p.id === id);
          if (!preset) return;
          flyReqRef.current = {
            pos: new THREE.Vector3(preset.position.x, preset.position.y, preset.position.z),
            target: new THREE.Vector3(preset.target.x, preset.target.y, preset.target.z),
            fov: preset.fov || 40,
            instant,
          };
        },
      }),
      [scene],
    );

    return (
      <div className="viewport-canvas-wrap">
        <Canvas
          shadows="soft"
          dpr={[1, 2]}
          gl={{
            antialias: true,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.02,
          }}
          camera={{ position: initialPos, fov: initialFov, near: 2, far: 5000 }}
          onPointerMissed={() => onSelect(null)}
        >
          <CitySceneGraph
            scene={scene}
            atmosphere={atmosphere}
            renderQuality={renderQuality}
            selection={selection}
            activeCameraId={activeCameraId}
            cameraFlyNonce={cameraFlyNonce}
            onSelect={onSelect}
            exportGroupRef={exportGroupRef}
            controlsRef={controlsRef}
            flyReqRef={flyReqRef}
          />
        </Canvas>
      </div>
    );
  },
);
