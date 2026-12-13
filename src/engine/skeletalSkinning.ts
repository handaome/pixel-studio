import {
  cloneBuffer,
  createBuffer,
  getBoundingBox,
  getPixel,
  setPixel,
} from './pixelBuffer';
import {
  PartId,
  type BoundingBox,
  type JointPoint,
  type PartIdValue,
  type SegmentationMode,
  type SkeletonKind,
  type SpriteSkeleton,
} from '../types/project';

export const JOINT_LABELS: Record<string, string> = {
  headTop: '头顶',
  neck: '颈部',
  chest: '胸腔',
  pelvis: '骨盆',
  leftShoulder: '左肩',
  leftHand: '左手',
  rightShoulder: '右肩',
  rightHand: '右手',
  leftFoot: '左脚',
  rightFoot: '右脚',
  head: '头部',
  frontFootL: '前左脚',
  frontFootR: '前右脚',
  rearFootL: '后左脚',
  rearFootR: '后右脚',
  tailTip: '尾尖',
  top: '顶部',
  center: '中心',
  bottom: '底部',
  left: '左侧',
  right: '右侧',
};

export interface BoneDef {
  id: number;
  name: string;
  partId: PartIdValue;
  startKey: string;
  endKey: string;
  start: JointPoint;
  end: JointPoint;
  zLayer: 0 | 1 | 2;
}

export interface BoneTransform {
  start0: JointPoint;
  start1: JointPoint;
  cos: number;
  sin: number;
  scale: number;
}

export interface GeodesicSkinningData {
  width: number;
  height: number;
  bbox: BoundingBox;
  bones: BoneDef[];
  /** Per-pixel top-2 bone indices and weights across width * height */
  b0: Uint8Array;
  b1: Uint8Array;
  w0: Float32Array;
  w1: Float32Array;
  partMap: Uint8Array;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function cloneSkeleton(sk: SpriteSkeleton): SpriteSkeleton {
  const joints: Record<string, JointPoint> = {};
  for (const [k, pt] of Object.entries(sk.joints)) {
    joints[k] = { x: pt.x, y: pt.y };
  }
  return {
    kind: sk.kind,
    facing: sk.facing,
    joints,
  };
}

interface RowStats {
  minX: number;
  maxX: number;
  count: number;
  runs: number;
  leftRunCx: number;
  rightRunCx: number;
}

function scanRows(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  bbox: BoundingBox,
): RowStats[] {
  const stats: RowStats[] = [];
  for (let y = 0; y < height; y++) {
    if (y < bbox.minY || y > bbox.maxY) {
      stats.push({ minX: 0, maxX: 0, count: 0, runs: 0, leftRunCx: 0, rightRunCx: 0 });
      continue;
    }
    let minX = width;
    let maxX = -1;
    let count = 0;
    let runs = 0;
    let inRun = false;
    let firstRunSum = 0;
    let firstRunLen = 0;
    let lastRunSum = 0;
    let lastRunLen = 0;
    let curRunSum = 0;
    let curRunLen = 0;

    for (let x = bbox.minX; x <= bbox.maxX; x++) {
      const a = pixels[(y * width + x) * 4 + 3];
      if (a > 30) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        count++;
        if (!inRun) {
          inRun = true;
          runs++;
          curRunSum = 0;
          curRunLen = 0;
        }
        curRunSum += x;
        curRunLen++;
      } else if (inRun) {
        inRun = false;
        if (runs === 1) {
          firstRunSum = curRunSum;
          firstRunLen = curRunLen;
        }
        lastRunSum = curRunSum;
        lastRunLen = curRunLen;
      }
    }
    if (inRun) {
      if (runs === 1) {
        firstRunSum = curRunSum;
        firstRunLen = curRunLen;
      }
      lastRunSum = curRunSum;
      lastRunLen = curRunLen;
    }

    const leftRunCx = firstRunLen > 0 ? firstRunSum / firstRunLen : (minX + maxX) / 2;
    const rightRunCx = lastRunLen > 0 ? lastRunSum / lastRunLen : (minX + maxX) / 2;
    stats.push({
      minX: maxX >= minX ? minX : bbox.minX,
      maxX: maxX >= minX ? maxX : bbox.maxX,
      count,
      runs,
      leftRunCx,
      rightRunCx,
    });
  }
  return stats;
}

function detectSkeletonKindFromStats(
  bbox: BoundingBox,
  rows: RowStats[],
  width: number,
  height: number,
  mode: SegmentationMode,
): SkeletonKind {
  if (mode !== 'auto') return mode;
  if (bbox.empty) return 'whole';
  if (bbox.width >= width * 0.92 && bbox.height >= height * 0.92) return 'whole';

  const botStart = Math.max(bbox.minY, bbox.maxY - Math.max(1, Math.floor(bbox.height * 0.18)));
  let maxBotRuns = 0;
  let botSpanSum = 0;
  let botRows = 0;
  for (let y = botStart; y <= bbox.maxY; y++) {
    const r = rows[y];
    if (r.count === 0) continue;
    maxBotRuns = Math.max(maxBotRuns, r.runs);
    botSpanSum += r.maxX - r.minX + 1;
    botRows++;
  }
  const avgBotSpan = botRows > 0 ? botSpanSum / botRows : 0;

  if (bbox.width >= bbox.height * 1.12) {
    if (maxBotRuns >= 2 && avgBotSpan < bbox.width * 0.85) return 'quadruped';
    if (avgBotSpan >= bbox.width * 0.55) return 'slime';
  }
  if (maxBotRuns >= 3 && avgBotSpan < bbox.width * 0.55 && bbox.height > bbox.width * 0.9) {
    return 'floating';
  }
  if (bbox.height >= bbox.width * 0.88) {
    return 'humanoid';
  }
  return maxBotRuns >= 2 ? 'quadruped' : 'slime';
}

function computePartCentroid(
  partMap: Uint8Array,
  width: number,
  height: number,
  part: PartIdValue,
): { cx: number; cy: number; minX: number; maxX: number; minY: number; maxY: number; count: number } | null {
  let sx = 0;
  let sy = 0;
  let count = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (partMap[y * width + x] === part) {
        sx += x;
        sy += y;
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) return null;
  return { cx: sx / count, cy: sy / count, minX, maxX, minY, maxY, count };
}

export function autoFitSkeleton(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mode: SegmentationMode = 'auto',
  existingPartMap?: Uint8Array,
): SpriteSkeleton {
  const bbox = getBoundingBox(pixels, width, height);
  if (bbox.empty) {
    const cx = width / 2;
    return {
      kind: 'humanoid',
      facing: 'right',
      joints: {
        headTop: { x: cx, y: height * 0.15 },
        neck: { x: cx, y: height * 0.35 },
        chest: { x: cx, y: height * 0.48 },
        pelvis: { x: cx, y: height * 0.62 },
        leftShoulder: { x: cx - 3, y: height * 0.4 },
        leftHand: { x: cx - 5, y: height * 0.58 },
        rightShoulder: { x: cx + 3, y: height * 0.4 },
        rightHand: { x: cx + 5, y: height * 0.58 },
        leftFoot: { x: cx - 3, y: height * 0.88 },
        rightFoot: { x: cx + 3, y: height * 0.88 },
      },
    };
  }

  const rows = scanRows(pixels, width, height, bbox);
  const kind = detectSkeletonKindFromStats(bbox, rows, width, height, mode);
  const cx = (bbox.minX + bbox.maxX) / 2;
  const cy = (bbox.minY + bbox.maxY) / 2;

  // Infer facing from upper-body asymmetry (weapon/eyes/visor protrusion)
  let upperLeftReach = 0;
  let upperRightReach = 0;
  const upperEndY = bbox.minY + Math.floor(bbox.height * 0.65);
  for (let y = bbox.minY; y <= upperEndY; y++) {
    const r = rows[y];
    if (r.count === 0) continue;
    upperLeftReach = Math.max(upperLeftReach, cx - r.minX);
    upperRightReach = Math.max(upperRightReach, r.maxX - cx);
  }
  const facing: 'right' | 'left' = upperLeftReach > upperRightReach + 2 ? 'left' : 'right';

  if (kind === 'slime' || kind === 'floating' || kind === 'whole') {
    return {
      kind,
      facing,
      joints: {
        top: { x: cx, y: bbox.minY + 1 },
        center: { x: cx, y: cy },
        bottom: { x: cx, y: bbox.maxY },
        left: { x: bbox.minX + 1, y: cy },
        right: { x: bbox.maxX - 1, y: cy },
      },
    };
  }

  if (kind === 'quadruped') {
    const bodyY = bbox.minY + bbox.height * 0.48;
    const footY = bbox.maxY - 1;
    const frontX = facing === 'right' ? bbox.minX + bbox.width * 0.72 : bbox.minX + bbox.width * 0.28;
    const rearX = facing === 'right' ? bbox.minX + bbox.width * 0.28 : bbox.minX + bbox.width * 0.72;
    const headX = facing === 'right' ? bbox.maxX - bbox.width * 0.14 : bbox.minX + bbox.width * 0.14;
    const tailX = facing === 'right' ? bbox.minX + 1 : bbox.maxX - 1;

    return {
      kind,
      facing,
      joints: {
        head: { x: headX, y: bbox.minY + bbox.height * 0.25 },
        neck: { x: (headX + frontX) / 2, y: bodyY - bbox.height * 0.08 },
        chest: { x: frontX, y: bodyY },
        pelvis: { x: rearX, y: bodyY },
        frontFootL: { x: frontX - 2, y: footY },
        frontFootR: { x: frontX + 2, y: footY },
        rearFootL: { x: rearX - 2, y: footY },
        rearFootR: { x: rearX + 2, y: footY },
        tailTip: { x: tailX, y: bodyY - bbox.height * 0.12 },
      },
    };
  }

  // Humanoid joint fitting
  // Check if existingPartMap from procedural generator covers >= 60% of opaque pixels
  if (existingPartMap && mode === 'auto') {
    let opaque = 0;
    let covered = 0;
    for (let i = 0; i < width * height; i++) {
      if (pixels[i * 4 + 3] > 20) {
        opaque++;
        if (existingPartMap[i] > 0) covered++;
      }
    }
    if (opaque > 0 && covered / opaque >= 0.6) {
      const headB = computePartCentroid(existingPartMap, width, height, PartId.HEAD);
      const torsoB = computePartCentroid(existingPartMap, width, height, PartId.TORSO);
      const lArmB = computePartCentroid(existingPartMap, width, height, PartId.LEFT_ARM);
      const rArmB = computePartCentroid(existingPartMap, width, height, PartId.RIGHT_ARM);
      const lLegB = computePartCentroid(existingPartMap, width, height, PartId.LEFT_LEG);
      const rLegB = computePartCentroid(existingPartMap, width, height, PartId.RIGHT_LEG);
      const weaponB = computePartCentroid(existingPartMap, width, height, PartId.WEAPON);

      if (headB && torsoB && lLegB && rLegB) {
        const neckY = Math.round((headB.maxY + torsoB.minY) / 2);
        const pelvisY = Math.round(torsoB.maxY - Math.max(1, (torsoB.maxY - torsoB.minY) * 0.1));
        const torsoCx = torsoB.cx;
        const shY = Math.round(neckY + (pelvisY - neckY) * 0.24);
        const torsoHalfW = Math.max(2, (torsoB.maxX - torsoB.minX) * 0.42);

        const rightHandPt: JointPoint = weaponB
          ? { x: (weaponB.minX + (rArmB?.cx ?? weaponB.cx)) / 2, y: (weaponB.cy + (rArmB?.maxY ?? weaponB.cy)) / 2 }
          : rArmB
            ? { x: rArmB.maxX, y: rArmB.maxY - 1 }
            : { x: torsoCx + torsoHalfW + 2, y: pelvisY };

        const leftHandPt: JointPoint = lArmB
          ? { x: lArmB.minX, y: lArmB.maxY - 1 }
          : { x: torsoCx - torsoHalfW - 2, y: pelvisY };

        return {
          kind: 'humanoid',
          facing,
          joints: {
            headTop: { x: headB.cx, y: headB.minY + 1 },
            neck: { x: torsoCx, y: neckY },
            chest: { x: torsoCx, y: (neckY + pelvisY) / 2 },
            pelvis: { x: torsoCx, y: pelvisY },
            leftShoulder: { x: torsoCx - torsoHalfW, y: shY },
            leftHand: leftHandPt,
            rightShoulder: { x: torsoCx + torsoHalfW, y: shY },
            rightHand: rightHandPt,
            leftFoot: { x: lLegB.cx, y: lLegB.maxY },
            rightFoot: { x: rLegB.cx, y: rLegB.maxY },
          },
        };
      }
    }
  }

  // Silhouette-based Humanoid joint fitting for arbitrary imported/hand-drawn images
  // 1) Neck: pinch minimum width between 18% and 46% of bbox height
  const neckSearchMin = bbox.minY + Math.floor(bbox.height * 0.18);
  const neckSearchMax = bbox.minY + Math.floor(bbox.height * 0.46);
  let neckY = bbox.minY + Math.round(bbox.height * 0.34);
  let minWidthFound = Infinity;
  for (let y = neckSearchMin; y <= neckSearchMax; y++) {
    const r = rows[y];
    if (r.count > 0 && r.count < minWidthFound) {
      minWidthFound = r.count;
      neckY = y;
    }
  }
  const neckRow = rows[neckY];
  const neckX = neckRow.count > 0 ? (neckRow.minX + neckRow.maxX) / 2 : cx;

  // 2) Pelvis: scan upward from bottom 6% to find crotch split where rowRuns >= 2
  const legScanBot = bbox.maxY - Math.max(1, Math.floor(bbox.height * 0.05));
  const legScanTop = Math.max(neckY + 2, bbox.minY + Math.floor(bbox.height * 0.52));
  let crotchY = bbox.minY + Math.round(bbox.height * 0.68);
  for (let y = legScanBot; y >= legScanTop; y--) {
    const r = rows[y];
    if (r.runs === 1 && y < bbox.maxY - Math.floor(bbox.height * 0.12)) {
      crotchY = y + 1;
      break;
    }
  }
  const pelvisY = clamp(
    crotchY - Math.max(1, Math.round(bbox.height * 0.04)),
    neckY + Math.max(2, bbox.height * 0.22),
    bbox.minY + bbox.height * 0.74,
  );
  const pelvisRow = rows[Math.round(pelvisY)] ?? neckRow;
  const pelvisX = pelvisRow.count > 0 ? (pelvisRow.minX + pelvisRow.maxX) / 2 : cx;

  const chestX = (neckX + pelvisX) / 2;
  const chestY = (neckY + pelvisY) / 2;

  // 3) Feet: centroids of left and right opaque runs in lowest 14% of bbox
  const footBandStart = Math.max(Math.round(pelvisY) + 1, bbox.maxY - Math.max(1, Math.floor(bbox.height * 0.14)));
  let lSumX = 0;
  let lCount = 0;
  let rSumX = 0;
  let rCount = 0;
  let maxLeftY = bbox.maxY - 1;
  let maxRightY = bbox.maxY - 1;

  for (let y = footBandStart; y <= bbox.maxY; y++) {
    for (let x = bbox.minX; x <= bbox.maxX; x++) {
      if (pixels[(y * width + x) * 4 + 3] <= 30) continue;
      if (x <= pelvisX) {
        lSumX += x;
        lCount++;
        maxLeftY = Math.max(maxLeftY, y);
      } else {
        rSumX += x;
        rCount++;
        maxRightY = Math.max(maxRightY, y);
      }
    }
  }
  const torsoSpanAtPelvis = Math.max(4, pelvisRow.maxX - pelvisRow.minX);
  const leftFootX = lCount > 0 ? lSumX / lCount : pelvisX - torsoSpanAtPelvis * 0.28;
  const rightFootX = rCount > 0 ? rSumX / rCount : pelvisX + torsoSpanAtPelvis * 0.28;

  // 4) Shoulders & Hands
  const shoulderY = Math.round(neckY + (pelvisY - neckY) * 0.22);
  const shRow = rows[clamp(shoulderY, bbox.minY, bbox.maxY)];
  const shSpan = Math.max(4, shRow.maxX - shRow.minX);
  const leftShoulderX = clamp(chestX - shSpan * 0.26, bbox.minX, chestX - 1);
  const rightShoulderX = clamp(chestX + shSpan * 0.26, chestX + 1, bbox.maxX);

  const armBandTop = Math.round(shoulderY);
  const armBandBot = Math.min(bbox.maxY, Math.round(pelvisY + bbox.height * 0.1));
  let minArmX = leftShoulderX;
  let minArmY = chestY + (pelvisY - neckY) * 0.35;
  let maxArmX = rightShoulderX;
  let maxArmY = chestY + (pelvisY - neckY) * 0.35;

  for (let y = armBandTop; y <= armBandBot; y++) {
    const r = rows[y];
    if (r.count === 0) continue;
    if (r.minX < minArmX) {
      minArmX = r.minX;
      minArmY = y;
    }
    if (r.maxX > maxArmX) {
      maxArmX = r.maxX;
      maxArmY = y;
    }
  }

  return {
    kind: 'humanoid',
    facing,
    joints: {
      headTop: { x: neckX, y: bbox.minY + Math.max(1, Math.round(bbox.height * 0.04)) },
      neck: { x: neckX, y: neckY },
      chest: { x: chestX, y: chestY },
      pelvis: { x: pelvisX, y: pelvisY },
      leftShoulder: { x: leftShoulderX, y: shoulderY },
      leftHand: { x: minArmX, y: minArmY },
      rightShoulder: { x: rightShoulderX, y: shoulderY },
      rightHand: { x: maxArmX, y: maxArmY },
      leftFoot: { x: leftFootX, y: maxLeftY },
      rightFoot: { x: rightFootX, y: maxRightY },
    },
  };
}

export function getSkeletonBonePairs(skeleton: SpriteSkeleton): BoneDef[] {
  const j = skeleton.joints;
  const pt = (k: string): JointPoint => j[k] ?? { x: 0, y: 0 };

  if (skeleton.kind === 'humanoid') {
    const pelvis = pt('pelvis');
    const leftFoot = pt('leftFoot');
    const rightFoot = pt('rightFoot');
    const hipSpread = Math.max(1.5, Math.min(8, Math.abs(rightFoot.x - leftFoot.x) * 0.36));
    const leftHip: JointPoint = { x: pelvis.x - hipSpread, y: pelvis.y + 0.5 };
    const rightHip: JointPoint = { x: pelvis.x + hipSpread, y: pelvis.y + 0.5 };
    const rightFront = skeleton.facing === 'right';

    return [
      { id: 0, name: 'torso', partId: PartId.TORSO, startKey: 'pelvis', endKey: 'chest', start: pelvis, end: pt('chest'), zLayer: 1 },
      { id: 1, name: 'upperTorso', partId: PartId.TORSO, startKey: 'chest', endKey: 'neck', start: pt('chest'), end: pt('neck'), zLayer: 1 },
      { id: 2, name: 'head', partId: PartId.HEAD, startKey: 'neck', endKey: 'headTop', start: pt('neck'), end: pt('headTop'), zLayer: 1 },
      { id: 3, name: 'leftArm', partId: PartId.LEFT_ARM, startKey: 'leftShoulder', endKey: 'leftHand', start: pt('leftShoulder'), end: pt('leftHand'), zLayer: rightFront ? 0 : 2 },
      { id: 4, name: 'rightArm', partId: PartId.RIGHT_ARM, startKey: 'rightShoulder', endKey: 'rightHand', start: pt('rightShoulder'), end: pt('rightHand'), zLayer: rightFront ? 2 : 0 },
      { id: 5, name: 'leftLeg', partId: PartId.LEFT_LEG, startKey: 'pelvis', endKey: 'leftFoot', start: leftHip, end: leftFoot, zLayer: rightFront ? 0 : 2 },
      { id: 6, name: 'rightLeg', partId: PartId.RIGHT_LEG, startKey: 'pelvis', endKey: 'rightFoot', start: rightHip, end: rightFoot, zLayer: rightFront ? 2 : 0 },
    ];
  }

  if (skeleton.kind === 'quadruped') {
    const rightFront = skeleton.facing === 'right';
    return [
      { id: 0, name: 'spine', partId: PartId.TORSO, startKey: 'pelvis', endKey: 'chest', start: pt('pelvis'), end: pt('chest'), zLayer: 1 },
      { id: 1, name: 'neck', partId: PartId.TORSO, startKey: 'chest', endKey: 'neck', start: pt('chest'), end: pt('neck'), zLayer: 1 },
      { id: 2, name: 'head', partId: PartId.HEAD, startKey: 'neck', endKey: 'head', start: pt('neck'), end: pt('head'), zLayer: 1 },
      { id: 3, name: 'tail', partId: PartId.ACCESSORY, startKey: 'pelvis', endKey: 'tailTip', start: pt('pelvis'), end: pt('tailTip'), zLayer: 0 },
      { id: 4, name: 'frontLegL', partId: PartId.LEFT_ARM, startKey: 'chest', endKey: 'frontFootL', start: pt('chest'), end: pt('frontFootL'), zLayer: rightFront ? 0 : 2 },
      { id: 5, name: 'frontLegR', partId: PartId.RIGHT_ARM, startKey: 'chest', endKey: 'frontFootR', start: pt('chest'), end: pt('frontFootR'), zLayer: rightFront ? 2 : 0 },
      { id: 6, name: 'rearLegL', partId: PartId.LEFT_LEG, startKey: 'pelvis', endKey: 'rearFootL', start: pt('pelvis'), end: pt('rearFootL'), zLayer: rightFront ? 0 : 2 },
      { id: 7, name: 'rearLegR', partId: PartId.RIGHT_LEG, startKey: 'pelvis', endKey: 'rearFootR', start: pt('pelvis'), end: pt('rearFootR'), zLayer: rightFront ? 2 : 0 },
    ];
  }

  return [
    { id: 0, name: 'upper', partId: PartId.HEAD, startKey: 'center', endKey: 'top', start: pt('center'), end: pt('top'), zLayer: 1 },
    { id: 1, name: 'lower', partId: PartId.TORSO, startKey: 'center', endKey: 'bottom', start: pt('center'), end: pt('bottom'), zLayer: 1 },
  ];
}

function pointToSegmentDistSq(px: number, py: number, a: JointPoint, b: JointPoint): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-5) {
    const dx = px - a.x;
    const dy = py - a.y;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - a.x) * vx + (py - a.y) * vy) / len2, 0, 1);
  const cx = a.x + t * vx;
  const cy = a.y + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export function computeGeodesicSkinning(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  skeleton: SpriteSkeleton,
): GeodesicSkinningData {
  const bbox = getBoundingBox(pixels, width, height);
  const bones = getSkeletonBonePairs(skeleton);
  const total = width * height;
  const b0 = new Uint8Array(total);
  const b1 = new Uint8Array(total);
  const w0 = new Float32Array(total);
  const w1 = new Float32Array(total);
  const partMap = new Uint8Array(total);

  if (bbox.empty || bones.length === 0) {
    return { width, height, bbox, bones, b0, b1, w0, w1, partMap };
  }

  // Run geodesic BFS on a grid capped at 128px max side for O(1) instant responsiveness at 256..512px
  const maxDim = Math.max(width, height);
  const gScale = maxDim > 128 ? 128 / maxDim : 1;
  const gw = Math.max(4, Math.round(width * gScale));
  const gh = Math.max(4, Math.round(height * gScale));
  const gTotal = gw * gh;

  const opaqueGrid = new Uint8Array(gTotal);
  for (let gy = 0; gy < gh; gy++) {
    const sy0 = Math.floor((gy * height) / gh);
    const sy1 = Math.max(sy0, Math.floor(((gy + 1) * height) / gh) - 1);
    for (let gx = 0; gx < gw; gx++) {
      const sx0 = Math.floor((gx * width) / gw);
      const sx1 = Math.max(sx0, Math.floor(((gx + 1) * width) / gw) - 1);
      let hit = false;
      for (let sy = sy0; sy <= sy1 && !hit; sy++) {
        for (let sx = sx0; sx <= sx1; sx++) {
          if (pixels[(sy * width + sx) * 4 + 3] > 20) {
            hit = true;
            break;
          }
        }
      }
      if (hit) opaqueGrid[gy * gw + gx] = 1;
    }
  }

  const findNearestOpaqueGrid = (tx: number, ty: number): [number, number] | null => {
    const cx = clamp(Math.round(tx), 0, gw - 1);
    const cy = clamp(Math.round(ty), 0, gh - 1);
    if (opaqueGrid[cy * gw + cx]) return [cx, cy];
    const maxR = Math.max(6, Math.round(Math.max(gw, gh) * 0.25));
    for (let r = 1; r <= maxR; r++) {
      let bestX = -1;
      let bestY = -1;
      let bestD2 = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= gh) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = cx + dx;
          if (x < 0 || x >= gw) continue;
          if (opaqueGrid[y * gw + x]) {
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestX = x;
              bestY = y;
            }
          }
        }
      }
      if (bestX >= 0) return [bestX, bestY];
    }
    return null;
  };

  // Multi-source Dijkstra-like BFS (bucket/priority via 8-neighbor relaxation queue) per bone
  const numBones = bones.length;
  const distAll = new Float32Array(numBones * gTotal);
  distAll.fill(1e6);

  const queueX = new Int16Array(gTotal * 2);
  const queueY = new Int16Array(gTotal * 2);
  const dirs: Array<[number, number, number]> = [
    [-1, 0, 1],
    [1, 0, 1],
    [0, -1, 1],
    [0, 1, 1],
    [-1, -1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [1, 1, 1.414],
  ];

  for (let b = 0; b < numBones; b++) {
    const bone = bones[b];
    const offset = b * gTotal;
    let head = 0;
    let tail = 0;
    const seeded = new Set<number>();

    const samples = 6;
    for (let s = 0; s <= samples; s++) {
      const t = s / samples;
      const sx = (bone.start.x + (bone.end.x - bone.start.x) * t) * (gw / width);
      const sy = (bone.start.y + (bone.end.y - bone.start.y) * t) * (gh / height);
      const snapped = findNearestOpaqueGrid(sx, sy);
      if (snapped) {
        const gIdx = snapped[1] * gw + snapped[0];
        if (!seeded.has(gIdx)) {
          seeded.add(gIdx);
          distAll[offset + gIdx] = 0;
          queueX[tail] = snapped[0];
          queueY[tail] = snapped[1];
          tail++;
        }
      }
    }

    while (head < tail) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;
      const curD = distAll[offset + cy * gw + cx];

      for (const [dx, dy, stepCost] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const nIdx = ny * gw + nx;
        if (!opaqueGrid[nIdx]) continue;
        const nd = curD + stepCost;
        if (nd + 0.01 < distAll[offset + nIdx]) {
          distAll[offset + nIdx] = nd;
          if (tail < queueX.length) {
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail++;
          }
        }
      }
    }
  }

  const sigma = Math.max(2.2, Math.min(bbox.width, bbox.height) * gScale * 0.14);

  // Assign top-2 skinning weights for every pixel in original resolution
  for (let y = 0; y < height; y++) {
    const gy = clamp(Math.floor((y * gh) / height), 0, gh - 1);
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const gx = clamp(Math.floor((x * gw) / width), 0, gw - 1);
      const gIdx = gy * gw + gx;

      let bestB = 0;
      let secondB = 0;
      let bestW = -1;
      let secondW = -1;

      for (let b = 0; b < numBones; b++) {
        let d = distAll[b * gTotal + gIdx];
        if (d > 1e5) {
          // Fallback Euclidean distance for detached pixels or transparent mesh vertices
          d = Math.sqrt(pointToSegmentDistSq(x, y, bones[b].start, bones[b].end)) * (gw / width) + 1.5;
        }
        const weight = 1 / Math.pow(d / sigma + 0.16, 4);
        if (weight > bestW) {
          secondW = bestW;
          secondB = bestB;
          bestW = weight;
          bestB = b;
        } else if (weight > secondW) {
          secondW = weight;
          secondB = b;
        }
      }

      const sum = bestW + Math.max(0, secondW);
      let nw0 = sum > 0 ? bestW / sum : 1;
      let nw1 = sum > 0 ? Math.max(0, secondW) / sum : 0;
      if (nw1 < 0.08) {
        nw0 = 1;
        nw1 = 0;
      }

      b0[idx] = bestB;
      b1[idx] = secondB;
      w0[idx] = nw0;
      w1[idx] = nw1;
      if (pixels[idx * 4 + 3] > 20) {
        partMap[idx] = bones[bestB].partId;
      }
    }
  }

  return { width, height, bbox, bones, b0, b1, w0, w1, partMap };
}

export function computeBoneTransforms(
  restSkeleton: SpriteSkeleton,
  posedSkeleton: SpriteSkeleton,
): BoneTransform[] {
  const restBones = getSkeletonBonePairs(restSkeleton);
  const posedBones = getSkeletonBonePairs(posedSkeleton);
  return restBones.map((rb, i) => {
    const pb = posedBones[i] ?? rb;
    const vx0 = rb.end.x - rb.start.x;
    const vy0 = rb.end.y - rb.start.y;
    const vx1 = pb.end.x - pb.start.x;
    const vy1 = pb.end.y - pb.start.y;
    const len0 = Math.hypot(vx0, vy0);
    const len1 = Math.hypot(vx1, vy1);

    let angle = 0;
    if (len0 > 0.3 && len1 > 0.3) {
      angle = Math.atan2(vy1, vx1) - Math.atan2(vy0, vx0);
    }
    const scale =
      rb.name === 'torso' || rb.name === 'upperTorso'
        ? clamp(len0 > 0.5 ? len1 / len0 : 1, 0.84, 1.16)
        : 1.0;

    return {
      start0: rb.start,
      start1: pb.start,
      cos: Math.cos(angle),
      sin: Math.sin(angle),
      scale,
    };
  });
}

function applyBoneTransform(t: BoneTransform, x: number, y: number): [number, number] {
  const dx = (x - t.start0.x) * t.scale;
  const dy = (y - t.start0.y) * t.scale;
  return [
    t.start1.x + dx * t.cos - dy * t.sin,
    t.start1.y + dx * t.sin + dy * t.cos,
  ];
}

function deformVertex(
  skin: GeodesicSkinningData,
  transforms: BoneTransform[],
  vx: number,
  vy: number,
  globalDx: number,
  globalDy: number,
): [number, number] {
  const px = clamp(Math.round(vx), 0, skin.width - 1);
  const py = clamp(Math.round(vy), 0, skin.height - 1);
  const idx = py * skin.width + px;
  const t0 = transforms[skin.b0[idx]];
  const t1 = transforms[skin.b1[idx]];
  const weight0 = skin.w0[idx];
  const weight1 = skin.w1[idx];

  const [x0, y0] = applyBoneTransform(t0, vx, vy);
  if (weight1 <= 0.001) {
    return [x0 + globalDx, y0 + globalDy];
  }
  const [x1, y1] = applyBoneTransform(t1, vx, vy);
  return [
    x0 * weight0 + x1 * weight1 + globalDx,
    y0 * weight0 + y1 * weight1 + globalDy,
  ];
}

export function renderSkinnedFrame(
  basePixels: Uint8ClampedArray,
  skin: GeodesicSkinningData,
  posedSkeleton: SpriteSkeleton,
  options?: {
    globalDx?: number;
    globalDy?: number;
  },
): { pixels: Uint8ClampedArray; partMap: Uint8Array } {
  const w = skin.width;
  const h = skin.height;
  const out = createBuffer(w, h);
  const outPartMap = new Uint8Array(w * h);
  if (skin.bbox.empty) return { pixels: out, partMap: outPartMap };

  const transforms: BoneTransform[] = new Array(skin.bones.length);
  // Build transforms using skin.bones directly as rest bones
  const posedBones = getSkeletonBonePairs(posedSkeleton);
  for (let i = 0; i < skin.bones.length; i++) {
    const rb = skin.bones[i];
    const pb = posedBones[i] ?? rb;
    const vx0 = rb.end.x - rb.start.x;
    const vy0 = rb.end.y - rb.start.y;
    const vx1 = pb.end.x - pb.start.x;
    const vy1 = pb.end.y - pb.start.y;
    const len0 = Math.hypot(vx0, vy0);
    const len1 = Math.hypot(vx1, vy1);
    const angle = len0 > 0.3 && len1 > 0.3 ? Math.atan2(vy1, vx1) - Math.atan2(vy0, vx0) : 0;
    const scale =
      rb.name === 'torso' || rb.name === 'upperTorso'
        ? clamp(len0 > 0.5 ? len1 / len0 : 1, 0.84, 1.16)
        : 1.0;
    transforms[i] = {
      start0: rb.start,
      start1: pb.start,
      cos: Math.cos(angle),
      sin: Math.sin(angle),
      scale,
    };
  }

  const gDx = options?.globalDx ?? 0;
  const gDy = options?.globalDy ?? 0;

  // Micro-mesh grid over bbox (+1px padding)
  const minX = Math.max(0, skin.bbox.minX - 1);
  const minY = Math.max(0, skin.bbox.minY - 1);
  const maxX = Math.min(w - 1, skin.bbox.maxX + 1);
  const maxY = Math.min(h - 1, skin.bbox.maxY + 1);
  const spanMax = Math.max(maxX - minX + 1, maxY - minY + 1);
  const cellStep = spanMax <= 48 ? 1 : Math.max(2, Math.floor(spanMax / 36));

  const gxCoords: number[] = [];
  for (let x = minX; x < maxX; x += cellStep) gxCoords.push(x);
  gxCoords.push(maxX);

  const gyCoords: number[] = [];
  for (let y = minY; y < maxY; y += cellStep) gyCoords.push(y);
  gyCoords.push(maxY);

  const cols = gxCoords.length;
  const rows = gyCoords.length;
  const defX = new Float32Array(cols * rows);
  const defY = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const vy = gyCoords[r];
    for (let c = 0; c < cols; c++) {
      const vx = gxCoords[c];
      const [dx, dy] = deformVertex(skin, transforms, vx, vy, gDx, gDy);
      const vIdx = r * cols + c;
      defX[vIdx] = dx;
      defY[vIdx] = dy;
    }
  }

  // Precompute per-quad Z-mask so empty quads are skipped and Z-passes remain crisp
  const qRows = rows - 1;
  const qCols = cols - 1;
  const quadZMask = new Uint8Array(qRows * qCols);

  for (let r = 0; r < qRows; r++) {
    const y0 = gyCoords[r];
    const y1 = gyCoords[r + 1];
    for (let c = 0; c < qCols; c++) {
      const x0 = gxCoords[c];
      const x1 = gxCoords[c + 1];
      let mask = 0;
      for (let sy = y0; sy <= y1; sy++) {
        for (let sx = x0; sx <= x1; sx++) {
          const idx = sy * w + sx;
          if (basePixels[idx * 4 + 3] > 20) {
            const z = skin.bones[skin.b0[idx]].zLayer;
            mask |= 1 << z;
          }
        }
      }
      quadZMask[r * qCols + c] = mask;
    }
  }

  const rasterTri = (
    sx0: number,
    sy0: number,
    dx0: number,
    dy0: number,
    sx1: number,
    sy1: number,
    dx1: number,
    dy1: number,
    sx2: number,
    sy2: number,
    dx2: number,
    dy2: number,
    passZ: number,
  ) => {
    const area = (dy1 - dy2) * (dx0 - dx2) + (dx2 - dx1) * (dy0 - dy2);
    if (Math.abs(area) < 1e-4) return;

    const bMinX = Math.max(0, Math.floor(Math.min(dx0, dx1, dx2)));
    const bMaxX = Math.min(w - 1, Math.ceil(Math.max(dx0, dx1, dx2)));
    const bMinY = Math.max(0, Math.floor(Math.min(dy0, dy1, dy2)));
    const bMaxY = Math.min(h - 1, Math.ceil(Math.max(dy0, dy1, dy2)));

    const invArea = 1 / area;
    for (let py = bMinY; py <= bMaxY; py++) {
      for (let px = bMinX; px <= bMaxX; px++) {
        const l0 = ((dy1 - dy2) * (px - dx2) + (dx2 - dx1) * (py - dy2)) * invArea;
        if (l0 < -0.005) continue;
        const l1 = ((dy2 - dy0) * (px - dx2) + (dx0 - dx2) * (py - dy2)) * invArea;
        if (l1 < -0.005) continue;
        const l2 = 1 - l0 - l1;
        if (l2 < -0.005) continue;

        const srcX = clamp(Math.round(l0 * sx0 + l1 * sx1 + l2 * sx2), 0, w - 1);
        const srcY = clamp(Math.round(l0 * sy0 + l1 * sy1 + l2 * sy2), 0, h - 1);
        const sIdx = srcY * w + srcX;
        const sOff = sIdx * 4;
        if (basePixels[sOff + 3] <= 20) continue;

        const bone = skin.bones[skin.b0[sIdx]];
        if (bone.zLayer !== passZ) continue;

        const dIdx = py * w + px;
        const dOff = dIdx * 4;
        out[dOff] = basePixels[sOff];
        out[dOff + 1] = basePixels[sOff + 1];
        out[dOff + 2] = basePixels[sOff + 2];
        out[dOff + 3] = basePixels[sOff + 3];
        outPartMap[dIdx] = bone.partId;
      }
    }
  };

  // Render in strict Z-layer order: 0 (back limbs) -> 1 (torso/head) -> 2 (front limbs)
  for (let passZ = 0; passZ <= 2; passZ++) {
    const bit = 1 << passZ;
    for (let r = 0; r < qRows; r++) {
      const syTop = gyCoords[r];
      const syBot = gyCoords[r + 1];
      for (let c = 0; c < qCols; c++) {
        if ((quadZMask[r * qCols + c] & bit) === 0) continue;

        const sxL = gxCoords[c];
        const sxR = gxCoords[c + 1];

        const i00 = r * cols + c;
        const i10 = r * cols + (c + 1);
        const i01 = (r + 1) * cols + c;
        const i11 = (r + 1) * cols + (c + 1);

        rasterTri(
          sxL, syTop, defX[i00], defY[i00],
          sxR, syTop, defX[i10], defY[i10],
          sxR, syBot, defX[i11], defY[i11],
          passZ,
        );
        rasterTri(
          sxL, syTop, defX[i00], defY[i00],
          sxR, syBot, defX[i11], defY[i11],
          sxL, syBot, defX[i01], defY[i01],
          passZ,
        );
      }
    }
  }

  return { pixels: out, partMap: outPartMap };
}

/**
 * Smooth continuous mesh warper for slimes, ghosts, flames, and foliage.
 * Uses inverse nearest-neighbor sampling with zero tearing.
 */
export function renderWaveMeshFrame(
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  bbox: BoundingBox,
  params: {
    scaleX?: number;
    scaleY?: number;
    anchorX?: number;
    anchorY?: number;
    shiftX?: number;
    shiftY?: number;
    waveAmpX?: number;
    waveFreqY?: number;
    wavePhase?: number;
    anchorBottomOnly?: boolean;
  },
): Uint8ClampedArray {
  if (bbox.empty) return cloneBuffer(basePixels);
  const out = createBuffer(width, height);
  const sx = Math.max(0.3, params.scaleX ?? 1);
  const sy = Math.max(0.3, params.scaleY ?? 1);
  const ax = params.anchorX ?? (bbox.minX + bbox.maxX) / 2;
  const ay = params.anchorY ?? bbox.maxY;
  const shiftX = params.shiftX ?? 0;
  const shiftY = params.shiftY ?? 0;
  const waveAmp = params.waveAmpX ?? 0;
  const waveFreq = params.waveFreqY ?? 0.25;
  const wavePhase = params.wavePhase ?? 0;
  const bottomAnchored = params.anchorBottomOnly ?? false;
  const spanH = Math.max(1, bbox.height);

  for (let y = 0; y < height; y++) {
    const srcYFloat = ay + (y - shiftY - ay) / sy;
    const srcY = Math.round(srcYFloat);
    if (srcY < 0 || srcY >= height) continue;

    let rowWave = 0;
    if (Math.abs(waveAmp) > 0.05) {
      const heightRatio = bottomAnchored
        ? clamp((bbox.maxY - srcY) / spanH, 0, 1)
        : 1;
      rowWave = Math.sin(srcY * waveFreq + wavePhase) * waveAmp * heightRatio;
    }

    for (let x = 0; x < width; x++) {
      const srcX = Math.round(ax + (x - shiftX - rowWave - ax) / sx);
      if (srcX < 0 || srcX >= width) continue;
      const c = getPixel(basePixels, width, height, srcX, srcY);
      if (c[3] > 20) {
        setPixel(out, width, height, x, y, c);
      }
    }
  }
  return out;
}
