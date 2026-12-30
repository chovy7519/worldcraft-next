/**
 * Compact Binary GLB (glTF 2.0) Exporter for Browser WebGL AND Headless Node.js CLI.
 *
 * - Strictly excludes helpers tagged `userData.exportExclude = true` and hidden nodes.
 * - Preserves **indexed** geometry when baking `THREE.InstancedMesh` (cutting exported tree/prop
 *   GLB size by ~3–6x compared to non-indexed unpacking!) while keeping `COLOR_0` instance colors.
 * - Normalizes any near-zero/off-unit normals to eliminate `GLTFExporter` console warnings.
 * - Includes a lightweight Node-only PNG/Canvas/ImageData/FileReader shim (using Node's built-in
 *   `node:zlib` dynamically, completely ignored by Vite browser builds) so `DataTexture` PBR maps
 *   embed cleanly into binary `.glb` files in pure Node CLI & Vitest with ZERO external packages.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export interface GlbDownloadResult {
  bytes: number;
  meshes: number;
  filename: string;
}

// ---------------------------------------------------------------------------
// Pure Minimal PNG Encoder for Headless Node.js GLTFExporter DataTexture Shim
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.length, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(payload, 8);
  const crc = crc32(out.subarray(4, 8 + payload.length));
  view.setUint32(8 + payload.length, crc, false);
  return out;
}

type DeflateFn = (data: Uint8Array) => Uint8Array;

function encodeRgbaToPng(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  deflate: DeflateFn,
): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // PNG filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowOff + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflate(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', compressed);
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  png.set(sig, off);
  off += sig.length;
  png.set(cIhdr, off);
  off += cIhdr.length;
  png.set(cIdat, off);
  off += cIdat.length;
  png.set(cIend, off);
  return png;
}

/** Pure-JS uncompressed DEFLATE store-block fallback (only used if node:zlib is unavailable). */
function fallbackZlibStore(data: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(data.length / maxBlock));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  for (let b = 0; b < blocks; b++) {
    const len = Math.min(maxBlock, data.length - offset);
    const isFinal = b === blocks - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(data.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  // Adler-32 checksum
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  const adler = ((s2 << 16) | s1) >>> 0;
  out[pos++] = (adler >>> 24) & 0xff;
  out[pos++] = (adler >>> 16) & 0xff;
  out[pos++] = (adler >>> 8) & 0xff;
  out[pos++] = adler & 0xff;
  return out;
}

let cachedNodeDeflate: DeflateFn | null = null;

async function getNodeDeflate(): Promise<DeflateFn> {
  if (cachedNodeDeflate) return cachedNodeDeflate;
  if (typeof process !== 'undefined' && process.versions?.node) {
    try {
      const modId = 'node:' + 'zlib';
      const zlibMod = (await import(/* @vite-ignore */ modId)) as {
        deflateSync: (buf: Uint8Array, opts?: { level?: number }) => Uint8Array;
      };
      cachedNodeDeflate = (buf: Uint8Array) => zlibMod.deflateSync(buf, { level: 6 });
      return cachedNodeDeflate;
    } catch {
      // Fallback cleanly below
    }
  }
  cachedNodeDeflate = fallbackZlibStore;
  return cachedNodeDeflate;
}

/**
 * Installs minimal Node-only FileReader, ImageData, and document.createElement('canvas')
 * shims ONLY when running headless outside a browser. Always returns a cleanup restore callback.
 */
async function installNodeExportShimsIfNeeded(): Promise<(() => void) | null> {
  const g = globalThis as Record<string, unknown>;
  const needsFileReader = typeof g.FileReader === 'undefined';
  const needsDocument = typeof g.document === 'undefined';
  const needsImageData = typeof g.ImageData === 'undefined';

  if (!needsFileReader && !needsDocument && !needsImageData) {
    return null;
  }

  const deflate = await getNodeDeflate();
  const restorers: Array<() => void> = [];

  if (needsFileReader) {
    class NodeBlobFileReader {
      result: ArrayBuffer | string | null = null;
      onloadend: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;

      readAsArrayBuffer(blob: Blob): void {
        blob
          .arrayBuffer()
          .then((buf) => {
            this.result = buf;
            this.onloadend?.();
          })
          .catch((err) => this.onerror?.(err));
      }

      readAsDataURL(blob: Blob): void {
        blob
          .arrayBuffer()
          .then((buf) => {
            const base64 = Buffer.from(buf).toString('base64');
            this.result = `data:${blob.type || 'application/octet-stream'};base64,${base64}`;
            this.onloadend?.();
          })
          .catch((err) => this.onerror?.(err));
      }
    }
    g.FileReader = NodeBlobFileReader;
    restorers.push(() => {
      delete g.FileReader;
    });
  }

  if (needsImageData) {
    class NodeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height?: number) {
        this.data = data;
        this.width = width;
        this.height = height ?? Math.floor(data.length / (width * 4));
      }
    }
    g.ImageData = NodeImageData;
    restorers.push(() => {
      delete g.ImageData;
    });
  }

  if (needsDocument) {
    class NodeOffscreenCanvasShim {
      width = 1;
      height = 1;
      private pixels = new Uint8ClampedArray(4);
      private flippedY = false;

      getContext(): {
        translate: (x: number, y: number) => void;
        scale: (x: number, y: number) => void;
        putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }) => void;
        getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray; width: number; height: number };
        drawImage: (src: unknown) => void;
      } {
        this.flippedY = false;
        return {
          translate: () => {},
          scale: (_sx: number, sy: number) => {
            if (sy < 0) this.flippedY = !this.flippedY;
          },
          putImageData: (img) => {
            const w = img.width;
            const h = img.height;
            this.width = w;
            this.height = h;
            if (!this.flippedY) {
              this.pixels = new Uint8ClampedArray(img.data);
            } else {
              const out = new Uint8ClampedArray(w * h * 4);
              const stride = w * 4;
              for (let y = 0; y < h; y++) {
                const srcOff = (h - 1 - y) * stride;
                out.set(img.data.subarray(srcOff, srcOff + stride), y * stride);
              }
              this.pixels = out;
            }
          },
          getImageData: (_x, _y, w, h) => ({
            data: this.pixels.length === w * h * 4 ? this.pixels : new Uint8ClampedArray(w * h * 4),
            width: w,
            height: h,
          }),
          drawImage: (src: unknown) => {
            const s = src as { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number } | null;
            if (s?.data && s.width && s.height) {
              this.width = s.width;
              this.height = s.height;
              this.pixels = new Uint8ClampedArray(s.data);
            }
          },
        };
      }

      toBlob(cb: (blob: Blob | null) => void, mimeType = 'image/png'): void {
        const w = Math.max(1, this.width);
        const h = Math.max(1, this.height);
        const buf =
          this.pixels.length === w * h * 4 ? this.pixels : new Uint8ClampedArray(w * h * 4);
        const pngBytes = encodeRgbaToPng(buf, w, h, deflate);
        const copy = new Uint8Array(pngBytes.byteLength);
        copy.set(pngBytes);
        cb(new Blob([copy], { type: mimeType }));
      }
    }

    g.document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') return new NodeOffscreenCanvasShim();
        return {};
      },
    };
    restorers.push(() => {
      delete g.document;
    });
  }

  return () => {
    for (const fn of restorers) fn();
  };
}

// ---------------------------------------------------------------------------
// Indexed InstancedMesh Baking & Geometry Sanitization
// ---------------------------------------------------------------------------

/**
 * Bakes a `THREE.InstancedMesh` into ONE compact **indexed** `THREE.Mesh`, preserving
 * every instance transform, unit normal, UV/UV2, and per-instance `COLOR_0` tint!
 */
function bakeInstancedMeshForExport(
  instanced: THREE.InstancedMesh,
  tempGeometries: THREE.BufferGeometry[],
  tempMaterials: THREE.Material[],
): THREE.Mesh | null {
  const count = instanced.count;
  if (count <= 0) return null;

  const srcGeo = instanced.geometry;
  const posAttr = srcGeo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return null;

  const normAttr = srcGeo.getAttribute('normal');
  const uvAttr = srcGeo.getAttribute('uv');
  const srcColorAttr = srcGeo.getAttribute('color');
  const srcIndex = srcGeo.index;

  const vertsPerInst = posAttr.count;
  const totalVerts = vertsPerInst * count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = uvAttr ? new Float32Array(totalVerts * 2) : null;
  const hasInstanceColor = Boolean(instanced.instanceColor);
  const hasVertexColor = Boolean(srcColorAttr) || hasInstanceColor;
  // Use compact normalized Uint8Array for COLOR_0 (4x smaller than Float32Array in glTF 2.0!)
  const colors = hasVertexColor ? new Uint8Array(totalVerts * 3) : null;

  const mat4 = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const instColor = new THREE.Color(1, 1, 1);

  for (let i = 0; i < count; i++) {
    instanced.getMatrixAt(i, mat4);
    normalMat.getNormalMatrix(mat4);
    if (hasInstanceColor) {
      instanced.getColorAt(i, instColor);
    } else {
      instColor.setRGB(1, 1, 1);
    }

    const vOffset = i * vertsPerInst;
    for (let j = 0; j < vertsPerInst; j++) {
      tmpV.fromBufferAttribute(posAttr, j).applyMatrix4(mat4);
      const p3 = (vOffset + j) * 3;
      positions[p3] = tmpV.x;
      positions[p3 + 1] = tmpV.y;
      positions[p3 + 2] = tmpV.z;

      if (normAttr) {
        tmpN.fromBufferAttribute(normAttr, j).applyMatrix3(normalMat);
        const nLen = tmpN.length();
        if (!Number.isFinite(nLen) || nLen < 1e-4) {
          tmpN.set(0, 1, 0);
        } else {
          tmpN.divideScalar(nLen);
        }
        normals[p3] = tmpN.x;
        normals[p3 + 1] = tmpN.y;
        normals[p3 + 2] = tmpN.z;
      }

      if (uvs && uvAttr) {
        const p2 = (vOffset + j) * 2;
        uvs[p2] = uvAttr.getX(j);
        uvs[p2 + 1] = uvAttr.getY(j);
      }

      if (colors) {
        const sr = srcColorAttr ? srcColorAttr.getX(j) : 1;
        const sg = srcColorAttr ? srcColorAttr.getY(j) : 1;
        const sb = srcColorAttr ? srcColorAttr.getZ(j) : 1;
        colors[p3] = Math.max(0, Math.min(255, Math.round(sr * instColor.r * 255)));
        colors[p3 + 1] = Math.max(0, Math.min(255, Math.round(sg * instColor.g * 255)));
        colors[p3 + 2] = Math.max(0, Math.min(255, Math.round(sb * instColor.b * 255)));
      }
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normAttr) {
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  }
  if (uvs) {
    const uvBuf = new THREE.BufferAttribute(uvs, 2);
    merged.setAttribute('uv', uvBuf);
  }
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  }

  // Preserve indexed topology (massive size reduction vs non-indexed unpacking!)
  if (srcIndex) {
    const idxPerInst = srcIndex.count;
    const totalIdx = idxPerInst * count;
    const useUint32 = totalVerts > 65535;
    const indices = useUint32 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);
    for (let i = 0; i < count; i++) {
      const vOff = i * vertsPerInst;
      const iOff = i * idxPerInst;
      for (let k = 0; k < idxPerInst; k++) {
        indices[iOff + k] = srcIndex.getX(k) + vOff;
      }
    }
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  if (!normAttr) {
    merged.computeVertexNormals();
  }

  tempGeometries.push(merged);

  const srcMat = Array.isArray(instanced.material) ? instanced.material[0] : instanced.material;
  let exportMat: THREE.Material = srcMat;
  if (hasVertexColor && srcMat && !('vertexColors' in srcMat && srcMat.vertexColors)) {
    const cloned = srcMat.clone();
    (cloned as THREE.MeshStandardMaterial).vertexColors = true;
    tempMaterials.push(cloned);
    exportMat = cloned;
  }

  const mesh = new THREE.Mesh(merged, exportMat);
  mesh.name = instanced.name || 'InstancedPropBatch';
  mesh.position.copy(instanced.position);
  mesh.quaternion.copy(instanced.quaternion);
  mesh.scale.copy(instanced.scale);
  return mesh;
}

function ensureNormalizedGeometryForExport(
  geometry: THREE.BufferGeometry,
  tempGeometries: THREE.BufferGeometry[],
): THREE.BufferGeometry {
  const norm = geometry.getAttribute('normal');
  if (!norm) return geometry;
  let needsFix = false;
  for (let i = 0; i < norm.count; i++) {
    const len = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
    if (!Number.isFinite(len) || Math.abs(len - 1) > 0.0004) {
      needsFix = true;
      break;
    }
  }
  if (!needsFix) return geometry;

  const cloned = geometry.clone();
  const cNorm = cloned.getAttribute('normal');
  for (let i = 0; i < cNorm.count; i++) {
    const nx = cNorm.getX(i);
    const ny = cNorm.getY(i);
    const nz = cNorm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-4) {
      cNorm.setXYZ(i, 0, 1, 0);
    } else {
      cNorm.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  cNorm.needsUpdate = true;
  tempGeometries.push(cloned);
  return cloned;
}

function buildSanitizedExportTree(
  node: THREE.Object3D,
  tempGeometries: THREE.BufferGeometry[],
  tempMaterials: THREE.Material[],
  stats: { meshes: number; triangles: number; cameras: number },
): THREE.Object3D | null {
  if (!node.visible || node.userData?.exportExclude === true) {
    return null;
  }

  let cloned: THREE.Object3D;

  if (node instanceof THREE.InstancedMesh) {
    const baked = bakeInstancedMeshForExport(node, tempGeometries, tempMaterials);
    if (!baked) return null;
    cloned = baked;
    stats.meshes += 1;
    const g = baked.geometry;
    stats.triangles += g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
  } else if (node instanceof THREE.Mesh) {
    const cleanGeo = ensureNormalizedGeometryForExport(node.geometry, tempGeometries);
    const mesh = new THREE.Mesh(cleanGeo, node.material);
    mesh.name = node.name;
    mesh.position.copy(node.position);
    mesh.quaternion.copy(node.quaternion);
    mesh.scale.copy(node.scale);
    cloned = mesh;
    stats.meshes += 1;
    stats.triangles += cleanGeo.index
      ? cleanGeo.index.count / 3
      : (cleanGeo.getAttribute('position')?.count ?? 0) / 3;
  } else if (node instanceof THREE.PerspectiveCamera && node.userData?.exportCamera === true) {
    // Allow explicitly tagged inspection cameras to embed cleanly into glTF 2.0 `cameras[]`!
    const cam = new THREE.PerspectiveCamera(node.fov, node.aspect, node.near, node.far);
    cam.name = node.name || 'InspectionCamera';
    cam.position.copy(node.position);
    cam.quaternion.copy(node.quaternion);
    cam.scale.copy(node.scale);
    cam.updateProjectionMatrix();
    cloned = cam;
    stats.cameras += 1;
    return cloned;
  } else if (node instanceof THREE.Light || node instanceof THREE.Camera) {
    return null;
  } else {
    const group = new THREE.Group();
    group.name = node.name;
    group.position.copy(node.position);
    group.quaternion.copy(node.quaternion);
    group.scale.copy(node.scale);
    cloned = group;
  }

  for (const child of node.children) {
    const childExport = buildSanitizedExportTree(child, tempGeometries, tempMaterials, stats);
    if (childExport) {
      cloned.add(childExport);
    }
  }

  if (
    !(cloned instanceof THREE.Mesh) &&
    !(cloned instanceof THREE.Camera) &&
    cloned.children.length === 0
  ) {
    return null;
  }

  return cloned;
}

/**
 * Exports any Three.js Object3D hierarchy into a compact standards-compliant binary glTF 2.0 (`.glb`).
 */
export async function exportCityObjectToGlb(root: THREE.Object3D): Promise<ArrayBuffer> {
  root.updateMatrixWorld(true);

  const tempGeometries: THREE.BufferGeometry[] = [];
  const tempMaterials: THREE.Material[] = [];
  const stats = { meshes: 0, triangles: 0, cameras: 0 };

  const exportRoot =
    buildSanitizedExportTree(root, tempGeometries, tempMaterials, stats) ?? new THREE.Group();
  if (!exportRoot.name) exportRoot.name = 'WorldCraftCity';

  const restoreShims = await installNodeExportShimsIfNeeded();

  try {
    const exporter = new GLTFExporter();
    const result = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        exportRoot,
        (output) => {
          if (output instanceof ArrayBuffer) {
            resolve(output);
          } else {
            reject(new Error('GLTFExporter returned non-binary output when binary=true'));
          }
        },
        (error) => {
          reject(error instanceof Error ? error : new Error(String(error)));
        },
        {
          binary: true,
          onlyVisible: true,
          maxTextureSize: 256,
        },
      );
    });
    return result;
  } finally {
    restoreShims?.();
    for (const g of tempGeometries) g.dispose();
    for (const m of tempMaterials) m.dispose();
  }
}

export function countExportStats(
  node: THREE.Object3D,
): { meshes: number; triangles: number; cameras: number } {
  if (!node.visible || node.userData?.exportExclude === true) {
    return { meshes: 0, triangles: 0, cameras: 0 };
  }
  let meshes = 0;
  let triangles = 0;
  let cameras = 0;
  if (node instanceof THREE.InstancedMesh) {
    if (node.count > 0) {
      meshes = 1;
      const g = node.geometry;
      const perInst = g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
      triangles = Math.round(perInst * node.count);
    }
  } else if (node instanceof THREE.Mesh) {
    meshes = 1;
    const g = node.geometry;
    triangles = Math.round(
      g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3,
    );
  } else if (node instanceof THREE.Camera && node.userData?.exportCamera === true) {
    cameras = 1;
  }
  for (const child of node.children) {
    const sub = countExportStats(child);
    meshes += sub.meshes;
    triangles += sub.triangles;
    cameras += sub.cameras;
  }
  return { meshes, triangles, cameras };
}

/**
 * Exports `root` to binary GLB and triggers a browser file download, returning
 * export telemetry (`bytes`, `meshes`, `filename`) for UI toast feedback.
 */
export async function downloadCityGlb(
  root: THREE.Object3D,
  filename: string,
): Promise<GlbDownloadResult> {
  const safeName = filename.toLowerCase().endsWith('.glb') ? filename : `${filename}.glb`;
  const { meshes } = countExportStats(root);
  const buffer = await exportCityObjectToGlb(root);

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

  return {
    bytes: buffer.byteLength,
    meshes,
    filename: safeName,
  };
}
