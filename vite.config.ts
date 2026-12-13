import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '[::1]' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.') ||
    h.endsWith('.local')
  ) {
    return true;
  }
  const m = /^172\.(\d+)\./.exec(h);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function glbProxyMiddleware(): Plugin {
  return {
    name: 'pixelforge-glb-proxy',
    configureServer(server) {
      server.middlewares.use('/api/proxy-glb', async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://localhost');
          const targetParam = reqUrl.searchParams.get('url');
          if (!targetParam) {
            res.statusCode = 400;
            res.end('Missing url query parameter');
            return;
          }
          const target = new URL(targetParam);
          if (target.protocol !== 'https:' || isBlockedPrivateHost(target.hostname)) {
            res.statusCode = 403;
            res.end('Forbidden target URL');
            return;
          }
          const upstream = await fetch(target.toString());
          if (!upstream.ok) {
            res.statusCode = upstream.status;
            res.end(`Upstream GLB fetch failed (${upstream.status})`);
            return;
          }
          const contentType = upstream.headers.get('content-type') || 'model/gltf-binary';
          const bytes = Buffer.from(await upstream.arrayBuffer());
          res.statusCode = 200;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.end(bytes);
        } catch (err) {
          res.statusCode = 502;
          res.end(err instanceof Error ? err.message : 'GLB proxy error');
        }
      });
    },
  };
}

function comfyuiDynamicProxyMiddleware(): Plugin {
  return {
    name: 'pixelforge-comfyui-dynamic-proxy',
    configureServer(server) {
      server.middlewares.use('/api/comfyui-proxy', async (req, res) => {
        res.setHeader('X-ComfyUI-Proxy', '1');
        try {
          const targetHeaderRaw = req.headers['x-comfyui-target'];
          const targetHeader = Array.isArray(targetHeaderRaw) ? targetHeaderRaw[0] : targetHeaderRaw;
          if (!targetHeader || !targetHeader.trim()) {
            res.statusCode = 400;
            res.end('Missing X-ComfyUI-Target header');
            return;
          }
          let parsedTarget: URL;
          try {
            parsedTarget = new URL(targetHeader.trim());
          } catch {
            res.statusCode = 400;
            res.end('Invalid X-ComfyUI-Target URL');
            return;
          }
          if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
            res.statusCode = 400;
            res.end('X-ComfyUI-Target must use http or https');
            return;
          }

          const cleanTarget = targetHeader.trim().replace(/\/+$/, '');
          const subUrl = req.url || '/';
          const upstreamUrl = `${cleanTarget}${subUrl.startsWith('/') ? subUrl : `/${subUrl}`}`;

          const method = (req.method || 'GET').toUpperCase();
          const forwardHeaders: Record<string, string> = {};
          const ct = req.headers['content-type'];
          if (typeof ct === 'string' && ct) forwardHeaders['content-type'] = ct;
          const auth = req.headers.authorization;
          if (typeof auth === 'string' && auth) forwardHeaders.authorization = auth;
          const accept = req.headers.accept;
          if (typeof accept === 'string' && accept) forwardHeaders.accept = accept;

          let bodyBuf: Buffer | undefined;
          if (method !== 'GET' && method !== 'HEAD') {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            if (chunks.length > 0) {
              bodyBuf = Buffer.concat(chunks);
            }
          }

          const upstream = await fetch(upstreamUrl, {
            method,
            headers: forwardHeaders,
            body: bodyBuf ? new Uint8Array(bodyBuf) : undefined,
          });

          res.statusCode = upstream.status;
          const resType = upstream.headers.get('content-type');
          if (resType) res.setHeader('Content-Type', resType);
          res.setHeader('Cache-Control', 'no-store');
          const bytes = Buffer.from(await upstream.arrayBuffer());
          res.end(bytes);
        } catch (err) {
          res.statusCode = 502;
          res.end(err instanceof Error ? err.message : 'ComfyUI dynamic proxy error');
        }
      });
    },
  };
}

// Agent Plan 端点不允许浏览器跨域带 Authorization 头，统一经本地代理转发
const arkProxy = {
  target: 'https://ark.cn-beijing.volces.com',
  changeOrigin: true,
  rewrite: (p: string) => p.replace(/^\/api\/ark/, ''),
};

export default defineConfig({
  plugins: [react(), glbProxyMiddleware(), comfyuiDynamicProxyMiddleware()],
  server: {
    proxy: {
      '/api/ark': arkProxy,
      '/api/tripo': {
        target: 'https://api.tripo3d.ai',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/tripo/, ''),
      },
      '/api/meshy': {
        target: 'https://api.meshy.ai',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/meshy/, ''),
      },
      '/api/comfyui': {
        target: 'http://127.0.0.1:8188',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/comfyui/, ''),
      },
    },
  },
  preview: {
    proxy: {
      '/api/ark': arkProxy,
    },
  },
});
