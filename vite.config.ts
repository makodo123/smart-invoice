import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { buildCsp } from './csp.ts';

export default defineConfig(({ command, mode }) => {
    const env = loadEnv(mode, '.', '');
    // 打包進前端的金鑰任何人都能從網頁原始碼取得，所以正式版預設不打包；
    // 已在 Google Cloud 限制金鑰可用網域時，可設定 GEMINI_EMBED_KEY=true 仍打包進去。
    const embedGeminiKey = command === 'serve' || env.GEMINI_EMBED_KEY === 'true';
    const geminiKey = embedGeminiKey ? env.GEMINI_API_KEY || '' : '';
    const proxyConfig = {
      '^(/smart-invoice)?/api/invoice.xml': {
        target: 'https://invoice.etax.nat.gov.tw',
        changeOrigin: true,
        rewrite: () => '/invoice.xml',
      },
    };

    return {
      base: '/smart-invoice/',
      server: {
        port: 3000,
        // 只開放本機：開發模式的程式含有 .env.local 的 Gemini 金鑰，不能讓同一個網路的其他人讀到。
        // 要用手機測試時，執行 npm run dev -- --host
        host: '127.0.0.1',
        proxy: proxyConfig,
      },
      preview: {
        port: 3000,
        host: '127.0.0.1',
      },
      plugins: [
        react(),
        {
          // 正式版加上內容安全政策（見 csp.ts）；開發模式需要內嵌程式，不套用
          name: 'content-security-policy',
          apply: 'build',
          transformIndexHtml: () => [
            { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: buildCsp() }, injectTo: 'head-prepend' },
          ],
        },
      ],
      define: {
        'process.env.API_KEY': JSON.stringify(geminiKey),
        'process.env.GEMINI_API_KEY': JSON.stringify(geminiKey)
      },
      resolve: {
        alias: {
          '@': fileURLToPath(new URL('.', import.meta.url)),
        }
      }
    };
});
