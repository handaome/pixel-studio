import * as THREE from 'three';
import {
  labDistance,
  rgbToLab,
  type LAB,
} from './pixelBuffer';
import type {
  MultiViewSprites,
  SculptCarveMode,
  SculptSurfaceMode,
  SculptSymmetryMode,
} from '../types/project';
import type { CropBounds } from './viewSheet';
import {
  getOpaqueCropBounds,
  resampleRgbaClean,
  DEFAULT_ALPHA_THRESHOLD,
  shiftBufferHorizontal,
  findOptimalMirrorShift,
} from './viewSheet';

export interface MultiViewVoxelResult {
  geometry: THREE.BufferGeometry;
  voxelCount: number;
  triangleCount: number;
  resolution: number;
}

function pruneFloatingVoxelSpecks(
  occupied: Uint8Array,
  N: number,
  minY: number,
  maxY: number,
): void {
  const total = N * N * N;
  const visited = new Uint8Array(total);
  const compIds = new Int32Array(total);
  const compSizes: number[] = [];
  const queue = new Int32Array(total);
  const occIdx = (x: number, y: number, z: number) => (y * N + z) * N + x;

  let currentId = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const start = occIdx(x, y, z);
        if (occupied[start] !== 1 || visited[start]) continue;

        currentId += 1;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        visited[start] = 1;
        compIds[start] = currentId;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % N;
          const cz = Math.floor(cur / N) % N;
          const cy = Math.floor(cur / (N * N));

          const tryPush = (nx: number, ny: number, nz: number) => {
            if (nx < 0 || nx >= N || ny < minY || ny > maxY || nz < 0 || nz >= N) return;
            const ni = occIdx(nx, ny, nz);
            if (occupied[ni] === 1 && !visited[ni]) {
              visited[ni] = 1;
              compIds[ni] = currentId;
              queue[tail++] = ni;
            }
          };

          tryPush(cx + 1, cy, cz);
          tryPush(cx - 1, cy, cz);
          tryPush(cx, cy + 1, cz);
          tryPush(cx, cy - 1, cz);
          tryPush(cx, cy, cz + 1);
          tryPush(cx, cy, cz - 1);
        }
        compSizes.push(tail);
      }
    }
  }

  if (compSizes.length <= 1) return;
  let largest = 0;
  for (const s of compSizes) {
    if (s > largest) largest = s;
  }
  const minKeep = Math.max(8, Math.floor(largest * 0.015));

  for (let i = 0; i < total; i++) {
    const cid = compIds[i];
    if (cid > 0 && compSizes[cid - 1] < minKeep) {
      occupied[i] = 0;
    }
  }
}

function buildTaubinSmoothedGeometry(
  rawPositions: number[],
  rawColors: number[],
  N: number,
  cell: number,
  centerXZ: number,
  yBottom: number,
  minYWorld: number,
): THREE.BufferGeometry {
  const gridSpan = N + 1;
  const lookup = new Int32Array(gridSpan * gridSpan * gridSpan).fill(-1);
  const vertPositions: number[] = [];
  const vertColorSums: number[] = [];
  const vertColorCounts: number[] = [];
  const indices = new Uint32Array(Math.floor(rawPositions.length / 3));

  let uniqueCount = 0;
  const vCount = Math.floor(rawPositions.length / 3);

  for (let i = 0; i < vCount; i++) {
    const px = rawPositions[i * 3];
    const py = rawPositions[i * 3 + 1];
    const pz = rawPositions[i * 3 + 2];
    const r = rawColors[i * 3];
    const g = rawColors[i * 3 + 1];
    const b = rawColors[i * 3 + 2];

    const ix = Math.max(0, Math.min(N, Math.round(px / cell + centerXZ)));
    const iy = Math.max(0, Math.min(N, Math.round(yBottom - py / cell)));
    const iz = Math.max(0, Math.min(N, Math.round(pz / cell + centerXZ)));
    const key = (iy * gridSpan + iz) * gridSpan + ix;

    let vid = lookup[key];
    if (vid === -1) {
      vid = uniqueCount++;
      lookup[key] = vid;
      vertPositions.push(px, py, pz);
      vertColorSums.push(r, g, b);
      vertColorCounts.push(1);
    } else {
      vertColorSums[vid * 3] += r;
      vertColorSums[vid * 3 + 1] += g;
      vertColorSums[vid * 3 + 2] += b;
      vertColorCounts[vid] += 1;
    }
    indices[i] = vid;
  }

  const posArr = new Float32Array(vertPositions);
  const colArr = new Float32Array(uniqueCount * 3);
  for (let i = 0; i < uniqueCount; i++) {
    const cnt = vertColorCounts[i] || 1;
    colArr[i * 3] = vertColorSums[i * 3] / cnt;
    colArr[i * 3 + 1] = vertColorSums[i * 3 + 1] / cnt;
    colArr[i * 3 + 2] = vertColorSums[i * 3 + 2] / cnt;
  }

  const adj: number[][] = Array.from({ length: uniqueCount }, () => []);
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    if (!adj[a].includes(b)) adj[a].push(b);
    if (!adj[b].includes(a)) adj[b].push(a);
  };
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  const tmpPos = new Float32Array(posArr.length);
  const smoothPass = (factor: number) => {
    for (let i = 0; i < uniqueCount; i++) {
      const nbs = adj[i];
      if (nbs.length === 0) {
        tmpPos[i * 3] = posArr[i * 3];
        tmpPos[i * 3 + 1] = posArr[i * 3 + 1];
        tmpPos[i * 3 + 2] = posArr[i * 3 + 2];
        continue;
      }
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j] * 3;
        ax += posArr[nb];
        ay += posArr[nb + 1];
        az += posArr[nb + 2];
      }
      const inv = 1 / nbs.length;
      const vx = posArr[i * 3];
      const vy = posArr[i * 3 + 1];
      const vz = posArr[i * 3 + 2];
      tmpPos[i * 3] = vx + factor * (ax * inv - vx);
      // Pin ground contact vertices vertically and prevent top inflation overshoot above 2.0
      if (vy <= minYWorld + cell * 0.5) {
        tmpPos[i * 3 + 1] = vy;
      } else {
        tmpPos[i * 3 + 1] = Math.min(2.0, Math.max(minYWorld, vy + factor * (ay * inv - vy)));
      }
      tmpPos[i * 3 + 2] = vz + factor * (az * inv - vz);
    }
    posArr.set(tmpPos);
  };

  for (let iter = 0; iter < 4; iter++) {
    smoothPass(0.45);
    smoothPass(-0.48);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function computeMorphOpeningZ(
  env: Int16Array,
  minY: number,
  maxY: number,
  radius: number,
  isFront: boolean,
): Int16Array {
  const N = env.length;
  const eroded = new Int16Array(N).fill(-1);
  const opened = new Int16Array(N).fill(-1);

  // Step 1: 1D erosion across valid rows (bumps shorter than 2*radius + 1 collapse to baseline)
  for (let y = minY; y <= maxY; y++) {
    let acc = isFront ? 99999 : -99999;
    let found = false;
    const lo = Math.max(minY, y - radius);
    const hi = Math.min(maxY, y + radius);
    for (let ry = lo; ry <= hi; ry++) {
      const v = env[ry];
      if (v < 0) continue;
      found = true;
      if (isFront ? v < acc : v > acc) acc = v;
    }
    eroded[y] = found ? acc : env[y];
  }

  // Step 2: 1D dilation across valid rows restores wide continuous surfaces (e.g. roof eaves)
  for (let y = minY; y <= maxY; y++) {
    let acc = isFront ? -99999 : 99999;
    let found = false;
    const lo = Math.max(minY, y - radius);
    const hi = Math.min(maxY, y + radius);
    for (let ry = lo; ry <= hi; ry++) {
      const v = eroded[ry];
      if (v < 0) continue;
      found = true;
      if (isFront ? v > acc : v < acc) acc = v;
    }
    opened[y] = found ? acc : env[y];
  }

  return opened;
}

/**
 * Prevents small protruding features (e.g. front lanterns, porch brackets, center steps)
 * from extruding an entire horizontal band across the wall in visual hull carving.
 */
function carveLocalProtrusions(
  occupied: Uint8Array,
  N: number,
  minY: number,
  maxY: number,
  alphaThresh: number,
  front: Uint8ClampedArray,
  back: Uint8ClampedArray,
  right: Uint8ClampedArray,
  left: Uint8ClampedArray,
  frontDepth: Uint8ClampedArray | null,
  strength: number,
): void {
  const occIdx = (x: number, y: number, z: number) => (y * N + z) * N + x;
  const zFrontEnv = new Int16Array(N).fill(-1);
  const zBackEnv = new Int16Array(N).fill(-1);

  for (let y = minY; y <= maxY; y++) {
    let fMax = -1;
    let bMin = N;
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        if (occupied[occIdx(x, y, z)] !== 1) continue;
        if (z > fMax) fMax = z;
        if (z < bMin) bMin = z;
      }
    }
    zFrontEnv[y] = fMax;
    zBackEnv[y] = fMax >= 0 ? bMin : -1;
  }

  const radius = Math.max(2, Math.round(N * 0.09));
  const zWallFront = computeMorphOpeningZ(zFrontEnv, minY, maxY, radius, true);
  const zWallBack = computeMorphOpeningZ(zBackEnv, minY, maxY, radius, false);

  const labOf = (buf: Uint8ClampedArray, u: number, v: number): LAB | null => {
    if (u < 0 || u >= N || v < 0 || v >= N) return null;
    const p = (v * N + u) * 4;
    if (buf[p + 3] < alphaThresh) return null;
    return rgbToLab(buf[p], buf[p + 1], buf[p + 2]);
  };

  const s = Math.max(0, Math.min(1, strength));
  const sideCutThresh = 46 - s * 22;
  const wallMatchMargin = 14 - s * 10;
  const refSearchSpan = Math.max(4, Math.round(radius * 2.5));

  // Precompute Lab colors lazily per pixel via small map if needed? Inline rgbToLab is fast for bump rows only
  for (let y = minY; y <= maxY; y++) {
    const wallZ = zWallFront[y];
    const bumpZ = zFrontEnv[y];
    if (wallZ < 0 || bumpZ <= wallZ) continue;

    // Step 1: Front depth-map guided carving (handles same-color protrusions like wooden porches/stairs)
    if (frontDepth) {
      const rowLumas: number[] = [];
      let maxD = 0;
      for (let x = 0; x < N; x++) {
        const dp = (y * N + x) * 4;
        if (front[dp + 3] < alphaThresh || frontDepth[dp + 3] < alphaThresh) continue;
        const d = frontDepth[dp];
        rowLumas.push(d);
        if (d > maxD) maxD = d;
      }
      if (rowLumas.length > 0) {
        rowLumas.sort((a, b) => a - b);
        const p45 = rowLumas[Math.floor(rowLumas.length * 0.45)];
        if (maxD - p45 >= 14) {
          const baseD = p45 + 6;
          const spanD = Math.max(1, maxD - baseD);
          for (let x = 0; x < N; x++) {
            const dp = (y * N + x) * 4;
            const d = frontDepth[dp + 3] >= alphaThresh ? frontDepth[dp] : p45;
            const rel = Math.max(0, Math.min(1, (d - baseD) / spanD));
            const allowedZ = wallZ + Math.round(rel * (bumpZ - wallZ));
            for (let z = allowedZ + 1; z <= bumpZ; z++) {
              occupied[occIdx(x, y, z)] = 0;
            }
          }
          continue;
        }
      }
    }

    if (s <= 0) continue;

    // Step 2: Zero-API Photo-Consistency + Vertical Wall Continuity Carving
    let yAbove = -1;
    for (let dy = 1; dy <= refSearchSpan && y - dy >= minY; dy++) {
      const ry = y - dy;
      if (zFrontEnv[ry] >= 0 && zFrontEnv[ry] <= wallZ + 1) {
        yAbove = ry;
        break;
      }
    }
    let yBelow = -1;
    for (let dy = 1; dy <= refSearchSpan && y + dy <= maxY; dy++) {
      const ry = y + dy;
      if (zFrontEnv[ry] >= 0 && zFrontEnv[ry] <= wallZ + 1) {
        yBelow = ry;
        break;
      }
    }

    for (let x = 0; x < N; x++) {
      const labF = labOf(front, x, y);
      if (!labF) continue;

      const labAbove = yAbove >= 0 ? labOf(front, x, yAbove) : null;
      const labBelow = yBelow >= 0 ? labOf(front, x, yBelow) : null;
      let dWall = Infinity;
      if (labAbove) dWall = Math.min(dWall, labDistance(labF, labAbove));
      if (labBelow) dWall = Math.min(dWall, labDistance(labF, labBelow));

      for (let z = wallZ + 1; z <= bumpZ; z++) {
        if (occupied[occIdx(x, y, z)] !== 1) continue;

        let dSide = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          const rLab = labOf(right, N - 1 - z, y + dy);
          if (rLab) dSide = Math.min(dSide, labDistance(labF, rLab));
          const lLab = labOf(left, z, y + dy);
          if (lLab) dSide = Math.min(dSide, labDistance(labF, lLab));
        }

        if (dSide > sideCutThresh || (dWall < 20 && dWall + wallMatchMargin < dSide)) {
          occupied[occIdx(x, y, z)] = 0;
        }
      }
    }

    // Close 1-voxel horizontal pinholes inside solid kept protrusions
    for (let z = wallZ + 1; z <= bumpZ; z++) {
      for (let x = 1; x < N - 1; x++) {
        if (
          occupied[occIdx(x, y, z)] === 0 &&
          occupied[occIdx(x - 1, y, z)] === 1 &&
          occupied[occIdx(x + 1, y, z)] === 1
        ) {
          occupied[occIdx(x, y, z)] = 1;
        }
      }
    }
  }

  // Symmetric Back-protrusion carving
  if (s > 0) {
    for (let y = minY; y <= maxY; y++) {
      const wallZ = zWallBack[y];
      const bumpZ = zBackEnv[y];
      if (wallZ < 0 || bumpZ < 0 || bumpZ >= wallZ) continue;

      let yAbove = -1;
      for (let dy = 1; dy <= refSearchSpan && y - dy >= minY; dy++) {
        const ry = y - dy;
        if (zBackEnv[ry] >= 0 && zBackEnv[ry] >= wallZ - 1) {
          yAbove = ry;
          break;
        }
      }
      let yBelow = -1;
      for (let dy = 1; dy <= refSearchSpan && y + dy <= maxY; dy++) {
        const ry = y + dy;
        if (zBackEnv[ry] >= 0 && zBackEnv[ry] >= wallZ - 1) {
          yBelow = ry;
          break;
        }
      }

      for (let x = 0; x < N; x++) {
        const bx = N - 1 - x;
        const labB = labOf(back, bx, y);
        if (!labB) continue;

        const labAbove = yAbove >= 0 ? labOf(back, bx, yAbove) : null;
        const labBelow = yBelow >= 0 ? labOf(back, bx, yBelow) : null;
        let dWall = Infinity;
        if (labAbove) dWall = Math.min(dWall, labDistance(labB, labAbove));
        if (labBelow) dWall = Math.min(dWall, labDistance(labB, labBelow));

        for (let z = bumpZ; z < wallZ; z++) {
          if (occupied[occIdx(x, y, z)] !== 1) continue;

          let dSide = Infinity;
          for (let dy = -1; dy <= 1; dy++) {
            const rLab = labOf(right, N - 1 - z, y + dy);
            if (rLab) dSide = Math.min(dSide, labDistance(labB, rLab));
            const lLab = labOf(left, z, y + dy);
            if (lLab) dSide = Math.min(dSide, labDistance(labB, lLab));
          }

          if (dSide > sideCutThresh || (dWall < 20 && dWall + wallMatchMargin < dSide)) {
            occupied[occIdx(x, y, z)] = 0;
          }
        }
      }
    }
  }
}

interface HullRows {
  xLo: Int16Array;
  xHi: Int16Array;
  zLo: Int16Array;
  zHi: Int16Array;
  cz: Float32Array;
}

interface HullFillContext {
  N: number;
  carveMode: SculptCarveMode;
  symmetryMode: SculptSymmetryMode;
  front: Uint8ClampedArray;
  back: Uint8ClampedArray;
  right: Uint8ClampedArray;
  left: Uint8ClampedArray;
  topView: Uint8ClampedArray | null;
  bottomView: Uint8ClampedArray | null;
  topBounds: CropBounds | null;
  bottomBounds: CropBounds | null;
  minY: number;
  maxY: number;
  globalXMin: number;
  globalXMax: number;
  globalZMin: number;
  globalZMax: number;
  occupied: Uint8Array;
  occIdx: (x: number, y: number, z: number) => number;
  isOpaque: (buf: Uint8ClampedArray, x: number, y: number) => boolean;
  isOpaqueSoft: (buf: Uint8ClampedArray, x: number, y: number) => boolean;
}

/** Intersects the four side silhouettes (plus optional plans) into the voxel volume. */
function fillHullVolume(ctx: HullFillContext, rows: HullRows): void {
  const { N, carveMode, symmetryMode, front, back, right, left, topView, bottomView } = ctx;
  const { topBounds, bottomBounds, occIdx, occupied, isOpaque, isOpaqueSoft } = ctx;
  const { minY, maxY, globalXMin, globalXMax, globalZMin, globalZMax } = ctx;
  const overlap = Math.max(1.25, N * 0.025);

  for (let y = minY; y <= maxY; y++) {
    let xSum = 0;
    let xCnt = 0;
    let zSum = 0;
    let zCnt = 0;

    for (let u = 0; u < N; u++) {
      const fHit = isOpaque(front, u, y);
      const bHit = isOpaque(back, N - 1 - u, y);
      if (fHit || bHit) {
        if (u < rows.xLo[y]) rows.xLo[y] = u;
        if (u > rows.xHi[y]) rows.xHi[y] = u;
      }
      if (fHit) {
        xSum += u;
        xCnt += 1;
      }
      if (bHit) {
        xSum += u;
        xCnt += 1;
      }

      const rHit = isOpaque(right, N - 1 - u, y);
      const lHit = isOpaque(left, u, y);
      if (rHit || lHit) {
        if (u < rows.zLo[y]) rows.zLo[y] = u;
        if (u > rows.zHi[y]) rows.zHi[y] = u;
      }
      if (rHit) {
        zSum += u;
        zCnt += 1;
      }
      if (lHit) {
        zSum += u;
        zCnt += 1;
      }
    }

    if (xCnt === 0) continue;
    const cx = xSum / xCnt;
    const cz = zCnt > 0 ? zSum / zCnt : (N - 1) * 0.5;
    rows.cz[y] = cz;
    const hasSideRow = zCnt > 0;

    const zStart = hasSideRow ? Math.max(0, rows.zLo[y]) : 0;
    const zEnd = hasSideRow ? Math.min(N - 1, rows.zHi[y]) : N - 1;
    const xStart = Math.max(0, rows.xLo[y]);
    const xEnd = Math.min(N - 1, rows.xHi[y]);
    if (!hasSideRow) {
      rows.zLo[y] = 0;
      rows.zHi[y] = N - 1;
    }

    for (let z = zStart; z <= zEnd; z++) {
      let inRight = hasSideRow ? isOpaque(right, N - 1 - z, y) : true;
      let inLeft = hasSideRow ? isOpaque(left, z, y) : true;
      if (hasSideRow && symmetryMode === 'four_way') {
        const symR = isOpaque(right, N - 1 - z, y) && isOpaque(right, z, y);
        const symL = isOpaque(left, z, y) && isOpaque(left, N - 1 - z, y);
        inRight = symR && symL;
        inLeft = symR && symL;
      } else if (hasSideRow && symmetryMode === 'left_right') {
        const shared = inRight && inLeft;
        inRight = shared;
        inLeft = shared;
      }

      const passRLStrict = inRight && inLeft;
      const passRLSoft =
        passRLStrict ||
        (inRight && isOpaqueSoft(left, z, y)) ||
        (inLeft && isOpaqueSoft(right, N - 1 - z, y));

      if (carveMode === 'strict_hull' && !passRLStrict) continue;
      if (carveMode === 'balanced' && !passRLSoft) continue;

      for (let x = xStart; x <= xEnd; x++) {
        let inFront = isOpaque(front, x, y);
        let inBack = isOpaque(back, N - 1 - x, y);

        if (symmetryMode === 'left_right' || symmetryMode === 'four_way') {
          inFront = inFront && isOpaque(front, N - 1 - x, y);
          inBack = inBack && isOpaque(back, x, y);
        }

        let passFB: boolean;
        if (carveMode === 'strict_hull') {
          passFB = inFront && inBack;
        } else if (carveMode === 'balanced') {
          passFB =
            (inFront && inBack) ||
            (inFront && isOpaqueSoft(back, N - 1 - x, y)) ||
            (inBack && isOpaqueSoft(front, x, y));
        } else {
          passFB = (z >= cz - overlap && inFront) || (z <= cz + overlap && inBack);
        }
        if (!passFB) continue;

        if (carveMode === 'asymmetric') {
          const passRL = (x >= cx - overlap && inRight) || (x <= cx + overlap && inLeft);
          if (!passRL) continue;
        }

        if (topView && topBounds) {
          const tu = Math.round(
            topBounds.minX +
              ((x - globalXMin) / Math.max(1, globalXMax - globalXMin)) * (topBounds.w - 1),
          );
          const tv = Math.round(
            topBounds.minY +
              ((z - globalZMin) / Math.max(1, globalZMax - globalZMin)) * (topBounds.h - 1),
          );
          if (!isOpaqueSoft(topView, tu, tv)) continue;
        }

        // 仰视图按 180° 旋转的俯视平面图处理：x / z 两个方向都镜像映射
        if (bottomView && bottomBounds) {
          const bu = Math.round(
            bottomBounds.minX +
              (1 - (x - globalXMin) / Math.max(1, globalXMax - globalXMin)) *
                (bottomBounds.w - 1),
          );
          const bv = Math.round(
            bottomBounds.minY +
              (1 - (z - globalZMin) / Math.max(1, globalZMax - globalZMin)) *
                (bottomBounds.h - 1),
          );
          if (!isOpaqueSoft(bottomView, bu, bv)) continue;
        }

        occupied[occIdx(x, y, z)] = 1;
      }
    }
  }
}

interface FaceColorizer {
  fillFaceColor: (face: 0 | 1 | 2 | 3 | 4, x: number, y: number, z: number) => void;
  rgbScratch: Float32Array;
}

interface HullColorContext {
  N: number;
  alphaThresh: number;
  frontMaxZ: Int16Array;
  backMinZ: Int16Array;
  rightMaxX: Int16Array;
  leftMinX: Int16Array;
  rowCz: Float32Array;
  front: Uint8ClampedArray;
  back: Uint8ClampedArray;
  right: Uint8ClampedArray;
  left: Uint8ClampedArray;
  topView: Uint8ClampedArray | null;
  topBounds: CropBounds | null;
  globalXMin: number;
  globalXMax: number;
  globalZMin: number;
  globalZMax: number;
  isOcc: (x: number, y: number, z: number) => boolean;
}

/** Projects the nearest opaque view pixel onto each visible face, with crevice AO. */
function createFaceColorizer(ctx: HullColorContext): FaceColorizer {
  const { N, alphaThresh, front, back, right, left, topView, topBounds, isOcc } = ctx;
  const tmpColor = new THREE.Color();
  const rgbScratch = new Float32Array(3);

  const sampleView = (buf: Uint8ClampedArray, u: number, v: number): boolean => {
    const cu = Math.max(0, Math.min(N - 1, u));
    const cv = Math.max(0, Math.min(N - 1, v));
    const p = (cv * N + cu) * 4;
    if (buf[p + 3] >= alphaThresh) {
      tmpColor.setRGB(buf[p] / 255, buf[p + 1] / 255, buf[p + 2] / 255, THREE.SRGBColorSpace);
      rgbScratch[0] = tmpColor.r;
      rgbScratch[1] = tmpColor.g;
      rgbScratch[2] = tmpColor.b;
      return true;
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nu = Math.max(0, Math.min(N - 1, cu + dx));
        const nv = Math.max(0, Math.min(N - 1, cv + dy));
        const np = (nv * N + nu) * 4;
        if (buf[np + 3] >= alphaThresh) {
          tmpColor.setRGB(buf[np] / 255, buf[np + 1] / 255, buf[np + 2] / 255, THREE.SRGBColorSpace);
          rgbScratch[0] = tmpColor.r;
          rgbScratch[1] = tmpColor.g;
          rgbScratch[2] = tmpColor.b;
          return true;
        }
      }
    }
    return false;
  };

  const fillFaceColor = (
    face: 0 | 1 | 2 | 3 | 4, // 0:front, 1:back, 2:right, 3:left, 4:top/bottom
    x: number,
    y: number,
    z: number,
  ) => {
    let ok = false;
    let occluded = false;

    if (face === 0) {
      occluded = z < ctx.frontMaxZ[y * N + x] - 1;
      ok = occluded
        ? sampleView(right, N - 1 - z, y) ||
          sampleView(left, z, y) ||
          sampleView(front, x, y)
        : sampleView(front, x, y) ||
          sampleView(right, N - 1 - z, y) ||
          sampleView(left, z, y) ||
          sampleView(back, N - 1 - x, y);
    } else if (face === 1) {
      occluded = z > ctx.backMinZ[y * N + x] + 1;
      ok = occluded
        ? sampleView(right, N - 1 - z, y) ||
          sampleView(left, z, y) ||
          sampleView(back, N - 1 - x, y)
        : sampleView(back, N - 1 - x, y) ||
          sampleView(right, N - 1 - z, y) ||
          sampleView(left, z, y) ||
          sampleView(front, x, y);
    } else if (face === 2) {
      occluded = x < ctx.rightMaxX[y * N + z] - 1;
      ok = occluded
        ? sampleView(front, x, y) ||
          sampleView(back, N - 1 - x, y) ||
          sampleView(right, N - 1 - z, y)
        : sampleView(right, N - 1 - z, y) ||
          sampleView(front, x, y) ||
          sampleView(back, N - 1 - x, y) ||
          sampleView(left, z, y);
    } else if (face === 3) {
      occluded = x > ctx.leftMinX[y * N + z] + 1;
      ok = occluded
        ? sampleView(front, x, y) ||
          sampleView(back, N - 1 - x, y) ||
          sampleView(left, z, y)
        : sampleView(left, z, y) ||
          sampleView(front, x, y) ||
          sampleView(back, N - 1 - x, y) ||
          sampleView(right, N - 1 - z, y);
    } else {
      if (topView && topBounds) {
        const tu = Math.round(
          topBounds.minX +
            ((x - ctx.globalXMin) / Math.max(1, ctx.globalXMax - ctx.globalXMin)) *
              (topBounds.w - 1),
        );
        const tv = Math.round(
          topBounds.minY +
            ((z - ctx.globalZMin) / Math.max(1, ctx.globalZMax - ctx.globalZMin)) *
              (topBounds.h - 1),
        );
        ok = sampleView(topView, tu, tv);
      }
      if (!ok) {
        ok =
          z >= ctx.rowCz[y]
            ? sampleView(front, x, y) ||
              sampleView(right, N - 1 - z, y) ||
              sampleView(left, z, y) ||
              sampleView(back, N - 1 - x, y)
            : sampleView(back, N - 1 - x, y) ||
              sampleView(right, N - 1 - z, y) ||
              sampleView(left, z, y) ||
              sampleView(front, x, y);
      }
    }

    if (!ok) {
      rgbScratch[0] = 0.5;
      rgbScratch[1] = 0.52;
      rgbScratch[2] = 0.58;
    }

    // Subtle crevice AO + recessed shadow darkening
    let aoHits = 0;
    if (face === 0) {
      if (isOcc(x - 1, y, z + 1)) aoHits++;
      if (isOcc(x + 1, y, z + 1)) aoHits++;
      if (isOcc(x, y - 1, z + 1)) aoHits++;
      if (isOcc(x, y + 1, z + 1)) aoHits++;
    } else if (face === 1) {
      if (isOcc(x - 1, y, z - 1)) aoHits++;
      if (isOcc(x + 1, y, z - 1)) aoHits++;
      if (isOcc(x, y - 1, z - 1)) aoHits++;
      if (isOcc(x, y + 1, z - 1)) aoHits++;
    } else if (face === 2) {
      if (isOcc(x + 1, y, z - 1)) aoHits++;
      if (isOcc(x + 1, y, z + 1)) aoHits++;
      if (isOcc(x + 1, y - 1, z)) aoHits++;
      if (isOcc(x + 1, y + 1, z)) aoHits++;
    } else if (face === 3) {
      if (isOcc(x - 1, y, z - 1)) aoHits++;
      if (isOcc(x - 1, y, z + 1)) aoHits++;
      if (isOcc(x - 1, y - 1, z)) aoHits++;
      if (isOcc(x - 1, y + 1, z)) aoHits++;
    } else {
      if (isOcc(x - 1, y - 1, z)) aoHits++;
      if (isOcc(x + 1, y - 1, z)) aoHits++;
      if (isOcc(x, y - 1, z - 1)) aoHits++;
      if (isOcc(x, y - 1, z + 1)) aoHits++;
    }

    const aoScale = (occluded ? 0.84 : 1.0) * (1 - Math.min(3, aoHits) * 0.055);
    rgbScratch[0] *= aoScale;
    rgbScratch[1] *= aoScale;
    rgbScratch[2] *= aoScale;
  };

  return { fillFaceColor, rgbScratch };
}

interface RegisteredViews {
  front: Uint8ClampedArray;
  back: Uint8ClampedArray;
  right: Uint8ClampedArray;
  left: Uint8ClampedArray;
  topView: Uint8ClampedArray | null;
  bottomView: Uint8ClampedArray | null;
  frontDepthView: Uint8ClampedArray | null;
  isOpaque: (buf: Uint8ClampedArray, x: number, y: number) => boolean;
  isOpaqueSoft: (buf: Uint8ClampedArray, x: number, y: number) => boolean;
}

/** Resamples every view to N×N and registers back/left against their mirrored neighbours. */
function prepareRegisteredViews(
  views: MultiViewSprites,
  N: number,
  alphaThresh: number,
): RegisteredViews {
  const front = resampleRgbaClean(views.front, views.size, views.size, N, N);
  const right = resampleRgbaClean(views.right, views.size, views.size, N, N);
  let back = resampleRgbaClean(views.back, views.size, views.size, N, N);
  let left = resampleRgbaClean(views.left, views.size, views.size, N, N);
  const topView = views.top ? resampleRgbaClean(views.top, views.size, views.size, N, N) : null;
  const bottomView = views.bottom
    ? resampleRgbaClean(views.bottom, views.size, views.size, N, N)
    : null;
  const frontDepthView = views.frontDepth
    ? resampleRgbaClean(views.frontDepth, views.size, views.size, N, N)
    : null;

  // Cross-correlation silhouette registration fixes slight AI framing offsets
  const maxShift = Math.max(2, Math.min(8, Math.round(N * 0.06)));
  back = shiftBufferHorizontal(
    back,
    N,
    findOptimalMirrorShift(front, back, N, alphaThresh, maxShift),
  );
  left = shiftBufferHorizontal(
    left,
    N,
    findOptimalMirrorShift(right, left, N, alphaThresh, maxShift),
  );

  const isOpaque = (buf: Uint8ClampedArray, x: number, y: number): boolean => {
    if (x < 0 || x >= N || y < 0 || y >= N) return false;
    return buf[(y * N + x) * 4 + 3] >= alphaThresh;
  };

  const isOpaqueSoft = (buf: Uint8ClampedArray, x: number, y: number): boolean => {
    if (isOpaque(buf, x, y)) return true;
    return (
      isOpaque(buf, x - 1, y) ||
      isOpaque(buf, x + 1, y) ||
      isOpaque(buf, x, y - 1) ||
      isOpaque(buf, x, y + 1)
    );
  };

  return { front, back, right, left, topView, bottomView, frontDepthView, isOpaque, isOpaqueSoft };
}

/** Opque bounds of a top/bottom plan view, or null when the plan is empty. */
function computePlanBounds(
  buf: Uint8ClampedArray | null,
  N: number,
  alphaThresh: number,
): CropBounds | null {
  if (!buf) return null;
  const bounds = getOpaqueCropBounds(buf, N, 0, 0, N, N, alphaThresh);
  return bounds.empty ? null : bounds;
}

interface SilhouetteBounds {
  minY: number;
  maxY: number;
  globalXMin: number;
  globalXMax: number;
  globalZMin: number;
  globalZMax: number;
}

/** Bounding box of all four side silhouettes; null when every view is empty. */
function measureSilhouetteBounds(ctx: {
  N: number;
  front: Uint8ClampedArray;
  back: Uint8ClampedArray;
  right: Uint8ClampedArray;
  left: Uint8ClampedArray;
  isOpaque: (buf: Uint8ClampedArray, x: number, y: number) => boolean;
}): SilhouetteBounds | null {
  const { N, front, back, right, left, isOpaque } = ctx;
  let minY = N;
  let maxY = -1;
  let globalXMin = N;
  let globalXMax = -1;
  let globalZMin = N;
  let globalZMax = -1;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (isOpaque(front, x, y) || isOpaque(back, x, y)) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x < globalXMin) globalXMin = x;
        if (x > globalXMax) globalXMax = x;
      }
      if (isOpaque(right, N - 1 - x, y) || isOpaque(left, x, y)) {
        if (x < globalZMin) globalZMin = x;
        if (x > globalZMax) globalZMax = x;
      }
    }
  }

  if (maxY < minY) return null;
  return { minY, maxY, globalXMin, globalXMax, globalZMin, globalZMax };
}

interface OcclusionMaps {
  frontMaxZ: Int16Array;
  backMinZ: Int16Array;
  rightMaxX: Int16Array;
  leftMinX: Int16Array;
}

/** Outermost occupied depth for each orthographic camera ray, used for occlusion-aware coloring. */
function buildOcclusionMaps(ctx: {
  N: number;
  minY: number;
  maxY: number;
  occupied: Uint8Array;
  occIdx: (x: number, y: number, z: number) => number;
}): OcclusionMaps {
  const { N, minY, maxY, occupied, occIdx } = ctx;
  const frontMaxZ = new Int16Array(N * N).fill(-1);
  const backMinZ = new Int16Array(N * N).fill(N);
  const rightMaxX = new Int16Array(N * N).fill(-1);
  const leftMinX = new Int16Array(N * N).fill(N);

  for (let y = minY; y <= maxY; y++) {
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        if (occupied[occIdx(x, y, z)] !== 1) continue;
        const xy = y * N + x;
        const zy = y * N + z;
        if (z > frontMaxZ[xy]) frontMaxZ[xy] = z;
        if (z < backMinZ[xy]) backMinZ[xy] = z;
        if (x > rightMaxX[zy]) rightMaxX[zy] = x;
        if (x < leftMinX[zy]) leftMinX[zy] = x;
      }
    }
  }

  return { frontMaxZ, backMinZ, rightMaxX, leftMinX };
}

interface HullEmitContext {
  N: number;
  minY: number;
  maxY: number;
  rowXLo: Int16Array;
  rowXHi: Int16Array;
  rowZLo: Int16Array;
  rowZHi: Int16Array;
  occupied: Uint8Array;
  occIdx: (x: number, y: number, z: number) => number;
  isOcc: (x: number, y: number, z: number) => boolean;
  rgbScratch: Float32Array;
  surfaceMode: SculptSurfaceMode;
  fillFaceColor: (face: 0 | 1 | 2 | 3 | 4, x: number, y: number, z: number) => void;
}

/** Emits only the visible voxel faces as triangles, optionally Taubin-smoothed. */
function emitVoxelGeometry(ctx: HullEmitContext): MultiViewVoxelResult {
  const { N, minY, maxY, rowXLo, rowXHi, rowZLo, rowZHi, occIdx, occupied, isOcc, fillFaceColor, rgbScratch } = ctx;
  const bboxH = maxY - minY + 1;
  const cell = 2.0 / Math.max(1, bboxH);
  const centerXZ = N * 0.5;
  const yBottom = maxY + 1;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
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
  ) => {
    const r = rgbScratch[0];
    const g = rgbScratch[1];
    const b = rgbScratch[2];
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(r, g, b, r, g, b, r, g, b);
  };

  for (let y = minY; y <= maxY; y++) {
    if (rowXHi[y] < rowXLo[y]) continue;
    const y0 = (yBottom - (y + 1)) * cell;
    const y1 = (yBottom - y) * cell;
    const zStart = Math.max(0, rowZLo[y]);
    const zEnd = Math.min(N - 1, rowZHi[y]);
    const xStart = Math.max(0, rowXLo[y]);
    const xEnd = Math.min(N - 1, rowXHi[y]);

    for (let z = zStart; z <= zEnd; z++) {
      const z0 = (z - centerXZ) * cell;
      const z1 = (z + 1 - centerXZ) * cell;
      for (let x = xStart; x <= xEnd; x++) {
        if (occupied[occIdx(x, y, z)] !== 1) continue;
        voxelCount += 1;
        const x0 = (x - centerXZ) * cell;
        const x1 = (x + 1 - centerXZ) * cell;

        if (!isOcc(x, y, z + 1)) {
          fillFaceColor(0, x, y, z);
          pushTri(x0, y0, z1, x1, y0, z1, x1, y1, z1, 0, 0, 1);
          pushTri(x0, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1);
        }
        if (!isOcc(x, y, z - 1)) {
          fillFaceColor(1, x, y, z);
          pushTri(x1, y0, z0, x0, y0, z0, x0, y1, z0, 0, 0, -1);
          pushTri(x1, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1);
        }
        if (!isOcc(x + 1, y, z)) {
          fillFaceColor(2, x, y, z);
          pushTri(x1, y0, z1, x1, y0, z0, x1, y1, z0, 1, 0, 0);
          pushTri(x1, y0, z1, x1, y1, z0, x1, y1, z1, 1, 0, 0);
        }
        if (!isOcc(x - 1, y, z)) {
          fillFaceColor(3, x, y, z);
          pushTri(x0, y0, z0, x0, y0, z1, x0, y1, z1, -1, 0, 0);
          pushTri(x0, y0, z0, x0, y1, z1, x0, y1, z0, -1, 0, 0);
        }
        if (!isOcc(x, y - 1, z)) {
          fillFaceColor(4, x, y, z);
          pushTri(x0, y1, z1, x1, y1, z1, x1, y1, z0, 0, 1, 0);
          pushTri(x0, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0);
        }
        if (!isOcc(x, y + 1, z)) {
          fillFaceColor(4, x, y, z);
          pushTri(x0, y0, z0, x1, y0, z0, x1, y0, z1, 0, -1, 0);
          pushTri(x0, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0);
        }
      }
    }
  }

  if (ctx.surfaceMode === 'smooth' && positions.length >= 9) {
    const smoothGeo = buildTaubinSmoothedGeometry(
      positions,
      colors,
      N,
      cell,
      centerXZ,
      yBottom,
      0,
    );
    const idxAttr = smoothGeo.getIndex();
    return {
      geometry: smoothGeo,
      voxelCount,
      triangleCount: idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(positions.length / 9),
      resolution: N,
    };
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
    resolution: N,
  };
}

/**
 * Carves a 360-degree watertight 3D model from 4 or 5 orthographic views up to 128^3
 * with cross-correlation silhouette registration, local protrusion carving,
 * occlusion-aware color projection, crevice AO, speck pruning, and Taubin smoothing.
 */
export function buildVisualHullVoxelGeometry(
  views: MultiViewSprites,
  options?: {
    resolution?: number;
    alphaThreshold?: number;
    carveMode?: SculptCarveMode;
    surfaceMode?: SculptSurfaceMode;
    symmetryMode?: SculptSymmetryMode;
    protrusionCarveStrength?: number;
  },
): MultiViewVoxelResult {
  const N = Math.max(12, Math.min(128, Math.round(options?.resolution ?? views.size)));
  const alphaThresh = options?.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD;
  const carveMode: SculptCarveMode = options?.carveMode ?? 'balanced';
  const surfaceMode: SculptSurfaceMode = options?.surfaceMode ?? 'voxel';
  const symmetryMode: SculptSymmetryMode = options?.symmetryMode ?? 'none';
  const protrusionCarveStrength =
    options?.protrusionCarveStrength ?? (carveMode === 'asymmetric' ? 0 : 0.7);

  const { front, back, right, left, topView, bottomView, frontDepthView, isOpaque, isOpaqueSoft } =
    prepareRegisteredViews(views, N, alphaThresh);

  const bounds = measureSilhouetteBounds({ N, front, back, right, left, isOpaque });
  if (!bounds) {
    return {
      geometry: new THREE.BufferGeometry(),
      voxelCount: 0,
      triangleCount: 0,
      resolution: N,
    };
  }
  const { minY, maxY, globalXMin, globalXMax, globalZMin, globalZMax } = bounds;

  const topBounds = computePlanBounds(topView, N, alphaThresh);
  const bottomBounds = computePlanBounds(bottomView, N, alphaThresh);

  const occupied = new Uint8Array(N * N * N);
  const occIdx = (x: number, y: number, z: number) => (y * N + z) * N + x;
  const rows: HullRows = {
    xLo: new Int16Array(N).fill(N),
    xHi: new Int16Array(N).fill(-1),
    zLo: new Int16Array(N).fill(N),
    zHi: new Int16Array(N).fill(-1),
    cz: new Float32Array(N).fill((N - 1) * 0.5),
  };

  fillHullVolume(
    {
      N,
      carveMode,
      symmetryMode,
      front,
      back,
      right,
      left,
      topView,
      bottomView,
      topBounds,
      bottomBounds,
      minY,
      maxY,
      globalXMin,
      globalXMax,
      globalZMin,
      globalZMax,
      occupied,
      occIdx,
      isOpaque,
      isOpaqueSoft,
    },
    rows,
  );

  if (frontDepthView || protrusionCarveStrength > 0) {
    carveLocalProtrusions(
      occupied,
      N,
      minY,
      maxY,
      alphaThresh,
      front,
      back,
      right,
      left,
      frontDepthView,
      protrusionCarveStrength,
    );
  }

  pruneFloatingVoxelSpecks(occupied, N, minY, maxY);

  const { frontMaxZ, backMinZ, rightMaxX, leftMinX } = buildOcclusionMaps({
    N,
    minY,
    maxY,
    occupied,
    occIdx,
  });

  const isOcc = (x: number, y: number, z: number): boolean => {
    if (x < 0 || x >= N || y < minY || y > maxY || z < 0 || z >= N) return false;
    return occupied[occIdx(x, y, z)] === 1;
  };

  const { fillFaceColor, rgbScratch } = createFaceColorizer({
    N,
    alphaThresh,
    frontMaxZ,
    backMinZ,
    rightMaxX,
    leftMinX,
    rowCz: rows.cz,
    front,
    back,
    right,
    left,
    topView,
    topBounds,
    globalXMin,
    globalXMax,
    globalZMin,
    globalZMax,
    isOcc,
  });

  return emitVoxelGeometry({
    N,
    minY,
    maxY,
    rowXLo: rows.xLo,
    rowXHi: rows.xHi,
    rowZLo: rows.zLo,
    rowZHi: rows.zHi,
    occupied,
    occIdx,
    isOcc,
    rgbScratch,
    surfaceMode,
    fillFaceColor,
  });
}
