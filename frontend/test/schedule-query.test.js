import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scheduleApi, scheduleBody, eventBody, scheduleFromView, eventFromView, visibleSchedule, createScheduleWriter} from '../src/schedule-query.js';

const item = {id:'s1', kind:'task', title:'운동', start:'2026-12-10', end:'2026-12-10', time:'09:00', endTime:'10:00', color:'green', note:'매일', repeat:true, repeatUntil:'2026-12-20', completed:['2026-12-10'], skipped:['2026-12-11']};
function server() {
  const calls = [], rows = new Map();
  return {calls, rows, send: async (method, path, body, version) => {
    calls.push({method, path, body, version});
    if (method === 'GET') return {body:[...rows.values()]};
    const clientId = decodeURIComponent(path.split('/').at(-1));
    const old = rows.get(clientId);
    if (version !== (old?.version ?? 0)) throw Object.assign(new Error('충돌'), {status:409});
    if (body?.title === '실패') throw new Error('실패');
    if (method === 'DELETE') {rows.delete(clientId); return {};}
    const next = {...body, clientId, version:version + 1}; rows.set(clientId, next);
    return {body:next};
  }};
}
test('일정은 목록 한 번으로 받고 반복 회차·시간·색·메모를 그대로 저장한다', async () => {
  const s = server(), api = scheduleApi(s.send);
  const saved = await api.save(item.id, scheduleBody(item), 0);
  assert.equal(saved.applicationId, null);
  assert.deepEqual(scheduleFromView(saved), item);
  assert.deepEqual(await api.list(), [saved]);
  assert.equal(s.calls.filter(c => c.method === 'GET').length, 1);
  await api.remove(item.id, 1); assert.equal(s.rows.size, 0);
});
test('날짜 미정 지원 건 일정은 숫자 서버 번호로 왕복하고 번호가 없으면 보내지 않는다', async () => {
  const s = server(), api = scheduleApi(s.send);
  const event = {id:'e1', title:'면접', type:'면접', date:'', time:'', note:''};
  await assert.rejects(api.save('e1', eventBody(event, undefined), 0));
  assert.equal(s.calls.length, 0);
  const saved = await api.save('e1', eventBody(event, 7), 0);
  assert.equal(saved.applicationId, 7); assert.deepEqual(eventFromView(saved), event);
  assert.equal(visibleSchedule([saved], []).length, 0);
  assert.equal(visibleSchedule([saved], [{server:{id:7}}]).length, 1);
});
test('같은 일정 체크를 순서대로 보내고 실패한 일정만 되돌린다', async () => {
  const s = server(), api = scheduleApi(s.send);
  const a = await api.save('s1', scheduleBody(item), 0);
  const b = await api.save('s2', {...scheduleBody(item), title:'다른 일정'}, 0);
  let rows = [a,b];
  const writer = createScheduleWriter(api, {read:() => rows, update:fn => {rows = fn(rows);}});
  await Promise.all([writer.change('s1', row => ({...row, completedDates:['2026-12-10','2026-12-12']})), writer.change('s1', row => ({...row, completedDates:[...row.completedDates,'2026-12-13']}))]);
  assert.deepEqual(s.calls.filter(c => c.path.endsWith('s1')).map(c => c.version), [0,1,2]);
  await Promise.all([assert.rejects(writer.change('s1', row => ({...row, title:'실패'}))), writer.change('s2', row => ({...row, completedDates:['2026-12-12']}))]);
  assert.equal(rows.find(row => row.clientId === 's1').title, '운동');
  assert.deepEqual(rows.find(row => row.clientId === 's2').completedDates, ['2026-12-12']);
});

test('서버 일정만 화면에 투영하고 브라우저 사본은 변경하지 않는다', async () => {
  const {scheduleStore} = await import('../src/schedule-query.js');
  const old = {scheduleItems:[item], applications:[{id:'local', server:{id:7}, events:[{id:'old'}], deadline:'2026-12-20'}]};
  const row = {clientId:'server', version:4, ...eventBody({title:'새 면접', type:'면접', date:'', time:''},7)};
  const projected = scheduleStore(old,[row]);
  assert.deepEqual(projected.scheduleItems,[]);
  assert.equal(projected.applications[0].events[0].id,'server');
  assert.equal(projected.applications[0].events[0].version,4);
  assert.equal(projected.applications[0].deadline,'2026-12-20');
  assert.equal(old.applications[0].events[0].id,'old');
});

test('서버 응답의 버전과 clientId는 저장 본문에 섞이지 않는다', async () => {
  const calls = [];
  const api = scheduleApi(async (...args) => {calls.push(args); return {body:{version:2}};});
  await api.save('s1', {...scheduleBody(item), clientId:'s1', version:1}, 1);
  assert.equal(calls[0][2].clientId, undefined);
  assert.equal(calls[0][2].version, undefined);
  assert.equal(calls[0][3], 1);
});

test('완료한 단일 체크리스트의 날짜를 옮겨도 완료 상태를 유지한다', async () => {
  const {moveScheduleItem}=await import('../src/schedule-query.js');
  const moved=moveScheduleItem({...item,repeat:false},{start:'2026-12-12',end:'2026-12-12'});
  assert.deepEqual(moved.completed,['2026-12-12']);
  assert.deepEqual(moveScheduleItem({...item,completed:[],repeat:false},{start:'2026-12-12',end:'2026-12-12'}).completed,[]);
  assert.deepEqual(moveScheduleItem(item,{start:'2026-12-12',end:'2026-12-12'}).completed,item.completed);
});
