import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  analyzeSprite,
  generateAnimationFrames,
  generateFullActionPack,
  interpolateFrames,
} from '../animationGenerator';
import {
  applyAutoOutline,
  applyAutoShading,
  drawLine,
  drawRect,
  floodFill,
} from '../drawingTools';
import {
  computeSpriteSheetLayout,
  deserializeProject,
  generateAsepriteJson,
  generateGodotTres,
  generatePhaserJson,
  generateUnityJson,
  serializeProject,
} from '../exporter';
import { encodeGif } from '../gifEncoder';
import { extractDiverseReferencePalette } from '../palettes';
import {
  compositeLayers,
  createBuffer,
  getBoundingBox,
  getPixel,
  labDistance,
  labToRgb,
  matchColorDistributionLab,
  rgbToLab,
  setPixel,
} from '../pixelBuffer';
import {
  autoSliceSpriteSheet,
  buildMedianCutPalette,
  detectDominantBgColor,
  pixelizeImageData,
  removeBackgroundCornerFlood,
} from '../pixelizer';
import {
  detectCleanBootSplit,
  generatePreserveAnimationFrames,
} from '../preserveAnimator';
import { rotatePixelArt } from '../pixelTransforms';
import { generateProceduralAsset } from '../proceduralGenerator';
import { autoFitSkeleton, computeGeodesicSkinning } from '../skeletalSkinning';
import {
  buildVoxelReliefGeometry,
  computeSpriteDepthMap,
  exportObjectToObj,
  generateSpriteNormalMap,
} from '../hd2dMeshBuilder';
import {
  buildHd2dDioramaStage,
  buildHd2dPropGroup,
  createSpriteDataTexture,
  disposeObject3D,
} from '../hd2dSceneBuilder';
import {
  createPixelizedGlbClone,
  normalizeLoadedGlbGroup,
  voxelizeObjectToVoxelGeometry,
} from '../hd2dGlbStylizer';
import {
  alignFourViewsUniformHeight,
  buildFrontDepthMapPrompt,
  buildOrthographicMultiViewPrompt,
  buildSingleOrthographicViewPrompt,
  buildVisualHullVoxelGeometry,
  normalizeFrontDepthToFrontMask,
  sliceOrthographicViews,
  synthesizeFallbackFourViews,
} from '../multiViewSculptor';
import {
  buildDefaultComfyWorkflow,
  buildVolcengineImageRequestBody,
  getActiveImageAiConfig,
  getDefaultUnifiedAiSettings,
  normalizeUnifiedAiSettings,
  prepareComfyWorkflow,
  requiresImageApiKey,
  resolveAiImageRequestUrl,
  sanitizeImageBaseUrl,
} from '../aiGenerator';
import { resolveAi3dBaseUrl } from '../ai3dGenerator';
import {
  PartId,
  type ActionType,
  type AssetArchetype,
  type AssetCategory,
  type DioramaBiome,
  type Hd2dPropType,
  type Layer,
  type Project,
} from '../../types/project';

function countOpaquePixels(buf: Uint8ClampedArray): number {
  let count = 0;
  for (let i = 3; i < buf.length; i += 4) {
    if (buf[i] > 0) count++;
  }
  return count;
}

function buffersEqual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe('pixelBuffer & drawingTools', () => {
  it('draws Bresenham lines with quad symmetry across all 4 quadrants', () => {
    const buf = createBuffer(16, 16);
    drawLine(buf, 16, 16, 1, 1, 3, 3, 1, [255, 0, 0, 255], 'paint', 'quad');
    expect(getPixel(buf, 16, 16, 1, 1)[0]).toBe(255);
    expect(getPixel(buf, 16, 16, 14, 1)[0]).toBe(255);
    expect(getPixel(buf, 16, 16, 1, 14)[0]).toBe(255);
    expect(getPixel(buf, 16, 16, 14, 14)[0]).toBe(255);
  });

  it('flood fills enclosed region without leaking outside border', () => {
    const buf = createBuffer(12, 12);
    drawRect(buf, 12, 12, 2, 2, 9, 9, false, 1, [255, 255, 255, 255]);
    floodFill(buf, 12, 12, 5, 5, [0, 200, 255, 255], true);
    expect(getPixel(buf, 12, 12, 5, 5)).toEqual([0, 200, 255, 255]);
    expect(getPixel(buf, 12, 12, 0, 0)[3]).toBe(0);
  });

  it('adds crisp 1px auto-outline and hue-shifted auto-shading', () => {
    const buf = createBuffer(12, 12);
    drawRect(buf, 12, 12, 4, 4, 7, 7, true, 1, [120, 160, 220, 255]);
    const shaded = applyAutoShading(buf, 12, 12);
    const topLeft = getPixel(shaded, 12, 12, 4, 4);
    const botRight = getPixel(shaded, 12, 12, 7, 7);
    expect(topLeft[0] + topLeft[1] + topLeft[2]).toBeGreaterThan(
      botRight[0] + botRight[1] + botRight[2],
    );

    const outlined = applyAutoOutline(shaded, 12, 12, 'dark');
    expect(getPixel(outlined, 12, 12, 3, 4)[3]).toBe(255);
    expect(countOpaquePixels(outlined)).toBeGreaterThan(countOpaquePixels(shaded));
  });

  it('composites layers respecting visibility, opacity, and blend modes', () => {
    const base = createBuffer(4, 4);
    const top = createBuffer(4, 4);
    setPixel(base, 4, 4, 1, 1, [200, 100, 50, 255]);
    setPixel(top, 4, 4, 1, 1, [128, 128, 128, 255]);

    const layers: Layer[] = [
      { id: '1', name: 'base', visible: true, locked: false, opacity: 1, blendMode: 'normal', pixels: base },
      { id: '2', name: 'top', visible: true, locked: false, opacity: 1, blendMode: 'multiply', pixels: top },
    ];
    const comp = compositeLayers(layers, 4, 4);
    const p = getPixel(comp, 4, 4, 1, 1);
    expect(p[0]).toBeLessThan(120);
    expect(p[3]).toBe(255);
  });
});

describe('proceduralGenerator', () => {
  it('generates deterministic assets for the same seed and distinct variants for different seeds', () => {
    const a1 = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 777,
      width: 32,
      height: 32,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'auto',
    });
    const a2 = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 777,
      width: 32,
      height: 32,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'auto',
    });
    const b = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 999,
      width: 32,
      height: 32,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'auto',
    });

    expect(buffersEqual(a1.pixels, a2.pixels)).toBe(true);
    expect(buffersEqual(a1.pixels, b.pixels)).toBe(false);
    expect(a1.rigPartMap.some((p) => p === PartId.HEAD)).toBe(true);
    expect(a1.rigPartMap.some((p) => p === PartId.WEAPON)).toBe(true);
  });

  it('produces non-empty sprites across all 4 categories and sizes 16, 32, 48', () => {
    const samples: Array<[AssetCategory, AssetArchetype]> = [
      ['character', 'knight'],
      ['character', 'mage'],
      ['monster', 'slime'],
      ['monster', 'ghost'],
      ['item', 'sword'],
      ['item', 'potion'],
      ['tile', 'grass_tile'],
      ['tile', 'torch_prop'],
    ];
    for (const sz of [16, 32, 48]) {
      for (const [category, archetype] of samples) {
        const asset = generateProceduralAsset({
          category,
          archetype,
          seed: 42,
          width: sz,
          height: sz,
          weapon: 'sword',
          accessory: 'cape',
          facing: 'right',
          outlineStyle: 'dark',
          shading: 'cel',
          colorScheme: 'azure',
        });
        expect(countOpaquePixels(asset.pixels)).toBeGreaterThan(12);
      }
    }
  });
});

describe('animationGenerator', () => {
  it('synthesizes continuous distinct frames for all 9 actions on rigged sprites', () => {
    const knight = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 1024,
      width: 32,
      height: 32,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'azure',
    });

    const actions: ActionType[] = [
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

    for (const action of actions) {
      const requestedCount = action === 'idle' || action === 'hurt' || action === 'ambient' ? 4 : 6;
      const res = generateAnimationFrames(
        knight.pixels,
        32,
        32,
        {
          action,
          frameCount: requestedCount,
          intensity: 1.0,
          includeVfx: true,
          preserveOutline: true,
          segmentationMode: 'auto',
        },
        knight.rigPartMap,
      );

      expect(res.frames.length).toBe(requestedCount);
      let diffPairs = 0;
      for (let i = 1; i < res.frames.length; i++) {
        if (!buffersEqual(res.frames[i - 1], res.frames[i])) diffPairs++;
      }
      expect(diffPairs).toBeGreaterThan(0);
    }
  });

  it('auto-segments and animates arbitrary hand-drawn sprites without rigPartMap', () => {
    const custom = createBuffer(32, 32);
    // Draw a hand-drawn humanoid silhouette with no rigPartMap
    drawRect(custom, 32, 32, 13, 5, 18, 10, true, 1, [240, 200, 170, 255]); // head
    drawRect(custom, 32, 32, 12, 12, 19, 20, true, 1, [60, 130, 220, 255]); // torso
    drawRect(custom, 32, 32, 10, 12, 11, 18, true, 1, [240, 200, 170, 255]); // left arm
    drawRect(custom, 32, 32, 20, 12, 21, 18, true, 1, [240, 200, 170, 255]); // right arm
    drawRect(custom, 32, 32, 12, 21, 14, 28, true, 1, [70, 70, 90, 255]); // left leg
    drawRect(custom, 32, 32, 17, 21, 19, 28, true, 1, [70, 70, 90, 255]); // right leg

    const analysis = analyzeSprite(custom, 32, 32, undefined, 'auto');
    expect(analysis.kind).toBe('humanoid');
    expect(analysis.partMap.some((p) => p === PartId.HEAD)).toBe(true);
    expect(analysis.partMap.some((p) => p === PartId.LEFT_LEG)).toBe(true);
    expect(analysis.partMap.some((p) => p === PartId.RIGHT_LEG)).toBe(true);

    const walk = generateAnimationFrames(custom, 32, 32, {
      action: 'walk',
      frameCount: 6,
      intensity: 1.0,
      includeVfx: true,
      preserveOutline: true,
      segmentationMode: 'auto',
    });
    expect(walk.frames.length).toBe(6);
    expect(buffersEqual(walk.frames[0], walk.frames[2])).toBe(false);
  });

  it('builds full action pack with contiguous tags and interpolates crisp in-between frames', () => {
    const slime = generateProceduralAsset({
      category: 'monster',
      archetype: 'slime',
      seed: 55,
      width: 24,
      height: 24,
      weapon: 'none',
      accessory: 'none',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'emerald',
    });

    const pack = generateFullActionPack(
      slime.pixels,
      24,
      24,
      ['idle', 'walk', 'attack', 'death'],
      slime.rigPartMap,
    );
    expect(pack.tags.length).toBe(4);
    expect(pack.tags[0].fromFrame).toBe(0);
    expect(pack.tags[pack.tags.length - 1].toFrame).toBe(pack.frames.length - 1);

    const bufA = createBuffer(16, 16);
    const bufB = createBuffer(16, 16);
    drawRect(bufA, 16, 16, 2, 4, 6, 10, true, 1, [255, 80, 80, 255]);
    drawRect(bufB, 16, 16, 9, 4, 13, 10, true, 1, [255, 80, 80, 255]);
    const mids = interpolateFrames(bufA, bufB, 16, 16, 2);
    expect(mids.length).toBe(2);
    const boxMid = getBoundingBox(mids[0], 16, 16);
    expect(boxMid.empty).toBe(false);
    // Ensure intermediate pixels stay crisp (alpha 255 or 0, never fuzzy translucent ghosting)
    for (let i = 3; i < mids[0].length; i += 4) {
      expect(mids[0][i] === 0 || mids[0][i] === 255).toBe(true);
    }
  });
});

describe('pixelizer, gifEncoder & exporter', () => {
  it('removes outer background while preserving enclosed white eyes and slices 4x1 sheets', () => {
    const imgW = 64;
    const imgH = 16;
    const data = new Uint8ClampedArray(imgW * imgH * 4);
    // Fill pure white background
    for (let i = 0; i < imgW * imgH; i++) {
      data[i * 4] = 255;
      data[i * 4 + 1] = 255;
      data[i * 4 + 2] = 255;
      data[i * 4 + 3] = 255;
    }
    // Paint 4 sprites across 4 cells with a dark border and an enclosed white eye inside
    for (let cell = 0; cell < 4; cell++) {
      const ox = cell * 16 + 4 + cell;
      drawRect(data, imgW, imgH, ox, 3, ox + 7, 12, true, 1, [40, 90, 200, 255]);
      setPixel(data, imgW, imgH, ox + 3, 6, [255, 255, 255, 255]); // enclosed white eye
    }

    const stripped = removeBackgroundCornerFlood(data, imgW, imgH, 20);
    expect(getPixel(stripped, imgW, imgH, 0, 0)[3]).toBe(0);
    expect(getPixel(stripped, imgW, imgH, 7, 6)).toEqual([255, 255, 255, 255]);

    const sliced = pixelizeImageData(
      { data, width: imgW, height: imgH },
      {
        targetWidth: 16,
        targetHeight: 16,
        cols: 4,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 20,
        bgColorHex: '#ffffff',
        quantizeMode: 'medianCut',
        colorCount: 8,
        ditherStrength: 0,
        alignBottomCenter: false,
        cleanupOrphans: true,
        autoOutline: false,
      },
      [],
    );
    expect(sliced.length).toBe(4);
    expect(countOpaquePixels(sliced[0])).toBeGreaterThan(20);
    expect(buildMedianCutPalette(sliced, 4).length).toBeLessThanOrEqual(4);
  });

  it('encodes valid GIF89a animated binary with NETSCAPE2.0 loop and trailer', () => {
    const f1 = createBuffer(8, 8);
    const f2 = createBuffer(8, 8);
    drawRect(f1, 8, 8, 1, 1, 4, 4, true, 1, [56, 189, 248, 255]);
    drawRect(f2, 8, 8, 3, 3, 6, 6, true, 1, [244, 63, 94, 255]);

    const bytes = encodeGif(
      [
        { pixels: f1, durationMs: 120 },
        { pixels: f2, durationMs: 120 },
      ],
      8,
      8,
      { scale: 2, transparent: true, loop: 0 },
    );

    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe('GIF89a');
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(bytes.length).toBeGreaterThan(40);
  });

  it('computes sprite sheet layouts, exports engine metadata, and round-trips project JSON', () => {
    const knight = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 101,
      width: 16,
      height: 16,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'azure',
    });

    const project: Project = {
      id: 'p1',
      name: 'hero',
      width: 16,
      height: 16,
      fps: 8,
      paletteName: 'Endesga',
      palette: ['#38bdf8', '#181425'],
      tags: [
        { id: 't1', name: 'idle', color: '#38bdf8', fromFrame: 0, toFrame: 1, loop: true },
        { id: 't2', name: 'walk', color: '#34d399', fromFrame: 2, toFrame: 3, loop: true },
      ],
      frames: [0, 1, 2, 3].map((i) => ({
        id: `f${i}`,
        name: `F${i}`,
        durationMs: 125,
        rigPartMap: knight.rigPartMap,
        layers: [
          {
            id: `l${i}`,
            name: 'Body',
            visible: true,
            locked: false,
            opacity: 1,
            blendMode: 'normal',
            pixels: knight.pixels,
          },
        ],
      })),
    };

    const layout = computeSpriteSheetLayout(project, {
      layout: 'byTagRows',
      scale: 2,
      padding: 2,
      columns: 4,
      backgroundColor: null,
      metadataFormat: 'aseprite',
    });
    expect(layout.frameRects.length).toBe(4);
    expect(layout.width).toBe(2 * 32 + 2);
    expect(layout.height).toBe(2 * 32 + 2);

    const ase = JSON.parse(
      generateAsepriteJson(project, layout.frameRects, layout.width, layout.height, 'hero.png'),
    );
    expect(ase.meta.frameTags.length).toBe(2);

    const phaser = JSON.parse(
      generatePhaserJson(project, layout.frameRects, layout.width, layout.height, 'hero.png'),
    );
    expect(phaser.anims.length).toBe(2);

    const unity = JSON.parse(
      generateUnityJson(project, layout.frameRects, layout.width, layout.height, 'hero.png'),
    );
    expect(unity.sprites.length).toBe(4);

    const godot = generateGodotTres(project, layout.frameRects, 'res://hero.png');
    expect(godot).toContain('type="SpriteFrames"');
    expect(godot).toContain('&"idle"');
    expect(godot).toContain('&"walk"');

    const saved = serializeProject(project);
    const restored = deserializeProject(saved);
    expect(restored.name).toBe('hero');
    expect(buffersEqual(restored.frames[0].layers[0].pixels, knight.pixels)).toBe(true);
    expect(restored.frames[0].rigPartMap?.length).toBe(16 * 16);
  });

  it('auto-crops subjects preserving aspect ratio, skips empty cells, and animates imported images', () => {
    // 1. Wide 120x80 image with a tall 20x50 humanoid painted off-center on a #e2e8f0 background
    const w = 120;
    const h = 80;
    const img = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      img[i * 4] = 226;
      img[i * 4 + 1] = 232;
      img[i * 4 + 2] = 240;
      img[i * 4 + 3] = 255;
    }
    expect(detectDominantBgColor(img, w, h)).toBe('#e2e8f0');

    // Draw a tall humanoid strictly inside left half [39..58, 15..65]
    drawRect(img, w, h, 45, 15, 53, 25, true, 1, [240, 195, 165, 255]); // head
    drawRect(img, w, h, 43, 27, 55, 44, true, 1, [56, 130, 220, 255]); // torso
    drawRect(img, w, h, 39, 28, 42, 40, true, 1, [240, 195, 165, 255]); // left arm
    drawRect(img, w, h, 56, 28, 58, 40, true, 1, [240, 195, 165, 255]); // right arm
    drawRect(img, w, h, 43, 45, 47, 64, true, 1, [45, 55, 75, 255]); // left leg
    drawRect(img, w, h, 51, 45, 55, 64, true, 1, [45, 55, 75, 255]); // right leg

    const [pix] = pixelizeImageData(
      { data: img, width: w, height: h },
      {
        targetWidth: 32,
        targetHeight: 32,
        cols: 1,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 25,
        bgColorHex: '#e2e8f0',
        quantizeMode: 'medianCut',
        colorCount: 16,
        ditherStrength: 0,
        alignBottomCenter: true,
        cleanupOrphans: true,
        autoOutline: true,
        autoCropSubject: true,
        keepAspectRatio: true,
        contrastBoost: 0.1,
      },
      [],
    );

    const box = getBoundingBox(pix, 32, 32);
    expect(box.empty).toBe(false);
    // Tall subject should remain taller than wide and fit tightly inside 32x32
    expect(box.height).toBeGreaterThan(box.width);
    expect(box.height).toBeGreaterThanOrEqual(24);

    // 2. Auto-animate the pixelized imported image directly!
    const pack = generateFullActionPack(pix, 32, 32, ['idle', 'walk', 'attack']);
    expect(pack.tags.length).toBe(3);
    expect(pack.frames.length).toBe(16);
    expect(buffersEqual(pack.frames[4], pack.frames[6])).toBe(false);

    // 3. Multi-cell skipEmptyFrames test: 2x1 sheet where right half is empty background
    const skipped = pixelizeImageData(
      { data: img, width: w, height: h },
      {
        targetWidth: 32,
        targetHeight: 32,
        cols: 2,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 25,
        bgColorHex: '#e2e8f0',
        quantizeMode: 'medianCut',
        colorCount: 16,
        ditherStrength: 0,
        alignBottomCenter: true,
        cleanupOrphans: true,
        autoOutline: false,
        skipEmptyFrames: true,
      },
      [],
    );
    expect(skipped.length).toBe(1);
  });

  it('supports high-detail 128x128 & 256x256 pixelization (64+ colors), rotation, animation, and GIF export', () => {
    const srcW = 320;
    const srcH = 320;
    const src = new Uint8ClampedArray(srcW * srcH * 4);
    for (let i = 0; i < srcW * srcH; i++) {
      src[i * 4] = 255;
      src[i * 4 + 1] = 255;
      src[i * 4 + 2] = 255;
      src[i * 4 + 3] = 255;
    }
    // Paint multi-tone high-detail figure
    drawRect(src, srcW, srcH, 120, 40, 200, 110, true, 1, [242, 198, 168, 255]);
    drawRect(src, srcW, srcH, 105, 115, 215, 205, true, 1, [56, 140, 232, 255]);
    drawRect(src, srcW, srcH, 76, 120, 102, 190, true, 1, [242, 198, 168, 255]);
    drawRect(src, srcW, srcH, 218, 120, 244, 190, true, 1, [242, 198, 168, 255]);
    drawRect(src, srcW, srcH, 110, 208, 150, 290, true, 1, [48, 58, 82, 255]);
    drawRect(src, srcW, srcH, 170, 208, 210, 290, true, 1, [48, 58, 82, 255]);

    const [hi128] = pixelizeImageData(
      { data: src, width: srcW, height: srcH },
      {
        targetWidth: 128,
        targetHeight: 128,
        cols: 1,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 25,
        bgColorHex: '#ffffff',
        quantizeMode: 'medianCut',
        colorCount: 96,
        ditherStrength: 0,
        alignBottomCenter: true,
        cleanupOrphans: true,
        autoOutline: false,
        outlineStyle: 'tinted',
      },
      [],
    );
    expect(countOpaquePixels(hi128)).toBeGreaterThan(2000);

    const rot = rotatePixelArt(hi128, 128, 128, 35, 64, 64);
    expect(countOpaquePixels(rot.pixels)).toBeGreaterThan(1500);

    const walk = generateAnimationFrames(hi128, 128, 128, {
      action: 'walk',
      frameCount: 4,
      intensity: 1.0,
      includeVfx: true,
      preserveOutline: true,
      segmentationMode: 'auto',
    });
    expect(walk.frames.length).toBe(4);
    expect(buffersEqual(walk.frames[0], walk.frames[1])).toBe(false);

    const gif = encodeGif(
      walk.frames.map((pixels) => ({ pixels, durationMs: 120 })),
      128,
      128,
      { scale: 1, transparent: true, loop: 0 },
    );
    expect(String.fromCharCode(...gif.slice(0, 6))).toBe('GIF89a');
    expect(gif[gif.length - 1]).toBe(0x3b);

    const [hi256] = pixelizeImageData(
      { data: src, width: srcW, height: srcH },
      {
        targetWidth: 256,
        targetHeight: 256,
        cols: 1,
        rows: 1,
        removeBgMode: 'cornerFlood',
        bgTolerance: 25,
        bgColorHex: '#ffffff',
        quantizeMode: 'medianCut',
        colorCount: 128,
        ditherStrength: 0,
        alignBottomCenter: true,
        cleanupOrphans: false,
        autoOutline: false,
      },
      [],
    );
    expect(countOpaquePixels(hi256)).toBeGreaterThan(8000);
  });

  it('auto-rigs anatomically ordered skeletons, separates geodesic legs, and preserves sprite integrity without tearing', () => {
    const custom = createBuffer(64, 64);
    drawRect(custom, 64, 64, 24, 6, 39, 20, true, 1, [242, 198, 168, 255]); // head
    drawRect(custom, 64, 64, 28, 21, 35, 24, true, 1, [242, 198, 168, 255]); // neck pinch
    drawRect(custom, 64, 64, 22, 24, 41, 41, true, 1, [56, 130, 220, 255]); // torso
    drawRect(custom, 64, 64, 15, 25, 21, 39, true, 1, [242, 198, 168, 255]); // left arm
    drawRect(custom, 64, 64, 42, 25, 48, 39, true, 1, [242, 198, 168, 255]); // right arm
    drawRect(custom, 64, 64, 22, 42, 29, 59, true, 1, [45, 55, 75, 255]); // left leg
    drawRect(custom, 64, 64, 34, 42, 41, 59, true, 1, [45, 55, 75, 255]); // right leg

    const sk = autoFitSkeleton(custom, 64, 64, 'auto');
    expect(sk.kind).toBe('humanoid');
    expect(sk.joints.headTop.y).toBeLessThan(sk.joints.neck.y);
    expect(sk.joints.neck.y).toBeLessThan(sk.joints.pelvis.y);
    expect(sk.joints.pelvis.y).toBeLessThan(sk.joints.leftFoot.y);
    expect(sk.joints.leftFoot.x).toBeLessThan(sk.joints.rightFoot.x);

    const skin = computeGeodesicSkinning(custom, 64, 64, sk);
    const lFootIdx = 57 * 64 + 25;
    const rFootIdx = 57 * 64 + 38;
    expect(skin.bones[skin.b0[lFootIdx]].name).toBe('leftLeg');
    expect(skin.bones[skin.b0[rFootIdx]].name).toBe('rightLeg');

    const baseOpaque = countOpaquePixels(custom);
    for (const action of ['idle', 'walk', 'run', 'jump', 'attack'] as const) {
      const res = generateAnimationFrames(custom, 64, 64, {
        action,
        frameCount: 6,
        intensity: 1.0,
        includeVfx: false,
        preserveOutline: false,
        segmentationMode: 'auto',
        engineMode: 'skeletal',
      });
      expect(res.frames.length).toBe(6);
      expect(buffersEqual(res.frames[0], res.frames[2])).toBe(false);
      for (const frm of res.frames) {
        const count = countOpaquePixels(frm);
        expect(count).toBeGreaterThanOrEqual(Math.round(baseOpaque * 0.72));
        expect(count).toBeLessThanOrEqual(Math.round(baseOpaque * 1.45));
      }
    }
  });

  it('animates high-precision 128x128 draped characters cleanly via preserve mode and auto-slices uneven AI sheets', () => {
    // 1. High-precision 128x128 character with flowing cloak + held lantern + separated boots
    const ranger = createBuffer(128, 128);
    drawRect(ranger, 128, 128, 36, 40, 56, 94, true, 1, [36, 118, 62, 255]); // flowing cloak on left
    drawRect(ranger, 128, 128, 52, 16, 76, 38, true, 1, [238, 192, 162, 255]); // head
    drawRect(ranger, 128, 128, 50, 38, 78, 86, true, 1, [142, 62, 46, 255]); // armor torso
    drawRect(ranger, 128, 128, 82, 54, 92, 74, true, 1, [252, 212, 86, 255]); // lantern prop on right
    drawRect(ranger, 128, 128, 50, 87, 60, 118, true, 1, [74, 48, 38, 255]); // left boot
    drawRect(ranger, 128, 128, 68, 87, 78, 118, true, 1, [74, 48, 38, 255]); // right boot

    const bbox = getBoundingBox(ranger, 128, 128);
    const split = detectCleanBootSplit(ranger, 128, 128, bbox);
    expect(split.hasSplit).toBe(true);

    const baseOpaque = countOpaquePixels(ranger);
    for (const action of ['idle', 'walk', 'run', 'jump', 'attack', 'cast', 'hurt', 'death'] as const) {
      const res = generatePreserveAnimationFrames(ranger, 128, 128, {
        action,
        frameCount: action === 'idle' || action === 'hurt' ? 4 : 6,
        intensity: 1.0,
        includeVfx: false,
        preserveOutline: false,
        segmentationMode: 'auto',
      });
      expect(res.frames.length).toBe(action === 'idle' || action === 'hurt' ? 4 : 6);
      expect(buffersEqual(res.frames[0], res.frames[1])).toBe(false);

      if (action !== 'death') {
        for (const frm of res.frames) {
          const count = countOpaquePixels(frm);
          expect(count).toBeGreaterThanOrEqual(Math.round(baseOpaque * 0.82));
          expect(count).toBeLessThanOrEqual(Math.round(baseOpaque * 1.18));
        }
      }
      // Idle keeps feet planted at groundY
      if (action === 'idle') {
        for (const frm of res.frames) {
          const fBox = getBoundingBox(frm, 128, 128);
          expect(Math.abs(fBox.maxY - bbox.maxY)).toBeLessThanOrEqual(1);
        }
      }
    }

    // 2. autoSliceSpriteSheet on uneven-spaced 4-frame magenta-keyed sheet
    const sheetW = 240;
    const sheetH = 64;
    const sheet = new Uint8ClampedArray(sheetW * sheetH * 4);
    for (let i = 0; i < sheetW * sheetH; i++) {
      sheet[i * 4] = 255;
      sheet[i * 4 + 1] = 0;
      sheet[i * 4 + 2] = 255;
      sheet[i * 4 + 3] = 255;
    }
    const centers = [26, 86, 152, 212]; // deliberately uneven spacing
    for (let k = 0; k < centers.length; k++) {
      const cx = centers[k];
      drawRect(sheet, sheetW, sheetH, cx - 10, 12, cx + 10, 54, true, 1, [36, 118, 62, 255]);
      drawRect(sheet, sheetW, sheetH, cx - 5, 16, cx + 5, 28, true, 1, [238, 192, 162, 255]);
    }

    const sliced = autoSliceSpriteSheet(
      { data: sheet, width: sheetW, height: sheetH },
      4,
      { targetWidth: 48, targetHeight: 48, bgTolerance: 30, outlineStyle: 'none' },
      ['#24763e', '#eec0a2'],
    );
    expect(sliced.length).toBe(4);
    for (const frm of sliced) {
      const b = getBoundingBox(frm, 48, 48);
      expect(b.empty).toBe(false);
      expect(b.height).toBeGreaterThanOrEqual(38);
    }
  });

  it('eliminates AI color cast via CIELAB calibration and preserves rare accent colors in diverse palette', () => {
    // 1. RGB <-> LAB round-trip precision
    for (const [r, g, b] of [
      [36, 118, 62],
      [238, 192, 162],
      [252, 212, 86],
      [142, 62, 46],
    ]) {
      const [L, A, B] = rgbToLab(r, g, b);
      const [rr, rg, rb] = labToRgb(L, A, B);
      expect(Math.abs(rr - r)).toBeLessThanOrEqual(2);
      expect(Math.abs(rg - g)).toBeLessThanOrEqual(2);
      expect(Math.abs(rb - b)).toBeLessThanOrEqual(2);
    }

    // 2. Diverse reference palette preserves tiny bright yellow lantern accent among many dark armor tones
    const ref = createBuffer(32, 32);
    for (let i = 0; i < 20; i++) {
      drawRect(ref, 32, 32, 4, 4 + i, 18, 4 + i, true, 1, [30 + i * 3, 50 + i * 2, 40 + i, 255]);
    }
    // 4-pixel bright yellow lantern accent
    drawRect(ref, 32, 32, 22, 14, 23, 15, true, 1, [252, 220, 40, 255]);
    const divPal = extractDiverseReferencePalette(ref, 12);
    expect(divPal).toContain('#fcdc28');

    // 3. Heavy magenta/exposure AI color cast is corrected back toward original reference hues
    const shifted = createBuffer(32, 32);
    for (let i = 0; i < shifted.length; i += 4) {
      if (ref[i + 3] === 0) continue;
      shifted[i] = Math.min(255, ref[i] + 45); // strong red/magenta bias
      shifted[i + 1] = Math.max(0, ref[i + 1] - 28); // crushed green
      shifted[i + 2] = Math.min(255, ref[i + 2] + 38); // strong blue/magenta bias
      shifted[i + 3] = 255;
    }

    const calibrated = matchColorDistributionLab(shifted, ref, 1.0);
    let rawErr = 0;
    let calErr = 0;
    let count = 0;
    for (let i = 0; i < ref.length; i += 4) {
      if (ref[i + 3] === 0) continue;
      const labRef = rgbToLab(ref[i], ref[i + 1], ref[i + 2]);
      rawErr += labDistance(labRef, rgbToLab(shifted[i], shifted[i + 1], shifted[i + 2]));
      calErr += labDistance(labRef, rgbToLab(calibrated[i], calibrated[i + 1], calibrated[i + 2]));
      count++;
    }
    expect(calErr / count).toBeLessThan((rawErr / count) * 0.45);
  });

  it('generates sprite normal maps, depth maps, and watertight 3D voxel-relief geometry', () => {
    // 16x16 solid square in center [2..13]x[2..13]
    const w = 16;
    const h = 16;
    const sprite = createBuffer(w, h);
    drawRect(sprite, w, h, 2, 2, 13, 13, true, 1, [100, 160, 220, 255]);

    const normalMap = generateSpriteNormalMap(sprite, w, h, 1.5);
    expect(normalMap.length).toBe(w * h * 4);
    // Deep flat interior pixel (7, 7) has neutral tangent normal (128, 128, 255)
    expect(getPixel(normalMap, w, h, 7, 7)).toEqual([128, 128, 255, 255]);
    // Left bevel edge (2, 7) tilts toward -X (R < 128)
    const leftEdge = getPixel(normalMap, w, h, 2, 7);
    expect(leftEdge[0]).toBeLessThan(120);
    // Right bevel edge (13, 7) tilts toward +X (R > 128)
    const rightEdge = getPixel(normalMap, w, h, 13, 7);
    expect(rightEdge[0]).toBeGreaterThan(136);

    // Depth map: transparent = 0, flat = uniform, pillow center > pillow edge
    const flatDepth = computeSpriteDepthMap(sprite, w, h, 'flat', 0.4);
    expect(flatDepth[0]).toBe(0);
    expect(flatDepth[7 * w + 7]).toBeCloseTo(0.2, 4);

    const pillowDepth = computeSpriteDepthMap(sprite, w, h, 'pillow', 0.4);
    expect(pillowDepth[0]).toBe(0);
    expect(pillowDepth[7 * w + 7]).toBeGreaterThan(pillowDepth[2 * w + 7]);

    // Build 3D voxel relief from procedural 32x32 knight
    const knight = generateProceduralAsset({
      category: 'character',
      archetype: 'knight',
      seed: 42,
      width: 32,
      height: 32,
      weapon: 'sword',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'azure',
    });
    const voxel32 = buildVoxelReliefGeometry(knight.pixels, 32, 32, {
      profile: 'pillow',
      maxDepth: 0.3,
      maxGridSize: 64,
    });
    expect(voxel32.voxelCount).toBeGreaterThan(60);
    expect(voxel32.triangleCount).toBeGreaterThan(voxel32.voxelCount * 2);
    expect(voxel32.geometry.getAttribute('position')).toBeDefined();
    expect(voxel32.geometry.getAttribute('normal')).toBeDefined();
    expect(voxel32.geometry.getAttribute('color')).toBeDefined();
    expect(voxel32.geometry.boundingBox).not.toBeNull();
    expect(voxel32.geometry.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(voxel32.geometry.boundingBox!.max.y).toBeCloseTo(2.0, 2);

    // High-res 128x128 sprite respects maxGridSize cap
    const hiRes = createBuffer(128, 128);
    drawRect(hiRes, 128, 128, 24, 16, 100, 118, true, 1, [200, 90, 90, 255]);
    const voxelCapped = buildVoxelReliefGeometry(hiRes, 128, 128, {
      profile: 'luminance',
      maxDepth: 0.25,
      maxGridSize: 48,
    });
    expect(voxelCapped.gridWidth).toBe(48);
    expect(voxelCapped.gridHeight).toBe(48);
    expect(voxelCapped.voxelCount).toBeGreaterThan(200);

    const mesh = new THREE.Mesh(voxel32.geometry);
    mesh.name = 'knight_voxel';
    const objText = exportObjectToObj(mesh);
    expect(objText).toContain('o knight_voxel');
    expect(objText).toContain('v ');
    expect(objText).toContain('vn ');
    expect(objText).toContain('f ');
    voxel32.geometry.dispose();
    voxelCapped.geometry.dispose();
  });

  it('builds procedural HD-2D 3D props and diorama stages and exports valid OBJ geometry', () => {
    const props: Hd2dPropType[] = ['cottage', 'shrine', 'watchtower', 'lantern_tree', 'stone_bridge'];
    for (const p of props) {
      const group = buildHd2dPropGroup(p, 777);
      const obj = exportObjectToObj(group);
      expect(obj).toContain('o ');
      expect(obj).toContain('v ');
      expect(obj).toContain('vn ');
      expect(obj).toContain('f ');
      disposeObject3D(group);
    }

    const biomes: DioramaBiome[] = ['forest', 'dungeon', 'moonbridge'];
    for (const b of biomes) {
      const stage = buildHd2dDioramaStage(b, 888);
      expect(stage.group.children.length).toBeGreaterThan(3);
      expect(stage.flickeringLights.length).toBeGreaterThan(0);
      expect(stage.particles.geometry.getAttribute('position').count).toBeGreaterThan(10);
      disposeObject3D(stage.group);
    }
  });

  it('builds a 3x2 six-view orthographic prompt and sculpts 360-degree visual hull voxel 3D models', () => {
    const prompt = buildOrthographicMultiViewPrompt('ranger with green cloak', ['#2f6e3c', '#f5c742']);
    expect(prompt).toContain('3x2');
    expect(prompt).toContain('Front view');
    expect(prompt).toContain('Right side profile');
    expect(prompt).toContain('Back view');
    expect(prompt).toContain('Left side profile');
    expect(prompt).toContain('Top plan view');
    expect(prompt).toContain('Bottom plan view');

    const transparentPrompt = buildOrthographicMultiViewPrompt('stone well', [], '3x2', true);
    expect(transparentPrompt).toContain('Fully transparent RGBA background');
    expect(transparentPrompt).toContain('holes, hollow interiors');
    expect(transparentPrompt).not.toContain('#FFFFFF background');
    expect(buildSingleOrthographicViewPrompt('bottom', '', [], false, true)).toContain(
      'Fully transparent RGBA background',
    );
    expect(prompt).toContain('#FFFFFF');
    expect(prompt).toContain('#2f6e3c');

    const ranger = generateProceduralAsset({
      category: 'character',
      archetype: 'ranger',
      seed: 303,
      width: 32,
      height: 32,
      weapon: 'bow',
      accessory: 'cape',
      facing: 'right',
      outlineStyle: 'dark',
      shading: 'cel',
      colorScheme: 'emerald',
    });

    const views = synthesizeFallbackFourViews(ranger.pixels, 32, 32, 32);
    expect(views.size).toBe(32);
    expect(countOpaquePixels(views.front)).toBeGreaterThan(50);
    expect(countOpaquePixels(views.back)).toBeGreaterThan(50);
    expect(countOpaquePixels(views.right)).toBeGreaterThan(30);
    expect(countOpaquePixels(views.left)).toBeGreaterThan(30);

    const carved = buildVisualHullVoxelGeometry(views, { resolution: 28 });
    expect(carved.resolution).toBe(28);
    expect(carved.voxelCount).toBeGreaterThan(120);
    expect(carved.triangleCount).toBeGreaterThan(200);
    expect(carved.geometry.boundingBox).not.toBeNull();
    expect(carved.geometry.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(carved.geometry.boundingBox!.max.y).toBeCloseTo(2.0, 2);

    const mesh = new THREE.Mesh(carved.geometry);
    mesh.name = 'ranger_hull';
    const obj = exportObjectToObj(mesh);
    expect(obj).toContain('o ranger_hull');
    expect(obj).toContain('v ');
    expect(obj).toContain('vn ');
    expect(obj).toContain('f ');
    carved.geometry.dispose();
  });

  it('normalizes arbitrary 3D groups, pixelizes textures, and voxelizes meshes to watertight geometry', () => {
    const raw = new THREE.Group();
    const texBuf = createBuffer(16, 16);
    drawRect(texBuf, 16, 16, 0, 0, 15, 15, true, 1, [60, 180, 120, 255]);
    const tex = createSpriteDataTexture(texBuf, 16, 16, true);
    const boxMesh = new THREE.Mesh(
      new THREE.BoxGeometry(4, 6, 4),
      new THREE.MeshStandardMaterial({ map: tex }),
    );
    boxMesh.position.set(10, 5, -7);
    raw.add(boxMesh);

    const normalized = normalizeLoadedGlbGroup(raw, 2.0);
    const box = new THREE.Box3().setFromObject(normalized);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    expect(box.min.y).toBeCloseTo(0, 2);
    expect(size.y).toBeCloseTo(2.0, 2);
    expect(center.x).toBeCloseTo(0, 2);
    expect(center.z).toBeCloseTo(0, 2);

    const pixelClone = createPixelizedGlbClone(normalized, 32);
    let foundNearest = false;
    pixelClone.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
        if (o.material.map?.magFilter === THREE.NearestFilter) {
          foundNearest = true;
        }
      }
    });
    expect(foundNearest).toBe(true);

    const voxelized = voxelizeObjectToVoxelGeometry(normalized, 24);
    expect(voxelized.voxelCount).toBeGreaterThan(200);
    expect(voxelized.triangleCount).toBeGreaterThan(300);
    expect(voxelized.geometry.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(voxelized.geometry.boundingBox!.max.y).toBeCloseTo(2.0, 2);

    const vObj = exportObjectToObj(new THREE.Mesh(voxelized.geometry));
    expect(vObj).toContain('v ');
    expect(vObj).toContain('f ');

    voxelized.geometry.dispose();
    disposeObject3D(pixelClone);
    disposeObject3D(normalized);
  });

  it('sanitizes cross-provider AI URLs, isolates per-provider profiles, and heals stale 7860 configs', () => {
    // Gemini with stale SD WebUI 7860 URL heals automatically
    expect(sanitizeImageBaseUrl('gemini', 'http://127.0.0.1:7860')).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    // Missing /v1beta on official Gemini origin gets appended
    expect(sanitizeImageBaseUrl('gemini', 'https://generativelanguage.googleapis.com/')).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    // Custom Gemini proxy URL is preserved
    expect(sanitizeImageBaseUrl('gemini', 'https://my-proxy.example.com/v1beta/')).toBe(
      'https://my-proxy.example.com/v1beta',
    );

    // Resolve Gemini final URL strips accidental models/ prefix and heals baseUrl
    const gemUrl = resolveAiImageRequestUrl({
      provider: 'gemini',
      apiKey: 'TEST_KEY',
      baseUrl: 'http://127.0.0.1:7860',
      model: 'models/gemini-2.5-flash-image',
    });
    expect(gemUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=TEST_KEY',
    );

    // OpenAI heals stale 7860 or Gemini URLs
    const oaiUrl = resolveAiImageRequestUrl(
      {
        provider: 'openai',
        apiKey: 'sk-123',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gpt-image-1',
      },
      true,
    );
    expect(oaiUrl).toBe('https://api.openai.com/v1/images/edits');

    // Legacy migration heals polluted Gemini URL while keeping sd_webui intact
    const migrated = normalizeUnifiedAiSettings(null, {
      provider: 'gemini',
      apiKey: 'AIzaTest',
      baseUrl: 'http://127.0.0.1:7860',
      model: 'gemini-2.5-flash-image',
    });
    expect(getActiveImageAiConfig(migrated).baseUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    expect(migrated.imageProfiles.sd_webui.baseUrl).toBe('http://127.0.0.1:7860');

    // 3D URL resolution respects proxy & guards against stale hosts
    expect(
      resolveAi3dBaseUrl({
        provider: 'tripo',
        apiKey: 'tsk_1',
        baseUrl: 'http://127.0.0.1:7860',
        useDevProxy: true,
        prompt: '',
      }),
    ).toBe('/api/tripo');
    expect(
      resolveAi3dBaseUrl({
        provider: 'meshy',
        apiKey: 'msy_1',
        baseUrl: '',
        useDevProxy: false,
        prompt: '',
      }),
    ).toBe('https://api.meshy.ai');
  });

  it('supports high-res 2x2 turnaround slicing, single-view prompts, and 96^3 voxel carving', () => {
    const p2x2 = buildOrthographicMultiViewPrompt('armored knight', ['#38bdf8'], '2x2');
    expect(p2x2).toContain('2x2');
    expect(p2x2).toContain('Top-Left: Front view');
    expect(p2x2).toContain('Bottom-Right: Left side profile');

    const pBack = buildSingleOrthographicViewPrompt('back', 'green cloak', ['#2f6e3c']);
    expect(pBack).toContain('180-degree REAR BACK');
    expect(pBack).toContain('#FFFFFF');
    expect(pBack).toContain('#2f6e3c');

    // Synthetic 256x256 2x2 turnaround sheet on solid white background
    const sheetW = 256;
    const sheetH = 256;
    const sheet = createBuffer(sheetW, sheetH);
    drawRect(sheet, sheetW, sheetH, 0, 0, sheetW - 1, sheetH - 1, true, 1, [255, 255, 255, 255]);
    // TL Front
    drawRect(sheet, sheetW, sheetH, 36, 22, 92, 108, true, 1, [56, 189, 248, 255]);
    // TR Right
    drawRect(sheet, sheetW, sheetH, 168, 22, 212, 108, true, 1, [34, 197, 94, 255]);
    // BL Back
    drawRect(sheet, sheetW, sheetH, 36, 148, 92, 234, true, 1, [168, 85, 247, 255]);
    // BR Left
    drawRect(sheet, sheetW, sheetH, 168, 148, 212, 234, true, 1, [245, 158, 11, 255]);

    const refFront = createBuffer(64, 64);
    drawRect(refFront, 64, 64, 16, 10, 48, 56, true, 1, [220, 40, 40, 255]);

    const sliced = sliceOrthographicViews(
      { data: sheet, width: sheetW, height: sheetH },
      {
        targetSize: 128,
        layout: '2x2',
        referencePixels: refFront,
        referenceWidth: 64,
        referenceHeight: 64,
        useReferenceAsFront: true,
        colorLockStrength: 0,
      },
    );
    expect(sliced.size).toBe(128);
    expect(countOpaquePixels(sliced.front)).toBeGreaterThan(500);
    expect(countOpaquePixels(sliced.right)).toBeGreaterThan(500);
    expect(countOpaquePixels(sliced.back)).toBeGreaterThan(500);
    expect(countOpaquePixels(sliced.left)).toBeGreaterThan(500);
    // Front view should preserve the red reference sprite color
    expect(getPixel(sliced.front, 128, 128, 64, 64)).toEqual([220, 40, 40, 255]);

    // 96^3 high-res visual hull sculpting
    const hull96 = buildVisualHullVoxelGeometry(sliced, { resolution: 96 });
    expect(hull96.resolution).toBe(96);
    expect(hull96.voxelCount).toBeGreaterThan(2000);
    expect(hull96.triangleCount).toBeGreaterThan(4000);
    expect(hull96.geometry.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(hull96.geometry.boundingBox!.max.y).toBeCloseTo(2.0, 2);

    const obj = exportObjectToObj(new THREE.Mesh(hull96.geometry));
    expect(obj).toContain('v ');
    expect(obj).toContain('f ');
    hull96.geometry.dispose();
  });

  it('slices a 3x2 six-view turnaround sheet into four sides plus top and bottom plans', () => {
    const sheetW = 300;
    const sheetH = 200;
    const sheet = createBuffer(sheetW, sheetH);
    drawRect(sheet, sheetW, sheetH, 0, 0, sheetW - 1, sheetH - 1, true, 1, [255, 255, 255, 255]);
    const fill = (x0: number, y0: number, x1: number, y1: number, rgba: [number, number, number, number]) =>
      drawRect(sheet, sheetW, sheetH, x0, y0, x1, y1, true, 1, rgba);
    fill(30, 20, 70, 85, [56, 189, 248, 255]);
    fill(130, 20, 170, 85, [34, 197, 94, 255]);
    fill(230, 20, 270, 85, [168, 85, 247, 255]);
    fill(30, 120, 70, 185, [245, 158, 11, 255]);
    fill(130, 120, 170, 185, [239, 68, 68, 255]);
    fill(230, 120, 270, 185, [59, 130, 246, 255]);

    const sliced = sliceOrthographicViews(
      { data: sheet, width: sheetW, height: sheetH },
      { targetSize: 96, layout: '3x2', colorLockStrength: 0 },
    );
    expect(sliced.size).toBe(96);
    for (const key of ['front', 'right', 'back', 'left'] as const) {
      expect(countOpaquePixels(sliced[key])).toBeGreaterThan(500);
    }
    expect(sliced.top).toBeDefined();
    expect(sliced.bottom).toBeDefined();
    expect(countOpaquePixels(sliced.top!)).toBeGreaterThan(500);
    expect(countOpaquePixels(sliced.bottom!)).toBeGreaterThan(500);
  });

  it('aligns mismatched-scale architectural 4 views to identical vertical height and baseline', () => {
    const pFront = buildSingleOrthographicViewPrompt('front', 'wooden cottage');
    expect(pFront).toContain('STRAIGHT-ON FRONT ORTHOGRAPHIC');
    expect(pFront).toContain('NO side walls visible');

    // Wide house facade (200x120) vs zoomed-in narrower side gable (110x150)
    const mkView = (w: number, h: number, rw: number, rh: number, color: [number, number, number, number]) => {
      const buf = createBuffer(w, h);
      const x0 = Math.floor((w - rw) / 2);
      const y0 = Math.floor((h - rh) / 2);
      drawRect(buf, w, h, x0, y0, x0 + rw - 1, y0 + rh - 1, true, 1, color);
      return { data: buf, width: w, height: h };
    };

    const aligned = alignFourViewsUniformHeight(
      {
        front: mkView(256, 256, 200, 120, [210, 140, 80, 255]),
        right: mkView(256, 256, 110, 150, [180, 120, 70, 255]),
        back: mkView(256, 256, 180, 108, [195, 130, 75, 255]),
        left: mkView(256, 256, 116, 158, [175, 115, 65, 255]),
      },
      128,
      { removeBg: false, colorLockStrength: 0 },
    );

    const bf = getBoundingBox(aligned.front, 128, 128);
    const br = getBoundingBox(aligned.right, 128, 128);
    const bb = getBoundingBox(aligned.back, 128, 128);
    const bl = getBoundingBox(aligned.left, 128, 128);

    // All 4 views share exact vertical height and ground baseline
    expect(Math.abs(bf.height - br.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(bf.height - bb.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(bf.height - bl.height)).toBeLessThanOrEqual(1);
    expect(bf.maxY).toBe(br.maxY);
    expect(bf.maxY).toBe(bb.maxY);
    expect(bf.maxY).toBe(bl.maxY);

    // Natural facade width vs narrower side gable is preserved
    expect(bf.width).toBeGreaterThan(br.width + 25);
    expect(bb.width).toBeGreaterThan(bl.width + 25);
  });

  it('supports front-anchored multi-image prompts, 5th top view carving, registration, and Taubin smooth meshes', () => {
    const pAnchored = buildSingleOrthographicViewPrompt('right', 'wooden temple', [], true);
    expect(pAnchored).toContain('Image 2');
    const pTop = buildSingleOrthographicViewPrompt('top', 'wooden temple', [], true);
    expect(pTop).toContain('TOP-DOWN ORTHOGRAPHIC');

    const N = 32;
    const front = createBuffer(N, N);
    const back = createBuffer(N, N);
    const right = createBuffer(N, N);
    const left = createBuffer(N, N);
    const top = createBuffer(N, N);

    // Centered box in front, shifted +3px in back to test cross-correlation registration
    drawRect(front, N, N, 8, 8, 23, 27, true, 1, [200, 120, 70, 255]);
    drawRect(back, N, N, 11, 8, 26, 27, true, 1, [180, 100, 60, 255]);
    drawRect(right, N, N, 10, 8, 21, 27, true, 1, [160, 90, 55, 255]);
    drawRect(left, N, N, 10, 8, 21, 27, true, 1, [160, 90, 55, 255]);
    drawRect(top, N, N, 8, 10, 23, 21, true, 1, [60, 110, 150, 255]);

    const smoothResult = buildVisualHullVoxelGeometry(
      { size: N, front, right, back, left, top },
      {
        resolution: 32,
        carveMode: 'strict_hull',
        surfaceMode: 'smooth',
        symmetryMode: 'four_way',
      },
    );

    expect(smoothResult.voxelCount).toBeGreaterThan(1000);
    expect(smoothResult.geometry.getIndex()).not.toBeNull();
    expect(smoothResult.geometry.getAttribute('normal')).toBeDefined();
    expect(smoothResult.geometry.getAttribute('color')).toBeDefined();
    expect(smoothResult.geometry.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(smoothResult.geometry.boundingBox!.max.y).toBeCloseTo(2.0, 2);

    const obj = exportObjectToObj(new THREE.Mesh(smoothResult.geometry));
    expect(obj).toContain('v ');
    expect(obj).toContain('vn ');
    expect(obj).toContain('f ');
    smoothResult.geometry.dispose();
  });

  it('isolates local front protrusions like hanging lanterns without bulging the entire horizontal wall row', () => {
    const depthPrompt = buildFrontDepthMapPrompt('wooden house with hanging lantern');
    expect(depthPrompt).toContain('DEPTH MAP');
    expect(depthPrompt).toContain('#000000');
    expect(depthPrompt).toContain('#FFFFFF');

    const N = 48;
    const wallColor: [number, number, number, number] = [90, 55, 30, 255];
    const lanternColor: [number, number, number, number] = [245, 210, 75, 255];

    const front = createBuffer(N, N);
    const back = createBuffer(N, N);
    const right = createBuffer(N, N);
    const left = createBuffer(N, N);

    // Main building wall: x = 8..39, y = 8..42, z = 14..32
    drawRect(front, N, N, 8, 8, 39, 42, true, 1, wallColor);
    drawRect(back, N, N, 8, 8, 39, 42, true, 1, wallColor);
    drawRect(left, N, N, 14, 8, 32, 42, true, 1, wallColor);
    drawRect(right, N, N, N - 1 - 32, 8, N - 1 - 14, 42, true, 1, wallColor);

    // Hanging yellow lantern protruding forward z = 33..38 at x = 21..26, y = 20..26
    drawRect(front, N, N, 21, 20, 26, 26, true, 1, lanternColor);
    drawRect(left, N, N, 33, 20, 38, 26, true, 1, lanternColor);
    drawRect(right, N, N, N - 1 - 38, 20, N - 1 - 33, 26, true, 1, lanternColor);

    const cell = 2.0 / (42 - 8 + 1);
    const yLanternWorld = (43 - 23.5) * cell;

    const measureRowMaxZ = (geo: THREE.BufferGeometry) => {
      const pos = geo.getAttribute('position');
      let lanternMaxZ = -Infinity;
      let wallSideMaxZ = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const pz = pos.getZ(i);
        if (Math.abs(py - yLanternWorld) > cell * 1.5) continue;
        if (Math.abs(px) <= cell * 2.2 && pz > lanternMaxZ) lanternMaxZ = pz;
        if (Math.abs(px) >= cell * 8 && pz > wallSideMaxZ) wallSideMaxZ = pz;
      }
      return { lanternMaxZ, wallSideMaxZ };
    };

    // 1. Zero-API photo-consistency carving isolates the lantern cleanly
    const carved = buildVisualHullVoxelGeometry(
      { size: N, front, right, back, left },
      {
        resolution: N,
        carveMode: 'balanced',
        surfaceMode: 'voxel',
        protrusionCarveStrength: 0.7,
      },
    );
    const z1 = measureRowMaxZ(carved.geometry);
    expect(z1.lanternMaxZ).toBeGreaterThanOrEqual(13 * cell);
    expect(z1.wallSideMaxZ).toBeLessThanOrEqual(10 * cell);
    carved.geometry.dispose();

    // 2. Same-color protrusion resolved accurately via frontDepth map
    const sameFront = createBuffer(N, N);
    const sameRight = createBuffer(N, N);
    const sameLeft = createBuffer(N, N);
    drawRect(sameFront, N, N, 8, 8, 39, 42, true, 1, wallColor);
    drawRect(sameLeft, N, N, 14, 8, 38, 26, true, 1, wallColor);
    drawRect(sameLeft, N, N, 14, 27, 32, 42, true, 1, wallColor);
    drawRect(sameRight, N, N, N - 1 - 38, 8, N - 1 - 14, 26, true, 1, wallColor);
    drawRect(sameRight, N, N, N - 1 - 32, 27, N - 1 - 14, 42, true, 1, wallColor);
    // Keep same wall depth on y=8..19 so y=20..26 is a local bump
    drawRect(sameLeft, N, N, 33, 8, 38, 19, true, 1, [0, 0, 0, 0]);
    drawRect(sameRight, N, N, N - 1 - 38, 8, N - 1 - 33, 19, true, 1, [0, 0, 0, 0]);

    const rawDepth = createBuffer(N, N);
    drawRect(rawDepth, N, N, 8, 8, 39, 42, true, 1, [120, 120, 120, 255]);
    drawRect(rawDepth, N, N, 21, 20, 26, 26, true, 1, [245, 245, 245, 255]);
    const frontDepth = normalizeFrontDepthToFrontMask(
      { data: rawDepth, width: N, height: N },
      sameFront,
      N,
    );

    const depthCarved = buildVisualHullVoxelGeometry(
      { size: N, front: sameFront, right: sameRight, back, left: sameLeft, frontDepth },
      {
        resolution: N,
        carveMode: 'balanced',
        surfaceMode: 'voxel',
        protrusionCarveStrength: 0.7,
      },
    );
    const z2 = measureRowMaxZ(depthCarved.geometry);
    expect(z2.lanternMaxZ).toBeGreaterThanOrEqual(13 * cell);
    expect(z2.wallSideMaxZ).toBeLessThanOrEqual(10 * cell);
    depthCarved.geometry.dispose();
  });

  it('supports ComfyUI URL sanitization, txt2img/img2img default workflows, and custom workflow injection', () => {
    expect(requiresImageApiKey('comfyui')).toBe(false);
    expect(requiresImageApiKey('sd_webui')).toBe(false);
    expect(requiresImageApiKey('gemini')).toBe(true);
    expect(requiresImageApiKey('openai')).toBe(true);

    // Cross-provider pollution heals cleanly to editable default
    expect(sanitizeImageBaseUrl('comfyui', 'http://127.0.0.1:7860')).toBe('http://127.0.0.1:8188');
    expect(sanitizeImageBaseUrl('comfyui', 'https://generativelanguage.googleapis.com/v1beta')).toBe(
      'http://127.0.0.1:8188',
    );
    expect(sanitizeImageBaseUrl('comfyui', 'http://127.0.0.1:8189/')).toBe('http://127.0.0.1:8189');
    expect(sanitizeImageBaseUrl('comfyui', 'http://192.168.1.50:8188/prompt')).toBe(
      'http://192.168.1.50:8188',
    );
    expect(sanitizeImageBaseUrl('comfyui', 'https://comfy.example.com/sub/upload/image')).toBe(
      'https://comfy.example.com/sub',
    );
    expect(sanitizeImageBaseUrl('comfyui', '/api/comfyui')).toBe('/api/comfyui');
    expect(sanitizeImageBaseUrl('gemini', '/api/comfyui')).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );

    expect(
      resolveAiImageRequestUrl({
        provider: 'comfyui',
        apiKey: '',
        baseUrl: '/api/comfyui',
        model: 'pixel.safetensors',
      }),
    ).toBe('/api/comfyui/prompt');
    expect(
      resolveAiImageRequestUrl({
        provider: 'comfyui',
        apiKey: '',
        baseUrl: 'http://127.0.0.1:8189/',
        model: 'pixel.safetensors',
      }),
    ).toBe('http://127.0.0.1:8189/prompt');
    expect(
      resolveAiImageRequestUrl({
        provider: 'comfyui',
        apiKey: '',
        baseUrl: 'https://comfy.example.com/sub/',
        model: 'pixel.safetensors',
      }),
    ).toBe('https://comfy.example.com/sub/prompt');

    // Draft empty baseUrl safely resolves to default at runtime, while custom URL & useDevProxy persist
    const draftSettings = getDefaultUnifiedAiSettings();
    draftSettings.activeImageProvider = 'comfyui';
    draftSettings.imageProfiles.comfyui.baseUrl = '';
    expect(getActiveImageAiConfig(draftSettings).baseUrl).toBe('http://127.0.0.1:8188');
    expect(getActiveImageAiConfig(draftSettings).useDevProxy).toBe(true);

    const customNormalized = normalizeUnifiedAiSettings({
      activeImageProvider: 'comfyui',
      imageProfiles: {
        ...draftSettings.imageProfiles,
        comfyui: {
          apiKey: '',
          baseUrl: 'http://192.168.1.88:8189/',
          model: 'dreamshaper.safetensors',
          useDevProxy: false,
          comfyWorkflowJson: '',
        },
      },
    });
    expect(customNormalized.imageProfiles.comfyui.baseUrl).toBe('http://192.168.1.88:8189');
    expect(customNormalized.imageProfiles.comfyui.useDevProxy).toBe(false);
    expect(getActiveImageAiConfig(customNormalized).useDevProxy).toBe(false);

    // Default txt2img workflow uses EmptyLatentImage & denoise 1.0
    const txtWf = buildDefaultComfyWorkflow({
      prompt: 'pixel knight',
      checkpoint: 'pixel.safetensors',
      seed: 12345,
    }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(txtWf['5'].class_type).toBe('EmptyLatentImage');
    expect(txtWf['3'].inputs.denoise).toBe(1.0);
    expect(txtWf['4'].inputs.ckpt_name).toBe('pixel.safetensors');
    expect(txtWf['6'].inputs.text).toBe('pixel knight');

    // Default img2img workflow uses LoadImage + VAEEncode & denoise < 1
    const imgWf = buildDefaultComfyWorkflow({
      prompt: 'orthographic side view',
      checkpoint: 'pixel.safetensors',
      uploadedImageName: 'pf_ref_1.png',
      seed: 777,
    }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(imgWf['10'].class_type).toBe('LoadImage');
    expect(imgWf['10'].inputs.image).toBe('pf_ref_1.png');
    expect(imgWf['11'].class_type).toBe('VAEEncode');
    expect(Number(imgWf['3'].inputs.denoise)).toBeLessThan(1.0);

    // Custom workflow placeholder replacement
    const customPlaceholderJson = JSON.stringify({
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '{{MODEL}}' } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: '16bit, {{PROMPT}}' } },
      '3': { class_type: 'LoadImage', inputs: { image: '{{IMAGE}}' } },
      '4': { class_type: 'LoadImage', inputs: { image: '{{IMAGE_2}}' } },
      '5': { class_type: 'KSampler', inputs: { seed: '{{SEED}}' } },
    });
    const replaced = prepareComfyWorkflow(customPlaceholderJson, {
      prompt: 'cottage',
      checkpoint: 'flux.safetensors',
      uploadedImageName: 'a.png',
      uploadedImageName2: 'b.png',
      seed: 999,
    }) as Record<string, { inputs: Record<string, unknown> }>;
    expect(replaced['1'].inputs.ckpt_name).toBe('flux.safetensors');
    expect(replaced['2'].inputs.text).toBe('16bit, cottage');
    expect(replaced['3'].inputs.image).toBe('a.png');
    expect(replaced['4'].inputs.image).toBe('b.png');
    expect(replaced['5'].inputs.seed).toBe(999);

    // Smart auto-injection on plain Save (API Format) JSON without placeholders
    const plainApiJson = JSON.stringify({
      '10': { class_type: 'LoadImage', inputs: { image: 'old_input.png' } },
      '20': { class_type: 'CLIPTextEncode', inputs: { text: 'old positive prompt' } },
      '21': { class_type: 'CLIPTextEncode', inputs: { text: 'bad quality' } },
      '30': {
        class_type: 'KSampler',
        inputs: { seed: 42, positive: ['20', 0], negative: ['21', 0] },
      },
    });
    const autoInjected = prepareComfyWorkflow(plainApiJson, {
      prompt: 'new green ranger',
      checkpoint: 'sdxl.safetensors',
      uploadedImageName: 'pf_ref_1.png',
      seed: 8888,
    }) as Record<string, { inputs: Record<string, unknown> }>;
    expect(autoInjected['10'].inputs.image).toBe('pf_ref_1.png');
    expect(autoInjected['20'].inputs.text).toBe('new green ranger');
    expect(autoInjected['21'].inputs.text).toBe('bad quality');
    expect(autoInjected['30'].inputs.seed).toBe(8888);
  });

  it('supports Volcengine Ark image provider defaults, sanitization and endpoint resolution', () => {
    const arkDefault = 'https://ark.cn-beijing.volces.com/api/plan/v3';
    expect(requiresImageApiKey('volcengine')).toBe(true);
    expect(getDefaultUnifiedAiSettings().imageProfiles.volcengine.baseUrl).toBe(arkDefault);

    expect(sanitizeImageBaseUrl('volcengine', '')).toBe(arkDefault);
    expect(sanitizeImageBaseUrl('volcengine', 'https://ark.cn-beijing.volces.com')).toBe(
      'https://ark.cn-beijing.volces.com/api/v3',
    );
    expect(sanitizeImageBaseUrl('volcengine', `${arkDefault}/images/generations`)).toBe(arkDefault);
    expect(sanitizeImageBaseUrl('volcengine', 'http://127.0.0.1:8188')).toBe(arkDefault);
    expect(sanitizeImageBaseUrl('openai', arkDefault)).toBe('https://api.openai.com/v1');
    const planUrl = 'https://ark.cn-beijing.volces.com/api/plan/v3';
    expect(sanitizeImageBaseUrl('volcengine', `${planUrl}/images/generations`)).toBe(planUrl);
    expect(
      resolveAiImageRequestUrl({
        provider: 'volcengine',
        apiKey: 'agent-key',
        baseUrl: planUrl,
        model: 'doubao-seedream-5.0-pro',
        useDevProxy: false,
      }),
    ).toBe(`${planUrl}/images/generations`);
    // Agent Plan 端点禁止浏览器带 Authorization，默认走本地 /api/ark 代理
    expect(
      resolveAiImageRequestUrl({
        provider: 'volcengine',
        apiKey: 'agent-key',
        baseUrl: planUrl,
        model: 'doubao-seedream-5.0-pro',
        useDevProxy: true,
      }),
    ).toBe('/api/ark/api/plan/v3/images/generations');

    // 仅 Seedream 5.5 支持透明底直出，且透明必须配 PNG；5.0 / 4.0 不带这两个字段
    const v55Body = buildVolcengineImageRequestBody(
      {
        provider: 'volcengine',
        apiKey: 'k',
        baseUrl: planUrl,
        model: 'doubao-seedream-5-5-261028',
      },
      'pixel knight',
      [],
    );
    expect(v55Body.background).toBe('transparent');
    expect(v55Body.output_format).toBe('png');
    for (const model of ['doubao-seedream-5.0-pro', 'doubao-seedream-4-0-250828']) {
      const body = buildVolcengineImageRequestBody(
        { provider: 'volcengine', apiKey: 'k', baseUrl: planUrl, model },
        'pixel knight',
        [],
      );
      expect(body.background).toBeUndefined();
      expect(body.output_format).toBeUndefined();
    }

    expect(
      resolveAiImageRequestUrl({
        provider: 'volcengine',
        apiKey: 'ark-key',
        baseUrl: 'https://ark.cn-beijing.volces.com',
        model: 'doubao-seedream-4-0-250828',
      }),
    ).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
  });
});
