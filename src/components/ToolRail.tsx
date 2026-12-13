import React from 'react';
import {
  ArrowLeftRight,
  Circle,
  Contrast,
  Eraser,
  Grid2X2,
  Minus,
  Move,
  PaintBucket,
  Pencil,
  Pipette,
  Square,
  SquareDashed,
} from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import type { ToolType } from '../types/project';

const TOOLS: Array<{
  id: ToolType;
  label: string;
  kbd: string;
  icon: React.ReactNode;
}> = [
  { id: 'pencil', label: '铅笔', kbd: 'B', icon: <Pencil size={16} /> },
  { id: 'eraser', label: '橡皮擦', kbd: 'E', icon: <Eraser size={16} /> },
  { id: 'fill', label: '油漆桶', kbd: 'G', icon: <PaintBucket size={16} /> },
  { id: 'eyedropper', label: '吸管', kbd: 'I', icon: <Pipette size={16} /> },
  { id: 'line', label: '直线', kbd: 'L', icon: <Minus size={16} /> },
  { id: 'rect', label: '矩形', kbd: 'R', icon: <Square size={16} /> },
  { id: 'ellipse', label: '椭圆', kbd: 'O', icon: <Circle size={16} /> },
  { id: 'dither', label: '抖动画笔', kbd: 'D', icon: <Grid2X2 size={16} /> },
  { id: 'shade', label: '明暗笔 (色相偏移)', kbd: 'S', icon: <Contrast size={16} /> },
  { id: 'select', label: '矩形选区', kbd: 'M', icon: <SquareDashed size={16} /> },
  { id: 'move', label: '移动图层', kbd: 'V', icon: <Move size={16} /> },
];

export const ToolRail: React.FC = () => {
  const {
    activeTool,
    setActiveTool,
    primaryColor,
    secondaryColor,
    setPrimaryColor,
    setSecondaryColor,
    swapColors,
  } = useProjectStore();

  return (
    <aside className="tool-rail">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={`tool-btn ${activeTool === t.id ? 'active' : ''}`}
          onClick={() => setActiveTool(t.id)}
          title={`${t.label} (${t.kbd})`}
        >
          {t.icon}
          <span className="tool-kbd">{t.kbd}</span>
        </button>
      ))}

      <div style={{ flex: 1 }} />

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          paddingTop: 8,
          borderTop: '1px solid var(--border-subtle)',
          width: '100%',
        }}
      >
        <div style={{ position: 'relative', width: 36, height: 36 }}>
          <input
            type="color"
            value={secondaryColor}
            onChange={(e) => setSecondaryColor(e.target.value)}
            title="副色 (右键或抖动副色)"
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: 22,
              height: 22,
              padding: 0,
              border: '1px solid var(--border-strong)',
              borderRadius: 4,
              cursor: 'pointer',
              background: 'none',
            }}
          />
          <input
            type="color"
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
            title="主色"
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: 24,
              height: 24,
              padding: 0,
              border: '2px solid var(--text-primary)',
              borderRadius: 4,
              cursor: 'pointer',
              background: 'none',
            }}
          />
        </div>
        <button
          className="btn-surface"
          onClick={swapColors}
          title="切换主/副色 (X)"
          style={{ width: 34, height: 22, padding: 0 }}
        >
          <ArrowLeftRight size={12} />
        </button>
      </div>
    </aside>
  );
};
