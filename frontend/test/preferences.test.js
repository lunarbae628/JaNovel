import test from 'node:test';
import assert from 'node:assert/strict';
import {readPreferences, writePreferences} from '../src/preferences.js';

function storage() {
  const items = new Map();
  return {getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value)};
}

test('패널 너비와 최근 작성은 계정별로 저장한다', () => {
  const saved = storage();
  writePreferences(saved, 'first', {leftWidth: 300, rightWidth: 400, recentApplications: [17]});
  writePreferences(saved, 'second', {leftWidth: 350, rightWidth: 300, recentApplications: [5]});
  assert.deepEqual(JSON.parse(saved.getItem('janovel.preferences.first')),
    {leftWidth: 300, rightWidth: 400, recentApplications: [17], sidebarCollapsed: false});
  assert.deepEqual(readPreferences(saved, 'second'), {leftWidth: 350, rightWidth: 300, recentApplications: [5], sidebarCollapsed: false});
});

test('넓힌 AI 채팅을 계정별로 다시 열고 지원 범위를 벗어난 너비는 초기화한다', () => {
  const saved = storage();
  writePreferences(saved,'first',{rightWidth:900});
  writePreferences(saved,'second',{rightWidth:901});
  assert.equal(readPreferences(saved,'first').rightWidth,900);
  assert.equal(readPreferences(saved,'second').rightWidth,320);
});

test('손상된 환경 설정이나 저장소 접근 오류가 있으면 기본 너비로 읽는다', () => {
  const saved = storage();
  saved.setItem('janovel.preferences.first', '[invalid');
  assert.deepEqual(readPreferences(saved, 'first'), {leftWidth: 240, rightWidth: 320, recentApplications: [], sidebarCollapsed: false});
  saved.setItem('janovel.preferences.first', '{"leftWidth":"300","rightWidth":-1,"recentApplications":42}');
  assert.deepEqual(readPreferences(saved, 'first'), {leftWidth: 240, rightWidth: 320, recentApplications: [], sidebarCollapsed: false});
  const blocked = {getItem() {throw new Error('저장소에 접근할 수 없어요.');}};
  assert.deepEqual(readPreferences(blocked, 'first'), {leftWidth: 240, rightWidth: 320, recentApplications: [], sidebarCollapsed: false});
});

test('최근 작성은 번호가 있는 서로 다른 지원 건 두 개까지만 보관한다', () => {
  const saved = storage();
  writePreferences(saved, 'first', {leftWidth: 240, rightWidth: 320, recentApplications: [3, 3, '2', 5, 8]});
  assert.deepEqual(readPreferences(saved, 'first').recentApplications, [3, 5]);
});

test('사이드바 접기 설정은 계정별로 복원하고 기존 설정과 잘못된 값은 펼쳐서 연다', () => {
  const saved = storage();
  writePreferences(saved, 'first', {sidebarCollapsed: true});
  assert.equal(readPreferences(saved, 'first').sidebarCollapsed, true);
  assert.equal(readPreferences(saved, 'second').sidebarCollapsed, false);
  for (const value of [{leftWidth: 300}, {sidebarCollapsed: 'true'}]) {
    saved.setItem('janovel.preferences.first', JSON.stringify(value));
    assert.equal(readPreferences(saved, 'first').sidebarCollapsed, false);
  }
});

test('보드 직접 순서와 사용 여부는 계정별로 저장한다', () => {
  const saved = storage();
  writePreferences(saved, 'first', {boardOrder: [5, 2, 5, -1, '3'], boardManual: true});
  assert.deepEqual(readPreferences(saved, 'first').boardOrder, [5, 2]);
  assert.equal(readPreferences(saved, 'first').boardManual, true);
  assert.equal(readPreferences(saved, 'second').boardOrder, undefined);
  writePreferences(saved, 'first', {...readPreferences(saved, 'first'), boardManual: false});
  assert.equal(readPreferences(saved, 'first').boardManual, false);
});
