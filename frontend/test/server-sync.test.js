import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication} from '../src/seed.js';
import {validateStore} from '../src/model.js';
import {addWanted, applyServerDetail, cycleSteps, detailsToFetch, keepNewerServer, mergeServerList, needsPush, progressOf, pushApplication, serverFields} from '../src/server-sync.js';

// 서버 API를 흉내 낸다. 버전을 확인하고 올리며 받은 요청을 기록한다.
function fakeServer() {
  let nextId = 100;
  const apps = new Map();
  const calls = [];
  const detail = app => structuredClone(app);
  const send = async (method, path, body, version) => {
    calls.push({method, path, body, version});
    const [, , , id, kind, sub] = path.split('/');
    if (method === 'POST' && path === '/api/applications') {
      const app = {id: nextId++, version: 0, company: body.company, role: body.role, status: 'interested', currentStageId: null,
        deadline: body.deadline, sourceUrl: body.sourceUrl, sourceText: body.sourceText,
        sections: body.sections.map(section => ({id: nextId++, ...section})),
        stages: body.stages.map(name => ({id: nextId++, name})),
        questions: body.questions.map(question => ({id: nextId++, ...question})), lastQuestionId: null};
      apps.set(app.id, app);
      return {body: detail(app), version: 0};
    }
    const app = apps.get(Number(id));
    if (!app) throw Object.assign(new Error('없음'), {status: 404});
    if (method === 'GET') return {body: detail(app), version: app.version};
    if (version != null && version !== app.version) throw Object.assign(new Error('충돌'), {status: 409, code: 'APPLICATION_CONFLICT'});
    app.version++;
    let result = null;
    if (!kind) Object.assign(app, body);
    else if (kind === 'sections') app.sections = result = body.sections.map(section => ({id: nextId++, ...section}));
    else if (kind === 'stages') app.stages = result = body.stages.map(stage => ({id: stage.id ?? nextId++, name: stage.name}));
    else if (kind === 'progress') Object.assign(app, body);
    else if (kind === 'questions' && sub === 'order') app.questions = result = body.ids.map(qid => app.questions.find(q => q.id === qid));
    else if (kind === 'questions' && method === 'POST') { result = {id: nextId++, ...body}; app.questions.push(result); }
    else if (kind === 'questions' && method === 'PUT') { result = app.questions.find(q => q.id === Number(sub)); Object.assign(result, body); }
    else if (kind === 'questions' && method === 'DELETE') app.questions = app.questions.filter(q => q.id !== Number(sub));
    return {body: structuredClone(result ?? app), version: app.version};
  };
  return {apps, calls, send};
}

const application = () => createApplication({company: '예시 회사', role: '백엔드', deadline: '2026-12-16', deadlineTime: '23:59',
  stages: ['서류 전형', '면접'], status: '관심', questions: [{prompt: '지원 동기', limit: 500}, {prompt: '협업 경험', limit: 700}]});

test('지원 건 버전이 그대로여도 서버 목록에서 마지막으로 연 문항을 반영한다', async () => {
  const server = fakeServer();
  const local = application();
  local.server = await pushApplication(local, server.send);
  const second = local.questions[1].id;
  const summary = {id: local.server.id, version: local.server.version, lastQuestionId: local.server.questions[second]};
  const result = mergeServerList([local], [summary], new Map());
  assert.equal(result.applications[0].lastQuestionId, second);
});

test('처음 올리는 지원 건은 한 번에 등록하고 문항 번호를 짝지어 둔다', async () => {
  const server = fakeServer();
  const local = application();
  const meta = await pushApplication(local, server.send);
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0].body.deadline.kind, 'fixed');
  assert.deepEqual(Object.keys(meta.questions), local.questions.map(question => question.id));
  assert.equal(needsPush({...local, server: meta}), false);
});

test('지원 건 등록에 첫 분기의 글을 보내고 빈 글은 본문에서 뺀다', async () => {
  const server = fakeServer();
  const local = createApplication({company: '예시 회사', role: '개발',
    questions: [{prompt: '내 공통 문항', limit: 700, draftBody: ' 첫 문단\n둘째 문단 '},
      {prompt: '빈 문항', limit: null}]});

  await pushApplication(local, server.send);

  assert.deepEqual(server.calls[0].body.questions, [
    {prompt: '내 공통 문항', limit: 700, draftBody: ' 첫 문단\n둘째 문단 '},
    {prompt: '빈 문항', limit: null},
  ]);
});

test('지원 단계가 전형이면 전형 등록 뒤 그 전형 번호로 진행 상태를 보낸다', async () => {
  const server = fakeServer();
  const meta = await pushApplication({...application(), status: '면접'}, server.send);
  const app = server.apps.get(meta.id);
  assert.equal(app.status, 'in_progress');
  assert.equal(app.currentStageId, app.stages[1].id);
});

test('바꾼 부분만 버전을 붙여 보내고 응답 버전을 이어 쓴다', async () => {
  const server = fakeServer();
  let local = application();
  local = {...local, server: await pushApplication(local, server.send)};
  server.calls.length = 0;
  local = {...local, company: '바꾼 회사', questions: [{...local.questions[1], prompt: '협업 경험을 쓰세요'}, local.questions[0]]};
  const meta = await pushApplication(local, server.send);
  assert.deepEqual(server.calls.map(call => call.method + ' ' + call.path.split('/').slice(4).join('/')),
    ['PUT ', 'PUT questions/' + local.server.questions[local.questions[0].id], 'PUT questions/order']);
  assert.deepEqual(server.calls.map(call => call.version), [0, 1, 2]);
  assert.equal(meta.version, 3);
  const app = server.apps.get(meta.id);
  assert.equal(app.company, '바꾼 회사');
  assert.deepEqual(app.questions.map(question => question.prompt), ['협업 경험을 쓰세요', '지원 동기']);
});

test('문항 추가·삭제와 전형 이름 변경을 서버에 반영하고 남은 전형 번호는 유지한다', async () => {
  const server = fakeServer();
  let local = application();
  local = {...local, server: await pushApplication(local, server.send)};
  const keptStage = local.server.stageIds[0];
  const added = createApplication({company: 'x', role: 'y', questions: [{prompt: '입사 후 포부', limit: 300}]}).questions[0];
  local = {...local, stages: ['서류 전형', '임원 면접'], questions: [local.questions[1], added]};
  const meta = await pushApplication(local, server.send);
  const app = server.apps.get(meta.id);
  assert.equal(app.stages[0].id, keptStage);
  assert.deepEqual(app.stages.map(stage => stage.name), ['서류 전형', '임원 면접']);
  assert.deepEqual(app.questions.map(question => question.prompt), ['협업 경험', '입사 후 포부']);
  assert.equal(meta.questions[added.id], app.questions[1].id);
  assert.equal(needsPush({...local, server: meta}), false);
});

test('다른 곳에서 먼저 바뀌면 409를 던지고 그때까지 반영한 상태를 돌려준다', async () => {
  const server = fakeServer();
  let local = application();
  local = {...local, server: await pushApplication(local, server.send)};
  server.apps.get(local.server.id).version = 7;
  await assert.rejects(pushApplication({...local, role: '서버'}, server.send), error => {
    assert.equal(error.status, 409);
    assert.equal(error.server.version, 0);
    return true;
  });
});

test('중간 요청이 실패해도 앞서 반영한 부분과 버전은 남겨 다음 시도가 충돌하지 않는다', async () => {
  const server = fakeServer();
  let local = application();
  local = {...local, server: await pushApplication(local, server.send)};
  const failing = async (method, path, body, version) => {
    if (path.endsWith('/sections')) throw Object.assign(new Error('끊김'), {status: undefined});
    return server.send(method, path, body, version);
  };
  local = {...local, company: '바꾼 회사', sections: [{id: 's', title: '업무', body: 'API'}]};
  let partial;
  await assert.rejects(pushApplication(local, failing), error => { partial = error.server; return true; });
  assert.equal(partial.version, 1);
  assert.equal(partial.synced.company, '바꾼 회사');
  server.calls.length = 0;
  await pushApplication({...local, server: partial}, server.send);
  assert.deepEqual(server.calls.map(call => call.path.split('/').at(-1)), ['sections']);
});

test('서버 상세를 덮어도 일정과 작성 이력은 남기고 결과 단계 이름은 브라우저 것을 쓴다', async () => {
  const server = fakeServer();
  let local = {...application(), status: '최종 합격'};
  local.events.push({id: 'e', title: '면접', type: '면접', date: '2026-12-20', time: '', note: ''});
  local = {...local, server: await pushApplication(local, server.send)};
  const app = server.apps.get(local.server.id);
  assert.equal(app.status, 'closed');
  app.company = '다른 기기에서 바꾼 회사';
  app.version = 5;
  const merged = applyServerDetail(structuredClone(app), local);
  assert.equal(merged.company, '다른 기기에서 바꾼 회사');
  assert.equal(merged.status, '최종 합격');
  assert.equal(merged.events.length, 1);
  assert.equal(merged.questions[0].branches, local.questions[0].branches);
  assert.equal(merged.server.version, 5);
  assert.equal(needsPush(merged), false);
  assert.doesNotThrow(() => validateStore({version: 1, applications: [merged], serverDeletes: [3]}));
});

test('목록을 합칠 때 브라우저에서 고친 지원 건의 서버 버전이 바뀌었으면 충돌로 남긴다', async () => {
  const server = fakeServer();
  const make = async () => { const local = application(); return {...local, server: await pushApplication(local, server.send)}; };
  const clean = await make(), edited = await make(), removed = await make();
  const unsynced = application();
  for (const id of [clean.server.id, edited.server.id]) server.apps.get(id).version = 4;
  server.apps.delete(removed.server.id);
  const outside = (await server.send('POST', '/api/applications', {company: '새 회사', role: '프론트', sections: [], stages: [],
    questions: [{prompt: '자기소개', limit: null}]})).body;
  const locals = [clean, {...edited, role: '고친 직무'}, removed, unsynced];
  const summaries = [...server.apps.values()].map(app => ({id: app.id, version: app.version}));
  const ids = detailsToFetch(locals, summaries);
  assert.deepEqual(ids.sort(), [clean.server.id, outside.id].sort());
  const details = new Map(ids.map(id => [id, structuredClone(server.apps.get(id))]));
  const {applications, conflicts} = mergeServerList(locals, summaries, details);
  assert.deepEqual(conflicts, [edited.id]);
  assert.equal(applications.find(item => item.id === clean.id).server.version, 4);
  assert.equal(applications.some(item => item.id === removed.id), false);
  assert.ok(applications.some(item => item.id === unsynced.id));
  const received = applications.find(item => item.server?.id === outside.id);
  assert.equal(received.questions[0].prompt, '자기소개');
  assert.equal(received.questions[0].limit, null);
});

test('기존 문항 제한을 비우면 서버에 null을 보내고 이력을 보존하며 동기화한다', async () => {
  const server = fakeServer();
  const local = application();
  local.server = await pushApplication(local, server.send);
  const question = local.questions[0];
  const edited = {...local, questions: [{...question, limit: null}, local.questions[1]]};
  await pushApplication(edited, server.send);
  assert.equal(server.calls.at(-1).body.limit, null);
  const synced = applyServerDetail(server.apps.get(local.server.id), local);
  assert.equal(synced.questions[0].limit, null);
  assert.equal(synced.questions[0].branches, question.branches);
  assert.equal(needsPush(synced), false);
});

test('지원 단계를 서버 상태로 바꾼다', () => {
  assert.deepEqual(progressOf('작성 중', [], []), {status: 'writing', currentStageId: null});
  assert.deepEqual(progressOf('불합격', ['서류'], [1]), {status: 'closed', currentStageId: null});
  assert.deepEqual(progressOf('서류', ['서류'], [9]), {status: 'in_progress', currentStageId: 9});
  assert.deepEqual(progressOf('없는 단계', ['서류'], [9]), {status: 'interested', currentStageId: null});
});

test('다른 탭의 오래된 작업공간을 받아도 이미 받은 서버 번호와 버전을 잃지 않아 다시 등록하지 않는다', () => {
  const local = createApplication({company: '회사', role: '직무'});
  const server = {id: 7, version: 3, stageIds: [], questions: {}, synced: {}};
  const current = {applications: [{...local, server}]};
  const stale = {applications: [{...local, company: '다른 탭에서 고친 회사'}]};
  const merged = keepNewerServer(current, stale);
  assert.equal(merged.applications[0].company, '다른 탭에서 고친 회사');
  assert.deepEqual(merged.applications[0].server, server);
  const older = {applications: [{...local, server: {...server, version: 2}}]};
  assert.equal(keepNewerServer(current, older).applications[0].server.version, 3);
  const newer = {applications: [{...local, server: {...server, version: 4}}]};
  assert.equal(keepNewerServer(current, newer).applications[0].server.version, 4);
  assert.equal(keepNewerServer(current, newer), newer);
});

test('마감 일정의 제목·메모·색을 서버 마감에 담는다', () => {
  const app = {...application(), deadlineDetails: {title: '서류 마감', note: '', color: 'pink'}};
  assert.deepEqual(serverFields(app).deadline, {kind: 'fixed', date: '2026-12-16', time: '23:59', title: '서류 마감', note: '', color: 'pink'});
  assert.deepEqual(serverFields(application()).deadline, {kind: 'fixed', date: '2026-12-16', time: '23:59', title: null, note: null, color: null});
});

test('서버 마감의 제목·메모·색을 deadlineDetails로 되돌린다', async () => {
  const server = fakeServer();
  const local = {...application(), deadlineDetails: {title: '서류 마감', note: '메모', color: 'pink'}};
  local.server = await pushApplication(local, server.send);
  const app = server.apps.get(local.server.id);
  assert.deepEqual(app.deadline, {kind: 'fixed', date: '2026-12-16', time: '23:59', title: '서류 마감', note: '메모', color: 'pink'});
  const plain = createApplication({company: '회사', role: '직무'});
  const merged = applyServerDetail({...structuredClone(app), version: 3}, plain);
  assert.deepEqual(merged.deadlineDetails, {title: '서류 마감', note: '메모', color: 'pink'});
  assert.equal(needsPush(merged), false);
  const cleared = applyServerDetail({...structuredClone(app), version: 4,
    deadline: {kind: 'fixed', date: '2026-12-16', time: null, title: null, note: null, color: null}}, merged);
  assert.equal('deadlineDetails' in cleared, false);
  assert.equal(needsPush(cleared), false);
  for (const item of [merged, cleared]) assert.doesNotThrow(() => validateStore({version: 1, applications: [item]}));
});

test('마감 상세만 바꿔도 기본 정보 수정을 보낸다', async () => {
  const server = fakeServer();
  let local = application();
  local = {...local, server: await pushApplication(local, server.send)};
  server.calls.length = 0;
  const meta = await pushApplication({...local, deadlineDetails: {title: '지원 마감', note: '', color: 'green'}}, server.send);
  assert.deepEqual(server.calls.map(call => [call.method, call.path]), [['PUT', '/api/applications/' + local.server.id]]);
  assert.equal(server.calls[0].body.deadline.color, 'green');
  assert.equal(meta.synced.deadline.color, 'green');
});

test('이번 세션에 목록을 받은 적이 없으면 어떤 요청으로 돌든 목록부터 받는다', () => {
  const interviews = new Map([['a', 'merge']]);
  assert.deepEqual(cycleSteps({wanted: {reload: false, pull: false, interviews}, pulled: false, leading: true}),
    {reload: false, pull: true, interviews: true, push: true});
  assert.deepEqual(cycleSteps({wanted: {reload: false, pull: false, interviews: new Map()}, pulled: false, leading: false}),
    {reload: false, pull: true, interviews: false, push: false});
});

test('목록을 받은 뒤에는 요청한 차례만 돈다', () => {
  assert.deepEqual(cycleSteps({wanted: {reload: true, pull: false, interviews: new Map()}, pulled: true, leading: true}),
    {reload: true, pull: false, interviews: false, push: true});
  assert.deepEqual(cycleSteps({wanted: {reload: false, pull: true, interviews: new Map([['a', 'take']])}, pulled: true, leading: false}),
    {reload: false, pull: true, interviews: true, push: false});
});

test('요청을 모을 때 같은 지원 건 면접 준비는 서버 값으로 바꾸기(take)를 남긴다', () => {
  const empty = {reload: false, pull: false, interviews: new Map()};
  const first = addWanted(empty, {interviews: [['a', 'take'], ['b', 'merge']]});
  const next = addWanted(first, {pull: true, interviews: [['a', 'merge'], ['b', 'take'], ['c', 'merge']]});
  assert.deepEqual([...next.interviews], [['a', 'take'], ['b', 'take'], ['c', 'merge']]);
  assert.equal(next.pull, true);
  assert.equal(next.reload, false);
  assert.deepEqual([...first.interviews], [['a', 'take'], ['b', 'merge']]);
});

test('연결이 끊겨 실패한 회차의 면접 준비 요청은 다음 회차에 다시 받는다', () => {
  // 오프라인에서 면접 화면을 열어 받기가 실패했다. 그 사이 다른 화면도 열었다.
  const failed = new Map([['a', 'merge'], ['b', 'take']]);
  const waiting = {reload: false, pull: false, interviews: new Map([['b', 'merge'], ['c', 'merge']])};
  const requeued = addWanted(waiting, {interviews: failed});
  assert.deepEqual([...requeued.interviews].sort(), [['a', 'merge'], ['b', 'take'], ['c', 'merge']]);
  // 다시 시도하면 목록과 함께 그 면접 준비도 받는다.
  const retry = addWanted(requeued, {pull: true});
  assert.deepEqual(cycleSteps({wanted: retry, pulled: true, leading: true}), {reload: false, pull: true, interviews: true, push: true});
});
