import {after, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync, mkdtempSync, rmSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';

process.env.HOME = mkdtempSync(join(import.meta.dirname, '.http-'));
after(() => rmSync(process.env.HOME, {recursive: true, force: true}));
const {paths, serverUrl} = await import('../lib/config.js');
const credentials = await import('../lib/credentials.js');
const {login} = await import('../lib/device-login.js');
const {runRelay} = await import('../lib/relay-client.js');

const tokens = {access_token: 'ACCESS-SECRET', refresh_token: 'REFRESH-SECRET'};
const rotated = {access_token: 'NEXT-ACCESS', refresh_token: 'NEXT-REFRESH'};
const code = {
  user_code: 'BCDF-GHJK', device_code: 'DEVICE-SECRET', expires_in: 600, interval: 2,
  verification_uri_complete: 'http://localhost:5173/device?user_code=BCDF-GHJK',
};

beforeEach(() => {
  delete process.env.JANOVEL_URL;
  rmSync(join(process.env.HOME, '.janovel'), {recursive: true, force: true});
});

async function endpoint(t, responses) {
  const calls = [], logs = [], delays = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({path: req.url, method: req.method, auth: req.headers.authorization, body});
    const [status, data, headers] = responses.shift() ?? [400];
    if (!status) return req.socket.destroy();
    res.writeHead(status, {'Content-Type': 'application/json', ...headers});
    if (data === 'interrupted') {
      res.write('{');
      return setTimeout(() => res.destroy(), 10);
    }
    res.end(JSON.stringify(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  process.env.JANOVEL_URL = 'http://127.0.0.1:' + server.address().port;
  const options = {
    fetch, agent: 'codex', credentials, print: (...args) => logs.push(args.join(' ')),
    sleep: async ms => delays.push(ms),
  };
  return {calls, logs, delays, options};
}

test('config: 평문 HTTP는 루프백에만 허용한다', () => {
  assert.equal(serverUrl(), 'http://localhost:5173');
  for (const url of ['http://example.org', 'http://localhost.example.org', 'http://localhost@evil.org',
    'https://secret@example.org', 'file:///etc/hosts', 'https://example.org/?key=secret']) {
    process.env.JANOVEL_URL = url;
    assert.throws(serverUrl);
  }
  process.env.JANOVEL_URL = 'https://example.org/';
  assert.equal(serverUrl(), 'https://example.org');
});

test('credentials: 기존 파일을 교체해도 권한 600, 폴더 700이고 다른 서버에 토큰을 재사용하지 않는다', async () => {
  const file = join(process.env.HOME, '.janovel/credentials/codex.json');
  await credentials.save('codex', tokens);
  assert.equal(paths.credentials('codex'), file);
  chmodSync(file, 0o644);
  await credentials.save('codex', rotated);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(file, '..')).mode & 0o777, 0o700);
  assert.deepEqual(await credentials.load('codex'), rotated);
  process.env.JANOVEL_URL = 'https://example.org';
  assert.equal(await credentials.load('codex'), null);
});

test('device-login: authorization_pending이면 기다렸다 토큰을 저장하고 승인 코드와 주소만 보여 준다', async t => {
  const {options, calls, delays, logs} = await endpoint(t, [
    [200, code], [400, {error: 'authorization_pending'}], [200, tokens],
  ]);
  await login('codex', options);
  assert.deepEqual(calls.map(c => c.path), ['/oauth2/device_authorization', '/oauth2/token', '/oauth2/token']);
  assert.ok(calls.every(c => c.method === 'POST' && !c.auth));
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)), {
    client_id: 'janovel-connect', scope: 'device.chat offline_access', agent: 'codex',
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[1].body)), {
    client_id: 'janovel-connect', grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: 'DEVICE-SECRET',
  });
  assert.deepEqual(delays, [2000, 2000]);
  assert.deepEqual(await credentials.load('codex'), tokens);
  assert.ok(logs.join().includes(code.verification_uri_complete));
  assert.ok(logs.join().includes(code.user_code));
  assert.doesNotMatch(logs.join(), /SECRET/);
});

test('device-login: slow_down이면 이후 폴링 간격을 5초 늘린다', async t => {
  const {options, delays} = await endpoint(t, [
    [200, code], [400, {error: 'slow_down'}], [400, {error: 'authorization_pending'}], [200, tokens],
  ]);
  await login('codex', options);
  assert.deepEqual(delays, [2000, 7000, 7000]);
});

for (const [error, message] of [['access_denied', /거절/], ['expired_token', /만료/]]) {
  test('device-login: ' + error + '이면 안내 후 토큰 없이 종료한다', async t => {
    const {options, logs} = await endpoint(t, [[200, code], [400, {error}]]);
    await login('codex', options);
    assert.match(logs.join(), message);
    assert.equal(await credentials.load('codex'), null);
  });
}

const task = {id: 'request-1', payload: {request: 'REQUEST-SECRET'}};
const revoked = [[401], [401]];
async function relay(t, responses, result = {kind: 'reply', body: {answer: 'ANSWER-SECRET'}}) {
  const session = await endpoint(t, [...responses, ...revoked]);
  await credentials.save('codex', tokens);
  const received = [];
  await runRelay({...session.options, handle: async payload => {
    received.push(payload);
    return result;
  }});
  return {...session, received};
}

test('relay: 204면 다시 폴링하고 200이면 답을 보내며 로그에 요청·답과 토큰을 남기지 않는다', async t => {
  const {calls, logs, delays, received} = await relay(t, [[204], [200, task], [204]]);
  assert.deepEqual(delays, []);
  assert.deepEqual(received, [task.payload]);
  assert.deepEqual(calls.map(c => c.method + ' ' + c.path), [
    'GET /api/device/requests', 'GET /api/device/requests', 'POST /api/device/requests/request-1/reply',
    'GET /api/device/requests', 'POST /oauth2/token',
  ]);
  assert.equal(calls[2].auth, 'Bearer ACCESS-SECRET');
  assert.deepEqual(JSON.parse(calls[2].body), {answer: 'ANSWER-SECRET'});
  assert.doesNotMatch(logs.join(), /SECRET/);
});

test('relay: 204에 Retry-After가 있으면 그만큼 쉬고 다시 폴링한다', async t => {
  const {calls, delays} = await relay(t, [[204, null, {'Retry-After': '5'}]]);
  assert.deepEqual(delays, [5000]);
  assert.equal(calls[1].method, 'GET');
});

test('relay: reply가 401이면 토큰을 갱신해 같은 답을 다시 보낸다', async t => {
  const {calls, received} = await relay(t, [[200, task], [401], [200, rotated], [204]]);
  assert.equal(received.length, 1);
  assert.equal(calls[2].path, '/oauth2/token');
  assert.equal(calls[2].auth, undefined);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[2].body)), {
    client_id: 'janovel-connect', grant_type: 'refresh_token', refresh_token: 'REFRESH-SECRET',
  });
  assert.equal(calls[3].auth, 'Bearer NEXT-ACCESS');
  assert.equal(calls[3].path, calls[1].path);
  assert.equal(calls[3].body, calls[1].body);
  assert.deepEqual(await credentials.load('codex'), rotated);
});

test('relay: 갱신도 401이면 연결이 해제됐어요를 출력하고 끝낸다', async t => {
  const {calls, logs} = await relay(t, []);
  assert.equal(calls.length, 2);
  assert.equal(logs.at(-1), '연결이 해제됐어요');
});

test('relay: 갱신한 뒤 다시 401이면 같은 호출을 더 반복하지 않는다', async t => {
  const {calls, logs} = await relay(t, [[401], [200, rotated]]);
  assert.equal(calls.length, 3);
  assert.equal(logs.at(-1), '연결이 해제됐어요');
});

test('relay: 네트워크 장애면 최대 30초까지 대기하고 모델을 다시 부르지 않고 같은 거절 사유를 보낸다', async t => {
  const {calls, delays, received} = await relay(t,
    [[200, task], [0], [0], [0], [0], [0], [0], [0], [404]], {kind: 'fail', reason: '거절합니다.'});
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(received.length, 1);
  assert.equal(calls[8].path, '/api/device/requests/request-1/fail');
  assert.deepEqual(JSON.parse(calls[8].body), {reason: '거절합니다.'});
});

test('relay: Codex가 중단되면 대기 중인 폴링도 중단해 연결 상태를 계속 갱신하지 않는다', async t => {
  const {options, calls} = await endpoint(t, revoked.slice());
  await credentials.save('codex', tokens);
  const controller = new AbortController();
  controller.abort(new Error('app-server closed'));
  await assert.rejects(runRelay({...options, signal: controller.signal}), /app-server closed/);
  assert.equal(calls.length, 0);
});

test('credentials: 갱신 요청이 실패하면 기존 토큰을 유지하고 null을 반환한다', async t => {
  const {options} = await endpoint(t, [[0]]);
  await credentials.save('codex', tokens);
  assert.equal(await credentials.refresh('codex', options.fetch), null);
  assert.deepEqual(await credentials.load('codex'), tokens);
});

test('relay: 잘못된 HTTP 리디렉션을 따라가서 토큰을 보내지 않는다', async t => {
  const {calls, options} = await endpoint(t, [[307, null, {Location: '/other'}], ...revoked]);
  await credentials.save('codex', tokens);
  await assert.rejects(runRelay(options));
  assert.equal(calls.length, 1);
});

test('device-login: 비밀 코드가 승인 URL에 섞이면 주소를 노출하지 않는다', async t => {
  const unsafe = {...code, verification_uri_complete: code.verification_uri_complete + '&device_code=DEVICE-SECRET'};
  const {options, logs} = await endpoint(t, [[200, unsafe], [400, {error: 'expired_token'}]]);
  await assert.rejects(login('codex', options));
  assert.doesNotMatch(logs.join(), /SECRET/);
});

test('device-login: 원격 평문 HTTP 승인 URL을 터미널에 안내하지 않는다', async t => {
  const unsafe = {...code, verification_uri_complete: 'http://example.org/device'};
  const {options, logs} = await endpoint(t, [[200, unsafe], [400, {error: 'expired_token'}]]);
  await assert.rejects(login('codex', options));
  assert.doesNotMatch(logs.join(), /example\.org/);
});

test('relay: 200 응답 본문을 받다가 끊겨도 다음 요청을 폴링한다', async t => {
  const {delays, received} = await relay(t, [[200, 'interrupted'], [200, task], [204]]);
  assert.deepEqual(delays, [1000]);
  assert.deepEqual(received, [task.payload]);
});

test('기존 중계의 토큰 갱신 도중 다른 계정이 로그인하면 새 계정의 인증 정보를 보존한다', async t => {
  const {options, calls} = await endpoint(t, [[200, rotated]]);
  const next = {access_token:'OTHER', refresh_token:'OTHER-REFRESH'};
  credentials.save('codex', tokens);
  const result = await credentials.refresh('codex', async (...args) => {
    const response = await options.fetch(...args);
    credentials.save('codex', next);
    return response;
  }, tokens);
  assert.equal(result, null);
  assert.deepEqual(credentials.load('codex'), next);
  assert.equal(await credentials.refresh('codex', options.fetch, tokens), null);
  assert.equal(calls.length, 1);
});

test('폴링 중 등록 계정이 바뀌면 이전 계정의 다음 작업을 모델에 보내지 않는다', async t => {
  const {options} = await endpoint(t, [[200, {id:'old', payload:{}}], [401], [400]]);
  credentials.save('codex', tokens);
  await runRelay({...options, fetch:async (...args) => {
    const response = await options.fetch(...args);
    credentials.save('codex', rotated);
    return response;
  }, handle:() => assert.fail('이전 계정의 작업이 전달됐다')});
  assert.deepEqual(credentials.load('codex'), rotated);
});
