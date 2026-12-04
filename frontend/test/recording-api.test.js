import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureQuestionSynced, recordingApi, recordingErrorMessage, saveRecording} from '../src/recording-api.js';
import {serverRequest} from '../src/server-api.js';

const PATH = '/api/applications/7/interview/questions/question-1/recording';
const notFound = code => Object.assign(new Error('없음'), {status: 404, code});

function fakeAttachments() {
  const saved = new Map();
  const calls = [];
  return {saved, calls,
    put: async (key, value) => { calls.push(['put', key]); saved.set(key, value); },
    delete: async key => { calls.push(['delete', key]); saved.delete(key); }};
}

test('녹음 올리기는 audio 파트에 담아 PUT한다', async () => {
  const calls = [];
  const send = async (...args) => { calls.push(args); return {body: null, version: null}; };
  const blob = new Blob(['소리'], {type: 'audio/webm'});
  await recordingApi(send, 7, 'question-1').upload(blob);
  assert.equal(calls.length, 1);
  const [method, path, body] = calls[0];
  assert.equal(method, 'PUT');
  assert.equal(path, PATH);
  assert.ok(body instanceof FormData);
  const part = body.get('audio');
  assert.equal(part.name, 'recording');
  assert.equal(part.type, 'audio/webm');
  assert.equal(await part.text(), '소리');
});

test('multipart 본문은 Content-Type을 정하지 않고 그대로 보낸다', async () => {
  const requests = [];
  const fetch = async (path, init) => { requests.push({path, init}); return new Response(null, {status: 204}); };
  const form = new FormData();
  form.append('audio', new Blob(['a']), 'recording');
  const result = await serverRequest(fetch)('PUT', PATH, form);
  assert.equal(result.body, null);
  assert.equal(requests[0].init.body, form);
  assert.equal(requests[0].init.headers['Content-Type'], undefined);
  assert.equal(requests[0].init.keepalive, false);
});

test('JSON 본문은 지금처럼 JSON으로 보낸다', async () => {
  const requests = [];
  const fetch = async (path, init) => { requests.push(init); return new Response('{"ok":true}', {status: 200, headers: {ETag: '"3"'}}); };
  const result = await serverRequest(fetch)('PUT', '/api/applications/7', {company: '회사'}, 2);
  assert.equal(requests[0].body, '{"company":"회사"}');
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.equal(requests[0].headers['If-Match'], '"2"');
  assert.deepEqual(result, {body: {ok: true}, version: 3});
});

test('녹음이 없으면 link는 null', async () => {
  const link = {url: 'https://storage.example/recording?sig=1', expiresAt: '2026-12-04T01:05:00Z'};
  assert.deepEqual(await recordingApi(async () => ({body: link}), 7, 'question-1').link(), link);
  assert.equal(await recordingApi(async () => { throw notFound('RECORDING_NOT_FOUND'); }, 7, 'question-1').link(), null);
  assert.equal(await recordingApi(async () => { throw notFound('INTERVIEW_QUESTION_NOT_FOUND'); }, 7, 'question-1').link(), null);
  await assert.rejects(recordingApi(async () => { throw Object.assign(new Error('저장소'), {status: 503}); }, 7, 'question-1').link(),
    {status: 503});
});

test('녹음 지우기는 DELETE를 보낸다', async () => {
  const calls = [];
  await recordingApi(async (...args) => { calls.push(args); return {body: null}; }, 7, 'question-1').remove();
  assert.deepEqual(calls, [['DELETE', PATH]]);
});

test('질문이 서버에 없으면 업로드 전에 면접 준비를 먼저 보낸다', async () => {
  const order = [];
  const attachments = fakeAttachments();
  const server = {
    ensureQuestionSynced: async () => { order.push('ensure'); },
    api: {upload: async () => { order.push('upload'); }},
  };
  await saveRecording({server, blob: new Blob(['a']), duration: 3, storageKey: 'key', attachments});
  assert.deepEqual(order, ['ensure', 'upload']);
  assert.deepEqual(attachments.calls, [['delete', 'key']]);
});

test('질문을 서버에 올리지 못하면 업로드하지 않고 녹음을 브라우저에 남긴다', async () => {
  const attachments = fakeAttachments();
  let uploaded = false;
  const server = {
    ensureQuestionSynced: async () => { throw new Error('질문을 먼저 저장하지 못했어요.'); },
    api: {upload: async () => { uploaded = true; }},
  };
  const blob = new Blob(['a']);
  await assert.rejects(saveRecording({server, blob, duration: 3, storageKey: 'key', attachments}), {message: '질문을 먼저 저장하지 못했어요.'});
  assert.equal(uploaded, false);
  assert.deepEqual(attachments.saved.get('key'), {blob, duration: 3});
});

test('업로드가 실패하면 녹음을 브라우저에 남긴다', async () => {
  const attachments = fakeAttachments();
  const blob = new Blob(['a']);
  const server = {ensureQuestionSynced: async () => {}, api: {upload: async () => { throw Object.assign(new Error('저장소'), {status: 503}); }}};
  const error = await saveRecording({server, blob, duration: 4, storageKey: 'key', attachments}).catch(problem => problem);
  assert.equal(error.status, 503);
  assert.equal(error.kept, true);
  assert.deepEqual(attachments.saved.get('key'), {blob, duration: 4});
  assert.deepEqual(attachments.calls, [['put', 'key']]);
});

test('브라우저에도 남기지 못하면 kept가 거짓이다', async () => {
  const server = {ensureQuestionSynced: async () => {}, api: {upload: async () => { throw new Error('끊김'); }}};
  const attachments = {put: async () => { throw new Error('IndexedDB'); }, delete: async () => {}};
  const error = await saveRecording({server, blob: new Blob(['a']), duration: 1, storageKey: 'key', attachments}).catch(problem => problem);
  assert.equal(error.message, '끊김');
  assert.equal(error.kept, false);
});

test('질문이 이미 서버에 있으면 면접 준비를 보내지 않는다', async () => {
  let synced = 0;
  const application = {interviewServer: {synced: {questions: [{id: 'q1'}]}}};
  await ensureQuestionSynced({application: () => application, questionId: 'q1', syncNow: async () => { synced++; }});
  assert.equal(synced, 0);
});

test('면접 준비를 보낸 뒤 최신 지원 건으로 다시 확인한다', async () => {
  let current = {interviewServer: null};
  const syncNow = async () => { current = {interviewServer: {synced: {questions: [{id: 'q1'}]}}}; };
  await ensureQuestionSynced({application: () => current, questionId: 'q1', syncNow});
});

test('보낸 뒤에도 질문이 서버에 없으면 오류를 던진다', async () => {
  let synced = 0;
  await assert.rejects(ensureQuestionSynced({application: () => ({interviewServer: null}), questionId: 'q1', syncNow: async () => { synced++; }}),
    {message: '질문을 먼저 저장하지 못했어요.'});
  assert.equal(synced, 1);
  await assert.rejects(ensureQuestionSynced({application: () => undefined, questionId: 'q1', syncNow: async () => {}}),
    {message: '질문을 먼저 저장하지 못했어요.'});
});

test('녹음 오류 문구는 서버가 알려 준 이유를 먼저 보인다', () => {
  assert.equal(recordingErrorMessage(Object.assign(new Error('녹음은 10MB까지 올릴 수 있어요.'),
    {status: 413, code: 'RECORDING_TOO_LARGE', body: {message: '녹음은 10MB까지 올릴 수 있어요.'}})), '녹음은 10MB까지 올릴 수 있어요.');
  assert.equal(recordingErrorMessage(Object.assign(new Error('질문을 먼저 저장하지 못했어요.'), {code: 'QUESTION_NOT_SYNCED'})),
    '질문을 먼저 저장하지 못했어요.');
  assert.equal(recordingErrorMessage(Object.assign(new Error('x'), {status: 503, body: {message: '저장소'}})), '녹음을 올리지 못했어요. 다시 시도해 주세요.');
  assert.equal(recordingErrorMessage(new TypeError('Failed to fetch')), '녹음을 올리지 못했어요. 다시 시도해 주세요.');
});

test('상세 저장 flush가 끝난 뒤 질문 존재를 확인하고 충돌이면 녹음을 보내지 않는다', async () => {
  const gate=Promise.withResolvers(); let saved={questions:[]}, done=false;
  const ensuring=ensureQuestionSynced({questionId:'q1',flush:async()=>{await gate.promise;saved={questions:[{id:'q1'}]};},saved:()=>saved}).then(()=>{done=true;});
  await Promise.resolve(); assert.equal(done,false); gate.resolve(); await ensuring;
  await assert.rejects(ensureQuestionSynced({questionId:'q1',flush:async()=>{throw Object.assign(new Error('충돌'),{status:409});},saved:()=>saved}),{status:409});
});
