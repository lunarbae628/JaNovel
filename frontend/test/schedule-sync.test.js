import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication} from '../src/seed.js';
import {validateStore} from '../src/model.js';
import {eventBody, eventFromView, mergeServerSchedule, scheduleBody, scheduleEntries, scheduleFromView, schedulePushes} from '../src/schedule-sync.js';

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
