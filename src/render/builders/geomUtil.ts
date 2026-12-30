/**
 * Compact Indexed BufferGeometry Accumulator & Normal/UV2 Utilities (100% Pure Three.js).
 *
 * Emits indexed vertices (4 verts + 6 indices per quad) so both GPU memory and GLB file size
 * stay lean, automatically sanitizes normals to unit length, and mirrors `uv` -> `uv2` so
 * Three.js & glTF 2.0 `aoMap` renders crisply across every mesh.
 */
import * as THREE from 'three';

export interface IndexedRange<T> {
  startTri: number;
  endTri: number;
  owner: T;
}

export function sanitizeNormals(geo: THREE.BufferGeometry): void {
  geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  if (!norm) return;
  for (let i = 0; i < norm.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-4) {
      norm.setXYZ(i, 0, 1, 0);
    } else if (Math.abs(len - 1) > 1e-4) {
      norm.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  norm.needsUpdate = true;
}

export function ensureUv2(geo: THREE.BufferGeometry): void {
  const uv = geo.getAttribute('uv');
  if (uv && !geo.getAttribute('uv2')) {
    geo.setAttribute('uv2', uv);
  }
}

export class IndexedMeshBuilder<TOwner = never> {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  ranges: Array<IndexedRange<TOwner>> = [];
  readonly withColor: boolean;
  readonly withUv: boolean;
  readonly explicitNormals: boolean;

  constructor(options?: { withColor?: boolean; withUv?: boolean; explicitNormals?: boolean }) {
    this.withColor = options?.withColor ?? false;
    this.withUv = options?.withUv ?? true;
    this.explicitNormals = options?.explicitNormals ?? false;
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    nx = 0,
    ny = 1,
    nz = 0,
    col?: THREE.Color,
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    if (this.withUv) {
      this.uvs.push(u, v);
    }
    if (this.explicitNormals) {
      this.normals.push(nx, ny, nz);
    }
    if (this.withColor) {
      const r = col ? Math.max(0, Math.min(255, Math.round(col.r * 255))) : 255;
      const g = col ? Math.max(0, Math.min(255, Math.round(col.g * 255))) : 255;
      const b = col ? Math.max(0, Math.min(255, Math.round(col.b * 255))) : 255;
      this.colors.push(r, g, b);
    }
    return idx;
  }

  private computeFaceNormal(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
  ): [number, number, number] {
    const e1x = b[0] - a[0];
    const e1y = b[1] - a[1];
    const e1z = b[2] - a[2];
    const e2x = c[0] - a[0];
    const e2y = c[1] - a[1];
    const e2z = c[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-6) return [0, 1, 0];
    return [nx / len, ny / len, nz / len];
  }

  pushTri(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    ua: readonly [number, number],
    ub: readonly [number, number],
    uc: readonly [number, number],
    col?: THREE.Color,
  ): void {
    const [nx, ny, nz] = this.explicitNormals ? this.computeFaceNormal(a, b, c) : [0, 1, 0];
    const ia = this.addVertex(a[0], a[1], a[2], ua[0], ua[1], nx, ny, nz, col);
    const ib = this.addVertex(b[0], b[1], b[2], ub[0], ub[1], nx, ny, nz, col);
    const ic = this.addVertex(c[0], c[1], c[2], uc[0], uc[1], nx, ny, nz, col);
    this.indices.push(ia, ib, ic);
  }

  pushQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    ua: readonly [number, number],
    ub: readonly [number, number],
    uc: readonly [number, number],
    ud: readonly [number, number],
    col?: THREE.Color,
  ): void {
    const [nx, ny, nz] = this.explicitNormals ? this.computeFaceNormal(a, b, c) : [0, 1, 0];
    const ia = this.addVertex(a[0], a[1], a[2], ua[0], ua[1], nx, ny, nz, col);
    const ib = this.addVertex(b[0], b[1], b[2], ub[0], ub[1], nx, ny, nz, col);
    const ic = this.addVertex(c[0], c[1], c[2], uc[0], uc[1], nx, ny, nz, col);
    const id = this.addVertex(d[0], d[1], d[2], ud[0], ud[1], nx, ny, nz, col);
    this.indices.push(ia, ib, ic, ia, ic, id);
  }

  /** Horizontal quad auto-oriented so face normal always points +Y UP. */
  pushUpwardQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    ua: readonly [number, number],
    ub: readonly [number, number],
    uc: readonly [number, number],
    ud: readonly [number, number],
    col?: THREE.Color,
  ): void {
    const crossY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (crossY >= 0) {
      this.pushQuad(a, b, c, d, ua, ub, uc, ud, col);
    } else {
      this.pushQuad(a, d, c, b, ua, ud, uc, ub, col);
    }
  }

  /** Horizontal triangle auto-oriented so face normal points +Y UP. */
  pushUpwardTri(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    ua: readonly [number, number],
    ub: readonly [number, number],
    uc: readonly [number, number],
    col?: THREE.Color,
  ): void {
    const crossY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (Math.abs(crossY) < 1e-6) return;
    if (crossY > 0) {
      this.pushTri(a, b, c, ua, ub, uc, col);
    } else {
      this.pushTri(a, c, b, ua, uc, ub, col);
    }
  }

  /** Emits a solid rotated box centered at (cx, baseY..baseY+h, cz) with scaled side/top UVs. */
  pushBox(
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    rotY: number,
    col?: THREE.Color,
    uvScale?: { uW?: number; uD?: number; vH?: number; skipBottom?: boolean; skipTop?: boolean; topCapTarget?: IndexedMeshBuilder<TOwner>; topCol?: THREE.Color },
  ): void {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const p = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cos + lz * sin,
      baseY + ly,
      cz - lx * sin + lz * cos,
    ];

    const bFL = p(-hw, 0, hd);
    const bFR = p(hw, 0, hd);
    const bBR = p(hw, 0, -hd);
    const bBL = p(-hw, 0, -hd);
    const tFL = p(-hw, h, hd);
    const tFR = p(hw, h, hd);
    const tBR = p(hw, h, -hd);
    const tBL = p(-hw, h, -hd);

    const uW = uvScale?.uW ?? Math.max(0.5, w / 6);
    const uD = uvScale?.uD ?? Math.max(0.5, d / 6);
    const vH = uvScale?.vH ?? Math.max(0.5, h / 4);

    // 4 vertical side faces
    this.pushQuad(bFL, bFR, tFR, tFL, [0, 0], [uW, 0], [uW, vH], [0, vH], col);
    this.pushQuad(bFR, bBR, tBR, tFR, [0, 0], [uD, 0], [uD, vH], [0, vH], col);
    this.pushQuad(bBR, bBL, tBL, tBR, [0, 0], [uW, 0], [uW, vH], [0, vH], col);
    this.pushQuad(bBL, bFL, tFL, tBL, [0, 0], [uD, 0], [uD, vH], [0, vH], col);

    // Top face (+Y)
    if (!uvScale?.skipTop) {
      const capTarget = uvScale?.topCapTarget ?? this;
      const capCol = uvScale?.topCol ?? col;
      capTarget.pushQuad(
        tFL,
        tFR,
        tBR,
        tBL,
        [0, 0],
        [Math.max(0.5, w / 6), 0],
        [Math.max(0.5, w / 6), Math.max(0.5, d / 6)],
        [0, Math.max(0.5, d / 6)],
        capCol,
      );
    }

    if (!uvScale?.skipBottom) {
      this.pushQuad(bFL, bBL, bBR, bFR, [0, 0], [0, 1], [1, 1], [1, 0], col);
    }
  }

  trackOwner(owner: TOwner, startTri: number): void {
    const endTri = this.triangleCount;
    if (endTri > startTri) {
      this.ranges.push({ startTri, endTri, owner });
    }
  }

  finalize(): THREE.BufferGeometry | null {
    if (this.indices.length === 0 || this.positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    if (this.withUv) {
      const uvAttr = new THREE.Float32BufferAttribute(this.uvs, 2);
      geo.setAttribute('uv', uvAttr);
    }
    if (this.withColor) {
      geo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.colors), 3, true));
    }
    const vertCount = this.positions.length / 3;
    const idxArray =
      vertCount > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices);
    geo.setIndex(new THREE.BufferAttribute(idxArray, 1));

    if (this.explicitNormals) {
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    } else {
      sanitizeNormals(geo);
    }
    geo.computeBoundingSphere();
    return geo;
  }
}

export function transformLocal(
  lx: number,
  ly: number,
  lz: number,
  cx: number,
  baseY: number,
  cz: number,
  cosY: number,
  sinY: number,
): [number, number, number] {
  return [cx + lx * cosY + lz * sinY, baseY + ly, cz - lx * sinY + lz * cosY];
}
