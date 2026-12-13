export type RGBA = [number, number, number, number];

export type BlendMode = 'normal' | 'multiply' | 'add';

export const PartId = {
  NONE: 0,
  HEAD: 1,
  TORSO: 2,
  LEFT_ARM: 3,
  RIGHT_ARM: 4,
  LEFT_LEG: 5,
  RIGHT_LEG: 6,
  WEAPON: 7,
  ACCESSORY: 8,
  EYES: 9,
} as const;

export type PartIdValue = (typeof PartId)[keyof typeof PartId];

export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1
  blendMode: BlendMode;
  pixels: Uint8ClampedArray;
}

export type SkeletonKind = 'humanoid' | 'quadruped' | 'slime' | 'floating' | 'whole';

export interface JointPoint {
  x: number;
  y: number;
}

export interface SpriteSkeleton {
  kind: SkeletonKind;
  facing: 'right' | 'left';
  joints: Record<string, JointPoint>;
}

export interface Frame {
  id: string;
  name: string;
  durationMs: number;
  layers: Layer[];
  rigPartMap?: Uint8Array;
  skeleton?: SpriteSkeleton;
}

export interface AnimationTag {
  id: string;
  name: string;
  color: string;
  fromFrame: number;
  toFrame: number;
  loop: boolean;
}

export interface Project {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  frames: Frame[];
  tags: AnimationTag[];
  palette: string[];
  paletteName: string;
}

export type ToolType =
  | 'pencil'
  | 'eraser'
  | 'fill'
  | 'eyedropper'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'dither'
  | 'shade'
  | 'select'
  | 'move';

export type SymmetryMode = 'none' | 'horizontal' | 'vertical' | 'quad';

export type ActionType =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'attack'
  | 'cast'
  | 'hurt'
  | 'death'
  | 'ambient';

export type SegmentationMode = 'auto' | 'humanoid' | 'quadruped' | 'slime' | 'floating' | 'whole';

export type AnimationEngineMode = 'auto' | 'preserve' | 'skeletal';

export interface AnimationParams {
  action: ActionType;
  frameCount: number;
  intensity: number; // 0.5..2.0
  includeVfx: boolean;
  preserveOutline: boolean;
  segmentationMode: SegmentationMode;
  engineMode?: AnimationEngineMode;
  facing?: 'right' | 'left';
  skeleton?: SpriteSkeleton;
}

export type AssetCategory = 'character' | 'monster' | 'item' | 'tile';

export type CharacterArchetype = 'knight' | 'mage' | 'ranger' | 'cyber' | 'adventurer';
export type MonsterArchetype = 'slime' | 'goblin' | 'skeleton' | 'ghost' | 'mech' | 'dragon';
export type ItemArchetype = 'sword' | 'staff' | 'potion' | 'shield' | 'chest' | 'gem';
export type TileArchetype = 'grass_tile' | 'stone_brick' | 'water_tile' | 'tree_prop' | 'torch_prop';

export type AssetArchetype =
  | CharacterArchetype
  | MonsterArchetype
  | ItemArchetype
  | TileArchetype;

export type WeaponOption = 'sword' | 'axe' | 'staff' | 'bow' | 'dagger' | 'none';
export type AccessoryOption = 'cape' | 'helmet' | 'hat' | 'wings' | 'horns' | 'none';
export type FacingOption = 'right' | 'front';
export type OutlineStyle = 'dark' | 'tinted' | 'none';
export type ShadingStyle = 'cel' | 'dither' | 'flat';
export type ColorScheme =
  | 'auto'
  | 'crimson'
  | 'azure'
  | 'emerald'
  | 'gold'
  | 'shadow'
  | 'neon';

export interface GeneratorOptions {
  category: AssetCategory;
  archetype: AssetArchetype;
  seed: number;
  width: number;
  height: number;
  weapon: WeaponOption;
  accessory: AccessoryOption;
  facing: FacingOption;
  outlineStyle: OutlineStyle;
  shading: ShadingStyle;
  colorScheme: ColorScheme;
}

export type AiProvider = 'gemini' | 'openai' | 'volcengine' | 'sd_webui' | 'comfyui';

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
  useDevProxy?: boolean;
  comfyWorkflowJson?: string;
}

export interface PixelizerOptions {
  targetWidth: number;
  targetHeight: number;
  cols: number;
  rows: number;
  removeBgMode: 'none' | 'cornerFlood' | 'colorKey';
  bgTolerance: number;
  bgColorHex: string;
  quantizeMode: 'none' | 'palette' | 'medianCut';
  colorCount: number;
  ditherStrength: number; // 0..1
  alignBottomCenter: boolean;
  cleanupOrphans: boolean;
  autoOutline: boolean;
  autoCropSubject?: boolean;
  keepAspectRatio?: boolean;
  marginPx?: number;
  skipEmptyFrames?: boolean;
  contrastBoost?: number; // -0.3..0.5
  outlineStyle?: 'none' | 'dark' | 'tinted';
}

export type SpriteSheetLayout = 'horizontal' | 'vertical' | 'grid' | 'byTagRows';

export interface ExportOptions {
  layout: SpriteSheetLayout;
  scale: number;
  padding: number;
  columns: number;
  backgroundColor: string | null; // null = transparent
  metadataFormat: 'aseprite' | 'phaser' | 'unity' | 'godot';
}

export interface OnionSkinConfig {
  enabled: boolean;
  prevCount: number;
  nextCount: number;
  opacity: number; // 0.1..0.7
}

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
  floatingPixels?: Uint8ClampedArray;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  empty: boolean;
}

export type WorkspaceMode = '2d' | 'hd2d';

export type Hd2dModelMode = 'billboard' | 'voxel_relief' | 'diorama' | 'prop' | 'ai_3d';

export type VoxelDepthProfile = 'pillow' | 'flat' | 'luminance';

export type DioramaBiome = 'forest' | 'dungeon' | 'moonbridge';

export type Hd2dPropType =
  | 'cottage'
  | 'shrine'
  | 'watchtower'
  | 'lantern_tree'
  | 'stone_bridge';

export type Hd2dLightingPreset = 'golden_hour' | 'torch_night' | 'misty_dawn' | 'studio';

export interface Hd2dConfig {
  modelMode: Hd2dModelMode;
  depthProfile: VoxelDepthProfile;
  extrudeDepth: number;
  voxelResolution: 32 | 48 | 64 | 96;
  dioramaBiome: DioramaBiome;
  dioramaSpriteStyle: 'billboard' | 'voxel' | 'ai_3d';
  propType: Hd2dPropType;
  sceneSeed: number;
  lightingPreset: Hd2dLightingPreset;
  sunAngle: number;
  sunIntensity: number;
  lanternIntensity: number;
  fogDensity: number;
  tiltShift: boolean;
  autoRotate: boolean;
  showWireframe: boolean;
  showGrid: boolean;
  normalStrength: number;
  ai3dStyleMode: 'original' | 'pixel_tex' | 'voxelized';
  ai3dPixelTexSize: 32 | 64 | 128;
  ai3dVoxelRes: 32 | 48 | 64;
}

export type Ai3dProvider = 'tripo' | 'meshy' | 'custom';

export interface Ai3dConfig {
  provider: Ai3dProvider;
  apiKey: string;
  baseUrl: string;
  useDevProxy: boolean;
  prompt: string;
}

export interface Ai3dProgress {
  stage: string;
  percent: number;
  detail?: string;
}

export type MultiViewKey =
  | 'front'
  | 'right'
  | 'back'
  | 'left'
  | 'top'
  | 'bottom'
  | 'frontDepth';

export interface MultiViewSprites {
  size: number;
  front: Uint8ClampedArray;
  right: Uint8ClampedArray;
  back: Uint8ClampedArray;
  left: Uint8ClampedArray;
  top?: Uint8ClampedArray;
  bottom?: Uint8ClampedArray;
  frontDepth?: Uint8ClampedArray;
}

export type SculptCarveMode = 'balanced' | 'strict_hull' | 'asymmetric';
export type SculptSurfaceMode = 'voxel' | 'smooth';
export type SculptSymmetryMode = 'none' | 'left_right' | 'four_way';

export interface AiImageProviderProfile {
  apiKey: string;
  baseUrl: string;
  model: string;
  useDevProxy?: boolean;
  comfyWorkflowJson?: string;
}

export interface Ai3dProviderProfile {
  apiKey: string;
  baseUrl: string;
  useDevProxy: boolean;
}

export interface UnifiedAiSettings {
  activeImageProvider: AiProvider;
  imageProfiles: Record<AiProvider, AiImageProviderProfile>;
  active3dProvider: Ai3dProvider;
  threeDProfiles: Record<Ai3dProvider, Ai3dProviderProfile>;
}
