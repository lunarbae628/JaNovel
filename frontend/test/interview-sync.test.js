import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication, seedStore} from '../src/seed.js';
import {isInterview} from '../src/interview.js';
import {validateStore} from '../src/model.js';
import {applyServerInterview, interviewBody, isQuestionSynced, needsInterviewPush} from '../src/interview-sync.js';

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
