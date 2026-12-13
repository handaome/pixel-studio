import React, { useRef, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { resolveAi3dBaseUrl } from '../engine/ai3dGenerator';
import {
  fetchComfyCheckpoints,
  IMAGE_PROVIDER_DEFAULTS,
  requiresImageApiKey,
  resolveAiImageRequestUrl,
  THREE_D_PROVIDER_DEFAULTS,
} from '../engine/aiGenerator';
import { useProjectStore } from '../store/useProjectStore';
import type { Ai3dProvider, AiProvider } from '../types/project';

const GEMINI_MODELS = [
  'gemini-2.5-flash-image',
  'gemini-2.0-flash-exp-image-generation',
];

const VOLCENGINE_MODELS = [
  'doubao-seedream-5-5-261028',
  'doubao-seedream-5.0-pro',
  'doubao-seedream-4-0-250828',
  'doubao-seedream-3-0-t2i-250415',
  'doubao-seededit-3-0-i2i-250628',
];

const VOLCENGINE_BASE_URLS = [
  { label: '标准 API (/api/v3)', url: 'https://ark.cn-beijing.volces.com/api/v3' },
  { label: 'Agent Plan (/api/plan/v3)', url: 'https://ark.cn-beijing.volces.com/api/plan/v3' },
];

const IMAGE_KEY_PLACEHOLDER: Record<AiProvider, string> = {
  gemini: 'AIza... / AQ...',
  openai: 'sk-...',
  volcengine: 'ARK API Key (UUID)',
  sd_webui: '本地 WebUI 无需 Key',
  comfyui: '可选 Bearer Token',
};

export const AiSettingsModal: React.FC = () => {
  const {
    aiSettings,
    activeAiConfig,
    activeAi3dConfig,
    updateAiSettings,
    aiSettingsModalOpen,
    aiSettingsModalTab,
    openAiSettingsModal,
    closeAiSettingsModal,
    showToast,
  } = useProjectStore();

  const [showImageKey, setShowImageKey] = useState(false);
  const [show3dKey, setShow3dKey] = useState(false);
  const [comfyModels, setComfyModels] = useState<string[]>([]);
  const [loadingComfyModels, setLoadingComfyModels] = useState(false);
  const workflowFileRef = useRef<HTMLInputElement>(null);

  if (!aiSettingsModalOpen) return null;

  const imgProvider = aiSettings.activeImageProvider;
  const imgProfile = aiSettings.imageProfiles[imgProvider];
  const threeProvider = aiSettings.active3dProvider;
  const threeProfile = aiSettings.threeDProfiles[threeProvider];

  const previewImgUrl = resolveAiImageRequestUrl(activeAiConfig, false, true);
  const preview3dUrl = resolveAi3dBaseUrl(activeAi3dConfig);

  const hasDirtyUrlHint =
    (imgProvider === 'gemini' || imgProvider === 'openai' || imgProvider === 'volcengine') &&
    /127\.0\.0\.1:7860|localhost:7860|127\.0\.0\.1:8188|localhost:8188|\/api\/comfyui/i.test(
      imgProfile.baseUrl,
    );

  const handleFetchComfyModels = async () => {
    setLoadingComfyModels(true);
    try {
      const list = await fetchComfyCheckpoints(
        imgProfile.baseUrl,
        imgProfile.apiKey,
        imgProfile.useDevProxy ?? true,
      );
      setComfyModels(list);
      if (list.length > 0 && !list.includes(imgProfile.model)) {
        updateAiSettings((prev) => ({
          ...prev,
          imageProfiles: {
            ...prev.imageProfiles,
            comfyui: { ...prev.imageProfiles.comfyui, model: list[0] },
          },
        }));
      }
      showToast(
        list.length > 0
          ? `已读取 ${list.length} 个 ComfyUI Checkpoint 模型`
          : '已连接 ComfyUI，但未读取到 Checkpoint 列表',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '读取 ComfyUI 模型失败');
    } finally {
      setLoadingComfyModels(false);
    }
  };

  const handleWorkflowFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text);
      updateAiSettings((prev) => ({
        ...prev,
        imageProfiles: {
          ...prev.imageProfiles,
          comfyui: { ...prev.imageProfiles.comfyui, comfyWorkflowJson: text },
        },
      }));
      showToast(`已导入 ComfyUI 工作流「${file.name}」`);
    } catch {
      showToast('工作流 JSON 格式无效，请从 ComfyUI 使用 Save (API Format) 导出');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 130 }}
      onClick={closeAiSettingsModal}
    >
      <div
        className="modal-card"
        style={{ width: 'min(640px, 95vw)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} color="#38bdf8" />
            <span>AI 服务统一配置中心</span>
          </div>
          <button className="btn-surface" onClick={closeAiSettingsModal} title="关闭">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          <div className="workspace-switch" style={{ width: '100%', padding: 3 }}>
            <button
              type="button"
              className={`workspace-switch-btn ${aiSettingsModalTab === 'image' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
              onClick={() => openAiSettingsModal('image')}
            >
              <Sparkles size={14} />
              <span>2D 图像 / 动作重绘 / 四视图 AI</span>
            </button>
            <button
              type="button"
              className={`workspace-switch-btn ${aiSettingsModalTab === '3d' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
              onClick={() => openAiSettingsModal('3d')}
            >
              <Box size={14} />
              <span>3D 模型生成 AI (.GLB)</span>
            </button>
          </div>

          {aiSettingsModalTab === 'image' ? (
            <div className="panel-section">
              <div className="section-title">
                <span>各服务商独立存档 · 切换服务商互不串地址</span>
                <span style={{ color: '#38bdf8' }}>全局共享</span>
              </div>

              <label className="field-label">
                <span>当前启用的图像 AI 服务商</span>
                <select
                  value={imgProvider}
                  onChange={(e) => {
                    const p = e.target.value as AiProvider;
                    updateAiSettings((prev) => ({ ...prev, activeImageProvider: p }));
                  }}
                >
                  <option value="gemini">Google Gemini (支持参考图生图与多视角)</option>
                  <option value="openai">OpenAI / 兼容生图接口</option>
                  <option value="volcengine">
                    火山引擎 方舟 Ark (Seedream · 文生图/参考图生图)
                  </option>
                  <option value="comfyui">ComfyUI API (本地/远程工作流 · 支持文生图/图生图)</option>
                  <option value="sd_webui">本地 Stable Diffusion WebUI</option>
                </select>
              </label>

              {imgProvider !== 'sd_webui' && (
                <label className="field-label">
                  <span>
                    {requiresImageApiKey(imgProvider)
                      ? 'API Key (仅存储在本地浏览器)'
                      : '可选鉴权 Token (本地 ComfyUI 留空即可)'}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type={showImageKey ? 'text' : 'password'}
                      value={imgProfile.apiKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateAiSettings((prev) => ({
                          ...prev,
                          imageProfiles: {
                            ...prev.imageProfiles,
                            [imgProvider]: { ...prev.imageProfiles[imgProvider], apiKey: val },
                          },
                        }));
                      }}
                      placeholder={IMAGE_KEY_PLACEHOLDER[imgProvider]}
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn-surface"
                      onClick={() => setShowImageKey(!showImageKey)}
                    >
                      {showImageKey ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </label>
              )}

              <label className="field-label">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>API Base URL</span>
                  <button
                    type="button"
                    className="btn-surface"
                    style={{ padding: '1px 6px', fontSize: 10 }}
                    onClick={() => {
                      updateAiSettings((prev) => ({
                        ...prev,
                        imageProfiles: {
                          ...prev.imageProfiles,
                          [imgProvider]: {
                            ...prev.imageProfiles[imgProvider],
                            baseUrl: IMAGE_PROVIDER_DEFAULTS[imgProvider].baseUrl,
                          },
                        },
                      }));
                      showToast('已恢复默认 API 地址');
                    }}
                  >
                    <RotateCcw size={10} />
                    <span>恢复默认地址</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={imgProfile.baseUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateAiSettings((prev) => ({
                      ...prev,
                      imageProfiles: {
                        ...prev.imageProfiles,
                        [imgProvider]: { ...prev.imageProfiles[imgProvider], baseUrl: val },
                      },
                    }));
                  }}
                  placeholder={
                    imgProvider === 'comfyui'
                      ? 'http://127.0.0.1:8188 (支持任意本地端口、局域网 IP 或远程地址)'
                      : IMAGE_PROVIDER_DEFAULTS[imgProvider].baseUrl
                  }
                />
              </label>

              {imgProvider === 'volcengine' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>快捷地址:</span>
                    {VOLCENGINE_BASE_URLS.map(({ label, url }) => (
                      <button
                        key={url}
                        type="button"
                        className={`btn-surface mono ${imgProfile.baseUrl.trim() === url ? 'active' : ''}`}
                        style={{ padding: '2px 7px', fontSize: 10 }}
                        onClick={() =>
                          updateAiSettings((prev) => ({
                            ...prev,
                            imageProfiles: {
                              ...prev.imageProfiles,
                              volcengine: { ...prev.imageProfiles.volcengine, baseUrl: url },
                            },
                          }))
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    方舟控制台「API Key 管理」的 Key 走 <span className="mono">/api/v3</span>；
                    Agent Plan / Coding Plan 的 Key 只能走 <span className="mono">/api/plan/v3</span>，
                    走错会报 401 AuthenticationError。Agent Plan 端点不允许浏览器跨域携带
                    Authorization 头，请求会自动经本地 <span className="mono">/api/ark</span>{' '}
                    代理转发。Seedream 5.5 会自动请求透明背景 PNG 直出（5.0 系列不支持透明）。
                  </div>
                </div>
              )}

              {imgProvider === 'comfyui' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>快捷地址:</span>
                    <button
                      type="button"
                      className={`btn-surface mono ${imgProfile.baseUrl.trim() === 'http://127.0.0.1:8188' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      onClick={() =>
                        updateAiSettings((prev) => ({
                          ...prev,
                          imageProfiles: {
                            ...prev.imageProfiles,
                            comfyui: {
                              ...prev.imageProfiles.comfyui,
                              baseUrl: 'http://127.0.0.1:8188',
                            },
                          },
                        }))
                      }
                    >
                      本地 8188 (http://127.0.0.1:8188)
                    </button>
                    <button
                      type="button"
                      className={`btn-surface mono ${imgProfile.baseUrl.trim() === '/api/comfyui' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      onClick={() =>
                        updateAiSettings((prev) => ({
                          ...prev,
                          imageProfiles: {
                            ...prev.imageProfiles,
                            comfyui: {
                              ...prev.imageProfiles.comfyui,
                              baseUrl: '/api/comfyui',
                            },
                          },
                        }))
                      }
                    >
                      Vite 固定代理 (/api/comfyui)
                    </button>
                  </div>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={imgProfile.useDevProxy ?? true}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateAiSettings((prev) => ({
                          ...prev,
                          imageProfiles: {
                            ...prev.imageProfiles,
                            comfyui: { ...prev.imageProfiles.comfyui, useDevProxy: checked },
                          },
                        }));
                      }}
                    />
                    <span>
                      通过 Vite 本地代理转发自定义 Base URL (防 CORS 跨域，支持任意端口 / 局域网 / 远程地址)
                    </span>
                  </label>
                </div>
              )}

              <label className="field-label">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>
                    {imgProvider === 'comfyui'
                      ? 'Checkpoint 模型名称 (ckpt_name)'
                      : '模型名称 (Model ID)'}
                  </span>
                  {imgProvider === 'comfyui' && (
                    <button
                      type="button"
                      className="btn-surface"
                      style={{ padding: '1px 6px', fontSize: 10 }}
                      onClick={() => void handleFetchComfyModels()}
                      disabled={loadingComfyModels}
                    >
                      <RefreshCw size={10} className={loadingComfyModels ? 'spin' : ''} />
                      <span>{loadingComfyModels ? '读取中...' : '读取本地模型列表'}</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={imgProfile.model}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateAiSettings((prev) => ({
                      ...prev,
                      imageProfiles: {
                        ...prev.imageProfiles,
                        [imgProvider]: { ...prev.imageProfiles[imgProvider], model: val },
                      },
                    }));
                  }}
                  placeholder={IMAGE_PROVIDER_DEFAULTS[imgProvider].model}
                />
              </label>

              {imgProvider === 'comfyui' && comfyModels.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>已发现模型:</span>
                  {comfyModels.slice(0, 10).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn-surface mono ${imgProfile.model === m ? 'active' : ''}`}
                      style={{ padding: '2px 6px', fontSize: 10 }}
                      onClick={() =>
                        updateAiSettings((prev) => ({
                          ...prev,
                          imageProfiles: {
                            ...prev.imageProfiles,
                            comfyui: { ...prev.imageProfiles.comfyui, model: m },
                          },
                        }))
                      }
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}

              {imgProvider === 'comfyui' && (
                <div className="field-label" style={{ gap: 5 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>自定义 ComfyUI API 工作流 JSON (留空即使用内置默认工作流)</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn-surface"
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={() => workflowFileRef.current?.click()}
                      >
                        <FolderOpen size={10} />
                        <span>导入 .json</span>
                      </button>
                      {imgProfile.comfyWorkflowJson?.trim() && (
                        <button
                          type="button"
                          className="btn-surface"
                          style={{ padding: '1px 6px', fontSize: 10 }}
                          onClick={() =>
                            updateAiSettings((prev) => ({
                              ...prev,
                              imageProfiles: {
                                ...prev.imageProfiles,
                                comfyui: { ...prev.imageProfiles.comfyui, comfyWorkflowJson: '' },
                              },
                            }))
                          }
                        >
                          恢复内置
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea
                    rows={4}
                    className="mono"
                    style={{ fontSize: 10.5, lineHeight: 1.4 }}
                    value={imgProfile.comfyWorkflowJson ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateAiSettings((prev) => ({
                        ...prev,
                        imageProfiles: {
                          ...prev.imageProfiles,
                          comfyui: { ...prev.imageProfiles.comfyui, comfyWorkflowJson: val },
                        },
                      }));
                    }}
                    placeholder='支持粘贴 ComfyUI「Save (API Format)」JSON；留空将自动构建文生图/图生图节点图。支持 {{PROMPT}} / {{IMAGE}} / {{MODEL}} / {{SEED}} 占位符或自动注入节点。'
                  />
                  <input
                    ref={workflowFileRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleWorkflowFileUpload(e)}
                  />
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    可直接修改上方 API Base URL（如 <span className="mono">http://127.0.0.1:8189</span> 或{' '}
                    <span className="mono">http://192.168.1.50:8188</span>）；开启上方代理选项后将通过{' '}
                    <span className="mono">/api/comfyui-proxy</span> 自动转发，无需额外设置{' '}
                    <span className="mono">--enable-cors-header</span>。
                  </div>
                </div>
              )}

              {(imgProvider === 'gemini' || imgProvider === 'volcengine') && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>常用生图模型:</span>
                    {(imgProvider === 'volcengine' ? VOLCENGINE_MODELS : GEMINI_MODELS).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`btn-surface mono ${imgProfile.model === m ? 'active' : ''}`}
                        style={{ padding: '2px 7px', fontSize: 10.5 }}
                        onClick={() =>
                          updateAiSettings((prev) => ({
                            ...prev,
                            imageProfiles: {
                              ...prev.imageProfiles,
                              [imgProvider]: { ...prev.imageProfiles[imgProvider], model: m },
                            },
                          }))
                        }
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  {imgProvider === 'volcengine' && (
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      模型名称也可填推理接入点 ID（<span className="mono">ep-...</span>）；
                      Seedream 4.0 / Seededit 3.0 均支持参考图生图，参考图以 Base64 随请求发送。
                    </div>
                  )}
                </div>
              )}

              <div
                style={{
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: '8px 10px',
                  fontSize: 11,
                }}
              >
                <div style={{ color: 'var(--text-secondary)', marginBottom: 3 }}>
                  实际请求 URL 实时预览 (已自动防串线纠偏):
                </div>
                <div
                  className="mono"
                  style={{
                    color: '#7dd3fc',
                    wordBreak: 'break-all',
                    lineHeight: 1.45,
                  }}
                >
                  {previewImgUrl}
                </div>
                {imgProvider === 'comfyui' &&
                  (imgProfile.useDevProxy ?? true) &&
                  /^https?:\/\//i.test(previewImgUrl) && (
                    <div style={{ color: '#86efac', marginTop: 4 }}>
                      当前已开启 Vite 动态防跨域转发 (/api/comfyui-proxy → 目标 Base URL)
                    </div>
                  )}
                {hasDirtyUrlHint && (
                  <div style={{ color: '#fbbf24', marginTop: 4 }}>
                    检测到旧配置中的本地 7860 地址，发送请求时已自动纠偏为官方接口地址。
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="panel-section">
              <div className="section-title">
                <span>图生真 3D 网格服务 (.GLB)</span>
                <span style={{ color: '#c4b5fd' }}>HD-2D 三维工坊专用</span>
              </div>

              <label className="field-label">
                <span>当前启用的 3D 生成服务商</span>
                <select
                  value={threeProvider}
                  onChange={(e) => {
                    const p = e.target.value as Ai3dProvider;
                    updateAiSettings((prev) => ({ ...prev, active3dProvider: p }));
                  }}
                >
                  <option value="tripo">Tripo3D API v2 (高精度带贴图 · 推荐)</option>
                  <option value="meshy">Meshy Image-to-3D (Meshy-4 PBR)</option>
                  <option value="custom">自定义 / 本地 3D 接口 (TripoSR / 混元3D)</option>
                </select>
              </label>

              <label className="field-label">
                <span>
                  {threeProvider === 'custom'
                    ? 'Authorization Bearer Token (可选)'
                    : `${threeProvider.toUpperCase()} API Key`}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type={show3dKey ? 'text' : 'password'}
                    value={threeProfile.apiKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateAiSettings((prev) => ({
                        ...prev,
                        threeDProfiles: {
                          ...prev.threeDProfiles,
                          [threeProvider]: { ...prev.threeDProfiles[threeProvider], apiKey: val },
                        },
                      }));
                    }}
                    placeholder={
                      threeProvider === 'tripo'
                        ? 'tsk_...'
                        : threeProvider === 'meshy'
                          ? 'msy_...'
                          : '可选 Bearer Token'
                    }
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn-surface"
                    onClick={() => setShow3dKey(!show3dKey)}
                  >
                    {show3dKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </label>

              <label className="field-label">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>
                    {threeProvider === 'custom'
                      ? '本地 / 自建 3D 接口地址'
                      : '自定义反代地址 (留空即走默认官方/代理)'}
                  </span>
                  <button
                    type="button"
                    className="btn-surface"
                    style={{ padding: '1px 6px', fontSize: 10 }}
                    onClick={() => {
                      updateAiSettings((prev) => ({
                        ...prev,
                        threeDProfiles: {
                          ...prev.threeDProfiles,
                          [threeProvider]: {
                            ...prev.threeDProfiles[threeProvider],
                            baseUrl: THREE_D_PROVIDER_DEFAULTS[threeProvider].baseUrl,
                          },
                        },
                      }));
                      showToast('已恢复默认 3D 接口地址');
                    }}
                  >
                    <RotateCcw size={10} />
                    <span>恢复默认</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={threeProfile.baseUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateAiSettings((prev) => ({
                      ...prev,
                      threeDProfiles: {
                        ...prev.threeDProfiles,
                        [threeProvider]: { ...prev.threeDProfiles[threeProvider], baseUrl: val },
                      },
                    }));
                  }}
                  placeholder={
                    threeProvider === 'custom'
                      ? 'http://127.0.0.1:8080/generate-3d'
                      : '留空使用默认官方接口或 Vite 本地代理'
                  }
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={threeProfile.useDevProxy}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAiSettings((prev) => ({
                      ...prev,
                      threeDProfiles: {
                        ...prev.threeDProfiles,
                        [threeProvider]: {
                          ...prev.threeDProfiles[threeProvider],
                          useDevProxy: checked,
                        },
                      },
                    }));
                  }}
                />
                <span>启用 Vite 本地开发代理 (解决浏览器跨域 CORS 拦截)</span>
              </label>

              <div
                style={{
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: '8px 10px',
                  fontSize: 11,
                }}
              >
                <div style={{ color: 'var(--text-secondary)', marginBottom: 3 }}>
                  当前生效 3D 接口 Base URL:
                </div>
                <div className="mono" style={{ color: '#c4b5fd', wordBreak: 'break-all' }}>
                  {preview3dUrl || '(未填写自定义 URL)'}
                </div>
              </div>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 4,
            }}
          >
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              所有配置实时保存在本地浏览器，2D 生图、AI 重绘动作、多视角雕刻与 HD-2D 图生 3D 全局共用。
            </div>
            <button className="btn-primary" onClick={closeAiSettingsModal}>
              <CheckCircle2 size={14} />
              <span>完成</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
