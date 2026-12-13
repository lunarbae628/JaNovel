import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createAuth} from '../src/auth.js';

const api = 'https://api.ja.example';
const frontend = 'https://ja.example';

async function deployment(t) {
  const vite = await createServer({
    root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, envFile:false,
    define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify(api)},
    optimizeDeps:{noDiscovery:true}, server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom',
  });
  t.after(() => vite.close());
  return vite;
}

test('배포 시 Google 로그인과 업무 API는 API 주소로 보내고 갱신·승인·로그아웃에 쿠키를 포함한다', async t => {
  const vite = await deployment(t);
  const {createAuth} = await vite.ssrLoadModule('/src/auth.js');
  const calls = [];
  const auth = createAuth({navigate:url => calls.push(url), fetch:async (url, init) => {
    calls.push([url,init.credentials,new Headers(init.headers).get('Authorization')]);
    return Response.json({accessToken:'access', expiresIn:900, user:{
      id:1,accountId:'88888888-8888-4888-8888-888888888888',name:'김지원',email:'owner@example.test',
    }});
  }});
  auth.startGoogleLogin('/');
  await auth.refresh();
  await auth.bindFetch()('/api/mcp/approvals', {method:'POST'});
  await auth.authorizedFetch('/api/applications?status=writing');
  await auth.logout();
  assert.deepEqual(calls, [
    api + '/oauth2/authorization/google',
    [api + '/api/auth/refresh','include',null],
    [api + '/api/mcp/approvals','include','Bearer access'],
    [api + '/api/applications?status=writing','include','Bearer access'],
    [api + '/api/auth/logout','include',null],
  ]);
});

test('인증 요청은 정규화해도 /api/ 아래에 남는 상대 경로만 받는다', async () => {
  const auth = createAuth();
  for (const path of ['https://evil.example/api/x', '//evil.example/api/x', '/api/../login', '/api/%2e%2e/login', '/api/..\\login']) {
    await assert.rejects(auth.authorizedFetch(path), TypeError);
  }
});

test('MCP 연결 화면은 API의 인가 경로만 받아들이고 프론트나 다른 호스트는 거절한다', async t => {
  const vite = await deployment(t);
  globalThis.location = new URL(frontend + '/');
  t.after(() => {delete globalThis.location;});
  const {default:McpConnect} = await vite.ssrLoadModule('/src/pages/McpConnect.jsx');
  function render(endpoint) {
    const url = endpoint + '?client_id=app&redirect_uri=https%3A%2F%2Fclaude.ai&scope=schedule.add';
    return renderToStaticMarkup(createElement(McpConnect, {
      route:'/connect?continue=' + encodeURIComponent(url), user:{email:'owner@example.test'},
    }));
  }
  assert.match(render(api + '/oauth2/authorize'), /확인하고 있어요/);
  for (const endpoint of [frontend + '/oauth2/authorize', api + '.other.example/oauth2/authorize', api + '/oauth2/token']) {
    assert.match(render(endpoint), /연결 요청을 확인할 수 없어요/);
  }
});
