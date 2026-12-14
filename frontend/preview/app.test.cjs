// npm run build 결과를 실행한다. 계정과 API 응답은 테스트마다 격리한다.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {chromium} = require('playwright');

let browser, server, url;
before(async () => {
  const {preview} = await import('vite');
  server = await preview({root:resolve(__dirname,'..'),configFile:false,preview:{host:'127.0.0.1',port:0}});
  url = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({channel:'chrome'});
});
after(async () => {await browser?.close(); await server?.close();});

const session={accessToken:'test',expiresIn:3600,user:{id:1,name:'테스트',email:'user@example.com',accountId:'00000000-0000-4000-8000-000000000001'}};
const received = {id:21, category:'project', title:'축제 대기 시간 단축'};
const saved = {clientId:'club', category:'experience', title:'동아리 신입 모집', version:1};
const writing = {id:1,company:'소담식품',role:'마케팅',stages:[],questions:[{id:2,prompt:'지원 동기'}]};
const draft = {body:'첫 글',revision:1,updatedAt:'2026-12-01T00:00:00Z',baseSnapshotId:null};
const history = {questionId:2,activeVersionId:3,versions:[{id:3,name:'기본',position:1,createdAt:draft.updatedAt,snapshots:[],draft}]};
const button = (area,name) => area.getByRole('button',{name,exact:true});

const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));

async function open(t,path,responses={}) {
  const page = await browser.newPage({viewport:{width:1440,height:800},reducedMotion:'reduce'});
  t.after(()=>page.close());
  page.setDefaultTimeout(3500);
  await page.route('**/.well-known/**',route=>route.fulfill({json:{resource:'https://ja.example/mcp'}}));
  const defaults = {
    '/auth/refresh':session,
    '/applications':[writing], '/applications/1':writing, '/questions/2/writing':history,
    '/experience-inbox':[received],
  };
  await page.route('**/api/**',async route=>{
    const key = new URL(route.request().url()).pathname.slice(4);
    const value = responses[key] ?? defaults[key] ?? [];
    if (typeof value==='function') return value(route);
    return route.fulfill({json:value});
  });
  await page.goto(url+path);
  return page;
}

test('면접 주소를 직접 열고 새로고침하거나 뒤로 가도 같은 탭을 표시한다',async t=>{
  const page=await open(t,'/interviews');
  const heading=page.getByRole('heading',{name:'면접 준비',exact:true});
  await heading.waitFor();
  const records=page.getByRole('link',{name:'연습 기록',exact:true});
  const path=await records.getAttribute('href');
  assert.match(path,/^\/interviews\?tab=records/);
  const time=await page.evaluate(()=>performance.timeOrigin);
  await records.click();
  await page.waitForURL(url+path);
  assert.equal(await page.evaluate(()=>performance.timeOrigin),time);
  await page.goBack();
  await page.waitForURL(url+'/interviews');
  await page.goForward();
  await page.waitForURL(url+path);
  await page.reload();
  await heading.waitFor();
  assert.equal(await records.getAttribute('aria-current'),'page');
});

test('로그인 뒤 원래 열었던 면접 기록 탭으로 돌아온다',async t=>{
  let signedIn=false;
  const path='/interviews?tab=records';
  const page=await open(t,path,{
    '/auth/refresh':route=>route.fulfill(signedIn ? {json:session} : {status:401}),
  });
  await page.route('**/oauth2/authorization/google',route=>{
    signedIn=true;
    return route.fulfill({status:302,headers:{location:url+'/'}});
  });
  await button(page,'Google로 계속하기').click();
  await page.waitForURL(url+path);
  const records=page.getByRole('link',{name:'연습 기록',exact:true});
  await records.waitFor();
  assert.equal(await records.getAttribute('aria-current'),'page');
  assert.equal(page.url(),url+path);
});

test('예전 면접 즐겨찾기는 쿼리를 보존하고 뒤로가기 기록을 늘리지 않는다',async t=>{
  const page=await open(t,'/schedule');
  await page.getByRole('heading',{name:'일정',exact:true}).waitFor();
  await page.goto(url+'/#/interviews?tab=records');
  await page.waitForURL(url+'/interviews?tab=records');
  await page.getByRole('link',{name:'연습 기록',exact:true}).waitFor();
  await page.goBack();
  await page.waitForURL(url+'/schedule');
});

test('받은 경험 창 전환 후 초점은 창 안에 남고 실행 취소와 다시 실행이 본문을 바꾸지 않는다',async t=>{
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  const savedRequest=page.waitForResponse('**/versions/3/draft');
  await editor.fill('고친 글');
  await savedRequest;
  await button(page,'경험으로 초안 받기').click();
  await button(page,'경험 가져오기').click();
  await button(page,'받은 경험 1개 보기').click();
  const dialog=page.getByRole('dialog',{name:'받은 경험'});
  await dialog.waitFor();
  const focused=await dialog.evaluate(node=>node.contains(document.activeElement));
  await page.keyboard.press('Control+z');
  assert.equal(await editor.inputValue(),'고친 글');
  // 초점이 브라우저나 body로 빠진 경우도 전역 단축키가 뒤쪽 글을 고치면 안 된다.
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('Meta+z');
  assert.equal(await editor.inputValue(),'고친 글');
  await page.keyboard.press('Control+z');
  assert.equal(await editor.inputValue(),'고친 글');
  assert.equal(focused,true);
  assert.deepEqual(writes,['고친 글']);

  await button(dialog,'닫기').click();
  await button(page,'나중에').click();
  await button(page,'직접 쓰기').click();
  await editor.focus();
  await page.keyboard.press('Control+z');
  assert.equal(await editor.inputValue(),'첫 글');
  await button(page,'경험으로 초안 받기').click();
  await button(page,'경험 가져오기').click();
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Meta+Shift+z');
  assert.equal(await editor.inputValue(),'첫 글');
});

test('작성 중인 문항에서 새 경험을 가져왔다가 기존 선택으로 돌아간다',async t=>{
  const items=[saved];
  const page=await open(t,'/write/1/2',{
    '/experiences':route=>route.fulfill({json:items}),
    '/experience-inbox':route=>route.fulfill({json:items.length===1?[received]:[]}),
    '/experience-inbox/accept':route=>{
      const item={...received,clientId:'inbox-21',version:1};
      items.push(item);
      return route.fulfill({json:{created:1,items:[item]}});
    },
  });
  await button(page,'경험으로 초안 받기').click();
  const row=page.getByRole('button',{name:/동아리 신입 모집/});
  await row.click();
  await button(page,'경험 가져오기').click();
  await button(page,'받은 경험 1개 보기').click();
  await button(page,'선택한 1개 저장').click();
  await page.getByRole('button',{name:/축제 대기 시간 단축/}).waitFor();
  assert.equal(await row.getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 글');
});

for (const leave of [false,true]) {
  test(leave?'경험 저장 도중 일정을 열면 늦게 도착한 응답이 이동시키지 않는다':'경험 전체 저장 후 재조회 중에는 미리보기를 닫지 않는다',{timeout:15000},async t=>{
    const refresh=Promise.withResolvers();
    const release=Promise.withResolvers();
    t.after(()=>release.resolve());
    let accepted=false;
    const item={...received,clientId:'inbox-21',version:1};
    const page=await open(t,'/applications',{
      '/experience-inbox/accept':route=>{
        accepted=true;
        return route.fulfill({json:{created:1,skipped:0,items:[item]}});
      },
      '/experience-inbox':route=>route.fulfill({json:accepted?[]:[received]}),
      '/experiences':async route=>{
        if (accepted) {refresh.resolve(); await release.promise;}
        return route.fulfill({json:accepted?[item]:[]});
      },
    });
    await button(page,'받은 경험 1개 보기').click();
    await button(page,'선택한 1개 저장').click();
    await refresh.promise;
    await frames(page);
    if (leave) {
      await page.evaluate(()=>document.querySelector('a[href="/schedule"]').click());
      await page.getByRole('heading',{name:'일정',exact:true}).waitFor();
      await page.getByRole('dialog').waitFor({state:'detached'});
    } else {
      assert.equal(await page.getByRole('dialog').getAttribute('aria-label'),'받은 경험');
      await page.getByRole('dialog').press('Escape');
      assert.equal(await page.getByRole('dialog').getAttribute('aria-label'),'받은 경험');
      assert.equal(await page.getByText('이미 있음',{exact:true}).count(),0);
      assert.ok(await button(page,'선택한 1개 저장').isDisabled());
    }
    const refreshed=page.waitForResponse('**/api/experiences');
    release.resolve();
    await refreshed;
    if (leave) {
      await frames(page);
      assert.equal(page.url(),url+'/schedule');
    } else {
      await page.waitForURL('**/experiences');
    }
  });
}

test('연결이 해제된 AI의 요청 목록은 재조회 후 닫힌다',async t=>{
  let connections=[{clientId:'only-schedule',name:'내 비서',scopes:['schedule.add']}];
  const page=await open(t,'/applications',{
    '/experience-inbox':[], '/mcp/connections':route=>route.fulfill({json:connections}),
  });
  await button(page,'내 비서로 일정 추가').click();
  const tasks=page.getByRole('group',{name:'요청할 작업'});
  assert.equal(await tasks.getByRole('button').count(),1);
  connections=[];
  const refreshed=page.waitForResponse('**/api/mcp/connections');
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await frames(page);
  assert.equal(await tasks.count(),0);
  assert.ok(await button(page,'나중에').isVisible());
});

test('알림이 끝나도 뒤로가기로 다시 연 공고 입력 창과 내용이 유지된다',async t=>{
  const list=[writing];
  const page=await open(t,'/posting',{
    '/experiences':[saved],
    '/applications':route=>{
      if (route.request().method()==='GET') return route.fulfill({json:list});
      const created={...writing,id:4,company:'첫 공고',questions:[]};
      list.push(created);
      return route.fulfill({status:201,json:created});
    },
  });
  await button(page,'직접 입력').click();
  await page.getByPlaceholder('회사명').fill('첫 공고');
  await page.getByPlaceholder('지원하는 직무').fill('기획');
  await button(page,'공고 등록').click();
  const toast=page.getByText('첫 공고 공고를 등록했어요.',{exact:true});
  await toast.waitFor();
  await page.goBack();
  await button(page,'직접 입력').click();
  const company=page.getByPlaceholder('회사명');
  await company.fill('다음 회사');
  await toast.waitFor({state:'detached',timeout:9500});
  assert.equal(await page.getByRole('dialog').count(),1);
  assert.equal(await company.inputValue(),'다음 회사');
  await page.keyboard.press('Escape');
  await page.waitForURL('**/applications');
  await page.getByRole('dialog').waitFor({state:'detached'});
});

test('공통 문항이 자동으로 채워진 뒤에도 현재 보고 있는 기본 정보를 표시한다',async t=>{
  const page=await open(t,'/posting',{
    '/postings/shared-questions/lookup':{id:7,questions:[{prompt:'어떤 일을 하고 싶나요?',limit:400}]},
  });
  await button(page,'직접 입력').click();
  await page.getByPlaceholder('https://',{exact:true}).fill('https://ja.example/job');
  await page.getByPlaceholder('지원하는 직무').fill('기획');
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('textarea,input')).some(el=>el.value==='어떤 일을 하고 싶나요?'));
  await page.evaluate(()=>document.activeElement.blur());
  await page.locator('.posting-review-scroll').evaluate(el=>el.scrollTop=30);
  await frames(page);
  assert.equal(await page.locator('.posting-review-nav [aria-current]').innerText(),'기본 정보');
});

test('동작 줄이기에서는 전송 작업을 바꿔도 즉시 등록 결과가 보인다',async t=>{
  const page=await open(t,'/',{'/auth/refresh':route=>route.fulfill({status:401})});
  const panel=page.locator('.transfer');
  for (const label of ['공고 등록','경험 가져오기','일정 추가','경험 가져오기']) {
    await button(panel,label).click();
    assert.equal(await panel.locator('.arrival').getAttribute('data-arrived'),'true',label);
    assert.equal(await panel.locator('.waiting').count(),0);
  }
});

for (const query of ['expired=1','error=oauth']) {
  test('인증 서버가 응답하지 않으면 '+query+'보다 복구 방법을 먼저 알린다',async t=>{
    let offline=true;
    const page=await open(t,'/login?'+query,{
      '/auth/refresh':route=>route.fulfill({status:offline?503:401}),
    });
    const login=button(page,'Google로 계속하기');
    assert.ok(await login.isDisabled());
    assert.match(await page.locator('.auth-form').innerText(),/서버.*새로고침/);
    offline=false;
    await page.reload();
    assert.ok(await login.isEnabled());
    assert.match(await page.locator('.auth-form').innerText(),query==='expired=1'?/다시 로그인/:/Google 로그인에 실패/);
  });
}

test('빈 공통 자소서에서 직접 쓴 문항과 추천 문항을 함께 저장하고 작성 화면으로 들어간다',async t=>{
  let template={version:0,questions:[]};
  const versions=[];
  const page=await open(t,'/essay-template',{
    '/me/essay-template':route=>route.fulfill({json:template}),
    '/me/essay-template/questions':route=>{
      versions.push(route.request().headers()['if-match']);
      const question={...route.request().postDataJSON(),id:template.version+2};
      template={version:template.version+1,questions:[...template.questions,question]};
      return route.fulfill({json:question,headers:{ETag:'"'+template.version+'"'}});
    },
  });
  const field=n=>page.getByRole('textbox',{name:'문항 '+n,exact:true});
  await field(1).fill('내가 쓴 질문');
  assert.equal(await page.getByRole('dialog').count(),0);
  await button(page,'지원 동기').click();
  assert.equal(await field(1).inputValue(),'내가 쓴 질문');
  assert.match(await field(2).inputValue(),/지원/);
  await field(2).fill('수정한 지원 동기');
  await page.getByLabel('문항 2 글자 수 제한').fill('500');
  await button(page,'작성 시작').click();
  await page.getByRole('heading',{name:'내가 쓴 질문'}).waitFor();
  assert.deepEqual(versions,['"0"','"1"']);
  assert.deepEqual(template.questions.map(q=>[q.prompt,q.limit]),[['내가 쓴 질문',null],['수정한 지원 동기',500]]);
});

test('공통 자소서의 문항 추가 창은 새 문항에 초점을 두고 기존 질문은 선택해서 편집한다',async t=>{
  const page=await open(t,'/essay-template',{'/me/essay-template':{version:1,questions:writing.questions}});
  await page.setViewportSize({width:390,height:844});
  await button(page,'문항 추가·수정').click();
  const dialog=page.getByRole('dialog',{name:'공통 자소서 문항'});
  const field=n=>dialog.getByRole('textbox',{name:'문항 '+n,exact:true});
  await field(2).fill('추가할 질문');
  await dialog.getByRole('button',{name:/지원 동기/}).click();
  assert.equal(await field(1).inputValue(),'지원 동기');
  assert.equal(await field(2).inputValue(),'추가할 질문');
  await button(dialog,'문항 추가').click();
  assert.ok(await field(3).evaluate(el=>document.activeElement===el));
  await button(dialog,'문항 3 삭제').click();
  assert.equal(await field(3).count(),0);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await button(dialog,'취소').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 글');
});

test('작성 화면에서 보조 동작은 더보기에 두고 문항과 저장 상태는 바로 보여 준다',async t=>{
  const page=await open(t,'/write/1/2',{'/me/essay-template':{version:0,questions:[]}});
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.waitFor();
  const more=button(page,'작성 메뉴');
  assert.ok(await more.isVisible());
  assert.equal(await page.getByText('내 공통 자소서',{exact:true}).count(),0);
  await more.click();
  const menu=page.getByRole('menu');
  for(const name of ['내 공통 자소서','제출본','면접 연습','합쳐서 새 버전 만들기']) {
    assert.ok(await menu.getByRole('menuitem',{name,exact:true}).isVisible());
  }
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate(el=>document.activeElement===el));
  await page.setViewportSize({width:390,height:844});
  assert.ok((await editor.boundingBox()).y<260);
  assert.ok(await page.getByText('서버에 저장됨',{exact:true}).isVisible());
  assert.ok(await page.locator('.writing-panel').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await more.click();
  await menu.getByRole('menuitem',{name:'내 공통 자소서'}).click();
  await page.waitForURL(url+'/essay-template');
});

test('문항 바로 아래 글자 수가 바뀌고 왼쪽 버전 목록을 숨겨도 지원 회사가 보인다',async t=>{
  const prompt='서로 다른 의견을 조율해 팀원들이 모두 납득하는 결론을 내린 경험과 본인의 역할을 구체적으로 들려주세요.';
  const application={...writing,sourceUrl:'https://example.com/jobs',questions:[{id:2,prompt,limit:5}]};
  const page=await open(t,'/write/1/2',{'/applications/1':application,'/applications':[application]});
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.waitFor();
  const heading=page.locator('.question-heading');
  const count=heading.locator('.writing-count');
  assert.ok(await heading.getByText('3 / 5자').isVisible());
  assert.ok(await page.locator('#history-panel').getByText('소담식품').isVisible());
  await editor.fill('글자 수 초과');
  assert.equal(await count.textContent(),'7 / 5자');
  assert.equal(await count.getAttribute('data-over'),'true');
  await button(page,'왼쪽 패널 접기').click();
  const footer=page.locator('.writing-foot');
  assert.ok(await footer.getByText('소담식품').isVisible());
  await button(page,'왼쪽 패널 펼치기').click();
  await page.setViewportSize({width:320,height:720});
  await frames(page);
  assert.ok(await footer.getByText('소담식품').isVisible());
  const bar=await footer.boundingBox();
  assert.ok(bar.y+bar.height<=720);
  assert.ok(await page.getByRole('link',{name:'지원하러 가기'}).isVisible());
  assert.ok((await count.boundingBox()).y<(await editor.boundingBox()).y);
  for(const area of [heading,footer])assert.ok(await area.evaluate(el=>el.scrollWidth<=el.clientWidth));
});

test('빈 공통 문항은 본문을 바로 입력하거나 AI 채팅에서 경험을 고를 수 있다',async t=>{
  const page=await open(t,'/essay-template',{
    '/me/essay-template':{version:1,questions:writing.questions},
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.waitFor();
  await button(page,'경험으로 초안 받기').click();
  await button(page,'직접 쓰기').click();
  await editor.fill('공통 문항에 대한 답변');
  assert.equal(await editor.inputValue(),'공통 문항에 대한 답변');
  assert.ok(await page.locator('.question-heading').getByText('12자',{exact:true}).isVisible());
});

test('다른 탭에서 첫 문항을 저장해도 입력이 남고 충돌 시 최신 문항을 연다',async t=>{
  let template={version:0,questions:[]};
  const page=await open(t,'/essay-template',{
    '/me/essay-template':route=>route.fulfill({json:template}),
    '/me/essay-template/questions':route=>route.fulfill({status:409,json:{error:'CONFLICT'}}),
  });
  const first=page.getByLabel('문항 1',{exact:true});
  await first.fill('작성하던 문항');
  template={version:1,questions:writing.questions};
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await button(page,'작성 시작').click();
  await button(page,'다시 불러오기').waitFor();
  assert.equal(await first.inputValue(),'작성하던 문항');
  await button(page,'다시 불러오기').click();
  await page.getByRole('heading',{name:'지원 동기'}).waitFor();
});

test('문항이 많아도 선택한 문항과 추가 버튼이 함께 보이고 서른 번째에서 추가를 막는다',async t=>{
  const questions=Array.from({length:29},(_,index)=>({id:index+2,prompt:'공통 질문 '+(index+1)}));
  const page=await open(t,'/essay-template',{
    '/me/essay-template':{version:29,questions,lastQuestionId:30},
    '/questions/30/writing':{...history,questionId:30},
  });
  const tabs=page.getByRole('navigation',{name:'자소서 문항'});
  const edit=button(tabs,'문항 추가·수정');
  await edit.waitFor();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:720});
    await frames(page);
    const selected=await button(tabs,'Q29').boundingBox();
    assert.ok(selected.x>=(await tabs.boundingBox()).x && selected.x+selected.width<=(await edit.boundingBox()).x);
  }
  await edit.click();
  const dialog=page.getByRole('dialog',{name:'공통 자소서 문항'});
  assert.ok(await dialog.getByRole('textbox',{name:'문항 30',exact:true}).evaluate(node=>document.activeElement===node));
  assert.ok(await button(dialog,'문항 추가').isDisabled());
});
