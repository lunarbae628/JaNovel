import {defineConfig} from 'vite';

const backend = 'http://127.0.0.1:8080';
// Google 콜백 주소는 브라우저가 접속한 호스트와 포트로 만든다.
const oauthProxy = {target: backend, changeOrigin: false};

export default defineConfig({
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': backend, '/oauth2': oauthProxy, '/login/oauth2': oauthProxy,
      '/.well-known': oauthProxy, '/mcp': oauthProxy,
    },
  },
});
