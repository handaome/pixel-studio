import {
  getActive3dAiConfig,
  loadUnifiedAiSettings,
  saveUnifiedAiSettings,
  THREE_D_PROVIDER_DEFAULTS,
} from './aiGenerator';
import type { Ai3dConfig, Ai3dProgress, UnifiedAiSettings } from '../types/project';

export const DEFAULT_AI3D_CONFIG: Ai3dConfig = {
  provider: 'tripo',
  ...THREE_D_PROVIDER_DEFAULTS.tripo,
  prompt: '',
};

export function loadAi3dConfig(): Ai3dConfig {
  return getActive3dAiConfig(loadUnifiedAiSettings());
}

export function saveAi3dConfig(config: Ai3dConfig): void {
  const current = loadUnifiedAiSettings();
  const next: UnifiedAiSettings = {
    ...current,
    active3dProvider: config.provider,
    threeDProfiles: {
      ...current.threeDProfiles,
      [config.provider]: {
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        useDevProxy: config.useDevProxy,
      },
    },
  };
  saveUnifiedAiSettings(next);
}

/**
 * Resolves the effective base URL for the active 3D generation provider,
 * guarding against cross-provider stale URLs.
 */
export function resolveAi3dBaseUrl(config: Ai3dConfig): string {
  const raw = (config.baseUrl || '').trim().replace(/\/+$/, '');
  if (config.provider === 'tripo') {
    const defaultUrl = config.useDevProxy ? '/api/tripo' : 'https://api.tripo3d.ai';
    if (!raw || /127\.0\.0\.1:7860|localhost:7860|meshy\.ai|generativelanguage/i.test(raw)) {
      return defaultUrl;
    }
    return raw;
  }
  if (config.provider === 'meshy') {
    const defaultUrl = config.useDevProxy ? '/api/meshy' : 'https://api.meshy.ai';
    if (!raw || /127\.0\.0\.1:7860|localhost:7860|tripo3d\.ai|generativelanguage/i.test(raw)) {
      return defaultUrl;
    }
    return raw;
  }
  return raw;
}

export function base64ToPngBlob(base64: string): Blob {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消 3D 生成任务'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('已取消 3D 生成任务'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchGlbBuffer(
  url: string,
  useDevProxy: boolean,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) {
    return base64ToArrayBuffer(url);
  }

  try {
    const direct = await fetch(url, { signal });
    if (direct.ok) {
      return await direct.arrayBuffer();
    }
  } catch (err) {
    if (signal?.aborted) throw new Error('已取消下载模型');
    if (!useDevProxy || url.startsWith('/')) {
      throw err instanceof Error ? err : new Error('下载 GLB 模型失败');
    }
  }

  if (useDevProxy && !url.startsWith('/')) {
    const proxied = await fetch(`/api/proxy-glb?url=${encodeURIComponent(url)}`, { signal });
    if (!proxied.ok) {
      const msg = await proxied.text();
      throw new Error(`通过代理下载 GLB 失败 (${proxied.status}): ${msg.slice(0, 120)}`);
    }
    return await proxied.arrayBuffer();
  }

  throw new Error('下载生成的 GLB 模型失败，请检查网络连接或开启 Vite 代理');
}

/**
 * Generates a textured .GLB 3D model from a single 2D PNG image via
 * Tripo3D API, Meshy Image-to-3D API, or a custom local TripoSR/Hunyuan3D endpoint.
 */
export async function generateAi3dGlb(
  config: Ai3dConfig,
  imagePngBase64: string,
  onProgress?: (p: Ai3dProgress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const key = config.apiKey.trim();

  if (config.provider === 'tripo') {
    if (!key) throw new Error('请先填写 Tripo3D API Key');
    const base = resolveAi3dBaseUrl(config);

    onProgress?.({ stage: '正在上传参考图片到 Tripo3D...', percent: 10 });
    const form = new FormData();
    form.append('file', base64ToPngBlob(imagePngBase64), 'input.png');

    const upRes = await fetch(`${base}/v2/openapi/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal,
    });
    if (!upRes.ok) {
      const errText = await upRes.text();
      throw new Error(`Tripo3D 上传图片失败 (${upRes.status}): ${errText.slice(0, 180)}`);
    }
    const upJson = (await upRes.json()) as {
      code?: number;
      message?: string;
      data?: { image_token?: string };
    };
    const imageToken = upJson.data?.image_token;
    if (!imageToken) {
      throw new Error(upJson.message || 'Tripo3D 未返回 image_token');
    }

    onProgress?.({ stage: '正在创建 3D 生成任务...', percent: 22 });
    const taskRes = await fetch(`${base}/v2/openapi/task`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        type: 'image_to_model',
        file: { type: 'png', file_token: imageToken },
      }),
      signal,
    });
    if (!taskRes.ok) {
      const errText = await taskRes.text();
      throw new Error(`Tripo3D 创建任务失败 (${taskRes.status}): ${errText.slice(0, 180)}`);
    }
    const taskJson = (await taskRes.json()) as {
      message?: string;
      data?: { task_id?: string };
    };
    const taskId = taskJson.data?.task_id;
    if (!taskId) {
      throw new Error(taskJson.message || 'Tripo3D 未返回 task_id');
    }

    let modelUrl = '';
    for (let attempt = 0; attempt < 120; attempt++) {
      await sleepWithAbort(2500, signal);
      const pollRes = await fetch(`${base}/v2/openapi/task/${encodeURIComponent(taskId)}`, {
        headers: { Authorization: `Bearer ${key}` },
        signal,
      });
      if (!pollRes.ok) {
        const errText = await pollRes.text();
        throw new Error(`Tripo3D 查询状态失败 (${pollRes.status}): ${errText.slice(0, 140)}`);
      }
      const pollJson = (await pollRes.json()) as {
        data?: {
          status?: string;
          progress?: number;
          output?: {
            pbr_model?: string | { url?: string };
            model?: string | { url?: string };
            base_model?: string | { url?: string };
          };
          result?: {
            pbr_model?: { url?: string };
            model?: { url?: string };
          };
        };
      };
      const status = pollJson.data?.status;
      const pct = typeof pollJson.data?.progress === 'number' ? pollJson.data.progress : 40;
      onProgress?.({
        stage: `Tripo3D 正在重建网格与贴图 (${status || 'running'})...`,
        percent: Math.min(92, Math.max(25, Math.round(25 + pct * 0.67))),
      });

      if (status === 'success') {
        const out = pollJson.data?.output;
        const res = pollJson.data?.result;
        const pickUrl = (v: unknown): string =>
          typeof v === 'string'
            ? v
            : v && typeof v === 'object' && 'url' in v && typeof (v as { url?: unknown }).url === 'string'
              ? ((v as { url: string }).url)
              : '';
        modelUrl =
          pickUrl(out?.pbr_model) ||
          pickUrl(out?.model) ||
          pickUrl(out?.base_model) ||
          pickUrl(res?.pbr_model) ||
          pickUrl(res?.model);
        break;
      }
      if (status === 'failed' || status === 'cancelled' || status === 'banned' || status === 'expired') {
        throw new Error(`Tripo3D 生成任务失败，状态: ${status}`);
      }
    }

    if (!modelUrl) {
      throw new Error('Tripo3D 生成超时或未返回模型下载地址');
    }

    onProgress?.({ stage: '正在下载并解析 GLB 模型...', percent: 95 });
    return fetchGlbBuffer(modelUrl, config.useDevProxy, signal);
  }

  if (config.provider === 'meshy') {
    if (!key) throw new Error('请先填写 Meshy API Key');
    const base = resolveAi3dBaseUrl(config);

    onProgress?.({ stage: '正在提交 Meshy Image-to-3D 任务...', percent: 15 });
    const createRes = await fetch(`${base}/openapi/v1/image-to-3d`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        image_url: `data:image/png;base64,${imagePngBase64}`,
        enable_pbr: true,
        should_texture: true,
        ai_model: 'meshy-4',
      }),
      signal,
    });
    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(`Meshy 创建任务失败 (${createRes.status}): ${errText.slice(0, 180)}`);
    }
    const createJson = (await createRes.json()) as { result?: string };
    const taskId = createJson.result;
    if (!taskId) {
      throw new Error('Meshy 未返回任务 ID');
    }

    let glbUrl = '';
    for (let attempt = 0; attempt < 120; attempt++) {
      await sleepWithAbort(3000, signal);
      const pollRes = await fetch(`${base}/openapi/v1/image-to-3d/${encodeURIComponent(taskId)}`, {
        headers: { Authorization: `Bearer ${key}` },
        signal,
      });
      if (!pollRes.ok) {
        const errText = await pollRes.text();
        throw new Error(`Meshy 查询状态失败 (${pollRes.status}): ${errText.slice(0, 140)}`);
      }
      const pollJson = (await pollRes.json()) as {
        status?: string;
        progress?: number;
        model_urls?: { glb?: string };
        task_error?: { message?: string };
      };
      const status = pollJson.status;
      const pct = typeof pollJson.progress === 'number' ? pollJson.progress : 35;
      onProgress?.({
        stage: `Meshy 正在生成 3D 网格 (${status || 'IN_PROGRESS'})...`,
        percent: Math.min(92, Math.max(20, Math.round(20 + pct * 0.72))),
      });

      if (status === 'SUCCEEDED') {
        glbUrl = pollJson.model_urls?.glb || '';
        break;
      }
      if (status === 'FAILED' || status === 'CANCELED') {
        throw new Error(pollJson.task_error?.message || `Meshy 生成失败 (${status})`);
      }
    }

    if (!glbUrl) {
      throw new Error('Meshy 生成超时或未返回 GLB 下载链接');
    }

    onProgress?.({ stage: '正在下载并解析 GLB 模型...', percent: 95 });
    return fetchGlbBuffer(glbUrl, config.useDevProxy, signal);
  }

  // Custom / Local TripoSR / Hunyuan3D endpoint
  const endpoint = resolveAi3dBaseUrl(config);
  if (!endpoint) {
    throw new Error('请填写自定义或本地图生 3D 接口地址 (例如 http://127.0.0.1:8080/generate-3d)');
  }

  onProgress?.({ stage: '正在请求自定义 3D 生成接口...', percent: 30 });
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      image_base64: imagePngBase64,
      prompt: config.prompt.trim(),
      format: 'glb',
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`自定义 3D 接口返回错误 (${res.status}): ${errText.slice(0, 180)}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('gltf') || contentType.includes('octet-stream')) {
    onProgress?.({ stage: '正在解析返回的 GLB 模型...', percent: 92 });
    return await res.arrayBuffer();
  }

  const json = (await res.json()) as {
    glb_base64?: string;
    glb_url?: string;
    model_url?: string;
    url?: string;
  };
  if (json.glb_base64) {
    onProgress?.({ stage: '正在解码 GLB 模型数据...', percent: 92 });
    return base64ToArrayBuffer(json.glb_base64);
  }
  const url = json.glb_url || json.model_url || json.url;
  if (url) {
    onProgress?.({ stage: '正在下载 GLB 模型...', percent: 92 });
    return fetchGlbBuffer(url, config.useDevProxy, signal);
  }

  throw new Error('自定义接口响应中未包含 GLB 二进制、glb_base64 或模型 URL');
}
