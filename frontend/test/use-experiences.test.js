import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider, QueryObserver} from '@tanstack/react-query';
import {auth} from '../src/auth.js';
import {experienceKey} from '../src/experiences.js';
import {useExperiences} from '../src/use-experiences.js';

test('목록 재조회가 실패해도 생성·수정·가져오기·삭제의 성공 응답을 캐시에 반영한다', async t => {
  const old = {clientId:'old', title:'이전 제목', version:1};
  const edited = {...old, title:'수정한 제목', version:2};
  const created = {clientId:'new', title:'새 경험', version:1};
  const imported = {clientId:'import', title:'가져온 경험', version:1};
  const client = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:Infinity}}});
  client.setQueryData(experienceKey, [old]);
  const offline = async () => {throw new Error('목록 조회 실패');};
  const observer = new QueryObserver(client, {queryKey:experienceKey, queryFn:offline});
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {unsubscribe(); client.clear();});
  t.mock.method(auth, 'bindFetch', () => async (path, {method}) => {
    if (method === 'GET') return offline();
    if (method === 'DELETE') return new Response(null, {status:204});
    if (method === 'POST') return Response.json({created:1, skipped:1, items:[edited, imported]});
    return Response.json(path.endsWith('/new') ? created : edited);
  });
  let contexts;
  function Consumer() {contexts = useExperiences({section:'experiences'}); return null;}
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Consumer)));
  await contexts.save({...created, version:0});
  assert.deepEqual(client.getQueryData(experienceKey), [old, created]);
  await contexts.save({...edited, version:1});
  assert.deepEqual(client.getQueryData(experienceKey), [edited, created]);
  await contexts.importItems([old, imported]);
  assert.deepEqual(client.getQueryData(experienceKey), [edited, created, imported]);
  await contexts.remove(edited);
  assert.deepEqual(client.getQueryData(experienceKey), [created, imported]);
  assert.equal(client.getQueryState(experienceKey).error.message, '목록 조회 실패');
});

test('안내를 닫은 뒤에는 내 경험이나 경험 선택을 열 때만 목록 조회를 활성화한다', () => {
  const client = new QueryClient();
  function Screen({options, expected}) {
    assert.equal(useExperiences(options).query.isEnabled, expected);
    return null;
  }
  for (const [options, expected] of [
    [{section:'schedule', introClosed:true}, false],
    [{section:'write', introClosed:true}, false],
    [{section:'schedule', introClosed:false}, true],
    [{section:'experiences', introClosed:true}, true],
    [{pickingExperience:true}, true],
  ]) {
    renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Screen, {options, expected})));
  }
  client.clear();
});
