import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface VoxelizedGlbResult {
  geometry: THREE.BufferGeometry;
  voxelCount: number;
  triangleCount: number;
  resolution: number;
}

/**
 * Parses a binary .GLB (or embedded .GLTF) ArrayBuffer using Three.js GLTFLoader.
 */
export function parseGlbArrayBuffer(buffer: ArrayBuffer): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(
      buffer,
      '',
      (gltf) => {
        resolve(gltf.scene);
      },
      (err) => {
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * Normalizes any loaded 3D Group so its bounding box rests cleanly at y = 0,
 * centered horizontally at (0, 0), with total height scaled to targetHeight.
 */
export function normalizeLoadedGlbGroup(
  root: THREE.Group,
  targetHeight = 2.0,
): THREE.Group {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const wrapper = new THREE.Group();
  wrapper.name = root.name || 'ai_3d_model';

  if (box.isEmpty()) {
    wrapper.add(root);
    return wrapper;
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxSpan = Math.max(0.001, size.y, size.x * 0.5, size.z * 0.5);
  const scale = targetHeight / maxSpan;

  root.scale.multiplyScalar(scale);
  root.position.set(
    root.position.x - center.x * scale,
    root.position.y - box.min.y * scale,
    root.position.z - center.z * scale,
  );

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  wrapper.add(root);
  wrapper.updateMatrixWorld(true);
  return wrapper;
}

/**
 * Deeply clones an Object3D along with geometries, materials, and textures so display
 * trees can be mutated/disposed safely without touching the cached source asset.
 */
export function cloneObjectDeep(
  source: THREE.Object3D,
  wireframe?: boolean,
): THREE.Group {
  const cloned = source.clone(true) as THREE.Group;
  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry = obj.geometry.clone();
    const cloneMat = (m: THREE.Material): THREE.Material => {
      const cm = m.clone();
      if (typeof wireframe === 'boolean' && 'wireframe' in cm) {
        (cm as THREE.MeshStandardMaterial).wireframe = wireframe;
      }
      return cm;
    };
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(cloneMat)
      : cloneMat(obj.material);
  });
  return cloned;
}

function resampleTextureToNearestPixel(
  tex: THREE.Texture,
  texSize: number,
): THREE.DataTexture | null {
  const img = tex.image as
    | {
        width?: number;
        height?: number;
        data?: Uint8Array | Uint8ClampedArray;
      }
    | CanvasImageSource
    | undefined;
  if (!img) return null;

  // Handle DataTexture directly without DOM
  if ('data' in img && img.data && typeof img.width === 'number' && typeof img.height === 'number') {
    const srcW = img.width;
    const srcH = img.height;
    const out = new Uint8Array(texSize * texSize * 4);
    for (let y = 0; y < texSize; y++) {
      const sy = Math.min(srcH - 1, Math.floor((y * srcH) / texSize));
      for (let x = 0; x < texSize; x++) {
        const sx = Math.min(srcW - 1, Math.floor((x * srcW) / texSize));
        const si = (sy * srcW + sx) * 4;
        const di = (y * texSize + x) * 4;
        out[di] = img.data[si];
        out[di + 1] = img.data[si + 1];
        out[di + 2] = img.data[si + 2];
        out[di + 3] = img.data[si + 3];
      }
    }
    const dt = new THREE.DataTexture(out, texSize, texSize, THREE.RGBAFormat);
    dt.flipY = tex.flipY;
    dt.wrapS = tex.wrapS;
    dt.wrapT = tex.wrapT;
    dt.magFilter = THREE.NearestFilter;
    dt.minFilter = THREE.NearestFilter;
    dt.generateMipmaps = false;
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }

  // Browser image/canvas/bitmap path
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = texSize;
  canvas.height = texSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img as CanvasImageSource, 0, 0, texSize, texSize);
  const imgData = ctx.getImageData(0, 0, texSize, texSize);
  const out = new Uint8Array(imgData.data.length);
  out.set(imgData.data);
  const dt = new THREE.DataTexture(out, texSize, texSize, THREE.RGBAFormat);
  dt.flipY = tex.flipY;
  dt.wrapS = tex.wrapS;
  dt.wrapT = tex.wrapT;
  dt.magFilter = THREE.NearestFilter;
  dt.minFilter = THREE.NearestFilter;
  dt.generateMipmaps = false;
  dt.colorSpace = THREE.SRGBColorSpace;
  dt.needsUpdate = true;
  return dt;
}

/**
 * Clones a loaded 3D GLB group and stylizes every surface into crisp NearestFilter
 * pixel textures + faceted flat shading for authentic HD-2D aesthetic.
 */
export function createPixelizedGlbClone(
  sourceGroup: THREE.Group,
  texSize: 32 | 64 | 128,
  wireframe = false,
): THREE.Group {
  const cloned = cloneObjectDeep(sourceGroup, wireframe);
  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const stylize = (m: THREE.Material) => {
      if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
        m.flatShading = true;
        if (m.map) {
          const pixTex = resampleTextureToNearestPixel(m.map, texSize);
          if (pixTex) {
            m.map = pixTex;
          } else {
            m.map.magFilter = THREE.NearestFilter;
            m.map.minFilter = THREE.NearestFilter;
            m.map.generateMipmaps = false;
            m.map.needsUpdate = true;
          }
        }
        m.roughness = Math.max(0.65, m.roughness);
        m.needsUpdate = true;
      }
    };
    if (Array.isArray(obj.material)) {
      obj.material.forEach(stylize);
    } else {
      stylize(obj.material);
    }
  });
  return cloned;
}

function sampleTexturePixelLinear(
  tex: THREE.Texture | null | undefined,
  u: number,
  v: number,
  outColor: THREE.Color,
): boolean {
  if (!tex || !tex.image) return false;
  const img = tex.image as {
    width?: number;
    height?: number;
    data?: Uint8Array | Uint8ClampedArray;
  };
  const w = img.width;
  const h = img.height;
  if (!w || !h) return false;

  // Read RGBA pixels from DataTexture or cached canvas pixels
  let data = img.data;
  if (!data && typeof document !== 'undefined') {
    const texAny = tex as THREE.Texture & { _cachedPixelData?: Uint8ClampedArray };
    if (!texAny._cachedPixelData) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(tex.image as CanvasImageSource, 0, 0, w, h);
        texAny._cachedPixelData = ctx.getImageData(0, 0, w, h).data;
      }
    }
    data = texAny._cachedPixelData;
  }
  if (!data) return false;

  const uu = ((u % 1) + 1) % 1;
  const vv = ((v % 1) + 1) % 1;
  const px = Math.min(w - 1, Math.floor(uu * w));
  const py = tex.flipY
    ? Math.min(h - 1, Math.floor((1 - vv) * h))
    : Math.min(h - 1, Math.floor(vv * h));
  const i = (py * w + px) * 4;
  outColor.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
  return true;
}

/**
 * Voxelizes any Three.js Object3D mesh hierarchy into a watertight, face-culled
 * 3D voxel BufferGeometry normalized to y = 0 and height = 2.0.
 */
export function voxelizeObjectToVoxelGeometry(
  sourceGroup: THREE.Group,
  resolution = 48,
): VoxelizedGlbResult {
  const N = Math.max(12, Math.min(64, Math.round(resolution)));
  sourceGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(sourceGroup);

  if (box.isEmpty()) {
    return {
      geometry: new THREE.BufferGeometry(),
      voxelCount: 0,
      triangleCount: 0,
      resolution: N,
    };
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(0.001, size.x, size.y, size.z);
  const step = maxDim / (N - 2);
  const gridMin = new THREE.Vector3(
    center.x - (N * step) * 0.5,
    box.min.y - step * 0.5,
    center.z - (N * step) * 0.5,
  );

  // Sparse voxel grid storing packed linear RGB accumulators
  const voxels = new Map<number, { r: number; g: number; b: number; count: number }>();
  const keyOf = (vx: number, vy: number, vz: number) => (vy * N + vz) * N + vx;

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const pTmp = new THREE.Vector3();
  const uvA = new THREE.Vector2();
  const uvB = new THREE.Vector2();
  const uvC = new THREE.Vector2();
  const cA = new THREE.Color();
  const cB = new THREE.Color();
  const cC = new THREE.Color();
  const triColor = new THREE.Color();

  const recordPoint = (pt: THREE.Vector3, col: THREE.Color) => {
    const vx = Math.max(0, Math.min(N - 1, Math.floor((pt.x - gridMin.x) / step)));
    const vy = Math.max(0, Math.min(N - 1, Math.floor((pt.y - gridMin.y) / step)));
    const vz = Math.max(0, Math.min(N - 1, Math.floor((pt.z - gridMin.z) / step)));
    const k = keyOf(vx, vy, vz);
    const prev = voxels.get(k);
    if (prev) {
      prev.r += col.r;
      prev.g += col.g;
      prev.b += col.b;
      prev.count += 1;
    } else {
      voxels.set(k, { r: col.r, g: col.g, b: col.b, count: 1 });
    }
  };

  sourceGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    if (!(geom instanceof THREE.BufferGeometry)) return;
    const posAttr = geom.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    const uvAttr = geom.getAttribute('uv');
    const colAttr = geom.getAttribute('color');
    const indexAttr = geom.getIndex();
    const mat = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as
      | THREE.MeshStandardMaterial
      | undefined;
    const baseColor = mat?.color ? mat.color.clone() : new THREE.Color(0xcbd5e1);
    const mapTex = mat?.map ?? null;

    const triCount = indexAttr
      ? Math.floor(indexAttr.count / 3)
      : Math.floor(posAttr.count / 3);

    for (let t = 0; t < triCount; t++) {
      const ia = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const ib = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const ic = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

      va.fromBufferAttribute(posAttr, ia).applyMatrix4(obj.matrixWorld);
      vb.fromBufferAttribute(posAttr, ib).applyMatrix4(obj.matrixWorld);
      vc.fromBufferAttribute(posAttr, ic).applyMatrix4(obj.matrixWorld);

      if (uvAttr) {
        uvA.fromBufferAttribute(uvAttr, ia);
        uvB.fromBufferAttribute(uvAttr, ib);
        uvC.fromBufferAttribute(uvAttr, ic);
      }
      if (colAttr) {
        cA.fromBufferAttribute(colAttr, ia);
        cB.fromBufferAttribute(colAttr, ib);
        cC.fromBufferAttribute(colAttr, ic);
      }

      const edgeMax = Math.max(va.distanceTo(vb), vb.distanceTo(vc), vc.distanceTo(va));
      const divs = Math.max(1, Math.min(40, Math.ceil(edgeMax / (step * 0.48))));

      for (let i = 0; i <= divs; i++) {
        for (let j = 0; j <= divs - i; j++) {
          const w1 = i / divs;
          const w2 = j / divs;
          const w0 = 1 - w1 - w2;

          pTmp.set(
            va.x * w0 + vb.x * w1 + vc.x * w2,
            va.y * w0 + vb.y * w1 + vc.y * w2,
            va.z * w0 + vb.z * w1 + vc.z * w2,
          );

          if (colAttr) {
            triColor.setRGB(
              cA.r * w0 + cB.r * w1 + cC.r * w2,
              cA.g * w0 + cB.g * w1 + cC.g * w2,
              cA.b * w0 + cB.b * w1 + cC.b * w2,
            );
          } else if (mapTex && uvAttr) {
            const u = uvA.x * w0 + uvB.x * w1 + uvC.x * w2;
            const v = uvA.y * w0 + uvB.y * w1 + uvC.y * w2;
            if (!sampleTexturePixelLinear(mapTex, u, v, triColor)) {
              triColor.copy(baseColor);
            }
          } else {
            triColor.copy(baseColor);
          }

          recordPoint(pTmp, triColor);
        }
      }
    }
  });

  if (voxels.size === 0) {
    return {
      geometry: new THREE.BufferGeometry(),
      voxelCount: 0,
      triangleCount: 0,
      resolution: N,
    };
  }

  let minVy = N;
  let maxVy = 0;
  let minVx = N;
  let maxVx = 0;
  let minVz = N;
  let maxVz = 0;

  for (const k of voxels.keys()) {
    const vx = k % N;
    const vz = Math.floor(k / N) % N;
    const vy = Math.floor(k / (N * N));
    if (vy < minVy) minVy = vy;
    if (vy > maxVy) maxVy = vy;
    if (vx < minVx) minVx = vx;
    if (vx > maxVx) maxVx = vx;
    if (vz < minVz) minVz = vz;
    if (vz > maxVz) maxVz = vz;
  }

  const vySpan = Math.max(1, maxVy - minVy + 1);
  const outCell = 2.0 / vySpan;
  const cx = (minVx + maxVx + 1) * 0.5;
  const cz = (minVz + maxVz + 1) * 0.5;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const hasVoxel = (vx: number, vy: number, vz: number): boolean => {
    if (vx < 0 || vx >= N || vy < 0 || vy >= N || vz < 0 || vz >= N) return false;
    return voxels.has(keyOf(vx, vy, vz));
  };

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cxp: number,
    cyp: number,
    czp: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
  };

  for (const [k, acc] of voxels.entries()) {
    const vx = k % N;
    const vz = Math.floor(k / N) % N;
    const vy = Math.floor(k / (N * N));

    const r = acc.r / acc.count;
    const g = acc.g / acc.count;
    const b = acc.b / acc.count;

    const x0 = (vx - cx) * outCell;
    const x1 = (vx + 1 - cx) * outCell;
    const y0 = (vy - minVy) * outCell;
    const y1 = (vy + 1 - minVy) * outCell;
    const z0 = (vz - cz) * outCell;
    const z1 = (vz + 1 - cz) * outCell;

    if (!hasVoxel(vx, vy, vz + 1)) {
      pushTri(x0, y0, z1, x1, y0, z1, x1, y1, z1, 0, 0, 1, r, g, b);
      pushTri(x0, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, r, g, b);
    }
    if (!hasVoxel(vx, vy, vz - 1)) {
      pushTri(x1, y0, z0, x0, y0, z0, x0, y1, z0, 0, 0, -1, r, g, b);
      pushTri(x1, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, r, g, b);
    }
    if (!hasVoxel(vx + 1, vy, vz)) {
      pushTri(x1, y0, z1, x1, y0, z0, x1, y1, z0, 1, 0, 0, r, g, b);
      pushTri(x1, y0, z1, x1, y1, z0, x1, y1, z1, 1, 0, 0, r, g, b);
    }
    if (!hasVoxel(vx - 1, vy, vz)) {
      pushTri(x0, y0, z0, x0, y0, z1, x0, y1, z1, -1, 0, 0, r, g, b);
      pushTri(x0, y0, z0, x0, y1, z1, x0, y1, z0, -1, 0, 0, r, g, b);
    }
    if (!hasVoxel(vx, vy + 1, vz)) {
      pushTri(x0, y1, z1, x1, y1, z1, x1, y1, z0, 0, 1, 0, r, g, b);
      pushTri(x0, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, r, g, b);
    }
    if (!hasVoxel(vx, vy - 1, vz)) {
      pushTri(x0, y0, z0, x1, y0, z0, x1, y0, z1, 0, -1, 0, r, g, b);
      pushTri(x0, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, r, g, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    voxelCount: voxels.size,
    triangleCount: Math.floor(positions.length / 9),
    resolution: N,
  };
}
