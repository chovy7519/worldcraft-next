/**
 * Cinematic Post-Processing Pipeline:
 * Three.js `EffectComposer` + `RenderPass` + `GTAOPass` (Ground-Truth Ambient Occlusion
 * for crisp architectural contact shadows in streets, courtyards, and skyscrapers) +
 * subtle `UnrealBloomPass` (golden highlights & night glowing windows/lanterns) + `OutputPass`.
 *
 * Gracefully degrades to standard R3F rendering if `renderQuality === 'standard'`
 * or if the browser WebGL context cannot allocate floating-point post buffers.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Atmosphere } from '../core/schema/worldSpec';

export interface PostEffectsProps {
  enabled: boolean;
  atmosphere: Atmosphere;
  worldSize: number;
}

export function PostEffects({ enabled, atmosphere, worldSize }: PostEffectsProps) {
  const { gl, scene, camera, size } = useThree();
  const composerRef = useRef<EffectComposer | null>(null);
  const bloomRef = useRef<UnrealBloomPass | null>(null);
  const gtaoRef = useRef<GTAOPass | null>(null);

  useEffect(() => {
    if (!enabled) {
      composerRef.current?.dispose();
      composerRef.current = null;
      bloomRef.current = null;
      gtaoRef.current = null;
      return;
    }

    let composer: EffectComposer | null = null;
    try {
      const w = Math.max(1, size.width);
      const h = Math.max(1, size.height);
      const dpr = Math.min(gl.getPixelRatio(), 1.5);

      const rt = new THREE.WebGLRenderTarget(Math.floor(w * dpr), Math.floor(h * dpr), {
        type: THREE.HalfFloatType,
      });
      composer = new EffectComposer(gl, rt);
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);

      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      const gtaoPass = new GTAOPass(scene, camera, w, h);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.68;
      gtaoPass.updateGtaoMaterial({
        radius: 4.2,
        distanceExponent: 1.6,
        thickness: 2.2,
        scale: 1.15,
        samples: 12,
        distanceFallOff: 0.9,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        radiusExponent: 1,
        rings: 2,
        samples: 8,
      });
      const half = worldSize * 0.65;
      gtaoPass.setSceneClipBox(
        new THREE.Box3(new THREE.Vector3(-half, -40, -half), new THREE.Vector3(half, 260, half)),
      );
      composer.addPass(gtaoPass);
      gtaoRef.current = gtaoPass;

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        0.18,
        0.52,
        0.88,
      );
      composer.addPass(bloomPass);
      bloomRef.current = bloomPass;

      const outputPass = new OutputPass();
      composer.addPass(outputPass);

      composerRef.current = composer;
    } catch {
      composer?.dispose();
      composerRef.current = null;
      bloomRef.current = null;
      gtaoRef.current = null;
    }

    return () => {
      composer?.dispose();
      composerRef.current = null;
      bloomRef.current = null;
      gtaoRef.current = null;
    };
  }, [enabled, gl, scene, camera, worldSize]);

  // Keep post-processing render targets crisply sized on viewport resize
  useEffect(() => {
    const composer = composerRef.current;
    if (!composer || !enabled) return;
    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);
    const dpr = Math.min(gl.getPixelRatio(), 1.5);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    bloomRef.current?.resolution.set(w, h);
  }, [enabled, gl, size.width, size.height]);

  // Atmosphere-aware bloom & GTAO intensity tuning
  useEffect(() => {
    if (bloomRef.current) {
      if (atmosphere === 'night') {
        bloomRef.current.threshold = 0.68;
        bloomRef.current.strength = 0.45;
        bloomRef.current.radius = 0.58;
      } else if (atmosphere === 'golden') {
        bloomRef.current.threshold = 0.94;
        bloomRef.current.strength = 0.18;
        bloomRef.current.radius = 0.48;
      } else {
        bloomRef.current.threshold = 0.96;
        bloomRef.current.strength = 0.12;
        bloomRef.current.radius = 0.45;
      }
    }
    if (gtaoRef.current) {
      gtaoRef.current.blendIntensity = atmosphere === 'night' ? 0.55 : 0.68;
    }
  }, [atmosphere, enabled]);

  useFrame(() => {
    if (!enabled) return;
    const composer = composerRef.current;
    if (composer) {
      try {
        composer.render();
      } catch {
        gl.render(scene, camera);
      }
    } else {
      gl.render(scene, camera);
    }
  }, enabled ? 1 : 0);

  return null;
}
