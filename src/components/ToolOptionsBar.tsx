import React from 'react';
import {
  AlignCenter,
  Crosshair,
  Eraser,
  FlipHorizontal,
  FlipVertical,
  Sparkles,
  SquareDot,
  SunMoon,
  Trash2,
} from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';

export const ToolOptionsBar: React.FC = () => {
  const {
    activeTool,
    brushSize,
    setBrushSize,
    filledShape,
    setFilledShape,
    contiguousFill,
    setContiguousFill,
    shadeMode,
    setShadeMode,
    applyQuickTransform,
    showPartOverlay,
    setShowPartOverlay,
    showSkeleton,
    setShowSkeleton,
  } = useProjectStore();

  const usesBrushSize =
    activeTool === 'pencil' ||
    activeTool === 'eraser' ||
    activeTool === 'line' ||
    activeTool === 'rect' ||
    activeTool === 'ellipse' ||
    activeTool === 'dither' ||
    activeTool === 'shade';

  return (
    <div className="tool-options-bar">
      {usesBrushSize && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: 'var(--text-secondary)' }}>笔刷</span>
          <input
            type="range"
            min={1}
            max={16}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            style={{ width: 72 }}
          />
          <span className="mono" style={{ width: 24 }}>{brushSize}px</span>
        </div>
      )}

      {(activeTool === 'rect' || activeTool === 'ellipse') && (
        <button
          className={`btn-surface ${filledShape ? 'active' : ''}`}
          onClick={() => setFilledShape(!filledShape)}
        >
          <span>{filledShape ? '实心填充' : '仅描边'}</span>
        </button>
      )}

      {activeTool === 'fill' && (
        <button
          className={`btn-surface ${contiguousFill ? 'active' : ''}`}
          onClick={() => setContiguousFill(!contiguousFill)}
        >
          <span>{contiguousFill ? '相邻区域填充' : '全局同色替换'}</span>
        </button>
      )}

      {activeTool === 'shade' && (
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`btn-surface ${shadeMode === 'darken' ? 'active' : ''}`}
            onClick={() => setShadeMode('darken')}
          >
            <span>变暗 (冷色偏移)</span>
          </button>
          <button
            className={`btn-surface ${shadeMode === 'lighten' ? 'active' : ''}`}
            onClick={() => setShadeMode('lighten')}
          >
            <span>提亮 (暖色偏移)</span>
          </button>
        </div>
      )}

      <div className="divider-v" />

      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('flipH')}
          title="水平翻转当前图层"
        >
          <FlipHorizontal size={13} />
          <span>水平翻转</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('flipV')}
          title="垂直翻转当前图层"
        >
          <FlipVertical size={13} />
          <span>垂直翻转</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('center')}
          title="水平居中并贴合地面"
        >
          <AlignCenter size={13} />
          <span>居中落地</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('outline')}
          title="自动添加 1px 像素描边"
        >
          <SquareDot size={13} />
          <span>自动描边</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('shade')}
          title="自动左上高光 / 右下冷阴影"
        >
          <SunMoon size={13} />
          <span>自动明暗</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('cleanup')}
          title="清除孤立 1px 噪点"
        >
          <Sparkles size={13} />
          <span>去杂点</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => applyQuickTransform('clear')}
          title="清空当前图层"
        >
          <Trash2 size={13} />
          <span>清空</span>
        </button>
      </div>

      <div style={{ flex: 1 }} />

      <button
        className={`btn-surface ${showSkeleton ? 'active' : ''}`}
        onClick={() => setShowSkeleton(!showSkeleton)}
        title="显示并拖动微调 2D 骨骼关节点"
      >
        <Crosshair size={13} />
        <span>骨骼编辑</span>
      </button>

      <button
        className={`btn-surface ${showPartOverlay ? 'active' : ''}`}
        onClick={() => setShowPartOverlay(!showPartOverlay)}
        title="显示自动动作引擎识别的身体部件分布"
      >
        <Eraser size={13} style={{ display: 'none' }} />
        <span>部件分割视图</span>
      </button>
    </div>
  );
};
