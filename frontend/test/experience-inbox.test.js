import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {auth} from '../src/auth.js';
import {experienceKey} from '../src/experiences.js';

const items = [{id:1,category:'project',title:'One'}, {id:2,category:'project',title:'Two'}];
const existing = [{clientId:'old',category:'project',title:'Two'}];

async function load(t, path) {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(() => vite.close());
  return vite.ssrLoadModule(path);
}

test('받은 경험이 있을 때만 내 경험 위에 개수와 열기가 보인다', async t => {
  const {default:Experiences} = await load(t, '/src/pages/Experiences.jsx');
  const render = data => renderToStaticMarkup(createElement(Experiences, {
    experiences:{query:{data:[]}}, inbox:{query:{data}},
  }));
  assert.match(render(items), /받은 경험 2개[^]*?열기/);
  assert.doesNotMatch(render([]), /받은 경험 0개/);
});

test('이미 있는 항목은 중복으로 표시하고 처음에 체크하지 않는다', async t => {
  const {InboxPreview} = await load(t, '/src/components/ExperienceInbox.jsx');
  const html = renderToStaticMarkup(createElement(InboxPreview, {items,existing}));
  assert.match(html, /이미 있음/);
  assert.equal(html.match(/checked=""/g)?.length, 1);
  assert.match(html, /One 저장 선택"[^>]*checked/);
  assert.match(html, /선택한 1개 저장/);
});

test('선택한 항목을 저장한 뒤 나머지 지우기는 미리보기를 연 뒤 도착한 항목을 보존한다', async t => {
  const {useExperienceInbox,inboxKey} = await import('../src/use-experience-inbox.js');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(inboxKey, items);
  client.setQueryData(experienceKey, existing);
  const saved = {...items[0],clientId:'inbox-1',version:1};
  const newer = {...items[0],id:3};
  t.mock.method(auth, 'bindFetch', () => async (path, {method,body}) => {
    if (method === 'POST') {
      assert.equal(path, '/api/experience-inbox/accept');
      assert.deepEqual(JSON.parse(body).ids, [1]);
      return Response.json({created:1, skipped:0, items:[saved]});
    }
    assert.equal(path, '/api/experience-inbox');
    assert.equal(method, 'DELETE');
    assert.deepEqual(JSON.parse(body).ids, [2]);
    return new Response(null, {status:204});
  });
  let inbox;
  function Screen() {inbox = useExperienceInbox(true); return null;}
  renderToStaticMarkup(createElement(QueryClientProvider, {client}, createElement(Screen)));
  await inbox.accept([1]);
  assert.deepEqual(client.getQueryData(experienceKey), [...existing,saved]);
  assert.deepEqual(client.getQueryData(inboxKey), [items[1]]);
  client.setQueryData(inboxKey,[newer,items[1]]);
  await inbox.discard([2]);
  assert.deepEqual(client.getQueryData(inboxKey), [newer]);
});

test('연결 안내에서 서버 주소 복사와 두 서비스 등록 순서 아래에 붙여넣기가 보인다', async t => {
  const {ConnectionGuide} = await load(t, '/src/components/ImportGuide.jsx');
  const html = renderToStaticMarkup(createElement(ConnectionGuide, {}));
  assert.match(html, /서버 주소 복사[^]*Claude[^]*ChatGPT[^]*답변 붙여넣기/);
});

test('다른 탭에서 처리된 선택은 저장 개수와 지울 목록 양쪽에서 빠진다', async () => {
  const {inboxSelection} = await import('../src/use-experience-inbox.js');
  assert.deepEqual(inboxSelection([items[1]], [1]), {selected:[], remaining:[2]});
  assert.deepEqual(inboxSelection(items, [2]), {selected:[2], remaining:[1]});
});
