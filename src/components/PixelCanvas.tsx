import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { analyzeSprite, renderPartOverlay } from '../engine/animationGenerator';
import {
  autoFitSkeleton,
  cloneSkeleton,
  getSkeletonBonePairs,
  JOINT_LABELS,
} from '../engine/skeletalSkinning';
import {
  applyDitherBrush,
  applyShadeBrush,
  blitSelection,
  bresenhamPoints,
  clearSelection,
  drawEllipse,
  drawLine,
  drawRect,
  extractSelection,
  filterPixelPerfect,
  floodFill,
  getSymmetryPoints,
  stampBrush,
} from '../engine/drawingTools';
import {
  blendPixel,
  cloneBuffer,
  compositeLayers,
  createBuffer,
  getPixel,
  hexToRgba,
  rgbaToHex,
  shiftBuffer,
} from '../engine/pixelBuffer';
import { useProjectStore } from '../store/useProjectStore';
import type { Layer } from '../types/project';

export const PixelCanvas: React.FC = () => {
  const {
    project,
    activeFrameIndex,
    activeLayerIndex,
    activeTool,
    primaryColor,
    secondaryColor,
    brushSize,
    pixelPerfect,
    symmetry,
    filledShape,
    contiguousFill,
    shadeMode,
    onionSkin,
    showGrid,
    showPartOverlay,
    showSkeleton,
    updateActiveFrameSkeleton,
    zoom,
    setZoom,
    setPrimaryColor,
    setSecondaryColor,
    commitLayerPixels,
    selection,
    setSelection,
    showToast,
  } = useProjectStore();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverPos, setHoverPos] = useState<[number, number] | null>(null);
  const [panOffset, setPanOffset] = useState<[number, number]>([0, 0]);

  // Mutable working state during pointer drag for zero-lag 60fps painting
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const panStartRef = useRef<[number, number]>([0, 0]);
  const panOriginRef = useRef<[number, number]>([0, 0]);
  const strokeButtonRef = useRef<number>(0);
  const startPxRef = useRef<[number, number]>([0, 0]);
  const lastPxRef = useRef<[number, number]>([0, 0]);
  const strokePtsRef = useRef<Array<[number, number]>>([]);
  const basePixelsRef = useRef<Uint8ClampedArray | null>(null);
  const workingPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const shadeVisitedRef = useRef<Set<number>>(new Set());
  const draggingSelectionRef = useRef(false);
  const selDragOffsetRef = useRef<[number, number]>([0, 0]);
  const draggingJointRef = useRef<string | null>(null);
  const [hoveredJointKey, setHoveredJointKey] = useState<string | null>(null);
  const [previewTick, setPreviewTick] = useState(0);

  const activeFrame = project.frames[activeFrameIndex] ?? project.frames[0];
  const activeLayer = activeFrame?.layers[activeLayerIndex] ?? activeFrame?.layers[0];

  const activeSkeleton = useMemo(() => {
    if (!showSkeleton || !activeFrame) return null;
    if (activeFrame.skeleton) return activeFrame.skeleton;
    const comp = compositeLayers(activeFrame.layers, project.width, project.height);
    return autoFitSkeleton(comp, project.width, project.height, 'auto', activeFrame.rigPartMap);
  }, [showSkeleton, activeFrame, project.width, project.height]);

  const getPixelCoords = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const canvas = canvasRef.current;
      if (!canvas) return [0, 0];
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor(((clientX - rect.left) / rect.width) * project.width);
      const y = Math.floor(((clientY - rect.top) / rect.height) * project.height);
      return [
        Math.max(0, Math.min(project.width - 1, x)),
        Math.max(0, Math.min(project.height - 1, y)),
      ];
    },
    [project.width, project.height],
  );

  // Render canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeFrame) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = project.width;
    const h = project.height;
    const displayW = Math.max(1, Math.round(w * zoom));
    const displayH = Math.max(1, Math.round(h * zoom));
    if (canvas.width !== displayW || canvas.height !== displayH) {
      canvas.width = displayW;
      canvas.height = displayH;
    }

    ctx.clearRect(0, 0, displayW, displayH);
    ctx.imageSmoothingEnabled = false;

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const offCtx = off.getContext('2d')!;

    const drawBufferScaled = (buf: Uint8ClampedArray, alpha = 1) => {
      offCtx.putImageData(new ImageData(new Uint8ClampedArray(buf), w, h), 0, 0);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, 0, 0, displayW, displayH);
      ctx.restore();
    };

    // 1. Onion skinning
    if (onionSkin.enabled) {
      for (let d = 1; d <= onionSkin.prevCount; d++) {
        const fi = activeFrameIndex - d;
        if (fi >= 0) {
          const f = project.frames[fi];
          const comp = compositeWithTint(f.layers, w, h, [56, 189, 248]);
          drawBufferScaled(comp, onionSkin.opacity / d);
        }
      }
      for (let d = 1; d <= onionSkin.nextCount; d++) {
        const fi = activeFrameIndex + d;
        if (fi < project.frames.length) {
          const f = project.frames[fi];
          const comp = compositeWithTint(f.layers, w, h, [167, 139, 250]);
          drawBufferScaled(comp, onionSkin.opacity / d);
        }
      }
    }

    // 2. Active frame layers
    const composite = createBuffer(w, h);
    activeFrame.layers.forEach((layer, idx) => {
      if (!layer.visible || layer.opacity <= 0) return;
      const src =
        idx === activeLayerIndex && workingPixelsRef.current
          ? workingPixelsRef.current
          : layer.pixels;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          const effA = layer.opacity >= 0.999 ? a : Math.round(a * layer.opacity);
          if (effA === 0) continue;
          blendPixel(composite, w, h, x, y, [src[i], src[i + 1], src[i + 2], effA], layer.blendMode);
        }
      }
    });

    if (selection?.floatingPixels) {
      blitSelection(
        composite,
        w,
        h,
        selection.floatingPixels,
        selection.w,
        selection.h,
        selection.x,
        selection.y,
      );
    }

    drawBufferScaled(composite, 1);

    // 3. Optional part segmentation overlay
    if (showPartOverlay) {
      const analysis = analyzeSprite(composite, w, h, activeFrame.rigPartMap, 'auto');
      const overlay = renderPartOverlay(analysis.partMap, w, h);
      drawBufferScaled(overlay, 0.85);
    }

    // 4. Pixel grid
    if (showGrid && zoom >= 6) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < w; x++) {
        const gx = x * zoom + 0.5;
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, displayH);
      }
      for (let y = 1; y < h; y++) {
        const gy = y * zoom + 0.5;
        ctx.moveTo(0, gy);
        ctx.lineTo(displayW, gy);
      }
      ctx.stroke();
    }

    // 5. Symmetry axes
    if (symmetry !== 'none') {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      if (symmetry === 'horizontal' || symmetry === 'quad') {
        const mx = (w / 2) * zoom;
        ctx.beginPath();
        ctx.moveTo(mx, 0);
        ctx.lineTo(mx, displayH);
        ctx.stroke();
      }
      if (symmetry === 'vertical' || symmetry === 'quad') {
        const my = (h / 2) * zoom;
        ctx.beginPath();
        ctx.moveTo(0, my);
        ctx.lineTo(displayW, my);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 6. Selection outline
    if (selection) {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(
        selection.x * zoom + 0.5,
        selection.y * zoom + 0.5,
        selection.w * zoom - 1,
        selection.h * zoom - 1,
      );
      ctx.restore();
    }

    // 7. Interactive 2D skeleton overlay
    if (showSkeleton && activeSkeleton) {
      const bones = getSkeletonBonePairs(activeSkeleton);
      ctx.save();
      for (const bone of bones) {
        const x0 = (bone.start.x + 0.5) * zoom;
        const y0 = (bone.start.y + 0.5) * zoom;
        const x1 = (bone.end.x + 0.5) * zoom;
        const y1 = (bone.end.y + 0.5) * zoom;
        ctx.strokeStyle = 'rgba(10, 14, 24, 0.85)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        ctx.strokeStyle = bone.zLayer === 0 ? '#818cf8' : bone.zLayer === 2 ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      for (const [key, pt] of Object.entries(activeSkeleton.joints)) {
        const jx = (pt.x + 0.5) * zoom;
        const jy = (pt.y + 0.5) * zoom;
        const isHot = hoveredJointKey === key || draggingJointRef.current === key;
        ctx.beginPath();
        ctx.arc(jx, jy, isHot ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = isHot ? '#f59e0b' : '#38bdf8';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#090d16';
        ctx.stroke();

        if (isHot) {
          const label = JOINT_LABELS[key] ?? key;
          ctx.font = 'bold 11px sans-serif';
          const tw = ctx.measureText(label).width + 8;
          ctx.fillStyle = 'rgba(12, 16, 26, 0.9)';
          ctx.fillRect(jx + 8, jy - 10, tw, 18);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(label, jx + 12, jy + 3);
        }
      }
      ctx.restore();
    }

    // 8. Live hover brush cursor
    if (hoverPos && !hoveredJointKey && activeTool !== 'select' && activeTool !== 'move') {
      const pts = getSymmetryPoints(hoverPos[0], hoverPos[1], w, h, symmetry);
      ctx.save();
      ctx.strokeStyle =
        activeTool === 'eraser' ? 'rgba(244, 63, 94, 0.9)' : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1;
      const half = Math.floor((brushSize - 1) / 2);
      const sz = activeTool === 'fill' || activeTool === 'eyedropper' ? 1 : brushSize;
      for (const [px, py] of pts) {
        const bx = (px - (sz > 1 ? half : 0)) * zoom;
        const by = (py - (sz > 1 ? half : 0)) * zoom;
        ctx.strokeRect(
          bx + 0.5,
          by + 0.5,
          Math.max(1, sz * zoom - 1),
          Math.max(1, sz * zoom - 1),
        );
      }
      ctx.restore();
    }
  }, [
    project,
    activeFrame,
    activeFrameIndex,
    activeLayerIndex,
    zoom,
    showGrid,
    symmetry,
    onionSkin,
    showPartOverlay,
    showSkeleton,
    activeSkeleton,
    hoveredJointKey,
    hoverPos,
    activeTool,
    brushSize,
    selection,
    previewTick,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      isPanningRef.current = true;
      panStartRef.current = [e.clientX, e.clientY];
      panOriginRef.current = [...panOffset];
      return;
    }

    if (showSkeleton && activeSkeleton && e.button === 0 && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let hitKey: string | null = null;
      let bestDist = 13;
      for (const [key, pt] of Object.entries(activeSkeleton.joints)) {
        const jx = ((pt.x + 0.5) / project.width) * rect.width;
        const jy = ((pt.y + 0.5) / project.height) * rect.height;
        const d = Math.hypot(sx - jx, sy - jy);
        if (d < bestDist) {
          bestDist = d;
          hitKey = key;
        }
      }
      if (hitKey) {
        draggingJointRef.current = hitKey;
        if (!activeFrame.skeleton) {
          updateActiveFrameSkeleton(cloneSkeleton(activeSkeleton));
        }
        return;
      }
    }

    if (!activeLayer) return;
    if (activeLayer.locked && activeTool !== 'eyedropper') {
      showToast('当前图层已锁定，无法编辑');
      return;
    }

    if (draggingJointRef.current && activeSkeleton && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const fx = Math.max(
        0,
        Math.min(
          project.width - 1,
          ((e.clientX - rect.left) / rect.width) * project.width - 0.5,
        ),
      );
      const fy = Math.max(
        0,
        Math.min(
          project.height - 1,
          ((e.clientY - rect.top) / rect.height) * project.height - 0.5,
        ),
      );
      const nextSk = cloneSkeleton(activeSkeleton);
      nextSk.joints[draggingJointRef.current] = {
        x: Math.round(fx * 10) / 10,
        y: Math.round(fy * 10) / 10,
      };
      updateActiveFrameSkeleton(nextSk);
      return;
    }

    if (showSkeleton && activeSkeleton && !isDrawingRef.current && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let hitKey: string | null = null;
      let bestDist = 13;
      for (const [key, pt] of Object.entries(activeSkeleton.joints)) {
        const jx = ((pt.x + 0.5) / project.width) * rect.width;
        const jy = ((pt.y + 0.5) / project.height) * rect.height;
        const d = Math.hypot(sx - jx, sy - jy);
        if (d < bestDist) {
          bestDist = d;
          hitKey = key;
        }
      }
      if (hitKey !== hoveredJointKey) setHoveredJointKey(hitKey);
    } else if (hoveredJointKey) {
      setHoveredJointKey(null);
    }

    const [px, py] = getPixelCoords(e.clientX, e.clientY);
    strokeButtonRef.current = e.button;
    const useColorHex = e.button === 2 ? secondaryColor : primaryColor;
    const rgba = hexToRgba(useColorHex);

    if (activeTool === 'eyedropper') {
      const comp = createBuffer(project.width, project.height);
      for (const l of activeFrame.layers) {
        if (!l.visible) continue;
        const c = getPixel(l.pixels, project.width, project.height, px, py);
        if (c[3] > 0) blendPixel(comp, project.width, project.height, px, py, c, l.blendMode);
      }
      const picked = getPixel(comp, project.width, project.height, px, py);
      if (picked[3] > 0) {
        const hex = rgbaToHex(picked);
        if (e.button === 2) setSecondaryColor(hex);
        else setPrimaryColor(hex);
        showToast(`已取色 ${hex.toUpperCase()}`);
      }
      return;
    }

    if (activeTool === 'fill') {
      const next = cloneBuffer(activeLayer.pixels);
      const pts = getSymmetryPoints(px, py, project.width, project.height, symmetry);
      for (const [sx, sy] of pts) {
        floodFill(next, project.width, project.height, sx, sy, rgba, contiguousFill);
      }
      commitLayerPixels(activeFrameIndex, activeLayerIndex, next);
      return;
    }

    if (activeTool === 'select') {
      if (
        selection &&
        px >= selection.x &&
        px < selection.x + selection.w &&
        py >= selection.y &&
        py < selection.y + selection.h
      ) {
        // Begin dragging selection
        draggingSelectionRef.current = true;
        selDragOffsetRef.current = [px - selection.x, py - selection.y];
        if (!selection.floatingPixels) {
          const extracted = extractSelection(
            activeLayer.pixels,
            project.width,
            project.height,
            selection.x,
            selection.y,
            selection.w,
            selection.h,
          );
          const cleared = cloneBuffer(activeLayer.pixels);
          clearSelection(
            cleared,
            project.width,
            project.height,
            selection.x,
            selection.y,
            selection.w,
            selection.h,
          );
          workingPixelsRef.current = cleared;
          setSelection({ ...selection, floatingPixels: extracted });
        }
        isDrawingRef.current = true;
        return;
      }

      // Commit previous floating selection if clicking outside
      if (selection?.floatingPixels) {
        const merged = cloneBuffer(activeLayer.pixels);
        blitSelection(
          merged,
          project.width,
          project.height,
          selection.floatingPixels,
          selection.w,
          selection.h,
          selection.x,
          selection.y,
        );
        commitLayerPixels(activeFrameIndex, activeLayerIndex, merged);
      }
      draggingSelectionRef.current = false;
      isDrawingRef.current = true;
      startPxRef.current = [px, py];
      setSelection({ x: px, y: py, w: 1, h: 1 });
      return;
    }

    isDrawingRef.current = true;
    startPxRef.current = [px, py];
    lastPxRef.current = [px, py];
    strokePtsRef.current = [[px, py]];
    basePixelsRef.current = cloneBuffer(activeLayer.pixels);
    workingPixelsRef.current = cloneBuffer(activeLayer.pixels);
    shadeVisitedRef.current = new Set();

    const buf = workingPixelsRef.current;
    if (activeTool === 'pencil' || activeTool === 'eraser') {
      stampBrush(
        buf,
        project.width,
        project.height,
        px,
        py,
        brushSize,
        rgba,
        activeTool === 'eraser' ? 'erase' : 'paint',
        symmetry,
      );
    } else if (activeTool === 'dither') {
      applyDitherBrush(
        buf,
        project.width,
        project.height,
        px,
        py,
        brushSize,
        rgba,
        hexToRgba(e.button === 2 ? primaryColor : secondaryColor),
        symmetry,
      );
    } else if (activeTool === 'shade') {
      applyShadeBrush(
        buf,
        project.width,
        project.height,
        px,
        py,
        brushSize,
        shadeMode,
        symmetry,
        shadeVisitedRef.current,
      );
    }
    setPreviewTick((t) => t + 1);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPanningRef.current) {
      const dx = e.clientX - panStartRef.current[0];
      const dy = e.clientY - panStartRef.current[1];
      setPanOffset([panOriginRef.current[0] + dx, panOriginRef.current[1] + dy]);
      return;
    }

    if (draggingJointRef.current && activeSkeleton && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const fx = Math.max(
        0,
        Math.min(
          project.width - 1,
          ((e.clientX - rect.left) / rect.width) * project.width - 0.5,
        ),
      );
      const fy = Math.max(
        0,
        Math.min(
          project.height - 1,
          ((e.clientY - rect.top) / rect.height) * project.height - 0.5,
        ),
      );
      const nextSk = cloneSkeleton(activeSkeleton);
      nextSk.joints[draggingJointRef.current] = {
        x: Math.round(fx * 10) / 10,
        y: Math.round(fy * 10) / 10,
      };
      updateActiveFrameSkeleton(nextSk);
      return;
    }

    if (showSkeleton && activeSkeleton && !isDrawingRef.current && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let hitKey: string | null = null;
      let bestDist = 13;
      for (const [key, pt] of Object.entries(activeSkeleton.joints)) {
        const jx = ((pt.x + 0.5) / project.width) * rect.width;
        const jy = ((pt.y + 0.5) / project.height) * rect.height;
        const d = Math.hypot(sx - jx, sy - jy);
        if (d < bestDist) {
          bestDist = d;
          hitKey = key;
        }
      }
      if (hitKey !== hoveredJointKey) setHoveredJointKey(hitKey);
    } else if (hoveredJointKey) {
      setHoveredJointKey(null);
    }

    const [px, py] = getPixelCoords(e.clientX, e.clientY);
    setHoverPos([px, py]);

    if (!isDrawingRef.current) return;

    if (activeTool === 'select') {
      if (draggingSelectionRef.current && selection) {
        setSelection({
          ...selection,
          x: px - selDragOffsetRef.current[0],
          y: py - selDragOffsetRef.current[1],
        });
      } else {
        const [sx, sy] = startPxRef.current;
        setSelection({
          x: Math.min(sx, px),
          y: Math.min(sy, py),
          w: Math.abs(px - sx) + 1,
          h: Math.abs(py - sy) + 1,
        });
      }
      return;
    }

    if (!basePixelsRef.current || !workingPixelsRef.current) return;
    const rgba = hexToRgba(strokeButtonRef.current === 2 ? secondaryColor : primaryColor);
    const altRgba = hexToRgba(strokeButtonRef.current === 2 ? primaryColor : secondaryColor);

    if (activeTool === 'move') {
      const dx = px - startPxRef.current[0];
      const dy = py - startPxRef.current[1];
      workingPixelsRef.current = shiftBuffer(
        basePixelsRef.current,
        project.width,
        project.height,
        dx,
        dy,
        false,
      );
      setPreviewTick((t) => t + 1);
      return;
    }

    if (activeTool === 'line' || activeTool === 'rect' || activeTool === 'ellipse') {
      const fresh = cloneBuffer(basePixelsRef.current);
      const [sx, sy] = startPxRef.current;
      if (activeTool === 'line') {
        drawLine(fresh, project.width, project.height, sx, sy, px, py, brushSize, rgba, 'paint', symmetry);
      } else if (activeTool === 'rect') {
        drawRect(fresh, project.width, project.height, sx, sy, px, py, filledShape, brushSize, rgba, 'paint', symmetry);
      } else {
        drawEllipse(fresh, project.width, project.height, sx, sy, px, py, filledShape, brushSize, rgba, 'paint', symmetry);
      }
      workingPixelsRef.current = fresh;
      setPreviewTick((t) => t + 1);
      return;
    }

    const [lx, ly] = lastPxRef.current;
    if (px === lx && py === ly) return;
    const linePts = bresenhamPoints(lx, ly, px, py);
    lastPxRef.current = [px, py];

    if ((activeTool === 'pencil' || activeTool === 'eraser') && pixelPerfect && brushSize === 1) {
      for (let i = 1; i < linePts.length; i++) {
        strokePtsRef.current.push(linePts[i]);
      }
      const filtered = filterPixelPerfect(strokePtsRef.current);
      const rebuilt = cloneBuffer(basePixelsRef.current);
      for (const [fx, fy] of filtered) {
        stampBrush(
          rebuilt,
          project.width,
          project.height,
          fx,
          fy,
          1,
          rgba,
          activeTool === 'eraser' ? 'erase' : 'paint',
          symmetry,
        );
      }
      workingPixelsRef.current = rebuilt;
    } else {
      const buf = workingPixelsRef.current;
      for (const [bx, by] of linePts) {
        if (activeTool === 'pencil' || activeTool === 'eraser') {
          stampBrush(
            buf,
            project.width,
            project.height,
            bx,
            by,
            brushSize,
            rgba,
            activeTool === 'eraser' ? 'erase' : 'paint',
            symmetry,
          );
        } else if (activeTool === 'dither') {
          applyDitherBrush(
            buf,
            project.width,
            project.height,
            bx,
            by,
            brushSize,
            rgba,
            altRgba,
            symmetry,
          );
        } else if (activeTool === 'shade') {
          applyShadeBrush(
            buf,
            project.width,
            project.height,
            bx,
            by,
            brushSize,
            shadeMode,
            symmetry,
            shadeVisitedRef.current,
          );
        }
      }
    }
    setPreviewTick((t) => t + 1);
  };

  const handlePointerUp = () => {
    if (draggingJointRef.current) {
      draggingJointRef.current = null;
      return;
    }
    if (isPanningRef.current) {
      isPanningRef.current = false;
      return;
    }
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (activeTool === 'select') {
      if (draggingSelectionRef.current && selection?.floatingPixels && workingPixelsRef.current) {
        const merged = cloneBuffer(workingPixelsRef.current);
        blitSelection(
          merged,
          project.width,
          project.height,
          selection.floatingPixels,
          selection.w,
          selection.h,
          selection.x,
          selection.y,
        );
        workingPixelsRef.current = null;
        commitLayerPixels(activeFrameIndex, activeLayerIndex, merged);
        setSelection({ ...selection, floatingPixels: undefined });
      }
      draggingSelectionRef.current = false;
      return;
    }

    if (workingPixelsRef.current) {
      const finalPixels = workingPixelsRef.current;
      workingPixelsRef.current = null;
      basePixelsRef.current = null;
      commitLayerPixels(activeFrameIndex, activeLayerIndex, finalPixels);
    }
  };

  const stepZoom = (dir: 1 | -1) => {
    const delta =
      dir > 0
        ? zoom < 2
          ? 0.5
          : zoom < 6
            ? 1
            : 2
        : zoom <= 2
          ? -0.5
          : zoom <= 6
            ? -1
            : -2;
    setZoom(Math.max(0.5, Math.min(32, Math.round((zoom + delta) * 2) / 2)));
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY === 0) return;
    stepZoom(e.deltaY < 0 ? 1 : -1);
  };

  return (
    <div className="center-column">
      <div className="canvas-viewport" onWheel={handleWheel}>
        <div
          style={{
            transform: `translate(${panOffset[0]}px, ${panOffset[1]}px)`,
            boxShadow: '0 16px 48px rgba(0, 0, 0, 0.55)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <canvas
            ref={canvasRef}
            className="checker-bg pixelated"
            style={{
              display: 'block',
              width: Math.max(1, Math.round(project.width * zoom)),
              height: Math.max(1, Math.round(project.height * zoom)),
              cursor:
                activeTool === 'move'
                  ? 'grab'
                  : activeTool === 'eyedropper'
                    ? 'crosshair'
                    : 'crosshair',
            }}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => setHoverPos(null)}
          />
        </div>

        <div
          style={{
            position: 'absolute',
            right: 12,
            bottom: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            background: 'rgba(22, 25, 34, 0.9)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 6,
            padding: '3px 6px',
          }}
        >
          <button
            className="btn-surface"
            style={{ padding: 3 }}
            onClick={() => stepZoom(-1)}
            title="缩小画布"
          >
            <ZoomOut size={13} />
          </button>
          <span className="mono" style={{ minWidth: 42, textAlign: 'center' }}>
            {zoom < 1 ? `${Math.round(zoom * 100)}%` : `${zoom}×`}
          </span>
          <button
            className="btn-surface"
            style={{ padding: 3 }}
            onClick={() => stepZoom(1)}
            title="放大画布"
          >
            <ZoomIn size={13} />
          </button>
          {(panOffset[0] !== 0 || panOffset[1] !== 0) && (
            <button
              className="btn-surface"
              style={{ padding: '2px 6px', fontSize: 11 }}
              onClick={() => setPanOffset([0, 0])}
            >
              复位
            </button>
          )}
        </div>
      </div>

      <div className="canvas-status mono">
        <div style={{ display: 'flex', gap: 14 }}>
          <span>
            坐标: {hoverPos ? `${hoverPos[0]}, ${hoverPos[1]}` : '--, --'}
          </span>
          <span>
            画布: {project.width}×{project.height}
          </span>
          <span>
            帧: {activeFrameIndex + 1}/{project.frames.length}
          </span>
          <span>
            图层: {activeLayer?.name ?? '-'}
          </span>
        </div>
        <div style={{ color: 'var(--text-muted)' }}>
          滚轮缩放 · Alt+拖动平移 · 右键使用副色 · 空格播放/暂停
        </div>
      </div>
    </div>
  );
};

function compositeWithTint(
  layers: Layer[],
  w: number,
  h: number,
  tint: [number, number, number],
): Uint8ClampedArray {
  const out = createBuffer(w, h);
  for (const layer of layers) {
    if (!layer.visible) continue;
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      const a = layer.pixels[idx + 3];
      if (a > 40) {
        out[idx] = tint[0];
        out[idx + 1] = tint[1];
        out[idx + 2] = tint[2];
        out[idx + 3] = a;
      }
    }
  }
  return out;
}
