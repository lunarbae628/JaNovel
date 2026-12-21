import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider, QueryObserver} from '@tanstack/react-query';
import {auth} from '../src/auth.js';
import {chatApi, chatKey} from '../src/chat-api.js';
import {experienceKey} from '../src/experiences.js';
import {serverRequest} from '../src/server-api.js';
import {useChat} from '../src/use-chat.js';
import useWritingChat from '../src/components/use-writing-chat.js';

const question = {questionId:17};
const exchange = {
  user:{id:11, clientId:'turn', role:'user', text:'질문'},
  assistant:{id:12, clientId:'turn:reply', role:'assistant', text:'답변', candidatesStatus:'pending'},
};

function chat(client, thread, record, plannedIds) {
  let result;
  function Consumer() {result = record ? useWritingChat(thread.questionId, record, true, plannedIds) : useChat(thread); return null;}
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Consumer)));
  return result;
}

test('문항별 모델 선택을 초안과 첨삭에 적용하고 기본값과 다른 계정·대화에 전파하지 않는다', async t => {
  const client = new QueryClient();
  const other = new QueryClient();
  t.after(() => {client.clear(); other.clear();});
  const requests = [];
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json(exchange);
  });
  const writing = () => chat(client, question, {kind:'draft', id:1, text:'본문'});
  writing().setModel('gpt-6-luna');
  await writing().requestDraft(['exp-1']);
  await writing().requestChat('다듬어 줘');
  assert.equal(chat(other, question).model, '');
  assert.equal(chat(client, {questionId:18}).model, '');
  assert.equal(chat(client, 'experience').model, '');
  writing().setModel('');
  await writing().requestChat('기본값');
  assert.deepEqual(requests.map(r => r.model), ['gpt-6-luna', 'gpt-6-luna', undefined]);
  assert.equal('model' in requests[2], false);
});

test('일회성 초안 선택은 같은 배치에서만 다시 전송하고 배치 정보는 채팅 서버에 보내지 않는다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const requests = [];
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    requests.push(JSON.parse(init.body));
    throw new TypeError('연결 끊김');
  });
  const writing = ids => chat(client, question, {kind:'draft', id:1, text:''}, ids);
  await writing(['saved']).requestDraft(['once']);
  assert.deepEqual(writing(['saved']).failure.request.experienceIds, ['once']);
  await writing(['saved']).retry();
  assert.deepEqual(requests[1], requests[0]);
  assert.equal('plannedIds' in requests[0], false);
  assert.equal(writing(['new']).failure, null);
  assert.equal(writing(['new']).retry(), null);
  await writing(['new']).requestDraft(['once']);
  assert.equal(requests.length, 3);
  assert.notEqual(requests[2].clientId, requests[0].clientId);
});

test('다시 시도는 기존 모델과 키를 유지하고 모델을 바꿔 보내면 새 요청으로 처리한다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const requests = [];
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    requests.push(JSON.parse(init.body));
    throw new TypeError('연결 끊김');
  });
  for (const thread of [question, 'experience']) {
    requests.length = 0;
    const get = () => chat(client, thread, thread === question ? {kind:'draft', id:1, text:''} : null);
    const send = () => thread === question ? get().requestChat('교정') : get().send({text:'교정'});
    get().setModel('gpt-6-luna');
    await send();
    await send();
    get().setModel('gpt-6.2-sol');
    await get().retry();
    await send();
    assert.equal(requests[0].model, 'gpt-6-luna');
    assert.deepEqual(requests[1], requests[0]);
    assert.deepEqual(requests[2], requests[0]);
    assert.equal(requests[3].model, 'gpt-6.2-sol');
    assert.notEqual(requests[3].clientId, requests[0].clientId);
  }
});

test('연속으로 실패한 채팅은 문항별로 다시 시도할 수 있고 대화를 지우면 함께 사라진다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const requests = [];
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    if (init.method === 'DELETE') return new Response(null, {status:204});
    requests.push(JSON.parse(init.body));
    if (requests.length <= 3) throw new TypeError('연결 끊김');
    return Response.json(exchange);
  });
  const writing = () => chat(client, question, {kind:'draft', id:1, text:'본문'});
  await writing().requestChat('첫 질문');
  await writing().requestChat('다음 질문');
  await writing().proofread();
  assert.deepEqual(writing().failedMessages.map(item => item.request.text), ['첫 질문', '다음 질문']);
  assert.deepEqual(chat(client, {questionId:18}).failedMessages, []);
  await writing().retryMessage(requests[0].clientId);
  assert.deepEqual(requests[0], requests[3]);
  assert.deepEqual(writing().failedMessages.map(item => item.request.text), ['다음 질문']);
  await writing().clear();
  assert.deepEqual(writing().failedMessages, []);
});

test('문항과 내 경험 대화의 경로를 나누고 선택한 경험의 ID만 전송한다', async t => {
  const requests = [];
  const timeouts = [];
  t.mock.method(AbortSignal, 'timeout', ms => {timeouts.push(ms); return new AbortController().signal;});
  const api = chatApi(serverRequest(async (path, init) => {
    requests.push([init.method, path, init.body ? JSON.parse(init.body) : null]);
    return Response.json([]);
  }));
  const input = {clientId:'turn', kind:'draft', text:'요청', baseText:'글', source:'draft:2',
    experienceIds:['exp-1'], experiences:[{title:'경험 내용'}], history:[{text:'이전 대화'}]};
  await api.list(question);
  await api.send(question, input);
  await api.clear(question);
  await api.list('experience');
  await api.send('experience', input);
  await api.clear('experience');
  await api.resolveCandidates(12, ['2']);
  assert.deepEqual(requests, [
    ['GET','/api/questions/17/chat',null],
    ['POST','/api/questions/17/chat',{clientId:'turn', responder:'janovel', kind:'draft', text:'요청', baseText:'글', source:'draft:2', experienceIds:['exp-1']}],
    ['DELETE','/api/questions/17/chat',null],
    ['GET','/api/experience-chat',null], ['POST','/api/experience-chat',{clientId:'turn', text:'요청', responder:'janovel'}],
    ['DELETE','/api/experience-chat',null], ['POST','/api/chat-messages/12/experience-candidates',{keys:['2']}],
  ]);
  assert.ok(timeouts[1] > 55_000 && timeouts[4] > 55_000);
  assert.equal(timeouts[0], 10_000);
  assert.deepEqual(chatKey(question), ['chat','question',17]);
  assert.deepEqual(chatKey('experience'), ['chat','experience']);
});

test('응답을 잃은 뒤 같은 요청 키로 재시도하고 이미 조회한 응답은 한 번만 표시한다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const requests = [];
  let stored;
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    requests.push(JSON.parse(init.body));
    const id = requests[0].clientId;
    if (!stored) {
      stored = {user:{...exchange.user, clientId:id}, assistant:{...exchange.assistant, clientId:id + ':reply'}};
      throw new TypeError('연결 끊김');
    }
    return Response.json(stored);
  });
  const request = {kind:'draft', text:'경험으로 쓰기', experienceIds:['exp-3']};
  assert.equal(await chat(client, question).send(request), null);
  const failed = chat(client, question);
  assert.deepEqual(failed.failure.request, {...request, responder:'janovel', clientId:requests[0].clientId});
  assert.ok(requests[0].clientId);
  client.setQueryData(chatKey(question), [stored.user, stored.assistant]);
  assert.deepEqual(await failed.retry(), stored);
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(chat(client, question).query.data, [stored.user, stored.assistant]);
  assert.equal(chat(client, question).failure, null);
});

test('문항과 계정을 옮겨도 대기 표시와 늦게 도착한 응답은 보낸 대화에만 남는다', async t => {
  const client = new QueryClient();
  const otherAccount = new QueryClient();
  t.after(() => {client.clear(); otherAccount.clear();});
  const response = Promise.withResolvers();
  let calls = 0;
  t.mock.method(auth, 'bindFetch', () => async () => {calls++; return response.promise;});
  const original = chat(client, question);
  const sent = original.send({clientId:'turn', kind:'chat', text:'질문'});
  assert.equal(chat(client, question).pending.text, '질문');
  assert.equal(chat(client, {questionId:19}).pending, null);
  assert.equal(chat(otherAccount, question).pending, null);
  assert.equal(original.send({kind:'chat', text:'중복 클릭'}), null);
  assert.equal(calls, 1);
  response.resolve(Response.json(exchange));
  await sent;
  assert.deepEqual(chat(client, question).query.data, [exchange.user, exchange.assistant]);
  assert.equal(chat(client, {questionId:19}).query.data, undefined);
  assert.equal(chat(otherAccount, question).query.data, undefined);
});

test('경험 길이 초과 응답은 선택한 ID와 서버 안내를 보존한다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const message = '고른 경험이 너무 길어 한 번에 보낼 수 없어요.';
  t.mock.method(auth, 'bindFetch', () => async () => Response.json({error:'CHAT_EXPERIENCE_TOO_LONG', message}, {status:400}));
  await chat(client, question).send({kind:'draft', text:'요청', experienceIds:['e-1']});
  const {failure} = chat(client, question);
  assert.deepEqual(failure.request.experienceIds, ['e-1']);
  assert.equal(failure.message, message);
  assert.equal(failure.code, 'CHAT_EXPERIENCE_TOO_LONG');
});

test('후보를 저장하면 경험을 다시 조회하고 대화를 지워도 경험은 캐시에 남는다', async t => {
  const client = new QueryClient({defaultOptions:{queries:{staleTime:Infinity, retry:false}}});
  client.setQueryData(chatKey('experience'), [exchange.user, exchange.assistant]);
  client.setQueryData(experienceKey, []);
  const saved = [{clientId:'chat-12-1', title:'저장된 경험'}];
  const observer = new QueryObserver(client, {queryKey:experienceKey, queryFn:async () => saved});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  t.mock.method(auth, 'bindFetch', () => async (path, init) => init.method === 'DELETE'
    ? new Response(null, {status:204}) : Response.json({status:'saved', created:0, skipped:0}));
  const current = chat(client, 'experience');
  await current.resolveCandidates(12, ['1']);
  assert.equal(chat(client, 'experience').query.data[1].candidatesStatus, 'saved');
  assert.deepEqual(client.getQueryData(experienceKey), saved);
  await current.clear();
  assert.deepEqual(chat(client, 'experience').query.data, []);
  assert.deepEqual(client.getQueryData(experienceKey), saved);
});

test('늦게 재시도한 응답이 최근 200개 밖이면 최신 대화 순서를 유지한다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const recent = Array.from({length:200}, (_, index) => ({id:100 + index, clientId:'new-' + index}));
  client.setQueryData(chatKey(question), recent);
  t.mock.method(auth, 'bindFetch', () => async () => Response.json(exchange));
  await chat(client, question).send({clientId:'turn', kind:'chat', text:'질문'});
  assert.deepEqual(client.getQueryData(chatKey(question)), recent);
});

test('다른 탭에서 삭제한 대화는 새 답변이 보인 뒤 서버 목록으로 동기화한다', async t => {
  const client = new QueryClient({defaultOptions:{queries:{staleTime:Infinity, retry:false}}});
  const key = chatKey(question);
  const deleted = {id:1, clientId:'deleted'};
  const latest = [{id:9, clientId:'other-tab'}, exchange.user, exchange.assistant];
  const delayed = Promise.withResolvers();
  const api = chatApi(serverRequest());
  t.mock.method(auth, 'bindFetch', () => async (path, {method}) =>
    method === 'POST' ? Response.json(exchange) : delayed.promise);
  client.setQueryData(key, [deleted]);
  const observer = new QueryObserver(client, {queryKey:key, queryFn:({signal}) => api.list(question, {signal})});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  await chat(client, question).send({clientId:'turn', kind:'chat', text:'질문'});
  assert.deepEqual(client.getQueryData(key), [deleted, exchange.user, exchange.assistant]);
  delayed.resolve(Response.json(latest));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.getQueryData(key), latest);
});

test('목록을 처음 읽는 중 보낸 메시지가 먼저 도착해도 기존 대화를 다시 불러온다', async t => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const original = {id:1, clientId:'old'};
  const delayed = Promise.withResolvers();
  let reads = 0;
  t.mock.method(auth, 'bindFetch', () => async (path, {method}) => {
    if (method === 'POST') return Response.json(exchange);
    if (++reads === 1) return delayed.promise;
    return Response.json([original, exchange.user, exchange.assistant]);
  });
  const api = chatApi(serverRequest());
  const observer = new QueryObserver(client, {queryKey:chatKey(question), queryFn:({signal}) => api.list(question, {signal})});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  await chat(client, question).send({clientId:'turn', kind:'chat', text:'질문'});
  delayed.resolve(Response.json([original]));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.getQueryData(chatKey(question)), [original, exchange.user, exchange.assistant]);
});

test('후보 저장과 겹친 목록 조회는 처리 상태와 다른 탭의 새 메시지를 함께 갱신한다', async t => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const key = chatKey('experience');
  const old = [exchange.user, exchange.assistant];
  const latest = [exchange.user, {...exchange.assistant, candidatesStatus:'saved'}, {id:16, clientId:'other-tab'}];
  client.setQueryData(key, old);
  const delayed = Promise.withResolvers();
  let reads = 0;
  t.mock.method(auth, 'bindFetch', () => async (path, {method}) => {
    if (method === 'POST') return Response.json({status:'saved', created:1, skipped:0});
    return ++reads === 1 ? delayed.promise : Response.json(latest);
  });
  const api = chatApi(serverRequest());
  const observer = new QueryObserver(client, {queryKey:key, queryFn:({signal}) => api.list('experience', {signal})});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  await chat(client, 'experience').resolveCandidates(12, ['1']);
  delayed.resolve(Response.json(old));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.getQueryData(key), latest);
});

test('지우기보다 늦게 돌아온 목록이 지운 대화를 복구하지 않는다', async t => {
  const client = new QueryClient();
  const key = chatKey('experience');
  const old = [exchange.user, exchange.assistant];
  client.setQueryData(key, old);
  const delayed = Promise.withResolvers();
  t.mock.method(auth, 'bindFetch', () => async (path, {method}) =>
    method === 'GET' ? delayed.promise : new Response(null, {status:204}));
  const api = chatApi(serverRequest());
  const observer = new QueryObserver(client, {queryKey:key, queryFn:({signal}) => api.list('experience', {signal})});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  await chat(client, 'experience').clear();
  delayed.resolve(Response.json(old));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.getQueryData(key), []);
});

test('문항 대화 전송은 AI 자리 대기와 응답을 합쳐 80초까지 기다린다', async () => {
  const calls = [];
  const api = chatApi(async (method, path, body, version, options) => {
    calls.push(options);
    return {body:exchange};
  });
  await api.send(question, {clientId:'turn', text:'질문', kind:'chat'});
  await api.send('experience', {clientId:'exp', text:'경험'});
  assert.deepEqual(calls.map(options => options.timeoutMs), [80_000, 80_000]);
});

test('브라우저 대기 시간이 지나면 무엇을 해야 하는지 알려 준다', async t => {
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(auth, 'bindFetch', () => async () => {
    throw new DOMException('signal timed out', 'TimeoutError');
  });
  await chat(client, question).send({kind:'chat', text:'요청'});
  assert.equal(chat(client, question).failure.message, '답변이 너무 오래 걸려 멈췄어요. 다시 보내 주세요.');
});

test('문항과 경험 대화는 응답자를 담아 내 PC의 Codex는 88초, JaNovel AI는 80초 기다린다',async()=>{
  const sent=[];
  const api=chatApi(async(method,path,body,version,options)=>{
    sent.push([body.responder,options.timeoutMs,body.model]);return {body:exchange};
  });
  for(const thread of [question,'experience']){
    await api.send(thread,{clientId:'pc',text:'질문',responder:'codex',model:'gpt-6-luna'});
    await api.send(thread,{clientId:'ai',text:'질문'});
  }
  assert.deepEqual(sent,Array(2).fill([['codex',88000,undefined],['janovel',80000,undefined]]).flat());
});

test('응답자는 계정 안에서 공유하며 연결이 끊겨도 다시 시도는 원래 응답자와 요청 키를 유지한다',async t=>{
  const client=new QueryClient(), other=new QueryClient();
  t.after(()=>{client.clear();other.clear();});
  const sent=[];
  t.mock.method(auth,'bindFetch',()=>async(path,init)=>{
    sent.push(JSON.parse(init.body));throw new TypeError('연결 끊김');
  });
  client.setQueryData(['device-connections'],[{agent:'codex',online:true}]);
  chat(client,question).setResponder('codex');
  assert.equal(chat(other,question).responder,'janovel');
  assert.equal(chat(client,'experience').responder,'codex');
  const writing=()=>chat(client,question,{kind:'draft',id:1,text:'본문'});
  await writing().requestFeedback();
  client.setQueryData(['device-connections'],[]);
  await writing().retry();
  assert.equal(sent[0].responder,'codex');
  assert.deepEqual(sent[1],sent[0]);
  await writing().requestFeedback();
  assert.equal(sent[2].responder,'janovel');
  assert.notEqual(sent[2].clientId,sent[0].clientId);
});
