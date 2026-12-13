import React, { useEffect, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { AiSettingsModal } from './components/AiSettingsModal';
import { ExportModal } from './components/ExportModal';
import { Hd2dStudio } from './components/Hd2dStudio';
import { ImageImportModal } from './components/ImageImportModal';
import { NewProjectModal } from './components/NewProjectModal';
import { PixelCanvas } from './components/PixelCanvas';
import { RightSidebar } from './components/RightSidebar';
import { TimelinePanel } from './components/TimelinePanel';
import { ToolOptionsBar } from './components/ToolOptionsBar';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import { ProjectStoreProvider, useProjectStore } from './store/useProjectStore';
import type { WorkspaceMode } from './types/project';

const StudioWorkspace: React.FC = () => {
  const { toastMessage, setPendingImportFile } = useProjectStore();
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('2d');
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [globalDragOver, setGlobalDragOver] = useState(false);

  // Global clipboard paste support for images (Ctrl+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            setPendingImportFile(file);
            setImportModalOpen(true);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [setPendingImportFile]);

  return (
    <div
      className="studio-shell"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setGlobalDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setGlobalDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setGlobalDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file && file.type.startsWith('image/')) {
          setPendingImportFile(file);
          setImportModalOpen(true);
        }
      }}
    >
      <TopBar
        workspaceMode={workspaceMode}
        onChangeWorkspaceMode={setWorkspaceMode}
        onOpenNewModal={() => setNewModalOpen(true)}
        onOpenImportModal={() => setImportModalOpen(true)}
        onOpenExportModal={() => setExportModalOpen(true)}
      />

      <div className="studio-main">
        {workspaceMode === '2d' ? (
          <>
            <ToolRail />
            <div className="center-column">
              <ToolOptionsBar />
              <PixelCanvas />
            </div>
            <RightSidebar onOpenImportModal={() => setImportModalOpen(true)} />
          </>
        ) : (
          <Hd2dStudio onSwitchTo2d={() => setWorkspaceMode('2d')} />
        )}
      </div>

      <TimelinePanel />

      <NewProjectModal open={newModalOpen} onClose={() => setNewModalOpen(false)} />
      <ImageImportModal open={importModalOpen} onClose={() => setImportModalOpen(false)} />
      <ExportModal open={exportModalOpen} onClose={() => setExportModalOpen(false)} />
      <AiSettingsModal />

      {globalDragOver && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(14, 18, 28, 0.82)',
            border: '3px dashed var(--accent)',
            zIndex: 150,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            pointerEvents: 'none',
          }}
        >
          <ImagePlus size={44} color="var(--accent)" />
          <div style={{ fontSize: 16, fontWeight: 700 }}>
            松开即可导入图片并生成像素素材 / 连续动作帧
          </div>
        </div>
      )}

      {toastMessage && <div className="toast-banner">{toastMessage}</div>}
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ProjectStoreProvider>
      <StudioWorkspace />
    </ProjectStoreProvider>
  );
};

export default App;
