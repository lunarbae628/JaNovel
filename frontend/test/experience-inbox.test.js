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

test('연결 안내에 작업을 소개하고 붙여넣기와 건너뛰기를 유지한다', async t => {
  const {ConnectionGuide} = await load(t, '/src/components/ImportGuide.jsx');
  const html = renderToStaticMarkup(createElement(ConnectionGuide, {onPaste:()=>{}}));
  for (const label of ['공고 등록','일정 추가','경험 가져오기','ChatGPT','Claude','답변 붙여넣기','나중에']) assert.ok(html.includes(label), label);
  assert.doesNotMatch(html, /서버 주소 복사|janovel.example/);
});

test('다른 탭에서 처리된 선택은 저장 개수와 지울 목록 양쪽에서 빠진다', async () => {
  const {inboxSelection} = await import('../src/use-experience-inbox.js');
  assert.deepEqual(inboxSelection([items[1]], [1]), {selected:[], remaining:[2]});
  assert.deepEqual(inboxSelection(items, [2]), {selected:[2], remaining:[1]});
});

test('처음 저장한 뒤 지원 건 유무에 따라 공고 등록 또는 지원 현황으로 이어진다', async t => {
  const {default:Experiences} = await load(t, '/src/pages/Experiences.jsx');
  const screen = hasApplications => renderToStaticMarkup(createElement(Experiences, {
    experiences:{query:{data:existing}}, importedCount:1, hasApplications,
  }));
  assert.match(screen(false), /1개를 저장했어요[^]*href="\/posting"[^]*공고 등록/);
  assert.match(screen(true), /href="\/applications"[^]*지원 현황/);
});

test('모두 선택한 받은 경험은 항목별 분류와 출처를 보여 주고 불필요한 삭제 동작은 숨긴다', async t => {
  const {InboxPreview} = await load(t, '/src/components/ExperienceInbox.jsx');
  const html = renderToStaticMarkup(createElement(InboxPreview, {
    items:[{...items[0], organization:'모노마켓',period:'2026.03',result:'검색 시간을 줄였다.'}], existing:[],
  }));
  assert.match(html, /프로젝트 · 모노마켓 · 2026.03/);
  assert.match(html, /선택 해제/);
  assert.match(html, /선택한 1개 저장/);
  assert.doesNotMatch(html, /나머지 지우기|전체 선택/);
});

test('일부 선택 시 전체 선택과 해제를 모두 제공하고 남은 항목 수를 지우기 전에 보여 준다', async t => {
  const {InboxPreview} = await load(t, '/src/components/ExperienceInbox.jsx');
  const html = renderToStaticMarkup(createElement(InboxPreview, {items,existing}));
  assert.match(html, /전체 선택/);
  assert.match(html, /선택 해제/);
  assert.match(html, /나머지 지우기 \(1개\)/);
  assert.match(html, /선택하지 않은 항목은 받은 경험에 남아요/);
});

test('서비스 소개는 외부 AI에 맡길 작업과 JaNovel AI의 자소서 작성 및 요금제를 구분한다', async t => {
  const {default:Landing} = await load(t, '/src/pages/Landing.jsx');
  const html = renderToStaticMarkup(createElement(Landing));
  assert.match(html, /<h1>[^<]*쓰는 AI/);
  for (const label of ['ChatGPT','Claude','공고 등록','일정 추가','경험 가져오기','JaNovel AI','요금제','초안','첨삭']) assert.ok(html.includes(label),label);
  assert.doesNotMatch(html, /무제한|전부 무료|모든 기능/);
});

test('공개 주소가 있을 때만 AI 선택에서 바로 열고 오프라인 시안은 외부 링크를 만들지 않는다', async t => {
  const {ProviderChoices} = await load(t, '/src/components/ImportTutorial.jsx');
  const render = props => renderToStaticMarkup(createElement(ProviderChoices, props));
  const address = 'https://ja.example/mcp';
  const html = render({address});
  assert.match(html, /href="https:\/\/claude.ai\/customize\/connectors\?modal=add-custom-connector&amp;connectorName=JaNovel&amp;connectorUrl=https%3A%2F%2Fja.example%2Fmcp"/);
  assert.match(html, /href="https:\/\/chatgpt.com\/plugins"/);
  assert.equal(html.match(/rel="noopener noreferrer"/g)?.length, 2);
  assert.doesNotMatch(render({address:null}), /href=|연결하기/);
  assert.doesNotMatch(render({address,preview:true}), /href=/);
});

test('경험 가져오기 요청은 새 채팅에서도 기억과 이전 대화를 활용하고 보낼 항목이 없을 때만 되묻는다', async t => {
  const {TaskExamples} = await load(t, '/src/components/ImportTutorial.jsx');
  const {tasks} = await import('../src/mcp-guide.js');
  const task = tasks.find(item=>item.scope==='experiences.import');
  const html = renderToStaticMarkup(createElement(TaskExamples,{task,scopes:[task.scope]}));
  assert.ok(html.includes(task.prompt));
  assert.match(html, /aria-expanded="false"[^>]*>전체 보기/);
  assert.match(task.prompt, /기억/);
  assert.match(task.prompt, /이전 대화/);
  assert.match(task.prompt, /JaNovel.*보내/);
  assert.match(task.prompt, /기간.*수치.*결과.*비워/);
  assert.match(task.prompt, /없을 때만.*물어/);
});

test('연결 예시는 실제 권한을 사용하며 일정만 선택하면 공고와 경험 요청을 보여 주지 않는다', async t => {
  const {TaskExamples} = await load(t, '/src/components/ImportTutorial.jsx');
  const {tasks} = await import('../src/mcp-guide.js');
  const {workScopes} = await import('../src/mcp-api.js');
  assert.deepEqual(tasks.map(task=>task.scope).sort(),Object.keys(workScopes).sort());
  const task = tasks.find(task=>task.scope==='schedule.add');
  const html = renderToStaticMarkup(createElement(TaskExamples,{task,scopes:[task.scope]}));
  assert.match(html,/일정 추가[^]*이번 주 일정/);
  assert.doesNotMatch(html,/경험 가져오기|공고 등록/);
});

test('랜딩은 외부 대화와 JaNovel 도착 화면을 구분하고 경험 선택을 문항까지 보여 준다', async t => {
  const {default:Landing} = await load(t, '/src/pages/Landing.jsx');
  const html = renderToStaticMarkup(createElement(Landing));
  assert.doesNotMatch(html, /내 AI 비서|초안 예시|두 경험을 번갈아/);
  assert.match(html, /aria-label="외부 AI 대화 예시"[^]*aria-label="JaNovel 등록 예시"/);
  assert.match(html, /aria-label="경험을 가져와 문항에 연결하는 예시"[^]*받은 경험[^]*내 경험[^]*1번 문항/);
  const nav = html.split('class="tour-nav"')[1].split('</div>')[0];
  assert.match(nav,/지원 현황[^]*내 경험[^]*자소서 작성[^]*면접 준비/);
  assert.doesNotMatch(nav,/ChatGPT|Claude/);
});

test('랜딩은 전송이 끝난 뒤 채팅 답변과 등록 결과만 남긴다', async t => {
  const {ChatTransfer} = await load(t, '/src/pages/LandingDemos.jsx');
  const demo = renderToStaticMarkup(createElement(ChatTransfer));
  assert.match(demo, /aria-pressed="true">경험 가져오기[^]*축제[^]*data-arrived="true"[^]*20분에서 5분/);
  assert.ok(!demo.includes('class="delivery"'), '완료 화면에 비행기를 남기지 않는다');
  assert.ok(!demo.includes('연동 예시'));
});

test('랜딩은 기기 연결을 준비 중으로 구분하고 직무와 상관없이 이해할 수 있는 경험을 쓴다', async t => {
  const {default:Landing} = await load(t, '/src/pages/Landing.jsx');
  const html = renderToStaticMarkup(createElement(Landing));
  const intro = html.split('id="faq"')[0];
  assert.match(intro, /기기 연결[^]*준비 중/);
  for (const label of ['Codex','Claude Code','내 PC','JaNovel AI','축제','대기 시간']) assert.ok(intro.includes(label),label);
  assert.doesNotMatch(intro, /MCP로 허용한|이용료|1개 남음|백엔드|개발자|코드 리뷰|응답 시간|검색 속도|인덱스/);
});

test('지원 현황 예시는 목록과 보드를 제공하고 이동한 카드의 새 상태를 보여 준다', async t => {
  const {default:Landing} = await load(t, '/src/pages/Landing.jsx');
  const html = renderToStaticMarkup(createElement(Landing));
  const tour = html.split('class="product-tour"')[1].split('</section>')[0];
  assert.match(tour, /목록<\/button>[^]*보드<\/button>/);
  assert.match(tour, /작성 중[^]*서류 제출/);
  assert.match(tour, /소담식품[^]*작성 중[^]*서류 제출/);
});

test('랜딩의 버전 관리 예시는 선택한 버전의 스냅샷과 작성 중인 글에 집중한다', async t => {
  const {default:Landing} = await load(t, '/src/pages/Landing.jsx');
  const html = renderToStaticMarkup(createElement(Landing));
  const demo = html.split('id="versions"')[1]?.split('</section>')[0];
  assert.ok(demo, '버전 관리를 독립된 기능으로 소개한다');
  for (const label of ['자소서 버전 관리','축제 부스 운영','동아리 신입 모집','스냅샷','작성 중','수정 전후']) assert.ok(demo.includes(label),label);
  assert.ok(!demo.includes('제출본'), '버전을 고른 뒤 제출본으로 전환하는 동작은 제공하지 않는다');
  assert.match(demo, /<header>[^]*축제 부스 운영[^]*수정 전후 보기/);
  assert.match(demo, /스냅샷<\/small>[^]*<del>[^<]+<\/del>[^]*작성 중<\/small>[^]*<ins>20분에서 5분으로<\/ins>/);
});

test('버전 그래프의 두 갈래에서 각각 스냅샷과 작성 중인 글을 열 수 있다', async t => {
  const {default:LandingVersions} = await load(t, '/src/pages/LandingVersions.jsx');
  const html = renderToStaticMarkup(createElement(LandingVersions));
  for (const name of ['축제 부스 운영','동아리 신입 모집']) {
    const branch = html.split('aria-label="'+name+' 작성 이력"')[1]?.split('</div>')[0];
    assert.ok(branch,name);
    assert.match(branch, /<button[^>]*aria-pressed[^>]*>[^]*스냅샷<\/button>/);
    assert.match(branch, /<button[^>]*aria-pressed[^>]*>[^]*작성 중<\/button>/);
  }
  assert.match(html, /role="switch" aria-checked="true"[^>]*>[^]*수정 전후 보기/);
});

test('처음 연결할 때는 건너뛰기와 붙여넣기를 남기고 연결된 AI가 있으면 허용한 작업으로 바로 간다',async t=>{
  const {ConnectionGuide} = await load(t, '/src/components/ImportGuide.jsx');
  const show = connections => renderToStaticMarkup(createElement(ConnectionGuide,{connections,onPaste:()=>{}}));
  assert.doesNotMatch(show([]), /이미 연결|요청 예시 보기/);
  assert.match(show([{clientId:'1',name:'내 비서',scopes:['schedule.add']}]), /내 비서로 일정 추가/);
});

test('이미 받은 경험이 있을 때는 다시 연결하는 대신 받은 항목부터 열 수 있다',async t=>{
  const {ConnectionGuide} = await load(t, '/src/components/ImportGuide.jsx');
  const html = renderToStaticMarkup(createElement(ConnectionGuide,{inbox:{query:{data:items}}}));
  assert.match(html,/받은 경험 2개 보기/);
  assert.doesNotMatch(html,/어떤 AI를 쓰고 있나요/);
});

test('연결한 앱에서 아직 허용하지 않은 작업만 안내하고 제출본 변경이 가능하면 조회를 중복 안내하지 않는다', async t => {
  const {ScopeGuide} = await load(t, '/src/components/ScopeGuide.jsx');
  const render = (scopes,scopeSets=[scopes]) => renderToStaticMarkup(createElement(ScopeGuide, {scopes,scopeSets}));
  const old = render(['experiences.import','schedule.add']);
  assert.match(old, /제출본 조회[^]*면접 질문[^]*자소서 작성[^]*제출본 변경/);
  assert.match(old, /다시 연결/);
  assert.doesNotMatch(old, /일정 추가|경험 가져오기/);
  const current = ['submissions.change','interview.questions','writing.manage','insights.write'];
  assert.equal(render(current), '');
  const split = render(current, [['interview.questions'],['submissions.change','writing.manage']]);
  assert.match(split, /면접 질문·답변[^]*제출본 조회[^]*함께/);
  assert.doesNotMatch(split, /자소서 작성/);
  assert.match(render(current, [['interview.questions','submissions.change'],['writing.manage']]), /자소서 작성[^]*제출본 변경[^]*함께/);
  const partial = render(['writing.manage','submissions.read','insights.write']);
  assert.match(partial, /제출본 변경/);
  assert.doesNotMatch(partial, /자소서 작성|제출본 조회/);
});

test('제출본과 면접을 함께 허용한 앱에서만 제출본 기반 면접 질문 등록을 안내한다', async () => {
  const {tasks, requestPrompt} = await import('../src/mcp-guide.js');
  const task = tasks.find(item => item.scope==='interview.questions');
  assert.ok(task);
  assert.doesNotMatch(requestPrompt(task,[['interview.questions'],['submissions.read']]), /제출본/);
  assert.match(requestPrompt(task,[['interview.questions','submissions.read']]), /제출본[^]*면접 질문/);
  assert.match(requestPrompt(task,[['interview.questions','submissions.change']]), /제출본[^]*면접 질문/);
});
