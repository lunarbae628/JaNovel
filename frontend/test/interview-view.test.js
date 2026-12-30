import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createServer} from 'vite';
import {submissionsKey} from '../src/writing-query.js';
import {fileURLToPath} from 'node:url';

async function viewServer(t) {
  const vite = await createServer({root:fileURLToPath(new URL('..',import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, hmr:false, ws:false, watch:null}, appType:'custom'});
  t.after(()=>vite.close());
  return vite;
}

async function renderDetail(t,question,rows=[],empty=false) {
  const vite = await viewServer(t);
  const {InterviewDetail} = await vite.ssrLoadModule('/src/pages/Interviews.jsx');
  const client = new QueryClient();
  t.after(()=>client.clear());
  client.setQueryData(submissionsKey(1),rows);
  globalThis.window = {matchMedia:()=>({matches:false})};
  t.after(()=>{delete globalThis.window;});
  const questions = empty ? [] : [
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

test('모두 펼치면 답변 앞에 키워드를 보여 주고 PDF에는 질문과 답변만 같은 순서로 담는다', async t => {
  const vite = await viewServer(t);
  const {InterviewAnswers} = await vite.ssrLoadModule('/src/components/InterviewReview.jsx');
  const answer = '첫 문단\n\n' + '가나다'.repeat(3900) + '\n마지막 문단';
  const questions = [
    {id:'b',prompt:'긴 질문',answer,answerFlow:['주문 관찰','줄 분리']},
    {id:'a',prompt:'말로 한 질문',answer:'  ',hasRecording:true},
    {id:'c',prompt:'남은 질문',answer:''},
  ];
  for (const onSelect of [() => {}, undefined]) {
    const html = renderToStaticMarkup(createElement(InterviewAnswers, {questions, onSelect}));
    if (onSelect) assert.ok(/긴 질문[^]*주문 관찰[^]*줄 분리[^]*첫 문단/.test(html));
    else assert.doesNotMatch(html, /주문 관찰|줄 분리/);
    assert.ok(html.includes(answer));
    assert.ok(html.indexOf(answer) < html.indexOf('말로 한 질문'));
    assert.match(html, /말로 한 질문[^]*남은 질문/);
    if (onSelect) assert.match(html, /녹음만 있는 답변[^]*답변 미작성/);
    else assert.doesNotMatch(html, /녹음만 있는 답변|답변 미작성/);
    assert.equal(html.includes('<button'), Boolean(onSelect));
    assert.doesNotMatch(html, /<textarea/);
  }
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

test('질문이 비었을 때 제출본이 없으면 제출본 설정과 공고 기반 질문 생성, 직접 입력을 제시한다', async t => {
  const html=await renderDetail(t,'',[],true);
  assert.match(html,/AI 예상 질문 만들기/);
  assert.match(html,/자소서 없이 예상 질문 만들기/);
  assert.match(html,/제출본 설정하기/);
  assert.match(html,/질문 직접 추가/);
  assert.doesNotMatch(html,/아직 예상 질문이 없어요/);
});

test('내용이 있는 제출본만 질문 생성 안내에 반영하고 등록된 자소서는 미제출로 처리하지 않는다', async t => {
  const html=await renderDetail(t,'',[{questionId:5,position:1,body:'실험을 했습니다.'},{questionId:6,position:2,body:'  '}],true);
  assert.match(html,/제출본 1개 문항/);
  assert.doesNotMatch(html,/자소서 없이 예상 질문 만들기/);
});

test('기존 답변이 있으면 목록을 먼저 열고 AI 질문을 추가할 수 있다', async t => {
  const html=await renderDetail(t,'b');
  assert.match(html,/AI 예상 질문 만들기/);
  assert.match(html,/예상 질문 목록/);
  assert.doesNotMatch(html,/자소서 없이 예상 질문 만들기/);
});
