import {
  createBuffer,
  defringeBackgroundSpill,
  getBoundingBox,
  hexToRgba,
  matchColorDistributionLab,
} from './pixelBuffer';
import {
  autoSliceSpriteSheet,
  detectDominantBgColor,
  pixelizeImageData,
  removeBackgroundCornerFlood,
} from './pixelizer';
import type {
  MultiViewSprites,
} from '../types/project';

export const DEFAULT_ALPHA_THRESHOLD = 48;

export interface CropBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  empty: boolean;
}

export function getOpaqueCropBounds(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  alphaThresh = 100,
): CropBounds {
  let minX = x1;
  let minY = y1;
  let maxX = x0 - 1;
  let maxY = y0 - 1;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (data[(y * imgW + x) * 4 + 3] >= alphaThresh) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { minX: x0, minY: y0, maxX: x0, maxY: y0, w: 0, h: 0, empty: true };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
    empty: false,
  };
}

function stripBgIfNeeded(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  removeBg = true,
  bgTolerance = 30,
): Uint8ClampedArray {
  let clean: Uint8ClampedArray = new Uint8ClampedArray(data);
  if (!removeBg || width === 0 || height === 0) return clean;

  const corners = [
    (0 * width + 0) * 4 + 3,
    (0 * width + (width - 1)) * 4 + 3,
    ((height - 1) * width + 0) * 4 + 3,
    ((height - 1) * width + (width - 1)) * 4 + 3,
  ];
  const anyOpaqueCorner = corners.some((idx) => clean[idx] >= 64);
  if (!anyOpaqueCorner) return clean;

  const bgHex = detectDominantBgColor(clean, width, height);
  const bgRgba = hexToRgba(bgHex);
  clean = removeBackgroundCornerFlood(clean, width, height, bgTolerance);
  clean = defringeBackgroundSpill(clean, width, height, bgRgba, 48);
  return clean;
}

/**
 * Area-averages when downsampling high-res AI renders and uses nearest-neighbor
 * when upsampling crisp pixel art so details remain sharp at 128-256px.
 */
function renderCroppedBoxToSquare(
  src: Uint8ClampedArray,
  srcW: number,
  box: CropBounds,
  targetSize: number,
  explicitDims?: { drawW: number; drawH: number },
): Uint8ClampedArray {
  const out = createBuffer(targetSize, targetSize);
  if (box.empty) return out;

  const margin = Math.max(1, Math.round(targetSize * 0.02));
  const avail = Math.max(1, targetSize - margin * 2);
  const autoScale = Math.min(avail / box.w, avail / box.h);

  const drawW = explicitDims
    ? Math.max(1, Math.min(avail, explicitDims.drawW))
    : Math.max(1, Math.min(avail, Math.round(box.w * autoScale)));
  const drawH = explicitDims
    ? Math.max(1, Math.min(avail, explicitDims.drawH))
    : Math.max(1, Math.min(avail, Math.round(box.h * autoScale)));
  const drawX = Math.floor((targetSize - drawW) / 2);
  const drawY = Math.max(0, targetSize - margin - drawH);

  const isDownsampling = box.w > drawW || box.h > drawH;

  for (let y = 0; y < drawH; y++) {
    const sy0 = box.minY + Math.floor((y * box.h) / drawH);
    const sy1 = isDownsampling
      ? Math.max(sy0, Math.min(box.maxY, box.minY + Math.floor(((y + 1) * box.h) / drawH) - 1))
      : sy0;
    for (let x = 0; x < drawW; x++) {
      const sx0 = box.minX + Math.floor((x * box.w) / drawW);
      const sx1 = isDownsampling
        ? Math.max(sx0, Math.min(box.maxX, box.minX + Math.floor(((x + 1) * box.w) / drawW) - 1))
        : sx0;

      let opaqueCnt = 0;
      let totalCnt = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;

      for (let sy = sy0; sy <= sy1; sy++) {
        for (let sx = sx0; sx <= sx1; sx++) {
          totalCnt += 1;
          const si = (sy * srcW + sx) * 4;
          if (src[si + 3] >= 100) {
            opaqueCnt += 1;
            rSum += src[si];
            gSum += src[si + 1];
            bSum += src[si + 2];
          }
        }
      }

      if (totalCnt > 0 && opaqueCnt * 2 >= totalCnt && opaqueCnt > 0) {
        const di = ((drawY + y) * targetSize + (drawX + x)) * 4;
        out[di] = Math.round(rSum / opaqueCnt);
        out[di + 1] = Math.round(gSum / opaqueCnt);
        out[di + 2] = Math.round(bSum / opaqueCnt);
        out[di + 3] = 255;
      }
    }
  }

  return out;
}

/**
 * Normalizes a single high-res view (e.g. uploaded sprite or single-angle AI render)
 * into a crisp targetSize x targetSize RGBA buffer with clean transparency and bottom alignment.
 */
export function normalizeSingleViewToSquare(
  imgData: { data: Uint8ClampedArray; width: number; height: number },
  targetSize: number,
  options?: {
    removeBg?: boolean;
    bgTolerance?: number;
    referencePixels?: Uint8ClampedArray;
    colorLockStrength?: number;
  },
): Uint8ClampedArray {
  const size = Math.max(16, Math.min(256, Math.round(targetSize)));
  const clean = stripBgIfNeeded(
    imgData.data,
    imgData.width,
    imgData.height,
    options?.removeBg ?? true,
    options?.bgTolerance ?? 30,
  );
  const box = getOpaqueCropBounds(clean, imgData.width, 0, 0, imgData.width, imgData.height, 96);
  let out: Uint8ClampedArray = renderCroppedBoxToSquare(clean, imgData.width, box, size);
  if (options?.referencePixels && (options.colorLockStrength ?? 0) > 0) {
    out = matchColorDistributionLab(out, options.referencePixels, options.colorLockStrength);
  }
  return out;
}

export interface RawViewInput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Aligns 4 orthographic views (front, right, back, left) so all 4 share the EXACT
 * same vertical height and ground baseline while preserving natural width/height ratios
 * (e.g. wide architectural front/back vs narrower side gables).
 */
export function alignFourViewsUniformHeight(
  rawViews: Record<'front' | 'right' | 'back' | 'left', RawViewInput>,
  targetSize: number,
  options?: {
    removeBg?: boolean;
    bgTolerance?: number;
    referencePixels?: Uint8ClampedArray;
    colorLockStrength?: number;
  },
): MultiViewSprites {
  const size = Math.max(16, Math.min(256, Math.round(targetSize)));
  const removeBg = options?.removeBg ?? true;
  const tol = options?.bgTolerance ?? 30;
  const colorLock = options?.colorLockStrength ?? 0;

  const keys = ['front', 'right', 'back', 'left'] as const;
  const prepared = keys.map((k) => {
    const raw = rawViews[k];
    const clean = stripBgIfNeeded(raw.data, raw.width, raw.height, removeBg, tol);
    const box = getOpaqueCropBounds(clean, raw.width, 0, 0, raw.width, raw.height, 96);
    return { key: k, clean, width: raw.width, box };
  });

  const valid = prepared.filter((p) => !p.box.empty);
  const margin = Math.max(1, Math.round(size * 0.02));
  const avail = Math.max(1, size - margin * 2);

  let maxAspect = 1.0;
  for (const p of valid) {
    const asp = p.box.w / Math.max(1, p.box.h);
    if (asp > maxAspect) maxAspect = asp;
  }
  const targetDrawH = Math.max(1, Math.floor(avail / maxAspect));

  const rendered: Record<'front' | 'right' | 'back' | 'left', Uint8ClampedArray> = {
    front: createBuffer(size, size),
    right: createBuffer(size, size),
    back: createBuffer(size, size),
    left: createBuffer(size, size),
  };

  for (const p of prepared) {
    if (p.box.empty) continue;
    const scale = targetDrawH / Math.max(1, p.box.h);
    const drawW = Math.max(1, Math.min(avail, Math.round(p.box.w * scale)));
    let buf: Uint8ClampedArray = renderCroppedBoxToSquare(p.clean, p.width, p.box, size, {
      drawW,
      drawH: targetDrawH,
    });
    if (options?.referencePixels && colorLock > 0) {
      buf = matchColorDistributionLab(buf, options.referencePixels, colorLock * 0.85);
    }
    rendered[p.key] = buf;
  }

  return {
    size,
    front: rendered.front,
    right: rendered.right,
    back: rendered.back,
    left: rendered.left,
  };
}

export function resampleRgbaClean(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) return new Uint8ClampedArray(src);
  const out = createBuffer(dstW, dstH);
  const isDown = srcW > dstW || srcH > dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor((y * srcH) / dstH);
    const sy1 = isDown
      ? Math.max(sy0, Math.min(srcH - 1, Math.floor(((y + 1) * srcH) / dstH) - 1))
      : sy0;
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor((x * srcW) / dstW);
      const sx1 = isDown
        ? Math.max(sx0, Math.min(srcW - 1, Math.floor(((x + 1) * srcW) / dstW) - 1))
        : sx0;

      let opaque = 0;
      let total = 0;
      let rs = 0;
      let gs = 0;
      let bs = 0;
      for (let sy = sy0; sy <= sy1; sy++) {
        for (let sx = sx0; sx <= sx1; sx++) {
          total += 1;
          const si = (sy * srcW + sx) * 4;
          if (src[si + 3] >= DEFAULT_ALPHA_THRESHOLD) {
            opaque += 1;
            rs += src[si];
            gs += src[si + 1];
            bs += src[si + 2];
          }
        }
      }
      if (total > 0 && opaque * 2 >= total && opaque > 0) {
        const di = (y * dstW + x) * 4;
        out[di] = Math.round(rs / opaque);
        out[di + 1] = Math.round(gs / opaque);
        out[di + 2] = Math.round(bs / opaque);
        out[di + 3] = 255;
      }
    }
  }
  return out;
}

function findValleySplit(
  counts: Int32Array,
  lo: number,
  hi: number,
  fallback: number,
): number {
  let minVal = Infinity;
  for (let i = lo; i <= hi; i++) {
    if (counts[i] < minVal) minVal = counts[i];
  }
  let sum = 0;
  let hits = 0;
  for (let i = lo; i <= hi; i++) {
    if (counts[i] === minVal) {
      sum += i;
      hits += 1;
    }
  }
  return hits > 0 ? Math.round(sum / hits) : fallback;
}

function extractRegionBuffer(
  src: Uint8ClampedArray,
  srcW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): RawViewInput {
  const rw = Math.max(1, x1 - x0);
  const rh = Math.max(1, y1 - y0);
  const data = createBuffer(rw, rh);
  for (let y = 0; y < rh; y++) {
    const sy = y0 + y;
    for (let x = 0; x < rw; x++) {
      const si = (sy * srcW + (x0 + x)) * 4;
      const di = (y * rw + x) * 4;
      data[di] = src[si];
      data[di + 1] = src[si + 1];
      data[di + 2] = src[si + 2];
      data[di + 3] = src[si + 3];
    }
  }
  return { data, width: rw, height: rh };
}

/**
 * Slices a generated turnaround sheet into height-locked, bottom-aligned RGBA buffers.
 * - 3x2: six views (row 1: front, right, back / row 2: left, top, bottom)
 * - 2x2: legacy four side views (front, right / back, left)
 * - 1x4: flat four-view strip
 */
export function sliceOrthographicViews(
  sheetData: { data: Uint8ClampedArray; width: number; height: number },
  options: {
    targetSize: number;
    layout?: '2x2' | '3x2' | '1x4';
    referencePixels?: Uint8ClampedArray;
    referenceWidth?: number;
    referenceHeight?: number;
    useReferenceAsFront?: boolean;
    colorLockStrength?: number;
  },
): MultiViewSprites {
  const size = Math.max(16, Math.min(256, Math.round(options.targetSize)));
  const colorLock = options.colorLockStrength ?? 1;
  const layout: '2x2' | '3x2' | '1x4' =
    options.layout ?? (sheetData.width < sheetData.height * 1.8 ? '2x2' : '1x4');

  const rawFrontRef: RawViewInput | null =
    options.useReferenceAsFront &&
    options.referencePixels &&
    options.referenceWidth &&
    options.referenceHeight
      ? {
          data: options.referencePixels,
          width: options.referenceWidth,
          height: options.referenceHeight,
        }
      : null;

  if (layout === '2x2' || layout === '3x2') {
    const cols = layout === '3x2' ? 3 : 2;
    const w = sheetData.width;
    const h = sheetData.height;
    const clean = stripBgIfNeeded(sheetData.data, w, h, true, 28);

    const rowCounts = new Int32Array(h);
    const colCounts = new Int32Array(w);
    for (let y = 0; y < h; y++) {
      let rc = 0;
      for (let x = 0; x < w; x++) {
        if (clean[(y * w + x) * 4 + 3] >= 100) {
          rc += 1;
          colCounts[x] += 1;
        }
      }
      rowCounts[y] = rc;
    }

    const splitY = findValleySplit(
      rowCounts,
      Math.floor(h * 0.35),
      Math.min(h - 1, Math.ceil(h * 0.65)),
      Math.floor(h * 0.5),
    );
    const splitXs: number[] = [];
    for (let c = 1; c < cols; c++) {
      const target = Math.floor((w * c) / cols);
      splitXs.push(
        findValleySplit(
          colCounts,
          Math.max(1, Math.floor(target - w * 0.09)),
          Math.min(w - 1, Math.ceil(target + w * 0.09)),
          target,
        ),
      );
    }

    const cellX0 = (c: number) => (c === 0 ? 0 : splitXs[c - 1]);
    const cellX1 = (c: number) => (c === cols - 1 ? w : splitXs[c]);
    const cell = (r: number, c: number): RawViewInput =>
      extractRegionBuffer(clean, w, cellX0(c), r === 0 ? 0 : splitY, cellX1(c), r === 0 ? splitY : h);

    const sideCells =
      layout === '3x2'
        ? {
            front: cell(0, 0),
            right: cell(0, 1),
            back: cell(0, 2),
            left: cell(1, 0),
          }
        : {
            front: cell(0, 0),
            right: cell(0, 1),
            back: cell(1, 0),
            left: cell(1, 1),
          };
    const views = alignFourViewsUniformHeight(
      { ...sideCells, front: rawFrontRef ?? sideCells.front },
      size,
      {
        removeBg: Boolean(rawFrontRef),
        referencePixels: options.referencePixels,
        colorLockStrength: colorLock,
      },
    );
    if (layout === '2x2') return views;

    const planOptions = {
      removeBg: true,
      bgTolerance: 28,
      referencePixels: options.referencePixels,
      colorLockStrength: colorLock,
    };
    return {
      ...views,
      top: normalizeSingleViewToSquare(cell(1, 1), size, planOptions),
      bottom: normalizeSingleViewToSquare(cell(1, 2), size, planOptions),
    };
  }

  let frames = autoSliceSpriteSheet(sheetData, 4, {
    targetWidth: size,
    targetHeight: size,
    bgTolerance: 28,
    cleanupOrphans: size <= 64,
    outlineStyle: 'none',
    referencePixels: options.referencePixels,
    colorLockMode: colorLock > 0 ? 'transfer_soft' : 'none',
  });

  if (frames.length < 4) {
    frames = pixelizeImageData(
      sheetData,
      {
        targetWidth: size,
        targetHeight: size,
        cols: 4,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 28,
        bgColorHex: '#ffffff',
        quantizeMode: 'none',
        colorCount: 64,
        ditherStrength: 0,
        alignBottomCenter: true,
        cleanupOrphans: size <= 64,
        autoOutline: false,
        autoCropSubject: true,
        keepAspectRatio: true,
        marginPx: 1,
        skipEmptyFrames: false,
      },
      [],
    );
  }

  const pick = (i: number): RawViewInput => ({
    data: frames[i] ? new Uint8ClampedArray(frames[i]) : createBuffer(size, size),
    width: size,
    height: size,
  });

  return alignFourViewsUniformHeight(
    {
      front: rawFrontRef ?? pick(0),
      right: pick(1),
      back: pick(2),
      left: pick(3),
    },
    size,
    {
      removeBg: Boolean(rawFrontRef),
      referencePixels: options.referencePixels,
      colorLockStrength: 0,
    },
  );
}

/**
 * Offline deterministic four-view synthesizer from a single 2D front sprite.
 * Supports up to 256x256 resolution for sharp offline visual-hull carving.
 */
export function synthesizeFallbackFourViews(
  frontPixels: Uint8ClampedArray,
  width: number,
  height: number,
  targetSize = 96,
): MultiViewSprites {
  const size = Math.max(16, Math.min(256, Math.round(targetSize)));
  const bounds = getBoundingBox(frontPixels, width, height);
  const front = createBuffer(size, size);

  if (!bounds.empty) {
    const cleanBox: CropBounds = {
      minX: bounds.minX,
      minY: bounds.minY,
      maxX: bounds.maxX,
      maxY: bounds.maxY,
      w: bounds.width,
      h: bounds.height,
      empty: false,
    };
    front.set(renderCroppedBoxToSquare(frontPixels, width, cleanBox, size));
  }

  // Back view: horizontally mirrored with subtle rear shadow factor
  const back = createBuffer(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const si = (y * size + (size - 1 - x)) * 4;
      if (front[si + 3] < DEFAULT_ALPHA_THRESHOLD) continue;
      const di = (y * size + x) * 4;
      back[di] = Math.round(front[si] * 0.86);
      back[di + 1] = Math.round(front[si + 1] * 0.86);
      back[di + 2] = Math.round(front[si + 2] * 0.9);
      back[di + 3] = 255;
    }
  }

  // Side profiles: compressed silhouette around vertical midline so hull forms rounded depth
  const right = createBuffer(size, size);
  const left = createBuffer(size, size);
  const mid = (size - 1) * 0.5;
  const sideRatio = 0.56;

  for (let y = 0; y < size; y++) {
    let rowMinX = size;
    let rowMaxX = -1;
    for (let x = 0; x < size; x++) {
      if (front[(y * size + x) * 4 + 3] >= DEFAULT_ALPHA_THRESHOLD) {
        if (x < rowMinX) rowMinX = x;
        if (x > rowMaxX) rowMaxX = x;
      }
    }
    if (rowMaxX < rowMinX) continue;
    const rowSpan = Math.max(2, rowMaxX - rowMinX + 1);
    const halfDepth = Math.max(1.5, rowSpan * sideRatio * 0.5);
    const zMin = Math.max(0, Math.floor(mid - halfDepth));
    const zMax = Math.min(size - 1, Math.ceil(mid + halfDepth));

    const coreSampleX = Math.round((rowMinX + rowMaxX) * 0.5);
    const coreIdx = (y * size + coreSampleX) * 4;
    const rightEdgeIdx = (y * size + rowMaxX) * 4;
    const leftEdgeIdx = (y * size + rowMinX) * 4;

    for (let u = zMin; u <= zMax; u++) {
      const t = (u - zMin) / Math.max(1, zMax - zMin);
      const rSrc = t < 0.35 ? rightEdgeIdx : coreIdx;
      const rDi = (y * size + u) * 4;
      right[rDi] = Math.round(front[rSrc] * 0.93);
      right[rDi + 1] = Math.round(front[rSrc + 1] * 0.93);
      right[rDi + 2] = Math.round(front[rSrc + 2] * 0.95);
      right[rDi + 3] = 255;

      const lSrc = t > 0.65 ? leftEdgeIdx : coreIdx;
      const lDi = (y * size + u) * 4;
      left[lDi] = Math.round(front[lSrc] * 0.93);
      left[lDi + 1] = Math.round(front[lSrc + 1] * 0.93);
      left[lDi + 2] = Math.round(front[lSrc + 2] * 0.95);
      left[lDi + 3] = 255;
    }
  }

  return { size, front, right, back, left };
}

export function shiftBufferHorizontal(
  buf: Uint8ClampedArray,
  N: number,
  shiftX: number,
): Uint8ClampedArray {
  if (shiftX === 0) return buf;
  const out = new Uint8ClampedArray(buf.length);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const sx = x - shiftX;
      if (sx < 0 || sx >= N) continue;
      const si = (y * N + sx) * 4;
      const di = (y * N + x) * 4;
      out[di] = buf[si];
      out[di + 1] = buf[si + 1];
      out[di + 2] = buf[si + 2];
      out[di + 3] = buf[si + 3];
    }
  }
  return out;
}

export function findOptimalMirrorShift(
  anchor: Uint8ClampedArray,
  moving: Uint8ClampedArray,
  N: number,
  alphaThresh: number,
  maxShift = 6,
): number {
  let bestShift = 0;
  let bestIou = -1;
  for (let s = -maxShift; s <= maxShift; s++) {
    let inter = 0;
    let union = 0;
    for (let y = 0; y < N; y++) {
      const rowOff = y * N;
      for (let x = 0; x < N; x++) {
        const aOn = anchor[(rowOff + x) * 4 + 3] >= alphaThresh;
        const mx = N - 1 - x - s;
        const mOn = mx >= 0 && mx < N ? moving[(rowOff + mx) * 4 + 3] >= alphaThresh : false;
        if (aOn && mOn) inter += 1;
        if (aOn || mOn) union += 1;
      }
    }
    const iou = union > 0 ? inter / union : 0;
    if (iou > bestIou) {
      bestIou = iou;
      bestShift = s;
    }
  }
  return bestShift;
}
