import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider, QueryObserver} from '@tanstack/react-query';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {experienceKey} from '../src/experiences.js';
import {auth} from '../src/auth.js';

test('경험 목록과 빈 화면 양쪽에서 AI와 정리하기를 열 수 있다', async t => {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  const {default:Experiences} = await vite.ssrLoadModule('/src/pages/Experiences.jsx');
  for (const data of [[], [{clientId:'one', category:'project', title:'검색 개선'}]]) {
    const html = renderToStaticMarkup(createElement(Experiences, {experiences:{query:{data}}, navigate:() => {}}));
    assert.match(html, /<button[^>]*>[^]*?AI와 정리하기<\/button>/);
  }
});

test('정리 대화에서 고른 후보를 목록에 반영하고 대화를 지워도 경험은 남긴다', async t => {
  const {useChat} = await import('../src/use-chat.js');
  const {chatKey} = await import('../src/chat-api.js');
  const client = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:Infinity}}});
  const key = chatKey('experience');
  const message = {id:5, clientId:'answer', candidatesStatus:'pending', role:'assistant'};
  const experience = {clientId:'chat-5-1', title:'검색 개선'};
  client.setQueryData(key, [message]);
  client.setQueryData(experienceKey, []);
  const observer = new QueryObserver(client, {queryKey:experienceKey, queryFn:async () => [experience]});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    if (path === '/api/chat-messages/5/experience-candidates' && init.method === 'POST')
      return Response.json({status:'saved', created:1, skipped:0});
    assert.equal(path, '/api/experience-chat');
    assert.equal(init.method, 'DELETE');
    return new Response(null, {status:204});
  });
  let chat;
  function Screen() {chat = useChat('experience'); return null;}
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Screen)));
  await chat.resolveCandidates(5, ['1']);
  assert.equal(client.getQueryData(key)[0].candidatesStatus, 'saved');
  assert.deepEqual(client.getQueryData(experienceKey), [experience]);
  await chat.clear();
  assert.deepEqual(client.getQueryData(key), []);
  assert.deepEqual(client.getQueryData(experienceKey), [experience]);
});

test('정리 대화 응답이 끊긴 뒤 같은 글로 보내기를 다시 눌러도 처음 요청 키를 유지한다', async t => {
  const {useChat} = await import('../src/use-chat.js');
  const {chatKey} = await import('../src/chat-api.js');
  const client = new QueryClient();
  client.setQueryData(chatKey('experience'), []);
  t.after(() => client.clear());
  const ids = [];
  t.mock.method(auth, 'bindFetch', () => async (path, init) => {
    const {clientId} = JSON.parse(init.body);
    ids.push(clientId);
    if (ids.length === 1) throw new TypeError('응답 연결 끊김');
    return Response.json({user:{id:1,clientId},assistant:{id:2,clientId:clientId+':reply'}});
  });
  let chat;
  function Screen() {chat = useChat('experience'); return null;}
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Screen)));
  assert.equal(await chat.send({text:'같은 경험'}), null);
  assert.ok(await chat.send({text:'같은 경험'}));
  assert.equal(ids[0], ids[1]);
});
