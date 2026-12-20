import assert from 'node:assert/strict';
import test from 'node:test';
import {createAuth} from '../src/auth.js';

const user = {id: 7, accountId: '88888888-8888-4888-8888-888888888888', name: '김지원', email: 'test@example.test'};
const otherUser = {...user, accountId: '99999999-9999-4999-9999-999999999999'};
const refreshPath = '/api/auth/refresh';
const session = (accessToken, account = user) => Response.json({accessToken, expiresIn: 900, user: account});
const unauthorized = () => new Response(null, {status: 401});
const bearer = init => new Headers(init.headers).get('Authorization');

test('같은 계정이라도 운영자 역할이 바뀌면 갱신을 알린다', async () => {
  let role = 'USER';
  const auth = createAuth({fetch: async () => session('token', {...user, role})});
  const roles = [];
  auth.subscribe(account => roles.push(account.role));
  await auth.refresh();
  role = 'ADMIN';
  await auth.refresh();
  await auth.refresh();
  role = 'USER';
  await auth.refresh();
  assert.deepEqual(roles, ['USER', 'ADMIN', 'USER']);
});

test('인증 갱신을 구독하면 같은 역할을 다시 확인한 경우에도 성공한 갱신만 알린다', async () => {
  let failed = false;
  const auth = createAuth({fetch: async () => failed ? new Response(null, {status: 503}) : session('token', {...user, role: 'ADMIN'})});
  await auth.refresh();
  const events = [];
  const unsubscribe = auth.subscribe((account, reason) => events.push([account.role, reason]), {includeRefresh: true});
  failed = true;
  await assert.rejects(auth.refresh());
  failed = false;
  await auth.refresh();
  unsubscribe();
  await auth.refresh();
  assert.deepEqual(events, [['ADMIN', 'refresh']]);
});

test('갱신에 성공하면 사용자와 JWT를 얻고 만료 1분 전에 먼저 갱신한다', async () => {
  let now = 1000;
  let refreshes = 0;
  const auth = createAuth({
    now: () => now,
    fetch: async (path, init) => path === refreshPath
      ? session('token-' + ++refreshes) : Response.json(bearer(init)),
  });

  assert.deepEqual(await auth.refresh(), user);
  assert.deepEqual(auth.user(), user);
  assert.equal(await (await auth.authorizedFetch('/api/applications')).json(), 'Bearer token-1');
  now += 14 * 60_000 + 1000;
  assert.equal(await (await auth.authorizedFetch('/api/applications')).json(), 'Bearer token-2');
});

test('401이면 토큰을 한 번 갱신하고 같은 본문과 조건부 저장 헤더를 다시 보낸다', async () => {
  let refreshes = 0;
  const writes = [];
  const auth = createAuth({fetch: async (path, init) => {
    if (path === refreshPath) return session('token-' + ++refreshes);
    writes.push([path, init.method, init.body, new Headers(init.headers).get('If-Match'), bearer(init)]);
    return writes.length === 1 ? unauthorized() : new Response(null, {status: 204});
  }});
  await auth.refresh();

  const response = await auth.authorizedFetch('/api/versions/1/draft',
    {method: 'PUT', body: '{"body":"저장할 글"}', headers: {'If-Match': '"3"'}});
  assert.equal(response.status, 204);
  assert.deepEqual(writes, [
    ['/api/versions/1/draft', 'PUT', '{"body":"저장할 글"}', '"3"', 'Bearer token-1'],
    ['/api/versions/1/draft', 'PUT', '{"body":"저장할 글"}', '"3"', 'Bearer token-2'],
  ]);
});

test('갱신해서 다시 보낸 요청도 401이면 요청을 멈추고 로그인 만료를 알린다', async () => {
  let refreshes = 0;
  let requests = 0;
  const states = [];
  const auth = createAuth({fetch: async path => {
    if (path === refreshPath) return session('token-' + ++refreshes);
    requests++;
    return unauthorized();
  }});
  auth.subscribe((account, reason) => states.push([account, reason]));
  await auth.refresh();

  assert.equal((await auth.authorizedFetch('/api/applications')).status, 401);
  assert.equal(refreshes, 2);
  assert.equal(requests, 2);
  assert.deepEqual(states.at(-1), [null, 'expired']);
});

test('로그인 쿠키가 만료되면 메모리에서 토큰을 지우고 보호 요청을 보내지 않는다', async () => {
  let refreshes = 0;
  const auth = createAuth({fetch: async path => {
    assert.equal(path, refreshPath);
    return ++refreshes === 1 ? session('old-token') : unauthorized();
  }});
  await auth.refresh();

  assert.equal(await auth.refresh(), null);
  assert.equal(auth.user(), null);
  assert.equal((await auth.authorizedFetch('/api/applications')).status, 401);
});

test('같은 탭은 갱신 하나를 공유하고 여러 탭은 잠금 안에서 차례대로 쿠키를 교체한다', async () => {
  let tail = Promise.resolve();
  const names = [];
  const withLock = (name, run) => {
    names.push(name);
    tail = tail.then(run);
    return tail;
  };
  let active = 0;
  let maxActive = 0;
  let refreshes = 0;
  const fetch = async () => {
    maxActive = Math.max(maxActive, ++active);
    await Promise.resolve();
    active--;
    return session('token-' + ++refreshes);
  };
  const first = createAuth({fetch, withLock});
  const second = createAuth({fetch, withLock});
  assert.deepEqual(await Promise.all([first.refresh(), first.refresh(), second.refresh()]), [user, user, user]);
  assert.equal(maxActive, 1);
  assert.equal(refreshes, 2);
  assert.deepEqual(names, ['janovel-auth-refresh', 'janovel-auth-refresh']);
});

test('다른 계정의 쿠키로 갱신되면 이전 계정의 저장 요청을 재전송하지 않는다', async () => {
  let refreshes = 0;
  const writes = [];
  const auth = createAuth({fetch: async (path, init) => {
    if (path === refreshPath) return ++refreshes === 1 ? session('old-token') : session('new-token', otherUser);
    writes.push(bearer(init));
    return unauthorized();
  }});
  await auth.refresh();

  assert.equal((await auth.authorizedFetch('/api/versions/1/draft', {method: 'PUT'})).status, 401);
  assert.deepEqual(writes, ['Bearer old-token']);
  assert.deepEqual(auth.user(), otherUser);
});

test('계정이 바뀌면 이전 작업공간에서 예약한 요청을 보내지 않는다', async () => {
  const auth = createAuth({fetch: async path => {
    if (path === refreshPath) return session('old-token');
    assert.equal(path, '/api/auth/dev-login');
    return session('new-token', otherUser);
  }});
  await auth.refresh();
  const pendingRequest = auth.bindFetch();
  await auth.devLogin();

  assert.equal((await pendingRequest('/api/versions/1/draft', {method: 'PUT'})).status, 401);
});

test('페이지를 닫을 때 보내는 요청은 현재 토큰을 쓰고 401이어도 갱신하지 않는다', async () => {
  let now = 0;
  const calls = [];
  const auth = createAuth({now: () => now, fetch: async (path, init) => {
    calls.push([path, bearer(init)]);
    return path === refreshPath ? session('old-token') : unauthorized();
  }});
  await auth.refresh();
  now = 900_000;

  assert.equal((await auth.authorizedFetch('/api/versions/1/draft', {method: 'PUT', keepalive: true})).status, 401);
  assert.equal((await auth.bindFetch()('/api/versions/2/draft', {method: 'PUT'}, {allowRefresh: false})).status, 401);
  assert.deepEqual(calls, [[refreshPath, null], ['/api/versions/1/draft', 'Bearer old-token'],
    ['/api/versions/2/draft', 'Bearer old-token']]);
});

test('로그아웃하면 갱신과 같은 잠금을 쓰고 로그인 종료를 알린다', async () => {
  const names = [];
  const calls = [];
  const states = [];
  const auth = createAuth({withLock: (name, run) => {
    names.push(name);
    return run();
  }, fetch: async (path, init) => {
    calls.push([path, init.method, bearer(init)]);
    return path === refreshPath ? session('token') : new Response(null, {status: 204});
  }});
  auth.subscribe((account, reason) => states.push([account, reason]));
  await auth.refresh();
  await auth.logout();

  assert.deepEqual(names, ['janovel-auth-refresh', 'janovel-auth-refresh']);
  assert.deepEqual(calls, [[refreshPath, 'POST', null], ['/api/auth/logout', 'POST', null]]);
  assert.deepEqual(states.at(-1), [null, 'logout']);
  assert.equal(auth.user(), null);
});

test('브라우저 저장소에는 Google 로그인 후 이동할 내부 경로만 기록한다', async () => {
  const data = new Map();
  const paths = [];
  const auth = createAuth({
    storage: {setItem: (...args) => data.set(...args), getItem: key => data.get(key), removeItem: key => data.delete(key)},
    navigate: path => paths.push(path),
    fetch: async () => session('secret-access-token'),
  });
  await auth.devLogin();
  await auth.refresh();
  assert.equal(data.size, 0);

  auth.startGoogleLogin('/applications?status=writing');
  assert.deepEqual(paths, ['/oauth2/authorization/google']);
  assert.deepEqual([...data], [['janovel.auth.return', '/applications?status=writing']]);
  assert.equal(auth.takeReturnPath(), '/applications?status=writing');
  assert.equal(auth.takeReturnPath(), null);
});

test('외부 URL에는 인증 토큰을 보내지 않는다', async () => {
  const auth = createAuth({fetch: async path => {
    assert.equal(path, refreshPath);
    return session('token');
  }});
  await auth.refresh();

  await assert.rejects(auth.authorizedFetch('//other.example/api/applications'), TypeError);
});

test('다른 탭의 로그아웃은 진행 중이던 갱신으로 되돌릴 수 없다', async () => {
  const tabs = new Set();
  const connect = () => ({
    subscribe: callback => tabs.add(callback),
    publish: () => tabs.forEach(callback => callback()),
  });
  const first = createAuth({logoutEvents: connect(), fetch: async path =>
    path === refreshPath ? session('first') : new Response(null, {status: 204})});
  let unblock;
  const second = createAuth({logoutEvents: connect(), fetch: async () =>
    second.user() ? new Promise(resolve => { unblock = resolve; }) : session('second')});
  await first.refresh();
  await second.refresh();
  const pending = second.refresh();
  await Promise.resolve();
  await first.logout();
  assert.equal(second.user(), null);
  unblock(session('late'));
  assert.equal(await pending, null);
  assert.equal(second.user(), null);
});

test('다른 탭의 로그아웃은 MCP 승인 쿠키가 도착한 뒤 요청한다', async () => {
  let tail = Promise.resolve();
  const withLock = (name, run) => tail = tail.then(run);
  const order = [];
  let release;
  const delay = new Promise(resolve => { release = resolve; });
  const fetch = async path => {
    if (path === refreshPath) return session('jwt');
    if (path === '/api/mcp/approvals') {
      await delay;
      order.push('승인 쿠키');
    } else if (path === '/api/auth/logout') order.push('로그아웃');
    return new Response(null, {status: 204});
  };
  const first = createAuth({fetch, withLock});
  const second = createAuth({fetch, withLock});
  await Promise.all([first.refresh(), second.refresh()]);
  const approve = first.bindFetch()('/api/mcp/approvals', {method: 'POST'});
  const logout = second.logout();
  await new Promise(resolve => setImmediate(resolve));
  release();
  await Promise.all([approve, logout]);
  assert.deepEqual(order, ['승인 쿠키', '로그아웃']);
});

test('로그인 뒤 기기 승인 화면으로 돌아오고 직접 연 승인 화면은 이전 로그인 경로로 덮지 않는다',()=>{
  const store=new Map();
  const auth=createAuth({storage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)}});
  for(const path of ['/device?user_code=BCDF-GHJK','/device']){
    assert.equal(auth.loginForConnection(path),'/login');
    assert.equal(auth.connectionReturnPath(),path);
    assert.equal(auth.takeReturnPath('/login'),path);
  }
  auth.loginForConnection('/devices');
  assert.equal(auth.connectionReturnPath(),null);
  assert.equal(auth.takeReturnPath('/device?user_code=BCDF-GHJK'),null);
});
