import { cloneBuffer, createBuffer, getPixel, setPixel } from './pixelBuffer';
import type { BoundingBox, RGBA } from '../types/project';

function colorsEqual(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const a = getPixel(buf, w, h, x1, y1);
  const b = getPixel(buf, w, h, x2, y2);
  if (a[3] === 0 && b[3] === 0) return true;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/**
 * RotSprite-inspired pixel-art rotation:
 * 1) 3x upscale with majority corner smoothing (preserves crisp diagonal edges)
 * 2) Inverse nearest-neighbor rotation around (pivotX, pivotY)
 * 3) 3x downsample picking center-weighted / most frequent opaque color
 */
export function rotatePixelArt(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  angleDeg: number,
  pivotX: number,
  pivotY: number,
  partMap?: Uint8Array,
): { pixels: Uint8ClampedArray; partMap?: Uint8Array } {
  const normAngle = ((angleDeg % 360) + 360) % 360;
  if (Math.abs(angleDeg) < 0.5 || normAngle < 0.5 || normAngle > 359.5) {
    return {
      pixels: cloneBuffer(buf),
      partMap: partMap ? new Uint8Array(partMap) : undefined,
    };
  }

  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Fast direct inverse rotation for high-res sprites (> 96x96) to avoid 3x memory spike
  if (width * height > 96 * 96) {
    const out = createBuffer(width, height);
    const outPart = partMap ? new Uint8Array(width * height) : undefined;
    for (let y = 0; y < height; y++) {
      const dy = y - pivotY;
      for (let x = 0; x < width; x++) {
        const dx = x - pivotX;
        const sx = Math.round(pivotX + dx * cos - dy * sin);
        const sy = Math.round(pivotY + dx * sin + dy * cos);
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const si = (sy * width + sx) * 4;
        if (buf[si + 3] < 64) continue;
        const di = (y * width + x) * 4;
        out[di] = buf[si];
        out[di + 1] = buf[si + 1];
        out[di + 2] = buf[si + 2];
        out[di + 3] = buf[si + 3];
        if (outPart && partMap) outPart[y * width + x] = partMap[sy * width + sx];
      }
    }
    return { pixels: out, partMap: outPart };
  }

  const scale = 3;
  const upW = width * scale;
  const upH = height * scale;
  const upBuf = createBuffer(upW, upH);
  const upPart = partMap ? new Uint8Array(upW * upH) : undefined;

  // Step 1: 3x Scale3X-style corner smoothing
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const center = getPixel(buf, width, height, x, y);
      const centerP = partMap ? partMap[y * width + x] : 0;

      const nEqW = colorsEqual(buf, width, height, x, y - 1, x - 1, y);
      const nEqE = colorsEqual(buf, width, height, x, y - 1, x + 1, y);
      const sEqW = colorsEqual(buf, width, height, x, y + 1, x - 1, y);
      const sEqE = colorsEqual(buf, width, height, x, y + 1, x + 1, y);
      const nNeS = !colorsEqual(buf, width, height, x, y - 1, x, y + 1);
      const wNeE = !colorsEqual(buf, width, height, x - 1, y, x + 1, y);

      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          let chosen = center;
          let chosenP = centerP;
          if (nNeS && wNeE) {
            if (sx === 0 && sy === 0 && nEqW) {
              chosen = getPixel(buf, width, height, x, y - 1);
              if (partMap && y > 0) chosenP = partMap[(y - 1) * width + x];
            } else if (sx === 2 && sy === 0 && nEqE) {
              chosen = getPixel(buf, width, height, x, y - 1);
              if (partMap && y > 0) chosenP = partMap[(y - 1) * width + x];
            } else if (sx === 0 && sy === 2 && sEqW) {
              chosen = getPixel(buf, width, height, x, y + 1);
              if (partMap && y + 1 < height) chosenP = partMap[(y + 1) * width + x];
            } else if (sx === 2 && sy === 2 && sEqE) {
              chosen = getPixel(buf, width, height, x, y + 1);
              if (partMap && y + 1 < height) chosenP = partMap[(y + 1) * width + x];
            }
          }
          const ux = x * 3 + sx;
          const uy = y * 3 + sy;
          setPixel(upBuf, upW, upH, ux, uy, chosen);
          if (upPart) upPart[uy * upW + ux] = chosenP;
        }
      }
    }
  }

  // Step 2 + 3: Inverse rotation & 3x downsample
  const out = createBuffer(width, height);
  const outPart = partMap ? new Uint8Array(width * height) : undefined;
  const upPivotX = pivotX * scale + 1;
  const upPivotY = pivotY * scale + 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const colorCounts = new Map<number, { rgba: RGBA; weight: number; part: number }>();
      let transparentWeight = 0;

      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const ux = x * 3 + sx;
          const uy = y * 3 + sy;
          const dx = ux - upPivotX;
          const dy = uy - upPivotY;
          const rx = Math.round(upPivotX + dx * cos - dy * sin);
          const ry = Math.round(upPivotY + dx * sin + dy * cos);

          const wgt = sx === 1 && sy === 1 ? 2 : 1;
          if (rx < 0 || ry < 0 || rx >= upW || ry >= upH) {
            transparentWeight += wgt;
            continue;
          }
          const c = getPixel(upBuf, upW, upH, rx, ry);
          if (c[3] < 64) {
            transparentWeight += wgt;
            continue;
          }
          const p = upPart ? upPart[ry * upW + rx] : 0;
          const key = (c[0] << 16) | (c[1] << 8) | c[2];
          const prev = colorCounts.get(key);
          if (prev) {
            prev.weight += wgt;
          } else {
            colorCounts.set(key, { rgba: c, weight: wgt, part: p });
          }
        }
      }

      let totalOpaque = 0;
      let best: { rgba: RGBA; weight: number; part: number } | null = null;
      for (const entry of colorCounts.values()) {
        totalOpaque += entry.weight;
        if (!best || entry.weight > best.weight) {
          best = entry;
        }
      }

      if (best && totalOpaque >= transparentWeight) {
        setPixel(out, width, height, x, y, best.rgba);
        if (outPart) outPart[y * width + x] = best.part;
      }
    }
  }

  return { pixels: out, partMap: outPart };
}

export function squashStretchPixelArt(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
  anchorX: number,
  anchorY: number,
  partMap?: Uint8Array,
): { pixels: Uint8ClampedArray; partMap?: Uint8Array } {
  if (Math.abs(scaleX - 1) < 0.01 && Math.abs(scaleY - 1) < 0.01) {
    return {
      pixels: cloneBuffer(buf),
      partMap: partMap ? new Uint8Array(partMap) : undefined,
    };
  }
  const out = createBuffer(width, height);
  const outPart = partMap ? new Uint8Array(width * height) : undefined;
  const safeSX = Math.max(0.25, scaleX);
  const safeSY = Math.max(0.25, scaleY);

  for (let y = 0; y < height; y++) {
    const sy = Math.round(anchorY + (y - anchorY) / safeSY);
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = Math.round(anchorX + (x - anchorX) / safeSX);
      if (sx < 0 || sx >= width) continue;
      const c = getPixel(buf, width, height, sx, sy);
      if (c[3] > 0) {
        setPixel(out, width, height, x, y, c);
        if (outPart && partMap) {
          outPart[y * width + x] = partMap[sy * width + sx];
        }
      }
    }
  }
  return { pixels: out, partMap: outPart };
}

export function shearPixelArt(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  shearX: number,
  anchorY: number,
  partMap?: Uint8Array,
): { pixels: Uint8ClampedArray; partMap?: Uint8Array } {
  if (Math.abs(shearX) < 0.01) {
    return {
      pixels: cloneBuffer(buf),
      partMap: partMap ? new Uint8Array(partMap) : undefined,
    };
  }
  const out = createBuffer(width, height);
  const outPart = partMap ? new Uint8Array(width * height) : undefined;

  for (let y = 0; y < height; y++) {
    const rowShift = Math.round((anchorY - y) * shearX);
    for (let x = 0; x < width; x++) {
      const sx = x - rowShift;
      if (sx < 0 || sx >= width) continue;
      const c = getPixel(buf, width, height, sx, y);
      if (c[3] > 0) {
        setPixel(out, width, height, x, y, c);
        if (outPart && partMap) {
          outPart[y * width + x] = partMap[y * width + sx];
        }
      }
    }
  }
  return { pixels: out, partMap: outPart };
}

export function tintAndFlash(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  color: RGBA,
  strength: number,
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  const t = Math.max(0, Math.min(1, strength));
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    if (out[idx + 3] === 0) continue;
    out[idx] = Math.round(out[idx] * (1 - t) + color[0] * t);
    out[idx + 1] = Math.round(out[idx + 1] * (1 - t) + color[1] * t);
    out[idx + 2] = Math.round(out[idx + 2] * (1 - t) + color[2] * t);
  }
  return out;
}

export function restoreCleanOutline(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  outlineRgba: RGBA = [24, 20, 37, 255],
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  const isVeryDark = (c: RGBA) =>
    c[3] > 128 && c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114 < 48;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cur = getPixel(buf, width, height, x, y);
      if (cur[3] > 0) continue;

      const neighbors = [
        getPixel(buf, width, height, x - 1, y),
        getPixel(buf, width, height, x + 1, y),
        getPixel(buf, width, height, x, y - 1),
        getPixel(buf, width, height, x, y + 1),
      ];
      let hasBrightNeighbor = false;
      for (const n of neighbors) {
        if (n[3] > 128 && !isVeryDark(n)) {
          hasBrightNeighbor = true;
          break;
        }
      }
      if (hasBrightNeighbor) {
        setPixel(out, width, height, x, y, outlineRgba);
      }
    }
  }
  return out;
}

export function drawSlashArcVfx(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number,
  colorPrimary: RGBA = [56, 189, 248, 255],
  colorHighlight: RGBA = [255, 255, 255, 255],
): void {
  const steps = Math.max(24, Math.round(radius * 6));
  const start = (startAngleDeg * Math.PI) / 180;
  const end = (endAngleDeg * Math.PI) / 180;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = start + (end - start) * t;
    const thickness = Math.sin(t * Math.PI) * Math.max(1.5, radius * 0.28);
    const outerR = radius;
    const innerR = Math.max(1, radius - thickness);

    for (let r = innerR; r <= outerR; r += 0.5) {
      const px = Math.round(cx + Math.cos(ang) * r);
      const py = Math.round(cy + Math.sin(ang) * r);
      const isCore = r >= outerR - thickness * 0.42 && t > 0.25 && t < 0.92;
      setPixel(buf, width, height, px, py, isCore ? colorHighlight : colorPrimary);
    }
  }
}

export function drawDustPuff(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  progress: number,
  color: RGBA = [192, 203, 220, 255],
): void {
  const spread = Math.round(progress * Math.max(2, width / 12));
  const lift = Math.round(progress * Math.max(1, height / 16));
  const px = Math.round(x - spread);
  const py = Math.round(y - lift);
  const dark: RGBA = [
    Math.max(20, color[0] - 45),
    Math.max(20, color[1] - 45),
    Math.max(30, color[2] - 35),
    255,
  ];
  setPixel(buf, width, height, px, py, color);
  if (progress < 0.7) {
    setPixel(buf, width, height, px + 1, py, color);
    setPixel(buf, width, height, px, py - 1, dark);
  }
}

export function drawMagicParticles(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  bbox: BoundingBox,
  phase: number,
  color: RGBA = [167, 139, 250, 255],
): void {
  if (bbox.empty) return;
  const cx = (bbox.minX + bbox.maxX) / 2;
  const cy = (bbox.minY + bbox.maxY) / 2;
  const rx = bbox.width * 0.68;
  const ry = bbox.height * 0.55;
  const bright: RGBA = [255, 255, 255, 255];

  for (let k = 0; k < 5; k++) {
    const a = phase + (k * Math.PI * 2) / 5;
    const px = Math.round(cx + Math.cos(a) * rx);
    const py = Math.round(cy + Math.sin(a * 1.2) * ry - ((phase / (Math.PI * 2) + k * 0.2) % 1) * 3);
    const existing = getPixel(buf, width, height, px, py);
    if (existing[3] === 0) {
      setPixel(buf, width, height, px, py, k % 2 === 0 ? bright : color);
    }
  }
}

export function drawHitSparks(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  progress: number,
  color: RGBA = [254, 174, 52, 255],
): void {
  const dist = Math.max(1, Math.round(1 + progress * Math.max(3, width / 8)));
  const white: RGBA = [255, 255, 255, 255];
  const dirs: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
    [0, -1],
    [1, 0],
  ];
  for (let i = 0; i < dirs.length; i++) {
    const [dx, dy] = dirs[i];
    const px = Math.round(cx + dx * dist);
    const py = Math.round(cy + dy * dist);
    setPixel(buf, width, height, px, py, i % 2 === 0 ? white : color);
  }
}

export function drawDissolveScatter(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  progress: number,
  seed = 17,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  const p = Math.max(0, Math.min(1, progress));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = getPixel(buf, width, height, x, y);
      if (c[3] === 0) continue;
      // Deterministic hash per pixel
      const h = ((x * 73856093) ^ (y * 19349663) ^ (seed * 83492791)) >>> 0;
      const threshold = (h % 100) / 100;
      if (threshold < p * 0.85) {
        // Rise slightly and fade out some pixels
        if (threshold < p * 0.55) continue;
        const driftX = ((h >> 8) % 3) - 1;
        const driftY = -Math.round(p * 4);
        setPixel(out, width, height, x + driftX, y + driftY, c);
      } else {
        setPixel(out, width, height, x, y, c);
      }
    }
  }
  return out;
}
