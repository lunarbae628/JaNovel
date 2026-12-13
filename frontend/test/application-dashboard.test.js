import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {applyBoardOrder, dashboardRows, dashboardSchedule, dashboardStages, placeBoardCard} from '../src/application-dashboard.js';

const today = '2026-12-06';
const applications = [
  {id: 5, company: '한빛', role: '플랫폼', deadline: '', statusId: 9, statusGroup: 'not_started'},
  {id: 4, company: '누리', role: '서버', deadline: '2026-12-02', statusId: 13, statusGroup: 'in_progress'},
  {id: 3, company: '다온', role: '서버', deadline: '2026-12-08', statusId: 13, statusGroup: 'in_progress'},
  {id: 2, company: '가람', role: '서버', deadline: today, statusId: 11, statusGroup: 'in_progress'},
  {id: 1, company: '라온', role: '플랫폼', deadline: '2026-12-04', statusId: 25, statusGroup: 'done'},
];

async function dashboard(t) {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  const {Applications} = await vite.ssrLoadModule('/src/pages/Applications.jsx');
  t.mock.timers.enable({apis: ['Date'], now: new Date('2026-12-13T12:00:00').getTime()});
  globalThis.matchMedia = () => ({matches:false});
  t.after(() => {delete globalThis.matchMedia;});
  return (items, layout = 'list') => {
    const rows = items.map((item, index) => ({...applications[0], id:index + 1, events:[], deadlineTime:'', ...item}));
    const html = renderToStaticMarkup(createElement(Applications, {
      dashboard:{layout, group:'', filter:'', search:'', sort:'next'}, schedules:{},
      statuses:[{id:9, name:'지원 전', group:'not_started', color:'gray'}],
      view:{applications:rows, preferences:{}},
    }));
    return html.slice(html.indexOf(layout === 'list' ? '<table' : '<article')).replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ');
  };
}

test('목록과 보드에서 같은 지원 건에 추가한 가장 가까운 일정 한 건만 보여 준다', async t => {
  const render = await dashboard(t);
  const application = {deadline:'2026-12-13', deadlineTime:'23:59'};
  const events = [
    {id:'a', title:'오전 시험', type:'코딩테스트', date:'2026-12-13', time:'11:59'},
    {id:'b', title:'1차 면접', type:'면접', date:'2026-12-15', time:'10:00'},
    {id:'c', title:'과제 제출', type:'과제', date:'2026-12-13', time:'14:00'},
  ];
  for (const layout of ['list', 'board']) {
    const before = render([application], layout);
    assert.match(before, /12\.13 \(일\) 23:59/);
    assert.equal(before.match(/지원 마감/g)?.length, 1);
    const after = render([{...application, events}], layout);
    assert.match(after, /다음 일정/);
    assert.match(after, /12\.13 \(일\) 14:00/);
    assert.match(after, /과제 제출/);
    assert.doesNotMatch(after, /외 \d+건|오전 시험|1차 면접/);
    assert.match(after, /과제 제출 .*지원 마감 12\/13 23:59/);
  }
});

test('보드 카드에 마감이 없는 공고의 면접 일정도 표시한다', async t => {
  const render = await dashboard(t);
  const board = render([{events:[{id:'i', title:'실무 면접', type:'면접', date:'2026-12-14', time:'11:00'}]}], 'board');
  assert.match(board, /실무 면접/);
  assert.match(board, /12\.14 \(월\) 11:00/);
});

test('지난 지원 마감은 다음 일정 옆에 다시 표시하지 않는다', async t => {
  const render = await dashboard(t);
  const item = {deadline:'2026-12-13', deadlineTime:'11:59',
    events:[{id:'i', title:'기술 면접', date:'2026-12-15', time:'11:00'}]};
  for (const layout of ['list', 'board']) {
    const text = render([item], layout);
    assert.match(text, /기술 면접/);
    assert.doesNotMatch(text, /지원 마감|11:59/);
  }
});

test('목록과 보드는 예정된 일정이 없으면 날짜 없는 마감 종류와 마감 미입력을 구분한다', async t => {
  const render = await dashboard(t);
  for (const layout of ['list', 'board']) {
    for (const [kind, label] of [['rolling','수시채용'], ['until_filled','채용 시 마감'], ['always_open','상시채용']]) {
      const row = render([{serverDeadline:{kind}}], layout);
      assert.ok(row.includes(label), row);
      assert.doesNotMatch(row, /예정 없음/);
    }
    assert.match(render([{serverDeadline:null}], layout), /예정 없음/);
  }
});

test('기본 정렬은 다음 일정순이며 오늘 시각 미정은 오늘 시각 지정 뒤, 지난 일정과 날짜 미정만 있는 공고는 마지막에 둔다', async t => {
  const render = await dashboard(t);
  const items = [
    {company:'예정없는회사', deadline:'2026-12-12', events:[{id:'u', title:'미정 면접', date:'', time:''}]},
    {company:'내일회사', deadline:'2026-12-14'},
    {company:'종일회사', deadline:'2026-12-13'},
    {company:'면접회사', deadline:'2026-12-20', events:[{id:'i', title:'기술 면접', date:'2026-12-13', time:'13:00'}]},
    {company:'정오회사', deadline:'2026-12-13', deadlineTime:'12:00'},
  ];
  for (const layout of ['list', 'board']) {
    const text = render(items, layout);
    assert.deepEqual(text.match(/[가-힣]+회사/g), ['정오회사','면접회사','종일회사','내일회사','예정없는회사']);
    assert.doesNotMatch(text, /미정 면접|12\.12/);
    assert.match(text, /예정 없음/);
  }
});

test('진행 중인 사용자 정의 전형에서 직무 검색과 정렬을 함께 적용한다', () => {
  const {rows: scheduled} = dashboardSchedule(applications.map(row => ({...row, events:[]})), new Date(today + 'T12:00:00'));
  const options = {group: 'in_progress', status: '13', search: ' 서버 '};
  const rows = sort => dashboardRows(scheduled, {...options, sort}).map(row => row.company);
  assert.deepEqual(rows('newest'), ['누리', '다온']);
  assert.deepEqual(rows('next'), ['다온', '누리']);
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

test('다가오는 일정은 자정과 연도 경계에서도 달력 날짜를 기준으로 남은 날을 표시한다', async () => {
  const {untilEvent} = await import('../src/application-dashboard.js');
  assert.equal(untilEvent('2026-12-31','2026-12-31'),'오늘');
  assert.equal(untilEvent('2027-01-01','2026-12-31'),'D-1');
  assert.equal(untilEvent('2028-03-01','2028-02-28'),'D-2');
});

test('보드는 열에 적힌 지원 상태를 카드마다 반복하지 않는다', async t=>{
  const render = await dashboard(t);
  assert.doesNotMatch(render([{status:'지원 전'}],'board'), /지원 전/);
});
