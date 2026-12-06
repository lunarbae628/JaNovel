import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyBoardOrder, dashboardRows, dashboardStages, placeBoardCard} from '../src/application-dashboard.js';

const today = '2026-12-06';
const applications = [
  {id: 5, company: '한빛', role: '플랫폼', deadline: '', statusId: 9, statusGroup: 'not_started'},
  {id: 4, company: '누리', role: '서버', deadline: '2026-12-02', statusId: 13, statusGroup: 'in_progress'},
  {id: 3, company: '다온', role: '서버', deadline: '2026-12-08', statusId: 13, statusGroup: 'in_progress'},
  {id: 2, company: '가람', role: '서버', deadline: today, statusId: 11, statusGroup: 'in_progress'},
  {id: 1, company: '라온', role: '플랫폼', deadline: '2026-12-04', statusId: 25, statusGroup: 'done'},
];
test('임박순은 오늘과 앞으로의 마감, 최근에 지난 마감, 미정 순서로 나열한다', () => {
  const rows = dashboardRows(applications, {today, sort: 'deadline'});
  assert.deepEqual(rows.map(row => row.id), [2, 3, 1, 4, 5]);
  assert.equal(applications[0].id, 5);
});
test('진행 중인 사용자 정의 전형에서 직무 검색과 정렬을 함께 적용한다', () => {
  const options = {today, group: 'in_progress', status: '13', search: ' 서버 '};
  const rows = sort => dashboardRows(applications, {...options, sort}).map(row => row.company);
  assert.deepEqual(rows('newest'), ['누리', '다온']);
  assert.deepEqual(rows('deadline'), ['다온', '누리']);
  assert.deepEqual(rows('company'), ['누리', '다온']);
});
test('보드 칸은 빈 상태까지 서버 순서를 유지하고 상태 번호와 묶음으로 좁힌다', () => {
  const statuses = [
    {id: 23, name: '면접', group: 'in_progress'}, {id: 13, name: '코딩', group: 'in_progress'},
    {id: 30, name: '종료', group: 'done'},
  ];
  const ids = (group, status) => dashboardStages(statuses, group, status).map(item => item.id);
  assert.deepEqual(ids('', ''), [23, 13, 30]);
  assert.deepEqual(ids('in_progress', ''), [23, 13]);
  assert.deepEqual(ids('', '13'), [13]);
});

test('보드에서 숨겨진 카드를 포함해 다른 카드의 상대 순서를 보존한다', () => {
  const order = placeBoardCard(applications, 4, 3, true);
  assert.deepEqual(order, [5, 3, 4, 2, 1]);
  const restored = applyBoardOrder([...applications, {id: 6}], order);
  assert.deepEqual(restored.filter(row => row.statusId === 13).map(row => row.id), [3, 4]);
  assert.equal(restored.at(-1).id, 6);
  assert.deepEqual(placeBoardCard(restored, 5, undefined, true), [3, 4, 2, 1, 6, 5]);
});
