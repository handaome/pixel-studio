import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Ghost,
  Pause,
  Play,
  Plus,
  Tag,
  Trash2,
} from 'lucide-react';
import { compositeLayers } from '../engine/pixelBuffer';
import { useProjectStore } from '../store/useProjectStore';
import type { Frame } from '../types/project';

const FrameThumb: React.FC<{
  frame: Frame;
  width: number;
  height: number;
}> = ({ frame, width, height }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const comp = compositeLayers(frame.layers, width, height);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(comp), width, height), 0, 0);
  }, [frame, width, height]);

  return (
    <canvas
      ref={ref}
      className="pixelated checker-bg"
      style={{ width: 52, height: 52, borderRadius: 4, display: 'block' }}
    />
  );
};

export const TimelinePanel: React.FC = () => {
  const {
    project,
    activeFrameIndex,
    setActiveFrameIndex,
    addFrame,
    duplicateFrame,
    deleteFrame,
    moveFrame,
    setFrameDuration,
    addTag,
    deleteTag,
    activeTagId,
    setActiveTagId,
    isPlaying,
    setIsPlaying,
    onionSkin,
    setOnionSkin,
  } = useProjectStore();

  const [showTagCreator, setShowTagCreator] = useState(false);
  const [newTagName, setNewTagName] = useState('自定义动作');

  const activeFrame = project.frames[activeFrameIndex] ?? project.frames[0];

  return (
    <footer className="timeline-panel">
      <div className="timeline-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            className={`btn-surface ${isPlaying ? 'active' : ''}`}
            onClick={() => setIsPlaying(!isPlaying)}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            <span>{isPlaying ? '暂停' : '播放'}</span>
          </button>

          <button className="btn-surface" onClick={addFrame} title="在当前帧后插入空白帧">
            <Plus size={13} />
            <span>新增帧</span>
          </button>
          <button
            className="btn-surface"
            onClick={() => duplicateFrame(activeFrameIndex)}
            title="复制当前帧"
          >
            <Copy size={13} />
            <span>复制帧</span>
          </button>
          <button
            className="btn-surface"
            onClick={() => moveFrame(activeFrameIndex, activeFrameIndex - 1)}
            disabled={activeFrameIndex <= 0}
            title="左移一帧"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            className="btn-surface"
            onClick={() => moveFrame(activeFrameIndex, activeFrameIndex + 1)}
            disabled={activeFrameIndex >= project.frames.length - 1}
            title="右移一帧"
          >
            <ChevronRight size={13} />
          </button>
          <button
            className="btn-surface"
            onClick={() => deleteFrame(activeFrameIndex)}
            disabled={project.frames.length <= 1}
            title="删除当前帧"
          >
            <Trash2 size={13} />
          </button>

          <div className="divider-v" />

          <button
            className={`btn-surface ${onionSkin.enabled ? 'active' : ''}`}
            onClick={() => setOnionSkin({ ...onionSkin, enabled: !onionSkin.enabled })}
            title="洋葱皮叠影 (前后帧参考)"
          >
            <Ghost size={13} />
            <span>洋葱皮</span>
          </button>

          {activeFrame && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)' }}>
              <span>帧时长</span>
              <input
                type="number"
                min={30}
                max={3000}
                step={10}
                value={activeFrame.durationMs}
                onChange={(e) => setFrameDuration(activeFrameIndex, Number(e.target.value) || 120)}
                className="mono"
                style={{ width: 60, padding: '2px 5px' }}
              />
              <span>ms</span>
            </label>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {showTagCreator ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                style={{ width: 92, padding: '2px 6px' }}
              />
              <button
                className="btn-primary"
                style={{ padding: '3px 8px' }}
                onClick={() => {
                  addTag(newTagName, activeFrameIndex, project.frames.length - 1, '#38bdf8', true);
                  setShowTagCreator(false);
                }}
              >
                确定
              </button>
              <button
                className="btn-surface"
                style={{ padding: '3px 6px' }}
                onClick={() => setShowTagCreator(false)}
              >
                取消
              </button>
            </div>
          ) : (
            <button
              className="btn-surface"
              onClick={() => setShowTagCreator(true)}
              title="从当前帧到末帧标记动作片段"
            >
              <Tag size={12} />
              <span>新建动作标签</span>
            </button>
          )}
        </div>
      </div>

      <div className="timeline-strip">
        {project.tags.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minHeight: 20 }}>
            {project.tags.map((tag) => {
              const isSelected = activeTagId === tag.id;
              return (
                <div
                  key={tag.id}
                  onClick={() => {
                    setActiveTagId(isSelected ? null : tag.id);
                    setActiveFrameIndex(tag.fromFrame);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: isSelected ? tag.color : 'rgba(255,255,255,0.06)',
                    color: isSelected ? '#09101a' : 'var(--text-primary)',
                    border: `1px solid ${tag.color}`,
                    flexShrink: 0,
                  }}
                >
                  <span>
                    {tag.name} ({tag.fromFrame + 1}-{tag.toFrame + 1})
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteTag(tag.id);
                    }}
                    style={{ padding: 0, color: 'inherit', opacity: 0.75 }}
                    title="移除标签"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {project.frames.map((frame, idx) => {
            const active = idx === activeFrameIndex;
            const ownerTag = project.tags.find(
              (t) => idx >= t.fromFrame && idx <= t.toFrame,
            );
            return (
              <div
                key={frame.id}
                onClick={() => setActiveFrameIndex(idx)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 2,
                  padding: 4,
                  borderRadius: 6,
                  cursor: 'pointer',
                  flexShrink: 0,
                  background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  border: active
                    ? '2px solid var(--accent)'
                    : '1px solid var(--border-subtle)',
                  borderTop: ownerTag
                    ? `3px solid ${ownerTag.color}`
                    : active
                      ? '2px solid var(--accent)'
                      : '1px solid var(--border-subtle)',
                }}
              >
                <FrameThumb frame={frame} width={project.width} height={project.height} />
                <span
                  className="mono"
                  style={{
                    fontSize: 10,
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    maxWidth: 54,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {idx + 1}. {frame.name}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </footer>
  );
};
