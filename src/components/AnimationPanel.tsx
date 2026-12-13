import React, { useState } from 'react';
import {
  Bot,
  Clapperboard,
  Crosshair,
  Layers,
  RotateCcw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  bufferToPngBase64,
  buildActionSheetPrompt,
  generateAiImage,
  getImageProviderLabel,
  requiresImageApiKey,
} from '../engine/aiGenerator';
import { extractDiverseReferencePalette } from '../engine/palettes';
import { compositeLayers } from '../engine/pixelBuffer';
import {
  autoSliceSpriteSheet,
  loadImageDataFromSource,
  type ColorLockMode,
} from '../engine/pixelizer';
import { ACTION_PRESETS, useProjectStore } from '../store/useProjectStore';
import type {
  ActionType,
  AnimationEngineMode,
  SegmentationMode,
} from '../types/project';

export const AnimationPanel: React.FC = () => {
  const {
    project,
    activeFrameIndex,
    applyGeneratedAnimation,
    applyFullActionPack,
    interpolateActiveWithNext,
    importPixelizedFrames,
    showPartOverlay,
    setShowPartOverlay,
    showSkeleton,
    setShowSkeleton,
    resetActiveFrameSkeleton,
    showToast,
    activeAiConfig,
    openAiSettingsModal,
  } = useProjectStore();

  const [action, setAction] = useState<ActionType>('walk');
  const [frameCount, setFrameCount] = useState(6);
  const [intensity, setIntensity] = useState(1.0);
  const [includeVfx, setIncludeVfx] = useState(true);
  const [preserveOutline, setPreserveOutline] = useState(true);
  const [segmentationMode, setSegmentationMode] = useState<SegmentationMode>('auto');
  const [engineMode, setEngineMode] = useState<AnimationEngineMode>('auto');
  const [facing, setFacing] = useState<'right' | 'left'>('right');
  const [insertMode, setInsertMode] = useState<'replace' | 'appendTag'>('replace');

  const [packActions, setPackActions] = useState<ActionType[]>([
    'idle',
    'walk',
    'jump',
    'attack',
    'hurt',
    'death',
  ]);
  const [inBetweenCount, setInBetweenCount] = useState(2);

  const [aiNotes, setAiNotes] = useState('');
  const [colorLockMode, setColorLockMode] = useState<ColorLockMode>('transfer_soft');
  const [isAiRedrawing, setIsAiRedrawing] = useState(false);

  const selectedPreset = ACTION_PRESETS.find((p) => p.id === action) ?? ACTION_PRESETS[0];

  const handleSelectAction = (id: ActionType) => {
    setAction(id);
    const p = ACTION_PRESETS.find((x) => x.id === id);
    if (p) setFrameCount(p.defaultFrames);
  };

  const togglePackAction = (id: ActionType) => {
    setPackActions((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleAiRedrawAction = async () => {
    if (requiresImageApiKey(activeAiConfig.provider) && !activeAiConfig.apiKey.trim()) {
      showToast('请先在统一 AI 服务中心配置 API Key');
      openAiSettingsModal('image');
      return;
    }
    const baseFrame = project.frames[activeFrameIndex] ?? project.frames[0];
    if (!baseFrame) return;

    setIsAiRedrawing(true);
    try {
      const comp = compositeLayers(baseFrame.layers, project.width, project.height);
      const refBase64 = bufferToPngBase64(comp, project.width, project.height, {
        matteHex: '#ffffff',
        minDimension: 512,
      });
      const refPalette = extractDiverseReferencePalette(comp, 128);
      const prompt = buildActionSheetPrompt(action, frameCount, aiNotes, refPalette);

      const dataUrl = await generateAiImage(activeAiConfig, prompt, refBase64);
      const imgData = await loadImageDataFromSource(dataUrl);
      const sliced = autoSliceSpriteSheet(
        imgData,
        frameCount,
        {
          targetWidth: project.width,
          targetHeight: project.height,
          bgTolerance: 42,
          cleanupOrphans: true,
          outlineStyle: 'none',
          referencePixels: comp,
          colorLockMode,
        },
        refPalette,
      );

      importPixelizedFrames(
        sliced,
        insertMode === 'replace' ? 'replace' : 'append',
        { tagName: `${selectedPreset.label}(AI重绘)` },
      );
      showToast(`AI 重绘完成，已自动切分 ${sliced.length} 帧并完成 LAB 校色`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 参考图重绘失败');
    } finally {
      setIsAiRedrawing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="panel-section">
        <div className="section-title">
          <span>自动连续动作帧合成</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className={`btn-surface ${showSkeleton ? 'active' : ''}`}
              style={{ padding: '2px 6px', fontSize: 10 }}
              onClick={() => setShowSkeleton(!showSkeleton)}
              title="在画布上显示并拖动调整骨骼关节点 (骨骼模式下生效)"
            >
              <Crosshair size={11} />
              <span>{showSkeleton ? '隐藏骨骼' : '骨骼微调'}</span>
            </button>
            <button
              className={`btn-surface ${showPartOverlay ? 'active' : ''}`}
              style={{ padding: '2px 6px', fontSize: 10 }}
              onClick={() => setShowPartOverlay(!showPartOverlay)}
            >
              {showPartOverlay ? '隐藏部件' : '部件视图'}
            </button>
          </div>
        </div>

        <label className="field-label">
          <span>驱动引擎</span>
          <select
            value={engineMode}
            onChange={(e) => setEngineMode(e.target.value as AnimationEngineMode)}
          >
            <option value="auto">智能自动 (高精度保形 / 简模骨骼)</option>
            <option value="preserve">精细保形 2.5D (推荐高精度/披风/手持道具)</option>
            <option value="skeletal">2D 骨骼蒙皮 (适合简洁分体角色)</option>
          </select>
        </label>

        {showSkeleton && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '5px 7px',
              borderRadius: 5,
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.35)',
              fontSize: 11,
            }}
          >
            <span style={{ color: 'var(--accent)' }}>
              拖动蓝点调整关节，将自动使用 2D 骨骼蒙皮
            </span>
            <button
              className="btn-surface"
              style={{ padding: '2px 6px', fontSize: 10, flexShrink: 0 }}
              onClick={() => resetActiveFrameSkeleton(segmentationMode)}
              title="按当前角色轮廓重新自动识别骨骼"
            >
              <RotateCcw size={10} />
              <span>重识</span>
            </button>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
          {ACTION_PRESETS.map((p) => (
            <button
              key={p.id}
              className={`btn-surface ${action === p.id ? 'active' : ''}`}
              style={{
                padding: '6px 4px',
                fontSize: 11,
                borderLeft: `3px solid ${p.tagColor}`,
                justifyContent: 'flex-start',
              }}
              onClick={() => handleSelectAction(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
          {selectedPreset.description}
        </div>

        <div className="form-grid-2">
          <label className="field-label">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>生成帧数</span>
              <span className="mono">{frameCount} 帧</span>
            </div>
            <input
              type="range"
              min={2}
              max={12}
              value={frameCount}
              onChange={(e) => setFrameCount(Number(e.target.value))}
            />
          </label>

          <label className="field-label">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>动作幅度</span>
              <span className="mono">{intensity.toFixed(1)}×</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.8}
              step={0.1}
              value={intensity}
              onChange={(e) => setIntensity(Number(e.target.value))}
            />
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr 1fr', gap: 6 }}>
          <label className="field-label">
            <span>形态识别</span>
            <select
              value={segmentationMode}
              onChange={(e) => setSegmentationMode(e.target.value as SegmentationMode)}
            >
              <option value="auto">智能识别</option>
              <option value="humanoid">人形角色</option>
              <option value="quadruped">四足兽型</option>
              <option value="slime">史莱姆/软体</option>
              <option value="floating">幽灵/漂浮</option>
              <option value="whole">整体/地砖</option>
            </select>
          </label>

          <label className="field-label">
            <span>角色朝向</span>
            <select
              value={facing}
              onChange={(e) => setFacing(e.target.value as 'right' | 'left')}
            >
              <option value="right">朝右 →</option>
              <option value="left">← 朝左</option>
            </select>
          </label>

          <label className="field-label">
            <span>输出方式</span>
            <select
              value={insertMode}
              onChange={(e) => setInsertMode(e.target.value as 'replace' | 'appendTag')}
            >
              <option value="replace">替换时间轴</option>
              <option value="appendTag">追加标签</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 12, fontSize: 11 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeVfx}
              onChange={(e) => setIncludeVfx(e.target.checked)}
            />
            <span>像素特效 (剑气/扬尘/火花)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={preserveOutline}
              onChange={(e) => setPreserveOutline(e.target.checked)}
            />
            <span>补齐轮廓描边</span>
          </label>
        </div>

        <button
          className="btn-primary"
          onClick={() =>
            applyGeneratedAnimation(
              {
                action,
                frameCount,
                intensity,
                includeVfx,
                preserveOutline,
                segmentationMode,
                engineMode,
                facing,
              },
              insertMode,
            )
          }
          style={{ width: '100%', padding: '8px 12px' }}
        >
          <Wand2 size={14} />
          <span>立即生成「{selectedPreset.label}」连续帧</span>
        </button>
      </div>

      {/* AI Reference Redraw Section for true multi-angle pose generation */}
      <div className="panel-section">
        <div className="section-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Bot size={13} color="var(--magic)" />
            AI 参考图重绘 (真多姿态/转身)
          </span>
          <button
            className="btn-surface"
            style={{ padding: '2px 6px', fontSize: 10 }}
            onClick={() => openAiSettingsModal('image')}
          >
            {getImageProviderLabel(activeAiConfig.provider)} · 配置 AI 服务
          </button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
          对于高精度披风/手持道具角色，若需真正侧身迈步或大幅换姿势，可用当前画布作参考图让 AI 重绘精灵表并自动切分锁定色板。
        </div>
        <label className="field-label">
          <span>色彩还原策略</span>
          <select
            value={colorLockMode}
            onChange={(e) => setColorLockMode(e.target.value as ColorLockMode)}
          >
            <option value="transfer_soft">LAB校色 + 智能锁原图色板 (推荐)</option>
            <option value="strict_palette">LAB校色 + 严格锁原图全色板</option>
            <option value="transfer_only">仅 LAB 全局校色 (不强制减色)</option>
            <option value="none">保留 AI 原始输出色彩</option>
          </select>
        </label>
        <input
          type="text"
          value={aiNotes}
          onChange={(e) => setAiNotes(e.target.value)}
          placeholder="可选补充描述 (如: side profile running, lantern glowing)"
        />
        <button
          className="btn-magic"
          disabled={isAiRedrawing}
          onClick={handleAiRedrawAction}
        >
          <Sparkles size={14} />
          <span>
            {isAiRedrawing
              ? 'AI 重绘与自动切分中...'
              : `AI 重绘「${selectedPreset.label}」(${frameCount}帧)`}
          </span>
        </button>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>一键生成全套游戏动作包</span>
          <Clapperboard size={13} />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {ACTION_PRESETS.filter((p) => p.id !== 'ambient').map((p) => {
            const on = packActions.includes(p.id);
            return (
              <button
                key={p.id}
                className={`btn-surface ${on ? 'active' : ''}`}
                style={{ padding: '3px 7px', fontSize: 11 }}
                onClick={() => togglePackAction(p.id)}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <button
          className="btn-surface"
          style={{ borderColor: 'var(--accent)', color: 'var(--accent)', fontWeight: 700 }}
          disabled={packActions.length === 0}
          onClick={() =>
            applyFullActionPack(packActions, {
              intensity,
              includeVfx,
              preserveOutline,
              segmentationMode,
              engineMode,
              facing,
            })
          }
        >
          <Sparkles size={14} />
          <span>一键生成 {packActions.length} 组完整动作序列</span>
        </button>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>关键帧智能补帧 (当前帧 → 下一帧)</span>
          <Layers size={13} />
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>插入数量</span>
          <input
            type="number"
            min={1}
            max={6}
            value={inBetweenCount}
            onChange={(e) => setInBetweenCount(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
            style={{ width: 54 }}
            className="mono"
          />
          <button
            className="btn-surface"
            style={{ flex: 1 }}
            onClick={() => interpolateActiveWithNext(inBetweenCount)}
          >
            <span>生成过渡中间帧</span>
          </button>
        </div>
      </div>
    </div>
  );
};
