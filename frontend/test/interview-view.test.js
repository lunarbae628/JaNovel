import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createServer} from 'vite';
import {submissionsKey} from '../src/writing-query.js';
import {fileURLToPath} from 'node:url';

async function renderDetail(t,question) {
  const vite = await createServer({root:fileURLToPath(new URL('..',import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(()=>vite.close());
  const {InterviewDetail} = await vite.ssrLoadModule('/src/pages/Interviews.jsx');
  const client = new QueryClient();
  t.after(()=>client.clear());
  client.setQueryData(submissionsKey(1),[]);
  globalThis.window = {matchMedia:()=>({matches:false})};
  t.after(()=>{delete globalThis.window;});
  const questions = [
    {id:'a',prompt:'맡은 역할은?',answer:'행사 기획'},
    {id:'b',prompt:'어떤 성과가 있었나요?',answer:'  ',hasRecording:true},
    {id:'c',prompt:'다음에는 어떻게 할 건가요?',answer:''},
  ];
  return renderToStaticMarkup(createElement(QueryClientProvider,{client},createElement(InterviewDetail,{
    application:{id:1,company:'소담식품',role:'마케팅',events:[],sections:[],interview:{questions,records:[]}},
    query:new URLSearchParams({question}), preparation:{}, sync:{},
  })));
}

test('답변을 적었거나 녹음한 질문을 한 번씩만 집계하고 미작성 질문을 구분한다',async t=>{
  const html=await renderDetail(t,'a');
  assert.match(html,/aria-label="답변 준비 2개, 전체 3개"/);
  assert.match(html,/어떤 성과가 있었나요[^]*녹음 있음/);
  assert.match(html,/다음에는 어떻게 할 건가요[^]*답변 미작성/);
});

test('녹음한 질문을 열면 기존 답변을 듣는 동작과 제출본 미설정 안내를 찾을 수 있다',async t=>{
  const html=await renderDetail(t,'b');
  assert.match(html,/녹음 듣기/);
  assert.match(html,/제출본 설정하러 가기/);
});

test('오프라인 면접 예시에서는 제출한 글을 읽고 녹음을 해당 질문에서만 다시 열 수 있다',async ()=>{
  const {authorizedFetch} = await import('../preview/posting-api.js');
  const submission=await authorizedFetch('/api/applications/1/submissions');
  assert.equal(submission.status,200);
  assert.match((await submission.json())[0].body,/20분에서 5분/);
  const path='/api/applications/1/interview/questions/first/recording';
  const audio=new FormData();
  audio.append('audio',new Blob(['example']));
  await authorizedFetch(path,{method:'PUT',body:audio});
  const saved=await (await authorizedFetch(path)).json();
  assert.match(saved.url,/^blob:/);
  assert.equal((await authorizedFetch(path.replace('first','second'))).status,404);
  await authorizedFetch(path,{method:'DELETE'});
  assert.equal((await authorizedFetch(path)).status,404);
});
