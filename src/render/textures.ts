/**
 * 100% DOM-Free Deterministic Procedural PBR DataTexture Bank (V2 CS2 & Ancient Capital Edition).
 *
 * Synthesizes 5 PBR channels directly into `Uint8Array` `THREE.DataTexture` buffers
 * (identical in Browser WebGL2 and Headless Node.js CLI GLB exports):
 * - `map` (sRGB Albedo)
 * - `normalMap` (Tangent-space Sobel normal map derived from procedural architectural heightfield)
 * - `ormMap` (glTF 2.0 packed ORM: R = Baked Procedural AO, G = Roughness, B = Metalness)
 *   -> aliased to `aoMap`, `roughnessMap`, and `metalnessMap` so Three.js & GLTFExporter share ONE
 *      image with zero merge warnings and full per-pixel AO + roughness + metalness fidelity!
 * - `emissiveMap` (Golden/Night warm window & lantern illumination)
 *
 * Covers ALL 11 `FacadeStyle`s + 10 architectural ground/roof/road/seawall surfaces.
 */
import * as THREE from 'three';
import { clamp, hash32 } from '../core/rng';
import type { FacadeStyle } from '../core/schema/scene';

export interface ProceduralPbrSet {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  ormMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  metalnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  emissiveMap: THREE.DataTexture;
  /** Real-world width in meters represented by 1 U repeat. */
  tileWidthMeters: number;
  /** Number of building stories represented by 1 V repeat. */
  tileFloors: number;
  normalScale: number;
  aoIntensity: number;
  emissiveColor: string;
}

export interface SurfaceTextureSet {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  ormMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  metalnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  normalScale: number;
  aoIntensity: number;
}

export interface CityTextureBank {
  facades: Record<FacadeStyle, ProceduralPbrSet>;
  plinth: SurfaceTextureSet;
  concrete: SurfaceTextureSet;
  roofClay: SurfaceTextureSet;
  roofSlate: SurfaceTextureSet;
  roofImperialGold: SurfaceTextureSet;
  roofGreenGlaze: SurfaceTextureSet;
  marbleCarved: SurfaceTextureSet;
  ancientLatticeDoor: ProceduralPbrSet;
  asphalt: SurfaceTextureSet;
  stoneFlag: SurfaceTextureSet;
  cobble: SurfaceTextureSet;
  boardwalk: SurfaceTextureSet;
  plazaStone: SurfaceTextureSet;
  seawallGranite: SurfaceTextureSet;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Pixel Buffer Painter & Procedural Sobel Normal Map Generator
// ---------------------------------------------------------------------------

interface SurfaceBuffers {
  size: number;
  albedo: Uint8Array;
  height: Float32Array;
  roughness: Uint8Array;
  metalness: Uint8Array;
  ao: Uint8Array;
  emissive: Uint8Array;
}

function createBuffers(size: number): SurfaceBuffers {
  const px = size * size;
  const albedo = new Uint8Array(px * 4);
  const height = new Float32Array(px);
  const roughness = new Uint8Array(px);
  const metalness = new Uint8Array(px);
  const ao = new Uint8Array(px);
  const emissive = new Uint8Array(px * 4);

  albedo.fill(255);
  roughness.fill(220);
  metalness.fill(10);
  ao.fill(255);
  for (let i = 0; i < px; i++) {
    emissive[i * 4 + 3] = 255;
  }
  return { size, albedo, height, roughness, metalness, ao, emissive };
}

function detRand(seed: number, salt: string, a: number, b: number): number {
  return hash32([seed, salt, a, b]) / 0x1_0000_0000;
}

function valueNoiseTile(x: number, y: number, period: number, seed: number, salt: string): number {
  const fx = ((x % period) + period) % period;
  const fy = ((y % period) + period) % period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = fx - x0;
  const ty = fy - y0;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);

  const v00 = detRand(seed, salt, x0, y0);
  const v10 = detRand(seed, salt, x1, y0);
  const v01 = detRand(seed, salt, x0, y1);
  const v11 = detRand(seed, salt, x1, y1);
  return v00 + (v10 - v00) * ux + (v01 - v00) * uy + (v00 - v10 - v01 + v11) * ux * uy;
}

function tileFbm(u: number, v: number, baseFreq: number, seed: number, salt: string): number {
  let sum = 0;
  let amp = 0.6;
  let norm = 0;
  let freq = baseFreq;
  for (let oct = 0; oct < 3; oct++) {
    sum += valueNoiseTile(u * freq, v * freq, freq, seed + oct * 97, salt) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function fillRect(
  buf: SurfaceBuffers,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: [number, number, number],
  opts?: {
    height?: number;
    rough?: number;
    metal?: number;
    ao?: number;
    aoMul?: number;
    emissive?: [number, number, number];
  },
): void {
  const S = buf.size;
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(S, Math.ceil(x0 + w));
  const iy1 = Math.min(S, Math.ceil(y0 + h));

  for (let y = iy0; y < iy1; y++) {
    const rowOff = y * S;
    for (let x = ix0; x < ix1; x++) {
      const idx = rowOff + x;
      const p4 = idx * 4;
      buf.albedo[p4] = rgb[0];
      buf.albedo[p4 + 1] = rgb[1];
      buf.albedo[p4 + 2] = rgb[2];
      buf.albedo[p4 + 3] = 255;

      if (opts?.height !== undefined) buf.height[idx] = opts.height;
      if (opts?.rough !== undefined) buf.roughness[idx] = opts.rough;
      if (opts?.metal !== undefined) buf.metalness[idx] = opts.metal;
      if (opts?.ao !== undefined) buf.ao[idx] = opts.ao;
      if (opts?.aoMul !== undefined) {
        buf.ao[idx] = Math.max(0, Math.min(255, Math.round(buf.ao[idx] * opts.aoMul)));
      }
      if (opts?.emissive) {
        buf.emissive[p4] = opts.emissive[0];
        buf.emissive[p4 + 1] = opts.emissive[1];
        buf.emissive[p4 + 2] = opts.emissive[2];
        buf.emissive[p4 + 3] = 255;
      }
    }
  }
}

function addSurfaceMicroNoise(
  buf: SurfaceBuffers,
  seed: number,
  salt: string,
  albedoAmp: number,
  heightAmp: number,
  roughAmp: number,
  freq = 12,
): void {
  const S = buf.size;
  for (let y = 0; y < S; y++) {
    const v = y / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const n = tileFbm(u, v, freq, seed, salt) - 0.5;
      const idx = row + x;
      const p4 = idx * 4;
      const da = Math.round(n * albedoAmp);
      buf.albedo[p4] = clamp(buf.albedo[p4] + da, 0, 255);
      buf.albedo[p4 + 1] = clamp(buf.albedo[p4 + 1] + da, 0, 255);
      buf.albedo[p4 + 2] = clamp(buf.albedo[p4 + 2] + da, 0, 255);
      buf.height[idx] = clamp(buf.height[idx] + n * heightAmp, 0, 1);
      buf.roughness[idx] = clamp(Math.round(buf.roughness[idx] + n * roughAmp), 12, 250);
    }
  }
}

/** Applies baked ground-contact AO gradient & top-cornice AO shadow into `buf.ao`. */
function applyVerticalFacadeAo(buf: SurfaceBuffers, bottomDarken = 0.72, topDarken = 0.84): void {
  const S = buf.size;
  for (let y = 0; y < S; y++) {
    // Note: in DataTexture with flipY = false, y=0 is bottom (V=0) and y=S-1 is top (V=1)
    const v = y / Math.max(1, S - 1);
    const botT = clamp(v / 0.16, 0, 1);
    const topT = clamp((1 - v) / 0.12, 0, 1);
    const factor =
      (bottomDarken + (1 - bottomDarken) * (botT * botT * (3 - 2 * botT))) *
      (topDarken + (1 - topDarken) * (topT * topT * (3 - 2 * topT)));
    const row = y * S;
    for (let x = 0; x < S; x++) {
      buf.ao[row + x] = Math.round(buf.ao[row + x] * factor);
    }
  }
}

/** Computes a seamless wrapped tangent-space Sobel normal map from `buf.height`. */
function buildSobelNormalData(height: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const sampleH = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y + 1);
      const t = sampleH(x, y + 1);
      const tr = sampleH(x + 1, y + 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y - 1);
      const b = sampleH(x, y - 1);
      const br = sampleH(x + 1, y - 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = tl + 2 * t + tr - (bl + 2 * b + br);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const p4 = (y * size + x) * 4;
      out[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      out[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[p4 + 3] = 255;
    }
  }
  return out;
}

/** Packs AO (R), Roughness (G), Metalness (B) into a single glTF 2.0 ORM RGBA buffer. */
function packOrmData(buf: SurfaceBuffers): Uint8Array {
  const px = buf.size * buf.size;
  const orm = new Uint8Array(px * 4);
  for (let i = 0; i < px; i++) {
    const p4 = i * 4;
    orm[p4] = buf.ao[i];
    orm[p4 + 1] = buf.roughness[i];
    orm[p4 + 2] = buf.metalness[i];
    orm[p4 + 3] = 255;
  }
  return orm;
}

function makeDataTexture(data: Uint8Array, size: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    data as unknown as BufferSource,
    size,
    size,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = false;
  tex.channel = 0;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function finalizeFacadeSet(
  buf: SurfaceBuffers,
  opts: {
    tileWidthMeters: number;
    tileFloors: number;
    normalStrength: number;
    normalScale: number;
    aoIntensity: number;
    emissiveColor: string;
  },
): ProceduralPbrSet {
  const map = makeDataTexture(buf.albedo, buf.size, true);
  const normalMap = makeDataTexture(
    buildSobelNormalData(buf.height, buf.size, opts.normalStrength),
    buf.size,
    false,
  );
  const ormMap = makeDataTexture(packOrmData(buf), buf.size, false);
  const emissiveMap = makeDataTexture(buf.emissive, buf.size, true);

  return {
    map,
    normalMap,
    ormMap,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    aoMap: ormMap,
    emissiveMap,
    tileWidthMeters: opts.tileWidthMeters,
    tileFloors: opts.tileFloors,
    normalScale: opts.normalScale,
    aoIntensity: opts.aoIntensity,
    emissiveColor: opts.emissiveColor,
  };
}

function finalizeSurfaceSet(
  buf: SurfaceBuffers,
  opts: { normalStrength: number; normalScale: number; aoIntensity: number },
): SurfaceTextureSet {
  const map = makeDataTexture(buf.albedo, buf.size, true);
  const normalMap = makeDataTexture(
    buildSobelNormalData(buf.height, buf.size, opts.normalStrength),
    buf.size,
    false,
  );
  const ormMap = makeDataTexture(packOrmData(buf), buf.size, false);
  return {
    map,
    normalMap,
    ormMap,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    aoMap: ormMap,
    normalScale: opts.normalScale,
    aoIntensity: opts.aoIntensity,
  };
}

/**
 * Clones a PBR texture set with explicit UV repeat scaled to physical building dimensions.
 */
export function cloneTiledPbrSet(
  source: ProceduralPbrSet,
  widthMeters: number,
  floors: number,
): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  metalnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  emissiveMap: THREE.DataTexture;
} {
  const repX = Math.max(0.5, Math.round((widthMeters / source.tileWidthMeters) * 2) / 2);
  const repY = Math.max(0.5, floors / source.tileFloors);

  const cloneOne = (tex: THREE.DataTexture, srgb: boolean): THREE.DataTexture => {
    const c = tex.clone();
    c.wrapS = THREE.RepeatWrapping;
    c.wrapT = THREE.RepeatWrapping;
    c.repeat.set(repX, repY);
    c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    c.needsUpdate = true;
    return c;
  };

  const orm = cloneOne(source.ormMap, false);
  return {
    map: cloneOne(source.map, true),
    normalMap: cloneOne(source.normalMap, false),
    roughnessMap: orm,
    metalnessMap: orm,
    aoMap: orm,
    emissiveMap: cloneOne(source.emissiveMap, true),
  };
}

// ---------------------------------------------------------------------------
// 11 Architectural Facade PBR Trim-Sheet Synthesizers (160x160 crisp tiles)
// ---------------------------------------------------------------------------

function buildGlassCurtain(
  seed: number,
  coastalTheme: boolean,
): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 8;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  const spandrelRgb: [number, number, number] = coastalTheme ? [216, 224, 232] : [118, 134, 150];
  const mullionRgb: [number, number, number] = coastalTheme ? [178, 192, 206] : [82, 96, 110];

  fillRect(buf, 0, 0, S, S, spandrelRgb, { height: 0.72, rough: 138, metal: 120, ao: 240 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    const spH = Math.round(ch * (coastalTheme ? 0.24 : 0.28));
    const glassY = y0 + spH;
    const glassH = ch - spH - 2;

    // Horizontal slab spandrel + cornice AO lip
    fillRect(buf, 0, y0, S, spH, spandrelRgb, { height: 0.82, rough: 118, metal: 140, ao: 235 });
    fillRect(buf, 0, glassY - 2, S, 2, mullionRgb, { height: 0.92, rough: 92, metal: 185, ao: 175 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const rnd = detRand(seed, coastalTheme ? 'cg' : 'gc', col, row);
      const baseR = coastalTheme ? Math.round(134 + rnd * 28) : Math.round(112 + rnd * 28);
      const baseG = coastalTheme ? Math.round(176 + rnd * 28) : Math.round(138 + rnd * 28);
      const baseB = coastalTheme ? Math.round(212 + rnd * 24) : Math.round(166 + rnd * 28);

      // Recessed glossy glazing pane
      fillRect(buf, x0 + 2, glassY, cw - 4, glassH, [baseR, baseG, baseB], {
        height: 0.22,
        rough: 28 + Math.round(rnd * 14),
        metal: coastalTheme ? 95 : 72,
        ao: 220,
      });

      // Interior blinds band on top half of glass
      if (rnd > 0.5) {
        const bH = Math.round(glassH * (0.28 + (rnd - 0.5) * 0.7));
        fillRect(
          buf,
          x0 + 3,
          glassY + glassH - bH,
          cw - 6,
          bH,
          [Math.min(255, baseR + 28), Math.min(255, baseG + 26), Math.min(255, baseB + 20)],
          { height: 0.24, rough: 42, metal: 60 },
        );
      }

      // Window recess contact AO perimeter
      fillRect(buf, x0 + 2, glassY, cw - 4, 2, [baseR - 22, baseG - 22, baseB - 20], {
        height: 0.35,
        aoMul: 0.72,
      });

      // Lit office glow in emissive map
      const litRoll = detRand(seed, coastalTheme ? 'cg_l' : 'gc_l', col, row);
      if (litRoll > 0.38) {
        const warm = litRoll > 0.58;
        const k = 0.55 + detRand(seed, 'gc_i', col, row) * 0.45;
        const em: [number, number, number] = warm
          ? [Math.round(255 * k), Math.round(205 * k), Math.round(128 * k)]
          : [Math.round(196 * k), Math.round(224 * k), Math.round(255 * k)];
        fillRect(buf, x0 + 3, glassY + 2, cw - 6, glassH - 4, [baseR, baseG, baseB], {
          emissive: em,
        });
      }

      // Protruding vertical anodized aluminum mullions
      fillRect(buf, x0, y0, 2, ch, mullionRgb, { height: 0.96, rough: 82, metal: 195, ao: 215 });
      fillRect(buf, x0 + cw - 1, y0, 1, ch, mullionRgb, {
        height: 0.92,
        rough: 85,
        metal: 190,
        ao: 215,
      });
    }
  }

  addSurfaceMicroNoise(buf, seed, 'gc_n', 8, 0.02, 10, 16);
  applyVerticalFacadeAo(buf, 0.76, 0.88);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: coastalTheme ? 24 : 22,
    tileFloors: 4,
    normalStrength: 2.2,
    normalScale: 0.65,
    aoIntensity: 0.72,
    emissiveColor: coastalTheme ? '#ffe8bd' : '#ffdfa6',
  });
}

/** V4 Architectural Bronze / Champagne Curtain Wall (warm metallic mullions + smoked reflective glass). */
function buildBronzeCurtain(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 8;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  const spandrelRgb: [number, number, number] = [188, 158, 124];
  const mullionRgb: [number, number, number] = [218, 186, 142];

  fillRect(buf, 0, 0, S, S, spandrelRgb, { height: 0.74, rough: 96, metal: 178, ao: 242 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    const spH = Math.round(ch * 0.25);
    const glassY = y0 + spH;
    const glassH = ch - spH - 2;

    // Brushed champagne-bronze spandrel band + protruding fin lip
    fillRect(buf, 0, y0, S, spH, spandrelRgb, { height: 0.84, rough: 88, metal: 192, ao: 238 });
    fillRect(buf, 0, glassY - 2, S, 2, mullionRgb, { height: 0.94, rough: 72, metal: 215, ao: 185 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const rnd = detRand(seed, 'brc', col, row);
      const baseR = Math.round(132 + rnd * 26);
      const baseG = Math.round(118 + rnd * 22);
      const baseB = Math.round(104 + rnd * 20);

      // Smoked warm amber-bronze low-roughness curtain glazing
      fillRect(buf, x0 + 2, glassY, cw - 4, glassH, [baseR, baseG, baseB], {
        height: 0.2,
        rough: 26 + Math.round(rnd * 14),
        metal: 112,
        ao: 222,
      });

      if (rnd > 0.48) {
        const bH = Math.round(glassH * (0.25 + (rnd - 0.48) * 0.65));
        fillRect(
          buf,
          x0 + 3,
          glassY + glassH - bH,
          cw - 6,
          bH,
          [Math.min(255, baseR + 28), Math.min(255, baseG + 22), Math.min(255, baseB + 16)],
          { height: 0.24, rough: 40, metal: 85 },
        );
      }

      const litRoll = detRand(seed, 'brc_l', col, row);
      if (litRoll > 0.36) {
        const k = 0.6 + detRand(seed, 'brc_i', col, row) * 0.38;
        fillRect(buf, x0 + 3, glassY + 2, cw - 6, glassH - 4, [baseR, baseG, baseB], {
          emissive: [Math.round(255 * k), Math.round(202 * k), Math.round(120 * k)],
        });
      }

      // Prominent vertical architectural bronze fins
      fillRect(buf, x0, y0, 3, ch, mullionRgb, { height: 0.98, rough: 68, metal: 218, ao: 220 });
      fillRect(buf, x0 + cw - 1, y0, 1, ch, mullionRgb, {
        height: 0.92,
        rough: 74,
        metal: 210,
        ao: 215,
      });
    }
  }

  addSurfaceMicroNoise(buf, seed, 'brc_n', 8, 0.02, 10, 16);
  applyVerticalFacadeAo(buf, 0.74, 0.88);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 22,
    tileFloors: 4,
    normalStrength: 2.4,
    normalScale: 0.72,
    aoIntensity: 0.74,
    emissiveColor: '#ffd48a',
  });
}

/** V4 Kiln-Fired Terracotta Brick Masonry (rich warm red-ochre courses + limestone lintels & cornices). */
function buildTerracottaBrick(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Warm sand-lime mortar bed
  fillRect(buf, 0, 0, S, S, [218, 206, 192], { height: 0.44, rough: 234, metal: 4, ao: 196 });

  // Running-bond kiln-fired terracotta bricks with vibrant natural kiln variation
  const bh = 5;
  const bw = 12;
  for (let by = 0; by < S; by += bh) {
    const stagger = ((by / bh) % 2) * Math.floor(bw / 2);
    for (let bx = -bw; bx < S + bw; bx += bw) {
      const r = detRand(seed, 'tcb_b', bx, by);
      const d = Math.round((r - 0.5) * 34);
      fillRect(
        buf,
        bx + stagger + 1,
        by + 1,
        bw - 1,
        bh - 1,
        [
          clamp(212 + d, 140, 248),
          clamp(134 + Math.round(d * 0.75), 76, 192),
          clamp(104 + Math.round(d * 0.65), 58, 158),
        ],
        {
          height: 0.76 + r * 0.14,
          rough: 212 + Math.round(r * 24),
          metal: 5,
          ao: 236 + Math.round(r * 18),
        },
      );
    }
  }

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Recessed stone stringcourse & cornice band
    fillRect(buf, 0, y0, S, 4, [234, 224, 208], { height: 0.96, rough: 204, ao: 236 });
    fillRect(buf, 0, y0 + 4, S, 2, [176, 128, 108], { height: 0.64, aoMul: 0.74 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const wx = x0 + 8;
      const ww = cw - 16;
      const wy = y0 + Math.round(ch * 0.24);
      const wh = Math.round(ch * 0.56);

      // Carved limestone window lintel & sill
      fillRect(buf, wx - 3, wy - 3, ww + 6, 4, [238, 228, 212], { height: 0.96, rough: 200, ao: 242 });
      fillRect(buf, wx - 3, wy + wh, ww + 6, 4, [236, 226, 210], { height: 0.96, rough: 200, ao: 242 });
      // Deep charcoal-steel casement frame + recessed glazing
      fillRect(buf, wx - 1, wy, ww + 2, wh, [58, 60, 64], { height: 0.45, rough: 120, metal: 82, ao: 170 });
      fillRect(buf, wx, wy + 1, ww, wh - 2, [64, 78, 92], { height: 0.18, rough: 36, metal: 42, ao: 192 });
      // Crisp mullion bars
      fillRect(buf, wx + Math.floor(ww / 2), wy + 1, 2, wh - 2, [74, 74, 76], { height: 0.62, metal: 85 });
      fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [74, 74, 76], { height: 0.62, metal: 85 });

      const lit = detRand(seed, 'tcb_l', col, row);
      if (lit > 0.36) {
        const k = 0.62 + detRand(seed, 'tcb_i', col, row) * 0.36;
        fillRect(buf, wx + 1, wy + 2, ww - 2, wh - 4, [64, 78, 92], {
          emissive: [Math.round(255 * k), Math.round(206 * k), Math.round(130 * k)],
        });
        fillRect(buf, wx + Math.floor(ww / 2), wy + 1, 2, wh - 2, [74, 74, 76], { emissive: [0, 0, 0] });
        fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [74, 74, 76], { emissive: [0, 0, 0] });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'tcb_n', 12, 0.04, 14, 16);
  applyVerticalFacadeAo(buf, 0.68, 0.85);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 16,
    tileFloors: 4,
    normalStrength: 3.1,
    normalScale: 0.86,
    aoIntensity: 0.86,
    emissiveColor: '#ffd28a',
  });
}

/** V4 Jiangnan Suzhou `粉墙黛瓦` Lime-White Plaster with Dark Walnut Trim & Weathered Eave/Base AO. */
function buildSuzhouWhitePlaster(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 2;
  const cw = S / cols;
  const ch = S / rows;

  // Crisp luminous Jiangnan lime-white plaster base (`白粉墙`)
  fillRect(buf, 0, 0, S, S, [244, 241, 234], { height: 0.78, rough: 230, metal: 4, ao: 252 });

  // Subtle Jiangnan rain-streak patina below eaves & stone plinth splash zone at ground
  for (let x = 0; x < S; x++) {
    const streak = detRand(seed, 'sz_r', Math.floor(x / 3), 0);
    const dropH = Math.round(8 + streak * 18);
    for (let y = S - dropH; y < S; y++) {
      const t = (y - (S - dropH)) / Math.max(1, dropH);
      const idx = y * S + x;
      const p4 = idx * 4;
      const darken = 1 - t * (0.14 + streak * 0.12);
      buf.albedo[p4] = Math.round(buf.albedo[p4] * darken);
      buf.albedo[p4 + 1] = Math.round(buf.albedo[p4 + 1] * darken);
      buf.albedo[p4 + 2] = Math.round(buf.albedo[p4 + 2] * darken);
      buf.ao[idx] = Math.round(buf.ao[idx] * (1 - t * 0.2));
    }
  }
  // Grey bluestone foundation strip (`青石勒脚`) at ground edge
  fillRect(buf, 0, 0, S, 10, [146, 150, 154], { height: 0.86, rough: 214, ao: 210 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Dark charcoal-walnut horizontal timber beam (`栗壳色木枋`)
    if (row > 0) {
      fillRect(buf, 0, y0, S, 5, [62, 50, 44], { height: 0.94, rough: 188, ao: 205 });
    }

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      // Slender dark timber framing posts
      fillRect(buf, x0, y0 + (row === 0 ? 10 : 5), 3, ch - (row === 0 ? 10 : 5), [64, 52, 46], {
        height: 0.9,
        rough: 188,
        ao: 222,
      });

      const wx = x0 + 9;
      const ww = cw - 16;
      const wy = y0 + Math.round(ch * 0.3);
      const wh = Math.round(ch * 0.44);

      // Dark wood Jiangnan carved lattice casement (`花窗`)
      fillRect(buf, wx - 2, wy - 2, ww + 4, wh + 4, [58, 46, 40], { height: 0.9, rough: 182, ao: 192 });
      fillRect(buf, wx, wy, ww, wh, [52, 56, 62], { height: 0.22, rough: 92, metal: 18, ao: 175 });
      fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, [74, 58, 48], { height: 0.68 });
      fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [74, 58, 48], { height: 0.68 });

      const lit = detRand(seed, 'sz_l', col, row);
      if (lit > 0.32) {
        const k = 0.68 + detRand(seed, 'sz_i', col, row) * 0.3;
        fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, [58, 60, 64], {
          emissive: [Math.round(255 * k), Math.round(196 * k), Math.round(104 * k)],
        });
        fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, [74, 58, 48], { emissive: [0, 0, 0] });
        fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [74, 58, 48], { emissive: [0, 0, 0] });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'sz_n', 10, 0.04, 14, 12);
  applyVerticalFacadeAo(buf, 0.72, 0.86);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 14,
    tileFloors: 2,
    normalStrength: 2.3,
    normalScale: 0.72,
    aoIntensity: 0.84,
    emissiveColor: '#ffc670',
  });
}

/** V4 Dressed Honey Travertine / Warm Limestone Ashlar with Carved Spandrels & Deep Mullions. */
function buildWarmLimestone(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Warm sunlit travertine limestone base
  fillRect(buf, 0, 0, S, S, [236, 224, 198], { height: 0.8, rough: 208, metal: 8, ao: 248 });

  // Dressed ashlar limestone block joints (subtle honey variation)
  const bh = 8;
  const bw = 20;
  for (let by = 0; by < S; by += bh) {
    const stag = ((by / bh) % 2) * (bw / 2);
    for (let bx = -bw; bx < S + bw; bx += bw) {
      const r = detRand(seed, 'wls_b', bx, by);
      const d = Math.round((r - 0.5) * 18);
      fillRect(
        buf,
        bx + stag + 1,
        by + 1,
        bw - 1,
        bh - 1,
        [clamp(236 + d, 196, 250), clamp(222 + d, 182, 242), clamp(194 + d, 152, 220)],
        { height: 0.82 + r * 0.08, rough: 198 + Math.round(r * 22), ao: 244 },
      );
    }
  }

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Carved classical cornice & recessed spandrel shadow line
    fillRect(buf, 0, y0, S, 5, [244, 234, 212], { height: 0.98, rough: 196, ao: 252 });
    fillRect(buf, 0, y0 + 5, S, 2, [192, 178, 154], { height: 0.64, aoMul: 0.74 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const wx = x0 + 7;
      const ww = cw - 14;
      const wy = y0 + 9;
      const wh = ch - 14;

      // Carved stone pilaster piers flanking each window bay
      fillRect(buf, x0 + 1, y0 + 5, 5, ch - 5, [242, 232, 208], { height: 0.94, rough: 196, ao: 250 });
      // Deep architectural bronze-framed glazing
      fillRect(buf, wx - 1, wy - 1, ww + 2, wh + 2, [96, 86, 74], { height: 0.44, rough: 118, metal: 110, ao: 168 });
      fillRect(buf, wx, wy, ww, wh, [82, 98, 112], { height: 0.16, rough: 32, metal: 62, ao: 196 });
      // Vertical transom mullion
      fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, [118, 106, 90], { height: 0.6, metal: 120 });

      const lit = detRand(seed, 'wls_l', col, row);
      if (lit > 0.4) {
        const k = 0.58 + detRand(seed, 'wls_i', col, row) * 0.38;
        fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, [82, 98, 112], {
          emissive: [Math.round(255 * k), Math.round(218 * k), Math.round(148 * k)],
        });
        fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, [118, 106, 90], { emissive: [0, 0, 0] });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'wls_n', 12, 0.04, 14, 14);
  applyVerticalFacadeAo(buf, 0.72, 0.86);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 18,
    tileFloors: 4,
    normalStrength: 2.7,
    normalScale: 0.78,
    aoIntensity: 0.82,
    emissiveColor: '#ffdc9c',
  });
}

/** Chicago Miesian Dark Structural Steel I-Beam Mullions & Smoked Curtain Glazing (Willis / Federal Center). */
function buildMiesianDarkSteel(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 8;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Calibrated charcoal-slate steel so multiplying with dark vertexColor stays crisp & legible
  const steelRgb: [number, number, number] = [138, 144, 154];
  const flangeRgb: [number, number, number] = [166, 174, 184];

  fillRect(buf, 0, 0, S, S, steelRgb, { height: 0.76, rough: 142, metal: 165, ao: 242 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    const spH = Math.round(ch * 0.24);
    const glassY = y0 + spH;
    const glassH = ch - spH - 2;

    // Deep matte-black steel horizontal spandrel girder
    fillRect(buf, 0, y0, S, spH, steelRgb, { height: 0.84, rough: 138, metal: 175, ao: 232 });
    fillRect(buf, 0, glassY - 2, S, 2, flangeRgb, { height: 0.94, rough: 112, metal: 195, ao: 182 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const rnd = detRand(seed, 'mds', col, row);
      const baseR = Math.round(104 + rnd * 22);
      const baseG = Math.round(116 + rnd * 24);
      const baseB = Math.round(130 + rnd * 26);

      // Smoked architectural glazing with crisp reflection contrast
      fillRect(buf, x0 + 3, glassY, cw - 5, glassH, [baseR, baseG, baseB], {
        height: 0.18,
        rough: 24 + Math.round(rnd * 14),
        metal: 122,
        ao: 215,
      });

      // Signature Miesian bright horizontal interior office strip lighting
      const litRoll = detRand(seed, 'mds_l', col, row);
      if (litRoll > 0.34) {
        const warm = litRoll > 0.56;
        const k = 0.62 + detRand(seed, 'mds_i', col, row) * 0.36;
        const em: [number, number, number] = warm
          ? [Math.round(255 * k), Math.round(210 * k), Math.round(138 * k)]
          : [Math.round(214 * k), Math.round(234 * k), Math.round(255 * k)];
        fillRect(buf, x0 + 4, glassY + 2, cw - 7, glassH - 4, [baseR, baseG, baseB], {
          emissive: em,
        });
      }

      // Prominent projecting structural steel I-beam mullions
      fillRect(buf, x0, y0, 3, ch, flangeRgb, { height: 0.98, rough: 120, metal: 198, ao: 222 });
      fillRect(buf, x0 + 3, y0, 1, ch, [88, 94, 102], { height: 0.55, aoMul: 0.72 });
    }
  }

  addSurfaceMicroNoise(buf, seed, 'mds_n', 6, 0.02, 10, 16);
  applyVerticalFacadeAo(buf, 0.76, 0.9);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 22,
    tileFloors: 4,
    normalStrength: 2.8,
    normalScale: 0.78,
    aoIntensity: 0.78,
    emissiveColor: '#ffe3b3',
  });
}

/** Chicago School Ornamental Glazed Terracotta with Tripartite Chicago Bay Windows (Sullivan / Burnham). */
function buildChicagoTerracotta(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 3; // Wide rhythmic Chicago structural bays!
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Warm glazed architectural terracotta base
  fillRect(buf, 0, 0, S, S, [224, 162, 134], { height: 0.82, rough: 178, metal: 14, ao: 248 });

  // Subtle terracotta block grid courses
  for (let y = 0; y < S; y += 8) {
    fillRect(buf, 0, y, S, 1, [186, 128, 104], { height: 0.62, aoMul: 0.88 });
  }

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Ornate Sullivan botanical/geometric terracotta belt course & recessed spandrel
    fillRect(buf, 0, y0, S, 5, [238, 186, 156], { height: 0.98, rough: 162, metal: 18, ao: 252 });
    fillRect(buf, 0, y0 + 5, S, 2, [154, 102, 82], { height: 0.56, aoMul: 0.72 });

    for (let col = 0; col < cols; col++) {
      const x0 = Math.round(col * cw);
      const colW = Math.round((col + 1) * cw) - x0;
      // Wide structural terracotta pier flanking each Chicago bay
      fillRect(buf, x0, y0, 6, ch, [232, 174, 144], { height: 0.96, rough: 172, ao: 248 });

      const wx = x0 + 7;
      const ww = colW - 11;
      const wy = y0 + 8;
      const wh = ch - 12;

      // Iconic Tripartite Chicago Window: wide central fixed glass + 2 narrow operable side sashes!
      fillRect(buf, wx - 1, wy - 1, ww + 2, wh + 2, [96, 62, 50], { height: 0.48, rough: 140, ao: 172 });
      fillRect(buf, wx, wy, ww, wh, [64, 80, 94], { height: 0.16, rough: 32, metal: 52, ao: 194 });

      const sideW = Math.max(5, Math.round(ww * 0.22));
      const m1 = wx + sideW;
      const m2 = wx + ww - sideW - 2;
      fillRect(buf, m1, wy, 2, wh, [224, 174, 148], { height: 0.76, rough: 168 });
      fillRect(buf, m2, wy, 2, wh, [224, 174, 148], { height: 0.76, rough: 168 });
      // Side sash horizontal meeting rails
      fillRect(buf, wx, wy + Math.floor(wh * 0.5), sideW, 2, [212, 162, 138], { height: 0.68 });
      fillRect(buf, m2 + 2, wy + Math.floor(wh * 0.5), sideW, 2, [212, 162, 138], { height: 0.68 });

      const lit = detRand(seed, 'ctc_l', col, row);
      if (lit > 0.36) {
        const k = 0.64 + detRand(seed, 'ctc_i', col, row) * 0.34;
        fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, [64, 80, 94], {
          emissive: [Math.round(255 * k), Math.round(208 * k), Math.round(130 * k)],
        });
        fillRect(buf, m1, wy, 2, wh, [224, 174, 148], { emissive: [0, 0, 0] });
        fillRect(buf, m2, wy, 2, wh, [224, 174, 148], { emissive: [0, 0, 0] });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'ctc_n', 12, 0.04, 14, 14);
  applyVerticalFacadeAo(buf, 0.7, 0.85);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 18,
    tileFloors: 4,
    normalStrength: 3.0,
    normalScale: 0.85,
    aoIntensity: 0.84,
    emissiveColor: '#ffd48c',
  });
}

/** Chicago Art Deco Fluted Indiana Limestone Piers & Recessed Dark-Bronze Geometric Spandrels. */
function buildArtDecoLimestone(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 6; // Tight dramatic vertical Art Deco rhythm!
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Crisp luminous Indiana limestone base
  fillRect(buf, 0, 0, S, S, [238, 232, 220], { height: 0.86, rough: 196, metal: 10, ao: 250 });

  for (let col = 0; col < cols; col++) {
    const x0 = Math.round(col * cw);
    const colW = Math.round((col + 1) * cw) - x0;
    // Uninterrupted tall vertical fluted Indiana limestone pier rising full height!
    const pierW = Math.max(7, Math.round(colW * 0.42));
    fillRect(buf, x0, 0, pierW, S, [242, 236, 225], { height: 0.98, rough: 188, ao: 252 });
    // Center vertical flute groove on each pier
    fillRect(buf, x0 + Math.floor(pierW * 0.5), 0, 2, S, [206, 198, 184], {
      height: 0.78,
      aoMul: 0.82,
    });

    const wx = x0 + pierW + 1;
    const ww = Math.max(6, colW - pierW - 2);

    for (let row = 0; row < rows; row++) {
      const y0 = row * ch;
      const spH = Math.round(ch * 0.3);
      // Recessed metallic dark-bronze Art Deco spandrel panel with vertical chevron ribs!
      fillRect(buf, wx, y0, ww, spH, [94, 80, 62], {
        height: 0.52,
        rough: 96,
        metal: 176,
        ao: 184,
      });
      for (let gx = wx + 2; gx < wx + ww - 1; gx += 3) {
        fillRect(buf, gx, y0 + 2, 1, spH - 4, [154, 130, 92], {
          height: 0.68,
          rough: 84,
          metal: 195,
        });
      }

      // Tall narrow recessed Art Deco window slit
      const wy = y0 + spH + 1;
      const wh = ch - spH - 2;
      fillRect(buf, wx, wy, ww, wh, [64, 78, 92], {
        height: 0.16,
        rough: 30,
        metal: 68,
        ao: 186,
      });

      const lit = detRand(seed, 'adl_l', col, row);
      if (lit > 0.38) {
        const k = 0.6 + detRand(seed, 'adl_i', col, row) * 0.38;
        fillRect(buf, wx + 1, wy + 1, Math.max(2, ww - 2), wh - 2, [64, 78, 92], {
          emissive: [Math.round(255 * k), Math.round(218 * k), Math.round(146 * k)],
        });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'adl_n', 10, 0.03, 14, 14);
  applyVerticalFacadeAo(buf, 0.72, 0.88);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 18,
    tileFloors: 4,
    normalStrength: 3.1,
    normalScale: 0.86,
    aoIntensity: 0.85,
    emissiveColor: '#ffdfa0',
  });
}

function buildCoastalWhiteConcrete(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 4;
  const cw = S / cols;
  const ch = S / rows;

  // Crisp sunlit architectural white concrete
  fillRect(buf, 0, 0, S, S, [238, 236, 232], { height: 0.82, rough: 210, metal: 8, ao: 250 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Deep recessed balcony loggia band with overhang AO shadow!
    const slabH = 9;
    fillRect(buf, 0, y0, S, slabH, [242, 240, 236], { height: 0.98, rough: 195, metal: 10, ao: 255 });
    // Shadow cast under upper balcony slab
    fillRect(buf, 0, y0 + ch - 5, S, 5, [196, 200, 205], {
      height: 0.65,
      rough: 210,
      metal: 10,
      ao: 138,
    });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const wx = x0 + 5;
      const ww = cw - 10;
      const wy = y0 + slabH + 2;
      const wh = ch - slabH - 7;

      // Recessed floor-to-ceiling sliding coastal glass door
      fillRect(buf, wx, wy, ww, wh, [82, 114, 134], { height: 0.16, rough: 32, metal: 70, ao: 175 });
      // Glass balcony balustrade across lower portion
      fillRect(buf, wx - 1, y0 + slabH, ww + 2, 7, [152, 186, 206], {
        height: 0.72,
        rough: 46,
        metal: 65,
        ao: 220,
      });
      // Balustrade chrome handrail
      fillRect(buf, wx - 1, y0 + slabH + 7, ww + 2, 2, [202, 210, 218], {
        height: 0.88,
        rough: 64,
        metal: 195,
        ao: 235,
      });

      const lit = detRand(seed, 'cwc_l', col, row);
      if (lit > 0.42) {
        const k = 0.6 + detRand(seed, 'cwc_i', col, row) * 0.38;
        fillRect(buf, wx + 2, wy + 7, ww - 4, Math.max(4, wh - 9), [90, 118, 136], {
          emissive: [Math.round(255 * k), Math.round(218 * k), Math.round(156 * k)],
        });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'cwc_n', 10, 0.03, 14, 16);
  applyVerticalFacadeAo(buf, 0.76, 0.86);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 20,
    tileFloors: 4,
    normalStrength: 2.5,
    normalScale: 0.75,
    aoIntensity: 0.82,
    emissiveColor: '#ffe0a8',
  });
}

function buildStoneFacade(
  seed: number,
  salt: string,
  baseRgb: [number, number, number],
  cols: number,
  rows: number,
  arched: boolean,
): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cw = S / cols;
  const ch = S / rows;

  fillRect(buf, 0, 0, S, S, baseRgb, { height: 0.78, rough: 214, metal: 10, ao: 248 });

  // Horizontal dressed stone ashlar courses
  for (let y = 0; y < S; y += 10) {
    fillRect(buf, 0, y, S, 1, [baseRgb[0] - 28, baseRgb[1] - 26, baseRgb[2] - 24], {
      height: 0.56,
      aoMul: 0.86,
    });
  }

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Cornice belt course
    fillRect(buf, 0, y0, S, 4, [baseRgb[0] - 14, baseRgb[1] - 14, baseRgb[2] - 12], {
      height: 0.96,
      rough: 205,
      ao: 225,
    });
    fillRect(buf, 0, y0 + 4, S, 2, [baseRgb[0] - 32, baseRgb[1] - 30, baseRgb[2] - 28], {
      height: 0.7,
      aoMul: 0.76,
    });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const wx = x0 + Math.round(cw * 0.2);
      const ww = Math.round(cw * 0.6);
      const wy = y0 + Math.round(ch * 0.22);
      const wh = Math.round(ch * 0.58);

      // Pilaster strip on civic stone
      if (arched) {
        fillRect(buf, x0 + 2, y0 + 4, 5, ch - 4, [baseRgb[0] + 10, baseRgb[1] + 9, baseRgb[2] + 6], {
          height: 0.92,
          rough: 200,
          ao: 252,
        });
      }

      // Recessed window frame + sill
      fillRect(buf, wx - 2, wy - 2, ww + 4, 3, [baseRgb[0] + 14, baseRgb[1] + 12, baseRgb[2] + 10], {
        height: 0.95,
        ao: 240,
      });
      fillRect(buf, wx - 1, wy, ww + 2, wh + 1, [74, 70, 66], {
        height: 0.44,
        rough: 130,
        metal: 60,
        ao: 165,
      });
      fillRect(buf, wx, wy + 1, ww, wh - 1, [70, 88, 102], {
        height: 0.16,
        rough: 36,
        metal: 55,
        ao: 195,
      });
      // Center mullion
      fillRect(buf, wx + Math.floor(ww / 2), wy + 1, 2, wh - 1, [98, 94, 88], {
        height: 0.55,
        rough: 120,
        metal: 90,
      });

      const lit = detRand(seed, `${salt}_l`, col, row);
      if (lit > 0.4) {
        const k = 0.58 + detRand(seed, `${salt}_i`, col, row) * 0.38;
        fillRect(buf, wx + 1, wy + 2, ww - 2, wh - 3, [74, 92, 106], {
          emissive: [Math.round(255 * k), Math.round(212 * k), Math.round(142 * k)],
        });
        fillRect(buf, wx + Math.floor(ww / 2), wy + 1, 2, wh - 1, [98, 94, 88], {
          emissive: [0, 0, 0],
        });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, `${salt}_n`, 14, 0.05, 18, 14);
  applyVerticalFacadeAo(buf, 0.7, 0.85);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 20,
    tileFloors: rows,
    normalStrength: 2.6,
    normalScale: 0.75,
    aoIntensity: 0.8,
    emissiveColor: '#ffda98',
  });
}

function buildPlasterTimber(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 3;
  const cw = S / cols;
  const ch = S / rows;

  fillRect(buf, 0, 0, S, S, [238, 228, 212], { height: 0.72, rough: 228, metal: 6, ao: 248 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Dark walnut floor beam
    fillRect(buf, 0, y0, S, 5, [92, 66, 50], { height: 0.94, rough: 196, metal: 8, ao: 210 });
    fillRect(buf, 0, y0 + 5, S, 2, [196, 184, 168], { height: 0.68, aoMul: 0.75 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      // Vertical timber post
      fillRect(buf, x0, y0, 4, ch, [94, 68, 52], { height: 0.92, rough: 196, metal: 8, ao: 215 });

      const wx = x0 + 10;
      const ww = cw - 18;
      const wy = y0 + 13;
      const wh = ch - 24;

      // Timber surround & shutters
      fillRect(buf, wx - 3, wy - 2, ww + 6, wh + 4, [106, 76, 56], {
        height: 0.85,
        rough: 190,
        ao: 195,
      });
      // Glazing
      fillRect(buf, wx, wy, ww, wh, [50, 62, 72], { height: 0.2, rough: 42, metal: 35, ao: 175 });
      // Lattice bars
      fillRect(buf, wx + Math.floor(ww / 2) - 1, wy, 2, wh, [122, 88, 64], { height: 0.62 });
      fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [122, 88, 64], { height: 0.62 });

      const lit = detRand(seed, 'pt_l', col, row);
      if (lit > 0.34) {
        const k = 0.65 + detRand(seed, 'pt_i', col, row) * 0.32;
        fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, [54, 64, 72], {
          emissive: [Math.round(255 * k), Math.round(196 * k), Math.round(108 * k)],
        });
        fillRect(buf, wx + Math.floor(ww / 2) - 1, wy, 2, wh, [122, 88, 64], {
          emissive: [0, 0, 0],
        });
        fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, [122, 88, 64], {
          emissive: [0, 0, 0],
        });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'pt_n', 18, 0.06, 16, 12);
  applyVerticalFacadeAo(buf, 0.68, 0.84);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 15,
    tileFloors: 3,
    normalStrength: 2.6,
    normalScale: 0.78,
    aoIntensity: 0.82,
    emissiveColor: '#ffc870',
  });
}

function buildBrickFacade(
  seed: number,
  salt: string,
  brickRgb: [number, number, number],
  mortarRgb: [number, number, number],
  isAncientGrey: boolean,
): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = isAncientGrey ? 3 : 4;
  const cw = S / cols;
  const ch = S / rows;

  // Mortar bed
  fillRect(buf, 0, 0, S, S, mortarRgb, { height: 0.45, rough: 232, metal: 6, ao: 195 });

  // Running-bond brick courses with real brick relief heightfield!
  const bh = 5;
  const bw = 12;
  for (let by = 0; by < S; by += bh) {
    const stagger = ((by / bh) % 2) * Math.floor(bw / 2);
    for (let bx = -bw; bx < S + bw; bx += bw) {
      const r = detRand(seed, `${salt}_b`, bx, by);
      const d = Math.round((r - 0.5) * (isAncientGrey ? 24 : 30));
      fillRect(
        buf,
        bx + stagger + 1,
        by + 1,
        bw - 1,
        bh - 1,
        [
          clamp(brickRgb[0] + d, 25, 240),
          clamp(brickRgb[1] + d, 25, 240),
          clamp(brickRgb[2] + d, 25, 240),
        ],
        {
          height: 0.76 + r * 0.14,
          rough: 210 + Math.round(r * 26),
          metal: 6,
          ao: 235 + Math.round(r * 20),
        },
      );
    }
  }

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Stone belt course / carved cornice
    fillRect(
      buf,
      0,
      y0,
      S,
      3,
      isAncientGrey ? [112, 114, 118] : [214, 206, 194],
      { height: 0.94, rough: 205, ao: 230 },
    );

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      const wx = x0 + 8;
      const ww = cw - 16;
      const wy = y0 + Math.round(ch * 0.24);
      const wh = Math.round(ch * 0.56);

      // Frame (dark timber lattice for ancient Chinese grey brick; pale limestone for courtyard brick)
      const frameRgb: [number, number, number] = isAncientGrey ? [74, 48, 36] : [220, 212, 200];
      fillRect(buf, wx - 2, wy - 2, ww + 4, wh + 4, frameRgb, {
        height: 0.88,
        rough: 190,
        ao: 190,
      });

      const paneRgb: [number, number, number] = isAncientGrey ? [58, 52, 46] : [54, 68, 82];
      fillRect(buf, wx, wy, ww, wh, paneRgb, { height: 0.2, rough: isAncientGrey ? 110 : 38, metal: 28, ao: 170 });

      // Traditional Chinese Huage (花格) multi-bar lattice vs western cross mullion
      const barRgb: [number, number, number] = isAncientGrey ? [92, 54, 38] : [212, 206, 198];
      fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, barRgb, { height: 0.65 });
      fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, barRgb, { height: 0.65 });
      if (isAncientGrey) {
        fillRect(buf, wx + Math.floor(ww * 0.25), wy, 1, wh, barRgb, { height: 0.62 });
        fillRect(buf, wx + Math.floor(ww * 0.75), wy, 1, wh, barRgb, { height: 0.62 });
      }

      const lit = detRand(seed, `${salt}_l`, col, row);
      if (lit > 0.36) {
        const k = 0.62 + detRand(seed, `${salt}_i`, col, row) * 0.35;
        const em: [number, number, number] = isAncientGrey
          ? [Math.round(255 * k), Math.round(186 * k), Math.round(96 * k)]
          : [Math.round(255 * k), Math.round(206 * k), Math.round(134 * k)];
        fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, paneRgb, { emissive: em });
        fillRect(buf, wx + Math.floor(ww / 2), wy, 2, wh, barRgb, { emissive: [0, 0, 0] });
        fillRect(buf, wx, wy + Math.floor(wh / 2), ww, 2, barRgb, { emissive: [0, 0, 0] });
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, `${salt}_n`, 12, 0.04, 14, 16);
  applyVerticalFacadeAo(buf, 0.66, 0.84);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: isAncientGrey ? 14 : 16,
    tileFloors: rows,
    normalStrength: 3.1,
    normalScale: 0.85,
    aoIntensity: 0.86,
    emissiveColor: isAncientGrey ? '#ffba66' : '#ffd088',
  });
}

function buildAncientVermilionWood(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const rows = 2;
  const cw = S / cols;
  const ch = S / rows;

  // Deep imperial vermilion lacquer base
  fillRect(buf, 0, 0, S, S, [156, 46, 38], { height: 0.72, rough: 142, metal: 18, ao: 242 });

  for (let row = 0; row < rows; row++) {
    const y0 = row * ch;
    // Imperial green-blue-gold Dougong painted eaves frieze (青绿彩画斗拱带) at top of each story!
    const friezeY = y0 + ch - 16;
    fillRect(buf, 0, friezeY, S, 16, [44, 96, 88], { height: 0.88, rough: 155, metal: 35, ao: 195 });
    fillRect(buf, 0, friezeY + 12, S, 4, [42, 68, 114], { height: 0.94, rough: 140, metal: 50, ao: 165 });
    fillRect(buf, 0, friezeY, S, 2, [216, 174, 82], { height: 0.96, rough: 96, metal: 165, ao: 235 });

    // White marble foundation dado rail at bottom of each story
    fillRect(buf, 0, y0, S, 9, [224, 218, 206], { height: 0.86, rough: 198, metal: 8, ao: 215 });

    for (let col = 0; col < cols; col++) {
      const x0 = col * cw;
      // Painted bracket ornaments inside frieze
      fillRect(buf, x0 + 6, friezeY + 4, 8, 6, [218, 176, 84], {
        height: 0.96,
        rough: 98,
        metal: 155,
      });
      fillRect(buf, x0 + 22, friezeY + 4, 8, 6, [186, 62, 46], {
        height: 0.95,
        rough: 140,
      });

      // Heavy cylindrical vermilion timber column
      fillRect(buf, x0, y0 + 9, 6, ch - 25, [168, 42, 34], {
        height: 0.96,
        rough: 122,
        metal: 22,
        ao: 245,
      });
      // Column shadow groove
      fillRect(buf, x0 + 6, y0 + 9, 2, ch - 25, [112, 30, 26], {
        height: 0.52,
        aoMul: 0.65,
      });

      // Lattice palace door / window bay
      const wx = x0 + 10;
      const ww = cw - 14;
      const wy = y0 + 14;
      const wh = ch - 34;

      fillRect(buf, wx, wy, ww, wh, [186, 152, 108], {
        height: 0.25,
        rough: 155,
        metal: 15,
        ao: 190,
      });
      // Gilded palace lattice mullions
      for (let gx = wx; gx <= wx + ww; gx += 6) {
        fillRect(buf, gx, wy, 2, wh, [152, 44, 34], { height: 0.68, rough: 130 });
      }
      for (let gy = wy; gy <= wy + wh; gy += 8) {
        fillRect(buf, wx, gy, ww, 2, [152, 44, 34], { height: 0.68, rough: 130 });
      }

      const lit = detRand(seed, 'avw_l', col, row);
      if (lit > 0.22) {
        const k = 0.68 + detRand(seed, 'avw_i', col, row) * 0.3;
        fillRect(buf, wx + 2, wy + 2, ww - 4, wh - 4, [186, 152, 108], {
          emissive: [Math.round(255 * k), Math.round(192 * k), Math.round(92 * k)],
        });
        for (let gx = wx; gx <= wx + ww; gx += 6) {
          fillRect(buf, gx, wy, 2, wh, [152, 44, 34], { emissive: [0, 0, 0] });
        }
      }
    }
  }

  addSurfaceMicroNoise(buf, seed, 'avw_n', 10, 0.03, 14, 14);
  applyVerticalFacadeAo(buf, 0.72, 0.8);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 16,
    tileFloors: 2,
    normalStrength: 2.8,
    normalScale: 0.8,
    aoIntensity: 0.85,
    emissiveColor: '#ffba58',
  });
}

function buildFortressStone(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);

  // Heavy weathered mortar joints
  fillRect(buf, 0, 0, S, S, [84, 86, 90], { height: 0.35, rough: 238, metal: 6, ao: 175 });

  // Large fortified grey-blue stone & ancient wall brick ashlar courses
  const rows = 10;
  const bh = S / rows;
  const cols = 5;
  const bw = S / cols;

  for (let r = 0; r < rows; r++) {
    const y0 = r * bh;
    const stagger = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * bw + stagger;
      const rnd = detRand(seed, 'fs_blk', c, r);
      const tone = Math.round(126 + (rnd - 0.5) * 28);
      fillRect(buf, x0 + 1.5, y0 + 1.5, bw - 3, bh - 3, [tone, tone + 2, tone + 5], {
        height: 0.74 + rnd * 0.18,
        rough: 210 + Math.round(rnd * 28),
        metal: 8,
        ao: 228 + Math.round(rnd * 26),
      });
      // Subtle top stone highlight bevel
      fillRect(buf, x0 + 1.5, y0 + bh - 3, bw - 3, 1.5, [tone + 14, tone + 15, tone + 17], {
        height: 0.9,
      });
    }
  }

  addSurfaceMicroNoise(buf, seed, 'fs_n', 18, 0.08, 20, 12);
  applyVerticalFacadeAo(buf, 0.56, 0.86);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 12,
    tileFloors: 3,
    normalStrength: 3.4,
    normalScale: 0.9,
    aoIntensity: 0.88,
    emissiveColor: '#ffbe66',
  });
}

// ---------------------------------------------------------------------------
// 10 Architectural Surface Sets (128x128 crisp tiles w/ Sobel Normal + ORM)
// ---------------------------------------------------------------------------

function buildMasonrySurface(
  seed: number,
  salt: string,
  baseRgb: [number, number, number],
  rows: number,
  cols: number,
  waterlineDarken: boolean,
): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  fillRect(buf, 0, 0, S, S, [baseRgb[0] - 32, baseRgb[1] - 32, baseRgb[2] - 30], {
    height: 0.35,
    rough: 235,
    metal: 6,
    ao: 180,
  });

  const bh = S / rows;
  const bw = S / cols;
  for (let r = 0; r < rows; r++) {
    const stagger = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const rnd = detRand(seed, salt, c, r);
      const d = Math.round((rnd - 0.5) * 24);
      fillRect(
        buf,
        c * bw + stagger + 1.5,
        r * bh + 1.5,
        bw - 3,
        bh - 3,
        [
          clamp(baseRgb[0] + d, 20, 245),
          clamp(baseRgb[1] + d, 20, 245),
          clamp(baseRgb[2] + d, 20, 245),
        ],
        {
          height: 0.72 + rnd * 0.2,
          rough: 205 + Math.round(rnd * 30),
          metal: 8,
          ao: 228 + Math.round(rnd * 24),
        },
      );
    }
  }

  addSurfaceMicroNoise(buf, seed, `${salt}_n`, 16, 0.08, 18, 10);
  if (waterlineDarken) {
    applyVerticalFacadeAo(buf, 0.52, 0.94);
  }
  return finalizeSurfaceSet(buf, { normalStrength: 3.2, normalScale: 0.85, aoIntensity: 0.82 });
}

function buildRoofTileSurface(
  seed: number,
  salt: string,
  baseRgb: [number, number, number],
  glazed: boolean,
): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  // 8 wide continuous vertical cylindrical 筒瓦/板瓦 barrel flutes per repeat (zero moire!)
  const tileW = 16;
  const tileH = 18;

  for (let y = 0; y < S; y++) {
    const rowIdx = Math.floor(y / tileH);
    const localY = (y % tileH) / tileH;
    const isEaveDripRow = y < 10; // Traditional 瓦当/滴水 eave-drip trim along bottom edge (V ≈ 0)

    for (let x = 0; x < S; x++) {
      const colIdx = Math.floor(x / tileW);
      const localX = (x % tileW) / tileW;

      // Smooth continuous cylindrical 筒瓦/板瓦 barrel tile rib profile (no stagger!)
      const barrel = Math.sin(localX * Math.PI);
      const rib = barrel * barrel;
      const overlapDrop = localY < 0.14 ? 0.42 : 1.0;
      const rnd = detRand(seed, salt, colIdx, rowIdx);
      const eaveBoost = isEaveDripRow ? (barrel > 0.4 ? 1.12 : 0.78) : 1.0;
      const shade =
        (0.76 + rib * 0.34) * (localY < 0.14 ? 0.76 : 0.92 + localY * 0.1) * eaveBoost;
      const delta = (rnd - 0.5) * 14;

      const idx = y * S + x;
      const p4 = idx * 4;
      buf.albedo[p4] = clamp(Math.round(baseRgb[0] * shade + delta), 18, 250);
      buf.albedo[p4 + 1] = clamp(Math.round(baseRgb[1] * shade + delta), 18, 250);
      buf.albedo[p4 + 2] = clamp(Math.round(baseRgb[2] * shade + delta), 18, 250);
      buf.albedo[p4 + 3] = 255;

      buf.height[idx] = clamp((0.2 + rib * 0.75) * overlapDrop, 0, 1);
      buf.roughness[idx] = glazed
        ? clamp(Math.round(86 + (1 - rib) * 42 + rnd * 14), 68, 148)
        : clamp(Math.round(186 + (1 - rib) * 38 + rnd * 16), 152, 240);
      buf.metalness[idx] = glazed ? 44 : 12;
      buf.ao[idx] = clamp(
        Math.round((150 + rib * 102) * (localY < 0.16 ? 0.78 : 1) * (isEaveDripRow ? 0.9 : 1)),
        96,
        255,
      );
    }
  }

  return finalizeSurfaceSet(buf, {
    normalStrength: 2.6,
    normalScale: 0.72,
    aoIntensity: 0.82,
  });
}

/** Sleek cast-in-place architectural poured concrete for modern viaducts, ramps & retaining walls. */
function buildPouredConcreteSurface(seed: number): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  fillRect(buf, 0, 0, S, S, [206, 210, 215], { height: 0.72, rough: 204, metal: 10, ao: 246 });

  // Clean large-format precast formwork panel grid (2 rows x 2 cols) with subtle hairline joints
  const panelW = S / 2;
  const panelH = S / 2;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const rnd = detRand(seed, 'pcc', c, r);
      const tone = Math.round(205 + (rnd - 0.5) * 10);
      const x0 = c * panelW;
      const y0 = r * panelH;
      fillRect(buf, x0 + 1, y0 + 1, panelW - 2, panelH - 2, [tone, tone + 2, tone + 5], {
        height: 0.76,
        rough: 200 + Math.round(rnd * 16),
        metal: 10,
        ao: 246,
      });
      // Subtle hairline formwork seams
      fillRect(buf, x0, y0, panelW, 1, [168, 172, 178], { height: 0.48, ao: 206 });
      fillRect(buf, x0, y0, 1, panelH, [168, 172, 178], { height: 0.48, ao: 206 });
      // Architectural formwork tie-rod dimples (2 per panel)
      fillRect(buf, x0 + 16, y0 + panelH * 0.5 - 1, 2, 2, [156, 160, 166], { height: 0.42, ao: 196 });
      fillRect(buf, x0 + panelW - 18, y0 + panelH * 0.5 - 1, 2, 2, [156, 160, 166], { height: 0.42, ao: 196 });
    }
  }

  addSurfaceMicroNoise(buf, seed, 'pcc_n', 10, 0.04, 14, 16);
  applyVerticalFacadeAo(buf, 0.8, 0.95);
  return finalizeSurfaceSet(buf, { normalStrength: 1.5, normalScale: 0.42, aoIntensity: 0.55 });
}

/** Carved Hanbaiyu white marble (汉白玉须弥座与石拱桥石材) with relief waist & balustrade AO. */
function buildMarbleCarvedSurface(seed: number): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  fillRect(buf, 0, 0, S, S, [232, 227, 217], { height: 0.78, rough: 176, metal: 10, ao: 248 });

  // Coursed marble panels with recessed relief lotus/cloud cartouche molding
  const rows = 4;
  const cols = 4;
  const bh = S / rows;
  const bw = S / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * bw;
      const y0 = r * bh;
      const rnd = detRand(seed, 'mrb', c, r);
      const tone = Math.round(230 + (rnd - 0.5) * 14);
      fillRect(buf, x0 + 1, y0 + 1, bw - 2, bh - 2, [tone, tone - 4, tone - 11], {
        height: 0.84,
        rough: 168 + Math.round(rnd * 22),
        ao: 244,
      });
      // Recessed carved inner panel frame (束腰/勾栏栏板浮雕框)
      fillRect(buf, x0 + 5, y0 + 6, bw - 10, bh - 12, [tone - 18, tone - 22, tone - 28], {
        height: 0.52,
        rough: 194,
        ao: 186,
      });
      fillRect(buf, x0 + 7, y0 + 8, bw - 14, bh - 16, [tone - 4, tone - 7, tone - 13], {
        height: 0.72,
        rough: 178,
        ao: 232,
      });
    }
  }
  addSurfaceMicroNoise(buf, seed, 'mrb_n', 10, 0.04, 14, 14);
  applyVerticalFacadeAo(buf, 0.68, 0.92);
  return finalizeSurfaceSet(buf, { normalStrength: 3.0, normalScale: 0.82, aoIntensity: 0.84 });
}

/** Traditional Six-Panel Carved Lattice Doors (`六抹隔扇门窗`) with warm rice-paper glow. */
function buildAncientLatticeDoor(seed: number): ProceduralPbrSet {
  const S = 160;
  const buf = createBuffers(S);
  const cols = 4;
  const cw = S / cols;

  // Vermilion lacquered wood door surround
  fillRect(buf, 0, 0, S, S, [148, 42, 34], { height: 0.82, rough: 145, metal: 18, ao: 242 });

  // Lower solid carved wood kick-panel (裙板) 0..38% height
  fillRect(buf, 0, 0, S, Math.round(S * 0.36), [132, 38, 30], {
    height: 0.86,
    rough: 152,
    ao: 215,
  });

  for (let c = 0; c < cols; c++) {
    const x0 = c * cw;
    // Stile divider
    fillRect(buf, x0, 0, 4, S, [120, 32, 26], { height: 0.96, rough: 132, ao: 235 });
    // Upper rice-paper lattice mullion window (格心)
    const wx = x0 + 6;
    const ww = cw - 10;
    const wy = Math.round(S * 0.4);
    const wh = Math.round(S * 0.52);

    fillRect(buf, wx, wy, ww, wh, [224, 206, 170], {
      height: 0.25,
      rough: 185,
      metal: 6,
      ao: 205,
    });

    const lit = detRand(seed, 'ald_l', c, 0);
    if (lit > 0.15) {
      const k = 0.72 + detRand(seed, 'ald_i', c, 1) * 0.26;
      fillRect(buf, wx + 1, wy + 1, ww - 2, wh - 2, [224, 206, 170], {
        emissive: [Math.round(255 * k), Math.round(196 * k), Math.round(104 * k)],
      });
    }

    // Fine traditional wooden lattice grid (步步锦/冰裂格心)
    for (let gx = wx; gx <= wx + ww; gx += 6) {
      fillRect(buf, gx, wy, 2, wh, [136, 40, 32], { height: 0.78, emissive: [0, 0, 0] });
    }
    for (let gy = wy; gy <= wy + wh; gy += 8) {
      fillRect(buf, wx, gy, ww, 2, [136, 40, 32], { height: 0.78, emissive: [0, 0, 0] });
    }
  }

  applyVerticalFacadeAo(buf, 0.7, 0.82);
  return finalizeFacadeSet(buf, {
    tileWidthMeters: 8,
    tileFloors: 1,
    normalStrength: 3.0,
    normalScale: 0.84,
    aoIntensity: 0.85,
    emissiveColor: '#ffbe62',
  });
}

function buildAsphaltSurface(seed: number): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  fillRect(buf, 0, 0, S, S, [212, 216, 222], { height: 0.5, rough: 214, metal: 8, ao: 245 });
  addSurfaceMicroNoise(buf, seed, 'asp', 26, 0.22, 34, 24);
  return finalizeSurfaceSet(buf, { normalStrength: 1.6, normalScale: 0.45, aoIntensity: 0.5 });
}

function buildCobbleSurface(seed: number): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  fillRect(buf, 0, 0, S, S, [118, 112, 102], { height: 0.22, rough: 235, metal: 6, ao: 155 });

  const cw = 16;
  const ch = 12;
  for (let y = 0; y < S; y++) {
    const r = Math.floor(y / ch);
    const ly = (y % ch) / ch;
    const stag = (r % 2) * (cw * 0.5);
    for (let x = 0; x < S; x++) {
      const sx = (x + stag) % S;
      const c = Math.floor(sx / cw);
      const lx = (sx % cw) / cw;
      const edgeX = Math.min(lx, 1 - lx);
      const edgeY = Math.min(ly, 1 - ly);
      const dome = clamp(Math.min(edgeX * 5.2, edgeY * 4.5), 0, 1);
      if (dome < 0.16) continue;

      const rnd = detRand(seed, 'cob', c, r);
      const base = Math.round(166 + (rnd - 0.5) * 34);
      const idx = y * S + x;
      const p4 = idx * 4;
      buf.albedo[p4] = clamp(base + 8, 30, 240);
      buf.albedo[p4 + 1] = clamp(base + 3, 30, 240);
      buf.albedo[p4 + 2] = clamp(base - 6, 30, 240);
      buf.height[idx] = 0.25 + Math.sqrt(dome) * 0.7;
      buf.roughness[idx] = Math.round(192 + rnd * 34);
      buf.ao[idx] = Math.round(165 + dome * 90);
    }
  }
  return finalizeSurfaceSet(buf, { normalStrength: 3.4, normalScale: 0.85, aoIntensity: 0.85 });
}

function buildBoardwalkSurface(seed: number): SurfaceTextureSet {
  const S = 128;
  const buf = createBuffers(S);
  const plankW = 16;

  fillRect(buf, 0, 0, S, S, [104, 82, 62], { height: 0.25, rough: 230, metal: 6, ao: 155 });

  for (let x = 0; x < S; x += plankW) {
    const col = x / plankW;
    const rnd = detRand(seed, 'bw_p', col, 0);
    const cr = Math.round(182 + (rnd - 0.5) * 26);
    const cg = Math.round(148 + (rnd - 0.5) * 22);
    const cb = Math.round(112 + (rnd - 0.5) * 18);
    fillRect(buf, x + 1, 0, plankW - 2, S, [cr, cg, cb], {
      height: 0.82,
      rough: 198 + Math.round(rnd * 28),
      metal: 6,
      ao: 242,
    });
    // Cross plank seam
    const seamY = Math.floor(detRand(seed, 'bw_s', col, 1) * S);
    fillRect(buf, x + 1, seamY, plankW - 2, 2, [96, 74, 54], { height: 0.35, ao: 165 });
  }

  addSurfaceMicroNoise(buf, seed, 'bw_n', 14, 0.06, 18, 20);
  return finalizeSurfaceSet(buf, { normalStrength: 2.8, normalScale: 0.72, aoIntensity: 0.78 });
}

// ---------------------------------------------------------------------------
// Singleton Bank Accessor
// ---------------------------------------------------------------------------

let cachedBank: CityTextureBank | null = null;

export function getCityTextureBank(seed = 1337): CityTextureBank {
  if (cachedBank) return cachedBank;

  const facades: Record<FacadeStyle, ProceduralPbrSet> = {
    glass_curtain: buildGlassCurtain(seed + 11, false),
    stone_modern: buildStoneFacade(seed + 23, 'sm', [218, 212, 200], 6, 4, false),
    plaster_timber: buildPlasterTimber(seed + 37),
    brick_courtyard: buildBrickFacade(seed + 53, 'bc', [188, 122, 96], [202, 194, 182], false),
    warm_stucco: buildStoneFacade(seed + 71, 'ws', [236, 224, 206], 4, 3, false),
    civic_stone: buildStoneFacade(seed + 89, 'cs', [228, 223, 212], 4, 3, true),
    coastal_glass: buildGlassCurtain(seed + 107, true),
    coastal_white_concrete: buildCoastalWhiteConcrete(seed + 121),
    ancient_grey_brick: buildBrickFacade(seed + 137, 'agb', [132, 136, 140], [104, 106, 110], true),
    ancient_vermilion_wood: buildAncientVermilionWood(seed + 151),
    fortress_stone: buildFortressStone(seed + 167),
    bronze_curtain: buildBronzeCurtain(seed + 173),
    terracotta_brick: buildTerracottaBrick(seed + 181),
    suzhou_white_plaster: buildSuzhouWhitePlaster(seed + 191),
    warm_limestone: buildWarmLimestone(seed + 197),
    miesian_dark_steel: buildMiesianDarkSteel(seed + 203),
    chicago_terracotta: buildChicagoTerracotta(seed + 207),
    art_deco_limestone: buildArtDecoLimestone(seed + 209),
  };

  const plinth = buildMasonrySurface(seed + 201, 'pl', [136, 134, 128], 8, 4, true);
  const concrete = buildPouredConcreteSurface(seed + 205);
  const roofClay = buildRoofTileSurface(seed + 211, 'rc', [184, 102, 72], false);
  const roofSlate = buildRoofTileSurface(seed + 223, 'rs', [86, 94, 104], false);
  const roofImperialGold = buildRoofTileSurface(seed + 233, 'rg', [214, 166, 62], true);
  const roofGreenGlaze = buildRoofTileSurface(seed + 237, 'rgr', [46, 124, 96], true);
  const marbleCarved = buildMarbleCarvedSurface(seed + 239);
  const ancientLatticeDoor = buildAncientLatticeDoor(seed + 240);
  const asphalt = buildAsphaltSurface(seed + 241);
  const stoneFlag = buildMasonrySurface(seed + 251, 'sf', [168, 170, 172], 4, 4, false);
  const cobble = buildCobbleSurface(seed + 263);
  const boardwalk = buildBoardwalkSurface(seed + 271);
  const plazaStone = buildMasonrySurface(seed + 281, 'pz', [214, 208, 196], 4, 4, false);
  const seawallGranite = buildMasonrySurface(seed + 293, 'sw', [148, 146, 140], 6, 4, true);

  const disposeSurface = (s: SurfaceTextureSet) => {
    s.map.dispose();
    s.normalMap.dispose();
    s.ormMap.dispose();
  };

  const dispose = () => {
    for (const f of Object.values(facades)) {
      f.map.dispose();
      f.normalMap.dispose();
      f.ormMap.dispose();
      f.emissiveMap.dispose();
    }
    disposeSurface(plinth);
    disposeSurface(concrete);
    disposeSurface(roofClay);
    disposeSurface(roofSlate);
    disposeSurface(roofImperialGold);
    disposeSurface(roofGreenGlaze);
    disposeSurface(marbleCarved);
    ancientLatticeDoor.map.dispose();
    ancientLatticeDoor.normalMap.dispose();
    ancientLatticeDoor.ormMap.dispose();
    ancientLatticeDoor.emissiveMap.dispose();
    disposeSurface(asphalt);
    disposeSurface(stoneFlag);
    disposeSurface(cobble);
    disposeSurface(boardwalk);
    disposeSurface(plazaStone);
    disposeSurface(seawallGranite);
    cachedBank = null;
  };

  cachedBank = {
    facades,
    plinth,
    concrete,
    roofClay,
    roofSlate,
    roofImperialGold,
    roofGreenGlaze,
    marbleCarved,
    ancientLatticeDoor,
    asphalt,
    stoneFlag,
    cobble,
    boardwalk,
    plazaStone,
    seawallGranite,
    dispose,
  };
  return cachedBank;
}
