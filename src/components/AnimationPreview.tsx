import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { compositeLayers } from '../engine/pixelBuffer';
import { useProjectStore } from '../store/useProjectStore';

type BgMode = 'checker' | 'dark' | 'meadow' | 'sky';

export const AnimationPreview: React.FC = () => {
  const {
    project,
    isPlaying,
    setIsPlaying,
    activeTagId,
    setActiveTagId,
    setFps,
  } = useProjectStore();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playIdx, setPlayIdx] = useState(0);
  const [bgMode, setBgMode] = useState<BgMode>('checker');

  const activeRange = useMemo(() => {
    const total = project.frames.length;
    if (total === 0) return { start: 0, end: 0 };
    if (activeTagId) {
      const tag = project.tags.find((t) => t.id === activeTagId);
      if (tag) {
        return {
          start: Math.max(0, Math.min(total - 1, tag.fromFrame)),
          end: Math.max(0, Math.min(total - 1, tag.toFrame)),
        };
      }
    }
    return { start: 0, end: total - 1 };
  }, [project.frames.length, project.tags, activeTagId]);

  useEffect(() => {
    setPlayIdx((cur) => {
      if (cur < activeRange.start || cur > activeRange.end) return activeRange.start;
      return cur;
    });
  }, [activeRange.start, activeRange.end]);

  useEffect(() => {
    if (!isPlaying || project.frames.length <= 1) return;
    const frame = project.frames[playIdx];
    const delay = Math.max(30, frame?.durationMs ?? Math.round(1000 / project.fps));
    const timer = window.setTimeout(() => {
      setPlayIdx((cur) => (cur >= activeRange.end ? activeRange.start : cur + 1));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isPlaying, playIdx, project.frames, project.fps, activeRange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const frame = project.frames[playIdx] ?? project.frames[0];
    if (!frame) return;

    const w = project.width;
    const h = project.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const comp = compositeLayers(frame.layers, w, h);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(comp), w, h), 0, 0);
  }, [project.frames, project.width, project.height, playIdx]);

  const bgStyle: React.CSSProperties =
    bgMode === 'dark'
      ? { background: '#0b0e14' }
      : bgMode === 'meadow'
        ? { background: 'linear-gradient(180deg, #1d3557 0%, #2d6a4f 68%, #1b4332 100%)' }
        : bgMode === 'sky'
          ? { background: 'linear-gradient(180deg, #38bdf8 0%, #bae6fd 100%)' }
          : {};

  return (
    <div className="preview-card">
      <div className="section-title" style={{ marginBottom: 6 }}>
        <span>实时动作预览</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <select
            value={activeTagId ?? ''}
            onChange={(e) => setActiveTagId(e.target.value || null)}
            aria-label="预览动作片段"
            style={{ padding: '2px 5px', fontSize: 11, maxWidth: 110 }}
          >
            <option value="">全部帧 ({project.frames.length})</option>
            {project.tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.toFrame - t.fromFrame + 1}帧)
              </option>
            ))}
          </select>
          <select
            value={bgMode}
            onChange={(e) => setBgMode(e.target.value as BgMode)}
            aria-label="预览背景"
            style={{ padding: '2px 5px', fontSize: 11 }}
          >
            <option value="checker">棋盘</option>
            <option value="dark">暗夜</option>
            <option value="meadow">草地</option>
            <option value="sky">晴空</option>
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div
          className={bgMode === 'checker' ? 'checker-bg' : ''}
          style={{
            width: 112,
            height: 112,
            borderRadius: 6,
            border: '1px solid var(--border-strong)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            overflow: 'hidden',
            ...bgStyle,
          }}
        >
          <canvas
            ref={canvasRef}
            className="pixelated"
            style={{ width: 96, height: 96, objectFit: 'contain' }}
          />
        </div>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className={`btn-surface ${isPlaying ? 'active' : ''}`}
              onClick={() => setIsPlaying(!isPlaying)}
              style={{ flex: 1 }}
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              <span>{isPlaying ? '暂停' : '播放'}</span>
            </button>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {playIdx + 1}/{project.frames.length}
            </span>
          </div>

          <label className="field-label">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>帧率 (FPS)</span>
              <span className="mono">{project.fps} FPS</span>
            </div>
            <input
              type="range"
              min={1}
              max={24}
              value={project.fps}
              onChange={(e) => setFps(Number(e.target.value))}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
