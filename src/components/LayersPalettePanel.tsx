import React, { useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Pipette,
  Plus,
  Trash2,
  Unlock,
} from 'lucide-react';
import { generateHueShiftedRamp } from '../engine/palettes';
import { PALETTE_PRESETS, useProjectStore } from '../store/useProjectStore';
import type { BlendMode } from '../types/project';

export const LayersPalettePanel: React.FC = () => {
  const {
    project,
    activeFrameIndex,
    activeLayerIndex,
    setActiveLayerIndex,
    addLayer,
    duplicateLayer,
    deleteLayer,
    moveLayer,
    mergeLayerDown,
    updateLayerMeta,
    primaryColor,
    setPrimaryColor,
    setSecondaryColor,
    setPalette,
    extractPaletteFromActive,
  } = useProjectStore();

  const frame = project.frames[activeFrameIndex] ?? project.frames[0];
  const layers = frame?.layers ?? [];
  const activeLayer = layers[activeLayerIndex];

  const hueRamp = useMemo(() => generateHueShiftedRamp(primaryColor, 5), [primaryColor]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="panel-section">
        <div className="section-title">
          <span>图层管理 (当前帧)</span>
          <div style={{ display: 'flex', gap: 3 }}>
            <button
              className="btn-surface"
              style={{ padding: '2px 5px' }}
              onClick={addLayer}
              title="新建图层"
            >
              <Plus size={12} />
            </button>
            <button
              className="btn-surface"
              style={{ padding: '2px 5px' }}
              onClick={() => duplicateLayer(activeLayerIndex)}
              title="复制图层"
            >
              <Copy size={12} />
            </button>
            <button
              className="btn-surface"
              style={{ padding: '2px 5px' }}
              onClick={() => mergeLayerDown(activeLayerIndex)}
              disabled={activeLayerIndex <= 0}
              title="向下合并图层"
            >
              <Layers size={12} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column-reverse', gap: 4 }}>
          {layers.map((l, idx) => {
            const isSel = idx === activeLayerIndex;
            return (
              <div
                key={l.id}
                onClick={() => setActiveLayerIndex(idx)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '5px 6px',
                  borderRadius: 5,
                  cursor: 'pointer',
                  background: isSel ? 'var(--accent-soft)' : 'var(--bg-input)',
                  border: isSel
                    ? '1px solid rgba(56, 189, 248, 0.5)'
                    : '1px solid var(--border-subtle)',
                }}
              >
                <button
                  style={{ padding: 2 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLayerMeta(idx, { visible: !l.visible });
                  }}
                  title={l.visible ? '隐藏图层' : '显示图层'}
                >
                  {l.visible ? <Eye size={13} /> : <EyeOff size={13} color="#64748b" />}
                </button>
                <button
                  style={{ padding: 2 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLayerMeta(idx, { locked: !l.locked });
                  }}
                  title={l.locked ? '解锁图层' : '锁定图层'}
                >
                  {l.locked ? <Lock size={12} color="#f59e0b" /> : <Unlock size={12} />}
                </button>
                <span style={{ flex: 1, fontSize: 11, fontWeight: isSel ? 700 : 500 }}>
                  {l.name}
                </span>
                <button
                  style={{ padding: 2 }}
                  disabled={idx >= layers.length - 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    moveLayer(idx, idx + 1);
                  }}
                  title="上移"
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  style={{ padding: 2 }}
                  disabled={idx <= 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    moveLayer(idx, idx - 1);
                  }}
                  title="下移"
                >
                  <ArrowDown size={12} />
                </button>
                <button
                  style={{ padding: 2 }}
                  disabled={layers.length <= 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteLayer(idx);
                  }}
                  title="删除图层"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>

        {activeLayer && (
          <div className="form-grid-2" style={{ marginTop: 4 }}>
            <label className="field-label">
              <span>混合模式</span>
              <select
                value={activeLayer.blendMode}
                onChange={(e) =>
                  updateLayerMeta(activeLayerIndex, { blendMode: e.target.value as BlendMode })
                }
              >
                <option value="normal">正常 (Normal)</option>
                <option value="multiply">正片叠底 (Multiply)</option>
                <option value="add">线性减淡 (Add)</option>
              </select>
            </label>
            <label className="field-label">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>不透明度</span>
                <span className="mono">{Math.round(activeLayer.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={activeLayer.opacity}
                onChange={(e) =>
                  updateLayerMeta(activeLayerIndex, { opacity: Number(e.target.value) })
                }
              />
            </label>
          </div>
        )}
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>游戏色板 & 色相偏移色阶</span>
          <button
            className="btn-surface"
            style={{ padding: '2px 6px', fontSize: 10 }}
            onClick={extractPaletteFromActive}
            title="从当前画布提取颜色"
          >
            <Pipette size={11} />
            <span>从画布提取</span>
          </button>
        </div>

        <select
          value={project.paletteName}
          onChange={(e) => {
            const preset = PALETTE_PRESETS.find((p) => p.name === e.target.value);
            if (preset) setPalette(preset.name, preset.colors);
          }}
        >
          {PALETTE_PRESETS.map((p) => (
            <option key={p.id} value={p.name}>
              {p.name}
            </option>
          ))}
          {!PALETTE_PRESETS.some((p) => p.name === project.paletteName) && (
            <option value={project.paletteName}>{project.paletteName}</option>
          )}
        </select>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 3 }}>
          {project.palette.map((hex, i) => {
            const active = primaryColor.toLowerCase() === hex.toLowerCase();
            return (
              <button
                key={`${hex}_${i}`}
                onClick={() => setPrimaryColor(hex)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSecondaryColor(hex);
                }}
                title={`${hex} (左键主色 / 右键副色)`}
                style={{
                  height: 22,
                  background: hex,
                  borderRadius: 3,
                  border: active ? '2px solid #ffffff' : '1px solid rgba(255,255,255,0.12)',
                }}
              />
            );
          })}
        </div>

        <div style={{ marginTop: 4 }}>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
            当前主色色阶 (冷暗部 → 暖高光)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
            {hueRamp.map((hex, idx) => (
              <button
                key={`${hex}_${idx}`}
                onClick={() => setPrimaryColor(hex)}
                style={{
                  height: 22,
                  background: hex,
                  borderRadius: 4,
                  border: '1px solid rgba(255,255,255,0.2)',
                }}
                title={`点击选用 ${hex}`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
