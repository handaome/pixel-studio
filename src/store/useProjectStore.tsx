import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getActive3dAiConfig,
  getActiveImageAiConfig,
  loadUnifiedAiSettings,
  saveUnifiedAiSettings,
} from '../engine/aiGenerator';
import {
  ACTION_PRESETS,
  generateAnimationFrames,
  generateFullActionPack,
  interpolateFrames,
} from '../engine/animationGenerator';
import {
  applyAutoOutline,
  applyAutoShading,
  cleanupOrphanPixels,
} from '../engine/drawingTools';
import { deserializeProject, serializeProject } from '../engine/exporter';
import { extractPaletteFromBuffer, getPaletteById, PALETTE_PRESETS } from '../engine/palettes';
import {
  centerSpriteContent,
  cloneBuffer,
  compositeLayers,
  createBuffer,
  flipBufferHorizontal,
  flipBufferVertical,
  resizeBuffer,
} from '../engine/pixelBuffer';
import {
  generateProceduralAsset,
  type GeneratedAsset,
} from '../engine/proceduralGenerator';
import { autoFitSkeleton } from '../engine/skeletalSkinning';
import type {
  ActionType,
  Ai3dConfig,
  AiConfig,
  AnimationEngineMode,
  AnimationParams,
  AnimationTag,
  Frame,
  Layer,
  OnionSkinConfig,
  Project,
  SelectionRect,
  SegmentationMode,
  SpriteSkeleton,
  SymmetryMode,
  ToolType,
  UnifiedAiSettings,
} from '../types/project';

const AUTOSAVE_KEY = 'pixelforge_autosave_v1';
const MAX_HISTORY = 40;

let idCounter = 1;
export function uid(prefix = 'id'): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

function cloneLayer(layer: Layer): Layer {
  return { ...layer, pixels: cloneBuffer(layer.pixels) };
}

function cloneFrame(frame: Frame): Frame {
  return {
    ...frame,
    layers: frame.layers.map(cloneLayer),
    rigPartMap: frame.rigPartMap ? new Uint8Array(frame.rigPartMap) : undefined,
  };
}

function cloneProject(proj: Project): Project {
  return {
    ...proj,
    palette: [...proj.palette],
    tags: proj.tags.map((t) => ({ ...t })),
    frames: proj.frames.map(cloneFrame),
  };
}

function createInitialProject(): Project {
  const palette = getPaletteById('endesga32');
  const knight = generateProceduralAsset({
    category: 'character',
    archetype: 'knight',
    seed: 1024,
    width: 32,
    height: 32,
    weapon: 'sword',
    accessory: 'cape',
    facing: 'right',
    outlineStyle: 'dark',
    shading: 'cel',
    colorScheme: 'azure',
  });

  const idleAnim = generateAnimationFrames(
    knight.pixels,
    32,
    32,
    {
      action: 'idle',
      frameCount: 4,
      intensity: 1.0,
      includeVfx: true,
      preserveOutline: true,
      segmentationMode: 'auto',
    },
    knight.rigPartMap,
  );

  const frames: Frame[] = idleAnim.frames.map((pix, i) => ({
    id: uid('frm'),
    name: `待机 ${i + 1}`,
    durationMs: 140,
    rigPartMap: idleAnim.partMaps[i],
    layers: [
      {
        id: uid('lyr'),
        name: '角色图层',
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        pixels: pix,
      },
    ],
  }));

  return {
    id: uid('prj'),
    name: '圣殿骑士',
    width: 32,
    height: 32,
    fps: 8,
    paletteName: palette.name,
    palette: [...palette.colors],
    tags: [
      {
        id: uid('tag'),
        name: idleAnim.suggestedTag.name,
        color: idleAnim.suggestedTag.color,
        fromFrame: 0,
        toFrame: frames.length - 1,
        loop: idleAnim.suggestedTag.loop,
      },
    ],
    frames,
  };
}

function loadInitialProject(): Project {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) {
      const p = deserializeProject(raw);
      if (p.frames.length > 0 && p.width >= 8 && p.height >= 8) {
        return p;
      }
    }
  } catch {
    // Fallback to initial demo knight
  }
  return createInitialProject();
}

interface HistorySnapshot {
  project: Project;
  activeFrameIndex: number;
  activeLayerIndex: number;
}

export type RightTab = 'generator' | 'animation' | 'ai' | 'layers';

interface StoreValue {
  project: Project;
  activeFrameIndex: number;
  activeLayerIndex: number;
  activeTool: ToolType;
  primaryColor: string;
  secondaryColor: string;
  brushSize: number;
  pixelPerfect: boolean;
  symmetry: SymmetryMode;
  filledShape: boolean;
  contiguousFill: boolean;
  shadeMode: 'lighten' | 'darken';
  onionSkin: OnionSkinConfig;
  showGrid: boolean;
  showPartOverlay: boolean;
  showSkeleton: boolean;
  zoom: number;
  isPlaying: boolean;
  activeTagId: string | null;
  activeRightTab: RightTab;
  selection: SelectionRect | null;
  canUndo: boolean;
  canRedo: boolean;
  toastMessage: string | null;
  pendingImportFile: File | null;
  setPendingImportFile: (file: File | null) => void;

  setActiveFrameIndex: (idx: number) => void;
  setActiveLayerIndex: (idx: number) => void;
  setActiveTool: (tool: ToolType) => void;
  setPrimaryColor: (hex: string) => void;
  setSecondaryColor: (hex: string) => void;
  swapColors: () => void;
  setBrushSize: (size: number) => void;
  setPixelPerfect: (v: boolean) => void;
  setSymmetry: (s: SymmetryMode) => void;
  setFilledShape: (v: boolean) => void;
  setContiguousFill: (v: boolean) => void;
  setShadeMode: (m: 'lighten' | 'darken') => void;
  setOnionSkin: (cfg: OnionSkinConfig) => void;
  setShowGrid: (v: boolean) => void;
  setShowPartOverlay: (v: boolean) => void;
  setShowSkeleton: (v: boolean) => void;
  updateActiveFrameSkeleton: (skeleton: SpriteSkeleton | undefined) => void;
  resetActiveFrameSkeleton: (mode?: SegmentationMode) => void;
  setZoom: (z: number) => void;
  setIsPlaying: (v: boolean) => void;
  setActiveTagId: (id: string | null) => void;
  setActiveRightTab: (tab: RightTab) => void;
  setSelection: (sel: SelectionRect | null) => void;
  showToast: (msg: string) => void;

  setProjectName: (name: string) => void;
  setFps: (fps: number) => void;
  createNewProject: (width: number, height: number, name: string) => void;
  resizeProjectCanvas: (width: number, height: number, mode: 'crop' | 'scale') => void;
  loadProjectObject: (proj: Project) => void;

  commitLayerPixels: (
    frameIdx: number,
    layerIdx: number,
    newPixels: Uint8ClampedArray,
    invalidateRig?: boolean,
  ) => void;
  addFrame: () => void;
  duplicateFrame: (idx: number) => void;
  deleteFrame: (idx: number) => void;
  moveFrame: (fromIdx: number, toIdx: number) => void;
  setFrameDuration: (idx: number, ms: number) => void;

  addLayer: () => void;
  duplicateLayer: (idx: number) => void;
  deleteLayer: (idx: number) => void;
  moveLayer: (fromIdx: number, toIdx: number) => void;
  mergeLayerDown: (idx: number) => void;
  updateLayerMeta: (idx: number, patch: Partial<Omit<Layer, 'id' | 'pixels'>>) => void;

  addTag: (name: string, fromFrame: number, toFrame: number, color: string, loop: boolean) => void;
  deleteTag: (id: string) => void;

  applyProceduralAsset: (asset: GeneratedAsset, switchToAnim?: boolean) => void;
  applyGeneratedAnimation: (params: AnimationParams, mode: 'replace' | 'appendTag') => void;
  applyFullActionPack: (
    actions: ActionType[],
    options: {
      intensity: number;
      includeVfx: boolean;
      preserveOutline: boolean;
      segmentationMode: SegmentationMode;
      engineMode?: AnimationEngineMode;
      facing?: 'right' | 'left';
    },
  ) => void;
  interpolateActiveWithNext: (inBetweenCount: number) => void;
  importPixelizedFrames: (
    frames: Uint8ClampedArray[],
    mode: 'replace' | 'append',
    tagNameOrOpts?:
      | string
      | {
          tagName?: string;
          targetWidth?: number;
          targetHeight?: number;
          syncPalette?: boolean;
          name?: string;
        },
  ) => void;
  importPixelizedAndAnimate: (
    baseFramePixels: Uint8ClampedArray,
    config: {
      targetWidth: number;
      targetHeight: number;
      action: ActionType | 'full_pack';
      frameCount?: number;
      intensity?: number;
      includeVfx?: boolean;
      preserveOutline?: boolean;
      segmentationMode?: SegmentationMode;
      engineMode?: AnimationEngineMode;
      syncPalette?: boolean;
      name?: string;
    },
  ) => void;
  applyQuickTransform: (
    kind: 'flipH' | 'flipV' | 'center' | 'outline' | 'shade' | 'cleanup' | 'clear',
  ) => void;
  setPalette: (name: string, colors: string[]) => void;
  extractPaletteFromActive: () => void;

  undo: () => void;
  redo: () => void;

  aiSettings: UnifiedAiSettings;
  activeAiConfig: AiConfig;
  activeAi3dConfig: Ai3dConfig;
  updateAiSettings: (updater: (prev: UnifiedAiSettings) => UnifiedAiSettings) => void;
  aiSettingsModalOpen: boolean;
  aiSettingsModalTab: 'image' | '3d';
  openAiSettingsModal: (tab?: 'image' | '3d') => void;
  closeAiSettingsModal: () => void;
}

export function computeFitZoom(width: number, height: number): number {
  const maxDim = Math.max(width, height);
  if (maxDim <= 24) return 16;
  if (maxDim <= 32) return 14;
  if (maxDim <= 48) return 10;
  if (maxDim <= 64) return 8;
  if (maxDim <= 96) return 5;
  if (maxDim <= 128) return 4;
  if (maxDim <= 192) return 3;
  if (maxDim <= 256) return 2;
  return 1;
}

const StoreContext = createContext<StoreValue | null>(null);

export const ProjectStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [project, setProject] = useState<Project>(() => loadInitialProject());
  const [activeFrameIndex, setActiveFrameIndex] = useState(0);
  const [activeLayerIndex, setActiveLayerIndex] = useState(0);
  const [activeTool, setActiveTool] = useState<ToolType>('pencil');
  const [primaryColor, setPrimaryColor] = useState('#38bdf8');
  const [secondaryColor, setSecondaryColor] = useState('#181425');
  const [brushSize, setBrushSize] = useState(1);
  const [pixelPerfect, setPixelPerfect] = useState(true);
  const [symmetry, setSymmetry] = useState<SymmetryMode>('none');
  const [filledShape, setFilledShape] = useState(false);
  const [contiguousFill, setContiguousFill] = useState(true);
  const [shadeMode, setShadeMode] = useState<'lighten' | 'darken'>('darken');
  const [onionSkin, setOnionSkin] = useState<OnionSkinConfig>({
    enabled: false,
    prevCount: 1,
    nextCount: 1,
    opacity: 0.28,
  });
  const [showGrid, setShowGrid] = useState(true);
  const [showPartOverlay, setShowPartOverlay] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [zoom, setZoom] = useState(14);
  const [isPlaying, setIsPlaying] = useState(true);
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [activeRightTab, setActiveRightTab] = useState<RightTab>('generator');
  const [selection, setSelection] = useState<SelectionRect | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [pendingImportFile, setPendingImportFile] = useState<File | null>(null);
  const [aiSettings, setAiSettings] = useState<UnifiedAiSettings>(() => loadUnifiedAiSettings());
  const [aiSettingsModalOpen, setAiSettingsModalOpen] = useState(false);
  const [aiSettingsModalTab, setAiSettingsModalTab] = useState<'image' | '3d'>('image');

  const activeAiConfig = useMemo(() => getActiveImageAiConfig(aiSettings), [aiSettings]);
  const activeAi3dConfig = useMemo(() => getActive3dAiConfig(aiSettings), [aiSettings]);

  const updateAiSettings = useCallback(
    (updater: (prev: UnifiedAiSettings) => UnifiedAiSettings) => {
      setAiSettings((prev) => {
        const next = updater(prev);
        saveUnifiedAiSettings(next);
        return next;
      });
    },
    [],
  );

  const openAiSettingsModal = useCallback((tab: 'image' | '3d' = 'image') => {
    setAiSettingsModalTab(tab);
    setAiSettingsModalOpen(true);
  }, []);

  const closeAiSettingsModal = useCallback(() => {
    setAiSettingsModalOpen(false);
  }, []);

  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);
  const [, setHistoryVersion] = useState(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2600);
  }, []);

  // Debounced autosave (skip oversized high-res multi-frame projects so UI stays responsive)
  useEffect(() => {
    const estimatedBytes = project.width * project.height * 4 * project.frames.length * 2;
    if (estimatedBytes > 3_200_000) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, serializeProject(project));
      } catch {
        // Ignore quota exceeded
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [project]);

  const pushHistory = useCallback(
    (snapProject: Project, frameIdx: number, layerIdx: number) => {
      undoStackRef.current.push({
        project: cloneProject(snapProject),
        activeFrameIndex: frameIdx,
        activeLayerIndex: layerIdx,
      });
      const maxDim = Math.max(snapProject.width, snapProject.height);
      const historyCap = maxDim > 192 ? 8 : maxDim > 96 ? 16 : MAX_HISTORY;
      while (undoStackRef.current.length > historyCap) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      setHistoryVersion((v) => v + 1);
    },
    [],
  );

  const mutateWithHistory = useCallback(
    (updater: (draft: Project) => { nextFrame?: number; nextLayer?: number } | void) => {
      pushHistory(project, activeFrameIndex, activeLayerIndex);
      const next = cloneProject(project);
      const res = updater(next);
      setProject(next);
      if (res?.nextFrame !== undefined) {
        setActiveFrameIndex(Math.max(0, Math.min(next.frames.length - 1, res.nextFrame)));
      } else {
        setActiveFrameIndex((cur) => Math.max(0, Math.min(next.frames.length - 1, cur)));
      }
      if (res?.nextLayer !== undefined) {
        setActiveLayerIndex(res.nextLayer);
      }
    },
    [project, activeFrameIndex, activeLayerIndex, pushHistory],
  );

  const undo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    redoStackRef.current.push({
      project: cloneProject(project),
      activeFrameIndex,
      activeLayerIndex,
    });
    setProject(snap.project);
    setActiveFrameIndex(snap.activeFrameIndex);
    setActiveLayerIndex(snap.activeLayerIndex);
    setSelection(null);
    setHistoryVersion((v) => v + 1);
    showToast('已撤销');
  }, [project, activeFrameIndex, activeLayerIndex, showToast]);

  const redo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap) return;
    undoStackRef.current.push({
      project: cloneProject(project),
      activeFrameIndex,
      activeLayerIndex,
    });
    setProject(snap.project);
    setActiveFrameIndex(snap.activeFrameIndex);
    setActiveLayerIndex(snap.activeLayerIndex);
    setSelection(null);
    setHistoryVersion((v) => v + 1);
    showToast('已重做');
  }, [project, activeFrameIndex, activeLayerIndex, showToast]);

  const swapColors = useCallback(() => {
    setPrimaryColor(secondaryColor);
    setSecondaryColor(primaryColor);
  }, [primaryColor, secondaryColor]);

  const setProjectName = useCallback((name: string) => {
    setProject((p) => ({ ...p, name }));
  }, []);

  const setFps = useCallback((fps: number) => {
    const clamped = Math.max(1, Math.min(30, Math.round(fps)));
    const durationMs = Math.round(1000 / clamped);
    setProject((p) => ({
      ...p,
      fps: clamped,
      frames: p.frames.map((f) => ({ ...f, durationMs })),
    }));
  }, []);

  const createNewProject = useCallback(
    (width: number, height: number, name: string) => {
      pushHistory(project, activeFrameIndex, activeLayerIndex);
      const pal = getPaletteById('endesga32');
      const fresh: Project = {
        id: uid('prj'),
        name: name.trim() || '新建像素工程',
        width,
        height,
        fps: 8,
        paletteName: pal.name,
        palette: [...pal.colors],
        tags: [],
        frames: [
          {
            id: uid('frm'),
            name: '第 1 帧',
            durationMs: 125,
            layers: [
              {
                id: uid('lyr'),
                name: '图层 1',
                visible: true,
                locked: false,
                opacity: 1,
                blendMode: 'normal',
                pixels: createBuffer(width, height),
              },
            ],
          },
        ],
      };
      setProject(fresh);
      setActiveFrameIndex(0);
      setActiveLayerIndex(0);
      setActiveTagId(null);
      setSelection(null);
      setZoom(computeFitZoom(width, height));
      showToast(`已创建 ${width}×${height} 空白画布`);
    },
    [project, activeFrameIndex, activeLayerIndex, pushHistory, showToast],
  );

  const resizeProjectCanvas = useCallback(
    (newW: number, newH: number, mode: 'crop' | 'scale') => {
      mutateWithHistory((draft) => {
        const oldW = draft.width;
        const oldH = draft.height;
        draft.width = newW;
        draft.height = newH;
        for (const frame of draft.frames) {
          frame.rigPartMap = undefined;
          for (const layer of frame.layers) {
            layer.pixels = resizeBuffer(layer.pixels, oldW, oldH, newW, newH, mode);
          }
        }
      });
      setSelection(null);
      setZoom(computeFitZoom(newW, newH));
      showToast(`画布已调整为 ${newW}×${newH}`);
    },
    [mutateWithHistory, showToast],
  );

  const loadProjectObject = useCallback(
    (loaded: Project) => {
      pushHistory(project, activeFrameIndex, activeLayerIndex);
      setProject(loaded);
      setActiveFrameIndex(0);
      setActiveLayerIndex(0);
      setActiveTagId(null);
      setSelection(null);
      setZoom(computeFitZoom(loaded.width, loaded.height));
      showToast(`已载入工程「${loaded.name}」`);
    },
    [project, activeFrameIndex, activeLayerIndex, pushHistory, showToast],
  );

  const commitLayerPixels = useCallback(
    (
      frameIdx: number,
      layerIdx: number,
      newPixels: Uint8ClampedArray,
      invalidateRig = true,
    ) => {
      mutateWithHistory((draft) => {
        const frame = draft.frames[frameIdx];
        const layer = frame?.layers[layerIdx];
        if (!frame || !layer) return;
        layer.pixels = cloneBuffer(newPixels);
        if (invalidateRig) {
          frame.rigPartMap = undefined;
        }
      });
    },
    [mutateWithHistory],
  );

  const addFrame = useCallback(() => {
    mutateWithHistory((draft) => {
      const ref = draft.frames[activeFrameIndex] ?? draft.frames[0];
      const newLayers: Layer[] = ref
        ? ref.layers.map((l) => ({
            ...l,
            id: uid('lyr'),
            pixels: createBuffer(draft.width, draft.height),
          }))
        : [
            {
              id: uid('lyr'),
              name: '图层 1',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: createBuffer(draft.width, draft.height),
            },
          ];
      const insertAt = activeFrameIndex + 1;
      draft.frames.splice(insertAt, 0, {
        id: uid('frm'),
        name: `帧 ${draft.frames.length + 1}`,
        durationMs: Math.round(1000 / draft.fps),
        layers: newLayers,
      });
      return { nextFrame: insertAt };
    });
  }, [mutateWithHistory, activeFrameIndex]);

  const duplicateFrame = useCallback(
    (idx: number) => {
      mutateWithHistory((draft) => {
        const src = draft.frames[idx];
        if (!src) return;
        const copy = cloneFrame(src);
        copy.id = uid('frm');
        copy.name = `${src.name} 副本`;
        copy.layers = copy.layers.map((l) => ({ ...l, id: uid('lyr') }));
        draft.frames.splice(idx + 1, 0, copy);
        return { nextFrame: idx + 1 };
      });
    },
    [mutateWithHistory],
  );

  const deleteFrame = useCallback(
    (idx: number) => {
      if (project.frames.length <= 1) {
        showToast('至少需要保留 1 帧');
        return;
      }
      mutateWithHistory((draft) => {
        draft.frames.splice(idx, 1);
        draft.tags = draft.tags
          .map((t) => ({
            ...t,
            fromFrame: t.fromFrame > idx ? t.fromFrame - 1 : t.fromFrame,
            toFrame: t.toFrame >= idx ? Math.max(0, t.toFrame - 1) : t.toFrame,
          }))
          .filter((t) => t.fromFrame <= t.toFrame && t.toFrame < draft.frames.length);
        return { nextFrame: Math.min(idx, draft.frames.length - 1) };
      });
    },
    [project.frames.length, mutateWithHistory, showToast],
  );

  const moveFrame = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (
        fromIdx === toIdx ||
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= project.frames.length ||
        toIdx >= project.frames.length
      ) {
        return;
      }
      mutateWithHistory((draft) => {
        const [item] = draft.frames.splice(fromIdx, 1);
        draft.frames.splice(toIdx, 0, item);
        return { nextFrame: toIdx };
      });
    },
    [project.frames.length, mutateWithHistory],
  );

  const setFrameDuration = useCallback(
    (idx: number, ms: number) => {
      const clamped = Math.max(30, Math.min(3000, Math.round(ms)));
      setProject((p) => ({
        ...p,
        frames: p.frames.map((f, i) => (i === idx ? { ...f, durationMs: clamped } : f)),
      }));
    },
    [],
  );

  const addLayer = useCallback(() => {
    mutateWithHistory((draft) => {
      const frame = draft.frames[activeFrameIndex];
      if (!frame) return;
      frame.layers.push({
        id: uid('lyr'),
        name: `图层 ${frame.layers.length + 1}`,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        pixels: createBuffer(draft.width, draft.height),
      });
      return { nextLayer: frame.layers.length - 1 };
    });
  }, [mutateWithHistory, activeFrameIndex]);

  const duplicateLayer = useCallback(
    (idx: number) => {
      mutateWithHistory((draft) => {
        const frame = draft.frames[activeFrameIndex];
        const src = frame?.layers[idx];
        if (!frame || !src) return;
        const copy = cloneLayer(src);
        copy.id = uid('lyr');
        copy.name = `${src.name} 副本`;
        frame.layers.splice(idx + 1, 0, copy);
        return { nextLayer: idx + 1 };
      });
    },
    [mutateWithHistory, activeFrameIndex],
  );

  const deleteLayer = useCallback(
    (idx: number) => {
      const frame = project.frames[activeFrameIndex];
      if (!frame || frame.layers.length <= 1) {
        showToast('每帧至少保留 1 个图层');
        return;
      }
      mutateWithHistory((draft) => {
        const cur = draft.frames[activeFrameIndex];
        cur.layers.splice(idx, 1);
        return { nextLayer: Math.min(idx, cur.layers.length - 1) };
      });
    },
    [project.frames, activeFrameIndex, mutateWithHistory, showToast],
  );

  const moveLayer = useCallback(
    (fromIdx: number, toIdx: number) => {
      const frame = project.frames[activeFrameIndex];
      if (!frame || toIdx < 0 || toIdx >= frame.layers.length) return;
      mutateWithHistory((draft) => {
        const cur = draft.frames[activeFrameIndex];
        const [item] = cur.layers.splice(fromIdx, 1);
        cur.layers.splice(toIdx, 0, item);
        return { nextLayer: toIdx };
      });
    },
    [project.frames, activeFrameIndex, mutateWithHistory],
  );

  const mergeLayerDown = useCallback(
    (idx: number) => {
      if (idx <= 0) return;
      mutateWithHistory((draft) => {
        const cur = draft.frames[activeFrameIndex];
        const upper = cur.layers[idx];
        const lower = cur.layers[idx - 1];
        if (!upper || !lower) return;
        lower.pixels = compositeLayers([lower, upper], draft.width, draft.height);
        cur.layers.splice(idx, 1);
        return { nextLayer: idx - 1 };
      });
    },
    [mutateWithHistory, activeFrameIndex],
  );

  const updateLayerMeta = useCallback(
    (idx: number, patch: Partial<Omit<Layer, 'id' | 'pixels'>>) => {
      setProject((p) => ({
        ...p,
        frames: p.frames.map((f, fi) =>
          fi !== activeFrameIndex
            ? f
            : {
                ...f,
                layers: f.layers.map((l, li) => (li === idx ? { ...l, ...patch } : l)),
              },
        ),
      }));
    },
    [activeFrameIndex],
  );

  const addTag = useCallback(
    (name: string, fromFrame: number, toFrame: number, color: string, loop: boolean) => {
      mutateWithHistory((draft) => {
        const lo = Math.max(0, Math.min(fromFrame, toFrame));
        const hi = Math.min(draft.frames.length - 1, Math.max(fromFrame, toFrame));
        draft.tags.push({
          id: uid('tag'),
          name: name.trim() || '新动作',
          color,
          fromFrame: lo,
          toFrame: hi,
          loop,
        });
      });
    },
    [mutateWithHistory],
  );

  const deleteTag = useCallback(
    (id: string) => {
      mutateWithHistory((draft) => {
        draft.tags = draft.tags.filter((t) => t.id !== id);
      });
      if (activeTagId === id) setActiveTagId(null);
    },
    [mutateWithHistory, activeTagId],
  );

  const updateActiveFrameSkeleton = useCallback(
    (skeleton: SpriteSkeleton | undefined) => {
      setProject((p) => ({
        ...p,
        frames: p.frames.map((f, i) =>
          i === activeFrameIndex ? { ...f, skeleton } : f,
        ),
      }));
    },
    [activeFrameIndex],
  );

  const resetActiveFrameSkeleton = useCallback(
    (mode: SegmentationMode = 'auto') => {
      const frame = project.frames[activeFrameIndex];
      if (!frame) return;
      const comp = compositeLayers(frame.layers, project.width, project.height);
      const sk = autoFitSkeleton(comp, project.width, project.height, mode, frame.rigPartMap);
      updateActiveFrameSkeleton(sk);
      showToast('已按当前轮廓重新识别骨骼');
    },
    [project, activeFrameIndex, updateActiveFrameSkeleton, showToast],
  );

  const applyProceduralAsset = useCallback(
    (asset: GeneratedAsset, switchToAnim = false) => {
      mutateWithHistory((draft) => {
        const frame = draft.frames[activeFrameIndex] ?? draft.frames[0];
        if (!frame) return;
        const layer = frame.layers[activeLayerIndex] ?? frame.layers[0];
        if (!layer) return;
        layer.pixels = cloneBuffer(asset.pixels);
        frame.rigPartMap = new Uint8Array(asset.rigPartMap);
        frame.skeleton = undefined;
        frame.name = asset.name;
      });
      if (switchToAnim) {
        setActiveRightTab('animation');
      }
      showToast(`已应用「${asset.name}」到当前帧`);
    },
    [mutateWithHistory, activeFrameIndex, activeLayerIndex, showToast],
  );

  const applyGeneratedAnimation = useCallback(
    (params: AnimationParams, mode: 'replace' | 'appendTag') => {
      const baseFrame = project.frames[activeFrameIndex] ?? project.frames[0];
      if (!baseFrame) return;
      const basePixels = compositeLayers(baseFrame.layers, project.width, project.height);
      const res = generateAnimationFrames(
        basePixels,
        project.width,
        project.height,
        {
          ...params,
          skeleton: params.skeleton ?? baseFrame.skeleton,
        },
        baseFrame.rigPartMap,
      );

      mutateWithHistory((draft) => {
        const dur = Math.round(1000 / draft.fps);
        const newFrames: Frame[] = res.frames.map((pix, idx) => ({
          id: uid('frm'),
          name: `${res.suggestedTag.name} ${idx + 1}`,
          durationMs: dur,
          rigPartMap: res.partMaps[idx],
          layers: [
            {
              id: uid('lyr'),
              name: '动作图层',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: pix,
            },
          ],
        }));

        if (mode === 'replace') {
          draft.frames = newFrames;
          draft.tags = [
            {
              id: uid('tag'),
              name: res.suggestedTag.name,
              color: res.suggestedTag.color,
              fromFrame: 0,
              toFrame: newFrames.length - 1,
              loop: res.suggestedTag.loop,
            },
          ];
          setActiveTagId(draft.tags[0].id);
          return { nextFrame: 0, nextLayer: 0 };
        }

        const startIdx = draft.frames.length;
        draft.frames.push(...newFrames);
        const tag: AnimationTag = {
          id: uid('tag'),
          name: res.suggestedTag.name,
          color: res.suggestedTag.color,
          fromFrame: startIdx,
          toFrame: draft.frames.length - 1,
          loop: res.suggestedTag.loop,
        };
        draft.tags.push(tag);
        setActiveTagId(tag.id);
        return { nextFrame: startIdx, nextLayer: 0 };
      });
      setIsPlaying(true);
      showToast(`已自动生成 ${res.frames.length} 帧「${res.suggestedTag.name}」连续动作`);
    },
    [project, activeFrameIndex, mutateWithHistory, showToast],
  );

  const applyFullActionPack = useCallback(
    (
      actions: ActionType[],
      options: {
        intensity: number;
        includeVfx: boolean;
        preserveOutline: boolean;
        segmentationMode: SegmentationMode;
        engineMode?: AnimationEngineMode;
        facing?: 'right' | 'left';
      },
    ) => {
      const baseFrame = project.frames[activeFrameIndex] ?? project.frames[0];
      if (!baseFrame) return;
      const basePixels = compositeLayers(baseFrame.layers, project.width, project.height);
      const pack = generateFullActionPack(
        basePixels,
        project.width,
        project.height,
        actions,
        baseFrame.rigPartMap,
        {
          ...options,
          skeleton: baseFrame.skeleton,
        },
      );

      mutateWithHistory((draft) => {
        const dur = Math.round(1000 / draft.fps);
        draft.frames = pack.frames.map((pix, idx) => ({
          id: uid('frm'),
          name: pack.frameNames[idx] || `帧 ${idx + 1}`,
          durationMs: dur,
          rigPartMap: pack.partMaps[idx],
          layers: [
            {
              id: uid('lyr'),
              name: '动作图层',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: pix,
            },
          ],
        }));
        draft.tags = pack.tags.map((t) => ({ ...t, id: uid('tag') }));
        setActiveTagId(null);
        return { nextFrame: 0, nextLayer: 0 };
      });
      setIsPlaying(true);
      showToast(`已生成全套 ${pack.tags.length} 组动作共 ${pack.frames.length} 帧`);
    },
    [project, activeFrameIndex, mutateWithHistory, showToast],
  );

  const interpolateActiveWithNext = useCallback(
    (inBetweenCount: number) => {
      if (project.frames.length < 2) {
        showToast('需要至少 2 帧才能执行关键帧补帧');
        return;
      }
      const nextIdx = (activeFrameIndex + 1) % project.frames.length;
      const frameA = project.frames[activeFrameIndex];
      const frameB = project.frames[nextIdx];
      const pixA = compositeLayers(frameA.layers, project.width, project.height);
      const pixB = compositeLayers(frameB.layers, project.width, project.height);

      const midFrames = interpolateFrames(
        pixA,
        pixB,
        project.width,
        project.height,
        inBetweenCount,
        project.palette,
      );

      mutateWithHistory((draft) => {
        const insertPos = activeFrameIndex + 1;
        const dur = Math.round(1000 / draft.fps);
        const added: Frame[] = midFrames.map((pix, idx) => ({
          id: uid('frm'),
          name: `补帧 ${idx + 1}`,
          durationMs: dur,
          layers: [
            {
              id: uid('lyr'),
              name: '图层 1',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: pix,
            },
          ],
        }));
        draft.frames.splice(insertPos, 0, ...added);
        for (const t of draft.tags) {
          if (t.fromFrame >= insertPos) t.fromFrame += added.length;
          if (t.toFrame >= insertPos - 1) t.toFrame += added.length;
        }
        return { nextFrame: insertPos };
      });
      showToast(`已插入 ${midFrames.length} 个像素过渡补帧`);
    },
    [project, activeFrameIndex, mutateWithHistory, showToast],
  );

  const importPixelizedFrames = useCallback(
    (
      framesPixels: Uint8ClampedArray[],
      mode: 'replace' | 'append',
      tagNameOrOpts?:
        | string
        | {
            tagName?: string;
            targetWidth?: number;
            targetHeight?: number;
            syncPalette?: boolean;
            name?: string;
          },
    ) => {
      if (framesPixels.length === 0) return;
      const opts =
        typeof tagNameOrOpts === 'string'
          ? { tagName: tagNameOrOpts }
          : (tagNameOrOpts ?? {});
      const tagName = opts.tagName;

      mutateWithHistory((draft) => {
        if (
          mode === 'replace' &&
          opts.targetWidth &&
          opts.targetHeight &&
          (opts.targetWidth !== draft.width || opts.targetHeight !== draft.height)
        ) {
          draft.width = opts.targetWidth;
          draft.height = opts.targetHeight;
        }
        if (opts.name) {
          draft.name = opts.name;
        }

        const dur = Math.round(1000 / draft.fps);
        const imported: Frame[] = framesPixels.map((pix, i) => ({
          id: uid('frm'),
          name: tagName ? `${tagName} ${i + 1}` : `导入 ${i + 1}`,
          durationMs: dur,
          layers: [
            {
              id: uid('lyr'),
              name: '导入图层',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: cloneBuffer(pix),
            },
          ],
        }));

        if (opts.syncPalette) {
          const extracted = extractPaletteFromBuffer(framesPixels[0], 24);
          if (extracted.length > 0) {
            draft.palette = extracted;
            draft.paletteName = '导入图片提取色板';
          }
        }

        if (mode === 'replace') {
          draft.frames = imported;
          draft.tags =
            imported.length > 1
              ? [
                  {
                    id: uid('tag'),
                    name: tagName || '导入序列',
                    color: '#a78bfa',
                    fromFrame: 0,
                    toFrame: imported.length - 1,
                    loop: true,
                  },
                ]
              : [];
          setActiveTagId(null);
          return { nextFrame: 0, nextLayer: 0 };
        }
        const start = draft.frames.length;
        draft.frames.push(...imported);
        if (imported.length > 1) {
          draft.tags.push({
            id: uid('tag'),
            name: tagName || '导入序列',
            color: '#a78bfa',
            fromFrame: start,
            toFrame: draft.frames.length - 1,
            loop: true,
          });
        }
        return { nextFrame: start, nextLayer: 0 };
      });
      if (mode === 'replace' && opts.targetWidth && opts.targetHeight) {
        setZoom(computeFitZoom(opts.targetWidth, opts.targetHeight));
      }
      showToast(`已导入 ${framesPixels.length} 帧像素素材`);
    },
    [mutateWithHistory, showToast],
  );

  const importPixelizedAndAnimate = useCallback(
    (
      baseFramePixels: Uint8ClampedArray,
      config: {
        targetWidth: number;
        targetHeight: number;
        action: ActionType | 'full_pack';
        frameCount?: number;
        intensity?: number;
        includeVfx?: boolean;
        preserveOutline?: boolean;
        segmentationMode?: SegmentationMode;
        engineMode?: AnimationEngineMode;
        syncPalette?: boolean;
        name?: string;
      },
    ) => {
      const w = config.targetWidth;
      const h = config.targetHeight;
      const intensity = config.intensity ?? 1.0;
      const includeVfx = config.includeVfx ?? true;
      const preserveOutline = config.preserveOutline ?? true;
      const segmentationMode = config.segmentationMode ?? 'auto';
      const engineMode = config.engineMode ?? 'auto';

      let generatedFrames: Uint8ClampedArray[] = [];
      let generatedPartMaps: Uint8Array[] = [];
      let frameNames: string[] = [];
      let tags: AnimationTag[] = [];

      if (config.action === 'full_pack') {
        const pack = generateFullActionPack(
          baseFramePixels,
          w,
          h,
          ['idle', 'walk', 'jump', 'attack', 'hurt', 'death'],
          undefined,
          { intensity, includeVfx, preserveOutline, segmentationMode, engineMode },
        );
        generatedFrames = pack.frames;
        generatedPartMaps = pack.partMaps;
        frameNames = pack.frameNames;
        tags = pack.tags;
      } else {
        const preset =
          ACTION_PRESETS.find((p) => p.id === config.action) ?? ACTION_PRESETS[0];
        const res = generateAnimationFrames(baseFramePixels, w, h, {
          action: config.action,
          frameCount: config.frameCount ?? preset.defaultFrames,
          intensity,
          includeVfx,
          preserveOutline,
          segmentationMode,
          engineMode,
        });
        generatedFrames = res.frames;
        generatedPartMaps = res.partMaps;
        frameNames = res.frames.map((_, i) => `${res.suggestedTag.name} ${i + 1}`);
        tags = [
          {
            id: uid('tag'),
            name: res.suggestedTag.name,
            color: res.suggestedTag.color,
            fromFrame: 0,
            toFrame: res.frames.length - 1,
            loop: res.suggestedTag.loop,
          },
        ];
      }

      mutateWithHistory((draft) => {
        draft.width = w;
        draft.height = h;
        if (config.name) {
          draft.name = config.name;
        }
        if (config.syncPalette) {
          const extracted = extractPaletteFromBuffer(baseFramePixels, 24);
          if (extracted.length > 0) {
            draft.palette = extracted;
            draft.paletteName = '导入图片提取色板';
          }
        }
        const dur = Math.round(1000 / draft.fps);
        draft.frames = generatedFrames.map((pix, idx) => ({
          id: uid('frm'),
          name: frameNames[idx] || `帧 ${idx + 1}`,
          durationMs: dur,
          rigPartMap: generatedPartMaps[idx],
          layers: [
            {
              id: uid('lyr'),
              name: '导入动作图层',
              visible: true,
              locked: false,
              opacity: 1,
              blendMode: 'normal',
              pixels: pix,
            },
          ],
        }));
        draft.tags = tags.map((t) => ({ ...t, id: uid('tag') }));
        setActiveTagId(null);
        return { nextFrame: 0, nextLayer: 0 };
      });
      setZoom(computeFitZoom(w, h));
      setIsPlaying(true);
      showToast(`已从图片生成 ${tags.length} 组动作共 ${generatedFrames.length} 帧`);
    },
    [mutateWithHistory, showToast],
  );

  const applyQuickTransform = useCallback(
    (kind: 'flipH' | 'flipV' | 'center' | 'outline' | 'shade' | 'cleanup' | 'clear') => {
      mutateWithHistory((draft) => {
        const frame = draft.frames[activeFrameIndex];
        const layer = frame?.layers[activeLayerIndex];
        if (!frame || !layer || layer.locked) return;
        const w = draft.width;
        const h = draft.height;
        frame.rigPartMap = undefined;

        switch (kind) {
          case 'flipH':
            layer.pixels = flipBufferHorizontal(layer.pixels, w, h);
            break;
          case 'flipV':
            layer.pixels = flipBufferVertical(layer.pixels, w, h);
            break;
          case 'center':
            layer.pixels = centerSpriteContent(layer.pixels, w, h, true);
            break;
          case 'outline':
            layer.pixels = applyAutoOutline(layer.pixels, w, h, 'dark');
            break;
          case 'shade':
            layer.pixels = applyAutoShading(layer.pixels, w, h);
            break;
          case 'cleanup':
            layer.pixels = cleanupOrphanPixels(layer.pixels, w, h);
            break;
          case 'clear':
            layer.pixels = createBuffer(w, h);
            break;
        }
      });
    },
    [mutateWithHistory, activeFrameIndex, activeLayerIndex],
  );

  const setPalette = useCallback((name: string, colors: string[]) => {
    setProject((p) => ({ ...p, paletteName: name, palette: [...colors] }));
  }, []);

  const extractPaletteFromActive = useCallback(() => {
    const frame = project.frames[activeFrameIndex];
    if (!frame) return;
    const comp = compositeLayers(frame.layers, project.width, project.height);
    const extracted = extractPaletteFromBuffer(comp, 24);
    if (extracted.length === 0) {
      showToast('当前帧为空，无法提取色板');
      return;
    }
    setProject((p) => ({
      ...p,
      paletteName: '当前帧提取色板',
      palette: extracted,
    }));
    showToast(`已从画布提取 ${extracted.length} 种颜色`);
  }, [project, activeFrameIndex, showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
        return;
      }

      const keyMap: Record<string, ToolType> = {
        b: 'pencil',
        e: 'eraser',
        g: 'fill',
        i: 'eyedropper',
        l: 'line',
        r: 'rect',
        o: 'ellipse',
        d: 'dither',
        s: 'shade',
        m: 'select',
        v: 'move',
      };
      const lower = e.key.toLowerCase();
      if (!e.ctrlKey && !e.metaKey && !e.altKey && keyMap[lower]) {
        setActiveTool(keyMap[lower]);
        return;
      }
      if (lower === 'x') {
        swapColors();
      } else if (e.key === '[') {
        setBrushSize((s) => Math.max(1, s - 1));
      } else if (e.key === ']') {
        setBrushSize((s) => Math.min(16, s + 1));
      } else if (e.key === ',') {
        setActiveFrameIndex((i) => Math.max(0, i - 1));
      } else if (e.key === '.') {
        setActiveFrameIndex((i) => Math.min(project.frames.length - 1, i + 1));
      } else if (e.key === 'Delete' && selection) {
        mutateWithHistory((draft) => {
          const l = draft.frames[activeFrameIndex]?.layers[activeLayerIndex];
          if (!l || l.locked) return;
          for (let y = selection.y; y < selection.y + selection.h; y++) {
            for (let x = selection.x; x < selection.x + selection.w; x++) {
              if (x < 0 || y < 0 || x >= draft.width || y >= draft.height) continue;
              const idx = (y * draft.width + x) * 4;
              l.pixels[idx] = 0;
              l.pixels[idx + 1] = 0;
              l.pixels[idx + 2] = 0;
              l.pixels[idx + 3] = 0;
            }
          }
        });
        setSelection(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    swapColors,
    project.frames.length,
    selection,
    mutateWithHistory,
    activeFrameIndex,
    activeLayerIndex,
  ]);

  const value: StoreValue = {
    project,
    activeFrameIndex,
    activeLayerIndex,
    activeTool,
    primaryColor,
    secondaryColor,
    brushSize,
    pixelPerfect,
    symmetry,
    filledShape,
    contiguousFill,
    shadeMode,
    onionSkin,
    showGrid,
    showPartOverlay,
    showSkeleton,
    zoom,
    isPlaying,
    activeTagId,
    activeRightTab,
    selection,
    canUndo: undoStackRef.current.length > 0,
    canRedo: redoStackRef.current.length > 0,
    toastMessage,
    pendingImportFile,
    setPendingImportFile,

    setActiveFrameIndex,
    setActiveLayerIndex,
    setActiveTool,
    setPrimaryColor,
    setSecondaryColor,
    swapColors,
    setBrushSize,
    setPixelPerfect,
    setSymmetry,
    setFilledShape,
    setContiguousFill,
    setShadeMode,
    setOnionSkin,
    setShowGrid,
    setShowPartOverlay,
    setShowSkeleton,
    updateActiveFrameSkeleton,
    resetActiveFrameSkeleton,
    setZoom,
    setIsPlaying,
    setActiveTagId,
    setActiveRightTab,
    setSelection,
    showToast,

    setProjectName,
    setFps,
    createNewProject,
    resizeProjectCanvas,
    loadProjectObject,
    commitLayerPixels,
    addFrame,
    duplicateFrame,
    deleteFrame,
    moveFrame,
    setFrameDuration,
    addLayer,
    duplicateLayer,
    deleteLayer,
    moveLayer,
    mergeLayerDown,
    updateLayerMeta,
    addTag,
    deleteTag,
    applyProceduralAsset,
    applyGeneratedAnimation,
    applyFullActionPack,
    interpolateActiveWithNext,
    importPixelizedFrames,
    importPixelizedAndAnimate,
    applyQuickTransform,
    setPalette,
    extractPaletteFromActive,
    undo,
    redo,
    aiSettings,
    activeAiConfig,
    activeAi3dConfig,
    updateAiSettings,
    aiSettingsModalOpen,
    aiSettingsModalTab,
    openAiSettingsModal,
    closeAiSettingsModal,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};

export function useProjectStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useProjectStore 必须在 ProjectStoreProvider 内使用');
  return ctx;
}

export { ACTION_PRESETS, PALETTE_PRESETS };
