import { uint8ToBase64 } from './pixelBuffer';
import type {
  ActionType,
  Ai3dConfig,
  Ai3dProvider,
  Ai3dProviderProfile,
  AiConfig,
  AiImageProviderProfile,
  AiProvider,
  UnifiedAiSettings,
} from '../types/project';

const LEGACY_IMAGE_STORAGE_KEY = 'pixelforge_ai_config';
const LEGACY_3D_STORAGE_KEY = 'pixelforge_ai3d_config';
export const UNIFIED_AI_STORAGE_KEY = 'pixelforge_unified_ai_v2';

export function requiresImageApiKey(provider: AiProvider): boolean {
  return provider === 'gemini' || provider === 'openai' || provider === 'volcengine';
}

export function getImageProviderLabel(provider: AiProvider): string {
  switch (provider) {
    case 'gemini':
      return 'Google Gemini';
    case 'openai':
      return 'OpenAI / 兼容接口';
    case 'volcengine':
      return '火山引擎 方舟 (Ark)';
    case 'sd_webui':
      return '本地 SD WebUI';
    case 'comfyui':
      return 'ComfyUI API';
  }
}

export const IMAGE_PROVIDER_DEFAULTS: Record<AiProvider, AiImageProviderProfile> = {
  gemini: {
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash-image',
  },
  openai: {
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-1',
  },
  volcengine: {
    apiKey: '',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
    model: 'doubao-seedream-4-0-250828',
    useDevProxy: true,
  },
  sd_webui: {
    apiKey: '',
    baseUrl: 'http://127.0.0.1:7860',
    model: 'sd-pixel-art',
  },
  comfyui: {
    apiKey: '',
    baseUrl: 'http://127.0.0.1:8188',
    model: 'v1-5-pruned-emaonly.safetensors',
    useDevProxy: true,
    comfyWorkflowJson: '',
  },
};

export const THREE_D_PROVIDER_DEFAULTS: Record<Ai3dProvider, Ai3dProviderProfile> = {
  tripo: {
    apiKey: '',
    baseUrl: '',
    useDevProxy: true,
  },
  meshy: {
    apiKey: '',
    baseUrl: '',
    useDevProxy: true,
  },
  custom: {
    apiKey: '',
    baseUrl: 'http://127.0.0.1:8080/generate-3d',
    useDevProxy: false,
  },
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'gemini',
  ...IMAGE_PROVIDER_DEFAULTS.gemini,
};

/**
 * Prevents cross-provider URL pollution (e.g. stale SD WebUI 127.0.0.1:7860
 * remaining active after switching to Gemini) and fixes common path mistakes.
 */
export function sanitizeImageBaseUrl(provider: AiProvider, rawBaseUrl: string): string {
  let clean = (rawBaseUrl || '').trim().replace(/\/+$/, '');

  if (provider === 'gemini') {
    if (
      !clean ||
      /127\.0\.0\.1:7860|localhost:7860|127\.0\.0\.1:8188|localhost:8188|\/api\/comfyui|api\.openai\.com|ark\.[a-z0-9-]+\.volces\.com/i.test(
        clean,
      )
    ) {
      return IMAGE_PROVIDER_DEFAULTS.gemini.baseUrl;
    }
    clean = clean.replace(/\/models\/.*$/i, '').replace(/\/+$/, '');
    if (/^https?:\/\/generativelanguage\.googleapis\.com$/i.test(clean)) {
      return `${clean}/v1beta`;
    }
    return clean;
  }

  if (provider === 'openai') {
    if (
      !clean ||
      /127\.0\.0\.1:7860|localhost:7860|127\.0\.0\.1:8188|localhost:8188|\/api\/comfyui|generativelanguage\.googleapis\.com|ark\.[a-z0-9-]+\.volces\.com/i.test(
        clean,
      )
    ) {
      return IMAGE_PROVIDER_DEFAULTS.openai.baseUrl;
    }
    clean = clean.replace(/\/images\/(generations|edits).*$/i, '').replace(/\/+$/, '');
    return clean;
  }

  if (provider === 'volcengine') {
    if (
      !clean ||
      /127\.0\.0\.1:7860|localhost:7860|127\.0\.0\.1:8188|localhost:8188|\/api\/comfyui|api\.openai\.com|generativelanguage\.googleapis\.com/i.test(
        clean,
      )
    ) {
      return IMAGE_PROVIDER_DEFAULTS.volcengine.baseUrl;
    }
    clean = clean.replace(/\/images\/generations.*$/i, '').replace(/\/+$/, '');
    if (/^https?:\/\/ark\.[a-z0-9-]+\.volces\.com$/i.test(clean)) {
      return `${clean}/api/v3`;
    }
    return clean;
  }

  if (provider === 'comfyui') {
    if (
      !clean ||
      /127\.0\.0\.1:7860|localhost:7860|generativelanguage\.googleapis\.com|api\.openai\.com|ark\.[a-z0-9-]+\.volces\.com/i.test(
        clean,
      )
    ) {
      return IMAGE_PROVIDER_DEFAULTS.comfyui.baseUrl;
    }
    clean = clean
      .replace(/\/(prompt|upload\/image|history|object_info|view).*$/i, '')
      .replace(/\/+$/, '');
    return clean || IMAGE_PROVIDER_DEFAULTS.comfyui.baseUrl;
  }

  // sd_webui
  if (
    !clean ||
    /generativelanguage\.googleapis\.com|api\.openai\.com|ark\.[a-z0-9-]+\.volces\.com|127\.0\.0\.1:8188|localhost:8188|\/api\/comfyui/i.test(
      clean,
    )
  ) {
    return IMAGE_PROVIDER_DEFAULTS.sd_webui.baseUrl;
  }
  clean = clean.replace(/\/sdapi\/v1\/(txt2img|img2img).*$/i, '').replace(/\/+$/, '');
  return clean;
}

/**
 * Resolves the exact final HTTP request URL for the active 2D/Multi-View AI provider.
 */
export function resolveAiImageRequestUrl(
  config: AiConfig,
  hasReference = false,
  maskKey = false,
): string {
  const base = sanitizeImageBaseUrl(config.provider, config.baseUrl);
  if (config.provider === 'gemini') {
    const rawModel = (config.model || IMAGE_PROVIDER_DEFAULTS.gemini.model).trim();
    const cleanModel = rawModel.replace(/^models\//i, '') || IMAGE_PROVIDER_DEFAULTS.gemini.model;
    const keyPart = maskKey ? '***' : encodeURIComponent(config.apiKey.trim());
    return `${base}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${keyPart}`;
  }
  if (config.provider === 'openai') {
    return `${base}${hasReference ? '/images/edits' : '/images/generations'}`;
  }
  if (config.provider === 'volcengine') {
    const direct = `${base}/images/generations`;
    // Agent Plan 端点的 CORS 预检不允许 Authorization 头，浏览器只能经本地代理转发
    const needsDevProxy =
      (config.useDevProxy ?? false) &&
      /^https?:\/\/ark\.[a-z0-9-]+\.volces\.com\/api\/plan\//i.test(base);
    return needsDevProxy ? direct.replace(/^https?:\/\/[^/]+/i, '/api/ark') : direct;
  }
  if (config.provider === 'comfyui') {
    return `${base}/prompt`;
  }
  return `${base}${hasReference ? '/sdapi/v1/img2img' : '/sdapi/v1/txt2img'}`;
}

export function getDefaultUnifiedAiSettings(): UnifiedAiSettings {
  return {
    activeImageProvider: 'gemini',
    imageProfiles: {
      gemini: { ...IMAGE_PROVIDER_DEFAULTS.gemini },
      openai: { ...IMAGE_PROVIDER_DEFAULTS.openai },
      volcengine: { ...IMAGE_PROVIDER_DEFAULTS.volcengine },
      sd_webui: { ...IMAGE_PROVIDER_DEFAULTS.sd_webui },
      comfyui: { ...IMAGE_PROVIDER_DEFAULTS.comfyui },
    },
    active3dProvider: 'tripo',
    threeDProfiles: {
      tripo: { ...THREE_D_PROVIDER_DEFAULTS.tripo },
      meshy: { ...THREE_D_PROVIDER_DEFAULTS.meshy },
      custom: { ...THREE_D_PROVIDER_DEFAULTS.custom },
    },
  };
}

export function normalizeUnifiedAiSettings(
  raw: Partial<UnifiedAiSettings> | null | undefined,
  legacyImage?: Partial<AiConfig> | null,
  legacy3d?: Partial<Ai3dConfig> | null,
): UnifiedAiSettings {
  const base = getDefaultUnifiedAiSettings();

  if (raw) {
    if (
      raw.activeImageProvider === 'gemini' ||
      raw.activeImageProvider === 'openai' ||
      raw.activeImageProvider === 'volcengine' ||
      raw.activeImageProvider === 'sd_webui' ||
      raw.activeImageProvider === 'comfyui'
    ) {
      base.activeImageProvider = raw.activeImageProvider;
    }
    if (
      raw.active3dProvider === 'tripo' ||
      raw.active3dProvider === 'meshy' ||
      raw.active3dProvider === 'custom'
    ) {
      base.active3dProvider = raw.active3dProvider;
    }

    for (const p of ['gemini', 'openai', 'volcengine', 'sd_webui', 'comfyui'] as AiProvider[]) {
      const saved = raw.imageProfiles?.[p];
      if (saved) {
        base.imageProfiles[p] = {
          apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : base.imageProfiles[p].apiKey,
          baseUrl: sanitizeImageBaseUrl(p, saved.baseUrl || base.imageProfiles[p].baseUrl),
          model:
            typeof saved.model === 'string' && saved.model.trim()
              ? saved.model.trim()
              : base.imageProfiles[p].model,
          ...(typeof saved.useDevProxy === 'boolean'
            ? { useDevProxy: saved.useDevProxy }
            : typeof base.imageProfiles[p].useDevProxy === 'boolean'
              ? { useDevProxy: base.imageProfiles[p].useDevProxy }
              : {}),
          ...(typeof saved.comfyWorkflowJson === 'string'
            ? { comfyWorkflowJson: saved.comfyWorkflowJson }
            : {}),
        };
      }
    }

    for (const p of ['tripo', 'meshy', 'custom'] as Ai3dProvider[]) {
      const saved = raw.threeDProfiles?.[p];
      if (saved) {
        base.threeDProfiles[p] = {
          apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : base.threeDProfiles[p].apiKey,
          baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl.trim() : base.threeDProfiles[p].baseUrl,
          useDevProxy:
            typeof saved.useDevProxy === 'boolean'
              ? saved.useDevProxy
              : base.threeDProfiles[p].useDevProxy,
        };
      }
    }
  } else {
    if (legacyImage?.provider) {
      const p = legacyImage.provider;
      if (
        p === 'gemini' ||
        p === 'openai' ||
        p === 'volcengine' ||
        p === 'sd_webui' ||
        p === 'comfyui'
      ) {
        base.activeImageProvider = p;
        base.imageProfiles[p] = {
          apiKey: legacyImage.apiKey ?? '',
          baseUrl: sanitizeImageBaseUrl(p, legacyImage.baseUrl || ''),
          model: legacyImage.model?.trim() || IMAGE_PROVIDER_DEFAULTS[p].model,
          ...(typeof legacyImage.useDevProxy === 'boolean'
            ? { useDevProxy: legacyImage.useDevProxy }
            : typeof IMAGE_PROVIDER_DEFAULTS[p].useDevProxy === 'boolean'
              ? { useDevProxy: IMAGE_PROVIDER_DEFAULTS[p].useDevProxy }
              : {}),
          ...(typeof legacyImage.comfyWorkflowJson === 'string'
            ? { comfyWorkflowJson: legacyImage.comfyWorkflowJson }
            : {}),
        };
      }
    }
    if (legacy3d?.provider) {
      const p = legacy3d.provider;
      if (p === 'tripo' || p === 'meshy' || p === 'custom') {
        base.active3dProvider = p;
        base.threeDProfiles[p] = {
          apiKey: legacy3d.apiKey ?? '',
          baseUrl: legacy3d.baseUrl?.trim() ?? THREE_D_PROVIDER_DEFAULTS[p].baseUrl,
          useDevProxy:
            typeof legacy3d.useDevProxy === 'boolean'
              ? legacy3d.useDevProxy
              : THREE_D_PROVIDER_DEFAULTS[p].useDevProxy,
        };
      }
    }
  }

  return base;
}

export function loadUnifiedAiSettings(): UnifiedAiSettings {
  try {
    const rawStr = localStorage.getItem(UNIFIED_AI_STORAGE_KEY);
    if (rawStr) {
      return normalizeUnifiedAiSettings(JSON.parse(rawStr) as Partial<UnifiedAiSettings>);
    }
    const legImgStr = localStorage.getItem(LEGACY_IMAGE_STORAGE_KEY);
    const leg3dStr = localStorage.getItem(LEGACY_3D_STORAGE_KEY);
    const migrated = normalizeUnifiedAiSettings(
      null,
      legImgStr ? (JSON.parse(legImgStr) as Partial<AiConfig>) : null,
      leg3dStr ? (JSON.parse(leg3dStr) as Partial<Ai3dConfig>) : null,
    );
    saveUnifiedAiSettings(migrated);
    return migrated;
  } catch {
    return getDefaultUnifiedAiSettings();
  }
}

export function saveUnifiedAiSettings(settings: UnifiedAiSettings): void {
  try {
    const sanitized = normalizeUnifiedAiSettings(settings);
    localStorage.setItem(UNIFIED_AI_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

export function getActiveImageAiConfig(settings: UnifiedAiSettings): AiConfig {
  const p = settings.activeImageProvider;
  const prof = settings.imageProfiles[p];
  return {
    provider: p,
    apiKey: prof.apiKey,
    baseUrl: sanitizeImageBaseUrl(p, prof.baseUrl),
    model: prof.model.trim() || IMAGE_PROVIDER_DEFAULTS[p].model,
    useDevProxy: prof.useDevProxy ?? IMAGE_PROVIDER_DEFAULTS[p].useDevProxy,
    comfyWorkflowJson: prof.comfyWorkflowJson,
  };
}

export function getActive3dAiConfig(settings: UnifiedAiSettings, prompt = ''): Ai3dConfig {
  const p = settings.active3dProvider;
  const prof = settings.threeDProfiles[p];
  return {
    provider: p,
    apiKey: prof.apiKey,
    baseUrl: prof.baseUrl,
    useDevProxy: prof.useDevProxy,
    prompt,
  };
}

export function loadAiConfig(): AiConfig {
  return getActiveImageAiConfig(loadUnifiedAiSettings());
}

export function saveAiConfig(config: AiConfig): void {
  const current = loadUnifiedAiSettings();
  const next: UnifiedAiSettings = {
    ...current,
    activeImageProvider: config.provider,
    imageProfiles: {
      ...current.imageProfiles,
      [config.provider]: {
        apiKey: config.apiKey,
        baseUrl: sanitizeImageBaseUrl(config.provider, config.baseUrl),
        model: config.model || IMAGE_PROVIDER_DEFAULTS[config.provider].model,
        ...(typeof config.comfyWorkflowJson === 'string'
          ? { comfyWorkflowJson: config.comfyWorkflowJson }
          : {}),
      },
    },
  };
  saveUnifiedAiSettings(next);
}

export function buildPixelPrompt(
  userPrompt: string,
  mode: 'sprite' | 'spritesheet',
  frameCount = 4,
  actionName = 'walk',
): string {
  const clean = userPrompt.trim();
  if (mode === 'spritesheet') {
    return (
      `2D pixel art game sprite sheet of ${clean}, ${actionName} animation, ` +
      `arranged in a clean horizontal 1x${frameCount} grid with ${frameCount} evenly spaced equal-sized frames, ` +
      `consistent character design and palette across every frame, crisp hard pixel edges, no anti-aliasing, ` +
      `solid pure white #FFFFFF background, 16-bit retro RPG style.`
    );
  }
  return (
    `Single centered 2D pixel art game sprite of ${clean}, crisp 1px dark outline, ` +
    `limited retro color palette, sharp nearest-neighbor pixels, no blur, no anti-aliasing, ` +
    `solid pure white #FFFFFF background, 16-bit indie game asset.`
  );
}

export function buildActionSheetPrompt(
  action: ActionType,
  frameCount = 4,
  userNotes = '',
  paletteHints: string[] = [],
): string {
  const actionMap: Record<ActionType, string> = {
    idle: 'standing idle breathing cycle with gentle cape/clothing sway',
    walk: 'side-3/4 walking cycle with clear alternating leg strides and arm swings',
    run: 'dynamic leaning running sprint cycle with energetic stride',
    jump: 'jump animation sequence: crouch anticipation, upward leap, airborne tuck, landing recovery',
    attack: 'melee weapon slash or combat strike sequence: windup, forward lunge strike, follow-through',
    cast: 'spell casting animation: raising hands/staff, magical energy burst, follow-through',
    hurt: 'hit reaction stagger recoil backward and recovery',
    death: 'defeated collapse falling down to the ground sequence',
    ambient: 'subtle continuous ambient loop animation',
  };
  const desc = actionMap[action] ?? action;
  const extra = userNotes.trim() ? ` Additional notes: ${userNotes.trim()}.` : '';
  const paletteClause =
    paletteHints.length > 0
      ? ` Key reference hex colors to preserve faithfully: ${paletteHints.slice(0, 10).join(', ')}.`
      : '';
  return (
    `Redraw the EXACT character from the reference image performing a ${desc}.${extra} ` +
    `STRICT COLOR & STYLE FIDELITY: preserve the exact same palette, skin tone, hair color, armor/cloak hues, saturation, brightness, and shading as the reference image; ` +
    `do NOT shift color temperature, do NOT add tinted ambient lighting or color filters.${paletteClause} ` +
    `Output a single clean horizontal 1x${frameCount} sprite sheet row containing ${frameCount} non-overlapping evenly spaced frames, ` +
    `consistent character scale and ground baseline across all frames, crisp pixel art edges with no blur or anti-aliasing, ` +
    `on an unlit flat solid pure white #FFFFFF background with zero drop shadows.`
  );
}

export function bufferToPngBase64(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { matteHex?: string; minDimension?: number },
): string {
  const matteHex = options?.matteHex ?? '#ffffff';
  const minDim = options?.minDimension ?? 512;
  const scale = Math.max(1, Math.ceil(minDim / Math.max(width, height)));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return '';
  srcCtx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width * scale;
  outCanvas.height = height * scale;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return '';
  if (matteHex) {
    outCtx.fillStyle = matteHex;
    outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  }
  outCtx.imageSmoothingEnabled = false;
  outCtx.drawImage(srcCanvas, 0, 0, outCanvas.width, outCanvas.height);
  const dataUrl = outCanvas.toDataURL('image/png');
  return dataUrl.split(',')[1] ?? '';
}

const DEFAULT_NEGATIVE_PROMPT =
  'blurry, anti-aliased, soft gradient, noisy background, watermark, text, shadow, deformed';

export interface ComfyWorkflowParams {
  prompt: string;
  negativePrompt?: string;
  checkpoint: string;
  uploadedImageName?: string;
  uploadedImageName2?: string;
  seed?: number;
  width?: number;
  height?: number;
  denoise?: number;
}

/**
 * Builds a ready-to-run ComfyUI API graph for either txt2img or img2img.
 */
export function buildDefaultComfyWorkflow(
  params: ComfyWorkflowParams,
): Record<string, unknown> {
  const seed = params.seed ?? Math.floor(Math.random() * 2_000_000_000);
  const w = params.width ?? 512;
  const h = params.height ?? 512;
  const neg = params.negativePrompt ?? DEFAULT_NEGATIVE_PROMPT;
  const ckpt = params.checkpoint.trim() || IMAGE_PROVIDER_DEFAULTS.comfyui.model;

  const isImg2Img = Boolean(params.uploadedImageName);
  const workflow: Record<string, unknown> = {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: 24,
        cfg: 7.0,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: isImg2Img ? (params.denoise ?? 0.62) : 1.0,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: isImg2Img ? ['11', 0] : ['5', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: ckpt,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: params.prompt,
        clip: ['4', 1],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: neg,
        clip: ['4', 1],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['3', 0],
        vae: ['4', 2],
      },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: 'PixelForge',
        images: ['8', 0],
      },
    },
  };

  if (isImg2Img) {
    workflow['10'] = {
      class_type: 'LoadImage',
      inputs: {
        image: params.uploadedImageName,
        upload: 'image',
      },
    };
    workflow['11'] = {
      class_type: 'VAEEncode',
      inputs: {
        pixels: ['10', 0],
        vae: ['4', 2],
      },
    };
  } else {
    workflow['5'] = {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: w,
        height: h,
        batch_size: 1,
      },
    };
  }

  return workflow;
}

interface ComfyNodeEntry {
  class_type?: string;
  inputs?: Record<string, unknown>;
}

/**
 * Prepares either the built-in ComfyUI graph or a user-supplied Save (API Format) JSON
 * with placeholder substitution and smart node auto-injection.
 */
export function prepareComfyWorkflow(
  customWorkflowJson: string | undefined,
  params: ComfyWorkflowParams,
): Record<string, unknown> {
  if (!customWorkflowJson || !customWorkflowJson.trim()) {
    return buildDefaultComfyWorkflow(params);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(customWorkflowJson);
  } catch (err) {
    throw new Error(
      `ComfyUI 工作流 JSON 解析失败: ${err instanceof Error ? err.message : '格式错误'}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ComfyUI 工作流 JSON 必须是 Save (API Format) 导出的节点对象');
  }

  const rawObj = parsed as Record<string, unknown>;
  const rootNodes =
    rawObj.prompt &&
    typeof rawObj.prompt === 'object' &&
    !Array.isArray(rawObj.prompt) &&
    !('class_type' in rawObj.prompt)
      ? (rawObj.prompt as Record<string, unknown>)
      : rawObj;

  const graph = JSON.parse(JSON.stringify(rootNodes)) as Record<string, ComfyNodeEntry>;
  const seed = params.seed ?? Math.floor(Math.random() * 2_000_000_000);
  const neg = params.negativePrompt ?? DEFAULT_NEGATIVE_PROMPT;
  const ckpt = params.checkpoint.trim() || IMAGE_PROVIDER_DEFAULTS.comfyui.model;

  let usedPromptPlaceholder = false;
  let usedImagePlaceholder = false;
  let usedSeedPlaceholder = false;

  const replaceInValue = (val: unknown): unknown => {
    if (typeof val === 'string') {
      if (val === '{{SEED}}') {
        usedSeedPlaceholder = true;
        return seed;
      }
      let out = val;
      if (out.includes('{{PROMPT}}')) {
        usedPromptPlaceholder = true;
        out = out.split('{{PROMPT}}').join(params.prompt);
      }
      if (out.includes('{{NEGATIVE_PROMPT}}')) {
        out = out.split('{{NEGATIVE_PROMPT}}').join(neg);
      }
      if (out.includes('{{MODEL}}')) {
        out = out.split('{{MODEL}}').join(ckpt);
      }
      if (out.includes('{{CHECKPOINT}}')) {
        out = out.split('{{CHECKPOINT}}').join(ckpt);
      }
      if (out.includes('{{IMAGE}}')) {
        usedImagePlaceholder = true;
        out = out.split('{{IMAGE}}').join(params.uploadedImageName ?? '');
      }
      if (out.includes('{{IMAGE_2}}')) {
        out = out
          .split('{{IMAGE_2}}')
          .join(params.uploadedImageName2 ?? params.uploadedImageName ?? '');
      }
      if (out.includes('{{SEED}}')) {
        usedSeedPlaceholder = true;
        out = out.split('{{SEED}}').join(String(seed));
      }
      return out;
    }
    if (Array.isArray(val)) {
      return val.map(replaceInValue);
    }
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        next[k] = replaceInValue(v);
      }
      return next;
    }
    return val;
  };

  for (const [id, node] of Object.entries(graph)) {
    if (node && typeof node === 'object') {
      graph[id] = replaceInValue(node) as ComfyNodeEntry;
    }
  }

  // Smart auto-injection when user exports a plain Save (API Format) workflow without placeholders
  if (!usedPromptPlaceholder) {
    let posNodeId: string | null = null;
    for (const node of Object.values(graph)) {
      const ct = node?.class_type || '';
      if (/KSampler|SamplerCustom/i.test(ct) && Array.isArray(node.inputs?.positive)) {
        const linkedId = String(node.inputs.positive[0]);
        if (graph[linkedId]) {
          posNodeId = linkedId;
          break;
        }
      }
    }

    // Walk through intermediate conditioning wrappers (e.g. FluxGuidance / ControlNetApply)
    const visited = new Set<string>();
    while (posNodeId && graph[posNodeId] && !visited.has(posNodeId)) {
      visited.add(posNodeId);
      const cur = graph[posNodeId];
      const inp = cur.inputs;
      if (
        inp &&
        (typeof inp.text === 'string' ||
          typeof inp.clip_l === 'string' ||
          typeof inp.t5xxl === 'string' ||
          typeof inp.prompt === 'string')
      ) {
        if (typeof inp.text === 'string') inp.text = params.prompt;
        if (typeof inp.clip_l === 'string') inp.clip_l = params.prompt;
        if (typeof inp.t5xxl === 'string') inp.t5xxl = params.prompt;
        if (typeof inp.prompt === 'string') inp.prompt = params.prompt;
        posNodeId = null;
        break;
      }
      if (inp && Array.isArray(inp.conditioning)) {
        posNodeId = String(inp.conditioning[0]);
      } else if (inp && Array.isArray(inp.positive)) {
        posNodeId = String(inp.positive[0]);
      } else {
        break;
      }
    }

    if (posNodeId !== null) {
      // Fallback: first CLIPTextEncode node
      for (const node of Object.values(graph)) {
        if (/CLIPTextEncode/i.test(node?.class_type || '') && node.inputs) {
          if (typeof node.inputs.text === 'string') {
            node.inputs.text = params.prompt;
            break;
          }
        }
      }
    }
  }

  if (!usedImagePlaceholder && params.uploadedImageName) {
    const loadNodes = Object.entries(graph)
      .filter(([, n]) => n?.class_type === 'LoadImage' && n.inputs)
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    if (loadNodes[0]?.[1].inputs) {
      loadNodes[0][1].inputs.image = params.uploadedImageName;
    }
    if (loadNodes[1]?.[1].inputs && params.uploadedImageName2) {
      loadNodes[1][1].inputs.image = params.uploadedImageName2;
    }
  }

  if (!usedSeedPlaceholder) {
    for (const node of Object.values(graph)) {
      if (!node?.inputs) continue;
      if (/KSampler|RandomNoise/i.test(node.class_type || '')) {
        if (typeof node.inputs.seed === 'number') node.inputs.seed = seed;
        if (typeof node.inputs.noise_seed === 'number') node.inputs.noise_seed = seed;
      }
    }
  }

  return graph;
}

async function comfyFetch(
  baseUrl: string,
  subPath: string,
  init: RequestInit = {},
  useDevProxy = true,
): Promise<Response> {
  const base = sanitizeImageBaseUrl('comfyui', baseUrl);
  if (useDevProxy && /^https?:\/\//i.test(base)) {
    const proxyHeaders = new Headers(init.headers);
    proxyHeaders.set('X-ComfyUI-Target', base);
    const proxyRes = await fetch(`/api/comfyui-proxy${subPath}`, {
      ...init,
      headers: proxyHeaders,
    });
    if (proxyRes.status !== 404 || proxyRes.headers.get('x-comfyui-proxy')) {
      return proxyRes;
    }
  }
  return fetch(`${base}${subPath}`, init);
}

/**
 * Fetches installed checkpoint names from ComfyUI /object_info/CheckpointLoaderSimple.
 */
export async function fetchComfyCheckpoints(
  baseUrl: string,
  apiKey = '',
  useDevProxy = true,
): Promise<string[]> {
  const base = sanitizeImageBaseUrl('comfyui', baseUrl);
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const res = await comfyFetch(base, '/object_info/CheckpointLoaderSimple', { headers }, useDevProxy);
  if (!res.ok) {
    throw new Error(`连接 ComfyUI (${base}) 失败 (${res.status})，请确认地址正确且服务已启动`);
  }
  const json = (await res.json()) as {
    CheckpointLoaderSimple?: {
      input?: {
        required?: {
          ckpt_name?: unknown[];
        };
      };
    };
  };
  const list = json.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

export function isSeedream55Model(model: string): boolean {
  return /seedream-5[.-]5/i.test(model);
}

export function buildVolcengineImageRequestBody(
  config: AiConfig,
  prompt: string,
  refs: string[],
): Record<string, unknown> {
  const model = config.model || IMAGE_PROVIDER_DEFAULTS.volcengine.model;
  const body: Record<string, unknown> = {
    model,
    prompt,
    size: '1024x1024',
    response_format: 'b64_json',
    watermark: false,
  };
  // 仅 Seedream 5.5 支持文生 / 图生 RGBA 透明底（5.0 系列不支持）；透明必须配 PNG 输出
  if (isSeedream55Model(model)) {
    body.background = 'transparent';
    body.output_format = 'png';
  }
  if (refs.length > 0) {
    body.image = refs.slice(0, 10).map((ref) => `data:image/png;base64,${ref}`);
  }
  return body;
}

export async function generateAiImage(
  config: AiConfig,
  prompt: string,
  referencePngBase64?: string | string[],
): Promise<string> {
  const refs = Array.isArray(referencePngBase64)
    ? referencePngBase64.filter(Boolean)
    : referencePngBase64
      ? [referencePngBase64]
      : [];
  const primaryRef = refs[0];

  if (config.provider === 'gemini') {
    if (!config.apiKey.trim()) {
      throw new Error('请先填写 Gemini API Key');
    }
    const url = resolveAiImageRequestUrl(config, refs.length > 0, false);

    const parts: Array<Record<string, unknown>> = [{ text: prompt }];
    for (const ref of refs) {
      parts.push({
        inlineData: {
          mimeType: 'image/png',
          data: ref,
        },
      });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini 接口返回错误 (${res.status}): ${errText.slice(0, 180)}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };
    const resParts = json.candidates?.[0]?.content?.parts ?? [];
    const imgPart = resParts.find((p) => p.inlineData?.data);
    if (!imgPart?.inlineData?.data) {
      throw new Error('Gemini 响应中未包含图像数据，请确认所选模型支持图像输出');
    }
    const mime = imgPart.inlineData.mimeType || 'image/png';
    return `data:${mime};base64,${imgPart.inlineData.data}`;
  }

  if (config.provider === 'openai') {
    if (!config.apiKey.trim()) {
      throw new Error('请先填写 OpenAI 兼容接口的 API Key');
    }
    const endpoint = resolveAiImageRequestUrl(config, Boolean(primaryRef), false);

    let res: Response;
    if (primaryRef) {
      const bin = atob(primaryRef);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const form = new FormData();
      form.append('model', config.model || 'gpt-image-1');
      form.append('prompt', prompt);
      form.append('n', '1');
      form.append('size', '1024x1024');
      form.append('image', new Blob([bytes], { type: 'image/png' }), 'reference.png');

      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: form,
      });
    } else {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: config.model || 'gpt-image-1',
          prompt,
          n: 1,
          size: '1024x1024',
          response_format: 'b64_json',
        }),
      });
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI 图像接口错误 (${res.status}): ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = json.data?.[0];
    if (first?.b64_json) {
      return `data:image/png;base64,${first.b64_json}`;
    }
    if (first?.url) {
      return first.url;
    }
    throw new Error('接口未返回有效的图像数据');
  }

  // 火山引擎方舟（Ark / Seedream）
  if (config.provider === 'volcengine') {
    if (!config.apiKey.trim()) {
      throw new Error('请先填写火山引擎方舟 API Key');
    }
    const endpoint = resolveAiImageRequestUrl(config, refs.length > 0, false);
    const body = buildVolcengineImageRequestBody(config, prompt, refs);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`火山引擎方舟图像接口错误 (${res.status}): ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      error?: { code?: string; message?: string };
    };
    if (json.error?.message) {
      throw new Error(`火山引擎方舟图像接口错误: ${json.error.message}`);
    }
    const first = json.data?.[0];
    if (first?.b64_json) {
      return `data:image/png;base64,${first.b64_json}`;
    }
    if (first?.url) {
      return first.url;
    }
    throw new Error('火山引擎方舟接口未返回有效的图像数据');
  }

  // ComfyUI API
  if (config.provider === 'comfyui') {
    const base = sanitizeImageBaseUrl('comfyui', config.baseUrl);
    const useDevProxy = config.useDevProxy ?? true;
    const headers: Record<string, string> = {};
    if (config.apiKey.trim()) {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }

    const uploadedNames: string[] = [];
    for (let i = 0; i < Math.min(2, refs.length); i++) {
      const bin = atob(refs[i]);
      const bytes = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      const form = new FormData();
      form.append('image', new Blob([bytes], { type: 'image/png' }), `pf_ref_${i + 1}.png`);
      form.append('type', 'input');
      form.append('overwrite', 'true');

      const upRes = await comfyFetch(
        base,
        '/upload/image',
        {
          method: 'POST',
          headers,
          body: form,
        },
        useDevProxy,
      );
      if (!upRes.ok) {
        const errText = await upRes.text();
        throw new Error(`ComfyUI 上传参考图失败 (${upRes.status}): ${errText.slice(0, 160)}`);
      }
      const upJson = (await upRes.json()) as { name?: string; subfolder?: string };
      if (!upJson.name) {
        throw new Error('ComfyUI /upload/image 未返回文件名');
      }
      uploadedNames.push(upJson.subfolder ? `${upJson.subfolder}/${upJson.name}` : upJson.name);
    }

    const workflow = prepareComfyWorkflow(config.comfyWorkflowJson, {
      prompt,
      checkpoint: config.model || IMAGE_PROVIDER_DEFAULTS.comfyui.model,
      uploadedImageName: uploadedNames[0],
      uploadedImageName2: uploadedNames[1],
    });

    const clientId = `pixelforge_${Date.now().toString(36)}`;
    const queueRes = await comfyFetch(
      base,
      '/prompt',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: clientId }),
      },
      useDevProxy,
    );
    if (!queueRes.ok) {
      const errText = await queueRes.text();
      throw new Error(`ComfyUI 提交任务失败 (${queueRes.status}): ${errText.slice(0, 180)}`);
    }
    const queueJson = (await queueRes.json()) as {
      prompt_id?: string;
      error?: unknown;
      node_errors?: Record<string, unknown>;
    };
    if (queueJson.node_errors && Object.keys(queueJson.node_errors).length > 0) {
      throw new Error(
        `ComfyUI 节点校验失败 (请确认模型文件名或工作流节点): ${JSON.stringify(queueJson.node_errors).slice(0, 200)}`,
      );
    }
    const promptId = queueJson.prompt_id;
    if (!promptId) {
      throw new Error('ComfyUI 未返回 prompt_id');
    }

    let outputImage: { filename: string; subfolder?: string; type?: string } | null = null;
    for (let attempt = 0; attempt < 180; attempt++) {
      await new Promise((r) => setTimeout(r, 1200));
      const histRes = await comfyFetch(
        base,
        `/history/${encodeURIComponent(promptId)}`,
        { headers },
        useDevProxy,
      );
      if (!histRes.ok) continue;
      const histJson = (await histRes.json()) as Record<
        string,
        {
          status?: { status_str?: string; completed?: boolean; messages?: unknown[] };
          outputs?: Record<
            string,
            {
              images?: Array<{ filename: string; subfolder?: string; type?: string }>;
            }
          >;
        }
      >;
      const entry = histJson[promptId];
      if (!entry) continue;
      if (entry.status?.status_str === 'error') {
        throw new Error(`ComfyUI 执行出错: ${JSON.stringify(entry.status.messages ?? '').slice(0, 180)}`);
      }
      if (entry.outputs) {
        const allImages: Array<{ filename: string; subfolder?: string; type?: string }> = [];
        for (const outNode of Object.values(entry.outputs)) {
          if (outNode.images) allImages.push(...outNode.images);
        }
        const preferred = allImages.find((im) => im.type === 'output') ?? allImages[0];
        if (preferred?.filename) {
          outputImage = preferred;
          break;
        }
      }
    }

    if (!outputImage) {
      throw new Error('ComfyUI 生成超时或工作流未输出图像 (请确保工作流包含 SaveImage/PreviewImage)');
    }

    const q = new URLSearchParams({
      filename: outputImage.filename,
      subfolder: outputImage.subfolder ?? '',
      type: outputImage.type ?? 'output',
    });
    const imgRes = await comfyFetch(base, `/view?${q.toString()}`, { headers }, useDevProxy);
    if (!imgRes.ok) {
      throw new Error(`读取 ComfyUI 输出图像失败 (${imgRes.status})`);
    }
    const mime = imgRes.headers.get('content-type') || 'image/png';
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    return `data:${mime};base64,${uint8ToBase64(buf)}`;
  }

  // Local Stable Diffusion WebUI
  const endpoint = resolveAiImageRequestUrl(config, Boolean(primaryRef), false);
  const sdPayload: Record<string, unknown> = {
    prompt,
    negative_prompt: 'blurry, anti-aliased, smooth gradient, 3d render, realistic photo',
    width: 512,
    height: 512,
    steps: 20,
  };
  if (primaryRef) {
    sdPayload.init_images = [primaryRef];
    sdPayload.denoising_strength = 0.55;
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sdPayload),
  });
  if (!res.ok) {
    throw new Error(`本地 SD WebUI 请求失败 (${res.status})，请检查是否已开启 --api 与 CORS`);
  }
  const json = (await res.json()) as { images?: string[] };
  if (!json.images?.[0]) {
    throw new Error('SD WebUI 未返回图像');
  }
  return `data:image/png;base64,${json.images[0]}`;
}
