import type { BlendMode, BoundingBox, Layer, RGBA } from '../types/project';

export function createBuffer(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4);
}

export function cloneBuffer(buf: Uint8ClampedArray): Uint8ClampedArray {
  return new Uint8ClampedArray(buf);
}

export function clearBuffer(buf: Uint8ClampedArray): void {
  buf.fill(0);
}

export function getPixel(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): RGBA {
  if (x < 0 || y < 0 || x >= width || y >= height) {
    return [0, 0, 0, 0];
  }
  const idx = (y * width + x) * 4;
  return [buf[idx], buf[idx + 1], buf[idx + 2], buf[idx + 3]];
}

export function setPixel(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  rgba: RGBA,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) {
    return;
  }
  const idx = (y * width + x) * 4;
  buf[idx] = rgba[0];
  buf[idx + 1] = rgba[1];
  buf[idx + 2] = rgba[2];
  buf[idx + 3] = rgba[3];
}

export function blendPixel(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  src: RGBA,
  mode: BlendMode = 'normal',
): void {
  if (x < 0 || y < 0 || x >= width || y >= height || src[3] === 0) {
    return;
  }
  const idx = (y * width + x) * 4;
  const da = buf[idx + 3] / 255;
  const sa = src[3] / 255;

  if (da === 0) {
    buf[idx] = src[0];
    buf[idx + 1] = src[1];
    buf[idx + 2] = src[2];
    buf[idx + 3] = src[3];
    return;
  }

  let sr = src[0];
  let sg = src[1];
  let sb = src[2];
  const dr = buf[idx];
  const dg = buf[idx + 1];
  const db = buf[idx + 2];

  if (mode === 'multiply') {
    sr = Math.round((dr * sr) / 255);
    sg = Math.round((dg * sg) / 255);
    sb = Math.round((db * sb) / 255);
  } else if (mode === 'add') {
    sr = Math.min(255, dr + sr);
    sg = Math.min(255, dg + sg);
    sb = Math.min(255, db + sb);
  }

  if (sa === 1 && mode === 'normal') {
    buf[idx] = sr;
    buf[idx + 1] = sg;
    buf[idx + 2] = sb;
    buf[idx + 3] = 255;
    return;
  }

  const outA = sa + da * (1 - sa);
  if (outA <= 0) {
    buf[idx] = 0;
    buf[idx + 1] = 0;
    buf[idx + 2] = 0;
    buf[idx + 3] = 0;
    return;
  }
  buf[idx] = Math.round((sr * sa + dr * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((sg * sa + dg * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((sb * sa + db * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

export function compositeLayers(
  layers: Layer[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  const pixelCount = width * height;
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const lp = layer.pixels;
    const opacity = layer.opacity;
    const mode = layer.blendMode;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const a = lp[idx + 3];
      if (a === 0) continue;
      const effA = opacity >= 0.999 ? a : Math.round(a * opacity);
      if (effA === 0) continue;
      const x = i % width;
      const y = (i - x) / width;
      blendPixel(out, width, height, x, y, [lp[idx], lp[idx + 1], lp[idx + 2], effA], mode);
    }
  }
  return out;
}

export function flipBufferHorizontal(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (y * width + (width - 1 - x)) * 4;
      out[dstIdx] = buf[srcIdx];
      out[dstIdx + 1] = buf[srcIdx + 1];
      out[dstIdx + 2] = buf[srcIdx + 2];
      out[dstIdx + 3] = buf[srcIdx + 3];
    }
  }
  return out;
}

export function flipBufferVertical(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = ((height - 1 - y) * width + x) * 4;
      out[dstIdx] = buf[srcIdx];
      out[dstIdx + 1] = buf[srcIdx + 1];
      out[dstIdx + 2] = buf[srcIdx + 2];
      out[dstIdx + 3] = buf[srcIdx + 3];
    }
  }
  return out;
}

export function shiftBuffer(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  dx: number,
  dy: number,
  wrap = false,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  const rx = Math.round(dx);
  const ry = Math.round(dy);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sx = x - rx;
      let sy = y - ry;
      if (wrap) {
        sx = ((sx % width) + width) % width;
        sy = ((sy % height) + height) % height;
      } else if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
        continue;
      }
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * width + x) * 4;
      out[dstIdx] = buf[srcIdx];
      out[dstIdx + 1] = buf[srcIdx + 1];
      out[dstIdx + 2] = buf[srcIdx + 2];
      out[dstIdx + 3] = buf[srcIdx + 3];
    }
  }
  return out;
}

export function getBoundingBox(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
): BoundingBox {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = buf[(y * width + x) * 4 + 3];
      if (a > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { minX: 0, minY: 0, maxX: -1, maxY: -1, width: 0, height: 0, empty: true };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    empty: false,
  };
}

export function centerSpriteContent(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  bottomAnchor = false,
): Uint8ClampedArray {
  const bbox = getBoundingBox(buf, width, height);
  if (bbox.empty) return cloneBuffer(buf);
  const currentCenterX = (bbox.minX + bbox.maxX) / 2;
  const targetCenterX = (width - 1) / 2;
  const dx = Math.round(targetCenterX - currentCenterX);

  let dy: number;
  if (bottomAnchor) {
    const targetBottom = Math.max(bbox.height - 1, height - Math.max(1, Math.round(height / 16)));
    dy = targetBottom - bbox.maxY;
  } else {
    const currentCenterY = (bbox.minY + bbox.maxY) / 2;
    const targetCenterY = (height - 1) / 2;
    dy = Math.round(targetCenterY - currentCenterY);
  }
  return shiftBuffer(buf, width, height, dx, dy, false);
}

export function resizeBuffer(
  buf: Uint8ClampedArray,
  oldW: number,
  oldH: number,
  newW: number,
  newH: number,
  mode: 'crop' | 'scale',
): Uint8ClampedArray {
  const out = createBuffer(newW, newH);
  if (mode === 'crop') {
    const offsetX = Math.floor((newW - oldW) / 2);
    const offsetY = Math.floor((newH - oldH) / 2);
    for (let y = 0; y < oldH; y++) {
      for (let x = 0; x < oldW; x++) {
        const nx = x + offsetX;
        const ny = y + offsetY;
        if (nx >= 0 && ny >= 0 && nx < newW && ny < newH) {
          const srcIdx = (y * oldW + x) * 4;
          const dstIdx = (ny * newW + nx) * 4;
          out[dstIdx] = buf[srcIdx];
          out[dstIdx + 1] = buf[srcIdx + 1];
          out[dstIdx + 2] = buf[srcIdx + 2];
          out[dstIdx + 3] = buf[srcIdx + 3];
        }
      }
    }
    return out;
  }

  for (let y = 0; y < newH; y++) {
    const sy = Math.min(oldH - 1, Math.floor((y * oldH) / newH));
    for (let x = 0; x < newW; x++) {
      const sx = Math.min(oldW - 1, Math.floor((x * oldW) / newW));
      const srcIdx = (sy * oldW + sx) * 4;
      const dstIdx = (y * newW + x) * 4;
      out[dstIdx] = buf[srcIdx];
      out[dstIdx + 1] = buf[srcIdx + 1];
      out[dstIdx + 2] = buf[srcIdx + 2];
      out[dstIdx + 3] = buf[srcIdx + 3];
    }
  }
  return out;
}

export function hexToRgba(hex: string, alpha = 255): RGBA {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b, alpha];
  }
  if (clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = parseInt(clean.slice(6, 8), 16);
    return [r, g, b, a];
  }
  const r = parseInt(clean.slice(0, 2) || '0', 16);
  const g = parseInt(clean.slice(2, 4) || '0', 16);
  const b = parseInt(clean.slice(4, 6) || '0', 16);
  return [
    Number.isNaN(r) ? 0 : r,
    Number.isNaN(g) ? 0 : g,
    Number.isNaN(b) ? 0 : b,
    alpha,
  ];
}

export function rgbaToHex(rgba: RGBA): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgba[0])}${toHex(rgba[1])}${toHex(rgba[2])}`;
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return [v, v, v];
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const r = Math.round(hue2rgb(p, q, hn + 1 / 3) * 255);
  const g = Math.round(hue2rgb(p, q, hn) * 255);
  const b = Math.round(hue2rgb(p, q, hn - 1 / 3) * 255);
  return [r, g, b];
}

export function colorDistance(a: RGBA, b: RGBA): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

/**
 * Hue-shifted pixel art shading:
 * - Highlights shift hue gently toward warm yellow (60deg) and increase lightness.
 * - Shadows shift hue gently toward cool indigo/blue (240deg) and lower lightness.
 */
export function hueShiftShade(
  rgba: RGBA,
  direction: 'lighter' | 'darker',
  amount = 14,
): RGBA {
  if (rgba[3] === 0) return [0, 0, 0, 0];
  const [h, s, l] = rgbToHsl(rgba[0], rgba[1], rgba[2]);

  const moveHueToward = (current: number, target: number, step: number) => {
    let diff = ((target - current + 540) % 360) - 180;
    if (Math.abs(diff) <= step) return target;
    return (current + Math.sign(diff) * step + 360) % 360;
  };

  let newH = h;
  let newS = s;
  let newL = l;

  if (direction === 'lighter') {
    if (s > 8) newH = moveHueToward(h, 55, amount * 0.75);
    newS = Math.max(4, s - amount * 0.2);
    newL = Math.min(96, l + amount);
  } else {
    if (s > 8) newH = moveHueToward(h, 240, amount * 0.9);
    newS = Math.min(95, s + amount * 0.35);
    newL = Math.max(8, l - amount);
  }

  const [r, g, b] = hslToRgb(newH, newS, newL);
  return [r, g, b, rgba[3]];
}

export function findNearestPaletteColor(rgba: RGBA, paletteRgba: RGBA[]): RGBA {
  if (paletteRgba.length === 0) return rgba;
  let best = paletteRgba[0];
  let bestDist = Infinity;
  for (const p of paletteRgba) {
    const dr = rgba[0] - p[0];
    const dg = rgba[1] - p[1];
    const db = rgba[2] - p[2];
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return [best[0], best[1], best[2], rgba[3]];
}

export type LAB = [number, number, number];

export function rgbToLab(r: number, g: number, b: number): LAB {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const rl = lin(r);
  const gl = lin(g);
  const bl = lin(b);

  // sRGB D65 -> XYZ
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const invF = (t: number) => {
    const t3 = t * t * t;
    return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
  };

  const x = 0.95047 * invF(fx);
  const y = 1.0 * invF(fy);
  const z = 1.08883 * invF(fz);

  const rl = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
  const gl = x * -0.969266 + y * 1.8760108 + z * 0.041556;
  const bl = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;

  const gamma = (c: number) => {
    const clamped = Math.max(0, Math.min(1, c));
    const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  };

  return [gamma(rl), gamma(gl), gamma(bl)];
}

export function labDistance(p: LAB, q: LAB): number {
  const dL = p[0] - q[0];
  const da = p[1] - q[1];
  const db = p[2] - q[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

export interface PaletteLabEntry {
  rgba: RGBA;
  lab: LAB;
}

export function findNearestPaletteColorLab(
  rgba: RGBA,
  palette: PaletteLabEntry[],
): { rgba: RGBA; dist: number } {
  if (palette.length === 0) return { rgba, dist: 0 };
  const lab = rgbToLab(rgba[0], rgba[1], rgba[2]);
  let best = palette[0];
  let bestDist = Infinity;
  for (const entry of palette) {
    const dL = lab[0] - entry.lab[0];
    const da = lab[1] - entry.lab[1];
    const db = lab[2] - entry.lab[2];
    const d2 = dL * dL + da * da + db * db;
    if (d2 < bestDist) {
      bestDist = d2;
      best = entry;
    }
  }
  return {
    rgba: [best.rgba[0], best.rgba[1], best.rgba[2], rgba[3]],
    dist: Math.sqrt(bestDist),
  };
}

function computeLabStats(buf: Uint8ClampedArray): {
  mean: LAB;
  std: LAB;
  count: number;
} {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let count = 0;
  const labs: LAB[] = [];

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] < 110) continue;
    const l = rgbToLab(buf[i], buf[i + 1], buf[i + 2]);
    labs.push(l);
    sumL += l[0];
    sumA += l[1];
    sumB += l[2];
    count++;
  }
  if (count === 0) {
    return { mean: [50, 0, 0], std: [1, 1, 1], count: 0 };
  }
  const mL = sumL / count;
  const mA = sumA / count;
  const mB = sumB / count;
  let vL = 0;
  let vA = 0;
  let vB = 0;
  for (const l of labs) {
    vL += (l[0] - mL) * (l[0] - mL);
    vA += (l[1] - mA) * (l[1] - mA);
    vB += (l[2] - mB) * (l[2] - mB);
  }
  return {
    mean: [mL, mA, mB],
    std: [Math.sqrt(vL / count), Math.sqrt(vA / count), Math.sqrt(vB / count)],
    count,
  };
}

/**
 * Aligns global CIELAB exposure (L) and color cast (a, b) of targetBuf
 * to match referenceBuf while protecting against flat-channel blowouts.
 */
export function matchColorDistributionLab(
  targetBuf: Uint8ClampedArray,
  referenceBuf: Uint8ClampedArray,
  strength = 0.85,
): Uint8ClampedArray {
  const refStats = computeLabStats(referenceBuf);
  const tgtStats = computeLabStats(targetBuf);
  if (refStats.count === 0 || tgtStats.count === 0) {
    return cloneBuffer(targetBuf);
  }

  const clampScale = (refS: number, tgtS: number) =>
    tgtS < 1.0 ? 1.0 : Math.max(0.75, Math.min(1.35, refS / tgtS));

  const sL = clampScale(refStats.std[0], tgtStats.std[0]);
  const sA = clampScale(refStats.std[1], tgtStats.std[1]);
  const sB = clampScale(refStats.std[2], tgtStats.std[2]);
  const t = Math.max(0, Math.min(1, strength));

  const out = cloneBuffer(targetBuf);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 110) continue;
    const lab = rgbToLab(out[i], out[i + 1], out[i + 2]);
    const shiftedL = (lab[0] - tgtStats.mean[0]) * sL + refStats.mean[0];
    const shiftedA = (lab[1] - tgtStats.mean[1]) * sA + refStats.mean[1];
    const shiftedB = (lab[2] - tgtStats.mean[2]) * sB + refStats.mean[2];

    const finalL = lab[0] * (1 - t) + shiftedL * t;
    const finalA = lab[1] * (1 - t) + shiftedA * t;
    const finalB = lab[2] * (1 - t) + shiftedB * t;

    const [r, g, b] = labToRgb(finalL, finalA, finalB);
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
  }
  return out;
}

/**
 * Removes background color spill/halo on outer boundary pixels adjacent to transparency
 * by replacing severely background-tinted edge pixels with their clean inner neighbor color.
 */
export function defringeBackgroundSpill(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  bgRgba: RGBA,
  tolerance = 55,
): Uint8ClampedArray {
  const out = cloneBuffer(buf);
  const dirs: Array<[number, number]> = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (buf[idx + 3] < 110) continue;

      let touchesTransparent = false;
      let innerColor: RGBA | null = null;

      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          touchesTransparent = true;
          continue;
        }
        const nIdx = (ny * width + nx) * 4;
        if (buf[nIdx + 3] < 110) {
          touchesTransparent = true;
        } else if (!innerColor) {
          const nc: RGBA = [buf[nIdx], buf[nIdx + 1], buf[nIdx + 2], buf[nIdx + 3]];
          if (colorDistance(nc, bgRgba) > tolerance * 1.4) {
            innerColor = nc;
          }
        }
      }

      if (touchesTransparent) {
        const cur: RGBA = [buf[idx], buf[idx + 1], buf[idx + 2], buf[idx + 3]];
        if (colorDistance(cur, bgRgba) <= tolerance) {
          if (innerColor) {
            out[idx] = innerColor[0];
            out[idx + 1] = innerColor[1];
            out[idx + 2] = innerColor[2];
          } else {
            out[idx + 3] = 0;
          }
        }
      }
    }
  }
  return out;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ToBase64(bytes: Uint8Array | Uint8ClampedArray): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triplet >> 18) & 0x3f];
    out += BASE64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

export function base64ToUint8(base64: string, clamped = false): Uint8Array | Uint8ClampedArray {
  let bytes: Uint8Array;
  if (typeof atob === 'function') {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else {
    const clean = base64.replace(/=+$/, '');
    const outLen = Math.floor((clean.length * 3) / 4);
    bytes = new Uint8Array(outLen);
    let p = 0;
    for (let i = 0; i < clean.length; i += 4) {
      const c0 = BASE64_CHARS.indexOf(clean[i]);
      const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
      const c2 = i + 2 < clean.length ? BASE64_CHARS.indexOf(clean[i + 2]) : 0;
      const c3 = i + 3 < clean.length ? BASE64_CHARS.indexOf(clean[i + 3]) : 0;
      const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
      if (p < outLen) bytes[p++] = (triplet >> 16) & 0xff;
      if (p < outLen) bytes[p++] = (triplet >> 8) & 0xff;
      if (p < outLen) bytes[p++] = triplet & 0xff;
    }
  }
  return clamped ? new Uint8ClampedArray(bytes) : bytes;
}
