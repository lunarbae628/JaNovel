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
test('이미 저장된 지원 건 일정의 종류가 비어 있으면 기타로 열고 저장한다', () => {
  const event = eventFromView({clientId:'mcp-1', applicationId:4, type:null, title:'발표'});
  assert.equal(event.type, '기타');
  assert.equal(eventBody(event, 4).type, '기타');
});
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
  assert.equal(visibleSchedule([saved], [{id:7}]).length, 1);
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
  const old = {scheduleItems:[item], applications:[{id:7, events:[{id:'old'}], deadline:'2026-12-20'}]};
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

test('같은 일정의 이동·수정·삭제는 앞 응답 버전을 이어받아 순서대로 보낸다', async () => {
  const s=server(), api=scheduleApi(s.send); let rows=[await api.save('s1',scheduleBody(item),0)];
  const writer=createScheduleWriter(api,{read:()=>rows,update:fn=>{rows=fn(rows);}});
  await Promise.all([writer.save('s1',{...scheduleBody(item),startDate:'2026-12-12'},1),writer.save('s1',{...scheduleBody(item),startDate:'2026-12-13'},1),writer.remove('s1',1)]);
  assert.deepEqual(s.calls.map(c=>c.version),[0,1,2,3]); assert.equal(rows.length,0);
});
test('대체 일정 저장 실패 시 원래 반복 회차를 제외하지 않는다', async () => {
  const {replaceScheduleOccurrence}=await import('../src/schedule-query.js');
  const calls=[];
  await assert.rejects(replaceScheduleOccurrence(async value=>{calls.push(value);throw Error('업로드 실패');},item,'2026-12-12',{...item,id:'replacement',repeat:false}));
  assert.equal(calls.length,1); assert.equal(calls[0].id,'replacement'); assert.equal(calls[0].version,0);
  calls.length=0;
  await replaceScheduleOccurrence(async value=>{calls.push(value);return {...value,version:1};},item,'2026-12-12',{...item,id:'replacement'});
  assert.deepEqual(calls.map(v=>v.id),['replacement','s1']); assert.ok(calls[1].skipped.includes('2026-12-12'));
});

test('캐시가 다른 탭 버전으로 바뀌어도 열린 폼의 오래된 버전은 승격하지 않는다',async()=>{
  const s=server(),api=scheduleApi(s.send);await api.save('s1',scheduleBody(item),0);
  let rows=[await api.save('s1',{...scheduleBody(item),title:'다른 탭 제목'},1)];
  const writer=createScheduleWriter(api,{read:()=>rows,update:fn=>{rows=fn(rows);}});
  await assert.rejects(writer.save('s1',{...scheduleBody(item),note:'옛 폼'},1),{status:409});
  await assert.rejects(writer.remove('s1',1),{status:409});
  assert.equal(s.rows.get('s1').title,'다른 탭 제목');
});
