import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {QueryClient} from '@tanstack/react-query';
import {renderToStaticMarkup} from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import {serverRequest} from '../src/server-api.js';
import {experiencePlanApi, shouldStartPlan, createPlanHistory, editPlan,
  eligibleRecommendations, planChanged, draftExperiences, stalePlan, changedQuestions, planWithWriting,
  saveExperiencePlan, planBusy, draftExperienceIds} from '../src/experience-plan.js';

const application = {id:6, company:'회사', role:'개발', questionSetVersion:5};
const question = {questionId:18, prompt:'기술 문제', charLimit:null, hasWriting:false, experienceIds:[], recommendation:null};
const other = {...question, questionId:3, prompt:'지원 동기', charLimit:500};
const plan = {version:2, questionSetVersion:5, started:false, questions:[question, other]};
const first = {id:'r1', questionId:18, experienceId:'exp-a', reason:'재현', postingQuote:'저장', insight:'', experienceQuote:'복구'};
const second = {...first, id:'r2', questionId:3, experienceId:'exp-b'};
const experiences = [{clientId:'exp-b', title:'지원'}, {clientId:'exp-a', title:'기술'}];
const suggested = {...question, experienceIds:['exp-a'], recommendation:first};

test('문항이 있는 실제 지원 건을 처음 쓸 때만 배치 창을 연다', () => {
  assert.equal(shouldStartPlan(application, plan), true);
  assert.equal(shouldStartPlan({...application, id:'template'}, plan), false);
  assert.equal(shouldStartPlan({...application, role:'  '}, plan), false);
  assert.equal(shouldStartPlan(application, {...plan, started:true}), false);
  assert.equal(shouldStartPlan(application, {...plan, questions:[]}), false);
  assert.equal(shouldStartPlan(application, {...plan, questions:[{...question, hasWriting:true}]}), false);
  assert.equal(shouldStartPlan(application, {...plan, questions:[suggested]}), false);
  assert.equal(shouldStartPlan(application, {...plan, questionSetVersion:4}), false);
});

test('지원 건의 배치를 조회하고 모든 문항의 선택과 출처 ID만 추천과 저장 요청에 보낸다', async () => {
  const requests = [];
  const api = experiencePlanApi(serverRequest(async (path, {method, body}) => {
    requests.push([method, path, body && JSON.parse(body)]);
    if (method === 'POST') return Response.json({recommendations:[second]});
    if (method === 'PUT') return Response.json({...plan, version:3, started:true, questions:[suggested, other]});
    return Response.json(plan);
  }), 6);
  const loaded = await api.get();
  assert.deepEqual(loaded, plan);
  assert.deepEqual(await api.recommend(loaded, [suggested, other]), [second]);
  const result = await api.save(loaded, [suggested, other]);
  assert.equal(result.version, 3);
  assert.deepEqual(result.questions[0].recommendation, first);
  const body = {version:2, questionSetVersion:5, questions:[
    {questionId:18, experienceIds:['exp-a'], recommendationId:'r1'},
    {questionId:3, experienceIds:[], recommendationId:null},
  ]};
  assert.deepEqual(requests, [
    ['GET','/api/applications/6/experience-plan',undefined],
    ['POST','/api/applications/6/experience-plan/recommendations',body],
    ['PUT','/api/applications/6/experience-plan',body],
  ]);
});

test('자동 추천 후 건너뛰면 원래의 빈 배치만 보낸다', async () => {
  let sent;
  const api = experiencePlanApi(serverRequest(async (_, {body}) => {
    sent = JSON.parse(body);
    return Response.json({...plan, started:true});
  }), 6);
  const initial = editPlan(createPlanHistory(plan.questions), {type:'auto', recommendations:[first]});
  assert.deepEqual(initial.rows[0], suggested);
  assert.equal(planChanged(initial), false);
  await api.save(plan);
  assert.deepEqual(sent.questions, [
    {questionId:18, experienceIds:[], recommendationId:null},
    {questionId:3, experienceIds:[], recommendationId:null},
  ]);
});

test('저장이 충돌하면 바뀐 선택을 유지한 채 409를 호출자에게 전한다', async () => {
  const api = experiencePlanApi(serverRequest(async () => Response.json({error:'CONFLICT'}, {status:409})), 6);
  const history = editPlan(createPlanHistory(plan.questions), {type:'select', ids:[['exp-b'], []]});
  await assert.rejects(api.save(plan, history.rows), {status:409});
  assert.deepEqual(history.rows[0].experienceIds, ['exp-b']);
  assert.equal(planChanged(history), true);
});

test('요청 도중 직접 고르고 뺀 문항은 비어 있어도 늦게 온 추천으로 채우지 않는다', () => {
  const original = createPlanHistory(plan.questions);
  const picked = editPlan(original, {type:'select', ids:[['exp-a'], []]});
  const removed = editPlan(picked, {type:'select', ids:[[], []]});
  const eligible = eligibleRecommendations(removed, original, [second, first], experiences);
  assert.deepEqual(eligible, [second]);
  const result = editPlan(removed, {type:'auto', recommendations:eligible});
  assert.deepEqual(result.rows.map(row => row.experienceIds), [[], ['exp-b']]);
  const undone = editPlan(result, {type:'undo'});
  assert.deepEqual(undone.rows.map(row => row.experienceIds), [['exp-a'], ['exp-b']]);
  assert.equal(undone.rows[0].recommendation, null);
  assert.deepEqual(undone.rows[1].recommendation, second);
});

test('추천은 본문이 있거나 이미 고른 문항과 사라진 경험을 건너뛰고 선택한 항목만 추가한다', () => {
  const history = createPlanHistory([{...question, hasWriting:true}, other]);
  assert.deepEqual(eligibleRecommendations(history, history, [first, second], experiences), [second]);
  assert.deepEqual(eligibleRecommendations(history, history, [second], []), []);
  const picked = editPlan(history, {type:'accept', recommendations:[second]});
  assert.deepEqual(picked.rows.map(row => row.experienceIds), [[], ['exp-b']]);
  assert.deepEqual(eligibleRecommendations(picked, picked, [first, second], experiences), []);
  assert.equal(editPlan(picked, {type:'undo'}).rows[1].recommendation, null);
});

test('다른 문항에 추가해도 기존 추천은 남고 중복 이동은 양쪽 모두 그대로 둔다', () => {
  const initial = createPlanHistory([suggested, other]);
  const copied = editPlan(initial, {type:'move', from:-1, to:1, id:'exp-a'});
  assert.deepEqual(copied.rows[0], suggested);
  assert.deepEqual(copied.rows[1], {...other, experienceIds:['exp-a']});
  const duplicate = editPlan(copied, {type:'move', from:0, to:1, id:'exp-a'});
  assert.equal(duplicate, copied);
});

test('직접 옮기고 원위치하면 수동 선택이고 되돌리기와 다시 실행은 추천 근거까지 복원한다', () => {
  const initial = createPlanHistory([suggested, other]);
  const moved = editPlan(initial, {type:'move', from:0, to:1, id:'exp-a'});
  assert.deepEqual(moved.rows, [question, {...other, experienceIds:['exp-a']}]);
  const returned = editPlan(moved, {type:'select', ids:[['exp-a'], []]});
  assert.equal(returned.rows[0].recommendation, null);
  assert.equal(planChanged(returned), true);
  const undone = editPlan(editPlan(returned, {type:'undo'}), {type:'undo'});
  assert.equal(planChanged(undone), false);
  assert.deepEqual(undone.rows[0], suggested);
  const again = editPlan(undone, {type:'redo'});
  assert.deepEqual(again.rows, moved.rows);
  const replaced = editPlan(undone, {type:'select', ids:[['exp-b'], []]});
  assert.equal(replaced.future.length, 0);
});

test('초안 기본 선택은 저장한 문항의 순서와 경험 식별자를 따르고 삭제된 항목은 제외한다', () => {
  assert.deepEqual(draftExperiences({...suggested, experienceIds:['exp-a','삭제','exp-b']}, experiences),
    [{clientId:'exp-a', title:'기술'}, {clientId:'exp-b', title:'지원'}]);
  assert.deepEqual(draftExperiences(other, experiences), []);
});

test('작성 화면에서 실제 배치만 보여 주고 AI가 고른 경험에만 출처를 표시한다', async t => {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false,
    optimizeDeps:{noDiscovery:true}, server:{middlewareMode:true, ws:false, hmr:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  const {PlannedExperiences} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
  const render = row => renderToStaticMarkup(createElement(PlannedExperiences, {row, contextQuery:{data:experiences}}));
  const html = render({...suggested, experienceIds:['exp-b','exp-a']});
  assert.match(html, /지원.*기술.*AI 추천/s);
  assert.equal(html.match(/AI 추천/g)?.length, 1);
  assert.match(html, /초안 만들기/);
  assert.doesNotMatch(render({...suggested, recommendation:null}), /AI 추천/);
  assert.doesNotMatch(render(question), /초안 만들기/);
  assert.match(render(question), /경험 추가/);
  assert.doesNotMatch(render({...suggested, experienceIds:['exp-a','삭제']}), /초안 만들기/);
});

test('추천 중 자료가 달라진 경우에는 수동 저장이 가능하고 배치 버전이 달라졌을 때만 저장을 막는다', () => {
  assert.equal(stalePlan(plan, undefined), false);
  assert.equal(stalePlan(plan, {...plan, version:3}), true);
  assert.equal(stalePlan(plan, {...plan, questionSetVersion:8}), true);
  assert.equal(stalePlan(plan, {...plan, started:true}), false);
});

test('충돌 후 서버 배치의 문항 삭제, 순서, 선택과 근거 변경을 ID로 구분한다', () => {
  const extra = {...question, questionId:25};
  const before = {...plan, questions:[question, other, extra]};
  const latest = {version:3, questionSetVersion:6, questions:[other, suggested, {...question, questionId:9}]};
  assert.deepEqual(changedQuestions(before, latest).map(item => [item.questionId, item.index, item.deleted]), [
    [3,0,false], [18,1,false], [9,2,false], [25,2,true],
  ]);
  assert.deepEqual(changedQuestions(plan, {...plan, questions:[question, {...other, prompt:'수정'}]}).map(item => item.questionId), [3]);
  assert.deepEqual(changedQuestions(plan, {...plan, version:3}), []);
  const manual = {...suggested, recommendation:null};
  assert.deepEqual(changedQuestions({...plan, questions:[suggested]}, {...plan, questions:[manual]}).map(item => item.questionId), [18]);
});

test('이미 입력한 글이 저장되기 전에도 현재 문항에는 추천을 넣지 않는다', () => {
  const open = planWithWriting(plan, 3, '쓰는 중');
  const current = createPlanHistory(open.questions);
  assert.deepEqual(eligibleRecommendations(current, current, [first, second], experiences), [first]);
  assert.equal(plan.questions[1].hasWriting, false);
  assert.equal(planWithWriting(plan, 18, '').questions[0].hasWriting, false);
});

test('경험 조회 중 골랐다 뺀 문항은 이후 자동 추천에서 빼고 명시적으로 요청할 때만 다시 추천한다', () => {
  const initial = createPlanHistory(plan.questions);
  const picked = editPlan(initial, {type:'select', ids:[['exp-a'], []]});
  const removed = editPlan(picked, {type:'select', ids:[[], []]});
  const recommendations = eligibleRecommendations(removed, removed, [first, second], experiences, true);
  assert.deepEqual(recommendations, [second]);
  const result = editPlan(removed, {type:'auto', recommendations});
  assert.deepEqual(result.rows[0], question);
  assert.deepEqual(editPlan(result, {type:'undo'}).rows[0], {...question, experienceIds:['exp-a']});
  assert.deepEqual(eligibleRecommendations(result, result, [first], experiences, false), [first]);
});

test('추천을 기다리며 다른 문항에 직접 넣은 경험은 중복 추천하지 않는다', () => {
  const original = createPlanHistory(plan.questions);
  const picked = editPlan(original, {type:'move', from:-1, to:1, id:'exp-a'});
  assert.deepEqual(eligibleRecommendations(picked, original, [first], experiences, true), []);
  assert.deepEqual(eligibleRecommendations(picked, original, [first], experiences, false), []);
});

test('문항 이동 중 도착한 배치 저장 결과를 지원 건 캐시에 반영하고 늦은 조회가 덮지 못하게 한다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const queryKey = ['experience-plan','account',6,5];
  client.setQueryData(queryKey, plan);
  const put = Promise.withResolvers();
  const get = Promise.withResolvers();
  const saved = {...plan, version:3, started:true, questions:[question,{...other, experienceIds:['exp-b']}]};
  const api = experiencePlanApi(serverRequest((_, {method}) => method === 'PUT' ? put.promise : get.promise), 6);
  const saving = saveExperiencePlan(client, queryKey, api, plan, saved.questions);
  const loading = client.fetchQuery({queryKey, queryFn:({signal}) => api.get(signal)}).catch(() => {});
  put.resolve(Response.json(saved));
  await saving;
  get.resolve(Response.json(plan));
  await loading;
  const next = client.getQueryData(queryKey);
  assert.equal(next.version, 3);
  assert.deepEqual(next.questions[1].experienceIds, ['exp-b']);
});

test('더 높은 배치 버전과 바뀐 문항 묶음 및 로그아웃으로 지운 캐시는 이전 저장 응답으로 채우지 않는다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const queryKey = ['experience-plan','account',6,5];
  const otherAccount = ['experience-plan','another',6,5];
  client.setQueryData(otherAccount, plan);
  const saved = {...plan, version:3, started:true, questions:[suggested,other]};
  for (const current of [{...plan, version:4}, {...plan, questionSetVersion:6}, undefined]) {
    client.setQueryData(queryKey, plan);
    const response = Promise.withResolvers();
    const api = experiencePlanApi(serverRequest(() => response.promise), 6);
    const saving = saveExperiencePlan(client, queryKey, api, plan, saved.questions);
    if (current) client.setQueryData(queryKey, current);
    else client.removeQueries({queryKey});
    response.resolve(Response.json(saved));
    await saving;
    assert.deepEqual(client.getQueryData(queryKey), current);
    assert.deepEqual(client.getQueryData(otherAccount), plan);
  }
});

test('배치 조회·저장 중에는 이전 선택으로 초안 요청을 열지 않고 공통 자소서와 조회 오류는 막지 않는다', () => {
  assert.equal(planBusy(true, {isPending:true}, false), true);
  assert.equal(planBusy(true, {data:plan, isFetching:true}, false), true);
  assert.equal(planBusy(true, {data:plan}, true), true);
  assert.equal(planBusy(true, {isError:true}, false), false);
  assert.equal(planBusy(false, {isPending:true}, false), false);
});

test('경험 선택을 열면 실패한 초안 요청의 선택을 우선하고 평소에는 문항에 저장한 배치를 쓴다', () => {
  const failure = {request:{kind:'draft', experienceIds:['exp-b']}};
  assert.deepEqual(draftExperienceIds(suggested, failure), ['exp-b']);
  assert.deepEqual(draftExperienceIds(suggested, null), ['exp-a']);
  assert.deepEqual(draftExperienceIds(undefined, null), []);
});

test('저장한 추천은 현재 문항 대신 당시 근거로 표시하고 새 추천에는 원문을 보여 준다', async t => {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false,
    optimizeDeps:{noDiscovery:true}, server:{middlewareMode:true, ws:false, hmr:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  const {RecommendationDialog} = await vite.ssrLoadModule('/src/components/ExperiencePlanner.jsx');
  const savedRows = [{...suggested, prompt:'바뀐 문항'}, other];
  const rows = editPlan(createPlanHistory(savedRows), {type:'accept', recommendations:[second]}).rows;
  const byId = new Map(experiences.map(item => [item.clientId, item]));
  const render = props => renderToStaticMarkup(createElement(RecommendationDialog, {savedRows, byId, ...props}));
  const proof = render({rows, focus:0});
  assert.doesNotMatch(proof, /바뀐 문항/);
  assert.match(proof, /추천 당시 근거.*복구/s);
  assert.match(proof, /지원 동기/);
  const fresh = render({rows:savedRows, suggestions:[second]});
  assert.doesNotMatch(fresh, /추천 당시 근거/);
  assert.match(fresh, /지원 동기/);
});
