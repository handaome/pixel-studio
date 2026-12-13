import { hexToRgba } from './pixelBuffer';
import { buildMedianCutPalette } from './pixelizer';
import type { RGBA } from '../types/project';

export interface GifEncodeOptions {
  scale: number;
  transparent: boolean;
  backgroundHex?: string;
  loop?: number; // 0 = infinite
}

function upscalePixelsNearest(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  scale: number,
): Uint8ClampedArray {
  if (scale <= 1) return buf;
  const nw = w * scale;
  const nh = h * scale;
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < nw; x++) {
      const sx = Math.floor(x / scale);
      const si = (sy * w + sx) * 4;
      const di = (y * nw + x) * 4;
      out[di] = buf[si];
      out[di + 1] = buf[si + 1];
      out[di + 2] = buf[si + 2];
      out[di + 3] = buf[si + 3];
    }
  }
  return out;
}

class BitWriter {
  private bytes: number[] = [];
  private cur = 0;
  private bitCount = 0;

  writeBits(code: number, size: number): void {
    this.cur |= code << this.bitCount;
    this.bitCount += size;
    while (this.bitCount >= 8) {
      this.bytes.push(this.cur & 0xff);
      this.cur >>= 8;
      this.bitCount -= 8;
    }
  }

  finish(): Uint8Array {
    if (this.bitCount > 0) {
      this.bytes.push(this.cur & 0xff);
    }
    return new Uint8Array(this.bytes);
  }
}

function lzwCompress(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map<number, number>();

  const writer = new BitWriter();
  writer.writeBits(clearCode, codeSize);

  if (indices.length === 0) {
    writer.writeBits(eoiCode, codeSize);
    return writer.finish();
  }

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const suffix = indices[i];
    const key = (prefix << 9) | suffix;
    const existing = dict.get(key);
    if (existing !== undefined) {
      prefix = existing;
    } else {
      writer.writeBits(prefix, codeSize);
      if (nextCode < 4096) {
        dict.set(key, nextCode);
        if (nextCode === 1 << codeSize && codeSize < 12) {
          codeSize++;
        }
        nextCode++;
      } else {
        writer.writeBits(clearCode, codeSize);
        dict = new Map<number, number>();
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
      }
      prefix = suffix;
    }
  }

  writer.writeBits(prefix, codeSize);
  writer.writeBits(eoiCode, codeSize);
  return writer.finish();
}

export function encodeGif(
  frames: Array<{ pixels: Uint8ClampedArray; durationMs: number }>,
  width: number,
  height: number,
  options: GifEncodeOptions,
): Uint8Array {
  const scale = Math.max(1, Math.min(8, Math.round(options.scale)));
  const outW = width * scale;
  const outH = height * scale;
  const bgRgba: RGBA = options.backgroundHex
    ? hexToRgba(options.backgroundHex)
    : [17, 19, 24, 255];

  const preparedFrames = frames.map((f) => {
    const raw = upscalePixelsNearest(f.pixels, width, height, scale);
    if (options.transparent) {
      return { pixels: raw, durationMs: f.durationMs };
    }
    const flattened = new Uint8ClampedArray(raw.length);
    for (let i = 0; i < raw.length; i += 4) {
      const a = raw[i + 3] / 255;
      flattened[i] = Math.round(raw[i] * a + bgRgba[0] * (1 - a));
      flattened[i + 1] = Math.round(raw[i + 1] * a + bgRgba[1] * (1 - a));
      flattened[i + 2] = Math.round(raw[i + 2] * a + bgRgba[2] * (1 - a));
      flattened[i + 3] = 255;
    }
    return { pixels: flattened, durationMs: f.durationMs };
  });

  // Collect unique colors across frames (fast path for pixel art <= 255 colors)
  const uniqueMap = new Map<number, RGBA>();
  for (const pf of preparedFrames) {
    for (let i = 0; i < pf.pixels.length; i += 4) {
      if (options.transparent && pf.pixels[i + 3] < 64) continue;
      const key = (pf.pixels[i] << 16) | (pf.pixels[i + 1] << 8) | pf.pixels[i + 2];
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, [pf.pixels[i], pf.pixels[i + 1], pf.pixels[i + 2], 255]);
        if (uniqueMap.size > 255) break;
      }
    }
    if (uniqueMap.size > 255) break;
  }

  const maxOpaqueColors = options.transparent ? 255 : 256;
  let palette: RGBA[];
  if (uniqueMap.size > 0 && uniqueMap.size <= maxOpaqueColors) {
    palette = [...uniqueMap.values()];
  } else if (uniqueMap.size === 0) {
    palette = [[bgRgba[0], bgRgba[1], bgRgba[2], 255]];
  } else {
    palette = buildMedianCutPalette(
      preparedFrames.map((f) => f.pixels),
      maxOpaqueColors,
    );
  }

  const transparentIndex = options.transparent ? palette.length : 0;
  const usedCount = palette.length + (options.transparent ? 1 : 0);

  let colorDepth = 2;
  while (1 << colorDepth < usedCount && colorDepth < 8) {
    colorDepth++;
  }
  const tableSize = 1 << colorDepth;
  const minCodeSize = Math.max(2, colorDepth);

  const out: number[] = [];
  const writeByte = (b: number) => out.push(b & 0xff);
  const writeShort = (v: number) => {
    out.push(v & 0xff, (v >> 8) & 0xff);
  };
  const writeAscii = (s: string) => {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
  };

  // Header
  writeAscii('GIF89a');

  // Logical Screen Descriptor
  writeShort(outW);
  writeShort(outH);
  const gctFlag = 0x80;
  const colorRes = (colorDepth - 1) << 4;
  const gctSizeBits = colorDepth - 1;
  writeByte(gctFlag | colorRes | gctSizeBits);
  writeByte(transparentIndex);
  writeByte(0);

  // Global Color Table
  for (let i = 0; i < tableSize; i++) {
    const c = palette[i];
    if (c) {
      writeByte(c[0]);
      writeByte(c[1]);
      writeByte(c[2]);
    } else {
      writeByte(0);
      writeByte(0);
      writeByte(0);
    }
  }

  // NETSCAPE2.0 Loop Extension
  const loopCount = options.loop ?? 0;
  writeByte(0x21);
  writeByte(0xff);
  writeByte(0x0b);
  writeAscii('NETSCAPE2.0');
  writeByte(0x03);
  writeByte(0x01);
  writeShort(loopCount);
  writeByte(0x00);

  // Fast color lookup cache
  const colorCache = new Map<number, number>();
  const mapColorIndex = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    const cached = colorCache.get(key);
    if (cached !== undefined) return cached;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i];
      const dr = r - p[0];
      const dg = g - p[1];
      const db = b - p[2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        if (d === 0) break;
      }
    }
    colorCache.set(key, bestIdx);
    return bestIdx;
  };

  // Frames
  for (const pf of preparedFrames) {
    const delayCs = Math.max(2, Math.round(pf.durationMs / 10));
    const disposal = 2 << 2; // Restore to background
    const packedGce = disposal | (options.transparent ? 1 : 0);

    // Graphic Control Extension
    writeByte(0x21);
    writeByte(0xf9);
    writeByte(0x04);
    writeByte(packedGce);
    writeShort(delayCs);
    writeByte(transparentIndex);
    writeByte(0x00);

    // Image Descriptor
    writeByte(0x2c);
    writeShort(0);
    writeShort(0);
    writeShort(outW);
    writeShort(outH);
    writeByte(0x00);

    // Indexed pixels
    const pixelCount = outW * outH;
    const indices = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const si = i * 4;
      if (options.transparent && pf.pixels[si + 3] < 64) {
        indices[i] = transparentIndex;
      } else {
        indices[i] = mapColorIndex(pf.pixels[si], pf.pixels[si + 1], pf.pixels[si + 2]);
      }
    }

    writeByte(minCodeSize);
    const compressed = lzwCompress(indices, minCodeSize);
    for (let pos = 0; pos < compressed.length; pos += 255) {
      const blockLen = Math.min(255, compressed.length - pos);
      writeByte(blockLen);
      for (let k = 0; k < blockLen; k++) {
        writeByte(compressed[pos + k]);
      }
    }
    writeByte(0x00);
  }

  // GIF Trailer
  writeByte(0x3b);
  return new Uint8Array(out);
}
