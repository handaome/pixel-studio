import React, { useEffect, useState } from 'react';
import { Cpu, ImagePlus, Scissors, Sparkles, Upload, Wand2 } from 'lucide-react';
import {
  bufferToPngBase64,
  buildPixelPrompt,
  generateAiImage,
  getImageProviderLabel,
  requiresImageApiKey,
  resolveAiImageRequestUrl,
} from '../engine/aiGenerator';
import { compositeLayers } from '../engine/pixelBuffer';
import {
  detectDominantBgColor,
  loadImageDataFromSource,
  pixelizeImageData,
} from '../engine/pixelizer';
import { useProjectStore } from '../store/useProjectStore';
import type { PixelizerOptions } from '../types/project';

export const AiPixelizerPanel: React.FC<{ onOpenImportModal?: () => void }> = ({
  onOpenImportModal,
}) => {
  const {
    project,
    activeFrameIndex,
    importPixelizedFrames,
    importPixelizedAndAnimate,
    showToast,
    activeAiConfig,
    openAiSettingsModal,
  } = useProjectStore();

  const [subTab, setSubTab] = useState<'pixelizer' | 'ai'>('pixelizer');
  const [sourceImageData, setSourceImageData] = useState<ImageData | null>(null);
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string | null>(null);

  const [cols, setCols] = useState(1);
  const [rows, setRows] = useState(1);
  const [removeBgMode, setRemoveBgMode] =
    useState<PixelizerOptions['removeBgMode']>('cornerFlood');
  const [bgTolerance, setBgTolerance] = useState(36);
  const [bgColorHex, setBgColorHex] = useState('#ffffff');
  const [quantizeMode, setQuantizeMode] =
    useState<PixelizerOptions['quantizeMode']>('medianCut');
  const [colorCount, setColorCount] = useState(16);
  const [ditherStrength, setDitherStrength] = useState(0);
  const [autoCropSubject, setAutoCropSubject] = useState(true);
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);
  const [alignBottomCenter, setAlignBottomCenter] = useState(true);
  const [cleanupOrphans, setCleanupOrphans] = useState(true);
  const [autoOutline, setAutoOutline] = useState(true);

  const [aiMode, setAiMode] = useState<'sprite' | 'spritesheet'>('sprite');
  const [aiPrompt, setAiPrompt] = useState(
    'cute armored pixel slime knight with glowing blue sword',
  );
  const [aiSheetFrames, setAiSheetFrames] = useState(4);
  const [refSource, setRefSource] = useState<'none' | 'canvas' | 'file'>('none');
  const [externalRefBase64, setExternalRefBase64] = useState<string | undefined>(undefined);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  const previewCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const refFileInputRef = React.useRef<HTMLInputElement>(null);

  const pixelizedPreview = React.useMemo(() => {
    if (!sourceImageData) return [];
    return pixelizeImageData(
      sourceImageData,
      {
        targetWidth: project.width,
        targetHeight: project.height,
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
        autoOutline,
        autoCropSubject,
        keepAspectRatio,
      },
      project.palette,
    );
  }, [
    sourceImageData,
    project.width,
    project.height,
    project.palette,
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
    autoOutline,
    autoCropSubject,
    keepAspectRatio,
  ]);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || pixelizedPreview.length === 0) return;
    canvas.width = project.width;
    canvas.height = project.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(pixelizedPreview[0]), project.width, project.height),
      0,
      0,
    );
  }, [pixelizedPreview, project.width, project.height]);

  useEffect(() => {
    return () => {
      if (sourcePreviewUrl && sourcePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(sourcePreviewUrl);
      }
    };
  }, [sourcePreviewUrl]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imgData = await loadImageDataFromSource(file);
      setSourceImageData(imgData);
      setBgColorHex(detectDominantBgColor(imgData.data, imgData.width, imgData.height));
      setSourcePreviewUrl(URL.createObjectURL(file));
      showToast(`已载入图片 (${imgData.width}×${imgData.height})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取图片失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleRefFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('读取参考图失败'));
        reader.readAsDataURL(file);
      });
      setExternalRefBase64(dataUrl.split(',')[1] ?? '');
      setRefSource('file');
      showToast(`已载入参考图「${file.name}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取参考图失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleGenerateAi = async () => {
    if (requiresImageApiKey(activeAiConfig.provider) && !activeAiConfig.apiKey.trim()) {
      showToast('请先在统一 AI 服务中心配置 API Key');
      openAiSettingsModal('image');
      return;
    }
    setIsGeneratingAi(true);
    try {
      const prompt = buildPixelPrompt(aiPrompt, aiMode, aiSheetFrames, 'walk');
      let refBase64: string | undefined;
      if (refSource === 'canvas') {
        const frame = project.frames[activeFrameIndex];
        if (frame) {
          const comp = compositeLayers(frame.layers, project.width, project.height);
          refBase64 = bufferToPngBase64(comp, project.width, project.height, {
            matteHex: '#ffffff',
            minDimension: 512,
          });
        }
      } else if (refSource === 'file') {
        refBase64 = externalRefBase64;
      }

      const dataUrl = await generateAiImage(activeAiConfig, prompt, refBase64);
      const imgData = await loadImageDataFromSource(dataUrl);
      setSourceImageData(imgData);
      setBgColorHex(detectDominantBgColor(imgData.data, imgData.width, imgData.height));
      setSourcePreviewUrl(dataUrl);
      if (refSource !== 'none') {
        setQuantizeMode('none');
      }
      if (aiMode === 'spritesheet') {
        setCols(aiSheetFrames);
        setRows(1);
      } else {
        setCols(1);
        setRows(1);
      }
      setSubTab('pixelizer');
      showToast('AI 生图完成，已送入像素化切分器预览');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 生成失败');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {onOpenImportModal && (
        <button
          className="btn-magic"
          onClick={onOpenImportModal}
          style={{ width: '100%', padding: '7px 10px' }}
        >
          <ImagePlus size={14} />
          <span>打开大图导入工作台 (拖拽/粘贴/一键出动作)</span>
        </button>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
        <button
          className={`btn-surface ${subTab === 'pixelizer' ? 'active' : ''}`}
          onClick={() => setSubTab('pixelizer')}
        >
          <Scissors size={13} />
          <span>转像素 / 切分精灵表</span>
        </button>
        <button
          className={`btn-surface ${subTab === 'ai' ? 'active' : ''}`}
          onClick={() => setSubTab('ai')}
        >
          <Sparkles size={13} />
          <span>AI 生图接口</span>
        </button>
      </div>

      {subTab === 'pixelizer' ? (
        <div className="panel-section">
          <button
            className="btn-surface"
            onClick={() => fileRef.current?.click()}
            style={{ width: '100%', padding: 8 }}
          >
            <Upload size={14} />
            <span>上传图片或精灵表 (PNG / JPG / WebP)</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleFileUpload}
          />

          {sourceImageData && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {sourcePreviewUrl && (
                <img
                  src={sourcePreviewUrl}
                  alt="原图预览"
                  style={{
                    width: 64,
                    height: 64,
                    objectFit: 'contain',
                    borderRadius: 4,
                    border: '1px solid var(--border-subtle)',
                    background: '#0f1118',
                  }}
                />
              )}
              <div
                className="checker-bg"
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 4,
                  border: '1px solid var(--accent)',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <canvas
                  ref={previewCanvasRef}
                  className="pixelated"
                  style={{ width: 56, height: 56 }}
                />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                <div>目标尺寸: {project.width}×{project.height}</div>
                <div>切分结果: {pixelizedPreview.length} 帧</div>
              </div>
            </div>
          )}

          <div className="form-grid-2">
            <label className="field-label">
              <span>网格列数 (Cols)</span>
              <input
                type="number"
                min={1}
                max={16}
                value={cols}
                onChange={(e) => setCols(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
            <label className="field-label">
              <span>网格行数 (Rows)</span>
              <input
                type="number"
                min={1}
                max={16}
                value={rows}
                onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
            <label className="field-label" style={{ flex: 1 }}>
              <span>自动抠图去背</span>
              <select
                value={removeBgMode}
                onChange={(e) =>
                  setRemoveBgMode(e.target.value as PixelizerOptions['removeBgMode'])
                }
              >
                <option value="cornerFlood">边缘漫水去背</option>
                <option value="colorKey">指定颜色剔除</option>
                <option value="none">保留原透明</option>
              </select>
            </label>

            <label className="field-label" style={{ width: 44 }}>
              <span>色值</span>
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

            <label className="field-label" style={{ width: 76 }}>
              <span>容差 {bgTolerance}</span>
              <input
                type="range"
                min={5}
                max={90}
                value={bgTolerance}
                onChange={(e) => setBgTolerance(Number(e.target.value))}
              />
            </label>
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
                <option value="palette">吸附到当前色板</option>
                <option value="none">保持原色</option>
              </select>
            </label>

            <label className="field-label">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>颜色上限</span>
                <span className="mono">{colorCount} 色</span>
              </div>
              <input
                type="range"
                min={4}
                max={128}
                value={colorCount}
                onChange={(e) => setColorCount(Number(e.target.value))}
                disabled={quantizeMode !== 'medianCut'}
              />
            </label>
          </div>

          <label className="field-label">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>有序抖动强度</span>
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

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={autoCropSubject}
                onChange={(e) => setAutoCropSubject(e.target.checked)}
              />
              <span>裁剪主体</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={keepAspectRatio}
                onChange={(e) => setKeepAspectRatio(e.target.checked)}
              />
              <span>保持比例</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={alignBottomCenter}
                onChange={(e) => setAlignBottomCenter(e.target.checked)}
              />
              <span>底部居中</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={cleanupOrphans}
                onChange={(e) => setCleanupOrphans(e.target.checked)}
              />
              <span>去杂点</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={autoOutline}
                onChange={(e) => setAutoOutline(e.target.checked)}
              />
              <span>自动描边</span>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn-surface"
              style={{ flex: 1 }}
              disabled={pixelizedPreview.length === 0}
              onClick={() => importPixelizedFrames(pixelizedPreview, 'append', '导入动作')}
            >
              <span>追加帧</span>
            </button>
            <button
              className="btn-surface"
              style={{ flex: 1 }}
              disabled={pixelizedPreview.length === 0}
              onClick={() =>
                importPixelizedFrames(pixelizedPreview, 'replace', {
                  tagName: '像素化导入',
                  syncPalette: true,
                })
              }
            >
              <ImagePlus size={13} />
              <span>替换画布</span>
            </button>
          </div>

          <button
            className="btn-primary"
            disabled={pixelizedPreview.length === 0}
            onClick={() =>
              importPixelizedAndAnimate(pixelizedPreview[0], {
                targetWidth: project.width,
                targetHeight: project.height,
                action: 'full_pack',
                syncPalette: true,
                preserveOutline: autoOutline,
              })
            }
          >
            <Wand2 size={14} />
            <span>导入并生成全套连续动作帧</span>
          </button>
        </div>
      ) : (
        <div className="panel-section">
          <div className="section-title">
            <span>AI 图像生成 (自动像素化)</span>
            <button
              className="btn-surface"
              style={{ padding: '2px 7px', fontSize: 10.5 }}
              onClick={() => openAiSettingsModal('image')}
            >
              <Cpu size={11} />
              <span>统一配置 AI 服务</span>
            </button>
          </div>

          <div
            style={{
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              padding: '7px 9px',
              fontSize: 11,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}>
                {getImageProviderLabel(activeAiConfig.provider)}
              </span>
              <span
                style={{
                  color:
                    !requiresImageApiKey(activeAiConfig.provider) || activeAiConfig.apiKey.trim()
                      ? '#34d399'
                      : '#fbbf24',
                }}
              >
                {!requiresImageApiKey(activeAiConfig.provider) || activeAiConfig.apiKey.trim()
                  ? '已就绪'
                  : '未填 Key'}
              </span>
            </div>
            <div className="mono" style={{ color: 'var(--text-secondary)', fontSize: 10.5 }}>
              模型: {activeAiConfig.model}
            </div>
            <div
              className="mono"
              style={{ color: 'var(--text-muted)', fontSize: 10, wordBreak: 'break-all' }}
            >
              {resolveAiImageRequestUrl(activeAiConfig, false, true)}
            </div>
          </div>

          <div className="form-grid-2">
            <label className="field-label">
              <span>生成模式</span>
              <select
                value={aiMode}
                onChange={(e) => setAiMode(e.target.value as 'sprite' | 'spritesheet')}
              >
                <option value="sprite">单个像素素材</option>
                <option value="spritesheet">1×N 连续动作精灵表</option>
              </select>
            </label>

            {aiMode === 'spritesheet' && (
              <label className="field-label">
                <span>动作帧数</span>
                <input
                  type="number"
                  min={2}
                  max={8}
                  value={aiSheetFrames}
                  onChange={(e) => setAiSheetFrames(Math.max(2, Number(e.target.value) || 4))}
                />
              </label>
            )}
          </div>

          <label className="field-label">
            <span>画面描述词 (支持中/英文)</span>
            <textarea
              rows={3}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
            />
          </label>

          {(activeAiConfig.provider === 'gemini' ||
            activeAiConfig.provider === 'openai' ||
            activeAiConfig.provider === 'sd_webui' ||
            activeAiConfig.provider === 'comfyui') && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <label className="field-label">
                <span>参考图 (图生图 / 角色一致性)</span>
                <select
                  value={refSource}
                  onChange={(e) =>
                    setRefSource(e.target.value as 'none' | 'canvas' | 'file')
                  }
                >
                  <option value="none">不使用参考图 (文生图)</option>
                  <option value="canvas">使用当前画布作为参考图</option>
                  <option value="file">上传外部图片作为参考图</option>
                </select>
              </label>
              {refSource === 'file' && (
                <>
                  <button
                    className="btn-surface"
                    onClick={() => refFileInputRef.current?.click()}
                  >
                    <Upload size={12} />
                    <span>
                      {externalRefBase64 ? '已选参考图 (点击更换)' : '选择参考图片文件'}
                    </span>
                  </button>
                  <input
                    ref={refFileInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleRefFileUpload}
                  />
                </>
              )}
            </div>
          )}

          <button
            className="btn-magic"
            disabled={isGeneratingAi || !aiPrompt.trim()}
            onClick={handleGenerateAi}
          >
            <Sparkles size={14} />
            <span>{isGeneratingAi ? '正在请求 AI 生成...' : 'AI 生成并送入像素化'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
