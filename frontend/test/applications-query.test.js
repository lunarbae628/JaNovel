import test from 'node:test';
import assert from 'node:assert/strict';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {auth} from '../src/auth.js';
import {useApplication} from '../src/use-applications.js';
import {applicationDeadline, saveApplicationEvent} from '../src/schedule.js';
import {applicationKey, applicationStatusView, applicationView, applicationsApi, basicsBody, createVersionChain, postingRequests,
  refreshStatusQueries, routeId, savePostingRequests, statusMenu, statusRefetchKeys, statusesKey} from '../src/applications-query.js';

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

test('상태를 바꾼 상세에서 그 상태를 옮겨 지우고 항목·전형·마감을 차례로 저장한다', async () => {
  const client = new QueryClient();
  let server = {id: 12, statusId: 1, version: 3};
  const detailKey = ['application', 12];
  const fetchDetail = () => ({...server});
  await client.fetchQuery({queryKey: detailKey, queryFn: fetchDetail});
  const request = (version, statusId = server.statusId) => {
    assert.equal(version, server.version, '지원 건의 If-Match');
    server = {...server, statusId, version: version + 1};
    return {version: server.version};
  };
  const chain = createVersionChain(3);
  await chain.run(version => request(version, 4));
  client.setQueryData(detailKey, {...server});

  await refreshStatusQueries(client, new Map([[12, chain]]), {id: 4, moveTo: 3}, async () => {
    server = {...server, statusId: 3, version: 5};
  });
  assert.deepEqual(client.getQueryData(detailKey), {id: 12, statusId: 3, version: 5});
  for (const version of [5, 6, 7]) {
    await chain.run(sent => {
      assert.equal(sent, version);
      return request(sent);
    });
  }
  client.clear();
});

test('이동에서 생긴 버전만 반영하고 다른 탭에서 먼저 바뀐 지원 건의 기준은 보존한다', async () => {
  const client = new QueryClient();
  const server = new Map([
    [12, {id: 12, statusId: 4, version: 5}],
    [13, {id: 13, statusId: 4, version: 4}],
    [14, {id: 14, statusId: 2, version: 4}],
  ]);
  const chains = new Map([...server.keys()].map(id => [id, createVersionChain(4)]));
  for (const id of server.keys()) {
    await client.fetchQuery({queryKey: ['application', id], queryFn: () => ({...server.get(id)})});
  }

  await refreshStatusQueries(client, chains, {id: 4, moveTo: 3}, async () => {
    server.set(12, {id: 12, statusId: 3, version: 6});
    server.set(13, {id: 13, statusId: 3, version: 6});
    server.set(14, {id: 14, statusId: 3, version: 5});
  });

  assert.deepEqual([...chains.values()].map(chain => chain.version()), [4, 4, 4]);
  client.clear();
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

const stages = [{id: 10, name: '서류'}, {id: 20, name: '면접'}];
const fixed = {kind: 'fixed', date: '2026-12-19', time: '15:07:00', title: null, note: null, color: null};
const alwaysOpen = {kind: 'always_open', date: null, time: null, title: null, note: null, color: null};

function detail(overrides = {}) {
  return {id: 12, company: '이전 회사', role: '백엔드', statusId: 3, stages, sections: [], questions: [], version: 3, questionSetVersion: 6, ...overrides};
}

const view = overrides => applicationView(detail(overrides), statuses);
const stageEdits = [{id: 10, name: '서류'}, {id: 20, name: '면접'}];

test('지원 건 주소는 양의 안전 정수 서버 번호로 읽는다', () => {
  assert.equal(routeId('12'), 12);
  for (const invalid of ['application-x', '0', '-1', ' 1', '1.2', '9e2', '9007199254740992', undefined]) {
    assert.equal(routeId(invalid), null);
  }
});

test('지원 건 목록과 상세에 상태 번호와 현재 이름·색·묶음을 표시한다', () => {
  const result = view();
  assert.deepEqual(
    [result.statusId, result.status, result.statusColor, result.statusGroup],
    [3, '서류 합격', 'purple', 'in_progress'],
  );
  const missing = view({statusId: 99});
  assert.deepEqual([missing.status, missing.statusColor, missing.statusGroup],
    ['상태 없음', 'gray', 'not_started']);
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

test('날짜 없이 마감 편집을 저장해도 상시·수시·채용 시 마감은 유지하고 날짜를 지정하면 고정 마감으로 바꾼다', () => {
  for (const kind of ['always_open', 'rolling', 'until_filled']) {
    const deadline = {...alwaysOpen, kind};
    const current = view({deadline});
    assert.deepEqual(basicsBody(current, {deadlineChanged: true}).deadline, deadline);
    const changed = basicsBody({...current, deadline: '2026-12-19'}, {deadlineChanged: true});
    assert.equal(changed.deadline.kind, 'fixed');
    assert.equal(changed.deadline.date, '2026-12-19');
  }
});

test('기본 정보에서 마감 방식만 바꿔도 날짜·시각·메모를 빼고 선택한 방식으로 저장한다', () => {
  const current = view({deadline: {...fixed, note:'제출 전 확인'}});
  assert.deepEqual(postingRequests(current, {deadlineKind:'rolling'})[0].body.deadline, {kind:'rolling'});
  const rolling = view({deadline: {kind:'rolling'}});
  assert.deepEqual(postingRequests(rolling, {deadlineKind:'always_open'})[0].body.deadline, {kind:'always_open'});
  assert.equal(postingRequests(rolling, {deadlineKind:'unknown'})[0].body.deadline, null);
  assert.equal(postingRequests(rolling, {deadlineKind:'fixed', deadline:'2026-12-19'})[0].body.deadline.kind, 'fixed');
  const legacy = view({deadline: {...alwaysOpen, kind:'until_filled'}});
  assert.deepEqual(postingRequests(legacy, {deadlineKind:'until_filled'}), []);
  assert.equal(postingRequests(legacy, {company:'새 회사', deadlineKind:'until_filled'})[0].body.deadline.kind, 'until_filled');
  assert.equal(postingRequests(legacy, {deadlineKind:'unknown'})[0].body.deadline, null);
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

test('지우고 같은 이름으로 새로 추가한 전형은 id null로 보내고 상태 변경 요청을 만들지 않는다', () => {
  const edited = [stageEdits[0], {id: null, name: '면접'}];
  const current = {...view(), serverStatus: 'in_progress', currentStageId: 20};
  assert.deepEqual(postingRequests(current, {stages: edited}), [{kind: 'stages', stages: edited}]);
});

test('서버와 같은 값을 저장하는 공고 수정은 요청을 보내지 않는다', () => {
  const current = view({deadline: fixed, questions: [{id: 40, prompt: '문항', limit: null}]});
  assert.deepEqual(postingRequests(current, {...current, stages: stageEdits}), []);
});

test('공고 기본 정보는 편집을 시작한 상세 버전으로 보내며 더 오래된 본문은 덮어쓰지 않는다', async () => {
  const calls = [];
  const api = applicationsApi(async (_method, _path, _body, version) => {
    calls.push(version);
    return {version: version + 1};
  });
  const application = createVersionChain(1);
  const detail = view({version:2});
  const changes = postingRequests(detail, {company:'변경'});
  await savePostingRequests(api, detail.id, changes, {application});
  assert.deepEqual(calls, [2]);
  await assert.rejects(savePostingRequests(api, detail.id, changes, {application}), {status:409});
  assert.deepEqual(calls, [2]);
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
    'update', 'sections', 'stages', 'deleteQuestion', 'addQuestion', 'updateQuestion', 'orderQuestions',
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
  ]);
  assert.deepEqual(calls[6].body, {ids: [70, 41]});
});

function editDeadline(t, serverVersion) {
  const client = new QueryClient();
  t.after(() => client.clear());
  const cached = {id:12, version:4, company:'이전 회사', role:'개발', sourceUrl:'https://old.example', stages:[]};
  client.setQueryData(applicationKey(12), cached);
  const latest = {...cached, version:serverVersion, company:'수정한 회사', sourceUrl:'https://new.example'};
  const calls = [];
  t.mock.method(auth, 'bindFetch', () => async (path, {method, headers, body}) => {
    calls.push({method, version:headers['If-Match'], body:body && JSON.parse(body)});
    return method === 'GET' ? Response.json(latest)
      : Response.json({...latest, version:6}, {headers:{ETag:'"6"'}});
  });
  let save;
  function Capture() {
    save = useApplication(null, statuses, new Map()).saveFor(12);
    return null;
  }
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Capture)));
  const submit = () => save.basics(current => saveApplicationEvent(current, {deadline:true, date:'2026-12-21'}),
    {deadlineChanged:true, expectedVersion:5});
  return {calls, submit};
}

test('목록만 갱신된 탭에서 마감을 저장하면 다른 탭이 바꾼 회사명과 링크를 다시 읽어 보존한다', async t => {
  const {calls, submit} = editDeadline(t, 5);
  await submit();
  assert.deepEqual(calls.map(call => call.method), ['GET', 'PUT']);
  assert.equal(calls[1].version, '"5"');
  assert.equal(calls[1].body.company, '수정한 회사');
  assert.equal(calls[1].body.sourceUrl, 'https://new.example');
  assert.equal(calls[1].body.deadline.date, '2026-12-21');
});

test('마감 편집을 시작한 뒤 다시 바뀐 상세는 편집 기준으로 올리지 않고 충돌로 처리한다', async t => {
  const {calls, submit} = editDeadline(t, 6);
  await assert.rejects(submit(), {status:409});
  assert.deepEqual(calls.map(call => call.method), ['GET']);
});

test('상세와 달력에서 열어 둔 마감 일정은 원래 지원 건 버전을 가진다', () => {
  assert.equal(applicationDeadline({id:12, version:5, deadline:'2026-12-20'}).version, 5);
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

test('화면에 이동된 지원 건의 새 버전이 보이면 기존 저장 순서에서도 그 버전으로 변경한다', async () => {
  const chain = createVersionChain(2);
  const versions = [];
  const save = async version => {
    versions.push(version);
    return {version: version + 1};
  };

  await Promise.all([chain.run(save, 4), chain.run(save, 4)]);

  assert.deepEqual(versions, [4, 5]);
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
