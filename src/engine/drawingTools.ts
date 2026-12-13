import {
  cloneBuffer,
  colorDistance,
  createBuffer,
  getPixel,
  hueShiftShade,
  setPixel,
} from './pixelBuffer';
import type { RGBA, SymmetryMode } from '../types/project';

export function getSymmetryPoints(
  x: number,
  y: number,
  width: number,
  height: number,
  symmetry: SymmetryMode,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [[x, y]];
  const mx = width - 1 - x;
  const my = height - 1 - y;

  if (symmetry === 'horizontal' || symmetry === 'quad') {
    pts.push([mx, y]);
  }
  if (symmetry === 'vertical' || symmetry === 'quad') {
    pts.push([x, my]);
  }
  if (symmetry === 'quad') {
    pts.push([mx, my]);
  }

  const unique: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const p of pts) {
    const k = `${p[0]},${p[1]}`;
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(p);
    }
  }
  return unique;
}

function getBrushOffsets(size: number): Array<[number, number]> {
  const s = Math.max(1, Math.min(16, Math.round(size)));
  if (s === 1) return [[0, 0]];
  const offsets: Array<[number, number]> = [];
  const r = (s - 1) / 2;
  const r2 = (s / 2) * (s / 2);
  const start = -Math.floor(r);
  const end = Math.ceil(r);
  for (let dy = start; dy <= end; dy++) {
    for (let dx = start; dx <= end; dx++) {
      if (s <= 2 || dx * dx + dy * dy <= r2 + 0.15) {
        offsets.push([dx, dy]);
      }
    }
  }
  return offsets;
}

export function stampBrush(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  size: number,
  rgba: RGBA,
  mode: 'paint' | 'erase' = 'paint',
  symmetry: SymmetryMode = 'none',
): void {
  const color: RGBA = mode === 'erase' ? [0, 0, 0, 0] : rgba;
  const offsets = getBrushOffsets(size);
  const symPts = getSymmetryPoints(cx, cy, width, height, symmetry);
  for (const [sx, sy] of symPts) {
    for (const [dx, dy] of offsets) {
      setPixel(buf, width, height, sx + dx, sy + dy, color);
    }
  }
}

export function filterPixelPerfect(
  points: Array<[number, number]>,
): Array<[number, number]> {
  if (points.length <= 2) return points;
  const out: Array<[number, number]> = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = points[i];
    const next = points[i + 1];
    const dxToNext = Math.abs(next[0] - prev[0]);
    const dyToNext = Math.abs(next[1] - prev[1]);
    const isLCorner =
      dxToNext === 1 &&
      dyToNext === 1 &&
      ((curr[0] === prev[0] && curr[1] === next[1]) ||
        (curr[1] === prev[1] && curr[0] === next[0]));
    if (!isLCorner) {
      out.push(curr);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function bresenhamPoints(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  while (true) {
    pts.push([cx, cy]);
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return pts;
}

export function drawLine(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  rgba: RGBA,
  mode: 'paint' | 'erase' = 'paint',
  symmetry: SymmetryMode = 'none',
): void {
  const pts = bresenhamPoints(x0, y0, x1, y1);
  for (const [px, py] of pts) {
    stampBrush(buf, width, height, px, py, size, rgba, mode, symmetry);
  }
}

export function drawRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  filled: boolean,
  size: number,
  rgba: RGBA,
  mode: 'paint' | 'erase' = 'paint',
  symmetry: SymmetryMode = 'none',
): void {
  const minX = Math.min(Math.round(x0), Math.round(x1));
  const maxX = Math.max(Math.round(x0), Math.round(x1));
  const minY = Math.min(Math.round(y0), Math.round(y1));
  const maxY = Math.max(Math.round(y0), Math.round(y1));

  if (filled) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        stampBrush(buf, width, height, x, y, 1, rgba, mode, symmetry);
      }
    }
    return;
  }

  for (let x = minX; x <= maxX; x++) {
    stampBrush(buf, width, height, x, minY, size, rgba, mode, symmetry);
    stampBrush(buf, width, height, x, maxY, size, rgba, mode, symmetry);
  }
  for (let y = minY + 1; y < maxY; y++) {
    stampBrush(buf, width, height, minX, y, size, rgba, mode, symmetry);
    stampBrush(buf, width, height, maxX, y, size, rgba, mode, symmetry);
  }
}

export function drawEllipse(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  filled: boolean,
  size: number,
  rgba: RGBA,
  mode: 'paint' | 'erase' = 'paint',
  symmetry: SymmetryMode = 'none',
): void {
  const minX = Math.min(Math.round(x0), Math.round(x1));
  const maxX = Math.max(Math.round(x0), Math.round(x1));
  const minY = Math.min(Math.round(y0), Math.round(y1));
  const maxY = Math.max(Math.round(y0), Math.round(y1));

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(0.5, (maxX - minX) / 2);
  const ry = Math.max(0.5, (maxY - minY) / 2);

  if (filled) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.05) {
          stampBrush(buf, width, height, x, y, 1, rgba, mode, symmetry);
        }
      }
    }
    return;
  }

  const steps = Math.max(16, Math.round(Math.max(rx, ry) * 8));
  const drawn = new Set<string>();
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = Math.round(cx + Math.cos(t) * rx);
    const y = Math.round(cy + Math.sin(t) * ry);
    const key = `${x},${y}`;
    if (!drawn.has(key)) {
      drawn.add(key);
      stampBrush(buf, width, height, x, y, size, rgba, mode, symmetry);
    }
  }
}

export function floodFill(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillRgba: RGBA,
  contiguous = true,
  tolerance = 4,
): void {
  const sx = Math.round(startX);
  const sy = Math.round(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return;

  const target = getPixel(buf, width, height, sx, sy);
  if (
    target[0] === fillRgba[0] &&
    target[1] === fillRgba[1] &&
    target[2] === fillRgba[2] &&
    target[3] === fillRgba[3]
  ) {
    return;
  }

  const matches = (x: number, y: number): boolean => {
    const c = getPixel(buf, width, height, x, y);
    if (target[3] === 0 && c[3] === 0) return true;
    if (Math.abs(target[3] - c[3]) > tolerance) return false;
    return colorDistance(target, c) <= tolerance;
  };

  if (!contiguous) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (matches(x, y)) {
          setPixel(buf, width, height, x, y, fillRgba);
        }
      }
    }
    return;
  }

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height * 2);
  let head = 0;
  let tail = 0;

  queue[tail++] = sx;
  queue[tail++] = sy;
  visited[sy * width + sx] = 1;

  while (head < tail) {
    const x = queue[head++];
    const y = queue[head++];
    setPixel(buf, width, height, x, y, fillRgba);

    const neighbors: Array<[number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const idx = ny * width + nx;
      if (visited[idx]) continue;
      if (matches(nx, ny)) {
        visited[idx] = 1;
        queue[tail++] = nx;
        queue[tail++] = ny;
      }
    }
  }
}

export function applyDitherBrush(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  size: number,
  primary: RGBA,
  secondary: RGBA,
  symmetry: SymmetryMode = 'none',
): void {
  const offsets = getBrushOffsets(size);
  const symPts = getSymmetryPoints(cx, cy, width, height, symmetry);
  for (const [sx, sy] of symPts) {
    for (const [dx, dy] of offsets) {
      const x = sx + dx;
      const y = sy + dy;
      const usePrimary = ((x + y) & 1) === 0;
      setPixel(buf, width, height, x, y, usePrimary ? primary : secondary);
    }
  }
}

export function applyShadeBrush(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  size: number,
  mode: 'lighten' | 'darken',
  symmetry: SymmetryMode = 'none',
  visitedStroke?: Set<number>,
): void {
  const offsets = getBrushOffsets(size);
  const symPts = getSymmetryPoints(cx, cy, width, height, symmetry);
  for (const [sx, sy] of symPts) {
    for (const [dx, dy] of offsets) {
      const x = sx + dx;
      const y = sy + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const idx = y * width + x;
      if (visitedStroke) {
        if (visitedStroke.has(idx)) continue;
        visitedStroke.add(idx);
      }
      const c = getPixel(buf, width, height, x, y);
      if (c[3] === 0) continue;
      const shaded = hueShiftShade(c, mode === 'lighten' ? 'lighter' : 'darker', 11);
      setPixel(buf, width, height, x, y, shaded);
    }
  }
}

export function extractSelection(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): Uint8ClampedArray {
  const out = createBuffer(rw, rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const c = getPixel(buf, width, height, rx + x, ry + y);
      setPixel(out, rw, rh, x, y, c);
    }
  }
  return out;
}

export function clearSelection(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): void {
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      setPixel(buf, width, height, rx + x, ry + y, [0, 0, 0, 0]);
    }
  }
}

export function blitSelection(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  selBuf: Uint8ClampedArray,
  selW: number,
  selH: number,
  dstX: number,
  dstY: number,
): void {
  for (let y = 0; y < selH; y++) {
    for (let x = 0; x < selW; x++) {
      const c = getPixel(selBuf, selW, selH, x, y);
      if (c[3] > 0) {
        setPixel(buf, width, height, dstX + x, dstY + y, c);
      }
    }
  }
}

export function applyAutoOutline(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  style: 'dark' | 'tinted' | 'custom' = 'dark',
  customColor: RGBA = [20, 16, 32, 255],
  connectivity: 4 | 8 = 4,
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  const dirs: Array<[number, number]> =
    connectivity === 8
      ? [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]
      : [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cur = getPixel(buf, width, height, x, y);
      if (cur[3] > 20) continue;

      let neighborColor: RGBA | null = null;
      for (const [dx, dy] of dirs) {
        const nc = getPixel(buf, width, height, x + dx, y + dy);
        if (nc[3] > 64) {
          neighborColor = nc;
          break;
        }
      }

      if (neighborColor) {
        let outline: RGBA;
        if (style === 'custom') {
          outline = customColor;
        } else if (style === 'tinted') {
          outline = hueShiftShade(neighborColor, 'darker', 34);
          outline[3] = 255;
        } else {
          outline = [24, 20, 37, 255];
        }
        setPixel(out, width, height, x, y, outline);
      }
    }
  }
  return out;
}

export function applyAutoShading(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = getPixel(buf, width, height, x, y);
      if (c[3] < 64) continue;
      // Preserve very dark outlines
      const lum = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
      if (lum < 38) continue;

      const topAlpha = getPixel(buf, width, height, x, y - 1)[3];
      const leftAlpha = getPixel(buf, width, height, x - 1, y)[3];
      const bottomAlpha = getPixel(buf, width, height, x, y + 1)[3];
      const rightAlpha = getPixel(buf, width, height, x + 1, y)[3];

      const topLit = topAlpha < 64 || leftAlpha < 64;
      const bottomDark = bottomAlpha < 64 || rightAlpha < 64;

      if (topLit && !bottomDark) {
        setPixel(out, width, height, x, y, hueShiftShade(c, 'lighter', 14));
      } else if (bottomDark && !topLit) {
        setPixel(out, width, height, x, y, hueShiftShade(c, 'darker', 14));
      }
    }
  }
  return out;
}

export function cleanupOrphanPixels(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = getPixel(buf, width, height, x, y);
      if (c[3] === 0) continue;
      const orthoNeighbors =
        (getPixel(buf, width, height, x - 1, y)[3] > 0 ? 1 : 0) +
        (getPixel(buf, width, height, x + 1, y)[3] > 0 ? 1 : 0) +
        (getPixel(buf, width, height, x, y - 1)[3] > 0 ? 1 : 0) +
        (getPixel(buf, width, height, x, y + 1)[3] > 0 ? 1 : 0);
      if (orthoNeighbors === 0) {
        setPixel(out, width, height, x, y, [0, 0, 0, 0]);
      }
    }
  }
  return out;
}
