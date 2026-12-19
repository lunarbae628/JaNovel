import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient} from '@tanstack/react-query';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {createAuth} from '../src/auth.js';

const origin = 'https://ja.example';
const redirect = 'https://claude.ai/api/mcp/auth_callback';
const url = origin + '/oauth2/authorize?client_id=app&redirect_uri=' + encodeURIComponent(redirect)
  + '&scope=experiences.import%20schedule.add%20offline_access&state=a%2Bb%26c';
const route = '/connect?continue=' + encodeURIComponent(url);

test('로그인 전에 연결 경로를 탭에 보관하고 원래 인가 요청을 한 번만 복구한다', async () => {
  const values = new Map();
  const auth = createAuth({storage:{setItem:(k,v) => values.set(k,v), getItem:k => values.get(k), removeItem:k => values.delete(k)}});
  assert.equal(auth.loginForConnection(route), '/login');
  assert.equal(auth.connectionReturnPath(), route);
  assert.equal(auth.takeReturnPath(), route);
  assert.equal(auth.takeReturnPath(), null);
  const {connectionRequest} = await import('../src/mcp-api.js');
  assert.deepEqual(connectionRequest(route, origin), {authorizeUrl:url, clientId:'app', redirectUri:redirect,
    scopes:['experiences.import','schedule.add']});
  assert.equal(connectionRequest(route, 'https://other.example'), null);
});

test('요청한 작업만 표시하고 선택이 비어 있으면 연결을 막는다', async t => {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  const {ConsentForm} = await vite.ssrLoadModule('/src/pages/McpConnect.jsx');
  const render = selected => renderToStaticMarkup(createElement(ConsentForm, {
    client:{name:'Claude',redirectHost:'claude.ai'}, scopes:['schedule.add'], selected, pending:false}));
  assert.match(render([]), /disabled=""[^>]*>연결<\/button>/);
  const html = render(['schedule.add']);
  assert.match(html, /claude.ai/);
  assert.match(html, /일정 추가/);
  assert.doesNotMatch(html, /공고 등록|disabled/);
});

test('실제 콜백을 대조하고 선택한 권한을 승인한 뒤 서버가 준 인가 주소로 이동한다', async () => {
  const {mcpApi,connectionRequest} = await import('../src/mcp-api.js');
  const request = connectionRequest(route, origin);
  const target = origin + '/oauth2/authorize?scope=schedule.add';
  const api = mcpApi(async (method,path,data) => {
    if (method === 'GET') {
      assert.equal(path, '/api/mcp/clients/app?redirectUri=' + encodeURIComponent(redirect));
      return {body:{name:'Claude'}};
    }
    assert.equal(method, 'POST');
    assert.equal(path, '/api/mcp/approvals');
    assert.deepEqual(data, {authorizeUrl:url, scopes:['schedule.add']});
    return {body:{authorizeUrl:target}};
  });
  assert.equal((await api.fetchClient(request)).name, 'Claude');
  let destination;
  await api.approve(request, ['schedule.add'], value => {destination = value;});
  assert.equal(destination, target);
});

test('연결 끊기에 성공한 앱만 목록에서 빠진다', async () => {
  const {mcpApi,connectionsKey} = await import('../src/mcp-api.js');
  const client = new QueryClient();
  const api = mcpApi(async (method,path) => {
    if (method === 'GET') return {body:[{clientId:'one'}, {clientId:'two'}]};
    assert.equal(method, 'DELETE');
    assert.equal(path, '/api/mcp/connections/one');
  });
  client.setQueryData(connectionsKey, await api.fetchConnections());
  await api.disconnect('one', client);
  assert.deepEqual(client.getQueryData(connectionsKey), [{clientId:'two'}]);
  client.clear();
});

test('새 연결 주소로 들어오면 로그인 전 남은 복귀 경로를 지우고 새 요청을 유지한다', () => {
  const values = new Map();
  const auth = createAuth({storage:{setItem:(k,v) => values.set(k,v), getItem:k => values.get(k), removeItem:k => values.delete(k)}});
  auth.loginForConnection('/connect?continue=old');
  assert.equal(auth.takeReturnPath(route), null);
  assert.equal(auth.takeReturnPath(), null);
});

test('기존 공고 링크와 새 공고 주소는 같은 상세 화면을 연다', async () => {
  const {readRoute} = await import('../src/navigation.js');
  for (const path of ['/#/applications/42', '/applications/42', '/application/42']) {
    assert.equal(readRoute(new URL(origin + path)), '/application/42');
  }
  assert.equal(readRoute(new URL(origin + '/applications')), '/applications');
});

test('기존 링크로 들어와도 중첩된 인가 요청과 복귀 주소를 한 번만 해석한다', async () => {
  const {readRoute} = await import('../src/navigation.js');
  for (const path of [route, '/login?return=' + encodeURIComponent(route), '/interviews/17?tab=practice']) {
    assert.equal(readRoute(new URL(origin + path)), path);
    assert.equal(readRoute(new URL(origin + '/#' + path)), path);
  }
});

test('연결 바로가기는 공개 서버 주소만 Claude에 전달하고 ChatGPT는 플러그인 설정을 연다', async () => {
  const {installUrl} = await import('../src/mcp-guide.js');
  const address='https://ja.example/mcp';
  const url=new URL(installUrl('Claude',address));
  assert.equal(url.origin+url.pathname,'https://claude.ai/customize/connectors');
  assert.deepEqual(Object.fromEntries(url.searchParams),{modal:'add-custom-connector',connectorName:'JaNovel',connectorUrl:address});
  assert.equal(installUrl('ChatGPT',address),'https://chatgpt.com/plugins');
  assert.equal(installUrl('Claude','https://ja.example:8443/mcp'),null);
  assert.equal(installUrl('ChatGPT','https://ja.example:8443/mcp'),'https://chatgpt.com/plugins');
});

test('로컬 주소, 잘못된 경로, 인증 정보나 검색어가 섞인 주소로는 외부 등록을 시작하지 않는다', async () => {
  const {mcpAddress,installUrl} = await import('../src/mcp-guide.js');
  assert.equal(mcpAddress('https://ja.example/mcp'),'https://ja.example/mcp');
  for(const value of [undefined,'bad','http://ja.example/mcp','https://localhost/mcp','https://127.0.0.1/mcp','https://[::1]/mcp',
    'https://ja.example/','https://ja.example/mcp?data=abc','https://ja.example/mcp#info','https://user@ja.example/mcp']){
    assert.equal(mcpAddress(value),null);
    assert.equal(installUrl('Claude',value),null);
    assert.equal(installUrl('ChatGPT',value),null);
  }
});

test('사설망·링크 로컬·로컬 전용 이름은 복사하거나 외부 연결 주소로 넘기지 않는다', async () => {
  const {mcpAddress,installUrl} = await import('../src/mcp-guide.js');
  for (const host of ['192.168.0.10','10.0.0.1','172.16.0.1','172.31.255.254','169.254.1.1','100.64.0.1',
    '0x7f000001','[::]','[::ffff:192.168.0.10]','[fc00::1]','[fd12::1]','[fe80::2]','[febf::1]',
    'localhost.','api.localhost','server','janovel.LOCAL.','api.lan','db.internal','office.home.arpa']) {
    const address='https://'+host+'/mcp';
    assert.equal(mcpAddress(address),null,host);
    assert.equal(installUrl('Claude',address),null,host);
    assert.equal(installUrl('ChatGPT',address),null,host);
  }
  for (const host of ['ja.example','172.15.0.1','172.32.0.1','[2606:4700:4700::1111]']) {
    const address='https://'+host+'/mcp';
    assert.equal(mcpAddress(address),address);
  }
});

test('새 제출본·면접·작성 권한은 요청에 있어도 직접 고르기 전까지 동의하지 않는다', async () => {
  const {connectionRequest, defaultScopes} = await import('../src/mcp-api.js');
  const added = ['submissions.read','interview.questions','writing.manage','submissions.change'];
  const next = url.replace('offline_access', [...added,'offline_access'].join('%20'));
  const request = connectionRequest('/connect?continue=' + encodeURIComponent(next), origin);
  assert.deepEqual(request.scopes, ['experiences.import','schedule.add',...added]);
  assert.deepEqual(defaultScopes(request.scopes), ['experiences.import','schedule.add']);
  assert.deepEqual(defaultScopes(added), []);
});

test('공고 인사이트 저장 권한은 선택 권한이고 이름과 설명이 정해진 대로 보인다', async () => {
  const {optionalScopes, workScopes} = await import('../src/mcp-api.js');
  assert.ok(optionalScopes.includes('insights.write'));
  assert.equal(workScopes['insights.write'][0], '공고 인사이트 저장');
  assert.equal(workScopes['insights.write'][1], '지원 건 공고를 읽고, 내 AI가 만든 인사이트를 저장합니다. 저장한 인사이트는 나만 봅니다.');
});
