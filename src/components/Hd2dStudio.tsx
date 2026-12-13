import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Box,
  Camera,
  Dices,
  Download,
  ImageDown,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trees,
  Wand2,
} from 'lucide-react';
import { Ai3dImportModal, type Ai3dGeneratedPayload } from './Ai3dImportModal';
import { triggerFileDownload } from '../engine/exporter';
import {
  cloneObjectDeep,
  createPixelizedGlbClone,
  voxelizeObjectToVoxelGeometry,
} from '../engine/hd2dGlbStylizer';
import {
  buildVoxelReliefGeometry,
  exportObjectToGlb,
  exportObjectToObj,
  generateSpriteNormalMap,
  type VoxelMeshResult,
} from '../engine/hd2dMeshBuilder';
import {
  buildHd2dDioramaStage,
  buildHd2dPropGroup,
  createSpriteDataTexture,
  disposeObject3D,
  getLightingPresetConfig,
  type DioramaStageResult,
} from '../engine/hd2dSceneBuilder';
import { compositeLayers } from '../engine/pixelBuffer';
import { pixelizeImageData } from '../engine/pixelizer';
import { useProjectStore } from '../store/useProjectStore';
import type {
  DioramaBiome,
  MultiViewSprites,
  Hd2dConfig,
  Hd2dLightingPreset,
  Hd2dModelMode,
  Hd2dPropType,
  VoxelDepthProfile,
} from '../types/project';

interface Hd2dStudioProps {
  onSwitchTo2d: () => void;
}

const DEFAULT_CONFIG: Hd2dConfig = {
  modelMode: 'voxel_relief',
  depthProfile: 'pillow',
  extrudeDepth: 0.28,
  voxelResolution: 64,
  dioramaBiome: 'forest',
  dioramaSpriteStyle: 'billboard',
  propType: 'cottage',
  sceneSeed: 1024,
  lightingPreset: 'golden_hour',
  sunAngle: 38,
  sunIntensity: 2.1,
  lanternIntensity: 2.2,
  fogDensity: 0.024,
  tiltShift: true,
  autoRotate: false,
  showWireframe: false,
  showGrid: true,
  normalStrength: 1.5,
  ai3dStyleMode: 'original',
  ai3dPixelTexSize: 64,
  ai3dVoxelRes: 48,
};

interface CachedFrameAssets {
  colorTex?: THREE.DataTexture;
  normalTex?: THREE.DataTexture;
  voxel?: VoxelMeshResult;
}

const PROP_LABELS: Record<Hd2dPropType, string> = {
  cottage: '中世纪像素木屋',
  shrine: '地牢石砌祭坛',
  watchtower: '城堡像素箭塔',
  lantern_tree: '古树与街灯',
  stone_bridge: '拱形石桥微缩景',
};

const BIOME_LABELS: Record<DioramaBiome, string> = {
  forest: '林间古道',
  dungeon: '地牢火把秘境',
  moonbridge: '月夜石桥水岸',
};

const LIGHTING_LABELS: Record<Hd2dLightingPreset, string> = {
  golden_hour: '黄昏金光 (八方旅人风)',
  torch_night: '暗夜火把 (地牢探险)',
  misty_dawn: '晨雾微光 (森林秘境)',
  studio: '棚拍白光 (模型检视)',
};

export const Hd2dStudio: React.FC<Hd2dStudioProps> = ({ onSwitchTo2d }) => {
  const {
    project,
    activeFrameIndex,
    setActiveFrameIndex,
    activeTagId,
    isPlaying,
    setIsPlaying,
    importPixelizedFrames,
    showToast,
  } = useProjectStore();

  const [config, setConfig] = useState<Hd2dConfig>(DEFAULT_CONFIG);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [meshStats, setMeshStats] = useState({ voxels: 0, triangles: 0, gridLabel: '' });
  const [isExporting, setIsExporting] = useState(false);
  const [ai3dModalOpen, setAi3dModalOpen] = useState(false);
  const [savedMultiViews, setSavedMultiViews] = useState<MultiViewSprites | null>(null);
  const [ai3dMeta, setAi3dMeta] = useState<{
    name: string;
    kind: 'glb' | 'voxel';
    version: number;
  } | null>(null);

  const mountRef = useRef<HTMLDivElement>(null);
  const configRef = useRef<Hd2dConfig>(config);
  configRef.current = config;

  const projectRef = useRef(project);
  projectRef.current = project;

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const activeFrameIndexRef = useRef(activeFrameIndex);
  activeFrameIndexRef.current = activeFrameIndex;

  const activeTagIdRef = useRef(activeTagId);
  activeTagIdRef.current = activeTagId;

  // Three.js scene refs
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    hemiLight: THREE.HemisphereLight;
    sunLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    accentLight: THREE.PointLight;
    soloBaseGroup: THREE.Group;
    gridHelper: THREE.GridHelper;
    subjectGroup: THREE.Group;
    billboardMesh: THREE.Mesh;
    billboardMat: THREE.MeshStandardMaterial;
    billboardDepthMat: THREE.MeshDepthMaterial;
    voxelMesh: THREE.Mesh;
    voxelMat: THREE.MeshStandardMaterial;
    stageRoot: THREE.Group;
    dioramaData: DioramaStageResult | null;
    propGroup: THREE.Group | null;
    ai3dRawGroup: THREE.Group | null;
    ai3dDisplayRoot: THREE.Group;
    frameCache: Map<number, CachedFrameAssets>;
    displayedFrameIdx: number;
  } | null>(null);

  const activeRange = useMemo(() => {
    const total = project.frames.length;
    if (total === 0) return { start: 0, end: 0 };
    const tag = project.tags.find((t) => t.id === activeTagId);
    if (!tag) return { start: 0, end: total - 1 };
    const start = Math.max(0, Math.min(total - 1, tag.fromFrame));
    const end = Math.max(start, Math.min(total - 1, tag.toFrame));
    return { start, end };
  }, [project.frames.length, project.tags, activeTagId]);

  const disposeFrameCache = useCallback(() => {
    const t = threeRef.current;
    if (!t) return;
    t.frameCache.forEach((entry) => {
      entry.colorTex?.dispose();
      entry.normalTex?.dispose();
      entry.voxel?.geometry.dispose();
    });
    t.frameCache.clear();
  }, []);

  const getOrBuildFrameAssets = useCallback((frameIdx: number): CachedFrameAssets => {
    const t = threeRef.current;
    const proj = projectRef.current;
    const cfg = configRef.current;
    if (!t || proj.frames.length === 0) return {};

    const safeIdx = Math.max(0, Math.min(proj.frames.length - 1, frameIdx));
    const cached = t.frameCache.get(safeIdx);
    if (cached) return cached;

    const frame = proj.frames[safeIdx];
    const pixels = compositeLayers(frame.layers, proj.width, proj.height);
    const entry: CachedFrameAssets = {};

    const useBillboard =
      cfg.modelMode === 'billboard' ||
      (cfg.modelMode === 'diorama' && cfg.dioramaSpriteStyle === 'billboard');
    const useVoxel =
      cfg.modelMode === 'voxel_relief' ||
      (cfg.modelMode === 'diorama' && cfg.dioramaSpriteStyle === 'voxel');

    if (useBillboard) {
      const normalPixels = generateSpriteNormalMap(
        pixels,
        proj.width,
        proj.height,
        cfg.normalStrength,
      );
      entry.colorTex = createSpriteDataTexture(pixels, proj.width, proj.height, true);
      entry.normalTex = createSpriteDataTexture(normalPixels, proj.width, proj.height, false);
    }

    if (useVoxel) {
      entry.voxel = buildVoxelReliefGeometry(pixels, proj.width, proj.height, {
        profile: cfg.depthProfile,
        maxDepth: cfg.extrudeDepth,
        maxGridSize: cfg.voxelResolution,
      });
    }

    t.frameCache.set(safeIdx, entry);
    return entry;
  }, []);

  const applyFrameToSubject = useCallback(
    (frameIdx: number) => {
      const t = threeRef.current;
      const proj = projectRef.current;
      const cfg = configRef.current;
      if (!t || proj.frames.length === 0) return;

      const assets = getOrBuildFrameAssets(frameIdx);
      t.displayedFrameIdx = frameIdx;

      const showSubject =
        cfg.modelMode !== 'prop' &&
        cfg.modelMode !== 'ai_3d' &&
        !(cfg.modelMode === 'diorama' && cfg.dioramaSpriteStyle === 'ai_3d');
      t.subjectGroup.visible = showSubject;
      if (!showSubject) return;

      const useBillboard =
        cfg.modelMode === 'billboard' ||
        (cfg.modelMode === 'diorama' && cfg.dioramaSpriteStyle === 'billboard');
      const useVoxel =
        cfg.modelMode === 'voxel_relief' ||
        (cfg.modelMode === 'diorama' && cfg.dioramaSpriteStyle === 'voxel');

      t.billboardMesh.visible = useBillboard;
      t.voxelMesh.visible = useVoxel;

      if (useBillboard && assets.colorTex && assets.normalTex) {
        const aspect = proj.width / Math.max(1, proj.height);
        t.billboardMesh.scale.set(aspect * 2.0, 2.0, 1);
        t.billboardMesh.position.set(0, 1.0, 0);
        t.billboardMat.map = assets.colorTex;
        t.billboardMat.normalMap = assets.normalTex;
        t.billboardMat.normalScale.set(cfg.normalStrength, cfg.normalStrength);
        t.billboardMat.wireframe = cfg.showWireframe;
        t.billboardMat.needsUpdate = true;

        t.billboardDepthMat.map = assets.colorTex;
        t.billboardDepthMat.needsUpdate = true;

        setMeshStats({
          voxels: proj.width * proj.height,
          triangles: 2,
          gridLabel: `${proj.width}×${proj.height} 法线纸片`,
        });
      }

      if (useVoxel && assets.voxel) {
        t.voxelMesh.geometry = assets.voxel.geometry;
        t.voxelMat.wireframe = cfg.showWireframe;
        t.voxelMat.needsUpdate = true;
        setMeshStats({
          voxels: assets.voxel.voxelCount,
          triangles: assets.voxel.triangleCount,
          gridLabel: `${assets.voxel.gridWidth}×${assets.voxel.gridHeight} 体素`,
        });
      }
    },
    [getOrBuildFrameAssets],
  );

  // Initialize WebGLRenderer & Three.js Scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : '浏览器不支持 WebGL 三维渲染');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 540);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 540),
      0.1,
      80,
    );
    camera.position.set(0, 3.0, 5.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 1.0, 0);
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2.0;
    controls.maxDistance = 18.0;
    controls.update();

    // Lighting rig
    const hemiLight = new THREE.HemisphereLight(0xfef3c7, 0x2d2236, 0.65);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffcf7d, 2.1);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 0.5;
    sunLight.shadow.camera.far = 26;
    sunLight.shadow.camera.left = -6.5;
    sunLight.shadow.camera.right = 6.5;
    sunLight.shadow.camera.top = 6.5;
    sunLight.shadow.camera.bottom = -6.5;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.75);
    rimLight.position.set(-4.5, 4.2, -5.0);
    scene.add(rimLight);

    const accentLight = new THREE.PointLight(0xffa63d, 2.0, 9.0, 1.5);
    accentLight.position.set(1.6, 1.8, 1.8);
    scene.add(accentLight);

    // Solo pedestal + ground plane + grid
    const soloBaseGroup = new THREE.Group();
    soloBaseGroup.name = 'solo_base';
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x161a24,
      roughness: 0.92,
      metalness: 0.05,
    });
    const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(32, 32), groundMat);
    groundPlane.rotation.x = -Math.PI / 2;
    groundPlane.position.y = -0.002;
    groundPlane.receiveShadow = true;
    soloBaseGroup.add(groundPlane);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.5, 0.14, 24),
      new THREE.MeshStandardMaterial({ color: 0x232a3b, roughness: 0.85, metalness: 0.1 }),
    );
    pedestal.position.y = -0.072;
    pedestal.receiveShadow = true;
    soloBaseGroup.add(pedestal);
    scene.add(soloBaseGroup);

    const gridHelper = new THREE.GridHelper(12, 24, 0x38bdf8, 0x22293a);
    gridHelper.position.y = 0.002;
    scene.add(gridHelper);

    // Subject container (billboard + voxel)
    const subjectGroup = new THREE.Group();
    subjectGroup.name = 'sprite_subject';
    scene.add(subjectGroup);

    const billboardMat = new THREE.MeshStandardMaterial({
      alphaTest: 0.15,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.06,
    });
    const billboardDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      alphaTest: 0.15,
    });
    const billboardMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), billboardMat);
    billboardMesh.name = 'hd2d_billboard';
    billboardMesh.castShadow = true;
    billboardMesh.receiveShadow = true;
    billboardMesh.customDepthMaterial = billboardDepthMat;
    subjectGroup.add(billboardMesh);

    const voxelMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.58,
      metalness: 0.08,
    });
    const voxelMesh = new THREE.Mesh(new THREE.BufferGeometry(), voxelMat);
    voxelMesh.name = 'hd2d_voxel_relief';
    voxelMesh.castShadow = true;
    voxelMesh.receiveShadow = true;
    subjectGroup.add(voxelMesh);

    // Stage container for Diorama / Props
    const stageRoot = new THREE.Group();
    stageRoot.name = 'stage_root';
    scene.add(stageRoot);

    const ai3dDisplayRoot = new THREE.Group();
    ai3dDisplayRoot.name = 'ai3d_display_root';
    scene.add(ai3dDisplayRoot);

    threeRef.current = {
      renderer,
      scene,
      camera,
      controls,
      hemiLight,
      sunLight,
      rimLight,
      accentLight,
      soloBaseGroup,
      gridHelper,
      subjectGroup,
      billboardMesh,
      billboardMat,
      billboardDepthMat,
      voxelMesh,
      voxelMat,
      stageRoot,
      dioramaData: null,
      propGroup: null,
      ai3dRawGroup: null,
      ai3dDisplayRoot,
      frameCache: new Map(),
      displayedFrameIdx: activeFrameIndexRef.current,
    };

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let frameAccumMs = 0;
    let localPlayIdx = activeFrameIndexRef.current;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const t = threeRef.current;
      if (!t) return;
      const cfg = configRef.current;
      const proj = projectRef.current;

      // Advance sprite animation playback smoothly in 3D
      if (isPlayingRef.current && proj.frames.length > 1 && cfg.modelMode !== 'prop') {
        const tag = proj.tags.find((tg) => tg.id === activeTagIdRef.current);
        const start = tag ? Math.max(0, Math.min(proj.frames.length - 1, tag.fromFrame)) : 0;
        const end = tag ? Math.max(start, Math.min(proj.frames.length - 1, tag.toFrame)) : proj.frames.length - 1;
        if (localPlayIdx < start || localPlayIdx > end) {
          localPlayIdx = start;
        }
        const curFrm = proj.frames[localPlayIdx];
        const dur = curFrm?.durationMs || Math.round(1000 / Math.max(1, proj.fps));
        frameAccumMs += dt * 1000;
        if (frameAccumMs >= dur) {
          frameAccumMs = 0;
          localPlayIdx = localPlayIdx >= end ? start : localPlayIdx + 1;
          applyFrameToSubject(localPlayIdx);
        }
      } else {
        localPlayIdx = activeFrameIndexRef.current;
        if (t.displayedFrameIdx !== localPlayIdx) {
          applyFrameToSubject(localPlayIdx);
        }
      }

      // Diorama atmospheric animations
      const elapsed = now * 0.001;
      if (t.dioramaData) {
        for (const fl of t.dioramaData.flickeringLights) {
          const wave =
            Math.sin(elapsed * 7.2 + fl.phase) * 0.14 +
            Math.sin(elapsed * 13.5 + fl.phase * 2.1) * 0.08;
          fl.light.intensity = Math.max(0.1, fl.baseIntensity * (cfg.lanternIntensity / 2.2) * (1 + wave));
        }

        const pPos = t.dioramaData.particles.geometry.getAttribute('position');
        if (pPos) {
          for (let i = 0; i < pPos.count; i++) {
            const baseY = pPos.getY(i);
            const nextY = baseY + Math.sin(elapsed * 1.4 + i) * 0.003;
            pPos.setY(i, nextY > 3.1 ? 0.35 : nextY < 0.25 ? 2.7 : nextY);
          }
          pPos.needsUpdate = true;
        }

        if (t.dioramaData.waterMesh) {
          const mat = t.dioramaData.waterMesh.material as THREE.MeshStandardMaterial;
          if (mat.map) {
            mat.map.offset.x = (elapsed * 0.03) % 1;
          }
        }
      }

      // Floating shrine crystal animation in prop mode
      if (t.propGroup) {
        t.propGroup.traverse((child) => {
          if (child.userData.floatCrystal) {
            child.position.y = 1.86 + Math.sin(elapsed * 2.3) * 0.12;
            child.rotation.y = elapsed * 1.1;
          }
        });
      }

      controls.autoRotate = cfg.autoRotate;
      controls.autoRotateSpeed = 1.6;
      controls.update();
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeFrameCache();
      if (threeRef.current?.dioramaData) {
        disposeObject3D(threeRef.current.dioramaData.group);
      }
      if (threeRef.current?.propGroup) {
        disposeObject3D(threeRef.current.propGroup);
      }
      if (threeRef.current?.ai3dDisplayRoot) {
        disposeObject3D(threeRef.current.ai3dDisplayRoot);
      }
      if (threeRef.current?.ai3dRawGroup) {
        disposeObject3D(threeRef.current.ai3dRawGroup);
      }
      disposeObject3D(soloBaseGroup);
      billboardMesh.geometry.dispose();
      billboardMat.dispose();
      billboardDepthMat.dispose();
      voxelMesh.geometry.dispose();
      voxelMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      threeRef.current = null;
    };
  }, [applyFrameToSubject, disposeFrameCache]);

  // Rebuild cached subject frames when sprite data or voxel/normal parameters change
  useEffect(() => {
    const t = threeRef.current;
    if (!t) return;
    disposeFrameCache();
    applyFrameToSubject(activeFrameIndex);
  }, [
    project.frames,
    project.width,
    project.height,
    config.modelMode,
    config.dioramaSpriteStyle,
    config.depthProfile,
    config.extrudeDepth,
    config.voxelResolution,
    config.normalStrength,
    activeFrameIndex,
    disposeFrameCache,
    applyFrameToSubject,
  ]);

  // Rebuild Diorama or Prop stage when mode/biome/propType/seed/wireframe changes
  useEffect(() => {
    const t = threeRef.current;
    if (!t) return;

    if (t.dioramaData) {
      t.stageRoot.remove(t.dioramaData.group);
      disposeObject3D(t.dioramaData.group);
      t.dioramaData = null;
    }
    if (t.propGroup) {
      t.stageRoot.remove(t.propGroup);
      disposeObject3D(t.propGroup);
      t.propGroup = null;
    }

    const isSolo =
      config.modelMode === 'billboard' ||
      config.modelMode === 'voxel_relief' ||
      config.modelMode === 'ai_3d';
    t.soloBaseGroup.visible = isSolo || config.modelMode === 'prop';
    t.gridHelper.visible = config.showGrid && config.modelMode !== 'diorama';

    if (config.modelMode === 'diorama') {
      const diorama = buildHd2dDioramaStage(config.dioramaBiome, config.sceneSeed);
      t.dioramaData = diorama;
      t.stageRoot.add(diorama.group);
      applyFrameToSubject(activeFrameIndex);
    } else if (config.modelMode === 'prop') {
      const prop = buildHd2dPropGroup(config.propType, config.sceneSeed);
      let triCount = 0;
      let meshCount = 0;
      prop.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          meshCount += 1;
          const pos = obj.geometry.getAttribute('position');
          const idx = obj.geometry.getIndex();
          if (idx) triCount += Math.floor(idx.count / 3);
          else if (pos) triCount += Math.floor(pos.count / 3);
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              m.wireframe = config.showWireframe;
            }
          }
        }
      });
      t.propGroup = prop;
      t.stageRoot.add(prop);
      setMeshStats({
        voxels: meshCount,
        triangles: triCount,
        gridLabel: `${PROP_LABELS[config.propType]}`,
      });
    } else {
      applyFrameToSubject(activeFrameIndex);
    }
  }, [
    config.modelMode,
    config.dioramaBiome,
    config.propType,
    config.sceneSeed,
    config.showWireframe,
    config.showGrid,
    activeFrameIndex,
    applyFrameToSubject,
  ]);

  // Rebuild AI-generated 3D display tree when model or HD-2D stylization mode changes
  useEffect(() => {
    const t = threeRef.current;
    if (!t) return;

    while (t.ai3dDisplayRoot.children.length > 0) {
      const child = t.ai3dDisplayRoot.children[0];
      t.ai3dDisplayRoot.remove(child);
      disposeObject3D(child);
    }

    const showAi3d =
      config.modelMode === 'ai_3d' ||
      (config.modelMode === 'diorama' && config.dioramaSpriteStyle === 'ai_3d');
    t.ai3dDisplayRoot.visible = showAi3d && Boolean(t.ai3dRawGroup);

    if (!showAi3d || !t.ai3dRawGroup) return;

    let displayGroup: THREE.Group;
    let statVoxels = 0;
    let statTris = 0;
    let statLabel = ai3dMeta?.name || 'AI 3D 模型';

    if (config.ai3dStyleMode === 'voxelized') {
      const res = voxelizeObjectToVoxelGeometry(t.ai3dRawGroup, config.ai3dVoxelRes);
      const vMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.08,
        wireframe: config.showWireframe,
      });
      const vMesh = new THREE.Mesh(res.geometry, vMat);
      vMesh.name = `${ai3dMeta?.name || 'ai3d'}_voxelized`;
      vMesh.castShadow = true;
      vMesh.receiveShadow = true;
      displayGroup = new THREE.Group();
      displayGroup.add(vMesh);
      statVoxels = res.voxelCount;
      statTris = res.triangleCount;
      statLabel = `${res.resolution}³ 体素化 AI 3D`;
    } else if (config.ai3dStyleMode === 'pixel_tex') {
      displayGroup = createPixelizedGlbClone(
        t.ai3dRawGroup,
        config.ai3dPixelTexSize,
        config.showWireframe,
      );
      displayGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          statVoxels += 1;
          const pos = obj.geometry.getAttribute('position');
          const idx = obj.geometry.getIndex();
          if (idx) statTris += Math.floor(idx.count / 3);
          else if (pos) statTris += Math.floor(pos.count / 3);
        }
      });
      statLabel = `${config.ai3dPixelTexSize}px 像素化贴图`;
    } else {
      displayGroup = cloneObjectDeep(t.ai3dRawGroup, config.showWireframe);
      displayGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          statVoxels += 1;
          const pos = obj.geometry.getAttribute('position');
          const idx = obj.geometry.getIndex();
          if (idx) statTris += Math.floor(idx.count / 3);
          else if (pos) statTris += Math.floor(pos.count / 3);
        }
      });
      statLabel = ai3dMeta?.kind === 'voxel' ? '多视角 360° 体素' : 'AI 原版 3D 网格';
    }

    t.ai3dDisplayRoot.add(displayGroup);
    if (config.modelMode === 'ai_3d') {
      setMeshStats({
        voxels: statVoxels,
        triangles: statTris,
        gridLabel: statLabel,
      });
    }
  }, [
    ai3dMeta,
    config.modelMode,
    config.dioramaSpriteStyle,
    config.ai3dStyleMode,
    config.ai3dPixelTexSize,
    config.ai3dVoxelRes,
    config.showWireframe,
  ]);

  // Update lighting & fog dynamically without rebuilding geometry
  useEffect(() => {
    const t = threeRef.current;
    if (!t) return;
    const preset = getLightingPresetConfig(config.lightingPreset);

    t.scene.background = new THREE.Color(preset.bgHex);
    t.scene.fog =
      config.fogDensity > 0.001
        ? new THREE.FogExp2(preset.fogHex, config.fogDensity)
        : null;

    t.hemiLight.color.setHex(preset.hemiSky);
    t.hemiLight.groundColor.setHex(preset.hemiGround);
    t.hemiLight.intensity = preset.hemiIntensity;

    const rad = (config.sunAngle * Math.PI) / 180;
    t.sunLight.position.set(Math.cos(rad) * 6.5, 7.2, Math.sin(rad) * 6.5);
    t.sunLight.color.setHex(preset.sunColor);
    t.sunLight.intensity = config.sunIntensity;

    t.rimLight.color.setHex(preset.rimColor);
    t.rimLight.intensity = preset.rimIntensity;

    t.accentLight.color.setHex(preset.lanternColor);
    t.accentLight.intensity =
      config.modelMode === 'diorama' ? config.lanternIntensity * 0.45 : config.lanternIntensity;
  }, [
    config.lightingPreset,
    config.sunAngle,
    config.sunIntensity,
    config.lanternIntensity,
    config.fogDensity,
    config.modelMode,
  ]);

  const handleResetCamera = () => {
    const t = threeRef.current;
    if (!t) return;
    if (config.modelMode === 'diorama') {
      t.camera.position.set(0, 3.8, 7.4);
      t.controls.target.set(0, 0.9, 0);
    } else if (config.modelMode === 'prop') {
      t.camera.position.set(3.8, 3.4, 5.2);
      t.controls.target.set(0, 1.3, 0);
    } else {
      t.camera.position.set(0, 2.4, 5.0);
      t.controls.target.set(0, 1.0, 0);
    }
    t.controls.update();
  };

  const getExportTarget = (): THREE.Object3D | null => {
    const t = threeRef.current;
    if (!t) return null;
    if (config.modelMode === 'prop' && t.propGroup) return t.propGroup;
    if (config.modelMode === 'ai_3d') {
      return t.ai3dDisplayRoot.children.length > 0 ? t.ai3dDisplayRoot : null;
    }
    if (config.modelMode === 'diorama') {
      const combined = new THREE.Group();
      combined.name = `${project.name}_hd2d_diorama`;
      if (t.dioramaData) {
        combined.add(t.dioramaData.group.clone());
      }
      if (config.dioramaSpriteStyle === 'ai_3d' && t.ai3dDisplayRoot.children.length > 0) {
        combined.add(cloneObjectDeep(t.ai3dDisplayRoot));
      } else if (config.dioramaSpriteStyle === 'voxel') {
        const clone = t.voxelMesh.clone();
        combined.add(clone);
      } else {
        const clone = t.billboardMesh.clone();
        combined.add(clone);
      }
      return combined;
    }
    if (config.modelMode === 'voxel_relief') return t.voxelMesh;
    return t.billboardMesh;
  };

  const handleExportGlb = async () => {
    const target = getExportTarget();
    if (!target) return;
    setIsExporting(true);
    try {
      const blob = await exportObjectToGlb(target);
      const suffix = config.modelMode === 'prop' ? config.propType : config.modelMode;
      triggerFileDownload(blob, `${project.name || 'pixelforge'}_${suffix}.glb`);
      showToast('已导出 .GLB 三维模型');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出 GLB 失败');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportObj = () => {
    const target = getExportTarget();
    if (!target) return;
    const objText = exportObjectToObj(target);
    const blob = new Blob([objText], { type: 'text/plain;charset=utf-8' });
    const suffix = config.modelMode === 'prop' ? config.propType : config.modelMode;
    triggerFileDownload(blob, `${project.name || 'pixelforge'}_${suffix}.obj`);
    showToast('已导出 .OBJ 三维模型');
  };

  const handleExportPng = () => {
    const t = threeRef.current;
    if (!t) return;
    t.renderer.render(t.scene, t.camera);
    t.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      triggerFileDownload(blob, `${project.name || 'pixelforge'}_hd2d_render.png`);
      showToast('已导出高清 3D 渲染图 PNG');
    }, 'image/png');
  };

  const handleCaptureTo2d = () => {
    const t = threeRef.current;
    if (!t) return;

    const prevBg = t.scene.background;
    const prevFog = t.scene.fog;
    const prevGrid = t.gridHelper.visible;
    const prevBase = t.soloBaseGroup.visible;

    // Render clean transparent foreground if solo or prop mode
    if (config.modelMode !== 'diorama') {
      t.scene.background = null;
      t.scene.fog = null;
      t.gridHelper.visible = false;
      if (config.modelMode === 'prop' || config.modelMode === 'ai_3d') {
        t.soloBaseGroup.visible = false;
      }
      t.renderer.setClearAlpha(0);
    }

    t.renderer.render(t.scene, t.camera);
    const canvas = t.renderer.domElement;
    const tmp = document.createElement('canvas');
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    const ctx = tmp.getContext('2d');

    if (ctx) {
      ctx.drawImage(canvas, 0, 0);
      const imgData = ctx.getImageData(0, 0, tmp.width, tmp.height);
      const frames = pixelizeImageData(
        { data: imgData.data, width: tmp.width, height: tmp.height },
        {
          targetWidth: project.width,
          targetHeight: project.height,
          cols: 1,
          rows: 1,
          removeBgMode: 'none',
          bgTolerance: 18,
          bgColorHex: '#000000',
          quantizeMode: 'medianCut',
          colorCount: Math.min(64, Math.max(24, project.palette.length || 32)),
          ditherStrength: 0.04,
          alignBottomCenter: true,
          cleanupOrphans: true,
          autoOutline: false,
          autoCropSubject: true,
          keepAspectRatio: true,
          marginPx: 1,
        },
        project.palette,
      );

      if (frames.length > 0) {
        importPixelizedFrames(frames, 'append', { tagName: '3D视角捕获' });
        showToast('已将当前 3D 视角像素化并追加到时间轴');
      }
    }

    // Restore viewport visuals
    t.scene.background = prevBg;
    t.scene.fog = prevFog;
    t.gridHelper.visible = prevGrid;
    t.soloBaseGroup.visible = prevBase;
    t.renderer.setClearAlpha(1);
    t.renderer.render(t.scene, t.camera);
  };

  const updateConfig = <K extends keyof Hd2dConfig>(key: K, value: Hd2dConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleAi3dModelGenerated = (payload: Ai3dGeneratedPayload) => {
    const t = threeRef.current;
    if (!t) return;

    if (t.ai3dRawGroup) {
      disposeObject3D(t.ai3dRawGroup);
      t.ai3dRawGroup = null;
    }

    if (payload.kind === 'glb' && payload.glbGroup) {
      t.ai3dRawGroup = payload.glbGroup;
    } else if (payload.kind === 'voxel' && payload.voxelGeometry) {
      const vMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.08,
      });
      const vMesh = new THREE.Mesh(payload.voxelGeometry, vMat);
      vMesh.name = payload.name;
      vMesh.castShadow = true;
      vMesh.receiveShadow = true;
      const grp = new THREE.Group();
      grp.name = payload.name;
      grp.add(vMesh);
      t.ai3dRawGroup = grp;
    }

    setSavedMultiViews(payload.multiViews ?? null);
    setAi3dMeta((prev) => ({
      name: payload.name,
      kind: payload.kind,
      version: (prev?.version ?? 0) + 1,
    }));
    setConfig((prev) => ({
      ...prev,
      modelMode: 'ai_3d',
      ai3dStyleMode: 'original',
    }));
  };

  return (
    <div className="hd2d-studio">
      <div className="hd2d-viewport-wrap">
        <div ref={mountRef} className="hd2d-canvas-host" />

        {config.tiltShift && (
          <>
            <div className="hd2d-tiltshift-top" />
            <div className="hd2d-tiltshift-bottom" />
            <div className="hd2d-vignette" />
          </>
        )}

        {webglError && (
          <div className="hd2d-error-overlay">
            <Box size={32} color="#f87171" />
            <div style={{ fontWeight: 700 }}>WebGL 三维视口初始化失败</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{webglError}</div>
          </div>
        )}

        <div className="hd2d-hud-top">
          <div className="hd2d-hud-pill">
            <Sparkles size={13} color="#38bdf8" />
            <span>HD-2D 实时三维视口</span>
            <span className="mono" style={{ color: '#94a3b8' }}>
              {meshStats.gridLabel || `${project.width}×${project.height}`} · {meshStats.triangles} 面
            </span>
          </div>

          <div className="top-bar-group">
            <button
              className="btn-magic"
              onClick={() => setAi3dModalOpen(true)}
              title="导入任意 2D 图片或当前角色，AI 生成真 3D GLB 或 360° 多视角体素模型"
            >
              <Wand2 size={13} />
              <span>AI 图生 3D 模型</span>
            </button>
            {config.modelMode !== 'prop' && config.modelMode !== 'ai_3d' && project.frames.length > 1 && (
              <button
                className={`btn-surface ${isPlaying ? 'active' : ''}`}
                onClick={() => setIsPlaying(!isPlaying)}
                title="在三维场景中播放或暂停 2D 序列帧动画"
              >
                {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                <span>
                  {isPlaying
                    ? '暂停 3D 动作'
                    : `播放动作 (${activeRange.end - activeRange.start + 1} 帧)`}
                </span>
              </button>
            )}
            <button className="btn-surface" onClick={handleResetCamera} title="重置三维镜头角度">
              <RotateCcw size={13} />
              <span>重置视角</span>
            </button>
            <button className="btn-surface" onClick={onSwitchTo2d} title="返回 2D 像素绘图编辑">
              <Layers size={13} />
              <span>回到 2D 编辑</span>
            </button>
          </div>
        </div>

        <div className="hd2d-hud-bottom">
          <span>左键拖拽旋转 · 右键平移 · 滚轮缩放</span>
          {config.modelMode !== 'prop' && (
            <span className="mono">
              当前帧 #{activeFrameIndex + 1}/{project.frames.length}
            </span>
          )}
        </div>
      </div>

      <aside className="hd2d-sidebar">
        <div className="panel-section">
          <div className="section-title">
            <span>三维生成模式</span>
            <span style={{ color: '#38bdf8', fontWeight: 600 }}>HD-2D</span>
          </div>
          <div className="form-grid-2">
            {(
              [
                ['billboard', 'HD-2D 立体纸片', <Layers key="i" size={13} />],
                ['voxel_relief', '体素挤出 3D', <Box key="i" size={13} />],
                ['diorama', 'HD-2D 微缩场景', <Trees key="i" size={13} />],
                ['prop', '3D 建筑与道具', <Sparkles key="i" size={13} />],
              ] as Array<[Hd2dModelMode, string, React.ReactNode]>
            ).map(([mode, label, icon]) => (
              <button
                key={mode}
                className={`btn-surface ${config.modelMode === mode ? 'active' : ''}`}
                style={{ justifyContent: 'flex-start', padding: '7px 8px' }}
                onClick={() => updateConfig('modelMode', mode)}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            className={`btn-magic ${config.modelMode === 'ai_3d' ? 'active' : ''}`}
            style={{ width: '100%' }}
            onClick={() => {
              if (!ai3dMeta) {
                setAi3dModalOpen(true);
              } else {
                updateConfig('modelMode', 'ai_3d');
              }
            }}
          >
            <Wand2 size={14} />
            <span>
              {ai3dMeta ? `AI 图生 3D 模型 (${ai3dMeta.name})` : 'AI 导入图片生成真 3D 模型'}
            </span>
          </button>
        </div>

        {config.modelMode === 'ai_3d' && (
          <div className="panel-section">
            <div className="section-title">
              <span>AI 生成 3D & HD-2D 风格化</span>
              <span className="mono">{ai3dMeta ? ai3dMeta.kind.toUpperCase() : '未载入'}</span>
            </div>

            <button
              className="btn-surface"
              onClick={() => setAi3dModalOpen(true)}
              style={{ width: '100%' }}
            >
              <Wand2 size={13} />
              <span>
                {savedMultiViews
                  ? `查看 / 调整高清六视图 (${savedMultiViews.size}px)`
                  : ai3dMeta
                    ? '打开工作台 (换图 / 重新生成)'
                    : '选择 2D 图片生成 3D'}
              </span>
            </button>

            {ai3dMeta && (
              <>
                <label className="field-label">
                  <span>HD-2D 风格化渲染模式</span>
                  <select
                    value={config.ai3dStyleMode}
                    onChange={(e) =>
                      updateConfig(
                        'ai3dStyleMode',
                        e.target.value as 'original' | 'pixel_tex' | 'voxelized',
                      )
                    }
                  >
                    <option value="original">原版高精度三维网格</option>
                    <option value="pixel_tex">HD-2D 像素贴图化 + 硬朗面片</option>
                    <option value="voxelized">3D 体素方块重采样</option>
                  </select>
                </label>

                {config.ai3dStyleMode === 'pixel_tex' && (
                  <label className="field-label">
                    <span>贴图像素化分辨率</span>
                    <select
                      value={config.ai3dPixelTexSize}
                      onChange={(e) =>
                        updateConfig('ai3dPixelTexSize', Number(e.target.value) as 32 | 64 | 128)
                      }
                    >
                      <option value={32}>32×32 超复古像素贴图</option>
                      <option value={64}>64×64 经典 HD-2D 贴图</option>
                      <option value={128}>128×128 高清像素贴图</option>
                    </select>
                  </label>
                )}

                {config.ai3dStyleMode === 'voxelized' && (
                  <label className="field-label">
                    <span>体素重采样网格精度</span>
                    <select
                      value={config.ai3dVoxelRes}
                      onChange={(e) =>
                        updateConfig('ai3dVoxelRes', Number(e.target.value) as 32 | 48 | 64)
                      }
                    >
                      <option value={32}>32³ 复古块状</option>
                      <option value={48}>48³ 均衡体素</option>
                      <option value={64}>64³ 精细体素</option>
                    </select>
                  </label>
                )}

                <button
                  className="btn-primary"
                  style={{ width: '100%' }}
                  onClick={() =>
                    setConfig((prev) => ({
                      ...prev,
                      modelMode: 'diorama',
                      dioramaSpriteStyle: 'ai_3d',
                    }))
                  }
                >
                  <Trees size={13} />
                  <span>放入 HD-2D 微缩场景展示</span>
                </button>
              </>
            )}
          </div>
        )}

        {config.modelMode === 'billboard' && (
          <div className="panel-section">
            <div className="section-title">
              <span>HD-2D 法线纸片参数</span>
              <span className="mono">{config.normalStrength.toFixed(1)}</span>
            </div>
            <label className="field-label">
              <span>自动凹凸法线强度 (边缘体积光照)</span>
              <input
                type="range"
                min={0}
                max={3}
                step={0.1}
                value={config.normalStrength}
                onChange={(e) => updateConfig('normalStrength', Number(e.target.value))}
              />
            </label>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              基于当前 2D 像素轮廓与明度自动生成切线空间法线贴图，使平面像素在 3D 点光源下呈现立体受光与精确阴影。
            </div>
          </div>
        )}

        {(config.modelMode === 'voxel_relief' ||
          (config.modelMode === 'diorama' && config.dioramaSpriteStyle === 'voxel')) && (
          <div className="panel-section">
            <div className="section-title">
              <span>2D→3D 体素浮雕参数</span>
              <span className="mono">{meshStats.voxels} 体素</span>
            </div>
            <label className="field-label">
              <span>三维轮廓深度分布</span>
              <select
                value={config.depthProfile}
                onChange={(e) => updateConfig('depthProfile', e.target.value as VoxelDepthProfile)}
              >
                <option value="pillow">枕形凸起 (中心饱满 · 边缘锐利)</option>
                <option value="luminance">明暗浮雕 (高光凸起 · 暗部凹陷)</option>
                <option value="flat">平直厚板 (经典像素立牌)</option>
              </select>
            </label>

            <label className="field-label">
              <span>挤出厚度: {config.extrudeDepth.toFixed(2)}</span>
              <input
                type="range"
                min={0.08}
                max={0.65}
                step={0.02}
                value={config.extrudeDepth}
                onChange={(e) => updateConfig('extrudeDepth', Number(e.target.value))}
              />
            </label>

            <label className="field-label">
              <span>体素采样精度上限</span>
              <select
                value={config.voxelResolution}
                onChange={(e) =>
                  updateConfig('voxelResolution', Number(e.target.value) as 32 | 48 | 64 | 96)
                }
              >
                <option value={32}>32 经典块状</option>
                <option value={48}>48 均衡</option>
                <option value={64}>64 精细 (推荐)</option>
                <option value={96}>96 超精细体素</option>
              </select>
            </label>
          </div>
        )}

        {config.modelMode === 'diorama' && (
          <div className="panel-section">
            <div className="section-title">
              <span>HD-2D 微缩舞台配置</span>
            </div>
            <label className="field-label">
              <span>场景生态主题</span>
              <select
                value={config.dioramaBiome}
                onChange={(e) => updateConfig('dioramaBiome', e.target.value as DioramaBiome)}
              >
                {Object.entries(BIOME_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <div className="form-grid-2">
              <label className="field-label">
                <span>角色渲染形式</span>
                <select
                  value={config.dioramaSpriteStyle}
                  onChange={(e) =>
                    updateConfig(
                      'dioramaSpriteStyle',
                      e.target.value as 'billboard' | 'voxel' | 'ai_3d',
                    )
                  }
                >
                  <option value="billboard">HD-2D 纸片</option>
                  <option value="voxel">3D 体素挤出</option>
                  <option value="ai_3d" disabled={!ai3dMeta}>
                    {ai3dMeta ? 'AI 生成的 3D 模型' : 'AI 3D 模型 (需先生成)'}
                  </option>
                </select>
              </label>

              <label className="field-label">
                <span>场景随机种子</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <input
                    type="number"
                    value={config.sceneSeed}
                    onChange={(e) => updateConfig('sceneSeed', Number(e.target.value) || 1)}
                    style={{ width: '100%' }}
                  />
                  <button
                    className="btn-surface"
                    onClick={() => updateConfig('sceneSeed', Math.floor(Math.random() * 99999))}
                    title="随机重生成场景布置"
                  >
                    <Dices size={13} />
                  </button>
                </div>
              </label>
            </div>
          </div>
        )}

        {config.modelMode === 'prop' && (
          <div className="panel-section">
            <div className="section-title">
              <span>程序化像素风 3D 建筑/道具</span>
            </div>
            <label className="field-label">
              <span>三维模型原型</span>
              <select
                value={config.propType}
                onChange={(e) => updateConfig('propType', e.target.value as Hd2dPropType)}
              >
                {Object.entries(PROP_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field-label">
              <span>纹理/细节随机种子</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="number"
                  value={config.sceneSeed}
                  onChange={(e) => updateConfig('sceneSeed', Number(e.target.value) || 1)}
                  style={{ width: '100%' }}
                />
                <button
                  className="btn-surface"
                  onClick={() => updateConfig('sceneSeed', Math.floor(Math.random() * 99999))}
                  title="更换随机像素贴图纹理"
                >
                  <Dices size={13} />
                </button>
              </div>
            </label>
          </div>
        )}

        <div className="panel-section">
          <div className="section-title">
            <span>HD-2D 光影与移轴景深</span>
          </div>
          <label className="field-label">
            <span>环境光照预设</span>
            <select
              value={config.lightingPreset}
              onChange={(e) =>
                updateConfig('lightingPreset', e.target.value as Hd2dLightingPreset)
              }
            >
              {Object.entries(LIGHTING_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <div className="form-grid-2">
            <label className="field-label">
              <span>主光角度: {config.sunAngle}°</span>
              <input
                type="range"
                min={0}
                max={360}
                step={2}
                value={config.sunAngle}
                onChange={(e) => updateConfig('sunAngle', Number(e.target.value))}
              />
            </label>
            <label className="field-label">
              <span>主光强度: {config.sunIntensity.toFixed(1)}</span>
              <input
                type="range"
                min={0.2}
                max={4}
                step={0.1}
                value={config.sunIntensity}
                onChange={(e) => updateConfig('sunIntensity', Number(e.target.value))}
              />
            </label>
          </div>

          <div className="form-grid-2">
            <label className="field-label">
              <span>暖灯/火把: {config.lanternIntensity.toFixed(1)}</span>
              <input
                type="range"
                min={0}
                max={5}
                step={0.1}
                value={config.lanternIntensity}
                onChange={(e) => updateConfig('lanternIntensity', Number(e.target.value))}
              />
            </label>
            <label className="field-label">
              <span>氛围雾效: {(config.fogDensity * 100).toFixed(1)}%</span>
              <input
                type="range"
                min={0}
                max={0.08}
                step={0.004}
                value={config.fogDensity}
                onChange={(e) => updateConfig('fogDensity', Number(e.target.value))}
              />
            </label>
          </div>

          <div className="form-grid-2" style={{ marginTop: 2 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
              <input
                type="checkbox"
                checked={config.tiltShift}
                onChange={(e) => updateConfig('tiltShift', e.target.checked)}
              />
              <span>移轴微缩景深</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
              <input
                type="checkbox"
                checked={config.autoRotate}
                onChange={(e) => updateConfig('autoRotate', e.target.checked)}
              />
              <span>自动转盘展示</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
              <input
                type="checkbox"
                checked={config.showGrid}
                onChange={(e) => updateConfig('showGrid', e.target.checked)}
              />
              <span>三维地面网格</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
              <input
                type="checkbox"
                checked={config.showWireframe}
                onChange={(e) => updateConfig('showWireframe', e.target.checked)}
              />
              <span>网格线框模式</span>
            </label>
          </div>
        </div>

        <div className="panel-section">
          <div className="section-title">
            <span>三维资产导出 & 2D 联动</span>
          </div>
          <button
            className="btn-primary"
            onClick={handleExportGlb}
            disabled={isExporting}
            style={{ width: '100%' }}
          >
            <Download size={14} />
            <span>{isExporting ? '正在打包 .GLB...' : '导出 .GLB 模型 (Unity/Godot/Blender)'}</span>
          </button>

          <div className="form-grid-2">
            <button className="btn-surface" onClick={handleExportObj}>
              <Download size={13} />
              <span>导出 .OBJ 模型</span>
            </button>
            <button className="btn-surface" onClick={handleExportPng}>
              <ImageDown size={13} />
              <span>导出渲染图 PNG</span>
            </button>
          </div>

          <button
            className="btn-magic"
            onClick={handleCaptureTo2d}
            style={{ width: '100%' }}
            title="把当前 3D 旋转视角重新像素化并追加到下方帧时间轴中"
          >
            <Camera size={14} />
            <span>捕获当前 3D 视角回 2D 帧</span>
          </button>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            提示：旋转任意角度后点击上方按钮，可直接将 3D 建筑、道具或立体角色转为 2D 像素帧继续绘制或做动作动画。
          </div>
        </div>

        {config.modelMode !== 'prop' && project.frames.length > 1 && (
          <div className="panel-section">
            <div className="section-title">
              <span>快速切换查看帧</span>
              <span className="mono">
                {activeFrameIndex + 1}/{project.frames.length}
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {project.frames.slice(0, 16).map((f, idx) => (
                <button
                  key={f.id}
                  className={`btn-surface mono ${idx === activeFrameIndex ? 'active' : ''}`}
                  style={{ minWidth: 28, padding: '3px 6px', fontSize: 11 }}
                  onClick={() => setActiveFrameIndex(idx)}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      <Ai3dImportModal
        open={ai3dModalOpen}
        onClose={() => setAi3dModalOpen(false)}
        onModelGenerated={handleAi3dModelGenerated}
        initialMultiViews={savedMultiViews}
      />
    </div>
  );
};
