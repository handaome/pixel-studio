import {
  createBuffer,
} from './pixelBuffer';
import {
  getOpaqueCropBounds,
  DEFAULT_ALPHA_THRESHOLD,
} from './viewSheet';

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
