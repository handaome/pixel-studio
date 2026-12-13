import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  Pipette,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { rgbaToHex } from '../engine/pixelBuffer';
import {
  createDemoSampleImageData,
  detectDominantBgColor,
  loadImageDataFromSource,
  pixelizeImageData,
} from '../engine/pixelizer';
import { ACTION_PRESETS, useProjectStore } from '../store/useProjectStore';
import type { ActionType, AnimationEngineMode, PixelizerOptions } from '../types/project';

interface ImageImportModalProps {
  open: boolean;
  onClose: () => void;
}

type StylePresetId = '16bit' | 'hd64' | 'ultra128' | 'spritesheet';

export const ImageImportModal: React.FC<ImageImportModalProps> = ({ open, onClose }) => {
  const {
    project,
    pendingImportFile,
    setPendingImportFile,
    importPixelizedFrames,
    importPixelizedAndAnimate,
    showToast,
  } = useProjectStore();

  const [sourceImageData, setSourceImageData] = useState<ImageData | null>(null);
  const [sourceName, setSourceName] = useState<string>('');
  const [sizeChoice, setSizeChoice] = useState<'follow' | 'custom' | number>('follow');
  const [customW, setCustomW] = useState(128);
  const [customH, setCustomH] = useState(128);
  const [cols, setCols] = useState(1);
  const [rows, setRows] = useState(1);
  const [removeBgMode, setRemoveBgMode] =
    useState<PixelizerOptions['removeBgMode']>('cornerFlood');
  const [bgTolerance, setBgTolerance] = useState(38);
  const [bgColorHex, setBgColorHex] = useState('#ffffff');
  const [quantizeMode, setQuantizeMode] =
    useState<PixelizerOptions['quantizeMode']>('medianCut');
  const [colorCount, setColorCount] = useState(16);
  const [ditherStrength, setDitherStrength] = useState(0);
  const [contrastBoost, setContrastBoost] = useState(0.1);
  const [autoCropSubject, setAutoCropSubject] = useState(true);
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);
  const [alignBottomCenter, setAlignBottomCenter] = useState(true);
  const [skipEmptyFrames, setSkipEmptyFrames] = useState(true);
  const [cleanupOrphans, setCleanupOrphans] = useState(true);
  const [outlineStyle, setOutlineStyle] = useState<'none' | 'dark' | 'tinted'>('dark');
  const [syncPalette, setSyncPalette] = useState(true);
  const [previewBg, setPreviewBg] = useState<'checker' | 'dark' | 'meadow'>('checker');
  const [animPreviewIdx, setAnimPreviewIdx] = useState(0);
  const [targetAction, setTargetAction] = useState<ActionType | 'full_pack'>('full_pack');
  const [engineMode, setEngineMode] = useState<AnimationEngineMode>('auto');
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const pixelCanvasRef = useRef<HTMLCanvasElement>(null);

  const targetWidth =
    sizeChoice === 'follow'
      ? project.width
      : sizeChoice === 'custom'
        ? customW
        : sizeChoice;
  const targetHeight =
    sizeChoice === 'follow'
      ? project.height
      : sizeChoice === 'custom'
        ? customH
        : sizeChoice;

  const loadFromFile = async (file: File) => {
    try {
      const imgData = await loadImageDataFromSource(file);
      const detectedBg = detectDominantBgColor(imgData.data, imgData.width, imgData.height);
      setSourceImageData(imgData);
      setSourceName(file.name.replace(/\.[^.]+$/, ''));
      setBgColorHex(detectedBg);
      setAnimPreviewIdx(0);
      showToast(`已载入图片「${file.name}」(${imgData.width}×${imgData.height})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取图片失败');
    }
  };

  // Auto-load dropped or pasted file from global window
  useEffect(() => {
    if (open && pendingImportFile) {
      const f = pendingImportFile;
      setPendingImportFile(null);
      void loadFromFile(f);
    }
  }, [open, pendingImportFile]);

  const handleDemoSample = (kind: 'hero' | 'slime' | 'sheet4') => {
    const sample = createDemoSampleImageData(kind);
    const detectedBg = detectDominantBgColor(
      sample.imageData.data,
      sample.imageData.width,
      sample.imageData.height,
    );
    setSourceImageData(sample.imageData);
    setSourceName(sample.label);
    setBgColorHex(detectedBg);
    setCols(sample.suggestedCols);
    setRows(sample.suggestedRows);
    setAnimPreviewIdx(0);
    if (kind === 'sheet4') {
      setRemoveBgMode('cornerFlood');
    }
    showToast(`已载入${sample.label}`);
  };

  const applyPreset = (id: StylePresetId) => {
    if (id === '16bit') {
      setSizeChoice(32);
      setQuantizeMode('medianCut');
      setColorCount(16);
      setDitherStrength(0);
      setContrastBoost(0.1);
      setOutlineStyle('dark');
      setAutoCropSubject(true);
      setKeepAspectRatio(true);
      setAlignBottomCenter(true);
      setCleanupOrphans(true);
    } else if (id === 'hd64') {
      setSizeChoice(64);
      setQuantizeMode('medianCut');
      setColorCount(32);
      setDitherStrength(0.1);
      setContrastBoost(0.08);
      setOutlineStyle('tinted');
      setAutoCropSubject(true);
      setKeepAspectRatio(true);
      setCleanupOrphans(true);
    } else if (id === 'ultra128') {
      setSizeChoice(128);
      setQuantizeMode('medianCut');
      setColorCount(64);
      setDitherStrength(0.05);
      setContrastBoost(0.05);
      setOutlineStyle('tinted');
      setAutoCropSubject(true);
      setKeepAspectRatio(true);
      setCleanupOrphans(true);
    } else {
      setCols(4);
      setRows(1);
      setSkipEmptyFrames(true);
      setAlignBottomCenter(true);
      setAutoCropSubject(true);
      setKeepAspectRatio(true);
    }
  };

  const pixelizedFrames = useMemo(() => {
    if (!sourceImageData) return [];
    return pixelizeImageData(
      sourceImageData,
      {
        targetWidth,
        targetHeight,
        cols,
        rows,
        removeBgMode,
        bgTolerance,
        bgColorHex,
        quantizeMode,
        colorCount,
        ditherStrength,
        alignBottomCenter,
        cleanupOrphans,
        autoOutline: outlineStyle !== 'none',
        outlineStyle,
        autoCropSubject,
        keepAspectRatio,
        marginPx: Math.max(1, Math.min(4, Math.round(Math.min(targetWidth, targetHeight) / 48))),
        skipEmptyFrames,
        contrastBoost,
      },
      project.palette,
    );
  }, [
    sourceImageData,
    targetWidth,
    targetHeight,
    cols,
    rows,
    removeBgMode,
    bgTolerance,
    bgColorHex,
    quantizeMode,
    colorCount,
    ditherStrength,
    alignBottomCenter,
    cleanupOrphans,
    outlineStyle,
    autoCropSubject,
    keepAspectRatio,
    skipEmptyFrames,
    contrastBoost,
    project.palette,
  ]);

  // Animate sliced preview when multiple frames
  useEffect(() => {
    if (!open || pixelizedFrames.length <= 1) {
      setAnimPreviewIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setAnimPreviewIdx((cur) => (cur + 1) % pixelizedFrames.length);
    }, 160);
    return () => window.clearInterval(timer);
  }, [open, pixelizedFrames.length]);

  // Draw source canvas with dashed slicing grid
  useEffect(() => {
    const canvas = sourceCanvasRef.current;
    if (!canvas || !sourceImageData) return;
    canvas.width = sourceImageData.width;
    canvas.height = sourceImageData.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(sourceImageData, 0, 0);

    if (cols > 1 || rows > 1) {
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(1, Math.round(sourceImageData.width / 160));
      ctx.setLineDash([6, 4]);
      const cw = sourceImageData.width / cols;
      const ch = sourceImageData.height / rows;
      for (let c = 1; c < cols; c++) {
        ctx.beginPath();
        ctx.moveTo(c * cw, 0);
        ctx.lineTo(c * cw, sourceImageData.height);
        ctx.stroke();
      }
      for (let r = 1; r < rows; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * ch);
        ctx.lineTo(sourceImageData.width, r * ch);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [sourceImageData, cols, rows]);

  // Draw pixelized preview frame
  useEffect(() => {
    const canvas = pixelCanvasRef.current;
    if (!canvas || pixelizedFrames.length === 0) return;
    const idx = animPreviewIdx % pixelizedFrames.length;
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(pixelizedFrames[idx]), targetWidth, targetHeight),
      0,
      0,
    );
  }, [pixelizedFrames, animPreviewIdx, targetWidth, targetHeight]);

  if (!open) return null;

  const handleSourceClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!sourceImageData || !sourceCanvasRef.current) return;
    const rect = sourceCanvasRef.current.getBoundingClientRect();
    const x = Math.max(
      0,
      Math.min(
        sourceImageData.width - 1,
        Math.floor(((e.clientX - rect.left) / rect.width) * sourceImageData.width),
      ),
    );
    const y = Math.max(
      0,
      Math.min(
        sourceImageData.height - 1,
        Math.floor(((e.clientY - rect.top) / rect.height) * sourceImageData.height),
      ),
    );
    const i = (y * sourceImageData.width + x) * 4;
    const hex = rgbaToHex([
      sourceImageData.data[i],
      sourceImageData.data[i + 1],
      sourceImageData.data[i + 2],
      255,
    ]);
    setBgColorHex(hex);
    setRemoveBgMode('colorKey');
    showToast(`已吸取背景色 ${hex.toUpperCase()} 并切换为吸色抠图`);
  };

  const handleImportOnly = () => {
    if (pixelizedFrames.length === 0) return;
    importPixelizedFrames(pixelizedFrames, 'replace', {
      tagName: sourceName || '图片导入',
      targetWidth,
      targetHeight,
      syncPalette,
      name: sourceName || project.name,
    });
    onClose();
  };

  const handleImportAndAnimate = () => {
    if (pixelizedFrames.length === 0) return;
    importPixelizedAndAnimate(pixelizedFrames[0], {
      targetWidth,
      targetHeight,
      action: targetAction,
      engineMode,
      syncPalette,
      name: sourceName || project.name,
      preserveOutline: outlineStyle !== 'none',
    });
    onClose();
  };

  const previewBgStyle: React.CSSProperties =
    previewBg === 'dark'
      ? { background: '#0b0e14' }
      : previewBg === 'meadow'
        ? { background: 'linear-gradient(180deg, #1d3557 0%, #2d6a4f 68%, #1b4332 100%)' }
        : {};

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 'min(920px, 96vw)' }}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) {
            void loadFromFile(f);
          }
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ImagePlus size={16} color="var(--accent)" />
            <span>导入图片生成像素素材与连续动作</span>
          </div>
          <button className="btn-surface" onClick={onClose} style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          {/* Upload + Demo Bar */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: 8,
              border: isDragOver
                ? '1.5px dashed var(--accent)'
                : '1px solid var(--border-subtle)',
              background: isDragOver ? 'var(--accent-soft)' : 'var(--bg-surface)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                className="btn-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                <span>选择本地图片 (PNG / JPG / WebP)</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadFromFile(f);
                  e.target.value = '';
                }}
              />
              <span style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                或直接拖拽图片到此窗口 / Ctrl+V 粘贴剪贴板图片
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>快速体验:</span>
              <button className="btn-surface" onClick={() => handleDemoSample('hero')}>
                勇者插画
              </button>
              <button className="btn-surface" onClick={() => handleDemoSample('slime')}>
                史莱姆原画
              </button>
              <button className="btn-surface" onClick={() => handleDemoSample('sheet4')}>
                4帧精灵表
              </button>
            </div>
          </div>

          {/* Two-column Workspace */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 12, minHeight: 300 }}>
            {/* Left: Dual Live Preview */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="panel-section" style={{ flex: 1 }}>
                <div className="section-title">
                  <span>原图预览 (点击画面可直接吸取背景色)</span>
                  <span className="mono">
                    {sourceImageData
                      ? `${sourceImageData.width}×${sourceImageData.height}`
                      : '未选择图片'}
                  </span>
                </div>
                <div
                  className="checker-bg"
                  style={{
                    height: 156,
                    borderRadius: 6,
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  {sourceImageData ? (
                    <canvas
                      ref={sourceCanvasRef}
                      onClick={handleSourceClick}
                      title="点击图像吸取背景剔除色"
                      style={{
                        maxWidth: '100%',
                        maxHeight: '100%',
                        objectFit: 'contain',
                        cursor: 'crosshair',
                      }}
                    />
                  ) : (
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      style={{
                        cursor: 'pointer',
                        textAlign: 'center',
                        color: 'var(--text-muted)',
                        padding: 16,
                      }}
                    >
                      <Upload size={26} style={{ marginBottom: 6, opacity: 0.7 }} />
                      <div>点击上传图片、拖拽文件或选择上方内置示例</div>
                    </div>
                  )}
                </div>
              </div>

              <div className="panel-section" style={{ flex: 1 }}>
                <div className="section-title">
                  <span>像素化实时效果 ({targetWidth}×{targetHeight})</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="mono" style={{ color: 'var(--accent)' }}>
                      {pixelizedFrames.length > 0
                        ? `共 ${pixelizedFrames.length} 帧${pixelizedFrames.length > 1 ? ` · 第 ${animPreviewIdx + 1} 帧` : ''}`
                        : '--'}
                    </span>
                    <select
                      value={previewBg}
                      onChange={(e) =>
                        setPreviewBg(e.target.value as 'checker' | 'dark' | 'meadow')
                      }
                      style={{ padding: '2px 5px', fontSize: 11 }}
                    >
                      <option value="checker">棋盘格</option>
                      <option value="dark">暗夜</option>
                      <option value="meadow">草地</option>
                    </select>
                  </div>
                </div>
                <div
                  className={previewBg === 'checker' ? 'checker-bg' : ''}
                  style={{
                    height: 170,
                    borderRadius: 6,
                    border: '1px solid var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    ...previewBgStyle,
                  }}
                >
                  {pixelizedFrames.length > 0 ? (
                    <canvas
                      ref={pixelCanvasRef}
                      className="pixelated"
                      style={{ width: 152, height: 152, objectFit: 'contain' }}
                    />
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>等待载入图片...</span>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Controls */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="panel-section">
                <div className="section-title">
                  <span>一键风格预设 & 目标分辨率</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                  <button className="btn-surface" onClick={() => applyPreset('16bit')}>
                    32 经典
                  </button>
                  <button className="btn-surface" onClick={() => applyPreset('hd64')}>
                    64 高清
                  </button>
                  <button className="btn-surface" onClick={() => applyPreset('ultra128')}>
                    128 超精细
                  </button>
                  <button className="btn-surface" onClick={() => applyPreset('spritesheet')}>
                    精灵表切分
                  </button>
                </div>

                <label className="field-label">
                  <span>输出像素尺寸</span>
                  <select
                    value={sizeChoice}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'follow' || val === 'custom') setSizeChoice(val);
                      else setSizeChoice(Number(val));
                    }}
                  >
                    <option value="follow">跟随当前画布 ({project.width}×{project.height})</option>
                    <option value={16}>16×16 (超复古掌机)</option>
                    <option value={24}>24×24 (轻量RPG)</option>
                    <option value={32}>32×32 (经典标准)</option>
                    <option value={48}>48×48 (清晰像素)</option>
                    <option value={64}>64×64 (高细节角色)</option>
                    <option value={96}>96×96 (精致立绘)</option>
                    <option value={128}>128×128 (高清像素插画)</option>
                    <option value={192}>192×192 (高精细大型Boss)</option>
                    <option value={256}>256×256 (超清像素场景)</option>
                    <option value={384}>384×384 (超高精细画质)</option>
                    <option value={512}>512×512 (极限细节像素)</option>
                    <option value="custom">自定义宽高 (8 - 512)...</option>
                  </select>
                </label>

                {sizeChoice === 'custom' && (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                    <label className="field-label" style={{ flex: 1 }}>
                      <span>自定义宽 (8-512)</span>
                      <input
                        type="number"
                        min={8}
                        max={512}
                        value={customW}
                        onChange={(e) =>
                          setCustomW(Math.max(8, Math.min(512, Number(e.target.value) || 128)))
                        }
                        className="mono"
                      />
                    </label>
                    <label className="field-label" style={{ flex: 1 }}>
                      <span>自定义高 (8-512)</span>
                      <input
                        type="number"
                        min={8}
                        max={512}
                        value={customH}
                        onChange={(e) =>
                          setCustomH(Math.max(8, Math.min(512, Number(e.target.value) || 128)))
                        }
                        className="mono"
                      />
                    </label>
                    {sourceImageData && (
                      <button
                        className="btn-surface"
                        style={{ height: 28 }}
                        onClick={() => {
                          const maxSide = Math.max(customW, customH, 128);
                          const ratio = sourceImageData.width / Math.max(1, sourceImageData.height);
                          if (ratio >= 1) {
                            setCustomW(Math.min(512, maxSide));
                            setCustomH(Math.max(8, Math.round(Math.min(512, maxSide) / ratio)));
                          } else {
                            setCustomH(Math.min(512, maxSide));
                            setCustomW(Math.max(8, Math.round(Math.min(512, maxSide) * ratio)));
                          }
                        }}
                        title="按原图长宽比自动计算宽高"
                      >
                        原图比例
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="panel-section">
                <div className="section-title">
                  <span>智能抠图去背 & 切分主体</span>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                  <label className="field-label" style={{ flex: 1 }}>
                    <span>去背方式</span>
                    <select
                      value={removeBgMode}
                      onChange={(e) =>
                        setRemoveBgMode(e.target.value as PixelizerOptions['removeBgMode'])
                      }
                    >
                      <option value="cornerFlood">边缘漫水自动去背</option>
                      <option value="colorKey">指定颜色剔除</option>
                      <option value="none">保留原图透明</option>
                    </select>
                  </label>

                  <label className="field-label" style={{ width: 64 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      <Pipette size={10} /> 背景色
                    </span>
                    <input
                      type="color"
                      value={bgColorHex}
                      onChange={(e) => {
                        setBgColorHex(e.target.value);
                        setRemoveBgMode('colorKey');
                      }}
                      style={{ width: '100%', height: 27, padding: 1, background: 'none' }}
                    />
                  </label>

                  <label className="field-label" style={{ width: 92 }}>
                    <span>容差 ({bgTolerance})</span>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      value={bgTolerance}
                      onChange={(e) => setBgTolerance(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div className="form-grid-2">
                  <label className="field-label">
                    <span>网格切分列数 (Cols)</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={cols}
                      onChange={(e) => setCols(Math.max(1, Number(e.target.value) || 1))}
                      className="mono"
                    />
                  </label>
                  <label className="field-label">
                    <span>网格切分行 (Rows)</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={rows}
                      onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))}
                      className="mono"
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={autoCropSubject}
                      onChange={(e) => setAutoCropSubject(e.target.checked)}
                    />
                    <span>自动裁剪主体</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={keepAspectRatio}
                      onChange={(e) => setKeepAspectRatio(e.target.checked)}
                    />
                    <span>保持纵横比</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={alignBottomCenter}
                      onChange={(e) => setAlignBottomCenter(e.target.checked)}
                    />
                    <span>底部居中对齐</span>
                  </label>
                  {cols * rows > 1 && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={skipEmptyFrames}
                        onChange={(e) => setSkipEmptyFrames(e.target.checked)}
                      />
                      <span>跳过空白格</span>
                    </label>
                  )}
                </div>
              </div>

              <div className="panel-section">
                <div className="section-title">
                  <span>像素化风格 & 轮廓修整</span>
                </div>

                <div className="form-grid-2">
                  <label className="field-label">
                    <span>色彩量化</span>
                    <select
                      value={quantizeMode}
                      onChange={(e) =>
                        setQuantizeMode(e.target.value as PixelizerOptions['quantizeMode'])
                      }
                    >
                      <option value="medianCut">自动减色 (Median Cut)</option>
                      <option value="palette">吸附当前色板</option>
                      <option value="none">保留原色</option>
                    </select>
                  </label>

                  <label className="field-label">
                    <span>描边风格</span>
                    <select
                      value={outlineStyle}
                      onChange={(e) =>
                        setOutlineStyle(e.target.value as 'none' | 'dark' | 'tinted')
                      }
                    >
                      <option value="dark">深色硬描边</option>
                      <option value="tinted">色相融合描边</option>
                      <option value="none">无描边</option>
                    </select>
                  </label>
                </div>

                <div className="form-grid-2">
                  <label className="field-label">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>颜色数</span>
                      <span className="mono">{colorCount} 色</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={128}
                      value={colorCount}
                      disabled={quantizeMode !== 'medianCut'}
                      onChange={(e) => setColorCount(Number(e.target.value))}
                    />
                  </label>
                  <label className="field-label">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>对比度增强</span>
                      <span className="mono">{Math.round(contrastBoost * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={-0.3}
                      max={0.5}
                      step={0.05}
                      value={contrastBoost}
                      onChange={(e) => setContrastBoost(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 11 }}>
                  <label className="field-label" style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>抖动 (Dither)</span>
                      <span className="mono">{Math.round(ditherStrength * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.1}
                      value={ditherStrength}
                      onChange={(e) => setDitherStrength(Number(e.target.value))}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, paddingTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={cleanupOrphans}
                      onChange={(e) => setCleanupOrphans(e.target.checked)}
                    />
                    <span>去杂点</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, paddingTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={syncPalette}
                      onChange={(e) => setSyncPalette(e.target.checked)}
                    />
                    <span>同步色板</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              paddingTop: 10,
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <button
              className="btn-surface"
              disabled={pixelizedFrames.length === 0}
              onClick={handleImportOnly}
            >
              <Sparkles size={14} />
              <span>
                {pixelizedFrames.length > 1
                  ? `直接导入切分的 ${pixelizedFrames.length} 帧到时间轴`
                  : '仅导入像素画到画布编辑'}
              </span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <select
                value={engineMode}
                onChange={(e) => setEngineMode(e.target.value as AnimationEngineMode)}
                aria-label="动作驱动引擎"
                title="选择动作合成模式"
              >
                <option value="auto">智能匹配引擎</option>
                <option value="preserve">精细保形 2.5D (高精度推荐)</option>
                <option value="skeletal">2D 骨骼驱动</option>
              </select>
              <select
                value={targetAction}
                onChange={(e) =>
                  setTargetAction(e.target.value as ActionType | 'full_pack')
                }
                aria-label="选择要自动生成的动作"
              >
                <option value="full_pack">全套 6 组游戏动作包 (待机/跑跳/攻防/死亡)</option>
                {ACTION_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    单组动作：{p.label} ({p.defaultFrames}帧)
                  </option>
                ))}
              </select>
              <button
                className="btn-magic"
                disabled={pixelizedFrames.length === 0}
                onClick={handleImportAndAnimate}
              >
                <Wand2 size={14} />
                <span>导入并自动生成连续动作帧</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
