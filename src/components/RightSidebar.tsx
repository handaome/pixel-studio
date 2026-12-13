import React from 'react';
import { AnimationPanel } from './AnimationPanel';
import { AnimationPreview } from './AnimationPreview';
import { AiPixelizerPanel } from './AiPixelizerPanel';
import { GeneratorPanel } from './GeneratorPanel';
import { LayersPalettePanel } from './LayersPalettePanel';
import { useProjectStore, type RightTab } from '../store/useProjectStore';

const TABS: Array<{ id: RightTab; label: string }> = [
  { id: 'generator', label: '素材生成' },
  { id: 'animation', label: '自动动作' },
  { id: 'ai', label: '图生像素' },
  { id: 'layers', label: '图层色板' },
];

export const RightSidebar: React.FC<{ onOpenImportModal?: () => void }> = ({
  onOpenImportModal,
}) => {
  const { activeRightTab, setActiveRightTab } = useProjectStore();

  return (
    <aside className="right-sidebar">
      <AnimationPreview />

      <div className="sidebar-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`sidebar-tab-btn ${activeRightTab === t.id ? 'active' : ''}`}
            onClick={() => setActiveRightTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="sidebar-body">
        {activeRightTab === 'generator' && <GeneratorPanel />}
        {activeRightTab === 'animation' && <AnimationPanel />}
        {activeRightTab === 'ai' && (
          <AiPixelizerPanel onOpenImportModal={onOpenImportModal} />
        )}
        {activeRightTab === 'layers' && <LayersPalettePanel />}
      </div>
    </aside>
  );
};
