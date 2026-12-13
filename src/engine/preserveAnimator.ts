import {
  cloneBuffer,
  createBuffer,
  getBoundingBox,
  shiftBuffer,
} from './pixelBuffer';
import {
  drawDissolveScatter,
  drawDustPuff,
  drawHitSparks,
  drawMagicParticles,
  drawSlashArcVfx,
  tintAndFlash,
} from './pixelTransforms';
import type {
  ActionType,
  AnimationParams,
  BoundingBox,
} from '../types/project';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface BootSplitInfo {
  hasSplit: boolean;
  splitX: number;
  bootBandTopY: number;
}

export function detectCleanBootSplit(
  pixels: Uint8ClampedArray,
  width: number,
  _height: number,
  bbox: BoundingBox,
): BootSplitInfo {
  const cx = Math.round((bbox.minX + bbox.maxX) / 2);
  const bootBandTopY = bbox.maxY - Math.max(2, Math.floor(bbox.height * 0.14));
  if (bbox.empty || bbox.height < 14 || bbox.width < 8) {
    return { hasSplit: false, splitX: cx, bootBandTopY };
  }

  const searchMin = Math.max(bbox.minX + 2, cx - Math.max(2, Math.floor(bbox.width * 0.16)));
  const searchMax = Math.min(bbox.maxX - 2, cx + Math.max(2, Math.floor(bbox.width * 0.16)));
  const checkStartY = bbox.maxY - Math.max(1, Math.floor(bbox.height * 0.1));

  let bestGapX = cx;
  let minColOpaque = Infinity;

  for (let x = searchMin; x <= searchMax; x++) {
    let colOpaque = 0;
    for (let y = checkStartY; y <= bbox.maxY; y++) {
      if (pixels[(y * width + x) * 4 + 3] > 30) colOpaque++;
    }
    if (colOpaque < minColOpaque) {
      minColOpaque = colOpaque;
      bestGapX = x;
    }
  }

  if (minColOpaque > 1) {
    return { hasSplit: false, splitX: cx, bootBandTopY };
  }

  // Ensure solid boots exist on both sides of bestGapX
  let leftOpaque = 0;
  let rightOpaque = 0;
  for (let y = checkStartY; y <= bbox.maxY; y++) {
    for (let x = bbox.minX; x < bestGapX; x++) {
      if (pixels[(y * width + x) * 4 + 3] > 30) leftOpaque++;
    }
    for (let x = bestGapX + 1; x <= bbox.maxX; x++) {
      if (pixels[(y * width + x) * 4 + 3] > 30) rightOpaque++;
    }
  }

  return {
    hasSplit: leftOpaque >= 3 && rightOpaque >= 3,
    splitX: bestGapX,
    bootBandTopY,
  };
}

export interface PreserveDeformParams {
  shiftX?: number;
  shiftY?: number;
  scaleX?: number;
  scaleY?: number;
  leanDeg?: number;
  breathExpandX?: number;
  breathLiftY?: number;
  capeWaveAmp?: number;
  capeWavePhase?: number;
  leftBootLift?: number;
  rightBootLift?: number;
  anchorBottomOnly?: boolean;
}

/**
 * Hole-free, seam-free per-pixel inverse deformation field.
 * Preserves 100% of crisp pixel colors and high-precision clothing/prop details.
 */
export function renderPreserveDeformFrame(
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  bbox: BoundingBox,
  bootSplit: BootSplitInfo,
  p: PreserveDeformParams,
): Uint8ClampedArray {
  if (bbox.empty) return cloneBuffer(basePixels);
  const out = createBuffer(width, height);

  const cx = (bbox.minX + bbox.maxX) / 2;
  const anchorY = bbox.maxY;
  const halfW = Math.max(2, bbox.width / 2);
  const bboxH = Math.max(4, bbox.height);

  const sx = Math.max(0.4, p.scaleX ?? 1);
  const sy = Math.max(0.4, p.scaleY ?? 1);
  const shiftX = p.shiftX ?? 0;
  const shiftY = p.shiftY ?? 0;
  const leanRad = (-(p.leanDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(leanRad);
  const sin = Math.sin(leanRad);

  const breathX = p.breathExpandX ?? 0;
  const breathY = p.breathLiftY ?? 0;
  const capeAmp = p.capeWaveAmp ?? 0;
  const capePhase = p.capeWavePhase ?? 0;
  const lBootLift = p.leftBootLift ?? 0;
  const rBootLift = p.rightBootLift ?? 0;
  const hasBootLift =
    bootSplit.hasSplit && (Math.abs(lBootLift) > 0.05 || Math.abs(rBootLift) > 0.05);

  const bootStartV = (bootSplit.bootBandTopY - bbox.minY) / bboxH;

  // Tight destination bounds (+ generous padding) to skip empty canvas space on 256-512px
  const pad = Math.max(8, Math.round(Math.max(bbox.width, bbox.height) * 0.25));
  const yStart = Math.max(0, bbox.minY - pad);
  const yEnd = Math.min(height - 1, bbox.maxY + pad);
  const xStart = Math.max(0, bbox.minX - pad);
  const xEnd = Math.min(width - 1, bbox.maxX + pad);

  for (let y = yStart; y <= yEnd; y++) {
    const ty = y - shiftY - anchorY;
    for (let x = xStart; x <= xEnd; x++) {
      const tx = x - shiftX - cx;

      // 1) Inverse lean around feet anchor (cx, anchorY)
      const lx = tx * cos - ty * sin;
      const ly = tx * sin + ty * cos;

      // 2) Inverse squash & stretch around (cx, anchorY)
      let rx = cx + lx / sx;
      let ry = anchorY + ly / sy;

      const v = (ry - bbox.minY) / bboxH; // 0 = top, 1 = feet
      const u = (rx - cx) / halfW; // -1..1

      // 3) Subtle upper-torso breathing (decays smoothly to 0 at feet)
      if (Math.abs(breathX) > 0.001 || Math.abs(breathY) > 0.05) {
        const torsoMask =
          smoothstep(0.14, 0.38, v) * (1 - smoothstep(0.68, 0.88, v));
        const upperMask = 1 - smoothstep(0.68, 0.9, v);
        rx -= (rx - cx) * breathX * torsoMask;
        ry += breathY * upperMask;
      }

      // 4) Independent secondary cape / cloak / hair ripple on outer silhouette flanks
      if (Math.abs(capeAmp) > 0.05) {
        const flankMask = p.anchorBottomOnly
          ? 1 - smoothstep(0.7, 0.98, v)
          : smoothstep(0.32, 0.72, Math.abs(u)) *
            smoothstep(0.18, 0.42, v) *
            (1 - smoothstep(0.72, 0.94, v));
        if (flankMask > 0.01) {
          const wave = Math.sin(v * Math.PI * 2.2 + capePhase) * capeAmp * flankMask;
          rx -= wave;
        }
      }

      // 5) Subtle separated-boot stepping (strictly below bootBandTopY)
      if (hasBootLift && v >= bootStartV - 0.04) {
        const bootMask = smoothstep(bootStartV - 0.04, bootStartV + 0.06, v);
        const sideLift = rx <= bootSplit.splitX ? lBootLift : rBootLift;
        ry += sideLift * bootMask;
      }

      const srcX = Math.round(rx);
      const srcY = Math.round(ry);
      if (srcX < 0 || srcY < 0 || srcX >= width || srcY >= height) continue;
      const sOff = (srcY * width + srcX) * 4;
      const a = basePixels[sOff + 3];
      if (a <= 20) continue;

      const dOff = (y * width + x) * 4;
      out[dOff] = basePixels[sOff];
      out[dOff + 1] = basePixels[sOff + 1];
      out[dOff + 2] = basePixels[sOff + 2];
      out[dOff + 3] = a;
    }
  }

  return out;
}

export function generatePreserveAnimationFrames(
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: AnimationParams,
  basePartMap?: Uint8Array,
): { frames: Uint8ClampedArray[]; partMaps: Uint8Array[] } {
  const count = Math.max(2, Math.min(24, Math.round(params.frameCount)));
  const bbox = getBoundingBox(basePixels, width, height);
  if (bbox.empty) {
    return {
      frames: Array.from({ length: count }, () => cloneBuffer(basePixels)),
      partMaps: Array.from({ length: count }, () => new Uint8Array(width * height)),
    };
  }

  const dir = params.facing === 'left' ? -1 : 1;
  const cx = Math.round((bbox.minX + bbox.maxX) / 2);
  const groundY = bbox.maxY;
  const scaleFactor = Math.max(0.5, bbox.height / 48) * params.intensity;
  const headroom = Math.max(1, bbox.minY - 1);
  const bootSplit = detectCleanBootSplit(basePixels, width, height, bbox);
  const isTile = params.segmentationMode === 'whole' || (bbox.width >= width * 0.92 && bbox.height >= height * 0.92);

  const frames: Uint8ClampedArray[] = [];
  const partMaps: Uint8Array[] = [];

  for (let i = 0; i < count; i++) {
    const phase = (i / count) * Math.PI * 2;
    const t = count > 1 ? i / (count - 1) : 0;
    let framePixels: Uint8ClampedArray;

    if (params.action === 'ambient') {
      if (isTile) {
        const shiftX = Math.round((i / count) * Math.max(2, Math.floor(width / 10)));
        const shiftY = Math.round(Math.sin(phase) * Math.max(1, scaleFactor * 0.6));
        framePixels = shiftBuffer(basePixels, width, height, shiftX, shiftY, true);
      } else {
        framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
          capeWaveAmp: Math.max(0.8, 1.5 * scaleFactor),
          capeWavePhase: phase,
          anchorBottomOnly: true,
        });
      }
    } else if (params.action === 'idle') {
      const s = Math.sin(phase);
      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        breathExpandX: s * 0.018 * params.intensity,
        breathLiftY: s * Math.min(headroom, Math.max(0.5, bbox.height * 0.014)) * params.intensity,
        capeWaveAmp: Math.max(0.6, bbox.width * 0.014) * params.intensity,
        capeWavePhase: phase - 0.7,
        leanDeg: Math.sin(phase - 0.4) * 0.8 * dir * params.intensity,
      });
    } else if (params.action === 'walk') {
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      const bounce = -Math.abs(s) * Math.min(headroom, Math.max(1, bbox.height * 0.025)) * params.intensity;
      const bootLiftAmp = Math.max(1, bbox.height * 0.032) * params.intensity;
      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftX: s * 0.8 * scaleFactor * dir,
        shiftY: bounce,
        leanDeg: 2.8 * dir + s * 2.4 * params.intensity,
        breathExpandX: Math.abs(s) * 0.014,
        capeWaveAmp: Math.max(0.9, bbox.width * 0.02) * params.intensity,
        capeWavePhase: phase - 0.6,
        leftBootLift: Math.max(0, c) * bootLiftAmp,
        rightBootLift: Math.max(0, -c) * bootLiftAmp,
      });
    } else if (params.action === 'run') {
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      const bounce = -Math.abs(s) * Math.min(headroom, Math.max(1.5, bbox.height * 0.04)) * params.intensity;
      const bootLiftAmp = Math.max(1.5, bbox.height * 0.045) * params.intensity;
      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftX: s * 1.4 * scaleFactor * dir,
        shiftY: bounce,
        leanDeg: 7.5 * dir * params.intensity + s * 3.0,
        scaleX: 0.98 + Math.abs(s) * 0.03,
        scaleY: 1.02 - Math.abs(s) * 0.03,
        capeWaveAmp: Math.max(1.4, bbox.width * 0.03) * params.intensity,
        capeWavePhase: phase - 0.5,
        leftBootLift: Math.max(0, c) * bootLiftAmp,
        rightBootLift: Math.max(0, -c) * bootLiftAmp,
      });
    } else if (params.action === 'jump') {
      const maxLift = Math.min(headroom, Math.max(3, bbox.height * 0.14) * params.intensity);
      let sx = 1;
      let sy = 1;
      let dy = 0;
      let lean = 0;
      let lLift = 0;
      let rLift = 0;

      if (t < 0.2) {
        const p = t / 0.2;
        sx = 1 + 0.07 * p * params.intensity;
        sy = 1 - 0.07 * p * params.intensity;
        lean = 4 * dir * p;
      } else if (t < 0.45) {
        const p = (t - 0.2) / 0.25;
        sx = 1 - 0.05 * (1 - p);
        sy = 1 + 0.06 * (1 - p);
        dy = -maxLift * 0.85 * p;
        lean = -3 * dir;
      } else if (t < 0.72) {
        const p = Math.sin(((t - 0.45) / 0.27) * Math.PI);
        dy = -maxLift * (0.85 + 0.15 * p);
        lean = 2 * dir;
        lLift = Math.max(1, bbox.height * 0.03);
        rLift = Math.max(1.5, bbox.height * 0.04);
      } else if (t < 0.88) {
        const p = 1 - (t - 0.72) / 0.16;
        sx = 1 + 0.08 * p * params.intensity;
        sy = 1 - 0.08 * p * params.intensity;
        lean = 4 * dir * p;
      }

      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftY: dy,
        scaleX: sx,
        scaleY: sy,
        leanDeg: lean,
        capeWaveAmp: dy < -1 ? Math.max(1, bbox.width * 0.025) : 0.6,
        capeWavePhase: t * Math.PI * 2,
        leftBootLift: lLift,
        rightBootLift: rLift,
      });
    } else if (params.action === 'attack') {
      let shiftX = 0;
      let lean = 0;
      let sx = 1;
      let sy = 1;
      let showSlash = false;

      if (t < 0.28) {
        const p = t / 0.28;
        shiftX = -Math.max(1, bbox.width * 0.04) * dir * p * params.intensity;
        lean = -6.5 * dir * p * params.intensity;
        sx = 0.97;
        sy = 1.03;
      } else if (t < 0.56) {
        const p = (t - 0.28) / 0.28;
        shiftX = (-1 + 4.5 * p) * Math.max(1, bbox.width * 0.03) * dir * params.intensity;
        lean = (-6.5 + 15.5 * p) * dir * params.intensity;
        sx = 1.04;
        sy = 0.96;
        showSlash = p >= 0.3;
      } else if (t < 0.78) {
        const p = (t - 0.56) / 0.22;
        shiftX = (3.5 - 1.5 * p) * Math.max(1, bbox.width * 0.025) * dir;
        lean = (9 - 3 * p) * dir;
      } else {
        const p = 1 - (t - 0.78) / 0.22;
        shiftX = 2 * Math.max(1, bbox.width * 0.02) * dir * p;
        lean = 6 * dir * p;
      }

      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftX,
        leanDeg: lean,
        scaleX: sx,
        scaleY: sy,
        capeWaveAmp: Math.max(1.2, bbox.width * 0.028),
        capeWavePhase: t * Math.PI * 3,
      });

      if (showSlash && params.includeVfx) {
        // Place slash strictly ahead of character edge so face/torso remain 100% clear
        const edgeX = dir === 1 ? bbox.maxX : bbox.minX;
        const slashCx = clamp(edgeX - dir * Math.round(bbox.width * 0.05), 3, width - 4);
        const slashCy = Math.round(bbox.minY + bbox.height * 0.48);
        const radius = Math.max(6, Math.round(bbox.height * 0.34));
        drawSlashArcVfx(
          framePixels,
          width,
          height,
          slashCx,
          slashCy,
          radius,
          dir === 1 ? -60 : 120,
          dir === 1 ? 60 : 240,
          [56, 189, 248, 255],
          [255, 255, 255, 255],
        );
      }
    } else if (params.action === 'cast') {
      const s = Math.sin(phase);
      const lift = -Math.min(headroom, (0.5 + 0.5 * s) * Math.max(1, bbox.height * 0.022));
      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftY: lift,
        breathExpandX: 0.02 * s,
        capeWaveAmp: Math.max(1.2, bbox.width * 0.028),
        capeWavePhase: phase,
      });
      framePixels = tintAndFlash(
        framePixels,
        width,
        height,
        [167, 139, 250, 255],
        Math.max(0, s) * 0.22,
      );
      if (params.includeVfx) {
        drawMagicParticles(framePixels, width, height, bbox, phase, [167, 139, 250, 255]);
      }
    } else if (params.action === 'hurt') {
      const kb = (i < 2 ? -Math.max(2, bbox.width * 0.05) : -1) * dir;
      const lean = (i < 2 ? -8.5 : -2.5) * dir * params.intensity;
      framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
        shiftX: kb,
        leanDeg: lean,
        scaleX: 0.96,
        scaleY: 1.03,
      });
      if (i === 0) {
        framePixels = tintAndFlash(framePixels, width, height, [255, 255, 255, 255], 0.8);
      } else if (i === 1) {
        framePixels = tintAndFlash(framePixels, width, height, [244, 63, 94, 255], 0.5);
      }
      if (params.includeVfx && i < 2) {
        drawHitSparks(
          framePixels,
          width,
          height,
          cx + dir * Math.round(bbox.width * 0.2),
          Math.round(bbox.minY + bbox.height * 0.42),
          i * 0.6,
        );
      }
    } else {
      // death
      if (t < 0.24) {
        const p = t / 0.24;
        framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
          shiftX: -Math.max(1.5, bbox.width * 0.04) * dir * p,
          leanDeg: -9 * dir * p,
        });
        framePixels = tintAndFlash(framePixels, width, height, [244, 63, 94, 255], 0.42);
      } else if (t < 0.68) {
        const fallP = (t - 0.24) / 0.44;
        framePixels = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
          shiftX: -Math.max(2, bbox.width * 0.06) * dir * fallP,
          leanDeg: (-9 - fallP * 74) * dir,
          scaleY: 1 - fallP * 0.14,
        });
      } else {
        const dissP = (t - 0.68) / 0.32;
        const fallen = renderPreserveDeformFrame(basePixels, width, height, bbox, bootSplit, {
          shiftX: -Math.max(2, bbox.width * 0.06) * dir,
          leanDeg: -83 * dir,
          scaleY: 0.86,
        });
        framePixels = drawDissolveScatter(fallen, width, height, dissP, 42 + i);
      }
    }

    if (params.includeVfx) {
      if (params.action === 'walk' && (i === 0 || i === Math.floor(count / 2))) {
        drawDustPuff(framePixels, width, height, cx - dir * 3, groundY, 0.35);
      } else if (params.action === 'run' && i % 2 === 0) {
        drawDustPuff(framePixels, width, height, cx - dir * 4, groundY, (i % 3) * 0.3 + 0.2);
      } else if (params.action === 'jump' && t >= 0.72 && t < 0.88) {
        drawDustPuff(framePixels, width, height, cx - 4, groundY, 0.45);
        drawDustPuff(framePixels, width, height, cx + 4, groundY, 0.45);
      }
    }

    frames.push(framePixels);
    partMaps.push(basePartMap ? new Uint8Array(basePartMap) : new Uint8Array(width * height));
  }

  return { frames, partMaps };
}

export const PRESERVE_SUPPORTED_ACTIONS: ActionType[] = [
  'idle',
  'walk',
  'run',
  'jump',
  'attack',
  'cast',
  'hurt',
  'death',
  'ambient',
];
