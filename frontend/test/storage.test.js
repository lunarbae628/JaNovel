import test from 'node:test';
import assert from 'node:assert/strict';
import {forgetLegacyStorage} from '../src/storage.js';

test('옛 작업공간과 공통 자소서 접근 키, 첨부 저장소를 지우고 화면 설정과 복구용 사본은 남긴다', () => {
  const storage = memoryStorage([
    ['janovel.frontend.v1', '{"version":1}'],
    ['janovel.frontend.v1.account.88888888-8888-4888-8888-888888888888', '{"version":1}'],
    ['janovel.essay-template.access.first', 'old'],
    ['janovel.writing-draft.7.13', '{"body":"쓰던 글","revision":4}'],
    ['janovel.preferences.88888888-8888-4888-8888-888888888888', '{"leftWidth":300}'],
    ['janovel.other', 'retained'],
  ]);
  const deleted = [];

  forgetLegacyStorage(storage, {deleteDatabase: name => deleted.push(name)});

  assert.deepEqual(keys(storage), [
    'janovel.writing-draft.7.13',
    'janovel.preferences.88888888-8888-4888-8888-888888888888',
    'janovel.other',
  ]);
  assert.deepEqual(deleted, ['janovel-attachments']);
});

test('저장소를 쓸 수 없어도 로그인 확인을 막지 않는다', () => {
  const broken = {get length() { throw new Error('막힘'); }};
  assert.doesNotThrow(() => forgetLegacyStorage(broken, {deleteDatabase() { throw new Error('막힘'); }}));
  assert.doesNotThrow(() => forgetLegacyStorage(undefined, undefined));
});

function keys(storage) {
  return Array.from({length: storage.length}, (_, index) => storage.key(index));
}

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

test('저장소 자체에 접근이 거부되어도 정리와 로그인 확인을 이어간다', t => {
  for (const name of ['localStorage','indexedDB']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable:true, get() { throw new DOMException('차단','SecurityError'); }});
    t.after(() => previous ? Object.defineProperty(globalThis,name,previous) : delete globalThis[name]);
  }
  assert.doesNotThrow(() => forgetLegacyStorage());
});
