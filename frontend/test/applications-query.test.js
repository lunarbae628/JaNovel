import test from 'node:test';
import assert from 'node:assert/strict';
import {applicationStatusView, applicationView, applicationsApi, basicsBody, createVersionChain, postingRequests,
  progressFor, routeId, savePostingRequests, stageLabel, stageRemovalResets, statusMenu, statusRefetchKeys,
  statusesKey} from '../src/applications-query.js';

const statuses = [
  {id: 1, name: '관심', color: 'gray', group: 'not_started', applicationCount: 1},
  {id: 2, name: '최종 합격', color: 'green', group: 'done', applicationCount: 2},
  {id: 3, name: '서류 합격', color: 'purple', group: 'in_progress', applicationCount: 3},
  {id: 4, name: '면접 합격', color: 'blue', group: 'in_progress', applicationCount: 0},
];

test('지원 건에는 계정 상태의 이름·색·묶음을 표시한다', () => {
  assert.deepEqual(applicationStatusView({statusId: 3}, statuses),
    {statusId: 3, status: '서류 합격', statusColor: 'purple', statusGroup: 'in_progress'});
});

test('목록에서 사라진 상태는 회색 상태 없음으로 표시한다', () => {
  assert.deepEqual(applicationStatusView({statusId: 99}, statuses),
    {statusId: 99, status: '상태 없음', statusColor: 'gray', statusGroup: 'not_started'});
});

test('상태 메뉴는 묶음별로 순서를 유지하고 마지막에 상태 편집을 표시한다', () => {
  assert.deepEqual(statusMenu(statuses), [
    {label: '시작 전', options: [{value: '1', label: '관심', color: 'gray'}]},
    {label: '진행 중', options: [{value: '3', label: '서류 합격', color: 'purple'},
      {value: '4', label: '면접 합격', color: 'blue'}]},
    {label: '종료', options: [{value: '2', label: '최종 합격', color: 'green'}]},
    {value: 'edit-statuses', label: '상태 편집'},
  ]);
});

test('상태 목록 편집 뒤 상태와 지원 건을 다시 받고 지원 건을 옮긴 경우 열린 상세도 다시 받는다', () => {
  assert.deepEqual(statusesKey, ['application-statuses']);
  assert.deepEqual(statusRefetchKeys(), [['application-statuses'], ['applications']]);
  assert.deepEqual(statusRefetchKeys({moveTo: 3}), [['application-statuses'], ['applications'], ['application']]);
});

test('상태 관리 API는 상태 번호를 보내고 지원 건 상태를 바꿀 때만 지원 건 버전을 보낸다', async () => {
  const calls = [];
  const api = applicationsApi(async (...args) => {
    calls.push(args);
    return {body: args[0] === 'GET' ? statuses : null, version: 8};
  });
  const input = {name: '과제 제출', color: 'blue', group: 'in_progress'};

  assert.deepEqual(await api.statuses(), statuses);
  assert.equal((await api.setStatus(12, 3, 7)).version, 8);
  await api.addStatus(input);
  await api.updateStatus(3, input);
  await api.orderStatuses([1, 3, 4, 2]);
  await api.deleteStatus(3);
  await api.deleteStatus(3, 4);

  assert.deepEqual(calls, [
    ['GET', '/api/application-statuses'],
    ['PUT', '/api/applications/12/status', {statusId: 3}, 7],
    ['POST', '/api/application-statuses', input],
    ['PATCH', '/api/application-statuses/3', input],
    ['PUT', '/api/application-statuses/order', {ids: [1, 3, 4, 2]}],
    ['DELETE', '/api/application-statuses/3'],
    ['DELETE', '/api/application-statuses/3?moveTo=4'],
  ]);
});

const outcomes = [{id: 30, name: '최종 합격'}];
const stages = [{id: 10, name: '서류'}, {id: 20, name: '면접'}];
const fixed = {kind: 'fixed', date: '2026-12-19', time: '15:07:00', title: null, note: null, color: null};
const alwaysOpen = {kind: 'always_open', date: null, time: null, title: null, note: null, color: null};

function detail(overrides = {}) {
  return {id: 12, company: '이전 회사', role: '백엔드', status: 'in_progress', currentStageId: 20,
    outcomeOptionId: null, stages, sections: [], questions: [], version: 3, questionSetVersion: 6, ...overrides};
}

const view = overrides => applicationView(detail(overrides), outcomes);
const stageEdits = [{id: 10, name: '서류'}, {id: 20, name: '면접'}];

test('지원 건 주소는 양의 안전 정수 서버 번호로 읽는다', () => {
  assert.equal(routeId('12'), 12);
  for (const invalid of ['application-x', '0', '-1', ' 1', '1.2', '9e2', '9007199254740992', undefined]) {
    assert.equal(routeId(invalid), null);
  }
});

test('서버 상태를 화면 단계와 결과로 표시하고 선택한 전형과 결과를 서버 번호로 보낸다', () => {
  for (const [status, currentStageId, outcomeOptionId, label] of [
    ['interested', null, null, '관심'],
    ['writing', null, null, '작성 중'],
    ['submitted', null, null, '작성 중'],
    ['in_progress', 20, null, '면접'],
    ['in_progress', null, null, '작성 중'],
    ['closed', 20, 30, '최종 합격'],
    ['closed', null, null, '결과 미지정'],
  ]) {
    assert.equal(stageLabel(detail({status, currentStageId, outcomeOptionId}), outcomes), label);
  }
  for (const [label, status, currentStageId, outcomeOptionId] of [
    ['관심', 'interested', null, null],
    ['작성 중', 'writing', null, null],
    ['서류', 'in_progress', 10, null],
    ['최종 합격', 'closed', 20, 30],
    ['결과 미지정', 'closed', 20, null],
  ]) {
    assert.deepEqual(progressFor(label, view(), outcomes), {status, currentStageId, outcomeOptionId});
  }
});

test('목록 항목의 마감 시각을 분까지 표시하고 빠진 상세와 일정 메모는 비워 둔다', () => {
  const summary = view({deadline: fixed, questionCount: 3, questions: undefined, sections: undefined});
  assert.equal(summary.deadline, '2026-12-19');
  assert.equal(summary.deadlineTime, '15:07');
  assert.equal('deadlineDetails' in summary, false);
  assert.strictEqual(summary.serverDeadline, fixed);
  assert.deepEqual(summary.questions, []);
  assert.deepEqual(summary.sections, []);
  assert.equal(summary.questionCount, 3);
});

test('상시 마감인 지원 건의 회사명만 바꾸면 마감 원본을 그대로 보낸다', () => {
  const current = view({deadline: alwaysOpen});
  assert.equal(current.deadline, '');
  assert.strictEqual(basicsBody({...current, company: '바꾼 회사'}).deadline, alwaysOpen);
  const requests = postingRequests(current, {company: '바꾼 회사', deadline: '', deadlineTime: ''});
  assert.deepEqual(requests.map(request => request.kind), ['update']);
  assert.strictEqual(requests[0].body.deadline, alwaysOpen);
});

test('fixed 마감 날짜를 지우면 deadline null을 보낸다', () => {
  const current = view({deadline: fixed});
  assert.equal(basicsBody({...current, deadline: ''}, {deadlineChanged: true}).deadline, null);
  const [request] = postingRequests(current, {deadline: '', deadlineTime: ''});
  assert.equal(request.kind, 'update');
  assert.equal(request.body.deadline, null);
});

test('이름을 바꾼 전형은 같은 id로 보낸다', () => {
  const edited = [{...stageEdits[1], name: '기술 면접'}, stageEdits[0]];
  assert.deepEqual(postingRequests(view(), {stages: edited}), [{kind: 'stages', stages: edited}]);
});

test('지우고 같은 이름으로 새로 추가한 전형은 id null로 보내고 현재 전형은 관심으로 바꾼다', () => {
  const edited = [stageEdits[0], {id: null, name: '면접'}];
  assert.deepEqual(postingRequests(view(), {stages: edited}), [
    {kind: 'stages', stages: edited},
    {kind: 'progress', body: {status: 'interested', currentStageId: null, outcomeOptionId: null}},
  ]);
});

test('끝난 지원 건에서 그때의 전형을 지워도 결과를 관심으로 되돌리지 않는다', () => {
  const closed = applicationView(detail({status: 'closed', outcomeOptionId: 30}), outcomes);
  assert.equal(closed.status, '최종 합격');
  assert.deepEqual(postingRequests(closed, {stages: [{id: 10, name: '서류'}]}),
    [{kind: 'stages', stages: [{id: 10, name: '서류'}]}]);
  assert.equal(stageRemovalResets({status: 'closed', currentStageId: 20}, [{id: 10, name: '서류'}]), false);
  assert.equal(stageRemovalResets({status: 'in_progress', currentStageId: 20}, [{id: 10, name: '서류'}]), true);
  assert.equal(stageRemovalResets({status: 'in_progress', currentStageId: 20}, stages), false);
});

test('서버와 같은 값을 저장하는 공고 수정은 요청을 보내지 않는다', () => {
  const current = view({deadline: fixed, questions: [{id: 40, prompt: '문항', limit: null}]});
  assert.deepEqual(postingRequests(current, {...current, stages: stageEdits}), []);
});

test('문항을 추가하면서 순서를 바꾸면 추가 응답의 id로 순서를 보낸다', async () => {
  const current = view({questions: [
    {id: 41, prompt: '둘째 문항', limit: null},
    {id: 42, prompt: '지울 문항', limit: null},
  ]});
  const plan = postingRequests(current, {
    company: '새 회사',
    sections: [{id: 2, title: '업무', body: 'API'}],
    stages: [stageEdits[0]],
    questions: [{prompt: '첫 문항', limit: 500}, {id: 41, prompt: '고친 둘째 문항', limit: null}],
  });
  assert.deepEqual(plan.map(item => item.kind), [
    'update', 'sections', 'stages', 'deleteQuestion', 'addQuestion', 'updateQuestion', 'orderQuestions', 'progress',
  ]);
  assert.deepEqual(plan.find(item => item.kind === 'orderQuestions').ids, [{row: 0}, 41]);

  const calls = [];
  const api = applicationsApi(async (method, path, body, version) => {
    calls.push({method, path, body, version});
    return {body: method === 'POST' ? {id: 70} : null, version: version + 1};
  });
  await savePostingRequests(api, current.id, plan, {
    application: createVersionChain(current.version),
    questions: createVersionChain(current.questionSetVersion),
  });
  assert.deepEqual(calls.map(({method, path, version}) => [method, path, version]), [
    ['PUT', '/api/applications/12', 3],
    ['PUT', '/api/applications/12/sections', 4],
    ['PUT', '/api/applications/12/stages', 5],
    ['DELETE', '/api/applications/12/questions/42', 6],
    ['POST', '/api/applications/12/questions', 7],
    ['PUT', '/api/applications/12/questions/41', 8],
    ['PUT', '/api/applications/12/questions/order', 9],
    ['PUT', '/api/applications/12/progress', 6],
  ]);
  assert.deepEqual(calls[6].body, {ids: [70, 41]});
});

test('지원 건 저장이 겹치면 앞 응답의 버전을 다음 요청에 보낸다', async () => {
  const chain = createVersionChain(2);
  const gate = Promise.withResolvers();
  const versions = [];
  const first = chain.run(version => {
    versions.push(version);
    return gate.promise;
  });
  const second = chain.run(async version => {
    versions.push(version);
    return {body: '두 번째', version: 6};
  });
  await Promise.resolve();
  assert.deepEqual(versions, [2]);
  gate.resolve({body: '첫 번째', version: 5});
  assert.deepEqual(await Promise.all([first, second]), [
    {body: '첫 번째', version: 5}, {body: '두 번째', version: 6},
  ]);
  assert.deepEqual(versions, [2, 5]);
  assert.equal(chain.version(), 6);
});

test('409 뒤 기다리던 저장과 새 저장은 보내지 않고 다시 읽은 버전으로만 재개한다', async () => {
  const chain = createVersionChain(2);
  const stale = Object.assign(new Error('다른 곳에서 바뀌었어요'), {status: 409});
  const ready = version => ({version});
  const first = chain.run(async () => {throw stale;});
  const queued = chain.run(() => assert.fail('대기 중이던 저장이 전송됐다'));
  await assert.rejects(first, error => error === stale);
  await assert.rejects(queued, error => error === stale);
  await assert.rejects(chain.run(() => assert.fail('새 저장이 전송됐다')), error => error === stale);
  chain.reset(8);
  assert.deepEqual(await chain.run(ready), {version: 8});
});

test('목록과 이미지 링크 조회는 값만 받고 이미지 업로드는 파일을 multipart 파트로 보낸다', async () => {
  const calls = [];
  const api = applicationsApi(async (...args) => {
    calls.push(args);
    return {body: args[1].endsWith('/image') ? {url: 'https://example.test/image'} : [{id: 12}], version: null};
  });
  assert.deepEqual(await api.list(), [{id: 12}]);
  assert.deepEqual(await api.imageLink(12), {url: 'https://example.test/image'});
  await api.uploadImage(12, new Blob(['image'], {type: 'image/png'}));
  assert.deepEqual(calls.map(([method, path]) => [method, path]), [
    ['GET', '/api/applications'], ['GET', '/api/applications/12/image'], ['PUT', '/api/applications/12/image'],
  ]);
  assert.equal(await calls[2][2].get('image').text(), 'image');
});
