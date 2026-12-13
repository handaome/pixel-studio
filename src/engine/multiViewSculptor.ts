import * as THREE from 'three';
import {
  createBuffer,
  defringeBackgroundSpill,
  getBoundingBox,
  hexToRgba,
  labDistance,
  matchColorDistributionLab,
  rgbToLab,
  type LAB,
} from './pixelBuffer';
import {
  autoSliceSpriteSheet,
  detectDominantBgColor,
  pixelizeImageData,
  removeBackgroundCornerFlood,
} from './pixelizer';
import type {
  MultiViewSprites,
  SculptCarveMode,
  SculptSurfaceMode,
  SculptSymmetryMode,
} from '../types/project';

export interface MultiViewVoxelResult {
  geometry: THREE.BufferGeometry;
  voxelCount: number;
  triangleCount: number;
  resolution: number;
}

const DEFAULT_ALPHA_THRESHOLD = 48;

function backgroundClause(transparentBg: boolean, edgeTail: string): string {
  if (!transparentBg) {
    return `Unlit flat solid pure white #FFFFFF background, ${edgeTail}.`;
  }
  return (
    `Fully transparent RGBA background (alpha 0): do NOT paint any white, gray, or colored backdrop. ` +
    `Every opening you can see through — holes, hollow interiors, see-through gaps, empty window frames — must also stay fully transparent (alpha 0), never filled with white or any opaque color. ` +
    `Zero drop shadows, ${edgeTail}.`
  );
}

/**
 * Builds an orthographic turnaround prompt for Gemini / OpenAI / SD.
 * Defaults to a 3x2 six-cell grid: 4 side elevations + top + bottom plan views.
 * transparentBg asks models that support RGBA output (Seedream 5.5) to cut the
 * backdrop and see-through cavities to alpha 0 instead of painting white.
 */
export function buildOrthographicMultiViewPrompt(
  userNotes = '',
  paletteHints: string[] = [],
  layout: '2x2' | '3x2' | '1x4' = '3x2',
  transparentBg = false,
): string {
  const extra = userNotes.trim() ? ` Subject details: ${userNotes.trim()}.` : '';

  if (layout === '3x2') {
    const paletteClause =
      paletteHints.length > 0
        ? ` Key reference hex colors to preserve faithfully across all 6 views: ${paletteHints.slice(0, 10).join(', ')}.`
        : '';
    return (
      `Create a high-definition orthographic 3x2 six-cell turnaround sheet of the EXACT character, building, or object from the reference image (NO grid lines, NO text labels, NO borders): ` +
      `Top row, left to right: [1. Front view (pure 0-deg straight-on front elevation) | 2. Right side profile (pure 90-deg right elevation, facing left) | 3. Back view (pure 180-deg straight-on rear elevation)]. ` +
      `Bottom row, left to right: [4. Left side profile (pure 90-deg left elevation, facing right) | 5. Top plan view (90-deg looking straight down; the FRONT facade faces the BOTTOM edge of its cell, BACK faces TOP, LEFT on LEFT, RIGHT on RIGHT) | 6. Bottom plan view (90-deg looking straight up; a 180-deg rotation of the top plan: the FRONT facade faces the TOP edge of its cell, BACK faces BOTTOM, LEFT on RIGHT, RIGHT on LEFT)].${extra} ` +
      `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, convert ALL 6 cells into pure flat orthographic projections (zero perspective vanishing lines, NO side walls visible in Front or Back views, perfectly horizontal baselines and eaves). ` +
      `Maintain exact identical vertical height and ground baseline across the 4 side views; preserve exact reference colors, material details, and proportions in every cell.${paletteClause} ` +
      backgroundClause(transparentBg, 'sharp edges')
    );
  }

  const paletteClause =
    paletteHints.length > 0
      ? ` Key reference hex colors to preserve faithfully across all 4 views: ${paletteHints.slice(0, 10).join(', ')}.`
      : '';

  if (layout === '1x4') {
    return (
      `Create an orthographic 1x4 turnaround sheet of the EXACT character, building, or object from the reference image, ` +
      `arranged in 4 evenly spaced non-overlapping flat orthographic elevations in STRICT left-to-right order: ` +
      `[1. Front view (0-deg straight-on) | 2. Right side profile (90-deg facing left) | 3. Back view (180-deg straight-on rear) | 4. Left side profile (90-deg facing right)].${extra} ` +
      `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, flatten EVERY view into a pure 0/90/180/270-degree flat orthographic elevation (NO perspective tilt, NO side walls visible in Front or Back views, horizontal rooflines and ground baseline). ` +
      `Keep exact identical vertical height, roof/head peak, and ground baseline across all 4 views; preserve exact reference colors, textures, and proportions.${paletteClause} ` +
      `Unlit flat solid pure white #FFFFFF background, zero drop shadows, crisp edges with no blur.`
    );
  }

  return (
    `Create a high-definition orthographic 2x2 square turnaround sheet of the EXACT character, building, or object from the reference image (NO grid lines, NO text labels, NO borders): ` +
    `Top-Left: Front view (pure 0-deg straight-on front elevation) | Top-Right: Right side profile (pure 90-deg right elevation, facing left) | Bottom-Left: Back view (pure 180-deg straight-on rear elevation) | Bottom-Right: Left side profile (pure 90-deg left elevation, facing right).${extra} ` +
    `STRICT ORTHOGRAPHIC CONVERSION RULES: Even if the reference image is in 3/4 or isometric perspective, convert ALL 4 quadrants into pure flat orthographic elevations (zero perspective vanishing lines, NO side walls visible in Front or Back views, perfectly horizontal baselines and eaves). ` +
    `Maintain exact identical vertical height and ground baseline across all 4 views; preserve exact reference colors, material details, and proportions.${paletteClause} ` +
    `Unlit flat solid pure white #FFFFFF background, zero drop shadows, sharp edges.`
  );
}

/**
 * Builds a dedicated full-frame orthographic elevation prompt for one specific angle,
 * explicitly flattening any 3/4 or isometric reference into strict 0/90/180/270-deg or Top-Down projection,
 * optionally anchoring to a second Front orthographic reference image.
 */
export function buildSingleOrthographicViewPrompt(
  angle: 'front' | 'right' | 'back' | 'left' | 'top' | 'bottom',
  userNotes = '',
  paletteHints: string[] = [],
  hasAnchorFront = false,
  transparentBg = false,
): string {
  const angleDesc =
    angle === 'front'
      ? 'STRICT 0-degree STRAIGHT-ON FRONT ORTHOGRAPHIC ELEVATION (flattened head-on front facade/body, zero perspective angle, NO side walls visible)'
      : angle === 'right'
        ? 'STRICT 90-degree RIGHT SIDE ORTHOGRAPHIC PROFILE (flattened pure side view facing strictly LEFT, horizontal baseline, zero perspective)'
        : angle === 'back'
          ? 'STRICT 180-degree REAR BACK ORTHOGRAPHIC ELEVATION (looking straight-on at the back facade/cloak/rear details, zero perspective, NO side walls visible)'
          : angle === 'left'
            ? 'STRICT 90-degree LEFT SIDE ORTHOGRAPHIC PROFILE (flattened pure side view facing strictly RIGHT, horizontal baseline, zero perspective)'
            : angle === 'top'
              ? 'STRICT 90-degree TOP-DOWN ORTHOGRAPHIC PLAN VIEW (looking straight down from directly above; the FRONT facade faces the BOTTOM edge of the image, BACK faces TOP, LEFT on LEFT, RIGHT on RIGHT; flat orthographic roof/head plan with zero perspective tilt)'
              : 'STRICT 90-degree BOTTOM-UP ORTHOGRAPHIC PLAN VIEW (looking straight up from directly below; a 180-degree rotation of the top plan: the FRONT facade faces the TOP edge of the image, BACK faces BOTTOM, LEFT on RIGHT, RIGHT on LEFT; flat orthographic footprint plan, soles/underside details, zero perspective tilt)';
  const anchorClause =
    hasAnchorFront && angle !== 'front'
      ? ` MULTI-IMAGE ANCHOR RULE: Image 1 is the original concept reference; Image 2 is the exact straight-on Front orthographic elevation. Match Image 2's EXACT vertical roofline, eave height, window/door level, shoulder/waist/boot heights, and ground baseline.`
      : '';
  const extra = userNotes.trim() ? ` Subject details: ${userNotes.trim()}.` : '';
  const paletteClause =
    paletteHints.length > 0
      ? ` Preserve these exact reference hex colors: ${paletteHints.slice(0, 10).join(', ')}.`
      : '';

  return (
    `Redraw the EXACT character, building, or object from the reference image as a single full-frame ${angleDesc}.${anchorClause}${extra} ` +
    `CRITICAL: Even if the reference image is angled (3/4 or isometric), convert it into a true flat orthographic projection with perfectly horizontal base and parallel vertical edges. ` +
    `Fill ~85% of the canvas cleanly centered with crisp high-definition detail, preserving exact proportions, height, colors, windows/armor/items, and shading style.${paletteClause} ` +
    backgroundClause(transparentBg, 'zero text or borders')
  );
}

/**
 * Generates a pixel-aligned orthographic grayscale depth map prompt from the aligned
 * Front elevation so same-color local protrusions (lanterns, porch brackets, front steps)
 * are cleanly separated from the recessed wall or torso behind them.
 */
export function buildFrontDepthMapPrompt(userNotes = ''): string {
  const extra = userNotes.trim() ? ` Subject details: ${userNotes.trim()}.` : '';
  return (
    `Convert the reference front orthographic image into an EXACT pixel-aligned grayscale DEPTH MAP.${extra} ` +
    `STRICT DEPTH ENCODING: pure pitch-black #000000 background; ` +
    `BRIGHTEST WHITE (#FFFFFF to #D8D8D8) for foreground elements that protrude closest toward the viewer (hanging lanterns, front steps, overhanging roof eaves, porch pillars, held weapons/arms); ` +
    `MEDIUM GRAY (#787878 to #989898) for the main flat facade wall or torso plane; ` +
    `DARK GRAY (#383838 to #585858) for recessed windows, doorways, and inner alcoves. ` +
    `Keep exact 1:1 silhouette alignment with the reference image, smooth shading per depth layer, zero text, zero borders.`
  );
}

/**
 * Maps a generated or uploaded grayscale depth image 1:1 onto the opaque bounding box
 * and alpha silhouette of the normalized Front view.
 */
export function normalizeFrontDepthToFrontMask(
  depthImg: { data: Uint8ClampedArray; width: number; height: number },
  frontMask: Uint8ClampedArray,
  targetSize: number,
): Uint8ClampedArray {
  const size = Math.max(16, Math.min(256, Math.round(targetSize)));
  const out = createBuffer(size, size);
  const dstBox = getOpaqueCropBounds(frontMask, size, 0, 0, size, size, DEFAULT_ALPHA_THRESHOLD);
  if (dstBox.empty) return out;

  const dw = depthImg.width;
  const dh = depthImg.height;
  // Detect whether corners are transparent, black, or bright white
  const cornerIdx = 0;
  const cornerLuma =
    0.299 * depthImg.data[cornerIdx] +
    0.587 * depthImg.data[cornerIdx + 1] +
    0.114 * depthImg.data[cornerIdx + 2];
  const cornerAlpha = depthImg.data[cornerIdx + 3];
  const whiteBg = cornerAlpha >= 128 && cornerLuma > 230;

  let minX = dw;
  let minY = dh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const i = (y * dw + x) * 4;
      const a = depthImg.data[i + 3];
      if (a < 48) continue;
      const luma = 0.299 * depthImg.data[i] + 0.587 * depthImg.data[i + 1] + 0.114 * depthImg.data[i + 2];
      const isFg = whiteBg ? luma < 228 : luma > 16;
      if (isFg) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const srcX0 = maxX >= minX ? minX : 0;
  const srcY0 = maxY >= minY ? minY : 0;
  const srcW = maxX >= minX ? maxX - minX + 1 : dw;
  const srcH = maxY >= minY ? maxY - minY + 1 : dh;

  for (let y = dstBox.minY; y <= dstBox.maxY; y++) {
    const ty = (y - dstBox.minY) / Math.max(1, dstBox.h - 1);
    const sy = Math.min(dh - 1, Math.max(0, Math.round(srcY0 + ty * (srcH - 1))));
    for (let x = dstBox.minX; x <= dstBox.maxX; x++) {
      const di = (y * size + x) * 4;
      if (frontMask[di + 3] < DEFAULT_ALPHA_THRESHOLD) continue;
      const tx = (x - dstBox.minX) / Math.max(1, dstBox.w - 1);
      const sx = Math.min(dw - 1, Math.max(0, Math.round(srcX0 + tx * (srcW - 1))));
      const si = (sy * dw + sx) * 4;
      const luma = Math.round(
        0.299 * depthImg.data[si] + 0.587 * depthImg.data[si + 1] + 0.114 * depthImg.data[si + 2],
      );
      out[di] = luma;
      out[di + 1] = luma;
      out[di + 2] = luma;
      out[di + 3] = 255;
    }
  }

  return out;
}

interface CropBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  empty: boolean;
}

function getOpaqueCropBounds(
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

function resampleRgbaClean(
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

function shiftBufferHorizontal(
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

function findOptimalMirrorShift(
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
