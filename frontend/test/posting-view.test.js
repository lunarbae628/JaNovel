import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';

async function page(t,path) {
  const vite = await createServer({root:fileURLToPath(new URL('..',import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(()=>vite.close());
  return vite.ssrLoadModule(path);
}

test('첫 공고는 응원 문구 옆에서 링크나 이미지를 받고 입력칸 아래에 직접 입력을 둔다', async t=>{
  const {default:Posting} = await page(t,'/src/pages/Posting.jsx');
  const html = renderToStaticMarkup(createElement(Posting,{first:true}));
  assert.match(html,/이번 공고가[^]*마지막이길![^]*오늘도 정말[^]*좋은 소식이/);
  assert.match(html,/공고를 가져올 방법[^]*링크[^]*이미지[^]*채용공고 링크[^]*type="url"[^]*직접 입력/);
  assert.doesNotMatch(html,/공고 본문 붙여넣기/);
});

test('공고를 등록한 뒤 알림에서 등록한 공고를 열거나 알림을 닫을 수 있다', async t=>{
  const {Toast} = await page(t,'/src/components/UI.jsx');
  const html = renderToStaticMarkup(createElement(Toast,{onClose:()=>{}},'공고를 등록했어요.',createElement('a',{href:'#/application/3'},'공고 보기')));
  assert.match(html,/role="status"[^]*공고를 등록했어요.[^]*href="#\/application\/3"/);
  assert.match(html,/aria-label="알림 닫기"/);
});

test('공고 기본 정보를 수정할 때 저장된 마감 방식을 선택하고 날짜 지정에만 날짜와 시간이 보인다', async t=>{
  const {default:Posting} = await page(t,'/src/pages/Posting.jsx');
  for (const kind of ['fixed','rolling','always_open','unknown','until_filled']) {
    const existing = {company:'소담식품',role:'마케팅',stages:[],questions:[],sections:[],
      serverDeadline:kind==='unknown' ? null : {kind}, deadline:kind==='fixed' ? '2027-01-31' : ''};
    const html = renderToStaticMarkup(createElement(Posting,{existing,group:'basics'}));
    const options = html.match(/<select[^>]*>(.*?)<\/select>/)?.[1] ?? '';
    assert.match(options,/날짜 지정.*수시채용.*상시채용.*미정/);
    assert.match(options,new RegExp('<option [^>]*value="'+kind+'"[^>]*selected'));
    assert.equal(html.includes('type="date"'),kind==='fixed');
    assert.equal(html.includes('type="time"'),kind==='fixed');
    assert.equal(options.includes('채용 시 마감'),kind==='until_filled');
  }
});

test('오프라인 공고 예시에서 날짜 지정과 날짜가 없는 채용을 모두 확인할 수 있다', async ()=>{
  const {authorizedFetch} = await import('../preview/posting-api.js');
  const [link,image] = await Promise.all(['import','import-image'].map(async path=>
    (await authorizedFetch('/api/postings/'+path)).json()));
  assert.equal(link.deadlineKind,'fixed');
  assert.ok(link.deadline && link.deadlineTime);
  assert.equal(image.result.deadlineKind,'always_open');
  assert.ok(!image.result.deadline && !image.result.deadlineTime);
});
