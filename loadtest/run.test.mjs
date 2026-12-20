import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

test('유지 구간이 끝나면 마지막 단계의 사용자가 줄어드는 동안 통계를 분리한다', async () => {
  const {stepTag} = await import('./step.mjs');
  const tag = seconds => stepTag(seconds, [5, 10], 10, 20);
  assert.deepEqual([0, 10, 29, 30, 40, 59, 60, 70, 89].map(tag),
    ['ramp5', '5', '5', 'ramp10', '10', '10', 'down', 'down', 'down']);
});

// Docker와 k6를 대체해 시험 자원을 만들지 않고 실행 순서와 종료 코드를 검사한다.
async function run(t, {pg = 'ready', busyPort = false, exit = 0} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'janovel-loadtest-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await cp(new URL('.', import.meta.url), join(root, 'loadtest'), {recursive: true});
  await mkdir(join(root, 'backend/build/libs'), {recursive: true});
  await writeFile(join(root, 'backend/build/libs/janovel-test.jar'), '');
  const stub = (name, script) => writeFile(join(root, name), '#!/bin/sh\n' + script, {mode: 0o755});
  await stub('docker', `
echo "$@" >> calls
case "$1" in
  inspect) if [ "$PG_STATE" = stopped ]; then echo false; else echo true; fi ;;
  exec) case "$*" in *pg_isready*) [ "$PG_STATE" = ready ] ;; esac ;;
esac`);
  await stub('k6', 'exit "$K6_STATUS"');
  await stub('sleep', 'exec /bin/sleep 0.03');
  await stub('curl', 'case "$*" in */actuator/*) exit 0 ;; *) exec /usr/bin/curl "$@" ;; esac');
  const listener = createServer((req, res) => res.end(JSON.stringify({pid: process.pid})));
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = String(listener.address().port);
  if (busyPort) t.after(() => listener.close());
  else await new Promise(resolve => listener.close(resolve));
  const env = {...process.env, PATH: root + ':' + process.env.PATH, FAKE_PORT: port, PG_STATE: pg, K6_STATUS: String(exit)};
  const result = await promisify(execFile)('bash', ['loadtest/run.sh'], {cwd: root, env, timeout: 15000})
    .catch(error => error);
  assert.ok(!result.killed, '준비 대기가 끝나지 않음');
  const calls = await readFile(join(root, 'calls'), 'utf8');
  assert.match(calls, /network rm /);
  return {status: result.code ?? 0, calls};
}

test('k6가 실패하면 결과 수집과 자원 정리 후에도 같은 종료 코드를 반환한다', async t => {
  const {status, calls} = await run(t, {exit: 107});
  assert.match(calls, /run .*--read-only/);
  assert.equal(status, 107);
});

for (const [label, options] of [
  ['가짜 모델 포트에 다른 서버가 응답하면', {busyPort: true}],
  ['PostgreSQL 컨테이너가 종료되면', {pg: 'stopped'}],
  ['PostgreSQL 준비 제한 시간을 넘기면', {pg: 'waiting'}],
]) {
  test(label + ' 백엔드 시작 전에 중단한다', async t => {
    const {status, calls} = await run(t, options);
    assert.notEqual(status, 0);
    assert.doesNotMatch(calls, /run .*--read-only/);
  });
}

test('k6는 두 종류의 채팅 503을 HTTP 실패로 세고 자리 부족과 연결 장애를 구분한다', async t => {
  const root = await mkdtemp(join(tmpdir(), 'janovel-http-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await cp(new URL('.', import.meta.url), join(root, 'loadtest'), {recursive: true});
  const codes = ['AI_BUSY', 'WRITING_CHAT_UNAVAILABLE'];
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/chat')) {
      res.statusCode = 503;
      res.end(JSON.stringify({code: codes.shift()}));
    } else {
      res.end(JSON.stringify({revision: 2, versions: [{id: 1, draft: {revision: 1, body: ''}}]}));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await writeFile(join(root, 'test.js'), `
import writer from './loadtest/janovel.js';
export {handleSummary} from './loadtest/janovel.js';
export const options = {vus: 2, iterations: 2};
export default function () {
  writer({users: [{accessToken: 'test', questionId: 2, versionId: 1}]});
}`);
  await promisify(execFile)('k6', ['run', '--quiet', '--no-usage-report', '--address=', '-e', 'AI_EVERY_SEC=1',
    '-e', 'BASE_URL=http://127.0.0.1:' + server.address().port, '-e', 'SUMMARY_FILE=summary.json', 'test.js'],
    {cwd: root, timeout: 30000});
  const {metrics} = JSON.parse(await readFile(join(root, 'summary.json'), 'utf8'));
  assert.equal(metrics.http_req_failed.values.passes, 2);
  assert.equal(metrics.ai_busy.values.count, 1);
  assert.equal(metrics.ai_other_error.values.count, 1);
});
