import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication, seedStore} from '../src/seed.js';
import {isInterview} from '../src/interview.js';
import {validateStore} from '../src/model.js';
import {applyServerInterview, interviewBody, interviewMergeResult, interviewPullKey, interviewsToPull, isQuestionSynced, keepNewerInterviewServer,
  needsInterviewPush, pushInterviews, savedInterview, splitInterviewPushes, withApplicationServer} from '../src/interview-sync.js';

const interview = () => ({source: '이력서', questions: [{id: 'q1', prompt: '질문', basis: '근거', answer: '답'}], records: [
  {id: 'r1', createdAt: '2026-12-04T01:00:00.000Z', duration: 30, note: '', mode: 'expected', questions: [{id: 'q1', prompt: '질문'}]},
  {id: 'r2', createdAt: '2026-12-03T01:00:00.123Z', duration: 10, note: '메모', questions: [{id: 'q1', prompt: '질문'}]},
]});
const toView = body => ({...body, questions: body.questions.map(q => ({...q, hasRecording: false})), records: body.records.map(record => ({
  ...record, createdAt: record.createdAt.replace('.000Z', 'Z')})), version: 3});
const linked = () => ({...createApplication({company: '회사', role: '개발'}), server: {id: 5, version: 1, stageIds: [], questions: {}, synced: {}}});

test('면접 준비를 서버 본문으로 바꾸고 서버 응답으로 되돌려도 같다', () => {
  const app = {...linked(), interview: interview()};
  const body = interviewBody(app.interview);
  assert.equal(body.records[1].mode, null);
  const applied = applyServerInterview(app, toView(body));
  assert.deepEqual(applied.interview, app.interview);
  assert.equal(Object.hasOwn(applied.interview.records[1], 'mode'), false);
  assert.deepEqual(applied.interviewServer, {version: 3, synced: body});
  assert.deepEqual(interviewBody(applied.interview), applied.interviewServer.synced);
  assert.equal(needsInterviewPush(applied), false);
});

test('서버 id가 없는 지원 건은 보내지 않는다', () => {
  const {server, ...app} = linked();
  assert.equal(needsInterviewPush({...app, interview: interview()}), false);
});

test('예시 지원 건은 보내지 않는다', () => {
  assert.equal(needsInterviewPush({...linked(), example: true, interview: interview()}), false);
});

test('서버에 저장한 뒤 방금 더한 질문은 아직 동기화되지 않은 질문이다', () => {
  const app = applyServerInterview({...linked(), interview: interview()}, toView(interviewBody(interview())));
  const edited = {...app, interview: {...app.interview, questions: [...app.interview.questions, {id: 'q2', prompt: '새', basis: '', answer: ''}]}};
  assert.equal(isQuestionSynced(edited, 'q1'), true);
  assert.equal(isQuestionSynced(edited, 'q2'), false);
  assert.equal(needsInterviewPush(edited), true);
  assert.equal(isQuestionSynced(linked(), 'q1'), false);
});

test('서버 값을 받으면 mode가 없는 기록도 isInterview를 통과한다', () => {
  const app = applyServerInterview(linked(), {source: '', questions: [], version: 0, records: [
    {id: 'r', createdAt: '2026-12-04T01:00:00Z', duration: 1, mode: null, note: '', questions: [{id: 'a', prompt: 'p'}]}]});
  assert.equal(isInterview(app.interview), true);
  assert.equal(app.interview.records[0].createdAt, '2026-12-04T01:00:00.000Z');
});

test('저장소 검사는 interviewServer의 모양을 확인한다', () => {
  const build = interviewServer => {
    const store = seedStore();
    store.applications[0] = {...store.applications[0], interviewServer};
    return store;
  };
  const app = applyServerInterview(linked(), {source: '', questions: [], records: [], version: 2});
  assert.ok(validateStore(build(app.interviewServer)));
  assert.throws(() => validateStore(build({version: 'x', synced: {}})));
  assert.throws(() => validateStore(build({version: 1})));
});

const synced = () => applyServerInterview({...linked(), interview: interview()}, toView(interviewBody(interview())));
const answered = app => ({...app, interview: {...app.interview, questions: [{...app.interview.questions[0], answer: '고친 답'}]}});

test('서버 면접 준비 버전이 같으면 그대로 둔다', () => {
  assert.equal(interviewMergeResult(synced(), {...toView(interviewBody(interview())), version: 3}), 'same');
  assert.equal(interviewMergeResult(answered(synced()), {...toView(interviewBody(interview())), version: 3}), 'same');
});

test('브라우저에서 고치지 않았고 서버 버전이 다르면 서버 값을 받는다', () => {
  const view = {...toView(interviewBody(interview())), source: '다른 곳에서 고침', version: 4};
  assert.equal(interviewMergeResult(synced(), view), 'apply');
  assert.equal(interviewMergeResult(linked(), view), 'apply');
});

test('브라우저에서 고쳤고 서버 버전이 다르면 충돌이다', () => {
  const view = {...toView(interviewBody(interview())), source: '다른 곳에서 고침', version: 4};
  assert.equal(interviewMergeResult(answered(synced()), view), 'conflict');
  assert.equal(interviewMergeResult({...linked(), interview: interview()}, view), 'conflict');
});

test('서버에 저장한 적이 없으면 브라우저의 면접 준비를 올리게 둔다', () => {
  const empty = {source: '', questions: [], records: [], version: 0};
  assert.equal(interviewMergeResult({...linked(), interview: interview()}, empty), 'same');
});

test('처음 맞추는 면접 준비가 서버와 내용이 같으면 서버 값을 받는다', () => {
  assert.equal(interviewMergeResult({...linked(), interview: interview()}, toView(interviewBody(interview()))), 'apply');
});

test('보내는 동안 고치지 않았으면 응답을 받고 고쳤으면 보낸 본문만 기록한다', () => {
  const app = {...linked(), interview: interview()};
  const sent = interviewBody(app.interview);
  const view = {...toView(sent), version: 1};
  const saved = savedInterview(app, sent, view);
  assert.deepEqual(saved.interviewServer, {version: 1, synced: sent});
  assert.equal(needsInterviewPush(saved), false);
  const edited = answered(app);
  const kept = savedInterview(edited, sent, view);
  assert.deepEqual(kept.interview, edited.interview);
  assert.deepEqual(kept.interviewServer, {version: 1, synced: sent});
  assert.equal(needsInterviewPush(kept), true);
});

function interviewServer(versions = {}, fail = {}) {
  const calls = [];
  return {calls, send: async (method, path, body, version) => {
    calls.push({method, path, body, version});
    if (fail[path]) throw Object.assign(new Error(fail[path].message || 'x'), {status: fail[path].status});
    const next = (versions[path] ?? 0) + 1;
    versions[path] = next;
    return {body: {...toView(body), version: next}, version: next};
  }};
}

test('면접 준비를 보낼 때 버전이 없으면 0을 보내고 응답 버전을 기록한다', async () => {
  const fresh = {...linked(), interview: interview()};
  const known = answered({...synced(), id: 'other', server: {...linked().server, id: 6}});
  const example = {...linked(), id: 'example', example: true, interview: interview()};
  const plain = {...linked(), id: 'plain'};
  const server = interviewServer({'/api/applications/6/interview': 3});
  const saved = new Map();
  const error = await pushInterviews([fresh, known, example, plain], server.send, {conflicts: new Set(), failed: new Map(),
    onSaved: (id, sent, view) => saved.set(id, {sent, view}), onConflict: () => assert.fail()});
  assert.equal(error, '');
  assert.deepEqual(server.calls.map(call => [call.method, call.path, call.version]), [
    ['PUT', '/api/applications/5/interview', 0], ['PUT', '/api/applications/6/interview', 3]]);
  assert.deepEqual(saved.get(fresh.id).sent, interviewBody(fresh.interview));
  assert.equal(saved.get(fresh.id).view.version, 1);
  assert.equal(saved.get('other').view.version, 4);
});

test('면접 준비 보내기에서 409는 충돌로 알리고 실패한 내용은 바뀔 때까지 다시 보내지 않으며 연결 실패는 던진다', async () => {
  const a = {...linked(), id: 'a', company: 'A', interview: interview()};
  const b = {...linked(), id: 'b', company: 'B', server: {...linked().server, id: 6}, interview: interview()};
  const c = {...linked(), id: 'c', server: {...linked().server, id: 7}, interview: interview()};
  const server = interviewServer({}, {'/api/applications/5/interview': {status: 409},
    '/api/applications/6/interview': {status: 400, message: '너무 길어요'}});
  const conflicts = [];
  const failed = new Map();
  const options = {conflicts: new Set(['c']), failed, onSaved: () => assert.fail(), onConflict: id => conflicts.push(id)};
  const error = await pushInterviews([a, b, c], server.send, options);
  assert.deepEqual(conflicts, ['a']);
  assert.match(error, /B.*너무 길어요/);
  server.calls.length = 0;
  assert.match(await pushInterviews([b], server.send, options), /너무 길어요/);
  assert.equal(server.calls.length, 0);
  const down = interviewServer({}, {'/api/applications/5/interview': {status: 503}});
  await assert.rejects(pushInterviews([a], down.send, {...options, conflicts: new Set()}));
});

test('지원 건이 새 서버 번호를 받으면 면접 준비 버전을 버린다', () => {
  const app = synced();
  assert.equal(withApplicationServer(app, {...app.server, version: 2}).interviewServer, app.interviewServer);
  assert.equal(Object.hasOwn(withApplicationServer(app, {...app.server, id: 9}), 'interviewServer'), false);
  assert.equal(Object.hasOwn(withApplicationServer(app, undefined), 'interviewServer'), false);
  assert.equal(withApplicationServer(app, undefined).server, undefined);
});

test('다른 탭의 작업공간을 받을 때 이 탭이 받은 더 새 면접 준비 버전은 유지한다', () => {
  const base = synced();
  const mine = {...base, interviewServer: {...base.interviewServer, version: 5}};
  const theirs = answered(base);
  const store = applications => ({version: 1, applications});
  const kept = keepNewerInterviewServer(store([mine]), store([theirs]));
  assert.equal(kept.applications[0].interviewServer.version, 5);
  assert.deepEqual(kept.applications[0].interview, theirs.interview);
  const {interviewServer, ...stale} = theirs;
  assert.equal(keepNewerInterviewServer(store([mine]), store([stale])).applications[0].interviewServer.version, 5);
  const same = store([base]);
  assert.equal(keepNewerInterviewServer(store([base]), same), same);
  const moved = store([{...theirs, server: {...theirs.server, id: 9}}]);
  assert.equal(keepNewerInterviewServer(store([mine]), moved), moved);
});

test('이 브라우저가 이미 받은 버전보다 오래된 서버 면접 준비는 받지 않는다', () => {
  const app = {...synced(), interviewServer: {...synced().interviewServer, version: 5}};
  const stale = {...toView(interviewBody(interview())), source: '옛 내용', version: 4};
  assert.equal(interviewMergeResult(app, stale), 'same');
  assert.equal(interviewMergeResult(answered(app), stale), 'same');
  assert.equal(interviewMergeResult(app, {...stale, version: 6}), 'apply');
});

test('면접 화면을 열 때 서버에 등록된 실제 지원 건만 한 번씩 받는다', () => {
  const a = {...linked(), id: 'a'};
  const b = {...linked(), id: 'b', server: {...linked().server, id: 6}};
  const example = {...linked(), id: 'example', example: true};
  const {server, ...local} = {...linked(), id: 'local'};
  assert.deepEqual(interviewsToPull([a, b, example, local]).map(item => item.id), ['a', 'b']);
  const requested = new Set([interviewPullKey(a)]);
  assert.deepEqual(interviewsToPull([a, b], requested).map(item => item.id), ['b']);
  // 같은 지원 건이 다시 등록돼 서버 번호가 바뀌면 다시 받는다.
  assert.deepEqual(interviewsToPull([{...a, server: {...a.server, id: 9}}], requested).map(item => item.id), ['a']);
});

test('이번 세션에 서버에서 받은 적 없는 면접 준비는 보내기 전에 먼저 받는다', () => {
  const fresh = {...linked(), id: 'fresh', interview: interview()};
  const known = answered({...synced(), id: 'known', server: {...linked().server, id: 6}});
  const unchanged = {...synced(), id: 'unchanged', server: {...linked().server, id: 7}};
  const pulled = new Set([interviewPullKey(known)]);
  const {push, pullFirst} = splitInterviewPushes([fresh, known, unchanged], pulled);
  assert.deepEqual(pullFirst, ['fresh']);
  assert.deepEqual(push.map(item => item.id), ['known', 'unchanged']);
  pulled.add(interviewPullKey(fresh));
  assert.deepEqual(splitInterviewPushes([fresh], pulled).pullFirst, []);
  // 받은 뒤 서버 번호가 바뀌면 새 번호로 다시 받는다.
  assert.deepEqual(splitInterviewPushes([{...fresh, server: {...fresh.server, id: 9}}], pulled).pullFirst, ['fresh']);
});

test('다른 기기에서 처음 연 연습 화면은 서버 면접 준비를 받은 뒤 새 기록을 그 버전으로 보낸다', async () => {
  // 서버에는 다른 기기에서 저장한 면접 준비가 버전 5로 있다. 이 기기는 면접 준비를 가진 적이 없다.
  const remote = {...toView(interviewBody(interview())), version: 5};
  let app = linked();
  assert.deepEqual(splitInterviewPushes([app], new Set()).pullFirst, []);
  assert.equal(interviewMergeResult(app, remote), 'apply');
  app = applyServerInterview(app, remote);
  const record = {id: 'r-new', createdAt: '2026-12-05T01:00:00.000Z', duration: 3, note: '', mode: 'expected', questions: [{id: 'q1', prompt: '질문'}]};
  app = {...app, interview: {...app.interview, records: [record, ...app.interview.records]}};
  const {push} = splitInterviewPushes([app], new Set([interviewPullKey(app)]));
  const server = interviewServer({'/api/applications/5/interview': 5});
  await pushInterviews(push, server.send, {onSaved: () => {}, onConflict: () => assert.fail()});
  assert.equal(server.calls[0].version, 5);
  assert.equal(server.calls[0].body.records[0].id, 'r-new');
  assert.equal(server.calls[0].body.records.length, 3);
});
