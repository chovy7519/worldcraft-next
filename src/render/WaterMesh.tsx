/**
 * V3 Cinematic Depth-Tinted Planar Water Reflections & Animated Shoreline Surf Foam (`Reflector`).
 *
 * Samples the baked 128x128 terrain depth texture (`buildTerrainDepthTexture`) for:
 * - Shallow sandy coastal turquoise translucency (`0..1.8m`) blending smoothly into beaches
 * - Animated dual-phase shoreline surf foam bands (`0..0.9m`) along bays, beaches, and banks
 * - Deep oceanic sapphire absorption + real-time planar mirror reflections + Schlick Fresnel
 * Safely skips mirror rendering during `GTAOPass` override passes (`scene.overrideMaterial`).
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { CityScene } from '../core/schema/scene';
import type { Atmosphere } from '../core/schema/worldSpec';
import { buildAllTerrainAndHydro, buildTerrainDepthTexture } from './builders/terrainBuilder';

export interface WaterMeshProps {
  scene: CityScene;
  atmosphere: Atmosphere;
  renderQuality: 'cinematic' | 'standard';
}

const WATER_REFLECTOR_SHADER = {
  name: 'WorldCraftWaterReflectorV3',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uDepthMap: { value: null },
    uWorldSize: { value: 900.0 },
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color('#0c3f58') },
    uShallowColor: { value: new THREE.Color('#2a8e9c') },
    uSandTint: { value: new THREE.Color('#86b9ad') },
    uFoamColor: { value: new THREE.Color('#eef7fa') },
    uSunDir: { value: new THREE.Vector3(0.55, 0.58, 0.45).normalize() },
    uSunColor: { value: new THREE.Color('#fff1d2') },
    uSpecScale: { value: 1.0 },
    uReflectStrength: { value: 0.72 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D uDepthMap;
    uniform float uWorldSize;
    uniform float uTime;
    uniform vec3 uDeepColor;
    uniform vec3 uShallowColor;
    uniform vec3 uSandTint;
    uniform vec3 uFoamColor;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform float uSpecScale;
    uniform float uReflectStrength;

    varying vec4 vUv;
    varying vec3 vWorldPos;

    float wHash(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 19.19);
      return fract(p.x * p.y);
    }
    float wNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
        mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    vec3 waterNormal(vec2 xz, float t) {
      vec2 p1 = xz * 0.14 + vec2(t * 0.28, t * 0.18);
      vec2 p2 = xz * 0.29 + vec2(-t * 0.22, t * 0.31);
      float eps = 0.22;
      float h0 = wNoise(p1) * 0.65 + wNoise(p2) * 0.35;
      float hx = wNoise(p1 + vec2(eps, 0.0)) * 0.65 + wNoise(p2 + vec2(eps, 0.0)) * 0.35;
      float hz = wNoise(p1 + vec2(0.0, eps)) * 0.65 + wNoise(p2 + vec2(0.0, eps)) * 0.35;
      return normalize(vec3((h0 - hx) * 0.55, 1.0, (h0 - hz) * 0.55));
    }

    void main() {
      vec3 N = waterNormal(vWorldPos.xz, uTime);
      vec3 V = normalize(cameraPosition - vWorldPos);

      // Sample terrain depth map (R = water depth / 8m, G = land elev / 8m, B = slope)
      vec2 depthUv = clamp((vWorldPos.xz + uWorldSize * 0.5) / max(uWorldSize, 1.0), 0.002, 0.998);
      vec3 dSample = texture2D(uDepthMap, depthUv).rgb;
      float depthMeters = dSample.r * 8.0;
      float landMeters = dSample.g * 8.0;

      // Distort planar reflection projection by dual-scrolling wave ripples
      vec4 projUv = vUv;
      float wDist = max(projUv.w, 0.001);
      projUv.x += N.x * 0.022 * wDist;
      projUv.y += N.z * 0.022 * wDist;
      vec3 reflColor = texture2DProj(tDiffuse, projUv).rgb;

      // Depth-based optical absorption: sandy coastal turquoise -> mid teal -> deep oceanic sapphire
      float shallowT = smoothstep(0.0, 2.2, depthMeters);
      float deepT = smoothstep(1.4, 6.2, depthMeters);
      float patchT = wNoise(vWorldPos.xz * 0.024 + vec2(uTime * 0.04, 0.0));
      vec3 waterBase = mix(uSandTint, uShallowColor, shallowT);
      waterBase = mix(waterBase, uDeepColor, clamp(deepT * 0.86 + (1.0 - patchT) * 0.14, 0.0, 1.0));

      // Schlick Fresnel grazing blend (attenuated slightly in very shallow shoals)
      float ndotv = clamp(dot(N, V), 0.0, 1.0);
      float fresnel = 0.08 + 0.92 * pow(1.0 - ndotv, 3.6);
      float reflMix = clamp(fresnel * uReflectStrength + 0.12, 0.1, 0.88) * mix(0.42, 1.0, shallowT);

      vec3 col = mix(waterBase, reflColor, reflMix);

      // Sun / moon specular glints across wave crests (attenuated at night so moonlight never blows out)
      vec3 H = normalize(uSunDir + V);
      float specTight = pow(max(dot(N, H), 0.0), 92.0);
      float specBroad = pow(max(dot(N, H), 0.0), 20.0);
      col += uSunColor * uSpecScale * (specTight * 0.92 + specBroad * 0.24);

      // Dual-phase animated shoreline surf foam along beaches & riverbanks (0..0.95m depth)
      float shoreMask = (1.0 - smoothstep(0.06, 0.95, depthMeters)) * (1.0 - smoothstep(0.02, 0.25, landMeters));
      float foamN1 = wNoise(vWorldPos.xz * 0.45 + vec2(uTime * 0.22, -uTime * 0.16));
      float foamN2 = wNoise(vWorldPos.xz * 0.92 - vec2(uTime * 0.18, uTime * 0.26));
      float surfWave = 0.5 + 0.5 * sin(depthMeters * 9.5 - uTime * 2.1 + foamN1 * 4.2);
      float shoreFoam = shoreMask * smoothstep(0.32, 0.78, surfWave * 0.65 + foamN2 * 0.55);
      // Direct waterline contact foam rim
      float contactFoam = (1.0 - smoothstep(0.0, 0.28, depthMeters)) * (0.55 + 0.45 * foamN1);
      float openCrest = smoothstep(0.78, 0.94, foamN1) * 0.06;
      float totalFoam = clamp(shoreFoam * 0.68 + contactFoam * 0.42 + openCrest, 0.0, 0.85);
      col = mix(col, uFoamColor, totalFoam);

      // Smooth shallow shoreline alpha fade so water laps organically onto sandy beaches
      float alpha = mix(0.62, 0.95, smoothstep(0.0, 1.35, depthMeters));
      alpha = max(alpha, totalFoam * 0.92);

      gl_FragColor = vec4(col, alpha);
    }
  `,
};

const WATER_PALETTES: Record<
  Atmosphere,
  {
    deep: string;
    shallow: string;
    sand: string;
    foam: string;
    sunDir: [number, number, number];
    sunColor: string;
    specScale: number;
    reflectStrength: number;
    standardTint: string;
  }
> = {
  day: {
    deep: '#0c4766',
    shallow: '#258a9b',
    sand: '#7bc0b8',
    foam: '#f1f9fc',
    sunDir: [340, 440, 260],
    sunColor: '#fff6e0',
    specScale: 1.0,
    reflectStrength: 0.72,
    standardTint: '#d8f1f8',
  },
  golden: {
    deep: '#18354e',
    shallow: '#3c7180',
    sand: '#9ca89a',
    foam: '#fae5cc',
    sunDir: [-540, 150, -35],
    sunColor: '#ffbc68',
    specScale: 1.0,
    reflectStrength: 0.88,
    standardTint: '#e8ceb8',
  },
  night: {
    deep: '#030b16',
    shallow: '#071729',
    sand: '#0c1f33',
    foam: '#1b3047',
    sunDir: [-280, 320, -260],
    sunColor: '#2a4468',
    specScale: 0.22,
    reflectStrength: 0.9,
    standardTint: '#1c324a',
  },
};

export function WaterMesh({ scene, atmosphere, renderQuality }: WaterMeshProps) {
  const { portableWaterGeo, reflectorWaterGeo } = useMemo(() => {
    const hydro = buildAllTerrainAndHydro(scene);
    // Dispose non-water geometries built by shared helper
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
    return {
      portableWaterGeo: hydro.portableWaterGeo,
      reflectorWaterGeo: hydro.reflectorWaterGeo,
    };
  }, [scene]);

  const depthTex = useMemo(() => buildTerrainDepthTexture(scene.terrain), [scene.terrain]);

  useEffect(() => {
    return () => {
      portableWaterGeo?.dispose();
      reflectorWaterGeo?.dispose();
    };
  }, [portableWaterGeo, reflectorWaterGeo]);

  useEffect(() => {
    return () => {
      depthTex.dispose();
    };
  }, [depthTex]);

  const reflectorObj = useMemo(() => {
    if (renderQuality !== 'cinematic' || !reflectorWaterGeo) return null;
    const ref = new Reflector(reflectorWaterGeo, {
      textureWidth: 512,
      textureHeight: 512,
      clipBias: 0.004,
      multisample: 0,
      shader: WATER_REFLECTOR_SHADER,
    });
    ref.name = 'PlanarWaterReflector';
    ref.userData.exportExclude = true;
    ref.rotation.x = -Math.PI / 2;
    ref.position.y = scene.terrain.waterLevel + 0.02;
    const mat = ref.material as THREE.ShaderMaterial;
    mat.transparent = true;

    // Guard: never run mirror sub-render during GTAOPass normal/depth override pass!
    const origOnBeforeRender = ref.onBeforeRender;
    ref.onBeforeRender = function (renderer, scn, cam, geo, material, group) {
      if (scn.overrideMaterial) return;
      origOnBeforeRender.call(ref, renderer, scn, cam, geo, material, group);
    };

    return ref;
  }, [renderQuality, reflectorWaterGeo, scene.terrain.waterLevel]);

  useEffect(() => {
    return () => {
      if (reflectorObj) {
        reflectorObj.dispose();
        (reflectorObj.material as THREE.Material).dispose();
      }
    };
  }, [reflectorObj]);

  useEffect(() => {
    if (!reflectorObj) return;
    const pal = WATER_PALETTES[atmosphere];
    const uniforms = (reflectorObj.material as THREE.ShaderMaterial).uniforms;
    uniforms.uDepthMap.value = depthTex;
    uniforms.uWorldSize.value = scene.terrain.size;
    uniforms.uDeepColor.value.set(pal.deep);
    uniforms.uShallowColor.value.set(pal.shallow);
    uniforms.uSandTint.value.set(pal.sand);
    uniforms.uFoamColor.value.set(pal.foam);
    uniforms.uSunDir.value.set(...pal.sunDir).normalize();
    uniforms.uSunColor.value.set(pal.sunColor);
    uniforms.uSpecScale.value = pal.specScale;
    uniforms.uReflectStrength.value = pal.reflectStrength;
  }, [reflectorObj, atmosphere, depthTex, scene.terrain.size]);

  useFrame((_, delta) => {
    if (!reflectorObj) return;
    const uniforms = (reflectorObj.material as THREE.ShaderMaterial).uniforms;
    uniforms.uTime.value = (uniforms.uTime.value + Math.min(delta, 0.05)) % 1000;
  });

  if (renderQuality === 'cinematic' && reflectorObj) {
    return <primitive object={reflectorObj} />;
  }

  if (!portableWaterGeo) return null;
  const pal = WATER_PALETTES[atmosphere];
  return (
    <mesh name="CityWaterSurface" geometry={portableWaterGeo} receiveShadow>
      <meshStandardMaterial
        color={pal.standardTint}
        vertexColors
        roughness={0.14}
        metalness={0.28}
        transparent
        opacity={0.88}
      />
    </mesh>
  );
}
