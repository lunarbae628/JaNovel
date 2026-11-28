import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/seed.js';
import {STORE_KEY, storeFromOtherTab} from '../src/storage.js';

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
