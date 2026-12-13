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

test('비로그인 첫 방문은 소개 화면에서 시작하고 로그인한 사용자는 지원 현황으로 간다', () => {
  assert.equal(rootView({path:'/', user:null}), 'landing');
  assert.equal(rootView({path:'/', user:{id:1}}), 'app');
  assert.equal(rootView({path:'/applications', user:null}), 'login');
  assert.equal(rootView({path:'/connect', user:null}), 'login');
});

test('서버가 꺼져도 공개 화면은 읽을 수 있고 개인 화면은 요청 실패를 알린다', () => {
  const error = new Error('offline');
  assert.equal(rootView({path:'/', error}), 'landing');
  assert.equal(rootView({path:'/signup', error}), 'login');
  assert.equal(rootView({path:'/login', error}), 'login');
  assert.equal(rootView({path:'/write/1', error}), 'unreachable');
});
