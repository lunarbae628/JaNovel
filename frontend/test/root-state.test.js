import assert from 'node:assert/strict';
import test from 'node:test';
import {rootView} from '../src/root-state.js';

test('계정이 있으면 앱을 보인다', () => {
  assert.equal(rootView({loading: false, user: {id: 1}}), 'app');
});

test('로그인하지 않았으면 로그인 화면을 보인다', () => {
  assert.equal(rootView({loading: false, user: null}), 'login');
});

test('로그인 확인이 네트워크 오류면 서버 연결 오류를 보인다', () => {
  assert.equal(rootView({loading: false, user: null, error: new TypeError('Failed to fetch')}), 'unreachable');
});

test('확인 중이면 불러오는 중을 보인다', () => {
  assert.equal(rootView({loading: true, user: null}), 'loading');
});
