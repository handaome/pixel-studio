import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
}

const PRESETS = [16, 32, 48, 64, 96, 128, 192, 256];

export const NewProjectModal: React.FC<NewProjectModalProps> = ({ open, onClose }) => {
  const { project, createNewProject, resizeProjectCanvas } = useProjectStore();

  const [name, setName] = useState(project.name);
  const [width, setWidth] = useState(project.width);
  const [height, setHeight] = useState(project.height);
  const [resizeMode, setResizeMode] = useState<'crop' | 'scale'>('crop');

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(440px, 95vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>新建工程 / 调整画布尺寸</span>
          <button className="btn-surface" onClick={onClose} style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <label className="field-label">
            <span>工程名称</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          <div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 5 }}>
              常用游戏像素规格
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {PRESETS.map((sz) => (
                <button
                  key={sz}
                  className={`btn-surface mono ${width === sz && height === sz ? 'active' : ''}`}
                  onClick={() => {
                    setWidth(sz);
                    setHeight(sz);
                  }}
                >
                  {sz}×{sz}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid-2">
            <label className="field-label">
              <span>宽度 (8 - 512)</span>
              <input
                type="number"
                min={8}
                max={512}
                value={width}
                onChange={(e) => setWidth(Math.max(8, Math.min(512, Number(e.target.value) || 32)))}
                className="mono"
              />
            </label>
            <label className="field-label">
              <span>高度 (8 - 512)</span>
              <input
                type="number"
                min={8}
                max={512}
                value={height}
                onChange={(e) => setHeight(Math.max(8, Math.min(512, Number(e.target.value) || 32)))}
                className="mono"
              />
            </label>
          </div>

          <label className="field-label">
            <span>调整现有画布方式 (保留已有图案时)</span>
            <select
              value={resizeMode}
              onChange={(e) => setResizeMode(e.target.value as 'crop' | 'scale')}
            >
              <option value="crop">居中裁剪 / 扩边 (保持原像素清晰)</option>
              <option value="scale">最近邻整图缩放</option>
            </select>
          </label>

          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button
              className="btn-surface"
              style={{ flex: 1 }}
              onClick={() => {
                resizeProjectCanvas(width, height, resizeMode);
                onClose();
              }}
            >
              调整当前画布为 {width}×{height}
            </button>
            <button
              className="btn-primary"
              style={{ flex: 1 }}
              onClick={() => {
                createNewProject(width, height, name);
                onClose();
              }}
            >
              新建空白工程
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
