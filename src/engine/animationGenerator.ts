import {
  cloneBuffer,
  createBuffer,
  findNearestPaletteColor,
  getBoundingBox,
  getPixel,
  hexToRgba,
  setPixel,
  shiftBuffer,
} from './pixelBuffer';
import {
  drawDissolveScatter,
  drawDustPuff,
  drawHitSparks,
  drawMagicParticles,
  drawSlashArcVfx,
  restoreCleanOutline,
  tintAndFlash,
} from './pixelTransforms';
import {
  autoFitSkeleton,
  cloneSkeleton,
  computeGeodesicSkinning,
  renderSkinnedFrame,
  renderWaveMeshFrame,
} from './skeletalSkinning';
import { generatePreserveAnimationFrames } from './preserveAnimator';
import {
  PartId,
  type ActionType,
  type AnimationEngineMode,
  type AnimationParams,
  type AnimationTag,
  type BoundingBox,
  type JointPoint,
  type RGBA,
  type SegmentationMode,
  type SkeletonKind,
  type SpriteSkeleton,
} from '../types/project';

export interface ActionPresetInfo {
  id: ActionType;
  label: string;
  defaultFrames: number;
  loop: boolean;
  tagColor: string;
  description: string;
}

export const ACTION_PRESETS: ActionPresetInfo[] = [
  { id: 'idle', label: '待机呼吸', defaultFrames: 4, loop: true, tagColor: '#38bdf8', description: '双脚稳固站立、胸腔呼吸起伏与手臂次级摆动' },
  { id: 'walk', label: '行走循环', defaultFrames: 6, loop: true, tagColor: '#34d399', description: '骨骼铰链迈步抬脚、骨盆起伏与双臂自然反摆' },
  { id: 'run', label: '疾跑冲刺', defaultFrames: 6, loop: true, tagColor: '#22c55e', description: '前倾冲刺姿态、大幅跨步腾空与地面扬尘' },
  { id: 'jump', label: '跳跃腾空', defaultFrames: 6, loop: false, tagColor: '#f59e0b', description: '蓄力下蹲、拉升起跳、滞空收腿与落地缓冲' },
  { id: 'attack', label: '挥砍攻击', defaultFrames: 6, loop: false, tagColor: '#f43f5e', description: '后撤蓄力、跨步前冲挥臂与精准手部剑气弧光' },
  { id: 'cast', label: '施法吟唱', defaultFrames: 6, loop: true, tagColor: '#a78bfa', description: '双臂高举聚能、法力脉冲与环绕符文粒子' },
  { id: 'hurt', label: '受击硬直', defaultFrames: 4, loop: false, tagColor: '#fb7185', description: '受击白/红闪、脊柱后仰硬直与打击火花' },
  { id: 'death', label: '倒地消散', defaultFrames: 6, loop: false, tagColor: '#94a3b8', description: '屈膝失衡、倒地折叠与像素消散粒子' },
  { id: 'ambient', label: '环境微动', defaultFrames: 4, loop: true, tagColor: '#2dd4bf', description: '水波流动、火焰摇曳或树叶随风连续波浪摆动' },
];

export type DetectedSpriteKind = SkeletonKind;

export interface SpriteAnalysis {
  bbox: BoundingBox;
  kind: DetectedSpriteKind;
  partMap: Uint8Array;
  skeleton: SpriteSkeleton;
  hasEyes: boolean;
  hasWeapon: boolean;
  hasDarkOutline: boolean;
  groundY: number;
  centerX: number;
}

const PART_OVERLAY_COLORS: Record<number, RGBA> = {
  [PartId.HEAD]: [56, 189, 248, 175],
  [PartId.TORSO]: [52, 211, 153, 165],
  [PartId.LEFT_ARM]: [251, 191, 36, 175],
  [PartId.RIGHT_ARM]: [249, 115, 22, 175],
  [PartId.LEFT_LEG]: [129, 140, 248, 175],
  [PartId.RIGHT_LEG]: [192, 132, 252, 175],
  [PartId.WEAPON]: [244, 63, 94, 185],
  [PartId.ACCESSORY]: [45, 212, 191, 170],
  [PartId.EYES]: [255, 255, 255, 220],
};

export function renderPartOverlay(
  partMap: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = createBuffer(width, height);
  for (let i = 0; i < width * height; i++) {
    const p = partMap[i];
    if (p === PartId.NONE) continue;
    const col = PART_OVERLAY_COLORS[p] ?? [200, 200, 200, 140];
    const idx = i * 4;
    out[idx] = col[0];
    out[idx + 1] = col[1];
    out[idx + 2] = col[2];
    out[idx + 3] = col[3];
  }
  return out;
}

export function analyzeSprite(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  existingPartMap?: Uint8Array,
  mode: SegmentationMode = 'auto',
  customSkeleton?: SpriteSkeleton,
): SpriteAnalysis {
  const bbox = getBoundingBox(pixels, width, height);
  if (bbox.empty) {
    const sk = customSkeleton
      ? cloneSkeleton(customSkeleton)
      : autoFitSkeleton(pixels, width, height, mode, existingPartMap);
    return {
      bbox,
      kind: sk.kind,
      partMap: new Uint8Array(width * height),
      skeleton: sk,
      hasEyes: false,
      hasWeapon: false,
      hasDarkOutline: false,
      groundY: height - 2,
      centerX: Math.floor(width / 2),
    };
  }

  const centerX = Math.round((bbox.minX + bbox.maxX) / 2);
  const groundY = bbox.maxY;

  let darkOutlineCount = 0;
  let opaqueCount = 0;
  let coveredByExisting = 0;

  for (let y = bbox.minY; y <= bbox.maxY; y++) {
    for (let x = bbox.minX; x <= bbox.maxX; x++) {
      const idx = y * width + x;
      const off = idx * 4;
      if (pixels[off + 3] <= 20) continue;
      opaqueCount++;
      if (existingPartMap && existingPartMap[idx] > 0) coveredByExisting++;
      const lum = pixels[off] * 0.299 + pixels[off + 1] * 0.587 + pixels[off + 2] * 0.114;
      if (lum < 48) darkOutlineCount++;
    }
  }

  const hasDarkOutline = opaqueCount > 0 && darkOutlineCount / opaqueCount >= 0.12;
  const skeleton = customSkeleton
    ? cloneSkeleton(customSkeleton)
    : autoFitSkeleton(pixels, width, height, mode, existingPartMap);

  // Use existing procedural partMap if high coverage & auto mode, else geodesic skinning partMap
  let partMap: Uint8Array;
  if (
    existingPartMap &&
    mode === 'auto' &&
    !customSkeleton &&
    opaqueCount > 0 &&
    coveredByExisting / opaqueCount >= 0.6
  ) {
    partMap = new Uint8Array(existingPartMap);
  } else {
    const skin = computeGeodesicSkinning(pixels, width, height, skeleton);
    partMap = skin.partMap;
  }

  let hasEyes = false;
  let hasWeapon = false;
  for (let i = 0; i < partMap.length; i++) {
    if (partMap[i] === PartId.EYES) hasEyes = true;
    if (partMap[i] === PartId.WEAPON) hasWeapon = true;
  }

  return {
    bbox,
    kind: skeleton.kind,
    partMap,
    skeleton,
    hasEyes,
    hasWeapon,
    hasDarkOutline,
    groundY,
    centerX,
  };
}

function rotatePointAround(pt: JointPoint, pivot: JointPoint, angleDeg: number): JointPoint {
  if (Math.abs(angleDeg) < 0.05) return { x: pt.x, y: pt.y };
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - pivot.x;
  const dy = pt.y - pivot.y;
  return {
    x: pivot.x + dx * cos - dy * sin,
    y: pivot.y + dx * sin + dy * cos,
  };
}

function translatePoint(pt: JointPoint, dx: number, dy: number): JointPoint {
  return { x: pt.x + dx, y: pt.y + dy };
}

interface HumanoidPoseInput {
  pelvisDx?: number;
  pelvisDy?: number;
  torsoAngle?: number;
  torsoLengthScale?: number;
  headAngle?: number;
  leftArmAngle?: number;
  rightArmAngle?: number;
  leftLegAngle?: number;
  rightLegAngle?: number;
  leftFootLiftY?: number;
  rightFootLiftY?: number;
  leftFootPin?: boolean;
  rightFootPin?: boolean;
}

function poseHumanoidSkeleton(
  rest: SpriteSkeleton,
  p: HumanoidPoseInput,
): SpriteSkeleton {
  const out = cloneSkeleton(rest);
  const rj = rest.joints;
  const oj = out.joints;

  const pDx = p.pelvisDx ?? 0;
  const pDy = p.pelvisDy ?? 0;
  const tAng = p.torsoAngle ?? 0;
  const tScale = p.torsoLengthScale ?? 1;

  // 1. Pelvis
  oj.pelvis = translatePoint(rj.pelvis, pDx, pDy);

  // 2. Spine & Shoulders rotate rigidly around pelvis (with optional subtle chest breath scale)
  const scaleFromPelvis = (pt: JointPoint): JointPoint => ({
    x: rj.pelvis.x + (pt.x - rj.pelvis.x),
    y: rj.pelvis.y + (pt.y - rj.pelvis.y) * tScale,
  });

  const moveTorsoChild = (pt: JointPoint): JointPoint =>
    rotatePointAround(translatePoint(scaleFromPelvis(pt), pDx, pDy), oj.pelvis, tAng);

  oj.chest = moveTorsoChild(rj.chest);
  oj.neck = moveTorsoChild(rj.neck);
  oj.leftShoulder = moveTorsoChild(rj.leftShoulder);
  oj.rightShoulder = moveTorsoChild(rj.rightShoulder);

  // 3. Head follows neck and rotates around neck
  const neckDeltaX = oj.neck.x - rj.neck.x;
  const neckDeltaY = oj.neck.y - rj.neck.y;
  oj.headTop = rotatePointAround(
    translatePoint(rj.headTop, neckDeltaX, neckDeltaY),
    oj.neck,
    tAng + (p.headAngle ?? 0),
  );

  // 4. Arms follow shoulders and rotate cleanly from shoulder pivots
  const lShDx = oj.leftShoulder.x - rj.leftShoulder.x;
  const lShDy = oj.leftShoulder.y - rj.leftShoulder.y;
  oj.leftHand = rotatePointAround(
    translatePoint(rj.leftHand, lShDx, lShDy),
    oj.leftShoulder,
    tAng + (p.leftArmAngle ?? 0),
  );

  const rShDx = oj.rightShoulder.x - rj.rightShoulder.x;
  const rShDy = oj.rightShoulder.y - rj.rightShoulder.y;
  oj.rightHand = rotatePointAround(
    translatePoint(rj.rightHand, rShDx, rShDy),
    oj.rightShoulder,
    tAng + (p.rightArmAngle ?? 0),
  );

  // 5. Legs follow pelvis/hips and rotate from hips (or stay planted on ground)
  if (!p.leftFootPin) {
    const movedL = rotatePointAround(
      translatePoint(rj.leftFoot, pDx, pDy),
      oj.pelvis,
      p.leftLegAngle ?? 0,
    );
    oj.leftFoot = { x: movedL.x, y: movedL.y - (p.leftFootLiftY ?? 0) };
  }
  if (!p.rightFootPin) {
    const movedR = rotatePointAround(
      translatePoint(rj.rightFoot, pDx, pDy),
      oj.pelvis,
      p.rightLegAngle ?? 0,
    );
    oj.rightFoot = { x: movedR.x, y: movedR.y - (p.rightFootLiftY ?? 0) };
  }

  return out;
}

function poseQuadrupedSkeleton(
  rest: SpriteSkeleton,
  p: {
    bodyDx?: number;
    bodyDy?: number;
    spineAngle?: number;
    headAngle?: number;
    tailAngle?: number;
    frontLAngle?: number;
    frontRAngle?: number;
    rearLAngle?: number;
    rearRAngle?: number;
    liftFL?: number;
    liftFR?: number;
    liftRL?: number;
    liftRR?: number;
    pinFeet?: boolean;
  },
): SpriteSkeleton {
  const out = cloneSkeleton(rest);
  const rj = rest.joints;
  const oj = out.joints;
  const dx = p.bodyDx ?? 0;
  const dy = p.bodyDy ?? 0;
  const midRest: JointPoint = {
    x: (rj.chest.x + rj.pelvis.x) / 2,
    y: (rj.chest.y + rj.pelvis.y) / 2,
  };
  const midPosed = translatePoint(midRest, dx, dy);

  oj.chest = rotatePointAround(translatePoint(rj.chest, dx, dy), midPosed, p.spineAngle ?? 0);
  oj.pelvis = rotatePointAround(translatePoint(rj.pelvis, dx, dy), midPosed, p.spineAngle ?? 0);
  oj.neck = rotatePointAround(translatePoint(rj.neck, dx, dy), midPosed, p.spineAngle ?? 0);
  oj.head = rotatePointAround(
    translatePoint(rj.head, oj.neck.x - rj.neck.x, oj.neck.y - rj.neck.y),
    oj.neck,
    p.headAngle ?? 0,
  );
  oj.tailTip = rotatePointAround(
    translatePoint(rj.tailTip, oj.pelvis.x - rj.pelvis.x, oj.pelvis.y - rj.pelvis.y),
    oj.pelvis,
    p.tailAngle ?? 0,
  );

  if (!p.pinFeet) {
    const fLDx = oj.chest.x - rj.chest.x;
    const fLDy = oj.chest.y - rj.chest.y;
    const fL = rotatePointAround(translatePoint(rj.frontFootL, fLDx, fLDy), oj.chest, p.frontLAngle ?? 0);
    const fR = rotatePointAround(translatePoint(rj.frontFootR, fLDx, fLDy), oj.chest, p.frontRAngle ?? 0);
    oj.frontFootL = { x: fL.x, y: fL.y - (p.liftFL ?? 0) };
    oj.frontFootR = { x: fR.x, y: fR.y - (p.liftFR ?? 0) };

    const rDx = oj.pelvis.x - rj.pelvis.x;
    const rDy = oj.pelvis.y - rj.pelvis.y;
    const rL = rotatePointAround(translatePoint(rj.rearFootL, rDx, rDy), oj.pelvis, p.rearLAngle ?? 0);
    const rR = rotatePointAround(translatePoint(rj.rearFootR, rDx, rDy), oj.pelvis, p.rearRAngle ?? 0);
    oj.rearFootL = { x: rL.x, y: rL.y - (p.liftRL ?? 0) };
    oj.rearFootR = { x: rR.x, y: rR.y - (p.liftRR ?? 0) };
  }
  return out;
}

export interface GeneratedAnimationResult {
  frames: Uint8ClampedArray[];
  partMaps: Uint8Array[];
  suggestedTag: {
    name: string;
    color: string;
    loop: boolean;
  };
}

export function generateAnimationFrames(
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: AnimationParams,
  existingPartMap?: Uint8Array,
): GeneratedAnimationResult {
  const count = Math.max(2, Math.min(24, Math.round(params.frameCount)));
  const analysis = analyzeSprite(
    basePixels,
    width,
    height,
    existingPartMap,
    params.segmentationMode,
    params.skeleton,
  );
  const preset = ACTION_PRESETS.find((a) => a.id === params.action) ?? ACTION_PRESETS[0];

  if (analysis.bbox.empty) {
    const frames = Array.from({ length: count }, () => cloneBuffer(basePixels));
    const partMaps = Array.from({ length: count }, () => new Uint8Array(width * height));
    return {
      frames,
      partMaps,
      suggestedTag: { name: preset.label, color: preset.tagColor, loop: preset.loop },
    };
  }

  const bbox = analysis.bbox;
  const groundY = analysis.groundY;
  const cx = analysis.centerX;

  const engineMode = params.engineMode ?? 'auto';
  const shouldUsePreserve =
    engineMode === 'preserve' ||
    (engineMode === 'auto' &&
      !params.skeleton &&
      (Math.max(width, height) >= 48 || !existingPartMap) &&
      analysis.kind !== 'quadruped');

  if (shouldUsePreserve) {
    const preserved = generatePreserveAnimationFrames(
      basePixels,
      width,
      height,
      {
        ...params,
        facing: params.facing ?? analysis.skeleton.facing,
      },
      analysis.partMap,
    );
    return {
      frames: preserved.frames,
      partMaps: preserved.partMaps,
      suggestedTag: {
        name: preset.label,
        color: preset.tagColor,
        loop: preset.loop,
      },
    };
  }

  const baseSkeleton = cloneSkeleton(analysis.skeleton);
  if (params.facing) {
    baseSkeleton.facing = params.facing;
  }
  const dir = baseSkeleton.facing === 'right' ? 1 : -1;
  const scaleFactor = Math.max(0.5, bbox.height / 28) * params.intensity;
  const headroom = Math.max(1, bbox.minY - 1);

  // Precompute geodesic skinning once for all frames of this action!
  const useMeshSkinning =
    baseSkeleton.kind === 'humanoid' || baseSkeleton.kind === 'quadruped';
  const skin = useMeshSkinning
    ? computeGeodesicSkinning(basePixels, width, height, baseSkeleton)
    : null;

  const frames: Uint8ClampedArray[] = [];
  const partMaps: Uint8Array[] = [];

  for (let i = 0; i < count; i++) {
    const phase = (i / count) * Math.PI * 2;
    const t = count > 1 ? i / (count - 1) : 0;
    let framePixels: Uint8ClampedArray | null = null;
    let framePartMap: Uint8Array = new Uint8Array(analysis.partMap);

    // 1. Ambient tile/prop & Slime / Floating continuous wave mesh animations
    if (params.action === 'ambient') {
      if (baseSkeleton.kind === 'whole') {
        const shiftX = Math.round((i / count) * Math.max(2, Math.floor(width / 8)));
        const shiftY = Math.round(Math.sin(phase) * Math.max(1, scaleFactor * 0.6));
        framePixels = shiftBuffer(basePixels, width, height, shiftX, shiftY, true);
      } else {
        framePixels = renderWaveMeshFrame(basePixels, width, height, bbox, {
          waveAmpX: Math.max(1, 1.4 * scaleFactor),
          waveFreqY: (Math.PI * 2) / Math.max(8, bbox.height * 0.85),
          wavePhase: phase,
          anchorBottomOnly: baseSkeleton.kind !== 'floating',
          shiftY: baseSkeleton.kind === 'floating' ? Math.sin(phase) * Math.min(headroom, 1.5 * scaleFactor) : 0,
        });
      }
    } else if (
      !useMeshSkinning &&
      (params.action === 'idle' || params.action === 'walk' || params.action === 'run' || params.action === 'jump' || params.action === 'attack' || params.action === 'cast')
    ) {
      // Smooth elastic/wave deformation for Slime / Floating / Whole objects
      let sx = 1;
      let sy = 1;
      let dx = 0;
      let dy = 0;
      let waveAmp = baseSkeleton.kind === 'floating' ? 1.2 * scaleFactor : 0;

      if (params.action === 'idle') {
        const s = Math.sin(phase);
        if (baseSkeleton.kind === 'floating') {
          dy = Math.sin(phase) * Math.min(headroom, 1.8 * scaleFactor);
        } else {
          sx = 1 + s * 0.08 * params.intensity;
          sy = 1 - s * 0.09 * params.intensity;
        }
      } else if (params.action === 'walk' || params.action === 'run') {
        const hop = Math.max(0, Math.sin(phase));
        const amp = params.action === 'run' ? 1.4 : 1.0;
        sx = hop > 0.35 ? 0.9 : 1.12;
        sy = hop > 0.35 ? 1.14 : 0.88;
        dy = -Math.min(headroom, hop * 3.2 * scaleFactor * amp);
        dx = Math.cos(phase) * 1.2 * scaleFactor * dir;
      } else if (params.action === 'jump') {
        if (t < 0.22) {
          sx = 1.18;
          sy = 0.82;
        } else if (t < 0.7) {
          const arc = Math.sin(((t - 0.22) / 0.48) * Math.PI);
          sx = 0.88 + arc * 0.1;
          sy = 1.14 - arc * 0.1;
          dy = -Math.min(headroom, arc * 5.5 * scaleFactor);
        } else if (t < 0.88) {
          sx = 1.2;
          sy = 0.8;
        }
      } else if (params.action === 'attack') {
        const lunge = t >= 0.28 && t < 0.65;
        sx = lunge ? 1.24 : 0.94;
        sy = lunge ? 0.84 : 1.08;
        dx = (lunge ? 3.5 : t < 0.28 ? -1.5 : 0.5) * scaleFactor * dir;
      } else if (params.action === 'cast') {
        const pulse = Math.sin(phase);
        sx = 1 + pulse * 0.06;
        sy = 1 - pulse * 0.06;
        dy = -Math.min(headroom, (0.5 + 0.5 * pulse) * 2 * scaleFactor);
        waveAmp = 1.0;
      }

      framePixels = renderWaveMeshFrame(basePixels, width, height, bbox, {
        scaleX: sx,
        scaleY: sy,
        anchorX: cx,
        anchorY: groundY,
        shiftX: dx,
        shiftY: dy,
        waveAmpX: waveAmp,
        waveFreqY: 0.35,
        wavePhase: phase,
        anchorBottomOnly: baseSkeleton.kind === 'slime',
      });

      if (params.action === 'attack' && t >= 0.28 && t < 0.58 && params.includeVfx) {
        const slashX = clamp(cx + dir * Math.round(bbox.width * 0.45), 3, width - 4);
        const slashY = Math.round(bbox.minY + bbox.height * 0.45);
        drawSlashArcVfx(
          framePixels,
          width,
          height,
          slashX,
          slashY,
          Math.max(5, Math.round(bbox.height * 0.42)),
          dir === 1 ? -65 : 115,
          dir === 1 ? 65 : 245,
          [56, 189, 248, 255],
          [255, 255, 255, 255],
        );
      } else if (params.action === 'cast') {
        framePixels = tintAndFlash(
          framePixels,
          width,
          height,
          [167, 139, 250, 255],
          Math.max(0, Math.sin(phase)) * 0.25,
        );
        if (params.includeVfx) {
          drawMagicParticles(framePixels, width, height, bbox, phase, [167, 139, 250, 255]);
        }
      }
    } else if (baseSkeleton.kind === 'quadruped' && skin) {
      let posed = cloneSkeleton(baseSkeleton);
      if (params.action === 'idle') {
        const s = Math.sin(phase);
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDy: s * Math.max(0.4, 0.7 * scaleFactor),
          headAngle: Math.sin(phase - 0.6) * 4 * dir,
          tailAngle: Math.sin(phase) * 16,
          pinFeet: true,
        });
      } else if (params.action === 'walk' || params.action === 'run') {
        const isRun = params.action === 'run';
        const swing = (isRun ? 32 : 20) * params.intensity;
        const liftAmp = Math.max(1, (isRun ? 2.8 : 1.6) * scaleFactor);
        const sA = Math.sin(phase);
        const sB = -sA;
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDy: -Math.abs(Math.sin(phase)) * (isRun ? 1.8 : 0.9) * scaleFactor,
          spineAngle: sA * (isRun ? 7 : 3) * dir,
          headAngle: -sA * 4 * dir,
          tailAngle: Math.cos(phase) * 18,
          frontLAngle: sA * swing,
          rearRAngle: sA * swing,
          frontRAngle: sB * swing,
          rearLAngle: sB * swing,
          liftFL: Math.max(0, Math.cos(phase)) * liftAmp,
          liftRR: Math.max(0, Math.cos(phase)) * liftAmp,
          liftFR: Math.max(0, -Math.cos(phase)) * liftAmp,
          liftRL: Math.max(0, -Math.cos(phase)) * liftAmp,
        });
      } else if (params.action === 'jump') {
        const arc = t >= 0.2 && t < 0.72 ? Math.sin(((t - 0.2) / 0.52) * Math.PI) : 0;
        const crouch = t < 0.2 || (t >= 0.72 && t < 0.9) ? 1 : 0;
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDy: crouch ? 1.4 * scaleFactor : -Math.min(headroom, arc * 4.5 * scaleFactor),
          spineAngle: t < 0.45 ? -10 * dir : 8 * dir,
          frontLAngle: arc * -28 * dir,
          frontRAngle: arc * -24 * dir,
          rearLAngle: arc * 26 * dir,
          rearRAngle: arc * 22 * dir,
          pinFeet: crouch === 1,
        });
      } else if (params.action === 'attack') {
        const lunge = t >= 0.28 && t < 0.62 ? 1 : t < 0.28 ? -0.4 : 0.2;
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDx: lunge * 2.5 * scaleFactor * dir,
          bodyDy: lunge > 0.5 ? -1 : 0.8,
          spineAngle: lunge * 12 * dir,
          headAngle: lunge * 16 * dir,
          frontLAngle: lunge * -28 * dir,
          frontRAngle: lunge * -32 * dir,
        });
      } else if (params.action === 'hurt') {
        const kb = i < 2 ? -2 * scaleFactor * dir : -0.8 * dir;
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDx: kb,
          spineAngle: -14 * dir,
          headAngle: -10 * dir,
          pinFeet: true,
        });
      } else if (params.action === 'death') {
        const fallP = clamp(t / 0.65, 0, 1);
        posed = poseQuadrupedSkeleton(baseSkeleton, {
          bodyDy: fallP * bbox.height * 0.28,
          spineAngle: -fallP * 70 * dir,
          headAngle: -fallP * 20 * dir,
        });
      }
      const res = renderSkinnedFrame(basePixels, skin, posed);
      framePixels = res.pixels;
      framePartMap = res.partMap;
    } else if (skin) {
      // HUMANOID Articulated Skeletal Mesh Animation!
      let posed = cloneSkeleton(baseSkeleton);
      let globalDx = 0;
      let globalDy = 0;
      let showSlash = false;
      const frontIsRight = dir === 1;

      if (params.action === 'idle') {
        const s = Math.sin(phase);
        const lagS = Math.sin(phase - 0.8);
        const breathAmp = Math.max(0.35, Math.min(1.4, bbox.height * 0.032)) * params.intensity;
        const armSwing = 4.5 * params.intensity;

        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDy: s * breathAmp * 0.25,
          torsoLengthScale: 1 + s * 0.035 * params.intensity,
          torsoAngle: s * 1.5 * dir,
          headAngle: lagS * 2.5 * dir,
          leftArmAngle: lagS * armSwing,
          rightArmAngle: -lagS * armSwing,
          leftFootPin: true,
          rightFootPin: true,
        });
      } else if (params.action === 'walk') {
        const s = Math.sin(phase);
        const c = Math.cos(phase);
        const legSwing = 22 * params.intensity;
        const armSwing = 19 * params.intensity;
        const bobAmp = Math.max(0.6, Math.min(headroom, 1.5 * scaleFactor));
        const liftAmp = Math.max(1, 1.9 * scaleFactor);

        // Passing pose = pelvis highest (-bobAmp), Contact pose = pelvis lowest
        const bob = -Math.abs(s) * bobAmp;

        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDy: bob,
          torsoAngle: 4 * dir + c * 2,
          headAngle: -2 * dir + Math.sin(phase * 2) * 1.8,
          leftLegAngle: s * legSwing,
          rightLegAngle: -s * legSwing,
          leftFootLiftY: Math.max(0, c) * liftAmp,
          rightFootLiftY: Math.max(0, -c) * liftAmp,
          leftArmAngle: -s * armSwing,
          rightArmAngle: s * armSwing,
        });
      } else if (params.action === 'run') {
        const s = Math.sin(phase);
        const c = Math.cos(phase);
        const legSwing = 34 * params.intensity;
        const armSwing = 32 * params.intensity;
        const bounce = -Math.abs(s) * Math.min(headroom, 2.4 * scaleFactor);
        const liftAmp = Math.max(1.2, 2.7 * scaleFactor);

        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDy: bounce,
          torsoAngle: 12 * dir + c * 3,
          headAngle: -7 * dir,
          leftLegAngle: s * legSwing,
          rightLegAngle: -s * legSwing,
          leftFootLiftY: Math.max(0, c) * liftAmp,
          rightFootLiftY: Math.max(0, -c) * liftAmp,
          leftArmAngle: -s * armSwing,
          rightArmAngle: s * armSwing,
        });
      } else if (params.action === 'jump') {
        const maxLift = Math.min(headroom, 5.5 * scaleFactor);
        if (t < 0.2) {
          // Crouch anticipation with planted feet
          const p = t / 0.2;
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDy: p * Math.max(1, 2.2 * scaleFactor),
            torsoLengthScale: 1 - p * 0.08,
            torsoAngle: p * 10 * dir,
            headAngle: -p * 6 * dir,
            leftArmAngle: p * 26,
            rightArmAngle: -p * 26,
            leftFootPin: true,
            rightFootPin: true,
          });
        } else if (t < 0.45) {
          // Launch upward stretch
          const p = (t - 0.2) / 0.25;
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDy: -p * maxLift * 0.85,
            torsoLengthScale: 1 + p * 0.06,
            torsoAngle: -4 * dir,
            leftArmAngle: -46 * p,
            rightArmAngle: 46 * p,
            leftLegAngle: 10 * dir,
            rightLegAngle: -8 * dir,
          });
        } else if (t < 0.72) {
          // Airborne peak tuck
          const p = Math.sin(((t - 0.45) / 0.27) * Math.PI);
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDy: -maxLift * (0.85 + 0.15 * p),
            torsoAngle: 4 * dir,
            leftArmAngle: -54,
            rightArmAngle: 54,
            leftLegAngle: 18 * dir,
            rightLegAngle: -14 * dir,
            leftFootLiftY: Math.max(1, 2.2 * scaleFactor),
            rightFootLiftY: Math.max(1, 2.8 * scaleFactor),
          });
        } else if (t < 0.88) {
          // Impact landing squash
          const p = 1 - (t - 0.72) / 0.16;
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDy: p * Math.max(1, 2.5 * scaleFactor),
            torsoLengthScale: 1 - p * 0.1,
            torsoAngle: 10 * dir * p,
            leftArmAngle: 30 * p,
            rightArmAngle: -30 * p,
            leftFootPin: true,
            rightFootPin: true,
          });
        }
      } else if (params.action === 'attack') {
        let torsoAng = 0;
        let lungeX = 0;
        let frontArmAng = 0;
        let backArmAng = 0;
        let frontLegAng = 0;
        let backLegAng = 0;

        if (t < 0.28) {
          // Pull-back windup
          const p = t / 0.28;
          torsoAng = -12 * dir * p;
          lungeX = -1.2 * scaleFactor * dir * p;
          frontArmAng = -72 * dir * p * params.intensity;
          backArmAng = 24 * dir * p;
          frontLegAng = -10 * dir * p;
          backLegAng = 8 * dir * p;
        } else if (t < 0.56) {
          // Fast forward strike
          const p = (t - 0.28) / 0.28;
          torsoAng = (-12 + 26 * p) * dir;
          lungeX = (-1.2 + 3.8 * p) * scaleFactor * dir;
          frontArmAng = (-72 + 134 * p) * dir * params.intensity;
          backArmAng = (24 - 58 * p) * dir;
          frontLegAng = 18 * dir * p;
          backLegAng = -16 * dir * p;
          showSlash = p >= 0.35;
        } else if (t < 0.78) {
          // Follow-through
          const p = (t - 0.56) / 0.22;
          torsoAng = (14 - 4 * p) * dir;
          lungeX = (2.6 - 0.8 * p) * scaleFactor * dir;
          frontArmAng = (62 + 16 * p) * dir * params.intensity;
          backArmAng = -34 * dir;
          frontLegAng = (18 - 6 * p) * dir;
          backLegAng = (-16 + 5 * p) * dir;
        } else {
          // Smooth recovery to rest
          const p = 1 - (t - 0.78) / 0.22;
          torsoAng = 10 * dir * p;
          lungeX = 1.8 * scaleFactor * dir * p;
          frontArmAng = 78 * dir * p * params.intensity;
          backArmAng = -34 * dir * p;
          frontLegAng = 12 * dir * p;
          backLegAng = -11 * dir * p;
        }

        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDx: lungeX,
          pelvisDy: Math.abs(lungeX) > 1 ? 0.6 : 0,
          torsoAngle: torsoAng,
          headAngle: -torsoAng * 0.35,
          leftArmAngle: frontIsRight ? backArmAng : frontArmAng,
          rightArmAngle: frontIsRight ? frontArmAng : backArmAng,
          leftLegAngle: frontIsRight ? backLegAng : frontLegAng,
          rightLegAngle: frontIsRight ? frontLegAng : backLegAng,
        });
      } else if (params.action === 'cast') {
        const s = Math.sin(phase);
        const lift = Math.min(headroom, (0.5 + 0.5 * s) * 1.6 * scaleFactor);
        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDy: -lift,
          torsoAngle: -4 * dir,
          headAngle: -6 * dir + s * 3,
          leftArmAngle: 52 + s * 12 * params.intensity,
          rightArmAngle: -52 - s * 12 * params.intensity,
          leftFootPin: true,
          rightFootPin: true,
        });
      } else if (params.action === 'hurt') {
        const kb = i === 0 ? -2.2 * scaleFactor * dir : i === 1 ? -3.0 * scaleFactor * dir : -1.0 * dir;
        const snap = i < 2 ? -18 * dir * params.intensity : -6 * dir;
        posed = poseHumanoidSkeleton(baseSkeleton, {
          pelvisDx: kb,
          torsoAngle: snap,
          headAngle: snap * 0.6,
          leftArmAngle: 34 * dir,
          rightArmAngle: 42 * dir,
          leftLegAngle: -8 * dir,
          rightLegAngle: 12 * dir,
        });
      } else if (params.action === 'death') {
        if (t < 0.25) {
          const p = t / 0.25;
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDx: -2 * scaleFactor * dir * p,
            torsoAngle: -16 * dir * p,
            headAngle: -10 * dir * p,
            leftArmAngle: 26 * dir * p,
            rightArmAngle: -26 * dir * p,
          });
        } else {
          const fallP = clamp((t - 0.25) / 0.45, 0, 1);
          const legLen = Math.max(
            4,
            Math.abs(baseSkeleton.joints.leftFoot.y - baseSkeleton.joints.pelvis.y),
          );
          // Knees buckle down as torso collapses onto ground
          posed = poseHumanoidSkeleton(baseSkeleton, {
            pelvisDx: -2 * scaleFactor * dir - fallP * 2 * scaleFactor * dir,
            pelvisDy: fallP * legLen * 0.72,
            torsoAngle: (-16 - fallP * 68) * dir,
            headAngle: -fallP * 14 * dir,
            leftArmAngle: (26 - fallP * 40) * dir,
            rightArmAngle: (-26 - fallP * 25) * dir,
            leftLegAngle: -fallP * 48 * dir,
            rightLegAngle: fallP * 38 * dir,
          });
        }
      }

      const res = renderSkinnedFrame(basePixels, skin, posed, { globalDx, globalDy });
      framePixels = res.pixels;
      framePartMap = res.partMap;

      // Post-effects (VFX / Flash / Dissolve) anchored to actual posed joints!
      if (params.action === 'attack' && showSlash && params.includeVfx) {
        const handPt = frontIsRight ? posed.joints.rightHand : posed.joints.leftHand;
        const shPt = frontIsRight ? posed.joints.rightShoulder : posed.joints.leftShoulder;
        const radius = Math.max(5, Math.round(Math.hypot(handPt.x - shPt.x, handPt.y - shPt.y) * 1.15));
        const arcCx = clamp(Math.round(shPt.x + dir * radius * 0.45), 2, width - 3);
        const arcCy = clamp(Math.round((shPt.y + handPt.y) / 2), 2, height - 3);
        drawSlashArcVfx(
          framePixels,
          width,
          height,
          arcCx,
          arcCy,
          radius,
          dir === 1 ? -65 : 115,
          dir === 1 ? 65 : 245,
          [56, 189, 248, 255],
          [255, 255, 255, 255],
        );
      } else if (params.action === 'cast') {
        const pulse = Math.max(0, Math.sin(phase));
        framePixels = tintAndFlash(framePixels, width, height, [167, 139, 250, 255], pulse * 0.28);
        if (params.includeVfx) {
          drawMagicParticles(framePixels, width, height, bbox, phase, [167, 139, 250, 255]);
        }
      } else if (params.action === 'hurt') {
        if (i === 0) {
          framePixels = tintAndFlash(framePixels, width, height, [255, 255, 255, 255], 0.85);
        } else if (i === 1) {
          framePixels = tintAndFlash(framePixels, width, height, [244, 63, 94, 255], 0.55);
        }
        if (params.includeVfx && i < 2) {
          const chest = posed.joints.chest;
          drawHitSparks(framePixels, width, height, Math.round(chest.x), Math.round(chest.y), i * 0.6);
        }
      } else if (params.action === 'death' && t > 0.68) {
        const dissP = (t - 0.68) / 0.32;
        framePixels = drawDissolveScatter(framePixels, width, height, dissP, 42 + i);
      }
    }

    if (framePixels === null) {
      framePixels = cloneBuffer(basePixels);
    }

    // Hurt / Death handling for quadruped as well
    if (baseSkeleton.kind === 'quadruped') {
      if (params.action === 'hurt') {
        if (i === 0) {
          framePixels = tintAndFlash(framePixels, width, height, [255, 255, 255, 255], 0.85);
        } else if (i === 1) {
          framePixels = tintAndFlash(framePixels, width, height, [244, 63, 94, 255], 0.55);
        }
        if (params.includeVfx && i < 2) {
          drawHitSparks(framePixels, width, height, cx, Math.round(bbox.minY + bbox.height * 0.4), i * 0.6);
        }
      } else if (params.action === 'death' && t > 0.68) {
        framePixels = drawDissolveScatter(framePixels, width, height, (t - 0.68) / 0.32, 42 + i);
      }
    }

    if (params.preserveOutline && analysis.hasDarkOutline && params.action !== 'death') {
      framePixels = restoreCleanOutline(framePixels, width, height, [24, 20, 37, 255]);
    }

    // Add ground dust puffs on contact frames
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
    partMaps.push(framePartMap);
  }

  return {
    frames,
    partMaps,
    suggestedTag: {
      name: preset.label,
      color: preset.tagColor,
      loop: preset.loop,
    },
  };
}

export function generateFullActionPack(
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  actions: ActionType[],
  existingPartMap?: Uint8Array,
  options?: {
    intensity?: number;
    includeVfx?: boolean;
    preserveOutline?: boolean;
    segmentationMode?: SegmentationMode;
    engineMode?: AnimationEngineMode;
    facing?: 'right' | 'left';
    skeleton?: SpriteSkeleton;
  },
): {
  frames: Uint8ClampedArray[];
  partMaps: Uint8Array[];
  frameNames: string[];
  tags: AnimationTag[];
} {
  const frames: Uint8ClampedArray[] = [];
  const partMaps: Uint8Array[] = [];
  const frameNames: string[] = [];
  const tags: AnimationTag[] = [];

  const chosen =
    actions.length > 0
      ? actions
      : (['idle', 'walk', 'jump', 'attack', 'hurt', 'death'] as ActionType[]);

  for (const action of chosen) {
    const preset = ACTION_PRESETS.find((p) => p.id === action) ?? ACTION_PRESETS[0];
    const startIdx = frames.length;
    const result = generateAnimationFrames(
      basePixels,
      width,
      height,
      {
        action,
        frameCount: preset.defaultFrames,
        intensity: options?.intensity ?? 1.0,
        includeVfx: options?.includeVfx ?? true,
        preserveOutline: options?.preserveOutline ?? true,
        segmentationMode: options?.segmentationMode ?? 'auto',
        engineMode: options?.engineMode,
        facing: options?.facing,
        skeleton: options?.skeleton,
      },
      existingPartMap,
    );
    for (let i = 0; i < result.frames.length; i++) {
      frames.push(result.frames[i]);
      partMaps.push(result.partMaps[i]);
      frameNames.push(`${preset.label} ${i + 1}`);
    }
    tags.push({
      id: `tag_${action}_${startIdx}`,
      name: preset.label,
      color: preset.tagColor,
      fromFrame: startIdx,
      toFrame: frames.length - 1,
      loop: preset.loop,
    });
  }

  return { frames, partMaps, frameNames, tags };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Generates crisp pixel-art in-between frames between two keyframes A and B
 * without semi-transparent blur or ghost double-exposures.
 */
export function interpolateFrames(
  bufA: Uint8ClampedArray,
  bufB: Uint8ClampedArray,
  width: number,
  height: number,
  inBetweenCount: number,
  paletteHex?: string[],
): Uint8ClampedArray[] {
  const count = Math.max(1, Math.min(8, Math.round(inBetweenCount)));
  const boxA = getBoundingBox(bufA, width, height);
  const boxB = getBoundingBox(bufB, width, height);

  if (boxA.empty && boxB.empty) {
    return Array.from({ length: count }, () => createBuffer(width, height));
  }

  const cxA = boxA.empty ? width / 2 : (boxA.minX + boxA.maxX) / 2;
  const cyA = boxA.empty ? height / 2 : (boxA.minY + boxA.maxY) / 2;
  const cxB = boxB.empty ? width / 2 : (boxB.minX + boxB.maxX) / 2;
  const cyB = boxB.empty ? height / 2 : (boxB.minY + boxB.maxY) / 2;

  const paletteRgba = paletteHex?.map((h) => hexToRgba(h)) ?? [];
  const results: Uint8ClampedArray[] = [];

  for (let k = 0; k < count; k++) {
    const t = (k + 1) / (count + 1);
    const shiftAx = Math.round((cxB - cxA) * t);
    const shiftAy = Math.round((cyB - cyA) * t);
    const shiftBx = Math.round((cxA - cxB) * (1 - t));
    const shiftBy = Math.round((cyA - cyB) * (1 - t));

    const movedA = shiftBuffer(bufA, width, height, shiftAx, shiftAy, false);
    const movedB = shiftBuffer(bufB, width, height, shiftBx, shiftBy, false);
    const out = createBuffer(width, height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const cA = getPixel(movedA, width, height, x, y);
        const cB = getPixel(movedB, width, height, x, y);
        const aOn = cA[3] > 64 ? 1 : 0;
        const bOn = cB[3] > 64 ? 1 : 0;

        let neighborScore = 0;
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          const nA = getPixel(movedA, width, height, x + dx, y + dy)[3] > 64 ? 1 : 0;
          const nB = getPixel(movedB, width, height, x + dx, y + dy)[3] > 64 ? 1 : 0;
          neighborScore += nA * (1 - t) + nB * t;
        }
        const density = aOn * (1 - t) + bOn * t + neighborScore * 0.08;
        if (density < 0.5) continue;

        let chosen: RGBA;
        if (aOn && bOn) {
          chosen = t < 0.5 ? cA : cB;
        } else if (aOn) {
          chosen = cA;
        } else if (bOn) {
          chosen = cB;
        } else {
          chosen = [24, 20, 37, 255];
          for (const [dx, dy] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ]) {
            const p =
              t < 0.5
                ? getPixel(movedA, width, height, x + dx, y + dy)
                : getPixel(movedB, width, height, x + dx, y + dy);
            if (p[3] > 64) {
              chosen = p;
              break;
            }
          }
        }

        chosen = [chosen[0], chosen[1], chosen[2], 255];
        if (paletteRgba.length > 0) {
          chosen = findNearestPaletteColor(chosen, paletteRgba);
        }
        setPixel(out, width, height, x, y, chosen);
      }
    }
    results.push(out);
  }

  return results;
}
