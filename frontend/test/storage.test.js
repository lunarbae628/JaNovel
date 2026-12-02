import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/seed.js';
import {forgetPreviewKeys, loadStore, saveStore, STORE_KEY, storeFromOtherTab, workspaceKey} from '../src/storage.js';

test('다른 탭이 저장한 작업공간을 받아 와 이 탭이 오래된 값으로 덮어쓰지 않게 한다', () => {
  const store = seedStore();
  store.applications[0].questions[0].branches[0].draft.text = '다른 탭에서 쓴 글';
  const received = storeFromOtherTab({key: STORE_KEY, newValue: JSON.stringify(store)});
  assert.equal(received.applications[0].questions[0].branches[0].draft.text, '다른 탭에서 쓴 글');
});

test('다른 저장 키, 지운 값, 깨진 값은 받아 오지 않는다', () => {
  const valid = JSON.stringify(seedStore());
  assert.equal(storeFromOtherTab({key: 'another-key', newValue: valid}), null);
  assert.equal(storeFromOtherTab({key: STORE_KEY, newValue: null}), null);
  assert.equal(storeFromOtherTab({key: STORE_KEY, newValue: '{'}), null);
  assert.equal(storeFromOtherTab({key: STORE_KEY, newValue: JSON.stringify({version: 1, applications: [{}]})}), null);
});

test('둘러보기와 계정마다 다른 작업공간에 저장하고 해당 키의 탭 변경만 받는다', () => {
  const first = workspaceKey('88888888-8888-4888-8888-888888888888');
  const second = workspaceKey('99999999-9999-4999-9999-999999999999');
  assert.equal(workspaceKey(null), STORE_KEY);
  assert.equal(first, 'janovel.frontend.v1.account.88888888-8888-4888-8888-888888888888');
  assert.notEqual(first, second);

  const valid = JSON.stringify(seedStore());
  assert.equal(storeFromOtherTab({key: first, newValue: valid}, second), null);
  assert.ok(storeFromOtherTab({key: first, newValue: valid}, first));
});

test('둘러보기는 예전 서버 자료를 예시로 바꾸고 로그인 계정은 빈 작업공간에서 시작한다', () => {
  const saved = seedStore();
  saved.applications[0].server = {id: 1, version: 0, questions: {}};
  const storage = memoryStorage([[STORE_KEY, JSON.stringify(saved)], ['janovel.frontend.v1.user.7', JSON.stringify(saved)]]);
  const guest = loadStore(STORE_KEY, {storage});
  assert.ok(guest.applications.length);
  assert.ok(guest.applications.every(application => application.example && !application.server));
  assert.equal(storeFromOtherTab({key: STORE_KEY, newValue: JSON.stringify(saved)}, STORE_KEY), null);

  const created = loadStore(workspaceKey('88888888-8888-4888-8888-888888888888'), {userName: '김지원', storage});
  assert.deepEqual(created.applications, []);
  assert.equal(created.profile.name, '김지원');
});

test('일반 둘러보기 작업공간을 보존하고 옛 접근 키만 지운다', () => {
  const storage = memoryStorage([
    ['janovel.essay-template.access.first', 'old'],
    ['janovel.essay-template.access.second', 'old'],
    ['janovel.other', 'retained'],
  ]);
  const store = seedStore();
  store.applications[0].questions[0].branches[0].draft.text = '둘러보기에서 쓴 글';
  saveStore(STORE_KEY, store, storage);
  forgetPreviewKeys(storage);
  assert.equal(loadStore(STORE_KEY, {storage}).applications[0].questions[0].branches[0].draft.text, '둘러보기에서 쓴 글');
  assert.deepEqual([storage.key(0), storage.key(1)], ['janovel.other', STORE_KEY]);
});

function memoryStorage(entries) {
  const items = new Map(entries);
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index],
    getItem: key => items.get(key),
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
}
