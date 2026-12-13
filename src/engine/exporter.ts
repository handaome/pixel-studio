import {
  base64ToUint8,
  compositeLayers,
  uint8ToBase64,
} from './pixelBuffer';
import type {
  AnimationTag,
  ExportOptions,
  Frame,
  Layer,
  Project,
} from '../types/project';

export interface FrameRect {
  frameIndex: number;
  name: string;
  durationMs: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpriteSheetLayoutResult {
  width: number;
  height: number;
  frameRects: FrameRect[];
}

export function computeSpriteSheetLayout(
  project: Project,
  options: ExportOptions,
): SpriteSheetLayoutResult {
  const count = project.frames.length;
  const scale = Math.max(1, Math.round(options.scale));
  const pad = Math.max(0, Math.round(options.padding));
  const fw = project.width * scale;
  const fh = project.height * scale;

  if (count === 0) {
    return { width: fw, height: fh, frameRects: [] };
  }

  const rects: FrameRect[] = [];

  if (options.layout === 'byTagRows' && project.tags.length > 0) {
    const assigned = new Set<number>();
    const rows: number[][] = [];
    for (const tag of project.tags) {
      const row: number[] = [];
      for (let i = Math.max(0, tag.fromFrame); i <= Math.min(count - 1, tag.toFrame); i++) {
        row.push(i);
        assigned.add(i);
      }
      if (row.length > 0) rows.push(row);
    }
    const leftovers: number[] = [];
    for (let i = 0; i < count; i++) {
      if (!assigned.has(i)) leftovers.push(i);
    }
    if (leftovers.length > 0) rows.push(leftovers);

    const maxCols = Math.max(1, ...rows.map((r) => r.length));
    const width = maxCols * fw + Math.max(0, maxCols - 1) * pad;
    const height = rows.length * fh + Math.max(0, rows.length - 1) * pad;

    rows.forEach((row, rIdx) => {
      row.forEach((fIdx, cIdx) => {
        const f = project.frames[fIdx];
        rects.push({
          frameIndex: fIdx,
          name: f.name,
          durationMs: f.durationMs,
          x: cIdx * (fw + pad),
          y: rIdx * (fh + pad),
          w: fw,
          h: fh,
        });
      });
    });

    rects.sort((a, b) => a.frameIndex - b.frameIndex);
    return { width, height, frameRects: rects };
  }

  let cols = count;
  if (options.layout === 'vertical') cols = 1;
  else if (options.layout === 'grid') cols = Math.max(1, Math.min(count, options.columns || Math.ceil(Math.sqrt(count))));

  const rows = Math.ceil(count / cols);
  const width = cols * fw + Math.max(0, cols - 1) * pad;
  const height = rows * fh + Math.max(0, rows - 1) * pad;

  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const f = project.frames[i];
    rects.push({
      frameIndex: i,
      name: f.name,
      durationMs: f.durationMs,
      x: col * (fw + pad),
      y: row * (fh + pad),
      w: fw,
      h: fh,
    });
  }

  return { width, height, frameRects: rects };
}

export function composeSpriteSheet(
  project: Project,
  options: ExportOptions,
): {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  frameRects: FrameRect[];
} {
  const layout = computeSpriteSheetLayout(project, options);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 上下文不可用');
  ctx.imageSmoothingEnabled = false;

  if (options.backgroundColor) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, layout.width, layout.height);
  }

  const tmp = document.createElement('canvas');
  tmp.width = project.width;
  tmp.height = project.height;
  const tmpCtx = tmp.getContext('2d')!;

  for (const rect of layout.frameRects) {
    const frame = project.frames[rect.frameIndex];
    const pixels = compositeLayers(frame.layers, project.width, project.height);
    const imgData = new ImageData(new Uint8ClampedArray(pixels), project.width, project.height);
    tmpCtx.putImageData(imgData, 0, 0);
    ctx.drawImage(tmp, rect.x, rect.y, rect.w, rect.h);
  }

  return {
    canvas,
    width: layout.width,
    height: layout.height,
    frameRects: layout.frameRects,
  };
}

export function generateAsepriteJson(
  project: Project,
  frameRects: FrameRect[],
  sheetW: number,
  sheetH: number,
  imageName: string,
): string {
  const frames: Record<string, unknown> = {};
  for (const r of frameRects) {
    const key = `${project.name}_${r.frameIndex}`;
    frames[key] = {
      frame: { x: r.x, y: r.y, w: r.w, h: r.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: r.w, h: r.h },
      sourceSize: { w: r.w, h: r.h },
      duration: r.durationMs,
    };
  }
  const meta = {
    app: 'PixelForge Studio',
    version: '1.0.0',
    image: imageName,
    format: 'RGBA8888',
    size: { w: sheetW, h: sheetH },
    scale: '1',
    frameTags: project.tags.map((t) => ({
      name: t.name,
      from: t.fromFrame,
      to: t.toFrame,
      direction: 'forward',
      color: t.color,
    })),
  };
  return JSON.stringify({ frames, meta }, null, 2);
}

export function generatePhaserJson(
  project: Project,
  frameRects: FrameRect[],
  sheetW: number,
  sheetH: number,
  imageName: string,
): string {
  const out = {
    textures: [
      {
        image: imageName,
        format: 'RGBA8888',
        size: { w: sheetW, h: sheetH },
        scale: 1,
        frames: frameRects.map((r) => ({
          filename: `${project.name}_${r.frameIndex}`,
          rotated: false,
          trimmed: false,
          sourceSize: { w: r.w, h: r.h },
          spriteSourceSize: { x: 0, y: 0, w: r.w, h: r.h },
          frame: { x: r.x, y: r.y, w: r.w, h: r.h },
        })),
      },
    ],
    anims: project.tags.map((t) => ({
      key: t.name,
      repeat: t.loop ? -1 : 0,
      frameRate: project.fps,
      frames: Array.from(
        { length: Math.max(0, t.toFrame - t.fromFrame + 1) },
        (_, idx) => `${project.name}_${t.fromFrame + idx}`,
      ),
    })),
  };
  return JSON.stringify(out, null, 2);
}

export function generateUnityJson(
  project: Project,
  frameRects: FrameRect[],
  sheetW: number,
  sheetH: number,
  imageName: string,
): string {
  const out = {
    texture: imageName,
    textureSize: { width: sheetW, height: sheetH },
    pixelsPerUnit: project.width,
    sprites: frameRects.map((r) => ({
      name: `${project.name}_${r.frameIndex}`,
      rect: {
        x: r.x,
        y: sheetH - r.y - r.h,
        width: r.w,
        height: r.h,
      },
      pivot: { x: 0.5, y: 0.0 },
      durationMs: r.durationMs,
    })),
    clips: project.tags.map((t) => ({
      name: t.name,
      loop: t.loop,
      fps: project.fps,
      fromFrame: t.fromFrame,
      toFrame: t.toFrame,
    })),
  };
  return JSON.stringify(out, null, 2);
}

export function generateGodotTres(
  project: Project,
  frameRects: FrameRect[],
  textureResPath: string,
): string {
  const lines: string[] = [];
  const loadSteps = 2 + frameRects.length;
  lines.push(`[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`);
  lines.push('');
  lines.push(`[ext_resource type="Texture2D" path="${textureResPath}" id="1_sheet"]`);
  lines.push('');

  for (const r of frameRects) {
    lines.push(`[sub_resource type="AtlasTexture" id="Atlas_${r.frameIndex}"]`);
    lines.push('atlas = ExtResource("1_sheet")');
    lines.push(`region = Rect2(${r.x}, ${r.y}, ${r.w}, ${r.h})`);
    lines.push('');
  }

  const tagsToExport: AnimationTag[] =
    project.tags.length > 0
      ? project.tags
      : [
          {
            id: 'default',
            name: 'default',
            color: '#38bdf8',
            fromFrame: 0,
            toFrame: Math.max(0, frameRects.length - 1),
            loop: true,
          },
        ];

  const animEntries = tagsToExport.map((tag) => {
    const frameEntries: string[] = [];
    for (let i = Math.max(0, tag.fromFrame); i <= Math.min(frameRects.length - 1, tag.toFrame); i++) {
      frameEntries.push(`{\n"duration": 1.0,\n"texture": SubResource("Atlas_${i}")\n}`);
    }
    return `{\n"frames": [${frameEntries.join(', ')}],\n"loop": ${tag.loop},\n"name": &"${tag.name}",\n"speed": ${project.fps.toFixed(1)}\n}`;
  });

  lines.push('[resource]');
  lines.push(`animations = [${animEntries.join(', ')}]`);
  return lines.join('\n');
}

interface SerializedLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: Layer['blendMode'];
  pixelsBase64: string;
}

interface SerializedFrame {
  id: string;
  name: string;
  durationMs: number;
  layers: SerializedLayer[];
  rigPartMapBase64?: string;
  skeleton?: Frame['skeleton'];
}

interface SerializedProject {
  format: 'pixelforge-project-v1';
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  palette: string[];
  paletteName: string;
  tags: AnimationTag[];
  frames: SerializedFrame[];
}

export function serializeProject(project: Project): string {
  const payload: SerializedProject = {
    format: 'pixelforge-project-v1',
    id: project.id,
    name: project.name,
    width: project.width,
    height: project.height,
    fps: project.fps,
    palette: project.palette,
    paletteName: project.paletteName,
    tags: project.tags,
    frames: project.frames.map((f) => ({
      id: f.id,
      name: f.name,
      durationMs: f.durationMs,
      layers: f.layers.map((l) => ({
        id: l.id,
        name: l.name,
        visible: l.visible,
        locked: l.locked,
        opacity: l.opacity,
        blendMode: l.blendMode,
        pixelsBase64: uint8ToBase64(l.pixels),
      })),
      rigPartMapBase64: f.rigPartMap ? uint8ToBase64(f.rigPartMap) : undefined,
      skeleton: f.skeleton,
    })),
  };
  return JSON.stringify(payload);
}

export function deserializeProject(jsonStr: string): Project {
  const parsed = JSON.parse(jsonStr) as SerializedProject;
  if (!parsed || parsed.format !== 'pixelforge-project-v1' || !Array.isArray(parsed.frames)) {
    throw new Error('无效的 PixelForge 工程文件格式');
  }
  const frames: Frame[] = parsed.frames.map((sf) => ({
    id: sf.id,
    name: sf.name,
    durationMs: sf.durationMs || 125,
    layers: sf.layers.map((sl) => ({
      id: sl.id,
      name: sl.name,
      visible: sl.visible,
      locked: sl.locked,
      opacity: sl.opacity,
      blendMode: sl.blendMode || 'normal',
      pixels: base64ToUint8(sl.pixelsBase64, true) as Uint8ClampedArray,
    })),
    rigPartMap: sf.rigPartMapBase64
      ? (base64ToUint8(sf.rigPartMapBase64, false) as Uint8Array)
      : undefined,
    skeleton: sf.skeleton,
  }));

  return {
    id: parsed.id,
    name: parsed.name,
    width: parsed.width,
    height: parsed.height,
    fps: parsed.fps || 8,
    palette: parsed.palette,
    paletteName: parsed.paletteName,
    tags: parsed.tags || [],
    frames,
  };
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
