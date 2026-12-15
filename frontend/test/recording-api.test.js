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

test('첫 녹음은 audio 파트에 담아 버전 0으로 PUT한다', async () => {
  const calls = [];
  const send = async (...args) => { calls.push(args); return {body: null, version: null}; };
  const blob = new Blob(['소리'], {type: 'audio/webm'});
  await recordingApi(send, 7, 'question-1').upload(blob, 0);
  assert.equal(calls.length, 1);
  const [method, path, body, version] = calls[0];
  assert.equal(version, 0);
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

test('조회한 녹음 버전으로 교체하고 업로드 응답의 새 버전으로 삭제한다', async () => {
  const first = '0c037b41-9d1f-499c-8715-641ad85736c9';
  const second = '3805bc60-2fad-4296-b568-5d19ae3cae93';
  const writes = [];
  const send = serverRequest(async (path, {method, headers}) => {
    if (method === 'GET') return Response.json({url: 'https://storage.example/a', expiresAt: '2099-12-04T01:05:00Z', version: first});
    writes.push([method, path, headers['If-Match']]);
    return new Response(null, {status: 204, headers: method === 'PUT' ? {ETag: '"' + second + '"'} : {}});
  });
  const api = recordingApi(send, 7, 'question-1');
  const link = await api.link();
  const version = await saveRecording({server: {api, ensureQuestionSynced: async () => {}}, blob: new Blob(['소리']), version: link.version});
  await api.remove(version);
  assert.deepEqual(writes, [['PUT', PATH, '"' + first + '"'], ['DELETE', PATH, '"' + second + '"']]);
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
  assert.deepEqual(attachments.calls, []);
});

test('질문 저장이 실패하면 업로드와 브라우저 저장을 하지 않는다', async () => {
  const attachments = fakeAttachments();
  let uploaded = false;
  const server = {
    ensureQuestionSynced: async () => { throw new Error('질문을 먼저 저장하지 못했어요.'); },
    api: {upload: async () => { uploaded = true; }},
  };
  const blob = new Blob(['a']);
  await assert.rejects(saveRecording({server, blob, duration: 3, storageKey: 'key', attachments}), {message: '질문을 먼저 저장하지 못했어요.'});
  assert.equal(uploaded, false);
  assert.deepEqual(attachments.calls, []);
});

test('업로드 실패도 브라우저 저장소를 호출하지 않는다', async () => {
  const attachments = fakeAttachments();
  const blob = new Blob(['a']);
  const server = {ensureQuestionSynced: async () => {}, api: {upload: async () => { throw Object.assign(new Error('저장소'), {status: 503}); }}};
  const error = await saveRecording({server, blob, duration: 4, storageKey: 'key', attachments}).catch(problem => problem);
  assert.equal(error.status, 503);
  assert.equal(error.kept, undefined);
  assert.deepEqual(attachments.calls, []);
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

test('업로드 한 번 실패 후 같은 Blob으로 다시 보낼 수 있다',async()=>{
  const blob=new Blob(['녹음']);const sent=[];
  const server={ensureQuestionSynced:async()=>{},api:{upload:async value=>{sent.push(value);if(sent.length===1)throw Error('연결 실패');}}};
  await assert.rejects(saveRecording({server,blob}));await saveRecording({server,blob});
  assert.equal(sent[0],blob);assert.equal(sent[1],blob);
});
