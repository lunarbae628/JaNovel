import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';

let vite;
before(async () => {
  vite = await createServer({
    root:fileURLToPath(new URL('..', import.meta.url)), configFile:false, optimizeDeps:{noDiscovery:true},
    server:{middlewareMode:true, ws:false, hmr:false, watch:null}, appType:'custom',
  });
});
after(() => vite.close());

test('빈 문항에서 경험을 불러오는 중이거나 조회에 실패해도 직접 쓰기를 제공한다', async () => {
  const {default:DraftStarter} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
  for (const contextQuery of [{isPending:true}, {isError:true, error:new Error()}]) {
    const html = renderToStaticMarkup(React.createElement(DraftStarter, {contextQuery, onWrite:() => {}}));
    assert.match(html, /<button[^>]*>직접 쓰기<\/button>/);
    assert.match(html, contextQuery.isError ? /다시 불러오기/ : /불러오는 중/);
  }
});

test('초안 길이 초과 뒤 돌아온 작성 화면은 오류와 고른 경험을 보여 준다', async () => {
  const {default:DraftStarter} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
  const html = renderToStaticMarkup(React.createElement(DraftStarter, {
    contextQuery:{data:[{clientId:'a',title:'검색 성능',category:'project'}]}, application:{}, question:{prompt:'검색 성능'},
    failure:{code:'CHAT_EXPERIENCE_TOO_LONG', request:{kind:'draft',experienceIds:['a']}},
  }));
  assert.match(html, /고른 경험이 너무 길어 한 번에 보낼 수 없어요\./);
  assert.match(html, /data-experience="a" aria-pressed="true"/);
});

test('채팅에서 기존 제목의 후보는 해제되고 새 후보는 선택되며 상세는 접혀 있다', async () => {
  const {default:ExperienceCandidates} = await vite.ssrLoadModule('/src/components/ExperienceCandidates.jsx');
  const existing = [{category:'experience',title:'검색 성능'}];
  const message = {id:11,candidatesStatus:'pending',experienceCandidates:[
    {key:'1',category:'project',title:'검색 성능',result:'처리 시간 절반'},
    {key:'2',category:'project',title:'장애 대응',action:'복구 절차 변경'},
  ]};
  const render = status => renderToStaticMarkup(React.createElement(ExperienceCandidates, {
    existing, message:{...message,candidatesStatus:status},
  }));
  const html = render('pending');
  const boxes = html.match(/<input[^>]+type="checkbox"[^>]*>/g);
  assert.equal(boxes.length, 2);
  assert.doesNotMatch(boxes[0], /checked/);
  assert.match(boxes[1], /checked/);
  assert.match(html, /처리 시간 절반/);
  assert.match(html, /<details>/);
  for (const [status, label] of [['saved','내 경험에 저장했어요.'],['dismissed','내 경험에 넣지 않았어요.']]) {
    const resolved = render(status);
    assert.ok(resolved.includes(label));
    assert.doesNotMatch(resolved, /checkbox|<button/);
  }
});

test('서버 대화를 다시 열면 예시 답변과 사용한 경험 제목이 보인다', async () => {
  const {default:AIChat} = await vite.ssrLoadModule('/src/components/AIChat.jsx');
  const chat = {query:{data:[{id:1,role:'assistant',kind:'chat',responder:'preview',text:'어떤 결과였나요?'},
    {id:2,role:'assistant',kind:'draft',responder:'preview',text:'초안을 만들었어요.',source:'draft:a',
      candidate:'답변',usedExperiences:[{id:'ex1',title:'검색 개선'}]}]}};
  const html = renderToStaticMarkup(React.createElement(AIChat, {chat, question:{branches:[],messages:[]}, draftId:'a',draftText:''}));
  assert.match(html,/어떤 결과였나요/);
  assert.equal(html.match(/>예시</g).length,2);
  assert.match(html,/사용한 경험/);
  assert.match(html,/검색 개선/);
  const failed = renderToStaticMarkup(React.createElement(AIChat, {chat:{query:{isError:true}},question:{messages:[]}}));
  assert.match(failed,/대화를 불러오지 못했어요/);
  assert.match(failed,/다시 시도/);
});

test('채팅을 기다리는 동안에도 직접 쓰기로 들어갈 수 있다', async () => {
  const {default:DraftStarter} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
  const html = renderToStaticMarkup(React.createElement(DraftStarter, {
    contextQuery:{data:[{clientId:'a',title:'검색 성능',category:'project'}]}, application:{}, question:{prompt:'검색 성능'},
    busy:true, onWrite:() => {},
  }));
  const button = html.match(/<button[^>]*>직접 쓰기<\/button>/)[0];
  assert.doesNotMatch(button, /disabled/);
});


test('기존 경험을 읽지 못하면 후보 선택은 기다리고 처리한 후보는 상태를 표시한다', async () => {
  const {default:ExperienceCandidates} = await vite.ssrLoadModule('/src/components/ExperienceCandidates.jsx');
  const render = candidatesStatus => renderToStaticMarkup(React.createElement(ExperienceCandidates, {
    message:{id:1,candidatesStatus,experienceCandidates:[{key:'1',category:'project',title:'검색 개선'}]},
    experienceQuery:{isError:true},
  }));
  assert.doesNotMatch(render('pending'), /checkbox/);
  assert.match(render('pending'), /다시 시도/);
  assert.match(render('saved'), /내 경험에 저장했어요/);
});

test('다른 카드에서 경험을 저장하면 남은 카드의 같은 제목은 자동 해제하고 직접 고른 값은 유지한다', async () => {
  const {candidateRows} = await vite.ssrLoadModule('/src/components/ExperienceCandidates.jsx');
  const items = [
    {key:'1', title:'검색 개선'}, {key:'2', title:'장애 복구'}, {key:'3', title:'API 정리'}, {key:'4',title:'배포 자동화'},
  ];
  const overrides = new Map([['2', true], ['3', false]]);
  const selected = existing => candidateRows(items, existing, overrides).filter(row => row.checked).map(row => row.item.key);
  assert.deepEqual(selected([]), ['1', '2', '4']);
  assert.deepEqual(selected([{title:'검색개선'}, {title:'장애 복구'}]), ['2', '4']);
});

test('가져오기 행에서는 저장 선택과 상세 펼침이 독립적이고 자격 등급 숫자도 평문으로 표시된다', async () => {
  const {ExperiencePreviewRow} = await vite.ssrLoadModule('/src/components/ExperienceCandidates.jsx');
  const html = renderToStaticMarkup(React.createElement(ExperiencePreviewRow, {
    item:{category:'certificate',title:'시험 2급',content:'시험 2급 취득'}, checked:false, duplicate:true, onChange:()=>{},
  }));
  assert.match(html, /<input[^>]*type="checkbox"[^>]*aria-label="시험 2급 저장 선택"/);
  assert.match(html, /<details><summary[^>]*>.*시험 2급.*?<\/summary>.*시험 2급 취득/s);
  assert.match(html, /이미 있음/);
  assert.doesNotMatch(html, /<mark>|기간·수치 확인/);
});

test('문항에서 가져오기는 현재 자소서 화면을 유지하는 버튼이다', async () => {
  const {default:DraftStarter} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
  const html = renderToStaticMarkup(React.createElement(DraftStarter, {contextQuery:{data:[]},onImport:()=>{}}));
  assert.match(html, /<button[^>]*>경험 가져오기<\/button>/);
  assert.doesNotMatch(html, /href="#\/experiences/);
});

test('소개에서 가입과 로그인으로 이동하고, 두 화면에서 구글 인증과 상대 경로를 제공한다', async () => {
  const {default:Landing} = await vite.ssrLoadModule('/src/pages/Landing.jsx');
  const {default:Auth} = await vite.ssrLoadModule('/src/pages/Auth.jsx');
  const home = renderToStaticMarkup(React.createElement(Landing));
  assert.match(home, /href="#\/login"/);
  assert.match(home, /href="#\/signup"/);
  for (const signup of [true,false]) {
    const html = renderToStaticMarkup(React.createElement(Auth,{signup,query:new URLSearchParams(),returnPath:'/application/34'}));
    assert.match(html, signup ? /<h1>회원가입/ : /<h1>로그인/);
    assert.ok(html.includes((signup?'#/login':'#/signup')+'?return=%2Fapplication%2F34'));
    assert.match(html,/Google로 계속하기/);
  }
});

test('가져오기에서 프로젝트 결과는 제목과 같이 읽고 상세 내용을 열어서도 확인한다', async () => {
  const {ExperiencePreviewRow} = await vite.ssrLoadModule('/src/components/ExperienceCandidates.jsx');
  const html = renderToStaticMarkup(React.createElement(ExperiencePreviewRow, {
    item:{category:'project',title:'검색 개선',result:'응답 시간 140ms'}, onChange:()=>{},
  }));
  assert.match(html, /<summary>.*검색 개선.*응답 시간 140ms.*<\/summary>/s);
  assert.doesNotMatch(html, /<mark>/);
});
