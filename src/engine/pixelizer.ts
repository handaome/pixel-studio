import { applyAutoOutline, cleanupOrphanPixels } from './drawingTools';
import { extractDiverseReferencePalette } from './palettes';
import {
  centerSpriteContent,
  colorDistance,
  createBuffer,
  defringeBackgroundSpill,
  findNearestPaletteColor,
  findNearestPaletteColorLab,
  getBoundingBox,
  hexToRgba,
  matchColorDistributionLab,
  rgbToLab,
  rgbaToHex,
  setPixel,
  type PaletteLabEntry,
} from './pixelBuffer';
import type { PixelizerOptions, RGBA } from '../types/project';

const BAYER_2X2 = [
  [0, 2],
  [3, 1],
];

export async function loadImageDataFromSource(
  source: File | string,
  maxSourceDimension = 1280,
): Promise<ImageData> {
  const url =
    typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法加载图片数据'));
      el.src = url;
    });
    const rawW = img.naturalWidth || img.width;
    const rawH = img.naturalHeight || img.height;
    const longest = Math.max(rawW, rawH);
    const scale = longest > maxSourceDimension ? maxSourceDimension / longest : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 上下文不可用');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    if (typeof source !== 'string') {
      URL.revokeObjectURL(url);
    }
  }
}

export function detectDominantBgColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string {
  const counts = new Map<string, { count: number; rgba: RGBA }>();
  const sample = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] < 128) return;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const prev = counts.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(key, { count: 1, rgba: [r, g, b, 255] });
    }
  };

  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 24));
  for (let x = 0; x < width; x += stepX) {
    sample(x, 0);
    sample(x, height - 1);
  }
  for (let y = 0; y < height; y += stepY) {
    sample(0, y);
    sample(width - 1, y);
  }

  let best: { count: number; rgba: RGBA } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  return best ? rgbaToHex(best.rgba) : '#ffffff';
}

export function removeBackgroundCornerFlood(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height * 2);
  let head = 0;
  let tail = 0;

  const seedRgba = hexToRgba(detectDominantBgColor(out, width, height));

  const seeds: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
    [Math.floor(width / 2), 0],
    [Math.floor(width / 2), height - 1],
    [0, Math.floor(height / 2)],
    [width - 1, Math.floor(height / 2)],
  ];

  for (const [cx, cy] of seeds) {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
    const idx = cy * width + cx;
    if (visited[idx]) continue;
    const c: RGBA = [out[idx * 4], out[idx * 4 + 1], out[idx * 4 + 2], out[idx * 4 + 3]];
    if (c[3] === 0 || colorDistance(seedRgba, c) <= tolerance * 1.35) {
      visited[idx] = 1;
      queue[tail++] = cx;
      queue[tail++] = cy;
    }
  }

  if (tail === 0) return out;

  while (head < tail) {
    const x = queue[head++];
    const y = queue[head++];
    const idx = y * width + x;
    const curr: RGBA = [out[idx * 4], out[idx * 4 + 1], out[idx * 4 + 2], out[idx * 4 + 3]];
    out[idx * 4 + 3] = 0;

    const neighbors: Array<[number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (visited[nIdx]) continue;
      const nc: RGBA = [
        out[nIdx * 4],
        out[nIdx * 4 + 1],
        out[nIdx * 4 + 2],
        out[nIdx * 4 + 3],
      ];
      const nearSeed = colorDistance(seedRgba, nc) <= tolerance * 1.2;
      const gentleStep =
        curr[3] > 0 &&
        colorDistance(curr, nc) <= tolerance * 0.6 &&
        colorDistance(seedRgba, nc) <= tolerance * 1.4;
      if (nc[3] === 0 || nearSeed || gentleStep) {
        visited[nIdx] = 1;
        queue[tail++] = nx;
        queue[tail++] = ny;
      }
    }
  }

  return out;
}

export function removeBackgroundColorKey(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  targetRgba: RGBA,
  tolerance: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  const total = width * height;
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    if (out[idx + 3] === 0) continue;
    const c: RGBA = [out[idx], out[idx + 1], out[idx + 2], out[idx + 3]];
    if (colorDistance(c, targetRgba) <= tolerance) {
      out[idx + 3] = 0;
    }
  }
  return out;
}

export function buildMedianCutPalette(
  buffers: Uint8ClampedArray[],
  maxColors: number,
): RGBA[] {
  let totalPixels = 0;
  for (const buf of buffers) totalPixels += buf.length >> 2;
  const stride = Math.max(1, Math.floor(totalPixels / 20000));

  const colors: RGBA[] = [];
  for (const buf of buffers) {
    const step = stride * 4;
    for (let i = 0; i < buf.length; i += step) {
      if (buf[i + 3] > 64) {
        colors.push([buf[i], buf[i + 1], buf[i + 2], 255]);
      }
    }
  }
  if (colors.length === 0) return [[0, 0, 0, 255]];

  const buckets: RGBA[][] = [colors];
  const limit = Math.max(2, Math.min(128, maxColors));

  while (buckets.length < limit) {
    let splitIdx = -1;
    let bestRange = -1;
    let bestChannel: 0 | 1 | 2 = 0;

    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (bucket.length <= 1) continue;
      for (const ch of [0, 1, 2] as const) {
        let minV = 255;
        let maxV = 0;
        for (const c of bucket) {
          if (c[ch] < minV) minV = c[ch];
          if (c[ch] > maxV) maxV = c[ch];
        }
        const range = maxV - minV;
        if (range > bestRange) {
          bestRange = range;
          splitIdx = b;
          bestChannel = ch;
        }
      }
    }

    if (splitIdx === -1 || bestRange <= 2) break;
    const chosen = buckets.splice(splitIdx, 1)[0];
    chosen.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(chosen.length / 2);
    buckets.push(chosen.slice(0, mid), chosen.slice(mid));
  }

  return buckets.map((bucket) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const c of bucket) {
      r += c[0];
      g += c[1];
      b += c[2];
    }
    const n = Math.max(1, bucket.length);
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n), 255];
  });
}

function getCellOpaqueBounds(
  src: Uint8ClampedArray,
  srcW: number,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
): { minX: number; minY: number; maxX: number; maxY: number; empty: boolean } {
  let minX = cellX + cellW;
  let minY = cellY + cellH;
  let maxX = cellX - 1;
  let maxY = cellY - 1;

  for (let y = cellY; y < cellY + cellH; y++) {
    for (let x = cellX; x < cellX + cellW; x++) {
      const a = src[(y * srcW + x) * 4 + 3];
      if (a >= 110) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { minX: cellX, minY: cellY, maxX: cellX, maxY: cellY, empty: true };
  }
  return { minX, minY, maxX, maxY, empty: false };
}

function applyContrast(r: number, g: number, b: number, boost: number): [number, number, number] {
  if (Math.abs(boost) < 0.01) return [r, g, b];
  const factor = 1 + boost;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return [
    clamp((r - 128) * factor + 128),
    clamp((g - 128) * factor + 128),
    clamp((b - 128) * factor + 128),
  ];
}

function downsampleCellToPixelArt(
  src: Uint8ClampedArray,
  srcW: number,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
  dstW: number,
  dstH: number,
  opts: {
    autoCropSubject: boolean;
    keepAspectRatio: boolean;
    marginPx: number;
    alignBottomCenter: boolean;
    contrastBoost: number;
  },
): Uint8ClampedArray {
  const out = createBuffer(dstW, dstH);

  let cropX = cellX;
  let cropY = cellY;
  let cropW = cellW;
  let cropH = cellH;

  if (opts.autoCropSubject) {
    const bounds = getCellOpaqueBounds(src, srcW, cellX, cellY, cellW, cellH);
    if (bounds.empty) return out;
    cropX = bounds.minX;
    cropY = bounds.minY;
    cropW = bounds.maxX - bounds.minX + 1;
    cropH = bounds.maxY - bounds.minY + 1;
  }

  let drawX = 0;
  let drawY = 0;
  let drawW = dstW;
  let drawH = dstH;

  if (opts.keepAspectRatio) {
    const margin = Math.max(0, Math.min(Math.floor(Math.min(dstW, dstH) / 4), opts.marginPx));
    const availW = Math.max(1, dstW - margin * 2);
    const availH = Math.max(1, dstH - margin * 2);
    const scale = Math.min(availW / cropW, availH / cropH);
    drawW = Math.max(1, Math.min(availW, Math.round(cropW * scale)));
    drawH = Math.max(1, Math.min(availH, Math.round(cropH * scale)));
    drawX = Math.floor((dstW - drawW) / 2);
    drawY = opts.alignBottomCenter
      ? Math.max(0, dstH - margin - drawH)
      : Math.floor((dstH - drawH) / 2);
  }

  for (let y = 0; y < drawH; y++) {
    const sy0 = cropY + Math.floor((y * cropH) / drawH);
    const sy1 = Math.max(sy0, cropY + Math.floor(((y + 1) * cropH) / drawH) - 1);
    for (let x = 0; x < drawW; x++) {
      const sx0 = cropX + Math.floor((x * cropW) / drawW);
      const sx1 = Math.max(sx0, cropX + Math.floor(((x + 1) * cropW) / drawW) - 1);

      let opaqueWeight = 0;
      let totalWeight = 0;
      const cx = (sx0 + sx1) / 2;
      const cy = (sy0 + sy1) / 2;
      const bins = new Map<string, { r: number; g: number; b: number; w: number }>();

      for (let sy = sy0; sy <= sy1; sy++) {
        for (let sx = sx0; sx <= sx1; sx++) {
          const idx = (sy * srcW + sx) * 4;
          const a = src[idx + 3];
          const dist = Math.abs(sx - cx) + Math.abs(sy - cy);
          const weight = dist < 0.75 ? 2 : 1;
          totalWeight += weight;

          if (a >= 110) {
            opaqueWeight += weight;
            const r = src[idx];
            const g = src[idx + 1];
            const b = src[idx + 2];
            const key = `${r >> 4},${g >> 4},${b >> 4}`;
            const prev = bins.get(key);
            if (prev) {
              prev.r += r * weight;
              prev.g += g * weight;
              prev.b += b * weight;
              prev.w += weight;
            } else {
              bins.set(key, { r: r * weight, g: g * weight, b: b * weight, w: weight });
            }
          }
        }
      }

      if (opaqueWeight * 2 >= totalWeight && bins.size > 0) {
        let best: { r: number; g: number; b: number; w: number } | null = null;
        for (const entry of bins.values()) {
          if (!best || entry.w > best.w) best = entry;
        }
        if (best) {
          const [cr, cg, cb] = applyContrast(
            Math.round(best.r / best.w),
            Math.round(best.g / best.w),
            Math.round(best.b / best.w),
            opts.contrastBoost,
          );
          setPixel(out, dstW, dstH, drawX + x, drawY + y, [cr, cg, cb, 255]);
        }
      }
    }
  }
  return out;
}

export function pixelizeImageData(
  imageData: { data: Uint8ClampedArray; width: number; height: number },
  options: PixelizerOptions,
  activePaletteHex: string[],
): Uint8ClampedArray[] {
  let cleanData: Uint8ClampedArray = new Uint8ClampedArray(imageData.data);
  if (options.removeBgMode === 'cornerFlood') {
    cleanData = removeBackgroundCornerFlood(
      cleanData,
      imageData.width,
      imageData.height,
      options.bgTolerance,
    );
  } else if (options.removeBgMode === 'colorKey') {
    cleanData = removeBackgroundColorKey(
      cleanData,
      imageData.width,
      imageData.height,
      hexToRgba(options.bgColorHex),
      options.bgTolerance,
    );
  }

  const cols = Math.max(1, Math.min(16, Math.round(options.cols)));
  const rows = Math.max(1, Math.min(16, Math.round(options.rows)));
  const cellW = Math.max(1, Math.floor(imageData.width / cols));
  const cellH = Math.max(1, Math.floor(imageData.height / rows));

  const autoCropSubject = options.autoCropSubject ?? true;
  const keepAspectRatio = options.keepAspectRatio ?? true;
  const marginPx = options.marginPx ?? 1;
  const skipEmpty = cols * rows > 1 && (options.skipEmptyFrames ?? true);
  const contrastBoost = options.contrastBoost ?? 0;

  const rawFrames: Uint8ClampedArray[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let frame = downsampleCellToPixelArt(
        cleanData,
        imageData.width,
        c * cellW,
        r * cellH,
        cellW,
        cellH,
        options.targetWidth,
        options.targetHeight,
        {
          autoCropSubject,
          keepAspectRatio,
          marginPx,
          alignBottomCenter: options.alignBottomCenter,
          contrastBoost,
        },
      );
      if (skipEmpty && getBoundingBox(frame, options.targetWidth, options.targetHeight).empty) {
        continue;
      }
      if (options.alignBottomCenter && !keepAspectRatio) {
        frame = centerSpriteContent(frame, options.targetWidth, options.targetHeight, true);
      }
      rawFrames.push(frame);
    }
  }

  if (rawFrames.length === 0) {
    rawFrames.push(createBuffer(options.targetWidth, options.targetHeight));
  }

  let quantPalette: RGBA[] = [];
  if (options.quantizeMode === 'palette') {
    quantPalette = activePaletteHex.map((h) => hexToRgba(h));
  } else if (options.quantizeMode === 'medianCut') {
    quantPalette = buildMedianCutPalette(rawFrames, options.colorCount);
  }

  const outlineStyle = options.outlineStyle ?? (options.autoOutline ? 'dark' : 'none');

  return rawFrames.map((frame) => {
    let processed: Uint8ClampedArray = frame;
    if (quantPalette.length > 0) {
      const q = new Uint8ClampedArray(processed.length);
      for (let y = 0; y < options.targetHeight; y++) {
        for (let x = 0; x < options.targetWidth; x++) {
          const idx = (y * options.targetWidth + x) * 4;
          if (processed[idx + 3] === 0) continue;
          const bayer = (BAYER_2X2[y & 1][x & 1] - 1.5) * 28 * options.ditherStrength;
          const candidate: RGBA = [
            Math.max(0, Math.min(255, Math.round(processed[idx] + bayer))),
            Math.max(0, Math.min(255, Math.round(processed[idx + 1] + bayer))),
            Math.max(0, Math.min(255, Math.round(processed[idx + 2] + bayer))),
            255,
          ];
          const snapped = findNearestPaletteColor(candidate, quantPalette);
          q[idx] = snapped[0];
          q[idx + 1] = snapped[1];
          q[idx + 2] = snapped[2];
          q[idx + 3] = 255;
        }
      }
      processed = q;
    }

    if (options.cleanupOrphans) {
      processed = cleanupOrphanPixels(processed, options.targetWidth, options.targetHeight);
    }
    if (outlineStyle === 'dark' || outlineStyle === 'tinted') {
      processed = applyAutoOutline(processed, options.targetWidth, options.targetHeight, outlineStyle);
    }
    return processed;
  });
}

export type ColorLockMode = 'transfer_soft' | 'strict_palette' | 'transfer_only' | 'none';

/**
 * Smart valley-detection sprite sheet slicer for AI-generated or uneven sprite sheets.
 * Automatically locates whitespace gaps between characters, normalizes scale across frames,
 * aligns bottom baselines, defringes background spill, and calibrates CIELAB color distribution
 * against the original reference sprite.
 */
export function autoSliceSpriteSheet(
  imageData: { data: Uint8ClampedArray; width: number; height: number },
  expectedCount: number,
  options: {
    targetWidth: number;
    targetHeight: number;
    bgTolerance?: number;
    cleanupOrphans?: boolean;
    outlineStyle?: 'none' | 'dark' | 'tinted';
    referencePixels?: Uint8ClampedArray;
    colorLockMode?: ColorLockMode;
  },
  referencePaletteHex?: string[],
): Uint8ClampedArray[] {
  const w = imageData.width;
  const h = imageData.height;
  const bgHex = detectDominantBgColor(imageData.data, w, h);
  const bgRgba = hexToRgba(bgHex);
  const cleanData = removeBackgroundCornerFlood(
    new Uint8ClampedArray(imageData.data),
    w,
    h,
    options.bgTolerance ?? 38,
  );

  // Vertical projection of opaque pixels
  const colCounts = new Int32Array(w);
  let spanMinX = w;
  let spanMaxX = -1;
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = 0; y < h; y++) {
      if (cleanData[(y * w + x) * 4 + 3] >= 110) c++;
    }
    colCounts[x] = c;
    if (c > 0) {
      if (x < spanMinX) spanMinX = x;
      if (x > spanMaxX) spanMaxX = x;
    }
  }

  if (spanMaxX < spanMinX) {
    return [createBuffer(options.targetWidth, options.targetHeight)];
  }

  const count = Math.max(1, Math.min(16, Math.round(expectedCount)));
  const spanW = spanMaxX - spanMinX + 1;
  const splits: number[] = [spanMinX];

  if (count > 1) {
    const approxCellW = spanW / count;
    for (let k = 1; k < count; k++) {
      const ideal = Math.round(spanMinX + k * approxCellW);
      const searchR = Math.max(2, Math.floor(approxCellW * 0.34));
      const lo = Math.max(splits[splits.length - 1] + 2, ideal - searchR);
      const hi = Math.min(spanMaxX - 1, ideal + searchR);

      let minCount = Infinity;
      for (let x = lo; x <= hi; x++) {
        if (colCounts[x] < minCount) minCount = colCounts[x];
      }

      let sumX = 0;
      let hits = 0;
      for (let x = lo; x <= hi; x++) {
        if (colCounts[x] === minCount) {
          sumX += x;
          hits++;
        }
      }
      splits.push(hits > 0 ? Math.round(sumX / hits) : ideal);
    }
  }
  splits.push(spanMaxX + 1);

  interface CellBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    w: number;
    h: number;
  }
  const boxes: CellBox[] = [];
  for (let i = 0; i < splits.length - 1; i++) {
    const x0 = splits[i];
    const x1 = splits[i + 1];
    if (x1 <= x0) continue;
    const b = getCellOpaqueBounds(cleanData, w, x0, 0, x1 - x0, h);
    if (!b.empty) {
      boxes.push({
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY,
        w: b.maxX - b.minX + 1,
        h: b.maxY - b.minY + 1,
      });
    }
  }

  if (boxes.length === 0) {
    return [createBuffer(options.targetWidth, options.targetHeight)];
  }

  // Uniform scale across all cells to prevent frame-to-frame size jitter
  const sortedH = [...boxes].map((b) => b.h).sort((a, b) => a - b);
  const sortedW = [...boxes].map((b) => b.w).sort((a, b) => a - b);
  const refH = Math.max(sortedH[Math.floor(sortedH.length / 2)], ...sortedH.map((x) => x * 0.9));
  const refW = Math.max(sortedW[Math.floor(sortedW.length / 2)], ...sortedW.map((x) => x * 0.9));
  const margin = Math.max(1, Math.min(4, Math.round(Math.min(options.targetWidth, options.targetHeight) / 48)));
  const availW = Math.max(1, options.targetWidth - margin * 2);
  const availH = Math.max(1, options.targetHeight - margin * 2);
  const uniformScale = Math.min(availW / refW, availH / refH);

  // Center-weighted dominant color block downsampling + background spill defringing per frame
  const rawFrames: Uint8ClampedArray[] = boxes.map((box) => {
    const out = createBuffer(options.targetWidth, options.targetHeight);
    const drawW = Math.max(1, Math.min(availW, Math.round(box.w * uniformScale)));
    const drawH = Math.max(1, Math.min(availH, Math.round(box.h * uniformScale)));
    const drawX = Math.floor((options.targetWidth - drawW) / 2);
    const drawY = Math.max(0, options.targetHeight - margin - drawH);

    for (let y = 0; y < drawH; y++) {
      const sy0 = box.minY + Math.floor((y * box.h) / drawH);
      const sy1 = Math.max(sy0, Math.min(box.maxY, box.minY + Math.floor(((y + 1) * box.h) / drawH) - 1));
      for (let x = 0; x < drawW; x++) {
        const sx0 = box.minX + Math.floor((x * box.w) / drawW);
        const sx1 = Math.max(sx0, Math.min(box.maxX, box.minX + Math.floor(((x + 1) * box.w) / drawW) - 1));

        let opaqueW = 0;
        let totalW = 0;
        const cx = (sx0 + sx1) / 2;
        const cy = (sy0 + sy1) / 2;
        const bins = new Map<string, { r: number; g: number; b: number; w: number }>();

        for (let sy = sy0; sy <= sy1; sy++) {
          for (let sx = sx0; sx <= sx1; sx++) {
            const sOff = (sy * w + sx) * 4;
            const a = cleanData[sOff + 3];
            const dist = Math.abs(sx - cx) + Math.abs(sy - cy);
            const weight = dist < 0.75 ? 2 : 1;
            totalW += weight;
            if (a >= 110) {
              opaqueW += weight;
              const r = cleanData[sOff];
              const g = cleanData[sOff + 1];
              const b = cleanData[sOff + 2];
              const key = `${r >> 4},${g >> 4},${b >> 4}`;
              const prev = bins.get(key);
              if (prev) {
                prev.r += r * weight;
                prev.g += g * weight;
                prev.b += b * weight;
                prev.w += weight;
              } else {
                bins.set(key, { r: r * weight, g: g * weight, b: b * weight, w: weight });
              }
            }
          }
        }

        if (opaqueW * 2 >= totalW && bins.size > 0) {
          let best: { r: number; g: number; b: number; w: number } | null = null;
          for (const entry of bins.values()) {
            if (!best || entry.w > best.w) best = entry;
          }
          if (best) {
            setPixel(out, options.targetWidth, options.targetHeight, drawX + x, drawY + y, [
              Math.round(best.r / best.w),
              Math.round(best.g / best.w),
              Math.round(best.b / best.w),
              255,
            ]);
          }
        }
      }
    }

    return defringeBackgroundSpill(out, options.targetWidth, options.targetHeight, bgRgba, 52);
  });

  const lockMode: ColorLockMode = options.colorLockMode ?? 'transfer_soft';
  const effectivePaletteHex =
    referencePaletteHex && referencePaletteHex.length > 0
      ? referencePaletteHex
      : options.referencePixels
        ? extractDiverseReferencePalette(options.referencePixels, 128)
        : [];

  const paletteLab: PaletteLabEntry[] = effectivePaletteHex.map((hex) => {
    const rgba = hexToRgba(hex);
    return { rgba, lab: rgbToLab(rgba[0], rgba[1], rgba[2]) };
  });

  const outlineStyle = options.outlineStyle ?? 'none';

  return rawFrames.map((frame) => {
    let processed: Uint8ClampedArray = frame;

    if (lockMode !== 'none') {
      // Step A: Global CIELAB exposure & color cast calibration against reference sprite
      if (options.referencePixels) {
        processed = matchColorDistributionLab(processed, options.referencePixels, 0.85);
      }

      // Step B: Perceptual CIELAB palette locking
      if (paletteLab.length > 0 && (lockMode === 'strict_palette' || lockMode === 'transfer_soft')) {
        const q = new Uint8ClampedArray(processed.length);
        for (let i = 0; i < processed.length; i += 4) {
          if (processed[i + 3] === 0) continue;
          const orig: RGBA = [processed[i], processed[i + 1], processed[i + 2], 255];
          const match = findNearestPaletteColorLab(orig, paletteLab);

          if (lockMode === 'strict_palette') {
            q[i] = match.rgba[0];
            q[i + 1] = match.rgba[1];
            q[i + 2] = match.rgba[2];
            q[i + 3] = 255;
          } else {
            // Soft lock: snap closely matching hues 1:1 to reference palette, smooth blend moderate ones
            const blend = match.dist <= 14 ? 1 : match.dist <= 28 ? 1 - (match.dist - 14) / 16 : 0;
            q[i] = Math.round(orig[0] * (1 - blend) + match.rgba[0] * blend);
            q[i + 1] = Math.round(orig[1] * (1 - blend) + match.rgba[1] * blend);
            q[i + 2] = Math.round(orig[2] * (1 - blend) + match.rgba[2] * blend);
            q[i + 3] = 255;
          }
        }
        processed = q;
      }
    }

    if (options.cleanupOrphans ?? true) {
      processed = cleanupOrphanPixels(processed, options.targetWidth, options.targetHeight);
    }
    if (outlineStyle === 'dark' || outlineStyle === 'tinted') {
      processed = applyAutoOutline(processed, options.targetWidth, options.targetHeight, outlineStyle);
    }
    return processed;
  });
}

export function createDemoSampleImageData(kind: 'hero' | 'slime' | 'sheet4'): {
  imageData: ImageData;
  previewUrl: string;
  suggestedCols: number;
  suggestedRows: number;
  label: string;
} {
  const canvas = document.createElement('canvas');
  const drawHeroAt = (ctx: CanvasRenderingContext2D, ox: number, oy: number, stride: number, bob: number) => {
    ctx.save();
    ctx.translate(ox, oy + bob);
    // Cape
    ctx.fillStyle = '#b91c1c';
    ctx.beginPath();
    ctx.moveTo(-22, -16);
    ctx.lineTo(-34, 34);
    ctx.lineTo(-4, 34);
    ctx.closePath();
    ctx.fill();

    // Legs
    ctx.fillStyle = '#334155';
    ctx.fillRect(-14 - stride, 22, 12, 26);
    ctx.fillRect(4 + stride, 22, 12, 26);
    ctx.fillStyle = '#92400e';
    ctx.fillRect(-15 - stride, 42, 14, 10);
    ctx.fillRect(3 + stride, 42, 14, 10);

    // Armor Torso
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(-18, -14, 36, 38);
    ctx.fillStyle = '#93c5fd';
    ctx.fillRect(-14, -10, 14, 14);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-18, 12, 36, 7);

    // Arms & Sword
    ctx.fillStyle = '#fbd3b0';
    ctx.fillRect(-26 + stride * 0.6, -8, 10, 24);
    ctx.fillRect(18 - stride * 0.6, -8, 10, 24);
    ctx.fillStyle = '#cbd5e1';
    ctx.save();
    ctx.translate(26 - stride * 0.6, 6);
    ctx.rotate(-0.45);
    ctx.fillRect(-3, -44, 7, 42);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-9, -4, 19, 6);
    ctx.restore();

    // Head & Hair
    ctx.fillStyle = '#fbd3b0';
    ctx.beginPath();
    ctx.arc(0, -34, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(0, -39, 21, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(4, -36, 4, 7);
    ctx.fillRect(12, -36, 4, 7);
    ctx.restore();
  };

  if (kind === 'hero') {
    canvas.width = 192;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 192, 192);
    drawHeroAt(ctx, 92, 106, 0, 0);
    return {
      imageData: ctx.getImageData(0, 0, 192, 192),
      previewUrl: canvas.toDataURL('image/png'),
      suggestedCols: 1,
      suggestedRows: 1,
      label: '勇者插画原图',
    };
  }

  if (kind === 'slime') {
    canvas.width = 192;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 192, 192);
    const grad = ctx.createRadialGradient(78, 86, 12, 96, 112, 68);
    grad.addColorStop(0, '#6ee7b7');
    grad.addColorStop(0.65, '#10b981');
    grad.addColorStop(1, '#047857');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(34, 140);
    ctx.quadraticCurveTo(32, 66, 96, 62);
    ctx.quadraticCurveTo(160, 66, 158, 140);
    ctx.quadraticCurveTo(96, 156, 34, 140);
    ctx.fill();
    ctx.fillStyle = '#ecfdf5';
    ctx.beginPath();
    ctx.ellipse(68, 86, 14, 7, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(72, 102, 10, 16);
    ctx.fillRect(110, 102, 10, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(74, 104, 4, 4);
    ctx.fillRect(112, 104, 4, 4);
    return {
      imageData: ctx.getImageData(0, 0, 192, 192),
      previewUrl: canvas.toDataURL('image/png'),
      suggestedCols: 1,
      suggestedRows: 1,
      label: '水晶史莱姆原画',
    };
  }

  // sheet4
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 512, 128);
  const strides = [-8, 0, 8, 0];
  const bobs = [0, -5, 0, -5];
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(i * 128 + 64, 68);
    ctx.scale(0.85, 0.85);
    drawHeroAt(ctx, 0, 0, strides[i], bobs[i]);
    ctx.restore();
  }
  return {
    imageData: ctx.getImageData(0, 0, 512, 128),
    previewUrl: canvas.toDataURL('image/png'),
    suggestedCols: 4,
    suggestedRows: 1,
    label: '4帧行走精灵表',
  };
}
