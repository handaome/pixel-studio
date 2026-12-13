import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, FileCode2, FileImage, X } from 'lucide-react';
import {
  composeSpriteSheet,
  generateAsepriteJson,
  generateGodotTres,
  generatePhaserJson,
  generateUnityJson,
  serializeProject,
  triggerFileDownload,
} from '../engine/exporter';
import { encodeGif } from '../engine/gifEncoder';
import { compositeLayers } from '../engine/pixelBuffer';
import { useProjectStore } from '../store/useProjectStore';
import type { ExportOptions, SpriteSheetLayout } from '../types/project';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ open, onClose }) => {
  const { project, activeFrameIndex, showToast } = useProjectStore();

  const [tab, setTab] = useState<'spritesheet' | 'gif' | 'single'>('spritesheet');
  const [layout, setLayout] = useState<SpriteSheetLayout>('byTagRows');
  const [scale, setScale] = useState(2);
  const [padding, setPadding] = useState(0);
  const [columns, setColumns] = useState(6);
  const [transparentBg, setTransparentBg] = useState(true);
  const [metadataFormat, setMetadataFormat] =
    useState<ExportOptions['metadataFormat']>('aseprite');

  const [gifTagId, setGifTagId] = useState<string>('');
  const [gifScale, setGifScale] = useState(4);
  const [gifTransparent, setGifTransparent] = useState(true);
  const [gifBytes, setGifBytes] = useState<Uint8Array | null>(null);
  const [gifPreviewUrl, setGifPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const maxDim = Math.max(project.width, project.height);
    if (maxDim > 64) {
      setScale(1);
      setGifScale(1);
    } else if (maxDim > 32) {
      setScale(2);
      setGifScale(2);
    } else {
      setScale(2);
      setGifScale(4);
    }
  }, [open, project.width, project.height]);

  const sheetPreviewRef = useRef<HTMLCanvasElement>(null);

  const exportOpts: ExportOptions = useMemo(
    () => ({
      layout,
      scale,
      padding,
      columns,
      backgroundColor: transparentBg ? null : '#111318',
      metadataFormat,
    }),
    [layout, scale, padding, columns, transparentBg, metadataFormat],
  );

  // Render Sprite Sheet preview
  const sheetInfo = useMemo(() => {
    if (!open || tab !== 'spritesheet') return null;
    try {
      return composeSpriteSheet(project, exportOpts);
    } catch {
      return null;
    }
  }, [open, tab, project, exportOpts]);

  useEffect(() => {
    const preview = sheetPreviewRef.current;
    if (!preview || !sheetInfo) return;
    preview.width = sheetInfo.width;
    preview.height = sheetInfo.height;
    const ctx = preview.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sheetInfo.canvas, 0, 0);
  }, [sheetInfo]);

  // Generate live GIF preview
  useEffect(() => {
    if (!open || tab !== 'gif') return;
    let frames = project.frames;
    if (gifTagId) {
      const tag = project.tags.find((t) => t.id === gifTagId);
      if (tag) {
        frames = project.frames.slice(tag.fromFrame, tag.toFrame + 1);
      }
    }
    const payload = frames.map((f) => ({
      pixels: compositeLayers(f.layers, project.width, project.height),
      durationMs: f.durationMs,
    }));

    const encoded = encodeGif(payload, project.width, project.height, {
      scale: gifScale,
      transparent: gifTransparent,
      backgroundHex: '#111318',
      loop: 0,
    });
    setGifBytes(encoded);
    const blob = new Blob([encoded.slice().buffer], { type: 'image/gif' });
    const url = URL.createObjectURL(blob);
    setGifPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [open, tab, project, gifTagId, gifScale, gifTransparent]);

  if (!open) return null;

  const baseName = (project.name || 'pixelforge').replace(/\s+/g, '_');

  const handleDownloadSheetPng = () => {
    if (!sheetInfo) return;
    sheetInfo.canvas.toBlob((blob) => {
      if (!blob) return;
      triggerFileDownload(blob, `${baseName}_sheet.png`);
      showToast('已导出精灵表 PNG');
    }, 'image/png');
  };

  const handleDownloadMetadata = () => {
    if (!sheetInfo) return;
    const imgName = `${baseName}_sheet.png`;
    let content = '';
    let filename = `${baseName}.json`;
    if (metadataFormat === 'aseprite') {
      content = generateAsepriteJson(
        project,
        sheetInfo.frameRects,
        sheetInfo.width,
        sheetInfo.height,
        imgName,
      );
      filename = `${baseName}_aseprite.json`;
    } else if (metadataFormat === 'phaser') {
      content = generatePhaserJson(
        project,
        sheetInfo.frameRects,
        sheetInfo.width,
        sheetInfo.height,
        imgName,
      );
      filename = `${baseName}_phaser.json`;
    } else if (metadataFormat === 'unity') {
      content = generateUnityJson(
        project,
        sheetInfo.frameRects,
        sheetInfo.width,
        sheetInfo.height,
        imgName,
      );
      filename = `${baseName}_unity.json`;
    } else {
      content = generateGodotTres(project, sheetInfo.frameRects, `res://${imgName}`);
      filename = `${baseName}.tres`;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    triggerFileDownload(blob, filename);
    showToast(`已导出 ${filename}`);
  };

  const handleDownloadGif = () => {
    if (!gifBytes) return;
    const blob = new Blob([gifBytes.slice().buffer], { type: 'image/gif' });
    triggerFileDownload(blob, `${baseName}.gif`);
    showToast('已导出 GIF 动图');
  };

  const handleDownloadSinglePng = () => {
    const frame = project.frames[activeFrameIndex] ?? project.frames[0];
    if (!frame) return;
    const comp = compositeLayers(frame.layers, project.width, project.height);
    const c = document.createElement('canvas');
    c.width = project.width * scale;
    c.height = project.height * scale;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const tmp = document.createElement('canvas');
    tmp.width = project.width;
    tmp.height = project.height;
    tmp.getContext('2d')!.putImageData(
      new ImageData(new Uint8ClampedArray(comp), project.width, project.height),
      0,
      0,
    );
    ctx.drawImage(tmp, 0, 0, c.width, c.height);
    c.toBlob((blob) => {
      if (blob) {
        triggerFileDownload(blob, `${baseName}_frame_${activeFrameIndex + 1}.png`);
        showToast('已导出单帧 PNG');
      }
    }, 'image/png');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>导出游戏素材</span>
          <button className="btn-surface" onClick={onClose} style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-input)',
          }}
        >
          <button
            className={`sidebar-tab-btn ${tab === 'spritesheet' ? 'active' : ''}`}
            onClick={() => setTab('spritesheet')}
          >
            <FileImage size={13} />
            <span>精灵表 PNG + 引擎配置</span>
          </button>
          <button
            className={`sidebar-tab-btn ${tab === 'gif' ? 'active' : ''}`}
            onClick={() => setTab('gif')}
          >
            <Film size={13} />
            <span>GIF 动图导出</span>
          </button>
          <button
            className={`sidebar-tab-btn ${tab === 'single' ? 'active' : ''}`}
            onClick={() => setTab('single')}
          >
            <FileCode2 size={13} />
            <span>单帧 / 工程文件</span>
          </button>
        </div>

        <div className="modal-body">
          {tab === 'spritesheet' && (
            <>
              <div className="form-grid-2">
                <label className="field-label">
                  <span>排列布局</span>
                  <select
                    value={layout}
                    onChange={(e) => setLayout(e.target.value as SpriteSheetLayout)}
                  >
                    <option value="byTagRows">按动作标签分行 (推荐游戏导入)</option>
                    <option value="horizontal">单行水平展开</option>
                    <option value="vertical">单列垂直展开</option>
                    <option value="grid">紧凑网格排列</option>
                  </select>
                </label>

                <label className="field-label">
                  <span>引擎帧数据格式</span>
                  <select
                    value={metadataFormat}
                    onChange={(e) =>
                      setMetadataFormat(e.target.value as ExportOptions['metadataFormat'])
                    }
                  >
                    <option value="aseprite">Aseprite 通用 JSON</option>
                    <option value="phaser">Phaser 3 Atlas JSON</option>
                    <option value="godot">Godot 4 SpriteFrames (.tres)</option>
                    <option value="unity">Unity 精灵切片 JSON</option>
                  </select>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <label className="field-label">
                  <span>缩放倍数</span>
                  <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                    <option value={1}>1× (原像素)</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                    <option value={8}>8×</option>
                  </select>
                </label>
                <label className="field-label">
                  <span>帧间距 (px)</span>
                  <input
                    type="number"
                    min={0}
                    max={16}
                    value={padding}
                    onChange={(e) => setPadding(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                {layout === 'grid' ? (
                  <label className="field-label">
                    <span>每行列数</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={columns}
                      onChange={(e) => setColumns(Math.max(1, Number(e.target.value) || 4))}
                    />
                  </label>
                ) : (
                  <label className="field-label" style={{ justifyContent: 'flex-end' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={transparentBg}
                        onChange={(e) => setTransparentBg(e.target.checked)}
                      />
                      透明背景
                    </span>
                  </label>
                )}
              </div>

              <div
                className="checker-bg"
                style={{
                  maxHeight: 240,
                  overflow: 'auto',
                  padding: 12,
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'center',
                }}
              >
                <canvas
                  ref={sheetPreviewRef}
                  className="pixelated"
                  style={{ maxWidth: '100%', height: 'auto' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                  输出尺寸: {sheetInfo?.width ?? 0}×{sheetInfo?.height ?? 0}px · 共{' '}
                  {project.frames.length} 帧
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-surface" onClick={handleDownloadMetadata}>
                    <FileCode2 size={14} />
                    <span>下载引擎配置 ({metadataFormat === 'godot' ? '.tres' : '.json'})</span>
                  </button>
                  <button className="btn-primary" onClick={handleDownloadSheetPng}>
                    <Download size={14} />
                    <span>下载精灵表 PNG</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'gif' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <label className="field-label">
                  <span>导出动作范围</span>
                  <select value={gifTagId} onChange={(e) => setGifTagId(e.target.value)}>
                    <option value="">全部帧 ({project.frames.length} 帧)</option>
                    {project.tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.toFrame - t.fromFrame + 1} 帧)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field-label">
                  <span>缩放倍数</span>
                  <select value={gifScale} onChange={(e) => setGifScale(Number(e.target.value))}>
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                    <option value={8}>8×</option>
                  </select>
                </label>

                <label className="field-label" style={{ justifyContent: 'flex-end' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={gifTransparent}
                      onChange={(e) => setGifTransparent(e.target.checked)}
                    />
                    透明通道 GIF
                  </span>
                </label>
              </div>

              <div
                className="checker-bg"
                style={{
                  minHeight: 180,
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 12,
                }}
              >
                {gifPreviewUrl && (
                  <img
                    src={gifPreviewUrl}
                    alt="GIF 实时预览"
                    className="pixelated"
                    style={{ maxHeight: 160, objectFit: 'contain' }}
                  />
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                  GIF 尺寸: {project.width * gifScale}×{project.height * gifScale}px · 文件大小:{' '}
                  {gifBytes ? `${(gifBytes.length / 1024).toFixed(1)} KB` : '--'}
                </span>
                <button className="btn-primary" onClick={handleDownloadGif} disabled={!gifBytes}>
                  <Download size={14} />
                  <span>下载 GIF 动图</span>
                </button>
              </div>
            </>
          )}

          {tab === 'single' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="panel-section">
                <div className="section-title">
                  <span>导出当前选中帧 PNG (帧 #{activeFrameIndex + 1})</span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                    <option value={1}>1× ({project.width}×{project.height})</option>
                    <option value={2}>2× ({project.width * 2}×{project.height * 2})</option>
                    <option value={4}>4× ({project.width * 4}×{project.height * 4})</option>
                    <option value={8}>8× ({project.width * 8}×{project.height * 8})</option>
                  </select>
                  <button className="btn-primary" onClick={handleDownloadSinglePng}>
                    <Download size={14} />
                    <span>下载当前帧 PNG</span>
                  </button>
                </div>
              </div>

              <div className="panel-section">
                <div className="section-title">
                  <span>无损工程文件 (.pxforge.json)</span>
                </div>
                <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                  完整保存所有帧、多图层、混合模式、动作标签、色板和部件绑定信息，可随时重新打开编辑。
                </p>
                <button
                  className="btn-surface"
                  onClick={() => {
                    const blob = new Blob([serializeProject(project)], {
                      type: 'application/json',
                    });
                    triggerFileDownload(blob, `${baseName}.pxforge.json`);
                    showToast('工程文件已导出');
                  }}
                >
                  <Download size={14} />
                  <span>下载 .pxforge.json 工程</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
