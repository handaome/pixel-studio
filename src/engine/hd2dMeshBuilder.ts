import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { VoxelDepthProfile } from '../types/project';

export interface VoxelMeshResult {
  geometry: THREE.BufferGeometry;
  voxelCount: number;
  triangleCount: number;
  gridWidth: number;
  gridHeight: number;
}

const ALPHA_THRESHOLD = 24;

/**
 * Computes a 2-pass Manhattan distance transform from transparent / border cells.
 * Transparent pixels get 0; opaque boundary pixels get 1; deeper interior pixels increase.
 */
function computeSilhouetteDistance(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { dist: Uint16Array; maxDist: number } {
  const total = width * height;
  const dist = new Uint16Array(total);
  const INF = 65000;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const a = pixels[idx * 4 + 3];
      if (a < ALPHA_THRESHOLD) {
        dist[idx] = 0;
      } else if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        dist[idx] = 1;
      } else {
        dist[idx] = INF;
      }
    }
  }

  // Forward pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) d = Math.min(d, dist[idx - width] + 1);
      dist[idx] = d;
    }
  }

  // Backward pass
  let maxDist = 0;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const idx = y * width + x;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (x < width - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < height - 1) d = Math.min(d, dist[idx + width] + 1);
      dist[idx] = d;
      if (d > maxDist) maxDist = d;
    }
  }

  return { dist, maxDist };
}

/**
 * Generates a tangent-space normal map from sprite alpha bevels + luminance gradients
 * so HD-2D 3D lights dynamically shade flat 2D pixel sprites.
 */
export function generateSpriteNormalMap(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  strength = 1.5,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const { dist } = computeSilhouetteDistance(pixels, width, height);
  const heightField = new Float32Array(width * height);

  for (let i = 0; i < width * height; i++) {
    const a = pixels[i * 4 + 3];
    if (a < ALPHA_THRESHOLD) {
      heightField[i] = 0;
      continue;
    }
    const r = pixels[i * 4] / 255;
    const g = pixels[i * 4 + 1] / 255;
    const b = pixels[i * 4 + 2] / 255;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const bevel = Math.min(4, dist[i]) / 4;
    heightField[i] = bevel * 0.72 + luma * 0.28;
  }

  const sample = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    return heightField[cy * width + cx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 4;
      if (pixels[p + 3] < ALPHA_THRESHOLD) {
        out[p] = 128;
        out[p + 1] = 128;
        out[p + 2] = 255;
        out[p + 3] = 255;
        continue;
      }

      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const gx = tr + 2 * r + br - (tl + 2 * l + bl);
      const gy = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -gx * strength;
      let ny = gy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      out[p] = Math.round((nx * 0.5 + 0.5) * 255);
      out[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[p + 3] = 255;
    }
  }

  return out;
}

/**
 * Computes symmetric per-pixel half-thickness for voxel relief extrusion.
 * Transparent pixels (< alpha threshold) receive 0.
 */
export function computeSpriteDepthMap(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  profile: VoxelDepthProfile,
  maxDepth: number,
): Float32Array {
  const halfDepth = new Float32Array(width * height);
  const maxHalf = Math.max(0.005, maxDepth * 0.5);
  const { dist, maxDist } = computeSilhouetteDistance(pixels, width, height);
  const normDenom = Math.max(1, maxDist);

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    if (pixels[p + 3] < ALPHA_THRESHOLD) {
      halfDepth[i] = 0;
      continue;
    }
    if (profile === 'flat') {
      halfDepth[i] = maxHalf;
      continue;
    }
    const t = Math.min(1, dist[i] / normDenom);
    if (profile === 'pillow') {
      halfDepth[i] = maxHalf * (0.3 + 0.7 * Math.sqrt(t));
      continue;
    }
    const luma =
      (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
    halfDepth[i] = maxHalf * (0.25 + 0.45 * Math.sqrt(t) + 0.3 * luma);
  }

  return halfDepth;
}

/**
 * Downsamples a high-res sprite cleanly for interactive 3D voxel extrusion when
 * its longest dimension exceeds maxGridSize.
 */
export function downsampleSpriteForVoxels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  maxGridSize: number,
): { pixels: Uint8ClampedArray; width: number; height: number } {
  const maxDim = Math.max(width, height);
  if (maxDim <= maxGridSize || maxGridSize <= 0) {
    return { pixels, width, height };
  }

  const scale = maxGridSize / maxDim;
  const newW = Math.max(1, Math.round(width * scale));
  const newH = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(newW * newH * 4);

  for (let ny = 0; ny < newH; ny++) {
    const sy0 = Math.floor((ny * height) / newH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ny + 1) * height) / newH));
    for (let nx = 0; nx < newW; nx++) {
      const sx0 = Math.floor((nx * width) / newW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((nx + 1) * width) / newW));

      let totalCells = 0;
      let opaqueCells = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aMax = 0;

      const cx = Math.floor((sx0 + sx1) * 0.5);
      const cy = Math.floor((sy0 + sy1) * 0.5);
      const centerIdx = (cy * width + cx) * 4;

      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          totalCells += 1;
          const idx = (sy * width + sx) * 4;
          const a = pixels[idx + 3];
          if (a >= ALPHA_THRESHOLD) {
            opaqueCells += 1;
            rSum += pixels[idx];
            gSum += pixels[idx + 1];
            bSum += pixels[idx + 2];
            if (a > aMax) aMax = a;
          }
        }
      }

      const dst = (ny * newW + nx) * 4;
      if (totalCells === 0 || opaqueCells / totalCells < 0.35) {
        out[dst + 3] = 0;
        continue;
      }

      // Prefer the crisp center pixel if opaque so palettes stay sharp
      if (pixels[centerIdx + 3] >= ALPHA_THRESHOLD) {
        out[dst] = pixels[centerIdx];
        out[dst + 1] = pixels[centerIdx + 1];
        out[dst + 2] = pixels[centerIdx + 2];
        out[dst + 3] = pixels[centerIdx + 3];
      } else {
        out[dst] = Math.round(rSum / opaqueCells);
        out[dst + 1] = Math.round(gSum / opaqueCells);
        out[dst + 2] = Math.round(bSum / opaqueCells);
        out[dst + 3] = aMax;
      }
    }
  }

  return { pixels: out, width: newW, height: newH };
}

/**
 * Builds a watertight, face-culled 3D volumetric voxel/relief BufferGeometry from
 * a 2D RGBA pixel sprite, normalized so feet sit on y = 0 and total height ≈ 2.0.
 */
export function buildVoxelReliefGeometry(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    profile: VoxelDepthProfile;
    maxDepth: number;
    maxGridSize: number;
  },
): VoxelMeshResult {
  const ds = downsampleSpriteForVoxels(pixels, width, height, options.maxGridSize);
  const w = ds.width;
  const h = ds.height;
  const buf = ds.pixels;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (buf[(y * w + x) * 4 + 3] >= ALPHA_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      geometry: new THREE.BufferGeometry(),
      voxelCount: 0,
      triangleCount: 0,
      gridWidth: w,
      gridHeight: h,
    };
  }

  const bboxH = maxY - minY + 1;
  const cellSize = 2.0 / Math.max(1, bboxH);
  const xCenter = (minX + maxX + 1) * 0.5;
  const yBottom = maxY + 1;

  const depthMap = computeSpriteDepthMap(buf, w, h, options.profile, options.maxDepth);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const tmpColor = new THREE.Color();
  let voxelCount = 0;

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
  };

  const depthAt = (x: number, y: number): number => {
    if (x < 0 || x >= w || y < 0 || y >= h) return 0;
    return depthMap[y * w + x];
  };

  for (let y = minY; y <= maxY; y++) {
    const y0 = (yBottom - (y + 1)) * cellSize;
    const y1 = (yBottom - y) * cellSize;

    for (let x = minX; x <= maxX; x++) {
      const idx = y * w + x;
      const hz = depthMap[idx];
      if (hz <= 0) continue;

      voxelCount += 1;
      const p = idx * 4;
      tmpColor.setRGB(buf[p] / 255, buf[p + 1] / 255, buf[p + 2] / 255, THREE.SRGBColorSpace);
      const cr = tmpColor.r;
      const cg = tmpColor.g;
      const cb = tmpColor.b;

      const x0 = (x - xCenter) * cellSize;
      const x1 = (x + 1 - xCenter) * cellSize;

      // Front (+Z)
      pushTri(x0, y0, hz, x1, y0, hz, x1, y1, hz, 0, 0, 1, cr, cg, cb);
      pushTri(x0, y0, hz, x1, y1, hz, x0, y1, hz, 0, 0, 1, cr, cg, cb);

      // Back (-Z)
      pushTri(x1, y0, -hz, x0, y0, -hz, x0, y1, -hz, 0, 0, -1, cr, cg, cb);
      pushTri(x1, y0, -hz, x0, y1, -hz, x1, y1, -hz, 0, 0, -1, cr, cg, cb);

      const emitSpan = (
        side: 'left' | 'right' | 'top' | 'bottom',
        za: number,
        zb: number,
      ) => {
        if (zb - za <= 1e-6) return;
        if (side === 'right') {
          pushTri(x1, y0, zb, x1, y0, za, x1, y1, za, 1, 0, 0, cr, cg, cb);
          pushTri(x1, y0, zb, x1, y1, za, x1, y1, zb, 1, 0, 0, cr, cg, cb);
        } else if (side === 'left') {
          pushTri(x0, y0, za, x0, y0, zb, x0, y1, zb, -1, 0, 0, cr, cg, cb);
          pushTri(x0, y0, za, x0, y1, zb, x0, y1, za, -1, 0, 0, cr, cg, cb);
        } else if (side === 'top') {
          pushTri(x0, y1, zb, x1, y1, zb, x1, y1, za, 0, 1, 0, cr, cg, cb);
          pushTri(x0, y1, zb, x1, y1, za, x0, y1, za, 0, 1, 0, cr, cg, cb);
        } else {
          pushTri(x0, y0, za, x1, y0, za, x1, y0, zb, 0, -1, 0, cr, cg, cb);
          pushTri(x0, y0, za, x1, y0, zb, x0, y0, zb, 0, -1, 0, cr, cg, cb);
        }
      };

      const checkSide = (side: 'left' | 'right' | 'top' | 'bottom', nhz: number) => {
        if (hz <= nhz) return;
        if (nhz <= 0) {
          emitSpan(side, -hz, hz);
        } else {
          emitSpan(side, nhz, hz);
          emitSpan(side, -hz, -nhz);
        }
      };

      checkSide('left', depthAt(x - 1, y));
      checkSide('right', depthAt(x + 1, y));
      checkSide('top', depthAt(x, y - 1));
      checkSide('bottom', depthAt(x, y + 1));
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
    voxelCount,
    triangleCount: Math.floor(positions.length / 9),
    gridWidth: w,
    gridHeight: h,
  };
}

/**
 * Pure-TS Wavefront .OBJ serializer that converts any Three.js Object3D hierarchy
 * into standard OBJ text with transformed positions, normals, and vertex colors.
 */
export function exportObjectToObj(root: THREE.Object3D): string {
  root.updateMatrixWorld(true);
  const lines: string[] = [
    '# PixelForge Studio HD-2D OBJ Export',
    `# Generated at ${new Date().toISOString()}`,
  ];

  let vOffset = 1;
  let vnOffset = 1;
  let meshIdx = 0;

  const posVec = new THREE.Vector3();
  const normVec = new THREE.Vector3();
  const normMatrix = new THREE.Matrix3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    if (!(geom instanceof THREE.BufferGeometry)) return;
    const posAttr = geom.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    meshIdx += 1;
    const name = (obj.name || `mesh_${meshIdx}`).replace(/\s+/g, '_');
    lines.push(`o ${name}`);

    const normAttr = geom.getAttribute('normal');
    const colorAttr = geom.getAttribute('color');
    normMatrix.getNormalMatrix(obj.matrixWorld);

    for (let i = 0; i < posAttr.count; i++) {
      posVec.fromBufferAttribute(posAttr, i).applyMatrix4(obj.matrixWorld);
      if (colorAttr) {
        const r = colorAttr.getX(i).toFixed(4);
        const g = colorAttr.getY(i).toFixed(4);
        const b = colorAttr.getZ(i).toFixed(4);
        lines.push(`v ${posVec.x.toFixed(5)} ${posVec.y.toFixed(5)} ${posVec.z.toFixed(5)} ${r} ${g} ${b}`);
      } else {
        lines.push(`v ${posVec.x.toFixed(5)} ${posVec.y.toFixed(5)} ${posVec.z.toFixed(5)}`);
      }
    }

    const hasNormals = Boolean(normAttr && normAttr.count === posAttr.count);
    if (hasNormals && normAttr) {
      for (let i = 0; i < normAttr.count; i++) {
        normVec.fromBufferAttribute(normAttr, i).applyMatrix3(normMatrix).normalize();
        lines.push(`vn ${normVec.x.toFixed(5)} ${normVec.y.toFixed(5)} ${normVec.z.toFixed(5)}`);
      }
    }

    const indexAttr = geom.getIndex();
    if (indexAttr) {
      for (let i = 0; i + 2 < indexAttr.count; i += 3) {
        const a = indexAttr.getX(i) + vOffset;
        const b = indexAttr.getX(i + 1) + vOffset;
        const c = indexAttr.getX(i + 2) + vOffset;
        if (hasNormals) {
          const na = indexAttr.getX(i) + vnOffset;
          const nb = indexAttr.getX(i + 1) + vnOffset;
          const nc = indexAttr.getX(i + 2) + vnOffset;
          lines.push(`f ${a}//${na} ${b}//${nb} ${c}//${nc}`);
        } else {
          lines.push(`f ${a} ${b} ${c}`);
        }
      }
    } else {
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        const a = i + vOffset;
        const b = i + 1 + vOffset;
        const c = i + 2 + vOffset;
        if (hasNormals) {
          const na = i + vnOffset;
          const nb = i + 1 + vnOffset;
          const nc = i + 2 + vnOffset;
          lines.push(`f ${a}//${na} ${b}//${nb} ${c}//${nc}`);
        } else {
          lines.push(`f ${a} ${b} ${c}`);
        }
      }
    }

    vOffset += posAttr.count;
    if (hasNormals) {
      vnOffset += posAttr.count;
    }
  });

  return lines.join('\n') + '\n';
}

/**
 * Exports any Three.js Object3D hierarchy into a binary .GLB Blob compatible
 * with Unity, Godot, and Blender.
 */
export function exportObjectToGlb(root: THREE.Object3D): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      root,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        } else {
          const json = JSON.stringify(result);
          resolve(new Blob([json], { type: 'model/gltf+json' }));
        }
      },
      (err) => {
        reject(err instanceof Error ? err : new Error(String(err)));
      },
      { binary: true },
    );
  });
}
