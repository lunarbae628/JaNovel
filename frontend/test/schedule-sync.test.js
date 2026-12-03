import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication} from '../src/seed.js';
import {validateStore} from '../src/model.js';
import {eventBody, eventFromView, keepNewerScheduleSync, mergeServerSchedule, pushSchedule, scheduleBody, scheduleEntries, scheduleFromView, schedulePushes, setScheduleRecord,
  takeServerSchedule} from '../src/schedule-sync.js';

const personal = (extra = {}) => ({id: 's1', kind: 'task', title: '운동', start: '2026-12-01', end: '2026-12-01', time: '', color: 'blue', note: '',
  repeat: true, repeatUntil: '', completed: ['2026-12-02'], skipped: ['2026-12-03'], ...extra});
const appWith = (events, server = {id: 7, version: 0}, extra = {}) => ({...createApplication({company: 'A', role: 'B'}), events, server: {...server}, ...extra});
const view = (extra = {}) => ({clientId: 'x', version: 1, applicationId: null, kind: 'event', type: null, title: 't', startDate: '2026-12-01', endDate: '2026-12-01',
  startTime: null, endTime: null, color: 'default', note: '', repeat: 'none', repeatUntil: null, completedDates: [], skippedDates: [], ...extra});
const storeOf = (scheduleItems, applications = [], scheduleSync) => ({version: 1, applications, scheduleItems, ...(scheduleSync && {scheduleSync})});

test('매일 반복 체크리스트를 서버 칸으로 바꾸고 되돌려도 같다', () => {
  const item = personal();
  const body = scheduleBody(item);
  assert.equal(body.repeat, 'daily');
  assert.deepEqual(body.completedDates, ['2026-12-02']);
  assert.deepEqual(body.skippedDates, ['2026-12-03']);
  assert.equal(body.applicationId, null);
  assert.deepEqual(scheduleFromView({...body, clientId: 's1', version: 0}), item);
  const weekly = personal({repeat: 'weekly', repeatUntil: '2026-12-31', time: '09:00', endTime: '10:00', note: '메모'});
  assert.deepEqual(scheduleFromView({...scheduleBody(weekly), clientId: 's1', version: 0, startTime: '09:00:00', endTime: '10:00:00'}), weekly);
  const once = personal({repeat: false});
  assert.equal(scheduleBody(once).repeat, 'none');
  assert.deepEqual(scheduleFromView({...scheduleBody(once), clientId: 's1', version: 0}), once);
});

test('날짜 없는 면접 일정은 startDate가 null이다', () => {
  const event = {id: 'e1', title: '면접', type: '면접', date: '', time: '', note: ''};
  const body = eventBody(event, 7);
  assert.equal(body.startDate, null);
  assert.equal(body.endDate, null);
  assert.equal(body.applicationId, 7);
  assert.deepEqual(eventFromView({...body, clientId: 'e1', version: 0}), event);
});

test('지원 건 일정이 왕복해도 같다', () => {
  for (const event of [
    {id: 'e1', title: '면접', type: '면접', date: '2026-12-05', time: '14:00', note: '메모'},
    {id: 'e2', title: '과제', type: '과제', date: '2026-12-05', time: '09:00', note: '', endDate: '2026-12-07', endTime: '18:00', color: 'green'},
  ]) assert.deepEqual(eventFromView({...eventBody(event, 7), clientId: event.id, version: 0}), event);
});

test('서버 id가 없는 지원 건의 일정은 보내지 않는다', () => {
  const event = {id: 'e1', title: '면접', type: '면접', date: '', time: '', note: ''};
  const store = storeOf([], [appWith([event], undefined)].map(({server, ...rest}) => rest));
  assert.equal(scheduleEntries(store).size, 0);
  assert.deepEqual(schedulePushes(store), {puts: [], deletes: []});
});

test('예시 지원 건의 일정은 보내지 않는다', () => {
  const event = {id: 'e1', title: '면접', type: '면접', date: '', time: '', note: ''};
  const store = storeOf([], [appWith([event], {id: 7, version: 0}, {example: true})]);
  assert.equal(scheduleEntries(store).size, 0);
});

test('고친 일정만 보낸다', () => {
  const a = personal(), b = personal({id: 's2', title: '다른'});
  const sync = {items: {s1: {version: 2, synced: scheduleBody(a)}, s2: {version: 3, synced: scheduleBody({...b, title: '옛'})}}};
  const {puts, deletes} = schedulePushes(storeOf([a, b], [], sync));
  assert.deepEqual(puts.map(put => [put.clientId, put.version]), [['s2', 3]]);
  assert.deepEqual(deletes, []);
  const fresh = schedulePushes(storeOf([personal({id: 's3'})]));
  assert.equal(fresh.puts[0].version, null);
  assert.deepEqual(schedulePushes(storeOf([a, b], [], sync), new Set(['s2'])).puts, []);
});

test('지운 일정은 deletes에 들어간다', () => {
  const a = personal();
  const sync = {items: {s1: {version: 2, synced: scheduleBody(a)}}};
  assert.deepEqual(schedulePushes(storeOf([], [], sync)), {puts: [], deletes: ['s1']});
});

test('서버에만 있는 지원 건 일정은 그 지원 건의 events에 들어간다', () => {
  const app = appWith([]);
  const other = appWith([], {id: 9, version: 0});
  const {store, conflicts} = mergeServerSchedule(storeOf([], [other, app]), [
    view({clientId: 'e1', applicationId: 7, type: '면접', title: '면접', startDate: null, endDate: null}),
    view({clientId: 'e2', applicationId: 99, type: '면접'}),
    view({clientId: 'p1', kind: 'task', title: '개인'}),
  ]);
  assert.deepEqual(conflicts, []);
  assert.equal(store.applications.find(a => a.server.id === 7).events[0].id, 'e1');
  assert.equal(store.applications.find(a => a.server.id === 9).events.length, 0);
  assert.deepEqual(store.scheduleItems.map(item => item.id), ['p1']);
  assert.deepEqual(Object.keys(store.scheduleSync.items).sort(), ['e1', 'p1']);
});

test('서버만 바뀐 일정은 서버 값으로 덮고 같은 버전은 그대로 둔다', () => {
  const a = personal({repeat: false});
  const sync = {items: {s1: {version: 1, synced: scheduleBody(a)}}};
  const base = storeOf([a], [], sync);
  const sameVersion = mergeServerSchedule(base, [{...view({clientId: 's1', kind: 'task', title: '다름'}), version: 1}]);
  assert.equal(sameVersion.store.scheduleItems[0].title, '운동');
  const newer = mergeServerSchedule(base, [view({clientId: 's1', kind: 'task', title: '서버 제목', version: 2, color: 'blue'})]);
  assert.equal(newer.store.scheduleItems[0].title, '서버 제목');
  assert.equal(newer.store.scheduleSync.items.s1.version, 2);
  assert.deepEqual(newer.conflicts, []);
});

test('이 브라우저가 이미 받은 버전보다 오래된 서버 일정은 받지 않는다', () => {
  const a = personal({repeat: false});
  const sync = {items: {s1: {version: 3, synced: scheduleBody(a)}}};
  const stale = mergeServerSchedule(storeOf([a], [], sync), [view({clientId: 's1', kind: 'task', title: '옛 제목', version: 2, color: 'blue'})]);
  assert.equal(stale.store.scheduleItems[0].title, '운동');
  assert.equal(stale.store.scheduleSync.items.s1.version, 3);
  assert.deepEqual(stale.conflicts, []);
  const edited = mergeServerSchedule(storeOf([{...a, title: '내가 고침'}], [], sync), [view({clientId: 's1', kind: 'task', title: '옛 제목', version: 2})]);
  assert.equal(edited.store.scheduleItems[0].title, '내가 고침');
  assert.deepEqual(edited.conflicts, []);
  // 브라우저에서 지운 일정의 오래된 서버 값도 충돌로 돌리지 않는다. 다음 push가 서버에서 지운다.
  const deleted = mergeServerSchedule(storeOf([], [], sync), [view({clientId: 's1', kind: 'task', version: 2})]);
  assert.deepEqual(deleted.conflicts, []);
  assert.deepEqual(deleted.store.scheduleItems, []);
  assert.equal(deleted.store.scheduleSync.items.s1.version, 3);
});

test('브라우저와 서버가 함께 바뀐 일정은 충돌로 돌린다', () => {
  const a = personal({repeat: false});
  const sync = {items: {s1: {version: 1, synced: scheduleBody(a)}}};
  const edited = {...a, title: '내가 고침'};
  const {store, conflicts} = mergeServerSchedule(storeOf([edited], [], sync), [view({clientId: 's1', kind: 'task', title: '서버 제목', version: 2})]);
  assert.deepEqual(conflicts, ['s1']);
  assert.equal(store.scheduleItems[0].title, '내가 고침');
  assert.equal(store.scheduleSync.items.s1.version, 1);
});

test('서버에서 지워졌고 브라우저에서 안 고친 일정은 브라우저에서도 지운다', () => {
  const a = personal(), b = personal({id: 's2'});
  const event = {id: 'e1', title: '면접', type: '면접', date: '', time: '', note: ''};
  const app = appWith([event]);
  const sync = {items: {s1: {version: 1, synced: scheduleBody(a)}, s2: {version: 1, synced: scheduleBody({...b, title: '옛'})},
    e1: {version: 1, synced: eventBody(event, 7)}}};
  const {store} = mergeServerSchedule(storeOf([a, b], [app], sync), []);
  assert.deepEqual(store.scheduleItems.map(item => item.id), ['s2']);
  assert.equal(store.applications[0].events.length, 0);
  assert.deepEqual(Object.keys(store.scheduleSync.items), []);
});

test('validateStore가 scheduleSync를 받는다', () => {
  const base = {version: 1, applications: []};
  assert.doesNotThrow(() => validateStore({...base, scheduleSync: {items: {s1: {version: 0, synced: {}}}}}));
  assert.throws(() => validateStore({...base, scheduleSync: {items: {s1: {version: 'x', synced: {}}}}}));
  assert.throws(() => validateStore({...base, scheduleSync: {items: {s1: {version: 0}}}}));
  assert.throws(() => validateStore({...base, scheduleSync: []}));
});

// /api/schedule-items를 흉내 낸다. 버전이 다르면 409, 지원 건 번호가 404면 404를 던진다.
function scheduleServer(rows = {}) {
  const saved = new Map(Object.entries(rows));
  const calls = [];
  const send = async (method, path, body, version) => {
    calls.push({method, path, body, version});
    const id = decodeURIComponent(path.split('/').at(-1));
    if (method === 'DELETE') { saved.delete(id); return {body: null, version: null}; }
    if (body.applicationId === 404) throw Object.assign(new Error('없음'), {status: 404});
    if (body.title === '서버 오류') throw Object.assign(new Error('오류'), {status: 500});
    if (body.title === '잘못됨') throw Object.assign(new Error('제목이 너무 길어요'), {status: 400});
    const row = saved.get(id);
    if (row && version != null && version !== row.version) throw Object.assign(new Error('충돌'), {status: 409, code: 'SCHEDULE_CONFLICT'});
    const next = {...body, clientId: id, version: (row?.version ?? 0) + 1};
    saved.set(id, next);
    return {body: next, version: next.version};
  };
  return {saved, calls, send};
}

async function pushInto(store, send, options = {}) {
  let current = store;
  const conflicts = [];
  const error = await pushSchedule(store, send, {...options,
    onRecord: (id, record) => { current = setScheduleRecord(current, id, record); },
    onConflict: id => conflicts.push(id)});
  return {store: current, conflicts, error};
}

test('일정을 보내면 응답 버전을 기록하고 지운 일정은 기록에서 뺀다', async () => {
  const fresh = personal(), changed = personal({id: 's2', title: '고친 제목'});
  const sync = {items: {s2: {version: 2, synced: scheduleBody({...changed, title: '옛'})}, s3: {version: 1, synced: scheduleBody(personal({id: 's3'}))}}};
  const server = scheduleServer({s2: {version: 2}, s3: {version: 1}});
  const {store, conflicts, error} = await pushInto(storeOf([fresh, changed], [], sync), server.send);
  assert.deepEqual(server.calls.map(call => [call.method, call.path, call.version ?? null]), [
    ['DELETE', '/api/schedule-items/s3', null], ['PUT', '/api/schedule-items/s1', null], ['PUT', '/api/schedule-items/s2', 2]]);
  assert.deepEqual(conflicts, []);
  assert.equal(error, '');
  assert.deepEqual(Object.keys(store.scheduleSync.items).sort(), ['s1', 's2']);
  assert.equal(store.scheduleSync.items.s1.version, 1);
  assert.equal(store.scheduleSync.items.s2.version, 3);
  assert.deepEqual(schedulePushes(store), {puts: [], deletes: []});
  assert.doesNotThrow(() => validateStore(store));
});

test('일정 보내기에서 409는 충돌로 알리고 404는 건너뛰며 실패한 내용은 바뀔 때까지 다시 보내지 않는다', async () => {
  const edited = personal({title: '내가 고침'});
  const event = {id: 'e1', title: '면접', type: '면접', date: '', time: '', note: ''};
  const sync = {items: {s1: {version: 2, synced: scheduleBody(personal())}}};
  const server = scheduleServer({s1: {version: 5}});
  const failed = new Map();
  const base = storeOf([edited, personal({id: 's2', title: '잘못됨'})], [appWith([event], {id: 404, version: 0})], sync);
  const first = await pushInto(base, server.send, {failed});
  assert.deepEqual(first.conflicts, ['s1']);
  assert.equal(first.store.scheduleSync.items.s1.version, 2);
  assert.equal(first.store.scheduleSync.items.e1, undefined);
  assert.match(first.error, /제목이 너무 길어요/);
  server.calls.length = 0;
  const second = await pushInto(first.store, server.send, {failed, conflicts: new Set(first.conflicts)});
  assert.deepEqual(server.calls, []);
  assert.match(second.error, /제목이 너무 길어요/);
  await assert.rejects(pushInto(storeOf([personal({id: 's9', title: '서버 오류'})]), server.send), /오류/);
});

test('충돌한 일정을 서버 값으로 바꾸고 서버에 없거나 둘 곳이 없는 일정은 정리한다', () => {
  const mine = personal({repeat: false, title: '내가 고침'}), gone = personal({id: 's2', title: '지울 것'}), kept = personal({id: 's3'});
  const event = {id: 'e1', title: '내 면접', type: '면접', date: '', time: '', note: ''};
  const app = appWith([event]);
  const sync = {items: {
    s1: {version: 1, synced: scheduleBody({...mine, title: '옛'})},
    s2: {version: 1, synced: scheduleBody({...gone, title: '옛'})},
    s3: {version: 1, synced: scheduleBody(kept)},
    e1: {version: 1, synced: eventBody({...event, title: '옛'}, 7)},
    e9: {version: 1, synced: eventBody({...event, id: 'e9'}, 8)},
  }};
  const views = [
    view({clientId: 's1', kind: 'task', title: '서버 제목', version: 4}),
    view({clientId: 's3', kind: 'task', title: '건드리지 않음', version: 9}),
    view({clientId: 'e1', applicationId: 7, type: '면접', title: '서버 면접', startDate: null, endDate: null, version: 3}),
    view({clientId: 'e9', applicationId: 8, type: '면접', version: 2}),
  ];
  const store = takeServerSchedule(storeOf([mine, gone, kept], [app], sync), views, ['s1', 's2', 'e1', 'e9']);
  assert.deepEqual(store.scheduleItems.map(item => [item.id, item.title]), [['s1', '서버 제목'], ['s3', kept.title]]);
  assert.deepEqual(store.applications[0].events.map(item => [item.id, item.title]), [['e1', '서버 면접']]);
  assert.deepEqual(Object.keys(store.scheduleSync.items).sort(), ['e1', 's1', 's3']);
  assert.equal(store.scheduleSync.items.s1.version, 4);
  assert.equal(store.scheduleSync.items.e1.version, 3);
  assert.equal(store.scheduleSync.items.s3.version, 1);
  assert.deepEqual(schedulePushes(store), {puts: [], deletes: []});
  // 지원 건의 server는 일정 계산에 필요한 id만 둔 가짜이므로 검사에서 뺀다.
  assert.doesNotThrow(() => validateStore({...store, applications: store.applications.map(item => ({...item, server: undefined}))}));
});

test('다른 탭의 오래된 작업공간을 받아도 이미 받은 일정 버전은 잃지 않고 빠진 기록은 되살리지 않는다', () => {
  const a = personal();
  const current = storeOf([a], [], {items: {s1: {version: 3, synced: scheduleBody(a)}, s2: {version: 1, synced: {}}}});
  const stale = storeOf([{...a, title: '다른 탭에서 고침'}], [], {items: {s1: {version: 2, synced: scheduleBody({...a, title: '옛'})}}});
  const merged = keepNewerScheduleSync(current, stale);
  assert.equal(merged.scheduleItems[0].title, '다른 탭에서 고침');
  assert.deepEqual(merged.scheduleSync.items, {s1: current.scheduleSync.items.s1});
  const newer = storeOf([a], [], {items: {s1: {version: 4, synced: scheduleBody(a)}, s2: {version: 1, synced: {}}}});
  assert.equal(keepNewerScheduleSync(current, newer), newer);
});
