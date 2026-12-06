import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dashboardRows, dashboardStages} from '../src/application-dashboard.js';

const today = '2026-12-06';
const applications = [
  {id: 5, company: '한빛', role: '플랫폼', deadline: '', status: '관심', serverStatus: 'interested', stages: []},
  {id: 4, company: '누리', role: '서버', deadline: '2026-12-02', status: '코딩 테스트', serverStatus: 'in_progress', stages: ['코딩 테스트']},
  {id: 3, company: '다온', role: '서버', deadline: '2026-12-08', status: '코딩 테스트', serverStatus: 'in_progress', stages: ['코딩 테스트']},
  {id: 2, company: '가람', role: '서버', deadline: today, status: '작성 중', serverStatus: 'writing', stages: ['과제']},
  {id: 1, company: '라온', role: '플랫폼', deadline: '2026-12-04', status: '결과 미지정', serverStatus: 'closed', stages: []},
];
test('임박순은 오늘과 앞으로의 마감, 최근에 지난 마감, 미정 순서로 나열한다', () => {
  const rows = dashboardRows(applications, {today, sort: 'deadline'});
  assert.deepEqual(rows.map(row => row.id), [2, 3, 1, 4, 5]);
  assert.equal(applications[0].id, 5);
});
test('진행 중인 사용자 정의 전형에서 직무 검색과 정렬을 함께 적용한다', () => {
  const options = {today, group: 'active', status: '코딩 테스트', search: ' 서버 '};
  const rows = sort => dashboardRows(applications, {...options, sort}).map(row => row.company);
  assert.deepEqual(rows('newest'), ['누리', '다온']);
  assert.deepEqual(rows('deadline'), ['다온', '누리']);
  assert.deepEqual(rows('company'), ['누리', '다온']);
});
test('사용자 정의 전형과 비어 있는 결과 열, 결과 미지정을 각 보드 묶음에 포함한다', () => {
  const groups = dashboardStages(applications, [{name: '지원 철회'}]);
  assert.deepEqual(groups.active, ['작성 중', '코딩 테스트', '과제']);
  assert.deepEqual(groups.closed, ['지원 철회', '결과 미지정']);
});
