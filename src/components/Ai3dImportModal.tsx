import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Box,
  Cpu,
  Download,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { triggerFileDownload } from '../engine/exporter';
import {
  generateAi3dGlb,
  resolveAi3dBaseUrl,
} from '../engine/ai3dGenerator';
import {
  bufferToPngBase64,
  generateAiImage,
  getImageProviderLabel,
  isSeedream55Model,
  requiresImageApiKey,
  resolveAiImageRequestUrl,
} from '../engine/aiGenerator';
import {
  normalizeLoadedGlbGroup,
  parseGlbArrayBuffer,
} from '../engine/hd2dGlbStylizer';
import {
  alignFourViewsUniformHeight,
  buildFrontDepthMapPrompt,
  buildOrthographicMultiViewPrompt,
  buildSingleOrthographicViewPrompt,
  buildVisualHullVoxelGeometry,
  normalizeFrontDepthToFrontMask,
  normalizeSingleViewToSquare,
  sliceOrthographicViews,
  synthesizeFallbackFourViews,
  type RawViewInput,
} from '../engine/multiViewSculptor';
import { extractDiverseReferencePalette } from '../engine/palettes';
import { compositeLayers } from '../engine/pixelBuffer';
import { loadImageDataFromSource } from '../engine/pixelizer';
import { useProjectStore } from '../store/useProjectStore';
import type {
  Ai3dProgress,
  MultiViewKey,
  MultiViewSprites,
  SculptCarveMode,
  SculptSurfaceMode,
  SculptSymmetryMode,
} from '../types/project';

export interface Ai3dGeneratedPayload {
  kind: 'glb' | 'voxel';
  name: string;
  glbGroup?: THREE.Group;
  voxelGeometry?: THREE.BufferGeometry;
  voxelStats?: {
    voxelCount: number;
    triangleCount: number;
    gridLabel: string;
  };
  multiViews?: MultiViewSprites;
}

interface Ai3dImportModalProps {
  open: boolean;
  onClose: () => void;
  onModelGenerated: (payload: Ai3dGeneratedPayload) => void;
  initialMultiViews?: MultiViewSprites | null;
}

function rgbaToDataUrl(data: Uint8ClampedArray, width: number, height: number): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return c.toDataURL('image/png');
}

function sourceToPngBase64(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: { matteHex?: string; minDimension?: number; maxDimension?: number },
): string {
  const minDim = options.minDimension ?? 512;
  const maxDim = options.maxDimension ?? 1024;
  const curMax = Math.max(width, height);
  let targetW = width;
  let targetH = height;

  if (curMax < minDim) {
    const up = Math.ceil(minDim / Math.max(1, curMax));
    targetW = width * up;
    targetH = height * up;
  } else if (curMax > maxDim) {
    const down = maxDim / curMax;
    targetW = Math.max(1, Math.round(width * down));
    targetH = Math.max(1, Math.round(height * down));
  }

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return '';
  srcCtx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return '';

  if (options.matteHex) {
    outCtx.fillStyle = options.matteHex;
    outCtx.fillRect(0, 0, targetW, targetH);
  }
  outCtx.imageSmoothingEnabled = curMax >= minDim;
  outCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
  return outCanvas.toDataURL('image/png').split(',')[1] ?? '';
}

export const Ai3dImportModal: React.FC<Ai3dImportModalProps> = ({
  open,
  onClose,
  onModelGenerated,
  initialMultiViews,
}) => {
  const {
    project,
    activeFrameIndex,
    showToast,
    activeAiConfig,
    activeAi3dConfig,
    openAiSettingsModal,
  } = useProjectStore();

  const [engineTab, setEngineTab] = useState<'api_glb' | 'multiview'>('api_glb');
  const [sourcePixels, setSourcePixels] = useState<{
    data: Uint8ClampedArray;
    width: number;
    height: number;
    name: string;
    isPixelSprite: boolean;
  } | null>(null);

  const [custom3dPrompt, setCustom3dPrompt] = useState('');
  const [multiViewMode, setMultiViewMode] = useState<'separate_hd' | 'grid_3x2'>('separate_hd');
  const [useRefAsFront, setUseRefAsFront] = useState(false);
  const [sculptRes, setSculptRes] = useState<48 | 64 | 96 | 128>(96);
  const [surfaceMode, setSurfaceMode] = useState<SculptSurfaceMode>('smooth');
  const [carveMode, setCarveMode] = useState<SculptCarveMode>('balanced');
  const [symmetryMode, setSymmetryMode] = useState<SculptSymmetryMode>('none');
  const [protrusionCarve, setProtrusionCarve] = useState(70);
  const [colorLock, setColorLock] = useState(true);
  const [notes, setNotes] = useState('');
  const [multiViews, setMultiViews] = useState<MultiViewSprites | null>(null);
  const [replacingAngle, setReplacingAngle] = useState<MultiViewKey>('front');

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Ai3dProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const imgInputRef = useRef<HTMLInputElement>(null);
  const glbInputRef = useRef<HTMLInputElement>(null);
  const replaceViewInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const multiViewCancelRef = useRef(false);

  const loadCurrentCanvasSprite = useCallback(() => {
    const frame = project.frames[activeFrameIndex] ?? project.frames[0];
    if (!frame) return;
    const pixels = compositeLayers(frame.layers, project.width, project.height);
    setSourcePixels({
      data: pixels,
      width: project.width,
      height: project.height,
      name: `${project.name || 'sprite'}_frame${activeFrameIndex + 1}`,
      isPixelSprite: true,
    });
    setMultiViews(null);
    setErrorMsg(null);
  }, [project, activeFrameIndex]);

  useEffect(() => {
    if (open && !sourcePixels) {
      loadCurrentCanvasSprite();
    }
    if (open && initialMultiViews) {
      setMultiViews(initialMultiViews);
      setEngineTab('multiview');
    }
  }, [open, sourcePixels, initialMultiViews, loadCurrentCanvasSprite]);

  // Clipboard paste support while modal is open
  useEffect(() => {
    if (!open) return;
    const onPaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            try {
              const imgData = await loadImageDataFromSource(file, 1024);
              setSourcePixels({
                data: imgData.data,
                width: imgData.width,
                height: imgData.height,
                name: file.name.replace(/\.[^.]+$/, '') || 'pasted_image',
                isPixelSprite: Math.max(imgData.width, imgData.height) <= 128,
              });
              setMultiViews(null);
              setErrorMsg(null);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : '读取剪贴板图片失败');
            }
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open]);

  // Abort ongoing polling on close/unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sourcePreviewUrl = useMemo(() => {
    if (!sourcePixels) return '';
    return rgbaToDataUrl(sourcePixels.data, sourcePixels.width, sourcePixels.height);
  }, [sourcePixels]);

  const viewThumbUrls = useMemo(() => {
    if (!multiViews) return null;
    return {
      front: rgbaToDataUrl(multiViews.front, multiViews.size, multiViews.size),
      right: rgbaToDataUrl(multiViews.right, multiViews.size, multiViews.size),
      back: rgbaToDataUrl(multiViews.back, multiViews.size, multiViews.size),
      left: rgbaToDataUrl(multiViews.left, multiViews.size, multiViews.size),
      top: multiViews.top ? rgbaToDataUrl(multiViews.top, multiViews.size, multiViews.size) : undefined,
      bottom: multiViews.bottom
        ? rgbaToDataUrl(multiViews.bottom, multiViews.size, multiViews.size)
        : undefined,
      frontDepth: multiViews.frontDepth
        ? rgbaToDataUrl(multiViews.frontDepth, multiViews.size, multiViews.size)
        : undefined,
    };
  }, [multiViews]);

  if (!open) return null;

  const handleSelectImageFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    try {
      const imgData = await loadImageDataFromSource(file, 1024);
      setSourcePixels({
        data: imgData.data,
        width: imgData.width,
        height: imgData.height,
        name: file.name.replace(/\.[^.]+$/, '') || 'uploaded_image',
        isPixelSprite: Math.max(imgData.width, imgData.height) <= 128,
      });
      setMultiViews(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取图片失败');
    }
  };

  const handleDirectGlbUpload = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setBusy(true);
    setProgress({ stage: '正在解析本地 GLB / GLTF 模型...', percent: 60 });
    try {
      const buf = await file.arrayBuffer();
      const rawScene = await parseGlbArrayBuffer(buf);
      const normalized = normalizeLoadedGlbGroup(rawScene, 2.0);
      onModelGenerated({
        kind: 'glb',
        name: file.name.replace(/\.(glb|gltf)$/i, '') || 'local_model',
        glbGroup: normalized,
      });
      showToast('已导入本地三维模型，可在右侧一键转为 HD-2D 像素/体素风格');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '解析 GLB/GLTF 模型失败');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleRunApi3d = async () => {
    if (!sourcePixels) {
      setErrorMsg('请先上传 2D 图片或点击「使用当前 2D 画布角色」');
      return;
    }
    if (activeAi3dConfig.provider !== 'custom' && !activeAi3dConfig.apiKey.trim()) {
      openAiSettingsModal('3d');
      setErrorMsg('请先在统一 AI 服务中心配置 3D 生成接口的 API Key');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const pngBase64 = sourcePixels.isPixelSprite
        ? bufferToPngBase64(sourcePixels.data, sourcePixels.width, sourcePixels.height, {
            matteHex: '#ffffff',
            minDimension: 512,
          })
        : sourceToPngBase64(sourcePixels.data, sourcePixels.width, sourcePixels.height, {
            minDimension: 512,
            maxDimension: 1024,
          });

      const glbBuffer = await generateAi3dGlb(
        { ...activeAi3dConfig, prompt: custom3dPrompt },
        pngBase64,
        (p) => setProgress(p),
        ac.signal,
      );

      setProgress({ stage: '正在载入 Three.js 场景并标准化尺寸...', percent: 98 });
      const rawScene = await parseGlbArrayBuffer(glbBuffer);
      const normalized = normalizeLoadedGlbGroup(rawScene, 2.0);

      onModelGenerated({
        kind: 'glb',
        name: sourcePixels.name,
        glbGroup: normalized,
      });
      showToast('AI 图生 3D 模型生成完成！支持切换 HD-2D 像素化/体素化与导出');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 生成 3D 模型失败');
    } finally {
      abortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  const handleSculptViews = (views: MultiViewSprites, labelSuffix: string) => {
    const carved = buildVisualHullVoxelGeometry(views, {
      resolution: sculptRes,
      carveMode,
      surfaceMode,
      symmetryMode,
      protrusionCarveStrength: protrusionCarve / 100,
    });
    if (carved.voxelCount === 0) {
      throw new Error('未能从视图中雕刻出有效三维网格，请检查图片背景或切换为「智能精准」策略');
    }
    onModelGenerated({
      kind: 'voxel',
      name: `${sourcePixels?.name || 'sprite'}_${labelSuffix}`,
      voxelGeometry: carved.geometry,
      voxelStats: {
        voxelCount: carved.voxelCount,
        triangleCount: carved.triangleCount,
        gridLabel:
          surfaceMode === 'smooth'
            ? `${carved.resolution}³ 平滑网格`
            : `${carved.resolution}³ 精准体素`,
      },
      multiViews: views,
    });
  };

  const handleRunMultiViewAi = async () => {
    if (!sourcePixels) {
      setErrorMsg('请先上传 2D 图片或点击「使用当前 2D 画布角色」');
      return;
    }
    if (requiresImageApiKey(activeAiConfig.provider) && !activeAiConfig.apiKey.trim()) {
      openAiSettingsModal('image');
      setErrorMsg('请先在统一 AI 服务中心配置图像 AI 的 API Key');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    multiViewCancelRef.current = false;
    const viewRes = 256;
    const transparentViews =
      activeAiConfig.provider === 'volcengine' && isSeedream55Model(activeAiConfig.model);

    try {
      const paletteHints = extractDiverseReferencePalette(sourcePixels.data, 12);
      const refBase64 = sourceToPngBase64(
        sourcePixels.data,
        sourcePixels.width,
        sourcePixels.height,
        { matteHex: '#ffffff', minDimension: 768, maxDimension: 1536 },
      );

      let views: MultiViewSprites;

      if (multiViewMode === 'separate_hd') {
        const totalSteps = 6;
        const fetchRawAngle = async (
          angle: 'front' | 'right' | 'back' | 'left' | 'top' | 'bottom',
          label: string,
          pct: number,
          anchorFrontBase64?: string,
        ): Promise<RawViewInput> => {
          if (multiViewCancelRef.current) throw new Error('已取消多视角生成');
          setProgress({ stage: label, percent: pct });
          const hasAnchor = Boolean(anchorFrontBase64 && angle !== 'front');
          const p = buildSingleOrthographicViewPrompt(
            angle,
            notes,
            paletteHints,
            hasAnchor,
            transparentViews,
          );
          const refs = hasAnchor && anchorFrontBase64 ? [refBase64, anchorFrontBase64] : refBase64;
          const url = await generateAiImage(activeAiConfig, p, refs);
          if (multiViewCancelRef.current) throw new Error('已取消多视角生成');
          const img = await loadImageDataFromSource(url, 1536);
          return { data: img.data, width: img.width, height: img.height };
        };

        const rawFront: RawViewInput = useRefAsFront
          ? { data: sourcePixels.data, width: sourcePixels.width, height: sourcePixels.height }
          : await fetchRawAngle('front', `1/${totalSteps} 正在转正并生成纯平正视图...`, 16);

        const frontAnchorBase64 = useRefAsFront
          ? undefined
          : sourceToPngBase64(rawFront.data, rawFront.width, rawFront.height, {
              matteHex: '#ffffff',
              minDimension: 768,
              maxDimension: 1280,
            });

        const rawRight = await fetchRawAngle(
          'right',
          `2/${totalSteps} 正在锚定正面结构生成右侧视图...`,
          30,
          frontAnchorBase64,
        );
        const rawBack = await fetchRawAngle(
          'back',
          `3/${totalSteps} 正在锚定正面结构生成背面视图...`,
          45,
          frontAnchorBase64,
        );
        const rawLeft = await fetchRawAngle(
          'left',
          `4/${totalSteps} 正在锚定正面结构生成左侧视图...`,
          60,
          frontAnchorBase64,
        );
        const rawTop = await fetchRawAngle(
          'top',
          `5/${totalSteps} 正在生成 90° 俯视图 (精确锁定屋顶/轮廓)...`,
          72,
          frontAnchorBase64,
        );
        const rawBottom = await fetchRawAngle(
          'bottom',
          `6/${totalSteps} 正在生成 90° 仰视图 (锁定底面轮廓)...`,
          84,
          frontAnchorBase64,
        );
        const planOptions = {
          removeBg: true,
          bgTolerance: 28,
          referencePixels: sourcePixels.data,
          colorLockStrength: colorLock ? 0.85 : 0,
        };

        setProgress({ stage: '正在锁定各视角等高比例与地面基线...', percent: 89 });
        views = alignFourViewsUniformHeight(
          {
            front: rawFront,
            right: rawRight,
            back: rawBack,
            left: rawLeft,
          },
          viewRes,
          planOptions,
        );
        views = {
          ...views,
          top: normalizeSingleViewToSquare(rawTop, viewRes, planOptions),
          bottom: normalizeSingleViewToSquare(rawBottom, viewRes, planOptions),
        };
      } else {
        setProgress({ stage: '正在 AI 生成高清 3×2 六宫格视图...', percent: 30 });
        const prompt = buildOrthographicMultiViewPrompt(notes, paletteHints, '3x2', transparentViews);
        const sheetSrc = await generateAiImage(activeAiConfig, prompt, refBase64);
        if (multiViewCancelRef.current) throw new Error('已取消六视图生成');

        setProgress({ stage: '正在高分辨率切分 3×2 六视图并锁色...', percent: 72 });
        const sheetImg = await loadImageDataFromSource(sheetSrc, 2048);
        views = sliceOrthographicViews(
          { data: sheetImg.data, width: sheetImg.width, height: sheetImg.height },
          {
            targetSize: viewRes,
            layout: '3x2',
            referencePixels: sourcePixels.data,
            referenceWidth: sourcePixels.width,
            referenceHeight: sourcePixels.height,
            useReferenceAsFront: useRefAsFront,
            colorLockStrength: colorLock ? 1 : 0,
          },
        );
      }

      setMultiViews(views);
      setProgress({
        stage: `正在执行 ${sculptRes}³ 高清 3D 体素雕刻...`,
        percent: 92,
      });
      handleSculptViews(views, 'ai_multiview_hd');
      showToast(`高清六视图 (${viewRes}px) 与 ${sculptRes}³ 体素雕刻完成！`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 多视角雕刻失败');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleRunOfflineSculpt = () => {
    if (!sourcePixels) {
      setErrorMsg('请先上传 2D 图片或使用当前 2D 画布角色');
      return;
    }
    setErrorMsg(null);
    try {
      const views = synthesizeFallbackFourViews(
        sourcePixels.data,
        sourcePixels.width,
        sourcePixels.height,
        256,
      );
      setMultiViews(views);
      handleSculptViews(views, 'hull_preview');
      showToast(`已生成 360° ${sculptRes}³ 四视角轮廓体素模型（免 API 离线雕刻）`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '离线雕刻失败');
    }
  };

  const handleReplaceSingleView = async (file: File | undefined) => {
    if (!file || !multiViews) return;
    try {
      const img = await loadImageDataFromSource(file, 1536);
      const s = multiViews.size;
      if (replacingAngle === 'frontDepth') {
        const normDepth = normalizeFrontDepthToFrontMask(
          { data: img.data, width: img.width, height: img.height },
          multiViews.front,
          s,
        );
        setMultiViews({ ...multiViews, frontDepth: normDepth });
        showToast(`已替换正面深度图 (${s}×${s})，点击「重新雕刻」立即生效`);
        return;
      }
      if (replacingAngle === 'top' || replacingAngle === 'bottom') {
        const normPlan = normalizeSingleViewToSquare(
          { data: img.data, width: img.width, height: img.height },
          s,
          {
            removeBg: true,
            referencePixels: multiViews.front,
            colorLockStrength: colorLock ? 0.7 : 0,
          },
        );
        setMultiViews({ ...multiViews, [replacingAngle]: normPlan });
        showToast(
          `已替换「${replacingAngle === 'top' ? '顶视' : '仰视'}」视角图片 (${s}×${s})`,
        );
        return;
      }
      const rawMap: Record<'front' | 'right' | 'back' | 'left', RawViewInput> = {
        front: { data: multiViews.front, width: s, height: s },
        right: { data: multiViews.right, width: s, height: s },
        back: { data: multiViews.back, width: s, height: s },
        left: { data: multiViews.left, width: s, height: s },
      };
      rawMap[replacingAngle] = { data: img.data, width: img.width, height: img.height };
      const realigned = alignFourViewsUniformHeight(rawMap, s, {
        removeBg: true,
        referencePixels: multiViews.front,
        colorLockStrength: colorLock ? 0.7 : 0,
      });
      setMultiViews({
        ...realigned,
        top: multiViews.top,
        bottom: multiViews.bottom,
        frontDepth: multiViews.frontDepth,
      });
      showToast(`已替换「${replacingAngle}」视角并自动等高对齐 (${s}×${s})`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '替换单视角图片失败');
    }
  };

  const handleGenerateFrontDepth = async () => {
    if (!multiViews) return;
    if (requiresImageApiKey(activeAiConfig.provider) && !activeAiConfig.apiKey.trim()) {
      openAiSettingsModal('image');
      setErrorMsg('请先在统一 AI 服务中心配置图像 AI 的 API Key');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    setProgress({ stage: '正在生成正面灰阶深度图 (精确定位灯笼/台阶前后关系)...', percent: 45 });

    try {
      const frontBase64 = sourceToPngBase64(
        multiViews.front,
        multiViews.size,
        multiViews.size,
        { matteHex: '#ffffff', minDimension: 768, maxDimension: 1280 },
      );
      const url = await generateAiImage(
        activeAiConfig,
        buildFrontDepthMapPrompt(notes),
        frontBase64,
      );
      setProgress({ stage: '正在把深度图 1:1 映射到正面轮廓...', percent: 85 });
      const depthImg = await loadImageDataFromSource(url, 1536);
      const normDepth = normalizeFrontDepthToFrontMask(
        { data: depthImg.data, width: depthImg.width, height: depthImg.height },
        multiViews.front,
        multiViews.size,
      );
      setMultiViews({ ...multiViews, frontDepth: normDepth });
      showToast('已生成正面深度图！点击「重新雕刻」即可只凸起灯笼与局部前景');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成正面深度图失败');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleExportMultiViewsPng = () => {
    if (!multiViews) return;
    const s = multiViews.size;
    const canvas = document.createElement('canvas');
    canvas.width = s * 3;
    canvas.height = s * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cells: Array<{ buf?: Uint8ClampedArray; col: number; row: number }> = [
      { buf: multiViews.front, col: 0, row: 0 },
      { buf: multiViews.right, col: 1, row: 0 },
      { buf: multiViews.back, col: 2, row: 0 },
      { buf: multiViews.left, col: 0, row: 1 },
      { buf: multiViews.top, col: 1, row: 1 },
      { buf: multiViews.bottom, col: 2, row: 1 },
    ];
    for (const { buf, col, row } of cells) {
      if (!buf) continue;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf), s, s), col * s, row * s);
    }
    canvas.toBlob((blob) => {
      if (!blob) return;
      triggerFileDownload(
        blob,
        `${sourcePixels?.name || 'character'}_6views_${s * 3}x${s * 2}.png`,
      );
      showToast('已导出 3×2 高清六视图 PNG');
    }, 'image/png');
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="modal-card"
        style={{ width: 'min(920px, 96vw)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Box size={17} color="#38bdf8" />
            <span>导入 2D 图片 → AI 生成三维模型 (双引擎工作台)</span>
          </div>
          <button
            className="btn-surface"
            onClick={() => !busy && onClose()}
            disabled={busy}
            title="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '300px 1fr',
              gap: 14,
              alignItems: 'start',
            }}
          >
            {/* Left column: 2D Image Input & Preview */}
            <div className="panel-section">
              <div className="section-title">
                <span>1. 二维源图输入</span>
                {sourcePixels && (
                  <span className="mono">
                    {sourcePixels.width}×{sourcePixels.height}
                  </span>
                )}
              </div>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f && f.type.startsWith('image/')) {
                    void handleSelectImageFile(f);
                  }
                }}
                style={{
                  height: 220,
                  borderRadius: 8,
                  border: '1px dashed var(--border-strong)',
                  background:
                    'repeating-conic-gradient(#1b202c 0% 25%, #141822 0% 50%) 50% / 16px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  position: 'relative',
                }}
              >
                {sourcePreviewUrl ? (
                  <img
                    src={sourcePreviewUrl}
                    alt="源图预览"
                    style={{
                      maxWidth: '92%',
                      maxHeight: '92%',
                      objectFit: 'contain',
                      imageRendering: sourcePixels?.isPixelSprite ? 'pixelated' : 'auto',
                    }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                    <ImagePlus size={28} style={{ marginBottom: 6 }} />
                    <div>拖拽图片到此处 / Ctrl+V 粘贴</div>
                  </div>
                )}
              </div>

              <div className="form-grid-2">
                <button
                  className="btn-surface"
                  onClick={() => imgInputRef.current?.click()}
                  disabled={busy}
                >
                  <Upload size={13} />
                  <span>上传本地图片</span>
                </button>
                <button
                  className="btn-surface"
                  onClick={loadCurrentCanvasSprite}
                  disabled={busy}
                  title="读取当前 2D 画布的合成图像"
                >
                  <Layers size={13} />
                  <span>当前画布角色</span>
                </button>
              </div>
              <input
                ref={imgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleSelectImageFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              <div className="divider-v" style={{ width: '100%', height: 1, margin: '2px 0' }} />

              <button
                className="btn-surface"
                onClick={() => glbInputRef.current?.click()}
                disabled={busy}
                style={{ width: '100%' }}
              >
                <FolderOpen size={13} />
                <span>直接导入本地 .GLB / .GLTF 转 HD-2D</span>
              </button>
              <input
                ref={glbInputRef}
                type="file"
                accept=".glb,.gltf"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleDirectGlbUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Right column: Dual Engine Workbench */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="workspace-switch" style={{ width: '100%', padding: 3 }}>
                <button
                  type="button"
                  className={`workspace-switch-btn ${engineTab === 'api_glb' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                  onClick={() => setEngineTab('api_glb')}
                >
                  <Cpu size={14} />
                  <span>引擎 A：专业图生 3D API (Tripo3D / Meshy / 本地)</span>
                </button>
                <button
                  type="button"
                  className={`workspace-switch-btn ${engineTab === 'multiview' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                  onClick={() => setEngineTab('multiview')}
                >
                  <Sparkles size={14} />
                  <span>引擎 B：AI 六视图 + 360° 体素雕刻</span>
                </button>
              </div>

              {engineTab === 'api_glb' ? (
                <div className="panel-section">
                  <div className="section-title">
                    <span>专业单图生真 3D 网格 (.GLB)</span>
                    <button
                      type="button"
                      className="btn-surface"
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={() => openAiSettingsModal('3d')}
                    >
                      <Cpu size={11} />
                      <span>配置 3D AI 服务</span>
                    </button>
                  </div>

                  <div
                    style={{
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      padding: '8px 10px',
                      fontSize: 11,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>
                        当前 3D 服务:{' '}
                        {activeAi3dConfig.provider === 'tripo'
                          ? 'Tripo3D API v2'
                          : activeAi3dConfig.provider === 'meshy'
                            ? 'Meshy Image-to-3D'
                            : '自定义 / 本地 3D 接口'}
                      </span>
                      <span
                        style={{
                          color:
                            activeAi3dConfig.provider === 'custom' || activeAi3dConfig.apiKey.trim()
                              ? '#34d399'
                              : '#fbbf24',
                        }}
                      >
                        {activeAi3dConfig.provider === 'custom'
                          ? activeAi3dConfig.baseUrl.trim()
                            ? '已配置地址'
                            : '未填地址'
                          : activeAi3dConfig.apiKey.trim()
                            ? 'Key 已配置'
                            : '未填 Key'}
                      </span>
                    </div>
                    <div className="mono" style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                      请求地址: {resolveAi3dBaseUrl(activeAi3dConfig) || '(未设置)'}
                    </div>
                  </div>

                  {activeAi3dConfig.provider === 'custom' && (
                    <label className="field-label">
                      <span>附加提示词 (传给自定义接口)</span>
                      <input
                        type="text"
                        value={custom3dPrompt}
                        onChange={(e) => setCustom3dPrompt(e.target.value)}
                        placeholder="chibi game character, clean topology, vibrant palette"
                      />
                    </label>
                  )}

                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <button
                      className="btn-primary"
                      style={{ flex: 1 }}
                      onClick={handleRunApi3d}
                      disabled={busy || !sourcePixels}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}
                      <span>{busy ? '正在 AI 建模中...' : '开始 AI 生成真 3D 模型 (.GLB)'}</span>
                    </button>
                    {busy && (
                      <button
                        className="btn-surface"
                        onClick={() => abortRef.current?.abort()}
                      >
                        取消
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="panel-section">
                  <div className="section-title">
                    <span>AI 六视图生成 + 360° 体素雕刻</span>
                    <button
                      type="button"
                      className="btn-surface"
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={() => openAiSettingsModal('image')}
                    >
                      <Cpu size={11} />
                      <span>配置图像 AI 服务</span>
                    </button>
                  </div>

                  <div
                    style={{
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      padding: '8px 10px',
                      fontSize: 11,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>
                        当前图像 AI: {getImageProviderLabel(activeAiConfig.provider)} (
                        {activeAiConfig.model})
                      </span>
                      <span
                        style={{
                          color:
                            !requiresImageApiKey(activeAiConfig.provider) ||
                            activeAiConfig.apiKey.trim()
                              ? '#34d399'
                              : '#fbbf24',
                        }}
                      >
                        {!requiresImageApiKey(activeAiConfig.provider) ||
                        activeAiConfig.apiKey.trim()
                          ? '已就绪'
                          : '未填 Key'}
                      </span>
                    </div>
                    <div
                      className="mono"
                      style={{ color: 'var(--text-muted)', fontSize: 10, wordBreak: 'break-all' }}
                    >
                      {resolveAiImageRequestUrl(activeAiConfig, true, true)}
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <label className="field-label">
                      <span>六视图生成清晰度模式</span>
                      <select
                        value={multiViewMode}
                        onChange={(e) =>
                          setMultiViewMode(e.target.value as 'separate_hd' | 'grid_3x2')
                        }
                      >
                        <option value="separate_hd">逐视角独立正交重绘 (256px · 最精准 · 推荐)</option>
                        <option value="grid_3x2">单次 3×2 六宫格高清 (1次AI · 省额度)</option>
                      </select>
                    </label>
                    <label className="field-label">
                      <span>3D 体素雕刻精度</span>
                      <select
                        value={sculptRes}
                        onChange={(e) =>
                          setSculptRes(Number(e.target.value) as 48 | 64 | 96 | 128)
                        }
                      >
                        <option value={48}>48³ 复古块状</option>
                        <option value={64}>64³ 均衡体素</option>
                        <option value={96}>96³ 高清细节 (推荐)</option>
                        <option value={128}>128³ 超精细雕像级</option>
                      </select>
                    </label>
                  </div>

                  <label className="field-label">
                    <span>主体结构补充描述 (可选)</span>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="如: 绿色斗篷游侠，背着箭袋手持提灯"
                    />
                  </label>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: 6,
                    }}
                  >
                    <label className="field-label">
                      <span>表面重建形式</span>
                      <select
                        value={surfaceMode}
                        onChange={(e) => setSurfaceMode(e.target.value as SculptSurfaceMode)}
                      >
                        <option value="smooth">平滑高精度网格 (去锯齿)</option>
                        <option value="voxel">锐利 HD-2D 体素方块</option>
                      </select>
                    </label>
                    <label className="field-label">
                      <span>交集雕刻策略</span>
                      <select
                        value={carveMode}
                        onChange={(e) => setCarveMode(e.target.value as SculptCarveMode)}
                      >
                        <option value="balanced">智能精准 (防中线重影)</option>
                        <option value="strict_hull">严格交集 (建筑最锐利)</option>
                        <option value="asymmetric">非对称保形 (手持道具)</option>
                      </select>
                    </label>
                    <label className="field-label">
                      <span>对称精修增强</span>
                      <select
                        value={symmetryMode}
                        onChange={(e) => setSymmetryMode(e.target.value as SculptSymmetryMode)}
                      >
                        <option value="none">关闭 (保持原样)</option>
                        <option value="left_right">左右镜像对称</option>
                        <option value="four_way">建筑四向对称</option>
                      </select>
                    </label>
                  </div>

                  <div className="form-grid-2">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                      <input
                        type="checkbox"
                        checked={useRefAsFront}
                        onChange={(e) => setUseRefAsFront(e.target.checked)}
                      />
                      <span>正面直用原图 (仅纯正视图勾选)</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                      <input
                        type="checkbox"
                        checked={colorLock}
                        onChange={(e) => setColorLock(e.target.checked)}
                      />
                      <span>CIELAB 原图锁色防偏色</span>
                    </label>
                  </div>

                  <label className="field-label">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>局部突出防连带削切 (只凸起灯笼/台阶，平墙自动退回)</span>
                      <span className="mono">{protrusionCarve}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={protrusionCarve}
                      onChange={(e) => setProtrusionCarve(Number(e.target.value))}
                      title="利用多视角色差与垂直墙面连续性，自动削掉灯笼/台阶同行两侧多余突出的平墙"
                    />
                  </label>

                  <div className="form-grid-2" style={{ marginTop: 4 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn-magic"
                        style={{ flex: 1 }}
                        onClick={handleRunMultiViewAi}
                        disabled={busy || !sourcePixels}
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                        <span>{busy ? '生成雕刻中...' : 'AI 生成高清六视图并雕刻'}</span>
                      </button>
                      {busy && (
                        <button
                          className="btn-surface"
                          onClick={() => {
                            multiViewCancelRef.current = true;
                          }}
                        >
                          取消
                        </button>
                      )}
                    </div>
                    <button
                      className="btn-surface"
                      onClick={handleRunOfflineSculpt}
                      disabled={busy || !sourcePixels}
                      title="无需 API Key，基于原图轮廓离线推算四视图并体素雕刻预览"
                    >
                      <Box size={14} />
                      <span>离线四视角快速雕刻 (免API)</span>
                    </button>
                  </div>

                  {viewThumbUrls && multiViews && (
                    <div style={{ marginTop: 4 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          fontSize: 11,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                        }}
                      >
                        <span>
                          六视图 ({multiViews.size}×{multiViews.size} · 点击任意视角可单图替换)
                        </span>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn-surface"
                            style={{ padding: '2px 7px', fontSize: 10.5 }}
                            disabled={busy}
                            onClick={() => void handleGenerateFrontDepth()}
                            title="1次AI调用生成正面深度图，连同色门廊/木台阶也能精准区分凸起"
                          >
                            <Sparkles size={11} />
                            <span>{multiViews.frontDepth ? '重绘深度图' : 'AI 深度图修型'}</span>
                          </button>
                          <button
                            className="btn-surface"
                            style={{ padding: '2px 7px', fontSize: 10.5 }}
                            onClick={handleExportMultiViewsPng}
                          >
                            <Download size={11} />
                            <span>导出六视图</span>
                          </button>
                          <button
                            className="btn-primary"
                            style={{ padding: '2px 8px', fontSize: 10.5 }}
                            onClick={() => {
                              handleSculptViews(multiViews, 'resculpt');
                              onClose();
                            }}
                          >
                            按 {sculptRes}³ 重新雕刻
                          </button>
                        </div>
                      </div>
                      <div
                        className="ai3d-views-grid"
                        style={{
                          gridTemplateColumns: `repeat(${4 + (viewThumbUrls.top ? 1 : 0) + (viewThumbUrls.bottom ? 1 : 0) + (viewThumbUrls.frontDepth ? 1 : 0)}, 1fr)`,
                        }}
                      >
                        {(
                          [
                            ['front', '正面', viewThumbUrls.front],
                            ['right', '右侧', viewThumbUrls.right],
                            ['back', '背面', viewThumbUrls.back],
                            ['left', '左侧', viewThumbUrls.left],
                            ...(viewThumbUrls.top
                              ? ([['top', '顶视', viewThumbUrls.top]] as Array<
                                  [MultiViewKey, string, string]
                                >)
                              : []),
                            ...(viewThumbUrls.bottom
                              ? ([['bottom', '仰视', viewThumbUrls.bottom]] as Array<
                                  [MultiViewKey, string, string]
                                >)
                              : []),
                            ...(viewThumbUrls.frontDepth
                              ? ([['frontDepth', '深度', viewThumbUrls.frontDepth]] as Array<
                                  [MultiViewKey, string, string]
                                >)
                              : []),
                          ] as Array<[MultiViewKey, string, string]>
                        ).map(([angleKey, lbl, url]) => (
                          <button
                            key={angleKey}
                            type="button"
                            className="ai3d-view-cell"
                            style={{ cursor: 'pointer' }}
                            title={`点击从本地替换「${lbl}」视角图片`}
                            onClick={() => {
                              setReplacingAngle(angleKey);
                              replaceViewInputRef.current?.click();
                            }}
                          >
                            <img src={url} alt={lbl} />
                            <span>{lbl}</span>
                          </button>
                        ))}
                      </div>
                      <input
                        ref={replaceViewInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          void handleReplaceSingleView(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {progress && (
                <div className="panel-section" style={{ gap: 6 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    <span>{progress.stage}</span>
                    <span className="mono">{progress.percent}%</span>
                  </div>
                  <div className="ai3d-progress-bar">
                    <div
                      className="ai3d-progress-fill"
                      style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid rgba(239, 68, 68, 0.45)',
                    color: '#fca5a5',
                    fontSize: 11.5,
                    lineHeight: 1.45,
                  }}
                >
                  {errorMsg}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
