import React, { useRef } from 'react';
import {
  Box,
  Cpu,
  Download,
  FilePlus2,
  FlipHorizontal2,
  FolderOpen,
  Grid3X3,
  ImagePlus,
  PenTool,
  Redo2,
  Save,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { requiresImageApiKey } from '../engine/aiGenerator';
import { deserializeProject, serializeProject, triggerFileDownload } from '../engine/exporter';
import { useProjectStore } from '../store/useProjectStore';
import type { SymmetryMode, WorkspaceMode } from '../types/project';

interface TopBarProps {
  workspaceMode: WorkspaceMode;
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void;
  onOpenNewModal: () => void;
  onOpenImportModal: () => void;
  onOpenExportModal: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  workspaceMode,
  onChangeWorkspaceMode,
  onOpenNewModal,
  onOpenImportModal,
  onOpenExportModal,
}) => {
  const {
    project,
    setProjectName,
    canUndo,
    canRedo,
    undo,
    redo,
    symmetry,
    setSymmetry,
    showGrid,
    setShowGrid,
    pixelPerfect,
    setPixelPerfect,
    loadProjectObject,
    showToast,
    activeAiConfig,
    activeAi3dConfig,
    openAiSettingsModal,
  } = useProjectStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const aiReady =
    workspaceMode === 'hd2d'
      ? activeAi3dConfig.provider === 'custom'
        ? Boolean(activeAi3dConfig.baseUrl.trim())
        : Boolean(activeAi3dConfig.apiKey.trim())
      : !requiresImageApiKey(activeAiConfig.provider) || Boolean(activeAiConfig.apiKey.trim());

  const handleSaveProject = () => {
    const json = serializeProject(project);
    const blob = new Blob([json], { type: 'application/json' });
    triggerFileDownload(blob, `${project.name || 'pixelforge'}.pxforge.json`);
    showToast('工程文件已保存');
  };

  const handleLoadProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const loaded = deserializeProject(text);
      loadProjectObject(loaded);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入工程失败');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <header className="top-bar">
      <div className="top-bar-group">
        <div className="brand-badge">
          <div className="brand-icon">PF</div>
          <span>PixelForge Studio</span>
        </div>

        <input
          type="text"
          value={project.name}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="工程名称"
          style={{ width: 136, fontWeight: 600 }}
        />

        <button
          className="btn-surface mono"
          onClick={onOpenNewModal}
          title="新建或调整画布尺寸"
        >
          {project.width}×{project.height}
        </button>

        <div className="divider-v" />

        <button
          className="btn-surface"
          onClick={undo}
          disabled={!canUndo}
          title="撤销 (Ctrl+Z)"
        >
          <Undo2 size={14} />
        </button>
        <button
          className="btn-surface"
          onClick={redo}
          disabled={!canRedo}
          title="重做 (Ctrl+Y)"
        >
          <Redo2 size={14} />
        </button>
      </div>

      <div className="top-bar-group">
        <div className="workspace-switch" role="tablist" aria-label="工作区模式">
          <button
            type="button"
            className={`workspace-switch-btn ${workspaceMode === '2d' ? 'active' : ''}`}
            onClick={() => onChangeWorkspaceMode('2d')}
          >
            <PenTool size={13} />
            <span>2D 像素编辑</span>
          </button>
          <button
            type="button"
            className={`workspace-switch-btn ${workspaceMode === 'hd2d' ? 'active' : ''}`}
            onClick={() => onChangeWorkspaceMode('hd2d')}
            title="将像素角色/场景转为 HD-2D 法线纸片、体素3D模型或微缩立体场景"
          >
            <Box size={13} />
            <span>HD-2D 三维工坊</span>
          </button>
        </div>

        {workspaceMode === '2d' && (
          <>
            <div className="divider-v" />
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}>
              <FlipHorizontal2 size={13} />
              <span>对称</span>
              <select
                value={symmetry}
                onChange={(e) => setSymmetry(e.target.value as SymmetryMode)}
                aria-label="对称模式"
              >
                <option value="none">关闭</option>
                <option value="horizontal">水平镜像</option>
                <option value="vertical">垂直镜像</option>
                <option value="quad">四向对称</option>
              </select>
            </label>

            <button
              className={`btn-surface ${showGrid ? 'active' : ''}`}
              onClick={() => setShowGrid(!showGrid)}
              title="显示像素网格"
            >
              <Grid3X3 size={13} />
              <span>网格</span>
            </button>

            <button
              className={`btn-surface ${pixelPerfect ? 'active' : ''}`}
              onClick={() => setPixelPerfect(!pixelPerfect)}
              title="像素完美描边 (自动去除 1px L 型双像素)"
            >
              <Sparkles size={13} />
              <span>像素完美</span>
            </button>
          </>
        )}
      </div>

      <div className="top-bar-group">
        <button
          className="btn-surface"
          onClick={() => openAiSettingsModal(workspaceMode === 'hd2d' ? '3d' : 'image')}
          title="统一配置 2D 生图 / 动作重绘 / 3D 模型生成的 AI 接口与 Key"
        >
          <Cpu size={13} color={aiReady ? '#34d399' : '#fbbf24'} />
          <span>AI 服务</span>
        </button>
        <button
          className="btn-surface"
          style={{ borderColor: 'rgba(167, 139, 250, 0.55)', color: '#c4b5fd' }}
          onClick={onOpenImportModal}
          title="导入图片、自动抠图像素化并生成动作帧 (支持拖拽/Ctrl+V粘贴)"
        >
          <ImagePlus size={13} />
          <span>导入图片生成</span>
        </button>
        <button className="btn-surface" onClick={onOpenNewModal}>
          <FilePlus2 size={13} />
          <span>新建/尺寸</span>
        </button>
        <button
          className="btn-surface"
          onClick={() => fileInputRef.current?.click()}
          title="打开 .pxforge.json 工程"
        >
          <FolderOpen size={13} />
          <span>打开</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.pxforge.json"
          style={{ display: 'none' }}
          onChange={handleLoadProjectFile}
        />
        <button className="btn-surface" onClick={handleSaveProject} title="保存工程文件">
          <Save size={13} />
          <span>保存</span>
        </button>
        <button className="btn-primary" onClick={onOpenExportModal}>
          <Download size={14} />
          <span>导出素材</span>
        </button>
      </div>
    </header>
  );
};
