import assert from 'node:assert/strict';
import test from 'node:test';
import {createSaveQueue} from '../src/save-queue.js';

test('보내는 중에 들어온 저장은 마지막 값만 앞 저장이 끝난 뒤 보낸다', async () => {
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const queue = createSaveQueue(value => {
    calls.push(value);
    if (value !== '첫 글') return Promise.resolve({version: 2});
    started.resolve();
    return first.promise;
  });

  const saving = queue.push('첫 글');
  await started.promise;
  queue.push('두 번째 글');
  queue.push('세 번째 글');
  queue.push('마지막 글');
  assert.deepEqual(calls, ['첫 글']);

  first.resolve({version: 1});
  await saving;
  assert.deepEqual(calls, ['첫 글', '마지막 글']);
});

test('앞 저장의 새 버전으로 다음 저장을 보낸다', async () => {
  const calls = [];
  const queue = createSaveQueue(async (value, version) => {
    calls.push([value, version]);
    return {version: 7};
  });

  queue.push('첫 글');
  await queue.push('다음 글');
  assert.deepEqual(calls, [['첫 글', undefined], ['다음 글', 7]]);
});

test('저장이 실패하면 값을 남겨 두고 flush가 다시 보낸다', async () => {
  const calls = [];
  const failure = new Error('저장에 실패했다');
  const queue = createSaveQueue(async (value, version) => {
    calls.push([value, version]);
    if (calls.length === 2) throw failure;
    return {version: 11};
  });

  await queue.push('첫 글');
  await assert.rejects(queue.push('다음 글'), failure);
  assert.equal(queue.pending(), true);
  await queue.flush();
  assert.deepEqual(calls, [['첫 글', undefined], ['다음 글', 11], ['다음 글', 11]]);
  assert.equal(queue.pending(), false);
});

test('저장이 실패하는 동안 새 글을 입력했으면 다음 시도에서 새 글을 보낸다', async () => {
  const first = Promise.withResolvers();
  const calls = [];
  const queue = createSaveQueue(async value => {
    calls.push(value);
    if (value === '첫 글') return first.promise;
    return {version: 1};
  });

  const saving = queue.push('첫 글');
  queue.push('새 글');
  first.reject(new Error('서버 연결이 끊겼다'));
  await assert.rejects(saving);
  await queue.flush();
  assert.deepEqual(calls, ['첫 글', '새 글']);
});

test('flush는 남은 저장이 모두 끝나면 끝난다', async () => {
  const first = Promise.withResolvers();
  const last = Promise.withResolvers();
  const lastStarted = Promise.withResolvers();
  const queue = createSaveQueue(value => {
    if (value === '첫 글') return first.promise;
    lastStarted.resolve();
    return last.promise;
  });

  queue.push('첫 글');
  queue.push('마지막 글');
  let finished = false;
  const flushed = queue.flush().then(() => { finished = true; });
  first.resolve({version: 1});
  await lastStarted.promise;
  assert.equal(finished, false);
  assert.equal(queue.pending(), true);

  last.resolve({version: 2});
  await flushed;
  assert.equal(queue.pending(), false);
});

test('처음 읽은 버전부터 보내고 충돌 후에는 다시 불러오기 전까지 저장하지 않는다', async () => {
  const calls = [];
  const conflict = Object.assign(new Error('충돌'), {status:409});
  const queue = createSaveQueue(async (value, version) => {
    calls.push([value,version]);
    if (value === '충돌 글') throw conflict;
    return {version:version + 1};
  }, {version:4});
  await queue.push('A'); await queue.push('B');
  assert.deepEqual(calls, [['A',4],['B',5]]);
  await assert.rejects(queue.push('충돌 글'), conflict);
  await assert.rejects(queue.push('새 입력'), conflict);
  assert.equal(calls.length,3);
  queue.reset(7); await queue.push('다시 작성');
  assert.deepEqual(calls.at(-1), ['다시 작성',7]);
});

test('다음 요청에 쓸 버전을 조회하고 스냅샷 응답 번호로 교체한다', async () => {
  const queue = createSaveQueue(async (_value, version) => ({version: version + 1}), {version: 4});
  assert.equal(queue.version(), 4);
  await queue.push('글');
  assert.equal(queue.version(), 5);
  queue.reset(7);
  assert.equal(queue.version(), 7);
});
