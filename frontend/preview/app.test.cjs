// npm run build 결과와 모델 선택용 로컬 개발 화면을 실행한다. 계정과 API 응답은 테스트마다 격리한다.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {chromium} = require('playwright');

let browser, server, url, dev;
before(async () => {
  const {createServer,preview} = await import('vite');
  dev = await createServer({root:resolve(__dirname,'..'),configFile:false,cacheDir:'node_modules/.vite-tests',
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null}});
  await dev.listen();
  server = await preview({root:resolve(__dirname,'..'),configFile:false,preview:{host:'127.0.0.1',port:0}});
  url = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({channel:'chrome'});
});
after(async () => {await browser?.close(); await server?.close(); await dev?.close();});

const session={accessToken:'test',expiresIn:3600,user:{id:1,name:'테스트',email:'user@example.com',accountId:'00000000-0000-4000-8000-000000000001'}};
const received = {id:21, category:'project', title:'축제 대기 시간 단축'};
const saved = {clientId:'club', category:'experience', title:'동아리 신입 모집', version:1};
const writing = {id:1,questionSetVersion:0,company:'소담식품',role:'마케팅',stages:[],questions:[{id:2,prompt:'지원 동기'}]};
const draft = {body:'첫 글',revision:1,updatedAt:'2026-12-01T00:00:00Z',baseSnapshotId:null};
const history = {questionId:2,activeVersionId:3,versions:[{id:3,name:'기본',position:1,createdAt:draft.updatedAt,snapshots:[],draft}]};
const button = (area,name) => area.getByRole('button',{name,exact:true});

const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
const loadingStyle=loading=>loading.evaluate(el=>{
  const style=getComputedStyle(el);
  return [style.opacity,style.animationDelay,style.animationDuration];
});

function experiencePlan(application=writing,experienceIds=[],hasWriting=true) {
  return {version:1,questionSetVersion:application.questionSetVersion??0,started:true,
    questions:application.questions.map(({id,prompt,limit})=>({questionId:id,prompt,charLimit:limit??null,
      hasWriting,experienceIds,recommendation:null}))};
}

async function open(t,path,responses={},origin=url,context=browser) {
  const page = await context.newPage({viewport:{width:1440,height:800},reducedMotion:'reduce'});
  t.after(()=>page.close());
  page.setDefaultTimeout(3500);
  await page.route('**/.well-known/**',route=>route.fulfill({json:{resource:'https://ja.example/mcp'}}));
  const application=responses['/applications/1'];
  const current=responses['/questions/2/writing']??history;
  const defaults = {
    '/applications/1/experience-plan':experiencePlan(application?.questions?application:writing,[],
      !!current.versions?.some(version=>version.draft?.body||version.snapshots?.length)),
    '/auth/refresh':session,
    '/applications/1/interview/resume':{version:0,body:''},
    '/resume':{version:0,body:''}, '/applications/1/interview/research':{count:2},
    '/admin/members':memberList,
    '/applications':[writing], '/applications/1':writing, '/questions/2/writing':history,
    '/experience-inbox':[received],
  };
  await page.route('**/api/**',async route=>{
    const key = new URL(route.request().url()).pathname.slice(4);
    const value = responses[key] ?? defaults[key] ?? [];
    if (typeof value==='function') return value(route);
    return route.fulfill({json:value});
  });
  await page.goto(origin+path);
  return page;
}

const alternate={...received,clientId:'festival',version:1};
const recommendation={id:'rec-club',questionId:2,experienceId:saved.clientId,reason:'동아리 사례가 적절해요.',
  insight:'신규 모집 분석',postingQuote:'홍보 담당',experienceQuote:'모집'};

test('첫 작성에서 추천을 미리 배치하고 작성 시작을 눌러야 선택과 추천 ID를 저장한다',async t=>{
  let plan={...experiencePlan(writing,[],false),version:0,started:false};
  const writes=[],requests=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan/recommendations':route=>{
      requests.push(route.request().postDataJSON());
      return route.fulfill({json:{recommendations:[recommendation]}});
    },
    '/applications/1/experience-plan':route=>{
      if(route.request().method()==='PUT'){
        writes.push(route.request().postDataJSON());
        plan=experiencePlan(writing,[saved.clientId],false);
        plan.questions[0].recommendation=recommendation;
      }
      return route.fulfill({json:plan});
    },
  });
  await page.locator('.board .proof').waitFor();
  assert.equal(requests.length,1);
  assert.equal(writes.length,0);
  await button(page,'작성 시작').click();
  await page.locator('.planned-chip .plan-origin').waitFor();
  assert.deepEqual(writes[0].questions,[{questionId:2,experienceIds:['club'],recommendationId:recommendation.id}]);
  const editor=page.getByLabel('자소서 본문',{exact:true});
  assert.equal(await editor.inputValue(),'');
  await page.setViewportSize({width:390,height:844});
  await frames(page);
  assert.ok((await editor.boundingBox()).y<260);
  assert.ok(await button(page,'초안 만들기').isVisible());
});

async function editPlacement(page){
  await page.locator('.plan-launch').click();
  await page.locator('.board .more').click();
  await page.locator('.library .item[data-exp="festival"]').click();
  await page.locator('.board .chip[data-exp="festival"]').waitFor();
}

test('배치 변경이 있으면 뒤로 가기 취소 시 편집을 유지하고 확인하면 원래 경로로 이동한다',async t=>{
  const page=await open(t,'/applications',{
    '/applications':[{...writing,questionCount:1}],
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId]),
  });
  await page.getByRole('link',{name:'소담식품 자소서 열기'}).click();
  await editPlacement(page);
  const editor=page.url();
  const dialogs=[];
  page.on('dialog',dialog=>{
    dialogs.push(dialog.type());
    return dialogs.length===1 ? dialog.dismiss() : dialog.accept();
  });
  await page.goBack();
  await page.waitForURL(editor);
  assert.deepEqual(dialogs,['confirm']);
  assert.equal(await page.locator('.board .chip').count(),2);
  await page.goBack();
  await page.getByRole('link',{name:'소담식품 자소서 열기'}).waitFor();
  assert.deepEqual(dialogs,['confirm','confirm']);
  await page.goForward();
  await page.locator('.plan-launch').click();
  assert.equal(await page.locator('.board .chip').count(),1);
});

test('배치 편집 중 새로고침을 경고하고 변경을 되돌리면 경고를 해제한다',async t=>{
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId]),
  });
  const shouldWarn=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  await editPlacement(page);
  assert.equal(await shouldWarn(),true);
  await button(page.locator('.experience-planner'),'되돌리기').click();
  assert.equal(await shouldWarn(),false);
});

test('배치를 바꾸면 실패한 초안의 재시도와 이전 경험 선택이 남지 않는다',async t=>{
  let plan=experiencePlan(writing,[saved.clientId]);
  const requests=[];
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':route=>{
      if(route.request().method()==='PUT'){
        const [row]=route.request().postDataJSON().questions;
        plan={...experiencePlan(writing,row.experienceIds),version:plan.version+1};
      }
      return route.fulfill({json:plan});
    },
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:[]});
      requests.push(route.request().postDataJSON());
      return route.fulfill({status:503,json:{message:'초안 요청 실패'}});
    },
  });
  const section=page.locator('.planned-experiences');
  await button(section,'초안 만들기').click();
  await button(section,'다시 시도').click();
  await button(section,'다시 시도').waitFor();
  assert.deepEqual(requests[0].experienceIds,[saved.clientId]);
  assert.equal(requests[0].clientId,requests[1].clientId);
  await page.locator('.plan-launch').click();
  await page.locator('.board .remove').click();
  await page.locator('.board .more').click();
  await page.locator('.library .item[data-exp="festival"]').click();
  await page.locator('.experience-planner .save').click();
  await button(section,alternate.title).waitFor();
  assert.equal(await button(page,'다시 시도').count(),0);
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  assert.equal(await button(picker,alternate.title).getAttribute('aria-pressed'),'true');
  await button(picker,'초안 만들기').click();
  await button(picker,'다시 시도').waitFor();
  assert.deepEqual(requests[2].experienceIds,[alternate.clientId]);
  assert.notEqual(requests[2].clientId,requests[0].clientId);
  await button(picker,saved.title).click();
  assert.equal(await button(picker,'다시 시도').count(),0);
});

test('배치와 다른 경험으로 초안을 요청하고 선택 창을 닫아도 채팅에서 같은 요청을 재시도한다',async t=>{
  const requests=[];
  let pending;
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId]),
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:[]});
      requests.push(route.request().postDataJSON());
      if(requests.length===1){pending=route;return;}
      return route.fulfill({status:503,json:{message:'재시도 실패'}});
    },
  });
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await button(picker,alternate.title).click();
  const sent=page.waitForRequest('**/api/questions/2/chat');
  await button(picker,'초안 만들기').click();
  await sent;
  await button(picker.locator('.picker-actions'),'닫기').click();
  await pending.fulfill({status:503,json:{message:'초안 요청 실패'}});
  await button(page,'경험으로 초안 받기').waitFor();
  const failure=page.locator('.chat-failure');
  assert.equal(await failure.getByText('초안 요청 실패').isVisible(),true);
  await button(failure,'다시 시도').click();
  await failure.getByText('재시도 실패').waitFor();
  assert.deepEqual(requests[1].experienceIds,['club','festival']);
  assert.equal(requests[1].clientId,requests[0].clientId);
  await button(page,'경험으로 초안 받기').click();
  await button(picker,'다시 시도').waitFor();
  assert.equal(await failure.count(),0);
});

test('초안에 고른 경험이 너무 길면 선택 창을 닫아도 같은 요청을 재시도하지 않고 선택을 줄이도록 안내한다',async t=>{
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId]),
    '/questions/2/chat':route=>route.request().method()==='GET'?route.fulfill({json:[]}):
      route.fulfill({status:400,json:{error:'CHAT_EXPERIENCE_TOO_LONG',message:'고른 경험이 너무 길어 한 번에 보낼 수 없어요.'}}),
  });
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await button(picker,alternate.title).click();
  await button(picker,'초안 만들기').click();
  await picker.getByText(/경험을 줄여/).waitFor();
  await button(picker,'취소').click();
  const failure=page.locator('.chat-failure');
  await failure.waitFor();
  assert.equal(await button(failure,'다시 시도').count(),0);
  assert.match(await failure.innerText(),/경험을 줄여/);
});

test('배치 창에서 편집 중 분석이 잠기면 문항 선택은 보존하고 열어 둔 추천 근거도 갱신한다',async t=>{
  const plan=experiencePlan(writing,[saved.clientId]);
  plan.questions[0].recommendation=recommendation;
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved,alternate],
    '/applications/1/experience-plan':route=>route.fulfill({json:plan}),
  });
  await page.locator('.plan-launch').click();
  await page.locator('.board .more').click();
  await page.locator('.library .item[data-exp="festival"]').click();
  await page.locator('.board .proof').click();
  const evidence=page.locator('.proposal .evidence');
  await evidence.getByText(recommendation.insight).waitFor();
  plan.questions[0].recommendation={...recommendation,reason:'',insight:''};
  const refreshed=page.waitForResponse('**/api/applications/1/experience-plan');
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await evidence.getByText(recommendation.insight).waitFor({state:'detached'});
  assert.doesNotMatch(await evidence.innerText(),/동아리 사례/);
  assert.match(await evidence.innerText(),/홍보 담당/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.board .remove').count(),2);
  await button(page.locator('.experience-planner'),'되돌리기').click();
  await page.locator('.board .proof').click();
  assert.doesNotMatch(await evidence.innerText(),/신규 모집 분석|동아리 사례/);
});

for(const auto of [true,false]){
  test((auto?'첫 자동 추천':'빈 문항 추천')+'을 보는 중 같은 추천의 분석이 잠기면 이전 해석을 숨긴다',async t=>{
    let plan={...experiencePlan(writing,[],false),version:auto?0:1,started:!auto};
    const page=await open(t,'/write/1/2',{
      '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
      '/experiences':[saved],
      '/applications/1/experience-plan/recommendations':{recommendations:[recommendation]},
      '/applications/1/experience-plan':route=>route.fulfill({json:plan}),
    });
    if(auto)await page.locator('.board .proof').click();
    else{
      await page.locator('.plan-launch').click();
      await button(page,'빈 문항 추천').click();
    }
    const evidence=page.locator('.proposal .evidence');
    await evidence.getByText(recommendation.insight).waitFor();
    plan={...experiencePlan(writing,[saved.clientId],false),version:plan.version+1};
    plan.questions[0].recommendation={...recommendation,reason:'',insight:''};
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await page.locator('.planner-notice').waitFor({state:'attached'});
    assert.doesNotMatch(await evidence.innerText(),/신규 모집 분석|동아리 사례/);
    assert.match(await evidence.innerText(),/홍보 담당/);
    plan={...experiencePlan(writing,[],false),version:plan.version+1};
    const refresh=page.waitForResponse('**/api/applications/1/experience-plan');
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await refresh;
    await page.locator('.planner-notice details').waitFor({state:'detached'});
    assert.doesNotMatch(await evidence.innerText(),/신규 모집 분석|동아리 사례/);
  });
}

for(const hasQuestion of [true,false]){
  test('MCP 저장 링크에서 무료 회원의 내 AI 인사이트를 바로 연다 '+(hasQuestion?'(작성 화면)':'(문항 없음)'),async t=>{
    const item={...writing,questions:hasQuestion?writing.questions:[]};
    const page=await open(t,'/write/1?panel=insight',{
      '/applications':[item], '/applications/1':item,
      [interviewPath]:{version:1,source:'',questions:[],records:[]},
      '/applications/1/insight':{janovel:{state:'locked'},mine:{version:11,updatedAt:'2026-12-19T10:00:00Z',markdown:'저장한 회사 조사'}},
    });
    const saved=page.getByText('저장한 회사 조사',{exact:true});
    await saved.waitFor();
    assert.equal(await button(page,'내 AI').getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByText('구독하면 볼 수 있어요').count(),0);
    assert.equal(new URL(page.url()).pathname,hasQuestion?'/write/1':'/interviews/1');
    await page.setViewportSize({width:390,height:800});
    await page.reload();
    await saved.waitFor();
    await button(page,'JaNovel').click();
    await page.getByText('구독하면 볼 수 있어요').waitFor();
  });
}

test('분석 요청 전에 시작한 조회가 늦어도 완료 결과까지 다시 조회한다',async t=>{
  let reads=0, started=false;
  const previous={janovel:{state:'none'}};
  let delayed;
  const page=await open(t,'/write/1/2?panel=insight',{
    '/applications/1/insight':route=>{
      if(route.request().method()==='POST'){
        started=true;
        return route.fulfill({status:202,json:{janovel:{state:'queued'}}});
      }
      if(started)return route.fulfill({json:{janovel:{state:'done',result:{summary:'분석 완료'}}}});
      if(++reads===2){delayed=route;return;}
      return route.fulfill({json:previous});
    },
  });
  const start=button(page,'분석하기');
  await start.waitFor();
  const pending=page.waitForRequest('**/api/applications/1/insight');
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await pending;
  await start.click();
  await page.getByText(/분석 중이에요|분석 완료/).waitFor();
  await delayed.fulfill({json:previous});
  await page.getByText('분석 완료',{exact:true}).waitFor({timeout:5000});
});

test('내 분석 삭제 전에 시작한 조회가 늦어도 삭제한 분석이 다시 나타나지 않는다',async t=>{
  const previous={janovel:{state:'none'},mine:{version:11,updatedAt:'2026-12-19T10:00:00Z',markdown:'삭제할 분석'}};
  let reads=0,delayed;
  const page=await open(t,'/write/1/2?panel=insight',{
    '/applications/1/insight':route=>{
      if(++reads===2){delayed=route;return;}
      return route.fulfill({json:previous});
    },
    '/applications/1/insight/mine':route=>route.fulfill({status:204}),
  });
  await button(page,'내 AI').click();
  const pending=page.waitForRequest('**/api/applications/1/insight');
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await pending;
  await button(page,'삭제').click();
  await button(page,'내 AI로 인사이트 만들기').waitFor();
  await delayed.fulfill({json:previous});
  await frames(page);
  assert.equal(await button(page,'내 AI').count(),0);
});

test('새 분석과 삭제가 겹치면 열어 본 버전만 보내고 최신 분석을 다시 보여 준다',async t=>{
  let version=10, match;
  const page=await open(t,'/write/1/2?panel=insight',{
    '/applications/1/insight':route=>route.fulfill({json:{janovel:{state:'none'},
      mine:{version,updatedAt:'2026-12-19T10:00:00Z',markdown:version===10?'이전 분석':'새 분석'}}}),
    '/applications/1/insight/mine':route=>{
      match=route.request().headers()['if-match'];
      version=11;
      return route.fulfill({status:409,json:{error:'INSIGHT_CONFLICT',message:'새로 저장된 분석이 있어요.'}});
    },
  });
  await button(page,'내 AI').click();
  await page.getByText('이전 분석').waitFor();
  await button(page,'삭제').click();
  await page.getByText('새 분석',{exact:true}).waitFor();
  assert.equal(match,'"10"');
  await page.getByRole('alert').filter({hasText:'새로 저장된 분석'}).waitFor();
});

test('작성 중에 닫은 의견은 이력에서 다시 열리고 전송 실패 뒤 같은 번호로 재시도한다', async t=>{
  const requests=[];
  const page=await open(t,'/write/1/2',{
    '/improvement-requests':route=>{
      requests.push(route.request().postDataJSON());
      return route.fulfill({status:requests.length===1?503:204});
    },
  });
  const launch=button(page,'의견 보내기');
  await launch.click();
  const text=page.getByRole('textbox',{name:'어떤 점이 바뀌면 좋을까요?'});
  await text.fill('마감 전에 알려 주세요.');
  await page.keyboard.press('Escape');
  await launch.click();
  assert.equal(await text.inputValue(),'마감 전에 알려 주세요.');
  const dialog=page.getByRole('dialog',{name:'의견 보내기'});
  const plane=dialog.locator('.feedback-plane');
  const waiting=await plane.screenshot();
  await button(dialog,'보내기').press('Enter');
  await page.locator('.improvement-dialog [role=alert]').waitFor();
  assert.ok(await dialog.evaluate(node=>node.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await launch.click();
  await button(dialog,'보내기').click();
  await page.getByText('잘 전달했어요!').waitFor();
  assert.ok(!waiting.equals(await plane.screenshot()));
  assert.equal(requests.length,2);
  assert.deepEqual(requests[0],requests[1]);
  assert.deepEqual(Object.keys(requests[0]).sort(),['content','requestId']);
  await button(dialog,'확인').click();
  await launch.click();
  assert.equal(await text.inputValue(),'');
});

test('일반 계정은 개선 요청 메뉴와 주소에서 운영자 목록을 읽지 못한다',async t=>{
  let calls=0;
  const page=await open(t,'/admin/improvement-requests',{
    '/auth/refresh':{...session,user:{...session.user,role:'USER'}},
    '/admin/improvement-requests':route=>{calls++;return route.fulfill({status:403});},
  });
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByRole('link',{name:'개선 요청'}).count(),0);
  assert.equal(calls,0);
});

test('의견을 열 때 운영자 권한이 회수됐으면 방금 보던 본문을 화면에서 지운다',async t=>{
  const page=await open(t,'/admin/improvement-requests',{
    '/auth/refresh':{...session,user:{...session.user,role:'ADMIN'}},
    '/admin/improvement-requests':{items:[{id:5,content:'검토할 의견',createdAt:'2026-12-16T02:00:00Z'}],total:1,unread:1},
    '/admin/improvement-requests/5/read':route=>route.fulfill({status:403}),
  });
  await page.getByRole('link',{name:'개선 요청'}).waitFor();
  await page.getByText('검토할 의견').click();
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByText('검토할 의견').count(),0);
});

test('읽음 처리가 끝나야 안 읽음 필터와 다음 페이지를 열 수 있고 읽은 의견은 다시 나타나지 않는다',async t=>{
  const gate=Promise.withResolvers();
  let seen=false;
  const page=await open(t,'/admin/improvement-requests',{
    '/auth/refresh':{...session,user:{...session.user,role:'ADMIN'}},
    '/admin/improvement-requests':route=>{
      const filter=new URL(route.request().url()).searchParams.get('unread')==='true';
      const item={id:8,content:'방금 받은 의견',createdAt:'2026-12-16T03:00:00Z'};
      return route.fulfill({json:{items:filter&&seen?[]:[item],total:1,unread:seen?0:1,nextBefore:filter?null:8}});
    },
    '/admin/improvement-requests/8/read':async route=>{
      await gate.promise;
      seen=true;
      await route.fulfill({status:204});
    },
  });
  const unread=page.getByRole('button',{name:/^안 읽음 \d+$/});
  await page.getByText('방금 받은 의견').click();
  await frames(page);
  try {
    assert.ok(await unread.isDisabled());
    assert.ok(await button(page,'더 보기').isDisabled());
  } finally {gate.resolve();}
  await unread.click();
  await page.getByText('안 읽은 의견이 없어요.').waitFor();
});

const adminSession={...session,user:{...session.user,role:'ADMIN'}};
const improvements='/admin/improvement-requests';
const opinion=id=>({id,content:'개선 의견 '+id+'번',createdAt:'2026-12-16T03:00:00Z'});
const unreadFilter=page=>page.getByRole('button',{name:/^안 읽음 \d+$/});

const dashboardData={
  members:1234,unread:1,month:{calls:68,costMicrousd:3210000,unpriced:1},
  daily:Array.from({length:7},(_,i)=>({date:'2026-12-'+(10+i),calls:i*2,users:i,signups:i,
    costMicrousd:i*10000,unpriced:0,failed:0,timeouts:0})),
  features:[{name:'chat',calls:42}],recent:[opinion(8)],
};
const usageStats={calls:4,costMicrousd:90000,unpriced:1,inputTokens:400,outputTokens:230,
  cachedTokens:60,cacheWriteTokens:0,failed:0,incomplete:0,timeouts:1,averageMs:750,p95Ms:1100};
const usageData={
  start:'2026-12-10',end:'2026-12-16',total:usageStats,
  features:[{...usageStats,name:'chat'}],models:[{...usageStats,name:'model-test'}],
  ranking:[{userId:82,calls:3,costMicrousd:40000,callRank:1,costRank:2,unpriced:1},
    {userId:51,calls:1,costMicrousd:50000,callRank:2,costRank:1,unpriced:0}],
};

test('일반 계정은 운영 통계 주소를 열어도 메뉴를 보거나 통계를 요청하지 않는다',async t=>{
  let calls=0;
  const block=route=>{calls++;return route.fulfill({status:403});};
  for (const path of ['/admin','/admin/ai-usage','/admin/members']) {
    const page=await open(t,path,{'/admin/dashboard':block,'/admin/ai-usage':block,'/admin/members':block});
    await page.getByText('접근 권한이 없어요.').waitFor();
    assert.equal(await page.getByRole('link',{name:'운영자 페이지'}).count(),0);
  }
  assert.equal(calls,0);
});

const member={id:82,name:'김하늘',email:'sky@example.test'};
const memberList={items:Array.from({length:20},(_,i)=>({id:102-i,name:'회원'+(102-i),email:(102-i)+'@example.test'})),
  total:21,nextBefore:83};
const afterSignup={items:[{id:103,name:'회원103',email:'103@example.test'},...memberList.items.slice(0,-1)],
  total:22,nextBefore:84};
const inherit={daily:null,dailyDrafts:null,dailyChats:null,dailyExperiences:null,monthly:null,monthlyDrafts:null};
const free={...inherit,dailyDrafts:3,dailyChats:10,dailyExperiences:10};
const memberQuota={member,version:'none',day:'2026-12-20',plan:'free',overrides:inherit,effective:free,
  usage:{daily:6,dailyDrafts:1,dailyChats:3,dailyExperiences:2,monthly:12,monthlyDrafts:3},
  plans:[{name:'free',limits:free},{name:'light',limits:{...inherit,dailyDrafts:7,dailyChats:30,dailyExperiences:30}}]};
async function selectMember(page) {
  await page.getByRole('searchbox',{name:'회원 검색'}).fill('하늘');
  await button(page,'검색').click();
  await page.getByRole('button',{name:/김하늘/}).click();
  await page.getByLabel('요금제',{exact:true}).waitFor();
}

test('회원 관리에서 검색 없이 회원을 넘겨 보고 한도를 연 뒤 검색 결과에서 전체 목록으로 돌아간다',async t=>{
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>route.fulfill({json:new URL(route.request().url()).searchParams.get('before')==='83'
      ? {items:[member],total:21,nextBefore:null} : memberList}),
    '/admin/members/search':[member],'/admin/members/82/quota':memberQuota,
  });
  const list=page.getByRole('list',{name:'회원 목록'});
  await list.getByText('회원102',{exact:true}).waitFor();
  assert.equal(await list.getByRole('button').count(),20);
  assert.ok(await button(page,'이전').isDisabled());
  await button(page,'다음').click();
  await list.getByText(member.email).click();
  await page.getByLabel('요금제',{exact:true}).waitFor();
  assert.ok(await button(page,'다음').isDisabled());
  await button(page,'이전').click();
  await list.getByText('회원102',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('요금제',{exact:true}).count(),0);
  await selectMember(page);
  await button(page,'전체 목록').click();
  await list.getByText('회원102',{exact:true}).waitFor();
  assert.equal(await page.getByRole('searchbox',{name:'회원 검색'}).inputValue(),'');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('회원 목록 이동을 취소하면 한도 입력을 유지하고 버리기로 확인해야 다음 페이지를 요청한다',async t=>{
  let requests=0;
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>{
      if (!new URL(route.request().url()).searchParams.has('before')) return route.fulfill({json:memberList});
      requests++;
      return route.fulfill({status:429});
    },
    '/admin/members/102/quota':{...memberQuota,member:memberList.items[0]},
  });
  await page.getByText('회원102',{exact:true}).click();
  const plan=page.getByLabel('요금제',{exact:true});
  await plan.selectOption('light');
  await page.getByLabel('오늘 문항 대화 설정').selectOption('custom');
  const amount=page.getByLabel('오늘 문항 대화 횟수');
  await amount.fill('1');
  page.once('dialog',dialog=>dialog.dismiss());
  await button(page,'다음').click();
  await frames(page);
  assert.equal(requests,0);
  assert.equal(await plan.inputValue(),'light');
  assert.equal(await amount.inputValue(),'1');
  page.once('dialog',dialog=>dialog.accept());
  await button(page,'다음').click();
  await button(page,'다시 시도').waitFor();
  assert.equal(requests,1);
  assert.equal(await plan.count(),0);
});

test('회원 관리에서 전체 목록 복귀와 재검색, 다른 회원 선택을 취소해도 편집값이 남는다',async t=>{
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,'/admin/members/search':[member,memberList.items[0]],
    '/admin/members/82/quota':memberQuota,
  });
  await selectMember(page);
  const plan=page.getByLabel('요금제',{exact:true});
  await plan.selectOption('light');
  const dialogs=[];
  page.on('dialog',dialog=>{dialogs.push(dialog.type());return dialog.dismiss();});
  await button(page,'전체 목록').click();
  assert.equal(await page.getByRole('searchbox',{name:'회원 검색'}).inputValue(),'하늘');
  await button(page,'검색').click();
  await page.getByText('회원102',{exact:true}).click();
  assert.equal(await plan.inputValue(),'light');
  await button(page,'취소').click();
  await button(page,'전체 목록').click();
  await page.getByRole('heading',{name:'회원 목록'}).waitFor();
  assert.deepEqual(dialogs,['confirm','confirm','confirm']);
});

test('회원 목록 갱신으로 선택한 회원이 밀리면 편집 중인 페이지를 유지하고 새 목록을 따로 연다',async t=>{
  let data=memberList;
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>route.fulfill({json:data}),
    '/admin/members/83/quota':{...memberQuota,member:memberList.items.at(-1)},
  });
  const list=page.getByRole('list',{name:'회원 목록'});
  await list.getByText('회원83',{exact:true}).click();
  const plan=page.getByLabel('요금제',{exact:true});
  await plan.selectOption('light');
  data=afterSignup;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('전체 22명').waitFor();
  assert.equal(await list.getByRole('button',{name:/회원83/,pressed:true}).count(),1);
  assert.equal(await list.getByRole('button').count(),20);
  page.once('dialog',dialog=>dialog.dismiss());
  await button(page,'새 목록 보기').click();
  assert.equal(await plan.inputValue(),'light');
  await button(page,'취소').click();
  await button(page,'새 목록 보기').click();
  await list.getByText('회원103',{exact:true}).waitFor();
  assert.equal(await plan.count(),0);
  assert.equal(await list.getByText('회원83',{exact:true}).count(),0);
});

test('회원 목록 맨 아래 회원을 선택해도 상세가 열린 뒤 선택한 행이 보인다',async t=>{
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,'/admin/members/83/quota':{...memberQuota,member:memberList.items.at(-1)},
  });
  const list=page.getByRole('list',{name:'회원 목록'});
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await list.getByText('회원83',{exact:true}).click();
  await page.getByLabel('요금제',{exact:true}).waitFor();
  await frames(page);
  const box=await list.boundingBox();
  const row=await list.getByRole('button',{pressed:true}).boundingBox();
  assert.ok(row.y>=box.y-1 && row.y+row.height<=box.y+box.height+1);
});

test('회원 목록 자동 갱신은 휴대폰에서 편집 위치를 옮기지 않고 권한 회수 시 입력도 가린다',async t=>{
  let data=memberList;
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>data ? route.fulfill({json:data}) : route.fulfill({status:403}),
    '/admin/members/102/quota':{...memberQuota,member:memberList.items[0]},
  });
  await page.setViewportSize({width:390,height:800});
  await page.getByText('회원102',{exact:true}).click();
  await page.getByLabel('이번 달 전체 설정').selectOption('custom');
  const amount=page.getByLabel('이번 달 전체 횟수');
  await amount.fill('12');
  const save=button(page,'변경 저장');
  await save.scrollIntoViewIfNeeded();
  await frames(page);
  const start=await save.boundingBox();
  data=afterSignup;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('전체 22명').waitFor();
  await frames(page);
  assert.equal(await amount.inputValue(),'12');
  assert.ok(Math.abs((await save.boundingBox()).y-start.y)<1);
  data=null;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await amount.count(),0);
  assert.equal(await page.getByRole('list',{name:'회원 목록'}).count(),0);
});

test('회원 목록 권한을 잃으면 열린 회원 정보도 가린다',async t=>{
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>new URL(route.request().url()).searchParams.has('before')
      ? route.fulfill({status:403}) : route.fulfill({json:{items:[member],total:21,nextBefore:82}}),
    '/admin/members/82/quota':memberQuota,
  });
  await page.getByText(member.email,{exact:true}).click();
  await page.getByLabel('요금제',{exact:true}).waitFor();
  await button(page,'다음').click();
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByText(member.email).count(),0);
});

test('회원 목록 조회가 실패해도 다시 시도할 수 있고 한도를 저장하는 동안 페이지가 바뀌지 않는다',async t=>{
  let failed=false,finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,
    '/admin/members':route=>{
      if (failed) return route.fulfill({json:{items:[member],total:21,nextBefore:82}});
      failed=true;
      return route.fulfill({status:429});
    },
    '/admin/members/82/quota':async route=>{
      if (route.request().method()==='GET') return route.fulfill({json:memberQuota});
      await pending;
      return route.fulfill({json:{...memberQuota,plan:'light'}});
    },
  });
  await button(page,'다시 시도').click();
  await page.getByText(member.email,{exact:true}).click();
  await page.getByLabel('요금제',{exact:true}).selectOption('light');
  await button(page,'변경 저장').click();
  try {
    await button(page,'저장 중…').waitFor();
    assert.ok(await button(page,'다음').isDisabled());
  } finally {finish();}
  await page.getByText('저장했어요.').waitFor();
  assert.ok(await button(page,'다음').isEnabled());
});

test('회원 관리에서 검색한 회원의 사용량을 보고 요금제와 개인 한도를 한 번에 저장한다',async t=>{
  let sent;
  const page=await open(t,'/admin?days=30',{
    '/auth/refresh':adminSession,'/admin/dashboard':dashboardData,
    '/admin/members/search':route=>{
      assert.deepEqual(route.request().postDataJSON(),{query:'하늘'});
      return route.fulfill({json:[member]});
    },
    '/admin/members/82/quota':route=>{
      if (route.request().method()==='GET') return route.fulfill({json:memberQuota});
      sent=[route.request().headers()['if-match'],route.request().postDataJSON()];
      return route.fulfill({json:{...memberQuota,version:'updated',plan:'light',
        overrides:{...inherit,dailyChats:0,dailyDrafts:-1},effective:{...inherit,dailyChats:0,dailyExperiences:30}}});
    },
  });
  await page.getByRole('link',{name:'회원 관리'}).click();
  assert.ok(page.url().endsWith('/admin/members'));
  await selectMember(page);
  const chat=page.getByRole('row',{name:/오늘 문항 대화/});
  await chat.getByText('7회',{exact:true}).waitFor();
  await page.getByLabel('요금제',{exact:true}).selectOption('light');
  await page.getByLabel('오늘 문항 대화 설정').selectOption('custom');
  const amount=page.getByLabel('오늘 문항 대화 횟수');
  for (const value of ['-1','0.5','2147483648','']) {
    await amount.fill(value);
    assert.equal(await button(page,'변경 저장').isDisabled(),true);
    assert.equal(await page.getByLabel('오늘 문항 대화 설정').inputValue(),'custom');
  }
  await amount.fill('0');
  await page.getByLabel('오늘 AI 초안 설정').selectOption('unlimited');
  await button(page,'변경 저장').click();
  await page.getByText('저장했어요.').waitFor();
  assert.deepEqual(sent,['"none"',{plan:'light',overrides:{...inherit,dailyChats:0,dailyDrafts:-1}}]);
  assert.equal(await page.getByLabel('요금제',{exact:true}).inputValue(),'light');
  assert.equal(await button(page,'변경 저장').isDisabled(),true);
  await button(page,'개인 설정 해제').click();
  assert.equal(await page.getByLabel('오늘 문항 대화 설정').inputValue(),'plan');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('회원 관리에서 같은 회원을 다시 눌러도 저장 전 입력이 사라지지 않는다',async t=>{
  let reads=0;
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,'/admin/members/search':[member],
    '/admin/members/82/quota':route=>{reads++;return route.fulfill({json:memberQuota});},
  });
  await selectMember(page);
  const plan=page.getByLabel('요금제',{exact:true});
  await plan.selectOption('light');
  await page.getByRole('button',{name:/김하늘/}).evaluate(el=>el.click());
  await frames(page);
  assert.equal(await plan.inputValue(),'light');
  assert.equal(reads,1);
});

test('회원 관리에서 저장이 끝날 때까지 검색과 회원 선택을 막고 저장한 결과를 보여 준다',async t=>{
  let finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,'/admin/members/search':[member,{...member,id:83,name:'이하늘'}],
    '/admin/members/82/quota':async route=>{
      if (route.request().method()==='GET') return route.fulfill({json:memberQuota});
      await pending;
      return route.fulfill({json:{...memberQuota,version:'saved',plan:'light'}});
    },
  });
  await selectMember(page);
  const plan=page.getByLabel('요금제',{exact:true});
  const other=page.getByRole('button',{name:/이하늘/});
  await plan.selectOption('light');
  const saving=page.waitForRequest(r=>r.method()==='PUT' && r.url().endsWith('/82/quota'));
  await button(page,'변경 저장').click();
  await saving;
  try {
    assert.ok(await button(page,'검색').isDisabled());
    assert.ok(await button(page,'전체 목록').isDisabled());
    assert.ok(await page.getByRole('searchbox',{name:'회원 검색'}).isDisabled());
    assert.ok(await page.getByRole('button',{name:/김하늘/}).isDisabled());
    assert.ok(await other.isDisabled());
  } finally {finish();}
  await page.getByText('저장했어요.').waitFor();
  assert.equal(await plan.inputValue(),'light');
  assert.ok(await button(page,'검색').isEnabled());
  assert.ok(await other.isEnabled());
});

test('회원 관리에서 저장 충돌 시 입력을 유지하고 다시 조회한 뒤 권한을 잃으면 회원 정보를 숨긴다',async t=>{
  let reads=0;
  const page=await open(t,'/admin/members',{
    '/auth/refresh':adminSession,'/admin/members/search':[member],
    '/admin/members/82/quota':route=>{
      if (route.request().method()==='PUT') return route.fulfill({status:409});
      if (++reads>1) return route.fulfill({status:403});
      return route.fulfill({json:memberQuota});
    },
  });
  await selectMember(page);
  await page.getByLabel('요금제',{exact:true}).selectOption('light');
  await button(page,'변경 저장').click();
  await page.getByText(/다른 곳에서 바뀌었어요/).waitFor();
  assert.equal(await page.getByLabel('요금제',{exact:true}).inputValue(),'light');
  await button(page,'다시 불러오기').click();
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByText(/sky@example.test/).count(),0);
});

test('운영자 화면에서 기간을 바꾸고 AI 사용량과 기존 안 읽음 목록으로 이동한다',async t=>{
  const periods=[];
  const page=await open(t,'/applications',{
    '/auth/refresh':adminSession,'/experiences':[saved],
    '/admin/dashboard':route=>{
      const days=new URL(route.request().url()).searchParams.get('days');
      periods.push(days);
      return route.fulfill({json:{...dashboardData,members:days==='30'?1250:1234}});
    },
    '/admin/ai-usage':usageData,
    [improvements]:{items:[opinion(8)],total:1,unread:1},
  });
  await page.getByRole('link',{name:'운영자 페이지'}).click();
  await page.getByText('1,234',{exact:true}).waitFor();
  await button(page,'신규 가입').click();
  await button(page,'30일').click();
  await page.getByText('1,250',{exact:true}).waitFor();
  assert.deepEqual(periods,['7','30']);
  assert.equal(await button(page,'신규 가입').getAttribute('aria-pressed'),'true');
  await page.getByRole('link',{name:'AI 사용량',exact:true}).click();
  await page.getByText('model-test').waitFor();
  assert.equal(await button(page,'30일').getAttribute('aria-pressed'),'true');
  await page.getByRole('link',{name:'대시보드'}).click();
  await page.getByRole('link',{name:/안 읽은 의견/}).click();
  await page.getByText(opinion(8).content).waitFor();
  assert.equal(await unreadFilter(page).getAttribute('aria-pressed'),'true');
});

test('일별 추이에서 손을 떼도 선택한 날짜가 남고 마우스와 키보드로 날짜를 바꿀 수 있다',async t=>{
  const context=await browser.newContext({hasTouch:true,viewport:{width:390,height:840},reducedMotion:'reduce'});
  t.after(()=>context.close());
  const page=await open(t,'/admin',{'/auth/refresh':adminSession,'/admin/dashboard':dashboardData},url,context);
  const chart=page.getByRole('slider',{name:'AI 호출 날짜'});
  await chart.tap();
  await frames(page);
  assert.equal(await chart.getAttribute('aria-valuetext'),'2026-12-13 6회');
  await chart.press('Home');
  assert.equal(await chart.getAttribute('aria-valuetext'),'2026-12-10 0회');
  await chart.hover();
  assert.equal(await chart.getAttribute('aria-valuetext'),'2026-12-13 6회');
  await page.mouse.move(0,0);
  assert.equal(await chart.getAttribute('aria-valuetext'),'2026-12-16 12회');
});

test('모바일 30일 추이의 점을 누르면 양 끝과 0회인 날도 해당 날짜를 선택한다',async t=>{
  const context=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:390,height:844},reducedMotion:'reduce'});
  t.after(()=>context.close());
  const daily=Array.from({length:30},(_,i)=>({...dashboardData.daily[0],
    date:'2026-12-'+String(i+1).padStart(2,'0'),calls:i===14?0:i+1}));
  const page=await open(t,'/admin?days=30',{'/auth/refresh':adminSession,'/admin/dashboard':{...dashboardData,daily}},url,context);
  const chart=page.getByRole('slider');
  for (const width of [390,360]) {
    await page.setViewportSize({width,height:844});
    await chart.evaluate(el=>el.scrollIntoView({block:'center'}));
    for (const [i,day] of daily.entries()) {
      const point=await page.locator('.admin-plot i').nth(i).boundingBox();
      await page.touchscreen.tap(point.x+point.width/2,point.y+point.height/2);
      await frames(page);
      assert.equal(await chart.getAttribute('aria-valuetext'),day.date+' '+day.calls+'회');
    }
  }
});

test('권한 회수 뒤 인증 갱신에서 같은 계정의 운영자 권한이 다시 확인되면 새 통계를 요청한다',async t=>{
  let allowed=true,attempts=0,refreshes=0;
  const page=await open(t,'/admin',{
    '/auth/refresh':route=>{refreshes++;return route.fulfill({json:adminSession});},
    '/admin/dashboard':route=>allowed?route.fulfill({json:{...dashboardData,members:refreshes===1?1234:1250}}):route.fulfill({status:403}),
    '/improvement-requests':route=>route.fulfill({status:++attempts===1?401:204}),
  });
  await page.getByText('1,234',{exact:true}).waitFor();
  allowed=false;
  await button(page,'새로고침').click();
  await page.getByText('접근 권한이 없어요.').waitFor();
  const menu=page.getByRole('link',{name:'운영자 페이지'});
  assert.equal(await menu.count(),0);
  allowed=true;
  await button(page,'의견 보내기').click();
  const dialog=page.getByRole('dialog',{name:'의견 보내기'});
  await dialog.getByRole('textbox').fill('권한 재부여 후 의견');
  await button(dialog,'보내기').click();
  await button(dialog,'확인').click();
  assert.equal(refreshes,2);
  await menu.waitFor();
  await page.getByText('1,250',{exact:true}).waitFor();
});

test('한국 자정을 넘어 도착한 대시보드는 새 날짜의 오늘과 이번 달 통계로 갱신한다',async t=>{
  const context=await browser.newContext();
  t.after(()=>context.close());
  await context.clock.setFixedTime(new Date('2026-12-31T23:59:50+09:00'));
  const previous={...dashboardData,daily:dashboardData.daily.map((day,i)=>({...day,date:'2026-12-'+(25+i)}))};
  const next={...previous,month:{calls:0,costMicrousd:null,unpriced:0},
    daily:[...previous.daily.slice(1),{...previous.daily[0],date:'2027-01-01'}]};
  const gate=Promise.withResolvers();
  let count=0;
  const page=await open(t,'/admin',{
    '/auth/refresh':adminSession,
    '/admin/dashboard':async route=>{
      const index=++count;
      if (index===2) await gate.promise;
      return route.fulfill({json:index<3?previous:next});
    },
  },url,context);
  await page.getByText('1,234',{exact:true}).waitFor();
  try {
    const loading=page.waitForRequest(r=>r.url().includes('/admin/dashboard'));
    await button(page,'새로고침').click();
    await loading;
    await page.clock.setFixedTime(new Date('2027-01-01T00:00:00.100+09:00'));
  } finally {gate.resolve();}
  await page.getByRole('slider').and(page.locator('[aria-valuetext="2027-01-01 0회"]')).waitFor();
  assert.match(await page.locator('.admin-metrics').innerText(),/이번 달 \$0\.00/);
  assert.equal(count,3);
});

test('열어 둔 AI 사용량은 한국 자정에 기간을 유지하고 새 날짜로 이동한다',async t=>{
  const context=await browser.newContext({timezoneId:'America/Los_Angeles'});
  t.after(()=>context.close());
  await context.clock.install({time:new Date('2026-12-16T23:59:30+09:00')});
  const periods=[];
  const page=await open(t,'/admin/ai-usage?days=30',{
    '/auth/refresh':adminSession,
    '/admin/ai-usage':route=>{
      periods.push(new URL(route.request().url()).searchParams.get('days'));
      const range=periods.length===1?['2026-11-17','2026-12-16']:['2026-11-18','2026-12-17'];
      return route.fulfill({json:{...usageData,start:range[0],end:range[1]}});
    },
  },url,context);
  await page.getByText('11/17 – 12/16').waitFor();
  await page.clock.fastForward(31000);
  await page.getByText('11/18 – 12/17').waitFor();
  assert.deepEqual(periods,['30','30']);
});

test('브라우저와 서버의 한국 날짜가 다르면 대시보드에 서버의 집계 날짜를 표시한다',async t=>{
  const context=await browser.newContext();
  t.after(()=>context.close());
  await context.clock.setFixedTime(new Date('2026-12-17T00:00:10+09:00'));
  const page=await open(t,'/admin',{'/auth/refresh':adminSession,'/admin/dashboard':dashboardData},url,context);
  await page.getByText('1,234',{exact:true}).waitFor();
  assert.match(await page.locator('.admin-toolbar').innerText(),/12\/16 기준/);
  assert.doesNotMatch(await page.locator('.admin-metrics').innerText(),/오늘|이번 달/);
});

test('운영자 화면에서 안 읽음 바로가기로 들어온 뒤 전체를 선택하면 새로고침해도 전체가 열린다',async t=>{
  const page=await open(t,improvements+'?unread=true',{
    '/auth/refresh':adminSession,[improvements]:{items:[opinion(1)],total:1,unread:1},
  });
  await button(page,'전체 1').click();
  await page.reload();
  await button(page,'전체 1').waitFor();
  assert.equal(await button(page,'전체 1').getAttribute('aria-pressed'),'true');
});

test('AI 사용량에서 미산정 비용을 평균에서 제외하고 순위를 바꾸며 권한 회수 시 통계를 지운다',async t=>{
  let denied=false;
  const page=await open(t,'/admin/ai-usage',{
    '/auth/refresh':adminSession,
    '/admin/ai-usage':route=>denied?route.fulfill({status:403}):route.fulfill({json:usageData}),
  });
  await page.getByText('model-test').waitFor();
  const features=page.getByRole('table',{name:'기능별 사용량'});
  assert.match(await features.innerText(),/\$0\.03\b/);
  const top=page.getByRole('table',{name:'회원별 사용량'}).locator('tbody tr').first();
  assert.match(await top.innerText(),/#82/);
  await button(page,'비용순').click();
  assert.match(await top.innerText(),/#51/);
  await page.setViewportSize({width:360,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  denied=true;
  await button(page,'새로고침').click();
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByText('model-test').count(),0);
});

test('운영자 화면의 빈 통계에 의견을 접수하면 최근 의견과 안 읽은 건수가 갱신된다',async t=>{
  const recent=[];
  const page=await open(t,'/admin',{
    '/auth/refresh':adminSession,
    '/admin/dashboard':route=>route.fulfill({json:{...dashboardData,recent,unread:recent.length,
      month:{calls:0,unpriced:0},features:[],daily:dashboardData.daily.map(day=>({...day,calls:0,costMicrousd:null,users:0}))}}),
    '/improvement-requests':route=>{
      recent.push({...opinion(1),content:route.request().postDataJSON().content});
      return route.fulfill({status:204});
    },
  });
  await page.getByText('받은 의견이 없어요.').waitFor();
  await button(page,'의견 보내기').click();
  const dialog=page.getByRole('dialog',{name:'의견 보내기'});
  await dialog.getByRole('textbox').fill('운영자 화면에서 보낸 의견');
  await button(dialog,'보내기').click();
  await button(dialog,'확인').click();
  await page.getByText('운영자 화면에서 보낸 의견').waitFor();
  await page.getByRole('link',{name:/안 읽은 의견.*1/}).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(),/NaN|Infinity/);
});

test('읽음 요청 중 대시보드로 돌아와도 완료된 읽음 건수가 반영된다',async t=>{
  const gate=Promise.withResolvers();
  let read=false;
  const page=await open(t,improvements,{
    '/auth/refresh':adminSession,
    [improvements]:{items:[opinion(8)],total:1,unread:1},
    [improvements+'/8/read']:async route=>{
      await gate.promise;
      read=true;
      return route.fulfill({status:204});
    },
    '/admin/dashboard':route=>route.fulfill({json:{...dashboardData,unread:read?0:1}}),
  });
  try {
    await page.getByText(opinion(8).content).click();
    await page.getByRole('link',{name:'대시보드'}).click();
    await page.getByRole('link',{name:/안 읽은 의견.*1/}).waitFor();
  } finally {gate.resolve();}
  await page.getByRole('link',{name:/안 읽은 의견.*0/}).waitFor();
});

for (const [tab,detail] of [['대시보드','1,234'],['AI 사용량','model-test'],['지원 현황','1,234']]) {
  test('읽음 요청 중 '+tab+' 화면을 거쳐도 권한 회수 응답을 받으면 운영자 정보를 지운다',async t=>{
    const gate=Promise.withResolvers();
    const page=await open(t,improvements,{
      '/auth/refresh':adminSession,'/admin/dashboard':dashboardData,'/admin/ai-usage':usageData,'/experiences':[saved],
      [improvements]:{items:[opinion(8)],total:1,unread:1},
      [improvements+'/8/read']:async route=>{await gate.promise;return route.fulfill({status:403});},
    });
    try {
      await page.getByText(opinion(8).content).click();
      await page.getByRole('link',{name:tab,exact:true}).click();
      if (tab==='지원 현황') await page.getByRole('link',{name:'운영자 페이지'}).click();
      await page.getByText(detail,{exact:true}).waitFor();
    } finally {gate.resolve();}
    await page.getByText('접근 권한이 없어요.').waitFor();
    assert.equal(await page.getByText(detail).count(),0);
    assert.equal(await page.getByRole('link',{name:'운영자 페이지'}).count(),0);
    assert.equal(await page.getByText(opinion(8).content).count(),0);
    assert.equal(await page.getByRole('table',{name:'회원별 사용량'}).count(),0);
  });
}

for (const [filter,description] of [['?unread=true','다른 필터로 돌아온 경우'],['','같은 필터의 첫 조회가 늦게 도착한 경우']]) {
  test('읽음 요청 중 '+description+'에도 목록과 안 읽음 건수가 갱신된다',async t=>{
    const read=Promise.withResolvers(),list=Promise.withResolvers();
    let seen=false,loads=0;
    const page=await open(t,improvements+filter,{
      '/auth/refresh':adminSession,'/admin/dashboard':dashboardData,
      [improvements]:async route=>{
        const item={...opinion(8),readAt:seen?'2026-12-16T03:05:00Z':null};
        if (++loads===2 && !filter) await list.promise;
        return route.fulfill({json:{items:[item],total:1,unread:item.readAt?0:1}});
      },
      [improvements+'/8/read']:async route=>{
        await read.promise;
        seen=true;
        return route.fulfill({status:204});
      },
    });
    try {
      await page.getByText(opinion(8).content).click();
      await page.getByRole('link',{name:'대시보드'}).click();
      await page.getByRole('link',{name:/안 읽은 의견/}).waitFor();
      const loading=page.waitForRequest(request=>request.url().includes(improvements+'?unread=false'));
      await page.getByRole('link',{name:'개선 요청',exact:true}).click();
      await loading;
      if (filter) await button(page,'안 읽음 1').waitFor();
      const response=page.waitForResponse(result=>result.url().endsWith(improvements+'/8/read'));
      read.resolve();
      await (await response).finished();
      await frames(page);
    } finally {read.resolve();list.resolve();}
    await button(page,'안 읽음 0').waitFor();
    await page.getByText(opinion(8).content).waitFor();
    assert.equal(await page.locator('.improvement-list .unread').count(),0);
  });
}

for (const seenId of [1,31]) {
  test('더 보기 전에 다른 운영자가 '+(seenId===1?'마지막':'첫 페이지의')+' 의견을 읽으면 미열람 목록과 건수를 함께 갱신한다',async t=>{
    const rows=Array.from({length:31},(_,index)=>opinion(31-index));
    const page=await open(t,improvements,{
      '/auth/refresh':adminSession,
      [improvements]:route=>{
        const params=new URL(route.request().url()).searchParams;
        const before=Number(params.get('before'))||Infinity;
        const pending=rows.filter(row=>!row.readAt);
        const rest=(params.get('unread')==='true'?pending:rows).filter(row=>row.id<before);
        return route.fulfill({json:{items:rest.slice(0,30),total:rows.length,unread:pending.length,
          nextBefore:rest.length>30?rest[29].id:null}});
      },
    });
    await unreadFilter(page).click();
    await button(page,'더 보기').waitFor();
    await page.getByText(opinion(31).content).waitFor();
    rows.find(row=>row.id===seenId).readAt='2026-12-16T03:05:00Z';
    await button(page,'더 보기').click();
    await button(page,'안 읽음 30').waitFor();
    await page.getByText(opinion(seenId).content).waitFor({state:'hidden'});
    await page.getByText(opinion(seenId===1?31:1).content).waitFor();
    assert.equal(await page.locator('.improvement-list .unread').count(),30);
    assert.equal(await button(page,'더 보기').count(),0);
  });
}

test('운영자가 빈 개선 요청 화면에서 의견을 보내면 목록과 전체·안 읽음 건수가 갱신된다',async t=>{
  const items=[];
  const page=await open(t,improvements,{
    '/auth/refresh':adminSession,
    [improvements]:route=>route.fulfill({json:{items,total:items.length,unread:items.length}}),
    '/improvement-requests':route=>{
      items.push({...opinion(1),content:route.request().postDataJSON().content});
      return route.fulfill({status:204});
    },
  });
  await page.getByText('받은 의견이 없어요.').waitFor();
  await button(page,'의견 보내기').click();
  const dialog=page.getByRole('dialog',{name:'의견 보내기'});
  await dialog.getByRole('textbox').fill('방금 보낸 의견');
  await button(dialog,'보내기').click();
  await button(dialog,'확인').click();
  await page.getByText('방금 보낸 의견').waitFor();
  await button(page,'전체 1').waitFor();
  await button(page,'안 읽음 1').waitFor();
});

test('안 읽음에서 펼친 의견은 재연결 후에도 남고 권한 회수 시 사라진다',async t=>{
  let read=false,denied=false;
  const page=await open(t,improvements,{
    '/auth/refresh':adminSession,
    [improvements]:route=>denied?route.fulfill({status:403}):
      route.fulfill({json:{items:read?[]:[opinion(1)],total:1,unread:read?0:1}}),
    [improvements+'/1/read']:route=>{read=true;return route.fulfill({status:204});},
  });
  async function reconnect() {
    await page.context().setOffline(true);
    await page.waitForFunction(()=>!navigator.onLine);
    const response=page.waitForResponse(r=>r.url().includes(improvements+'?unread=true'));
    await page.context().setOffline(false);
    await (await response).finished();
    await frames(page);
  }
  await unreadFilter(page).click();
  await page.getByText(opinion(1).content).click();
  await button(page,'안 읽음 0').waitFor();
  await reconnect();
  const expanded=page.locator('.improvement-list [aria-expanded=true]');
  assert.equal(await expanded.count(),1);
  assert.match(await expanded.innerText(),/개선 의견 1번/);
  assert.equal(await page.getByText('안 읽은 의견이 없어요.').count(),0);
  denied=true;
  await reconnect();
  await page.getByText('접근 권한이 없어요.').waitFor();
  assert.equal(await page.getByText(opinion(1).content).count(),0);
});

for(const [task,description,image] of [
  ['초안','초안을 작성하고 있어요.','writing-hamster'],
  ['피드백 받기','문항과 본문을 살펴보고 있어요.','wheel-hamster'],
  ['맞춤법 검사','맞춤법을 확인하고 있어요.','wheel-hamster'],
  ['경험 추출','내 경험으로 저장할 내용을 찾고 있어요.','wheel-hamster'],
  ['답변','답변을 작성하고 있어요.','writing-hamster'],
]){
  test(task+' 요청을 기다리는 동안에만 작업에 맞는 햄스터가 보인다',async t=>{
    const gate=Promise.withResolvers();
    t.after(()=>gate.resolve());
    const page=await open(t,'/write/1/2',{
      '/experiences':[saved],
      '/questions/2/chat':async route=>{
        if(route.request().method()==='GET')return route.fulfill({json:[]});
        await gate.promise;
        return route.fulfill({status:503});
      },
    });
    if(task==='초안'){
      await button(page,'경험으로 초안 받기').click();
      const picker=page.getByRole('dialog',{name:'경험 고르기'});
      await button(picker,saved.title).click();
      await button(picker,'초안 만들기').click();
    }else if(task==='답변'){
      await page.getByLabel('AI에게 보낼 메시지').fill('다듬어 줘');
      await button(page,'보내기').click();
    }else await button(page,task).click();
    const status=page.locator((task==='초안'?'.experience-picker-modal ':'.chat-panel ')+'.chat-pending[role=status]');
    await status.waitFor();
    assert.equal(await status.innerText(),description);
    const hamster=status.locator('img[alt=""]');
    const picture=await hamster.evaluate(async img=>{await img.decode();return img.currentSrc;});
    assert.ok(picture.includes(image) && picture.endsWith('#still'),picture);
    if(task==='피드백 받기'||task==='초안'){
      const still=await hamster.screenshot();
      await page.waitForTimeout(160);
      assert.ok(still.equals(await hamster.screenshot()));
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.waitForTimeout(260);
      assert.ok(!still.equals(await hamster.screenshot()));
    }
    gate.resolve();
    await status.waitFor({state:'detached'});
  });
}

test('모바일 빈 문항에서 초안 요청 후 채팅을 열지 않아도 글 쓰는 햄스터가 보인다',async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/experiences':[saved],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId],false),
    '/questions/2/chat':async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:[]});
      await gate.promise;
      return route.fulfill({status:503});
    },
  });
  await page.setViewportSize({width:360,height:740});
  await button(page.locator('.planned-experiences'),'초안 만들기').click();
  const pending=page.locator('.planned-experiences .chat-pending');
  await pending.waitFor();
  assert.equal(await page.locator('.chat-pending:visible').count(),1);
  assert.ok(await pending.locator('img').isVisible());
  gate.resolve();
  await pending.waitFor({state:'detached'});
});

for (const [path,api] of [['/write/1/2','/questions/2/chat'],['/experiences?chat=1','/experience-chat']]) {
  test(path+'의 배포 빌드는 모델을 지정하지 않고 새 답변과 다시 읽은 대화에서 모델명을 숨긴다',async t=>{
    const requests=[];
    const page=await open(t,path,{
      '/experiences':[saved],
      [api]:route=>{
        const user={id:1,role:'user',text:'도와주세요'};
        const assistant={id:2,role:'assistant',text:'확인했어요.',model:'gpt-6.3-astra',
          action:path.startsWith('/write/')?'feedback':null};
        if(route.request().method()==='GET')return route.fulfill({json:requests.length?[user,assistant]:[]});
        requests.push(route.request().postDataJSON());
        return route.fulfill({json:{user,assistant}});
      },
    });
    const input=page.getByLabel('AI에게 보낼 메시지');
    await input.fill('도와주세요');
    assert.equal(await page.getByRole('combobox',{name:'AI 모델'}).count(),0);
    await button(page,'보내기').click();
    const log=page.getByRole('log');
    const checkReply=async()=>{
      await log.getByText('확인했어요.').waitFor();
      assert.doesNotMatch(await log.innerText(),/Astra|gpt-6/);
      assert.equal(await log.locator('.chat-reply-model').count(),0);
      if(path.startsWith('/write/'))assert.ok(await log.getByText('문항 피드백',{exact:true}).isVisible());
    };
    await checkReply();
    assert.equal('model' in requests[0],false);
    await page.reload();
    await checkReply();
  });

  test(path+'의 로컬 개발 화면에서는 AI 모델을 선택해 보내고 새로고침 후에도 답변별 모델을 구분한다',async t=>{
    const messages=[];
    const page=await open(t,path,{
      '/experiences':[saved],
      [api]:route=>{
        if(route.request().method()==='GET') return route.fulfill({json:messages});
        const {text,clientId,model}=route.request().postDataJSON();
        const user={id:messages.length+1,clientId,text,role:'user'};
        const assistant={id:user.id+1,clientId:clientId+':reply',role:'assistant',model,text:'답변'};
        messages.push(user,assistant);
        return route.fulfill({json:{user,assistant}});
      },
    },'http://127.0.0.1:'+dev.httpServer.address().port);
    const selector=page.getByRole('combobox',{name:'AI 모델'});
    const replies=page.getByRole('log').locator('.chat-reply-model');
    assert.equal(await selector.inputValue(),'');
    assert.deepEqual(await selector.locator('option').allTextContents(),['기본 모델','Luna','Terra','Sol','Astra']);
    for (const model of ['gpt-6-luna','gpt-6.2-sol']) {
      await selector.selectOption(model);
      await page.getByLabel('AI에게 보낼 메시지').fill('같은 문장을 다듬어 줘');
      await button(page,'보내기').click();
      await replies.nth(model==='gpt-6-luna'?0:1).waitFor();
      assert.equal(messages.at(-1).model,model);
    }
    await page.reload();
    await replies.nth(1).waitFor();
    assert.deepEqual(await replies.allTextContents(),['Luna','Sol']);
    if(path.startsWith('/write/'))assert.equal(await replies.first().getAttribute('title'),null);
    assert.equal(await selector.inputValue(),'');
  });
}

test('계정을 누르면 바로 설정이 열리고 연결 안내를 다녀와도 입력한 직무와 문체를 함께 저장한다',async t=>{
  let stored={targetRole:'기획자',writingStyle:'간결하게',version:3};
  const page=await open(t,'/applications',{
    '/experiences':[saved],
    '/me/settings':route=>{
      if(route.request().method()==='PUT') {
        assert.equal(route.request().headers()['if-match'],'"3"');
        stored={...route.request().postDataJSON(),version:4};
      }
      return route.fulfill({json:stored});
    },
    '/mcp/connections':[{clientId:'calendar',name:'달력 비서',scopes:['schedule.add'],connectedAt:'2026-12-10T00:00:00Z'}],
  });
  const account=page.getByRole('button',{name:/테스트.*계정 설정/});
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await account.click();
  await dialog.getByText(session.user.email,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:/희망 직무.*기획자/}).click();
  await dialog.getByLabel('희망 직무').fill('서비스 기획자');
  await button(dialog,'연결된 AI').click();
  await dialog.locator('.connection-heading').getByText('달력 비서',{exact:true}).waitFor();
  await button(dialog,'내 AI 연결').click();
  await page.getByRole('dialog',{name:'내 AI 연결'}).waitFor();
  await page.keyboard.press('Escape');
  await dialog.locator('.connection-heading').getByText('달력 비서',{exact:true}).waitFor();
  await button(dialog,'계정').click();
  assert.equal(await dialog.getByLabel('희망 직무').inputValue(),'서비스 기획자');
  await dialog.getByLabel('문체 선호').fill('짧은 문장으로');
  await button(dialog,'저장').click();
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(stored,{targetRole:'서비스 기획자',writingStyle:'짧은 문장으로',version:4});
  assert.ok(await account.evaluate(el=>el===document.activeElement));
});

test('모바일에서 뒤늦은 첫 안내가 계정 창을 가리지 않고 설정 조회가 실패해도 로그아웃을 재시도할 수 있다',async t=>{
  const experiences=Promise.withResolvers();
  t.after(()=>experiences.resolve());
  let attempts=0;
  const page=await open(t,'/applications',{
    '/experiences':async route=>{await experiences.promise;await route.fulfill({json:[]})},
    '/me/settings':route=>route.fulfill({status:503,json:{}}),
    '/auth/logout':route=>route.fulfill({status:++attempts===1?503:204}),
  });
  await page.setViewportSize({width:360,height:700});
  await button(page,'메뉴 열기').click();
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await dialog.waitFor();
  experiences.resolve();
  await button(dialog,'다시 시도').waitFor();
  assert.deepEqual(await page.getByRole('dialog').evaluateAll(nodes=>nodes.map(el=>el.ariaLabel)),['개인 설정']);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await button(dialog,'로그아웃').click();
  await dialog.getByText(/로그아웃하지 못했어요/).waitFor();
  await button(dialog,'로그아웃').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(attempts,2);
});

test('접힌 사이드바에서도 문체를 고칠 수 있고 충돌 시 직접 최신 내용을 불러오거나 취소한다',async t=>{
  let latest={targetRole:'마케팅',writingStyle:'간결하게',version:1};
  const page=await open(t,'/schedule',{
    '/me/settings':route=>route.request().method()==='PUT'
      ? route.fulfill({status:409,json:{error:'SETTINGS_CONFLICT'}}) : route.fulfill({json:latest}),
  });
  await button(page,'사이드바 접기').click();
  await button(page,'테스트 계정 설정').click();
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await dialog.getByRole('button',{name:/문체 선호/}).click();
  const style=dialog.getByLabel('문체 선호');
  assert.ok(await style.evaluate(el=>el===document.activeElement));
  await style.fill('내가 고친 문체');
  latest={...latest,writingStyle:'다른 탭에서 저장한 문체',version:2};
  await button(dialog,'저장').click();
  const reload=button(dialog,'최신 내용 불러오기');
  await reload.waitFor();
  assert.equal(await style.inputValue(),'내가 고친 문체');
  await reload.click();
  await reload.waitFor({state:'hidden'});
  assert.equal(await style.inputValue(),latest.writingStyle);
  await style.fill('취소할 내용');
  await button(dialog,'취소').click();
  await dialog.getByText(latest.writingStyle).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
});

test('배포 CSS가 한 번 500을 반환하면 페이지 이동 없이 스타일을 다시 받아 지원 현황을 표시한다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  let requests=0, navigations=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame()) navigations++});
  await page.route('**/*.css*',route=>++requests===1 ? route.fulfill({status:500}) : route.continue());
  await page.reload();
  await page.getByRole('navigation',{name:'전역 메뉴'}).waitFor();
  assert.equal(await page.locator('.mobile-menu-toggle').isVisible(),false);
  assert.equal(requests,2);
  assert.equal(navigations,1);
});

test('배포 CSS 재시도까지 실패하면 깨진 화면 대신 직접 다시 시도할 수 있다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  let requests=0;
  await page.route('**/*.css*',route=>++requests<=2 ? route.fulfill({status:500}) : route.continue());
  await page.reload();
  const retry=button(page,'다시 시도');
  await retry.waitFor();
  assert.equal(requests,2);
  assert.equal(await page.locator('.career-sidebar').count(),0);
  await retry.click();
  await page.getByRole('navigation',{name:'전역 메뉴'}).waitFor();
  assert.equal(requests,3);
});

test('동작 줄이기에서는 로그인 확인 뒤 비행을 생략하고 랜딩 첫 화면을 바로 연다',async t=>{
  const refresh=Promise.withResolvers();
  t.after(()=>refresh.resolve());
  const page=await open(t,'/',{'/auth/refresh':async route=>{
    await refresh.promise;
    await route.fulfill({status:401});
  }});
  const scene=page.locator('#root > .app-loading i');
  await scene.waitFor();
  assert.match(await scene.evaluate(el=>getComputedStyle(el).backgroundImage),/loading-j/);
  refresh.resolve();
  await page.locator('.land-hero').waitFor();
  assert.equal(await scene.count(),0);
  assert.equal(await page.locator('.land-intro').count(),0);
  assert.equal(await page.locator('.land-plane').evaluate(el=>el.getAnimations().length),0);
});

test('J 주위를 돌며 커진 비행기 한 대가 랜딩 제목 옆 점선 끝에 그대로 남는다',async t=>{
  const refresh=Promise.withResolvers();
  t.after(()=>refresh.resolve());
  const page=await open(t,'/',{'/auth/refresh':async route=>{
    await refresh.promise;
    await route.fulfill({status:401});
  }});
  await page.emulateMedia({reducedMotion:'no-preference'});
  refresh.resolve();
  await page.locator('.land-hero').waitFor();
  const plane=page.locator('.land-plane');
  assert.equal(await plane.count(),1);
  const [left,right,large,end,still]=await plane.evaluate(async el=>{
    const [flight]=el.getAnimations();
    flight.pause();
    function at(progress) {
      flight.currentTime=progress*flight.effect.getTiming().duration;
      return el.getBoundingClientRect().toJSON();
    }
    const samples=[.12,.35,.64,1].map(at);
    flight.finish();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return [...samples,el.getBoundingClientRect().toJSON()];
  });
  assert.ok(left.x+left.width<720 && right.x>720);
  assert.ok(large.width>left.width*2 && large.width>end.width);
  assert.ok(end.x>0 && end.x+end.width<left.x && end.y<left.y);
  assert.ok(Math.abs(still.x-end.x)<1 && Math.abs(still.y-end.y)<1);
  assert.equal(await page.locator('.land-intro').count(),0);
});

test('첫 화면의 로고는 로그인이 빨리 끝나도 첫 표시부터 최소 300ms 동안 보인다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  const shown=await page.waitForFunction(()=>{
    const first=performance.getEntriesByName('first-contentful-paint')[0];
    if(first && !document.querySelector('#root > .app-loading')) return performance.now()-first.startTime;
  });
  const elapsed=await shown.jsonValue();
  assert.ok(elapsed>=300, '첫 화면 표시 시간 '+elapsed+'ms');
  await page.getByRole('navigation',{name:'전역 메뉴'}).waitFor();
});

test('로그인 확인부터 작성 이력을 열 때까지 접힌 J가 움직이고 동작 줄이기에서는 멈춘다',async t=>{
  const refresh=Promise.withResolvers(), writingReady=Promise.withResolvers();
  t.after(()=>{refresh.resolve();writingReady.resolve()});
  const page=await open(t,'/write/1/2',{
    '/auth/refresh':async route=>{await refresh.promise;await route.fulfill({json:session})},
    '/questions/2/writing':async route=>{await writingReady.promise;await route.fulfill({json:history})},
  });
  const loading=page.getByRole('status',{name:'불러오는 중'});
  await loading.waitFor();
  assert.ok(await loading.getByText('JaNovel.',{exact:true}).isVisible());
  const scene=loading.locator('i');
  assert.ok(await scene.isVisible());
  assert.equal(await loading.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  const still=await scene.screenshot();
  await page.waitForTimeout(180);
  assert.ok(still.equals(await scene.screenshot()));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForTimeout(600);
  assert.ok(!still.equals(await scene.screenshot()));
  refresh.resolve();
  await page.getByRole('status',{name:'작성 이력을 불러오는 중이에요.'}).waitFor();
  writingReady.resolve();
  await page.getByLabel('자소서 본문',{exact:true}).waitFor();
  assert.equal(await page.locator('.app-loading').count(),0);
});

test('지원 목록의 회사·일정·상태 사이 여백과 모바일 행 여백에서 해당 공고 상세를 연다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  const row=page.locator('.application-table tbody tr');
  for(const cell of ['.application-company','.application-schedule','.application-stage']){
    const box=await row.locator(cell).boundingBox();
    await page.mouse.click(box.x+box.width*0.65,box.y+box.height/2);
    await page.waitForURL(url+'/application/1');
    await page.goBack();
  }
  await page.setViewportSize({width:390,height:844});
  await frames(page);
  const box=await row.locator('.application-company').boundingBox();
  await page.mouse.click(box.x+box.width+5,box.y+box.height/2);
  await page.waitForURL(url+'/application/1');
});

test('지원 목록의 직무·일정·상태·더보기·자소서는 행 링크와 독립적으로 동작한다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  const row=page.locator('.application-table tbody tr');
  await button(row,'직무 수정: 마케팅').click();
  await row.getByRole('textbox',{name:'직무 수정'}).click();
  await page.keyboard.press('Escape');
  await button(row,'소담식품 일정 수정').click();
  await page.getByRole('dialog',{name:'소담식품 일정'}).waitFor();
  await page.keyboard.press('Escape');
  for(const name of [/소담식품 상태 수정/,/소담식품 더보기/]){
    await row.getByRole('button',{name}).click();
    await row.getByRole('menu',{name}).waitFor();
    await page.keyboard.press('Escape');
  }
  assert.equal(page.url(),url+'/applications');
  await row.getByRole('link',{name:'소담식품 자소서 열기'}).click();
  await page.waitForURL(url+'/write/1');
});

test('공고 통합 수정에서 회사와 마감, 문항을 함께 저장하면 검색한 목록에 그대로 남는다',async t=>{
  let item={...writing,sourceUrl:'https://sodam.example/jobs',sourceText:'원문',version:7,questionSetVersion:3,
    deadline:{kind:'rolling'},sections:[{id:4,title:'주요 업무',body:'매장 운영'}]};
  const writes=[];
  const page=await open(t,'/applications',{
    '/experiences':[saved],
    '/applications':route=>route.fulfill({json:[{id:1,company:item.company,role:item.role,stages:[],questionCount:1,
      deadline:item.deadline,version:item.version,questionSetVersion:item.questionSetVersion}]}),
    '/applications/1':route=>{
      const request=route.request();
      if(request.method()==='PUT'){
        const body=request.postDataJSON();
        writes.push([request.headers()['if-match'],body]);
        item={...item,...body,version:item.version+1};
      }
      return route.fulfill({json:item,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+item.version+'"'}});
    },
    '/applications/1/questions/2':route=>{
      const request=route.request();
      writes.push([request.headers()['if-match'],request.postDataJSON()]);
      const question={id:2,...request.postDataJSON()};
      item={...item,questions:[question],questionSetVersion:4};
      return route.fulfill({json:question,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"4"'}});
    },
  });
  const search=page.getByRole('searchbox',{name:'회사·직무 검색'});
  await search.fill('소담');
  await button(page,'소담식품 공고 수정').click();
  const dialog=page.getByRole('dialog',{name:'공고 수정'});
  assert.equal(await dialog.getByLabel('지원 링크').inputValue(),'https://sodam.example/jobs');
  assert.equal(await dialog.getByLabel('항목 1 내용').inputValue(),'매장 운영');
  await dialog.getByPlaceholder('회사명').fill('소담유통');
  await dialog.getByLabel('지원 마감').selectOption('always_open');
  await button(dialog,'자소서 문항').click();
  await dialog.getByLabel('문항 1',{exact:true}).fill('지원한 이유');
  await button(dialog,'변경 저장').click();
  await page.getByRole('link',{name:'소담유통',exact:true}).waitFor();
  assert.equal(page.url(),url+'/applications');
  assert.equal(await search.inputValue(),'소담');
  assert.deepEqual(writes,[
    ['"7"',{company:'소담유통',role:'마케팅',sourceUrl:'https://sodam.example/jobs',sourceText:'원문',deadline:{kind:'always_open'}}],
    ['"3"',{prompt:'지원한 이유',limit:null}],
  ]);
});

test('모바일 보드에서 공고 통합 수정을 취소하면 입력을 버리고 카드와 포커스를 유지한다',async t=>{
  const item={...writing,statusId:3,version:1,questionSetVersion:1};
  const page=await open(t,'/applications',{
    '/experiences':[saved],'/applications':[item],'/applications/1':item,
    '/application-statuses':[{id:3,name:'지원 예정',group:'not_started',color:'gray'}],
  });
  await page.setViewportSize({width:390,height:844});
  await button(page,'보드').click();
  const edit=button(page.locator('.application-board-card'),'소담식품 공고 수정');
  await edit.click();
  const dialog=page.getByRole('dialog',{name:'공고 수정'});
  await dialog.getByPlaceholder('회사명').fill('임시 입력');
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await button(dialog,'취소').click();
  assert.equal(page.url(),url+'/applications');
  assert.ok(await edit.evaluate(el=>el===document.activeElement));
  await edit.click();
  assert.equal(await dialog.getByPlaceholder('회사명').inputValue(),'소담식품');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
});

test('공고 통합 수정은 상세에서도 열리고 문항이 없는 공고의 기본 정보만 저장해도 문항을 자동으로 추가하지 않는다',async t=>{
  const item={...writing,version:1,questionSetVersion:1,questions:[],sourceUrl:'https://sodam.example/jobs'};
  const writes=[];
  const page=await open(t,'/application/1',{
    '/applications/1':route=>{
      if(route.request().method()==='PUT'){
        writes.push(route.request().postDataJSON());
        Object.assign(item,writes[0],{version:2});
      }
      return route.fulfill({json:item,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+item.version+'"'}});
    },
    '/postings/shared-questions/lookup':{id:6,questions:[{prompt:'공통 지원 동기'}]},
    '/applications/1/questions':route=>{writes.push(route.request().postDataJSON());return route.fulfill({status:400})},
  });
  await button(page,'공고 수정').click();
  const dialog=page.getByRole('dialog',{name:'공고 수정'});
  await dialog.getByPlaceholder('지원하는 직무').fill('상품 기획');
  await button(dialog,'변경 저장').click();
  await page.getByRole('heading',{name:'상품 기획'}).waitFor();
  assert.equal(writes.length,1);
  assert.equal(page.url(),url+'/application/1');
});

test('공고 통합 수정에서 일부만 저장되면 바뀐 값을 다시 보내지 않고, 외부 문항을 덮어쓰지 않는다',async t=>{
  let item={...writing,version:7,questionSetVersion:3};
  const writes=[];
  const page=await open(t,'/applications',{
    '/experiences':[saved],'/applications':[item],
    '/applications/1':route=>{
      if(route.request().method()==='PUT'){
        writes.push('회사');
        item={...item,...route.request().postDataJSON(),version:8};
      }
      return route.fulfill({json:item,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+item.version+'"'}});
    },
    '/applications/1/questions/2':route=>{
      writes.push('문항');
      if(writes.length===3)item={...item,questionSetVersion:4,questions:[...item.questions,{id:3,prompt:'다른 탭에서 추가'}]};
      return route.fulfill({status:503,json:{error:'UNAVAILABLE'}});
    },
  });
  await button(page,'소담식품 공고 수정').click();
  const dialog=page.getByRole('dialog',{name:'공고 수정'});
  await dialog.getByPlaceholder('회사명').fill('소담유통');
  const prompt=dialog.getByLabel('문항 1',{exact:true});
  await prompt.fill('지원한 이유');
  const save=button(dialog,'변경 저장');
  await save.click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await prompt.inputValue(),'지원한 이유');
  await save.click();
  const reload=button(dialog,'서버 값 다시 불러오기');
  await reload.waitFor();
  assert.ok(await save.isDisabled());
  assert.equal(await prompt.inputValue(),'지원한 이유');
  assert.deepEqual(writes,['회사','문항','문항']);
  await reload.click();
  assert.equal(await dialog.getByLabel('문항 2',{exact:true}).inputValue(),'다른 탭에서 추가');
  assert.equal(await dialog.getByPlaceholder('회사명').inputValue(),'소담유통');
});

test('좁은 지원 목록에서도 수정과 더보기를 가리지 않고 각각 열 수 있다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  await page.setViewportSize({width:340,height:720});
  const row=page.locator('.application-table tbody tr');
  const more=button(row,'소담식품 더보기');
  const edit=button(row,'소담식품 공고 수정');
  const bounds=await row.boundingBox();
  for(const action of [more,edit]){
    const box=await action.boundingBox();
    assert.ok(box.x+box.width<=bounds.x+bounds.width);
  }
  await more.click();
  await page.getByRole('menuitem',{name:'지원 기록 삭제'}).waitFor();
  await page.keyboard.press('Escape');
  await edit.click();
  await page.getByPlaceholder('회사명').waitFor();
});

test('지원 현황에서 면접을 열면 사이드바가 유지되고 목록 요청 중에도 다른 메뉴로 이동할 수 있다',async t=>{
  const ready=Promise.withResolvers();
  t.after(()=>ready.resolve());
  const page=await open(t,'/applications',{
    '/experiences':[saved],
    '/interviews':async route=>{await ready.promise;await route.fulfill({json:[]})},
  });
  const nav=page.getByRole('navigation',{name:'전역 메뉴'});
  const menu=name=>nav.getByRole('link',{name,exact:true});
  await menu('면접 준비').waitFor();
  const sidebar=await nav.elementHandle();
  await page.route('**/assets/Interviews-*.js',async route=>{await ready.promise;await route.continue()});
  await Promise.all([page.waitForRequest('**/api/interviews'),menu('면접 준비').click()]);
  assert.equal(await menu('면접 준비').getAttribute('aria-current'),'page');
  assert.ok(await sidebar.isVisible());
  const loading=page.locator('.career-main').getByRole('status',{name:'불러오는 중'});
  assert.deepEqual(await loadingStyle(loading),['0','0.25s','0s']);
  await loading.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  assert.equal(await loading.evaluate(el=>getComputedStyle(el).opacity),'1');
  assert.ok(await loading.locator('i').evaluate(el=>getComputedStyle(el).backgroundImage!=='none'));
  assert.ok(!(await loading.getByText('JaNovel.',{exact:true}).isVisible()));
  await menu('내 경험').click();
  await page.getByRole('heading',{name:'내 경험',exact:true}).waitFor();
  const response=page.waitForResponse('**/api/interviews');
  ready.resolve();
  await response;
  await frames(page);
  assert.ok(await sidebar.isVisible());
  assert.equal(await menu('내 경험').getAttribute('aria-current'),'page');
});

test('내 경험을 처음 열 때도 목록이 오기 전에 메뉴와 제목이 보인다',async t=>{
  const ready=Promise.withResolvers();
  t.after(()=>ready.resolve());
  const page=await open(t,'/schedule',{
    '/experiences':async route=>{await ready.promise;await route.fulfill({json:[saved]})},
  });
  const nav=page.getByRole('navigation',{name:'전역 메뉴'});
  const link=nav.getByRole('link',{name:'내 경험'});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.route('**/assets/Experiences-*.js',async route=>{await ready.promise;await route.continue()});
  await link.click();
  await page.getByRole('heading',{name:'내 경험',exact:true}).waitFor();
  assert.equal(await link.getAttribute('aria-current'),'page');
  assert.ok(await nav.isVisible());
  const loading=page.locator('.career-main').getByRole('status',{name:'불러오는 중'});
  assert.deepEqual(await loadingStyle(loading),['0','0.25s','0.15s']);
  ready.resolve();
  await page.getByText(saved.title,{exact:true}).waitFor();
  assert.equal(await loading.count(),0);
});

test('기기가 꺼져 있어도 연결된 AI를 오류 없이 표시하고 스크롤바 없이 긴 목록 끝까지 이동한다',async t=>{
  const page=await open(t,'/applications',{
    '/experiences':[saved],
    '/device/connections':route=>route.fulfill({status:404,body:''}),
    '/mcp/connections':['Claude','ChatGPT'].map(name=>({
      clientId:name,name,scopes:['experiences.import','postings.add','schedule.add'],connectedAt:'2026-12-14T00:00:00Z',
    })),
  });
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await button(dialog,'연결된 AI').click();
  const body=dialog.locator('.settings-body');
  await body.getByText('ChatGPT',{exact:true}).first().waitFor();
  assert.equal(await button(dialog,'다시 시도').count(),0);
  await body.locator('summary').first().click();
  for(const width of [1280,375]){
    await page.setViewportSize({width,height:540});
    assert.equal(await body.evaluate(el=>getComputedStyle(el).scrollbarWidth),'none');
    await body.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    assert.ok(await body.evaluate(el=>el.scrollTop>0 && el.scrollTop+el.clientHeight>=el.scrollHeight-1));
  }
  await button(dialog,'내 AI 연결').click();
  const chooser=page.getByRole('dialog',{name:'내 AI 연결'});
  await chooser.getByRole('group',{name:'연결할 AI'}).waitFor();
  assert.equal(await button(chooser,'나중에').count(),0);
  await button(chooser,'닫기').click();
  await dialog.getByText('ChatGPT',{exact:true}).first().waitFor();
});

test('개인 설정의 내 AI 연결은 이미 연결한 앱도 먼저 연결 안내를 열고 요청에서 빠진 권한을 구분한다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved],'/mcp/connections':['Claude','ChatGPT'].map(name=>({
    clientId:name,name,scopes:['experiences.import','postings.add','schedule.add'],connectedAt:'2026-12-14T00:00:00Z',
  }))});
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copied=text;};});
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  await button(page,'연결된 AI').click();
  await button(page,'내 AI 연결').click();
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  for(const name of ['ChatGPT','Claude']){
    await button(dialog,name+' 연결 안내').click();
    await dialog.getByRole('heading',{name:name+'에 JaNovel 추가'}).waitFor();
    assert.equal(await page.evaluate(()=>window.copied),undefined);
    await button(dialog,'요청 예시 보기').click();
    const active=dialog.getByRole('group',{name:'요청할 작업'});
    assert.deepEqual(await active.getByRole('button').allTextContents(),['경험 가져오기','일정 추가','공고 등록']);
    const missing=dialog.getByRole('group',{name:'추가 권한 필요'});
    assert.deepEqual(await missing.getByRole('listitem').allTextContents(),
      ['제출본 조회','면접 질문·답변','자소서 작성','제출본 변경','공고 인사이트 저장']);
    assert.equal(await missing.getByRole('button').count(),0);
    await button(dialog,'이전').click();
    await dialog.getByRole('heading',{name:name+'에 JaNovel 추가'}).waitFor();
    await button(dialog,'이전').click();
  }
  await dialog.getByRole('group',{name:'연결할 AI'}).waitFor();
});

test('Claude 연결 안내는 주소 조회가 끝날 때까지 기다려 마지막 단계가 사라지지 않는다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved],'/mcp/connections':[
    {clientId:'a',name:'Claude',scopes:['schedule.add'],connectedAt:'2026-12-14T00:00:00Z'},
  ]});
  const pending=Promise.withResolvers();
  await page.route('**/.well-known/**',route=>pending.resolve(route));
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  await button(page,'연결된 AI').click();
  await button(page,'내 AI 연결').click();
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  const claude=button(dialog,'Claude 연결 안내');
  const route=await pending.promise;
  await claude.waitFor();
  assert.ok(await claude.isDisabled());
  assert.ok(await dialog.getByRole('status').isVisible());
  await route.fulfill({json:{resource:'https://ja.example/mcp'}});
  await claude.click();
  await dialog.getByRole('heading',{name:'자동 입력된 주소 확인하기'}).waitFor();
  await button(dialog,'다음 단계').click();
  await button(dialog,'다음 단계').click();
  assert.equal(await dialog.locator('.setup-progress').innerText(),'3 / 3');
  assert.ok(await dialog.getByRole('heading',{name:'허용할 작업 고르기'}).isVisible());
});

for(const settings of [true,false]){
  test((settings?'설정':'경험 가져오기')+'에서 이름이 같은 AI는 연결을 고르고 순서가 바뀌어도 선택한 연결의 권한만 쓴다',async t=>{
    const first={clientId:'a',name:'ChatGPT',scopes:['postings.add'],connectedAt:'2026-12-14T00:00:00Z'};
    const second={clientId:'b',name:'ChatGPT',scopes:['schedule.add'],connectedAt:'2026-12-12T00:00:00Z'};
    let connections=[first,second];
    const page=await open(t,'/applications',{
      '/experiences':settings?[saved]:[], '/experience-inbox':[],
      '/mcp/connections':route=>route.fulfill({json:connections}),
    });
    const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
    if(settings){
      await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
      await button(page,'연결된 AI').click();
      await button(page,'내 AI 연결').click();
      await button(dialog,'ChatGPT 연결 안내').click();
      await button(dialog,'요청 예시 보기').click();
    }else{
      const apps=dialog.getByRole('group',{name:'연결한 AI'});
      await apps.waitFor();
      assert.deepEqual(await apps.getByRole('button').allInnerTexts(),['ChatGPT']);
      await apps.getByRole('button').click();
    }
    const choices=dialog.getByRole('group',{name:'연결 선택'});
    const tasks=dialog.getByRole('group',{name:'요청할 작업'});
    await choices.waitFor();
    assert.equal(await tasks.count(),0);
    assert.equal(await choices.getByRole('button').count(),2);
    await choices.getByRole('button',{name:/연결.*일정 추가/}).click();
    assert.deepEqual(await tasks.getByRole('button').allTextContents(),['일정 추가']);
    async function refresh(rows){
      connections=rows;
      const updated=page.waitForResponse('**/api/mcp/connections');
      await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
      await updated;
      await frames(page);
    }
    await refresh([second,first]);
    assert.deepEqual(await tasks.getByRole('button').allTextContents(),['일정 추가']);
    await button(dialog,'이전').click();
    await choices.getByRole('button',{name:/공고 등록/}).click();
    assert.deepEqual(await tasks.getByRole('button').allTextContents(),['공고 등록']);
    await refresh([second]);
    assert.equal(await tasks.count(),0);
    await dialog.getByRole('group',{name:settings?'연결할 AI':'연결한 AI'}).waitFor();
  });
}

test('연결된 AI에서 현재 허용한 작업과 앱별 권한 추가 순서를 구분하고 연결을 유지한다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved],'/mcp/connections':['Claude','ChatGPT'].map(name=>({
    clientId:name,name,scopes:['experiences.import','postings.add','schedule.add'],connectedAt:'2026-12-14T00:00:00Z',
  }))});
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await button(dialog,'연결된 AI').click();
  for(const [name,width] of [['Claude',1280],['ChatGPT',375]]){
    await page.setViewportSize({width,height:800});
    const row=dialog.getByRole('article').filter({hasText:name});
    await row.getByText(name,{exact:true}).first().waitFor();
    assert.match(await row.innerText(),/허용한 작업[^]*경험 가져오기 · 공고 등록 · 일정 추가/);
    assert.doesNotMatch(await row.innerText(),/제출본 변경/);
    await row.locator('summary').first().click();
    const guide=row.locator('.scope-guide');
    assert.match(await guide.innerText(),new RegExp(name+'[^]*다시 연결'));
    assert.match(await guide.innerText(),/허용할 작업[^]*연결/);
    assert.match(await guide.innerText(),/제출본 조회[^]*면접 질문·답변[^]*자소서 작성[^]*제출본 변경/);
    assert.ok((await button(row,'연결 끊기').boundingBox()).y < (await guide.boundingBox()).y);
    assert.ok(await row.evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
  assert.equal(await dialog.getByRole('article').count(),2);
});

test('배포 화면에서는 커뮤니티와 친구를 숨기고 예전 주소에서도 지원 현황으로 돌아온다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  const nav=page.getByRole('navigation',{name:'전역 메뉴'});
  await nav.waitFor();
  assert.equal(await nav.getByRole('link',{name:/커뮤니티|친구/}).count(),0);
  for(const path of ['/community/write','/friends?friend=jian','/chat?conversation=jian','/#/community']){
    await page.goto(url+path);
    await page.waitForURL(url+'/applications');
    await nav.waitFor();
    assert.equal(await page.locator('.friends-layout,.community-board').count(),0);
  }
});

for(const local of [false,true]){
  test((local?'로컬':'배포')+' 수신함은 예시 알림을 새로 만들지 않고 저장된 예시만 정리한다',async t=>{
    const origin=local?'http://127.0.0.1:'+dev.httpServer.address().port:url;
    const page=await open(t,'/applications',{'/experiences':[saved]},origin);
    const nav=page.getByRole('navigation',{name:'전역 메뉴'});
    await nav.waitFor();
    assert.equal(await nav.getByRole('link',{name:/커뮤니티|친구/}).count(),local?2:0);
    const inbox=page.locator('.career-inbox-link');
    assert.equal(await inbox.getAttribute('aria-label'),'수신함');
    await page.evaluate(()=>{
      const key='janovel.preview.social';
      localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),invites:['keep@example.com'],
        inbox:['request-harin','message-j1','comment-c1'].map(id=>({id,kind:'message',personId:'jian',text:'예시 알림'}))}));
    });
    await page.goto(origin+'/inbox');
    await page.getByRole('dialog',{name:'수신함'}).getByText('아직 받은 알림이 없어요.').waitFor();
    const data=await page.evaluate(()=>JSON.parse(localStorage.getItem('janovel.preview.social')));
    assert.deepEqual(data.inbox,[]);
    assert.deepEqual(data.invites,['keep@example.com']);
    assert.equal(await inbox.getAttribute('aria-label'),'수신함');
    if(!local)assert.equal(page.url(),origin+'/applications');
  });
}

test('로컬 메뉴에서 아직 받지 못한 화면을 열어도 사이드바는 그대로 쓸 수 있다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]},'http://127.0.0.1:'+dev.httpServer.address().port);
  const ready=Promise.withResolvers();
  t.after(()=>ready.resolve());
  await page.route('**/src/pages/Community.jsx*',async route=>{await ready.promise;await route.continue()});
  const nav=page.getByRole('navigation',{name:'전역 메뉴'});
  await nav.getByRole('link',{name:'커뮤니티'}).click();
  await page.getByRole('status',{name:'불러오는 중'}).waitFor();
  assert.ok(await nav.isVisible());
  await nav.getByRole('link',{name:'일정',exact:true}).click();
  ready.resolve();
  await page.getByRole('heading',{name:'일정',exact:true}).waitFor();
  assert.equal(await page.locator('.app-loading').count(),0);
});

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

const interviewPath='/applications/1/interview';
const recordingPath=interviewPath+'/questions/q/recording';
const flowView=(answerFlow=['기존'])=>({version:1,source:'',records:[],questions:[
  {id:'q',prompt:'무엇을 했나요?',answer:'검증했어요.',answerFlow},
  {id:'next',prompt:'결과는요?',answer:'다른 답변',answerFlow:[]},
]});
const noRecording=route=>route.fulfill({status:404,json:{error:'RECORDING_NOT_FOUND'}});
const firstKeyword=dialog=>dialog.getByLabel('키워드 1',{exact:true});

function roundFixture() {
  const rows=['r1','r2'].map((clientId,i)=>({clientId,kind:'event',applicationId:1,type:'면접',title:(i+1)+'차 면접',startDate:null}));
  const view=flowView();
  view.questions.forEach((q,i)=>q.roundId=rows[i].clientId);
  const responses={'/schedule-items':rows,[interviewPath]:route=>{
    if(route.request().method()==='PUT'){
      const body=route.request().postDataJSON();
      if(body.questions.some(q=>q.roundId && !rows.some(row=>row.clientId===q.roundId)
          && !view.questions.some(old=>old.id===q.id && old.roundId===q.roundId))){
        return route.fulfill({status:400,json:{error:'INVALID_INTERVIEW_ROUND',message:'이 지원 건의 면접 일정을 선택해 주세요.'}});
      }
      Object.assign(view,body,{version:view.version+1});
    }
    return route.fulfill({json:view});
  }};
  return {rows,view,responses};
}

test('면접 예상 질문 · 미제출을 선택하면 공고만 사용하고 선택한 질문을 현재 회차에 저장한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const calls=[];
  responses[interviewPath+'/suggestions']=route=>{
    calls.push(route.request().postDataJSON());
    return route.fulfill({json:{questions:[
      {prompt:'어떻게 검증했나요?',intent:'검증 방법',source:'posting',quote:'마케팅'},
      {prompt:'어떤 결과였나요?',intent:'성과 확인',source:'posting',quote:'소담식품'},
    ]}});
  };
  const page=await open(t,'/interviews/1?round=r2',responses);
  const begin=page.getByRole('button',{name:/자소서 없이 예상 질문 만들기/});
  await begin.waitFor();
  assert.deepEqual(calls,[]);
  await begin.click();
  const candidate=page.getByRole('checkbox',{name:'어떻게 검증했나요?'});
  await candidate.check();
  assert.match(calls[0].requestId,/^[0-9a-f-]{36}$/);
  assert.deepEqual(calls,[{requestId:calls[0].requestId,roundId:'r2',useSubmissions:false}]);
  assert.equal(view.questions.length,1);
  const saved=page.waitForResponse(interviewPut);
  await button(page,'질문 1개 추가').click();
  await saved;
  assert.deepEqual(view.questions.map(q=>[q.roundId,q.prompt,q.answer]),[
    ['r1','무엇을 했나요?','검증했어요.'],['r2','어떻게 검증했나요?',''],
  ]);
});

test('면접 예상 질문 · 생성 중 회차를 옮기면 이전 자료의 늦은 응답을 표시하거나 저장하지 않는다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const gate=Promise.withResolvers();
  responses[interviewPath+'/suggestions']=async route=>{
    await gate.promise;
    await route.fulfill({json:{questions:[{prompt:'이전 회차 질문',intent:'의도',quote:'공고',source:'posting'}]}});
  };
  const page=await open(t,'/interviews/1?round=r2',responses);
  await page.getByRole('button',{name:/자소서 없이 예상 질문 만들기/}).click();
  await button(page,'생성 취소').waitFor();
  await page.getByRole('button',{name:/면접 회차 · 2차/}).click();
  await page.getByRole('menuitemradio',{name:'1차 면접'}).click();
  gate.resolve();
  await page.getByLabel('답변',{exact:true}).waitFor();
  await frames(page);
  assert.equal(await page.getByText('이전 회차 질문').count(),0);
  assert.equal(view.version,1);
});

test('면접 회차 · 순서 변경을 취소하면 그대로 두고 적용하면 새로고침과 연습에도 반영한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.push({id:'last',roundId:'r1',prompt:'마지막 질문',answer:'마지막 답변'});
  const page=await open(t,'/interviews/1?round=r1',responses);
  const answer=page.getByLabel('답변',{exact:true});
  await button(page,'순서 변경').click();
  await button(page,'질문 2 위로 이동').click();
  await button(page,'취소').click();
  assert.equal(view.version,1);
  await answer.fill('바꾼 답변');
  await button(page,'순서 변경').click();
  await button(page,'질문 1 아래로 이동').press('Enter');
  const saved=page.waitForResponse(r=>interviewPut(r) && r.request().postDataJSON().questions[0].id==='last');
  await button(page,'적용').click();
  await saved;
  assert.deepEqual(view.questions.map(q=>q.id),['last','next','q']);
  await page.reload();
  assert.equal(await answer.inputValue(),'바꾼 답변');
  await page.getByRole('link',{name:'AI 모의면접'}).click();
  await page.getByText('질문 미리보기').click();
  assert.match(await page.locator('.practice-preview-list').innerText(),/마지막 질문[^]*무엇을 했나요/);
});

test('면접 회차 · 삭제된 질문 링크에서 첫 질문을 끌어 옮겨도 편집하던 답변을 유지한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.push({id:'last',roundId:'r1',prompt:'마지막 질문',answer:'마지막 답변'});
  const page=await open(t,'/interviews/1?round=r1&question=deleted',responses);
  const answer=page.getByLabel('답변',{exact:true});
  const selected=await answer.inputValue();
  await button(page,'순서 변경').click();
  const handles=page.locator('.interview-grip');
  const start=await handles.first().boundingBox(),end=await handles.last().boundingBox();
  await page.mouse.move(start.x+10,start.y+10);
  await page.mouse.down();
  await page.mouse.move(end.x+10,end.y+20,{steps:10});
  await page.mouse.up();
  // dnd-kit이 드래그를 끝낸 직후 50ms 동안 클릭을 막는다.
  await page.waitForTimeout(80);
  const saved=page.waitForResponse(interviewPut);
  await button(page,'적용').click();
  await saved;
  assert.deepEqual(view.questions.map(q=>q.id),['last','next','q']);
  assert.equal(await answer.inputValue(),selected);
  assert.equal(new URL(page.url()).searchParams.get('question'),'q');
});

test('면접 순서 변경에서 긴 질문을 읽는 동안 손잡이와 이동 버튼을 쓸 수 있다',async t=>{
  const {view,responses}=roundFixture();
  view.questions[0].prompt='질문 내용 '.repeat(140);
  view.questions.push({id:'last',roundId:'r1',prompt:'마지막 질문',answer:''});
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.setViewportSize({width:320,height:570});
  await button(page,'순서 변경').click();
  const list=page.getByRole('list',{name:'질문 순서'});
  for(const position of [0,0.5]){
    await list.evaluate((el,ratio)=>el.scrollTop=el.scrollHeight*ratio,position);
    await frames(page);
    assert.ok(await list.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return [...el.firstElementChild.querySelectorAll('.interview-grip,button')].every(control=>{
        const rect=control.getBoundingClientRect();
        return rect.top>=box.top && rect.bottom<=box.bottom;
      });
    }));
  }
});

test('면접 질문 순서를 키보드로 바꾸면 목록이 이동한 질문을 따라간다',async t=>{
  const {view,responses}=roundFixture();
  for(let i=2;i<=12;i++)view.questions.push({id:'q'+i,roundId:'r1',prompt:'질문 '+i,answer:''});
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.setViewportSize({width:1024,height:680});
  await button(page,'순서 변경').click();
  const list=page.getByRole('list',{name:'질문 순서'});
  await button(list,'질문 6 아래로 이동').focus();
  for(let i=0;i<6;i++){
    await page.keyboard.press('Enter');
    await frames(page);
    assert.ok(await list.evaluate(el=>el.contains(document.activeElement) &&
      document.activeElement.getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom));
  }
  assert.ok(await button(list,'질문 12 위로 이동').evaluate(el=>el===document.activeElement));
});

test('면접 회차 · 모바일에서 모두 펼치거나 인쇄하면 현재 회차의 긴 답변을 모두 표시한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.push({id:'last',roundId:'r1',prompt:'마지막 질문',answer:'마지막 답변'});
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.setViewportSize({width:320,height:680});
  const text='첫 문단\n\n'+'답변'.repeat(240)+'\n끝';
  await page.getByLabel('답변',{exact:true}).fill(text);
  await button(page,'모두 펼치기').click();
  const answers=page.getByRole('list',{name:'예상 질문과 답변'});
  assert.deepEqual(await answers.locator('p').allTextContents(),[text,'마지막 답변']);
  assert.ok(await answers.locator('p').first().evaluate(el=>el.scrollHeight<=el.clientHeight && el.clientHeight>250));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await button(page,'질문 2 답변 편집').click();
  assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'마지막 답변');
  await button(page,'키워드만 보기').click();
  await button(page,'PDF 저장').click();
  await page.emulateMedia({media:'print'});
  assert.deepEqual(await answers.locator('p').allTextContents(),[text,'마지막 답변']);
  const output=await page.locator('body').innerText();
  assert.match(output,/소담식품[^]*1차 면접[^]*무엇을 했나요[^]*마지막 질문/);
  assert.doesNotMatch(output,/결과는요|다른 답변|참고 자료|인쇄 창 열기|면접 예상 질문|총 2문항/);
  assert.ok(await answers.locator('p').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=16),
    '답변 글자 크기는 12pt 이상 유지한다');
  assert.ok(await answers.locator('li').first().evaluate(item=>{
    const left=tag=>item.querySelector(tag).getBoundingClientRect().left;
    return left('h3')>left('span') && Math.abs(left('p')-left('h3'))<1;
  }), '인쇄물에서 번호 오른쪽에 질문과 답변의 시작점을 맞춘다');
  assert.ok(await answers.evaluate(list=>{
    const [first,second]=list.children;
    const gap=second.querySelector('h3').getBoundingClientRect().top-first.querySelector('p').getBoundingClientRect().bottom;
    return gap>=parseFloat(getComputedStyle(first.querySelector('p')).fontSize);
  }), '인쇄할 때 앞 답변과 다음 질문 사이에 한 글자 높이 이상 띄운다');
});

test('면접 PDF · 페이지가 넘어가도 문항 번호와 질문, 짧은 답변은 함께 읽힌다',async t=>{
  const view=flowView();
  view.questions=Array.from({length:18},(_,i)=>({
    id:'q'+i,prompt:'질문'+(i+1)+'번',answer:'첫 줄\n'+(i%4===1?'':'둘째 줄\n')+'끝'+(i+1)+'번',answerFlow:[],
  }));
  const page=await open(t,'/interviews/1',{[interviewPath]:view});
  await button(page,'PDF 저장').click();
  await page.evaluate(()=>document.fonts.ready);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(await page.pdf({preferCSSPageSize:true}))});
  t.after(()=>task.destroy());
  const pdf=await task.promise;
  assert.ok(pdf.numPages>1 && pdf.numPages<=3,'두세 줄 답변 18개를 A4 세 장 안에 담는다');
  const pages=[];
  for(let i=1;i<=pdf.numPages;i++){
    const {items}=await (await pdf.getPage(i)).getTextContent();
    pages.push(items.map(item=>item.str).join('').replace(/\s/g,''));
  }
  for(const [i,{prompt,answer}] of view.questions.entries()){
    const block=String(i+1).padStart(2,'0')+prompt+answer.replace(/\s/g,'');
    assert.ok(pages.some(text=>text.includes(block)),prompt);
  }
});

test('면접 질문 추가는 넓은 화면에서 탭 바로 옆, 좁은 화면에서 질문 목록 왼쪽에 둔다',async t=>{
  const page=await open(t,'/interviews/1',{[interviewPath]:flowView()});
  const add=button(page,'질문 추가');
  await add.waitFor();
  await page.evaluate(()=>document.fonts.ready);
  const tabs=await page.getByRole('navigation',{name:'면접 준비'}).boundingBox();
  const desktop=await add.boundingBox();
  assert.ok(desktop.x>=tabs.x+tabs.width && desktop.x-tabs.x-tabs.width<=32);
  for(const width of [1024,390,320]){
    await page.setViewportSize({width,height:760});
    const action=await add.boundingBox();
    const list=await page.getByRole('list',{name:'예상 질문 목록'}).boundingBox();
    assert.ok(Math.abs(list.x-action.x)<2 && action.y+action.height<=list.y);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await add.click();
  await page.getByLabel('예상 질문',{exact:true}).press('Escape');
  await frames(page);
  assert.ok(await add.evaluate(el=>el===document.activeElement));
});

test('면접 보기 · 질문마다 키워드와 답변을 같이 펼치고 키워드만 보거나 다시 한 문항씩 쓴다',async t=>{
  const view=flowView(['관찰','실행']);
  view.questions[1].answerFlow=['결과 확인'];
  const page=await open(t,'/interviews/1',{[interviewPath]:view});
  const controls=page.getByRole('group',{name:'질문 보기'});
  await controls.waitFor();
  assert.deepEqual(await controls.getByRole('button').allTextContents(),['모두 펼치기','키워드만 보기']);
  const answer=page.getByLabel('답변',{exact:true});
  await button(controls,'모두 펼치기').click();
  const sheet=page.getByRole('list',{name:'예상 질문과 답변'});
  assert.match(await sheet.innerText(),/관찰[^]*실행[^]*검증했어요[^]*결과는요[^]*결과 확인[^]*다른 답변/);
  await button(controls,'하나씩 보기').click();
  assert.equal(await answer.inputValue(),'검증했어요.');
  await button(controls,'모두 펼치기').click();
  await button(controls,'키워드만 보기').click();
  const keywords=await page.getByRole('list',{name:'예상 질문 목록'}).innerText();
  assert.match(keywords,/관찰[^]*실행[^]*결과 확인/);
  assert.doesNotMatch(keywords,/검증했어요|다른 답변/);
  assert.equal(await answer.count(),0);
  await button(controls,'모두 펼치기').click();
  assert.match(await sheet.innerText(),/관찰[^]*검증했어요/);
});

test('면접 회차 · 삭제 확인 중 뒤로 가면 이전 회차의 질문을 삭제할 수 없다',async t=>{
  const {view,responses}=roundFixture();
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.getByRole('button',{name:/면접 회차 · 1차/}).click();
  await page.getByRole('menuitemradio',{name:/2차/}).click();
  await page.getByRole('heading',{name:'결과는요?'}).waitFor();
  await button(page,'질문 삭제').click();
  const dialog=page.getByRole('dialog',{name:'질문 삭제'});
  await dialog.waitFor();
  await page.goBack();
  await page.getByRole('heading',{name:'무엇을 했나요?'}).waitFor();
  assert.equal(await dialog.count(),0);
  await page.goForward();
  await button(page,'질문 삭제').click();
  await button(dialog,'삭제').click();
  await button(page,'질문 직접 추가').waitFor();
  assert.deepEqual(view.questions.map(q=>q.id),['q']);
});

for(const action of ['질문 입력','키워드 편집','녹음']){
  test('면접 회차 · 일정 순서가 바뀌어도 '+action+' 중인 회차를 유지한다',async t=>{
    const {rows,responses}=roundFixture();
    let uploads=0;
    const page=await open(t,'/interviews/1',{...responses,[recordingPath]:noRecording,
      [interviewPath+'/questions/next/recording']:route=>{
        if(route.request().method()==='GET')return noRecording(route);
        uploads++;
        return route.fulfill({status:204});
      }});
    const dialog=page.getByRole('dialog');
    await page.getByRole('heading',{name:'결과는요?'}).waitFor();
    if(action==='녹음'){
      await mockMicrophone(page);
      await button(page,'답변 녹음').click();
      await button(dialog,'녹음 시작').click();
      await button(dialog,'녹음 끝내기').waitFor();
    }else if(action==='질문 입력'){
      await button(page,'질문 추가').click();
      await page.getByLabel('예상 질문',{exact:true}).fill('입력 중');
    }else{
      await button(page,'키워드 추가').click();
      await firstKeyword(dialog).fill('입력 중');
    }
    rows[0].startDate=rows[0].endDate='2099-01-01';
    const refresh=page.waitForResponse('**/api/schedule-items');
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await refresh;
    await frames(page);
    assert.match(await page.locator('.interview-round').innerText(),/2차 면접/);
    if(action==='녹음'){
      await button(dialog,'녹음 끝내기').click();
      await button(dialog,'다시 녹음').waitFor();
      assert.equal(uploads,1);
    }else{
      const input=action==='질문 입력'?page.getByLabel('예상 질문',{exact:true}):firstKeyword(dialog);
      assert.equal(await input.inputValue(),'입력 중');
    }
  });
}

test('면접 회차 · 첫 질문을 입력하다 일정이 사라져도 다른 면접에 저장하지 않는다',async t=>{
  const {rows,view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'질문 직접 추가').click();
  const input=page.getByLabel('예상 질문',{exact:true});
  await input.fill('두 번째 면접 질문');
  rows.pop();
  const refresh=page.waitForResponse('**/api/schedule-items');
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refresh;
  await frames(page);
  assert.equal(await input.count(),1);
  assert.equal(await input.inputValue(),'두 번째 면접 질문');
  await input.press('Enter');
  await button(page,'저장할 회차 선택').waitFor();
  assert.equal(view.version,1);
});

test('면접 회차 · 가져오기를 열어 둔 동안 사라진 질문은 선택 개수에서 제외한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions[1].roundId='r1';
  const page=await open(t,'/interviews/1?round=r2&from=r1',responses);
  const dialog=page.getByRole('dialog');
  const first=dialog.getByRole('checkbox',{name:'무엇을 했나요?'});
  await first.check();
  view.questions.shift();
  view.version++;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await first.waitFor({state:'detached'});
  assert.equal(await button(dialog,'1개 가져오기').count(),0);
  assert.equal(await button(dialog,'가져오기').isDisabled(),true);
  await button(dialog,'전체 선택').click();
  await button(dialog,'1개 가져오기').click();
  await page.getByRole('heading',{name:'결과는요?'}).waitFor();
  assert.equal(await page.locator('.interview-question-sheet li').count(),1);
});

for(const remaining of [true,false]){
  test('면접 회차 · 저장 전 일정이 삭제되면 새 질문만 '+(remaining?'다른 회차로':'일정 미정으로')+' 복구한다',async t=>{
    const {rows,view,responses}=roundFixture();
    const page=await open(t,'/interviews/1?round=r2',responses);
    await button(page,'질문 추가').click();
    rows.splice(remaining?1:0);
    const input=page.getByLabel('예상 질문',{exact:true});
    await input.fill('저장할 질문');
    await input.press('Enter');
    await button(page,'저장할 회차 선택').click();
    const dialog=page.getByRole('dialog',{name:'저장할 회차 선택'});
    await dialog.getByText('저장할 질문',{exact:true}).waitFor();
    await page.setViewportSize({width:320,height:568});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.querySelector('input').offsetWidth<=24));
    await dialog.getByRole('radio',{name:remaining?/1차 면접/:/일정 미정/}).check();
    const saved=page.waitForResponse(r=>r.url().endsWith(interviewPath)&&r.request().method()==='PUT'&&r.ok());
    await button(dialog,'저장').click();
    await saved;
    await page.locator('.storage-banner').waitFor({state:'hidden'});
    assert.deepEqual(view.questions.map(q=>q.roundId),['r1','r2',remaining?'r1':undefined]);
    assert.equal(view.questions[2].prompt,'저장할 질문');
    await page.reload();
    await page.getByText('저장할 질문',{exact:true}).waitFor();
    const edited=page.waitForResponse(r=>r.url().endsWith(interviewPath)&&r.request().method()==='PUT'&&r.ok());
    await page.getByLabel('답변',{exact:true}).fill('복구 후 답변');
    await edited;
    assert.equal(view.questions[2].answer,'복구 후 답변');
  });
}

test('면접 추가에서 지원 건마다 다음 회차를 제안하고 직접 적은 면접 제목으로 저장한다',async t=>{
  const rows=[{clientId:'old',kind:'event',applicationId:1,type:'면접',title:'2차 실무 면접',startDate:'2020-01-01'}];
  const page=await open(t,'/interviews',{
    '/applications':[writing,{...writing,id:2,company:'가람전자'}],
    '/schedule-items':rows,
    [interviewPath]:{version:0,source:'',records:[],questions:[]},
  });
  await page.route('**/api/schedule-items/**',route=>{
    const row={...route.request().postDataJSON(),clientId:new URL(route.request().url()).pathname.split('/').at(-1),version:1};
    rows.push(row);
    return route.fulfill({json:row});
  });
  await button(page,'면접 추가').click();
  const dialog=page.getByRole('dialog');
  const choose=async company=>{
    await dialog.getByRole('button',{name:/지원 건/}).click();
    await dialog.getByRole('menuitemradio',{name:company+' · 마케팅'}).click();
  };
  const title=dialog.getByLabel('일정 제목');
  await choose('가람전자');
  assert.equal(await title.inputValue(),'1차 면접');
  await choose('소담식품');
  assert.equal(await title.inputValue(),'3차 면접');
  const types=dialog.getByRole('group',{name:'면접 유형'});
  assert.equal(await types.getByRole('radio').count(),4);
  const field=await types.boundingBox();
  assert.ok((await dialog.locator('.form-grid').first().boundingBox()).y-field.y-field.height>=12);
  await types.getByRole('radio',{name:'인성 면접',exact:true}).check();
  await title.fill('3차 인성 면접');
  await button(dialog,'일정 저장').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(rows[1].title,'3차 인성 면접');
  assert.equal(rows[1].interviewType,'인성');
  assert.equal(rows[1].applicationId,1);
  await page.getByRole('button',{name:/면접 회차 · 3차 인성 면접/}).waitFor();
  await page.getByText('2차 실무 면접 합격을 축하해요!',{exact:true}).waitFor();
  await button(page,'질문 직접 추가').waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
});

test('면접 추가 · 네 면접 유형의 햄스터를 보고 작은 화면에서도 키보드로 하나씩 고른다',async t=>{
  const {responses}=roundFixture();
  const page=await open(t,'/interviews',responses);
  await button(page,'면접 추가').click();
  const dialog=page.getByRole('dialog',{name:'어떤 면접을 준비할까요?'});
  const group=dialog.getByRole('group',{name:'면접 유형'});
  const radios=group.getByRole('radio');
  await radios.first().waitFor();
  assert.deepEqual(await radios.evaluateAll(items=>items.map(el=>el.value)),['직무','인성','임원','직무·인성']);
  const pictures=group.locator('img[alt=""]');
  assert.equal(await pictures.count(),4);
  assert.equal(await pictures.evaluateAll(async imgs=>{
    await Promise.all(imgs.map(img=>img.decode()));
    return new Set(imgs.map(img=>img.currentSrc)).size;
  }),4);
  assert.equal(await group.locator('canvas').count(),0);
  assert.ok((await group.boundingBox()).y<(await dialog.getByLabel('일정 제목').boundingBox()).y);
  for(const width of [1200,375,320]){
    await page.setViewportSize({width,height:740});
    const tops=await radios.evaluateAll(items=>items.map(el=>el.getBoundingClientRect().top));
    assert.equal(new Set(tops).size,width===1200?1:2);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
  await radios.first().focus();
  await page.keyboard.press('ArrowLeft');
  assert.ok(await radios.last().isChecked());
  assert.equal(await group.getByRole('radio',{checked:true}).count(),1);
});

async function animatedChoices(t) {
  const {responses}=roundFixture();
  const page=await open(t,'/interviews',responses);
  const supported=await page.evaluate(()=>{
    const gl=document.createElement('canvas').getContext('webgl2');
    return !!(gl?.getExtension('EXT_color_buffer_float')||gl?.getExtension('EXT_color_buffer_half_float'));
  });
  if(!supported)return;
  await page.emulateMedia({reducedMotion:'no-preference'});
  await button(page,'면접 추가').click();
  await page.locator('.interview-choices canvas').waitFor();
  return page;
}

test('면접 추가 · 창 크기를 바꿨다가 되돌려도 커서 아래 햄스터가 정면으로 돌아가지 않는다',async t=>{
  const page=await animatedChoices(t);
  if(!page)return t.skip('WebGL2 환경광 렌더링 미지원');
  const canvas=page.locator('.interview-choices canvas');
  const choice=page.getByRole('radio',{name:'인성 면접',exact:true});
  await choice.hover();
  await page.waitForTimeout(1800); // 동작이 끝나 다음 프레임을 예약하지 않는 상태
  const looking=await canvas.screenshot();
  await page.setViewportSize({width:500,height:800});
  await frames(page);
  await page.setViewportSize({width:1440,height:800});
  await page.waitForTimeout(1800);
  assert.ok(await choice.evaluate(el=>el.matches(':hover')));
  assert.ok(looking.equals(await canvas.screenshot()));
});

test('면접 추가 · 카드 바깥까지 시선을 따라가고 3D가 중단돼도 유형 선택을 유지한다',async t=>{
  const page=await animatedChoices(t);
  if(!page)return t.skip('WebGL2 환경광 렌더링 미지원');
  const group=page.getByRole('group',{name:'면접 유형'});
  const canvas=group.locator('canvas');
  await page.mouse.move(15,50);
  await page.waitForTimeout(260);
  const left=await canvas.screenshot();
  await page.mouse.move(1400,50);
  await page.waitForTimeout(260);
  assert.ok(!left.equals(await canvas.screenshot()));
  const combined=group.getByRole('radio',{name:'직무·인성 면접'});
  await combined.check();
  await page.emulateMedia({reducedMotion:'reduce'});
  await canvas.waitFor({state:'detached'});
  assert.ok(await combined.isChecked());
  assert.equal(await group.locator('img').first().evaluate(img=>getComputedStyle(img).opacity),'1');
});

for (const copy of [true,false]) {
  test('면접 회차 추가 후 '+(copy?'선택한 질문과 답변만 복사하고 원본과 따로 수정한다':'가져오기를 건너뛰면 새 회차가 비어 있다'),async t=>{
    const rows=[{clientId:'r1',kind:'event',applicationId:1,type:'면접',title:'1차 면접',startDate:null}];
    let view=flowView();
    view.questions[0].hasRecording=true;
    view.questions[1].answer='긴 답변'.repeat(150);
    const page=await open(t,'/interviews',{
      '/schedule-items':rows,
      [interviewPath]:route=>{
        if(route.request().method()==='PUT')view={...route.request().postDataJSON(),version:view.version+1};
        return route.fulfill({json:view});
      },
    });
    await page.route('**/api/schedule-items/**',route=>{
      const row={...route.request().postDataJSON(),clientId:new URL(route.request().url()).pathname.split('/').at(-1),version:1};
      rows.push(row);
      return route.fulfill({json:row});
    });
    await button(page,'면접 추가').click();
    await button(page,'일정 저장').click();
    const dialog=page.getByRole('dialog',{name:/1차 면접 합격을 축하해요/});
    await dialog.waitFor();
    await page.setViewportSize({width:320,height:640});
    assert.ok(await dialog.locator('.interview-import-list').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await page.setViewportSize({width:1440,height:800});
    if(copy){
      await dialog.getByRole('checkbox',{name:'무엇을 했나요?'}).check();
      await button(dialog,'1개 가져오기').click();
      const answer=page.getByLabel('답변',{exact:true});
      await answer.waitFor();
      assert.equal(await answer.inputValue(),'검증했어요.');
      assert.equal(await page.locator('.interview-question-sheet li').count(),1);
      const saved=page.waitForResponse(r=>r.url().endsWith(interviewPath)&&r.request().method()==='PUT'
        && r.request().postDataJSON().questions.at(-1).answer==='새 답변');
      await answer.fill('새 답변');
      await saved;
      assert.equal(view.questions.length,3);
      const [original,,copied]=view.questions;
      assert.notEqual(copied.id,original.id);
      assert.equal(original.answer,'검증했어요.');
      assert.equal(copied.roundId,rows[1].clientId);
      assert.deepEqual(copied.answerFlow,['기존']);
      assert.equal(copied.hasRecording,undefined);
      await page.reload();
      assert.equal(await answer.inputValue(),'새 답변');
      await page.getByRole('link',{name:'AI 모의면접'}).click();
      await page.getByText('총 1문항').waitFor();
      await button(page,'면접 시작').click();
      await page.getByRole('heading',{name:'무엇을 했나요?'}).waitFor();
      await page.reload();
      await page.getByText('질문 1 / 1',{exact:true}).waitFor();
      await page.goBack();
      await page.getByRole('link',{name:'예상 질문',exact:true}).click();
    }else{
      await button(dialog,'건너뛰기').click();
      await button(page,'질문 직접 추가').waitFor();
      assert.equal(view.version,1);
    }
    await page.getByRole('button',{name:/면접 회차 · 2차 직무 면접/}).click();
    await page.getByRole('menuitemradio',{name:/1차 면접/}).click();
    await page.getByText('결과는요?',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'검증했어요.');
  });
}

test('면접 준비 목록은 한 줄에 한 회사씩 보여 주고 지난 회차와 날짜 미정 회차까지 바로 연다',async t=>{
  const items=Array.from({length:20},(_,i)=>({...writing,id:i+1,company:'회사'+(i+1)}));
  const events=items.flatMap(({id})=>Array.from({length:id===1?8:1},(_,i)=>({
    applicationId:id,clientId:id+'-'+i,kind:'event',type:'면접',title:'면접',startDate:id===1 && !i?'2020-01-01':null,
  })));
  const page=await open(t,'/interviews',{'/applications':items,'/schedule-items':events,[interviewPath]:flowView()});
  const rows=page.locator('.interview-directory li');
  await rows.last().waitFor();
  assert.equal(await rows.count(),20);
  assert.doesNotMatch(await rows.first().innerText(),/외 \d+건/);
  const rounds=rows.first().locator('.interview-dates a');
  assert.equal(await rounds.count(),8);
  assert.match(await rounds.first().innerText(),/1차 면접/);
  assert.match(await rounds.last().innerText(),/8차 면접/);
  for(const width of [1920,1440,1024,390,320]){
    await page.setViewportSize({width,height:800});
    const focus=await page.locator('.interview-spotlight').boundingBox();
    const directory=await page.locator('.interview-directory').boundingBox();
    assert.equal(directory.x,focus.x);
    assert.equal(directory.width,focus.width);
    assert.ok(directory.y>=focus.y+focus.height);
    assert.ok((await rows.first().boundingBox()).y<(await rows.nth(1).boundingBox()).y);
    assert.ok(await rows.first().evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await rounds.nth(1).click();
  await page.waitForURL(url+'/interviews/1?round=1-1');
  await button(page,'질문 직접 추가').waitFor();
  await page.goBack();
  await page.setViewportSize({width:1440,height:800});
  await rounds.first().press('Enter');
  await page.waitForURL(url+'/interviews/1?round=1-0');
  await page.getByText('결과는요?',{exact:true}).waitFor();
  await page.goBack();
  await rows.last().getByRole('link',{name:/면접 준비하기/}).click();
  await page.waitForURL(url+'/interviews/20');
});

for (const empty of [true,false]) {
  test('면접 참고 자료가 길어져도 '+(empty?'질문 직접 추가':'작성 중인 답변')+' 위치가 바뀌지 않는다',async t=>{
    const page=await open(t,'/interviews/1',{
      [interviewPath]:empty?{...flowView(),questions:[]}:flowView(),
      '/applications/1':{...writing,sourceText:'긴 공고 내용\n'.repeat(100)},
      '/applications/1/insight':{janovel:{state:'locked'}},
    });
    const target=empty?button(page,'질문 직접 추가'):page.getByLabel('답변',{exact:true});
    await target.waitFor();
    await page.evaluate(()=>document.fonts.ready);
    const before=await target.boundingBox();
    const card=page.locator(empty?'.interview-suggestions':'.interview-active-card');
    const panel=page.locator('.interview-source');
    assert.equal((await card.boundingBox()).y,(await panel.boundingBox()).y);
    assert.equal(await page.getByRole('heading',{name:'질문 목록'}).count(),0);
    await button(page,'회사 정보').click();
    await page.getByText('공고 원문',{exact:true}).waitFor();
    assert.equal((await target.boundingBox()).y,before.y);
    assert.equal((await card.boundingBox()).y,(await panel.boundingBox()).y);
    const body=page.locator('.interview-source-body');
    assert.ok(await body.evaluate(el=>{el.scrollTop=100;return el.scrollTop>0;}));
    assert.equal(await body.evaluate(el=>getComputedStyle(el).scrollbarWidth),'none');
  });
}

test('면접 참고 자료 너비를 조절하고 접거나 창을 줄여도 질문과 답변이 유지된다',async t=>{
  const page=await open(t,'/interviews/1',{[interviewPath]:flowView()});
  const handle=page.getByRole('separator',{name:'참고 자료 너비 조절'});
  const panel=page.getByRole('complementary',{name:'면접 참고 자료'});
  const width=async()=>Math.round((await panel.boundingBox()).width);
  await handle.waitFor();
  const initial=await width();
  const edge=()=>handle.evaluate(el=>{
    const style=getComputedStyle(el,'::before');
    return [style.opacity,style.backgroundImage,style.width];
  });
  assert.deepEqual(await edge(),['0','none','2px']);
  const {x,y,width:w}=await handle.boundingBox();
  assert.ok(w>=18);
  await page.mouse.move(x+w/2,y+30);
  assert.deepEqual(await edge(),['1','none','2px']);
  await page.mouse.down();
  await page.mouse.move(x+w/2-80,y+30);
  await page.mouse.up();
  assert.equal(await width(),initial+80);
  await page.mouse.move(0,0);
  assert.equal((await edge())[0],'0');
  await handle.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal((await edge())[0],'1');
  await handle.press('ArrowRight');
  assert.equal(await width(),initial+72);
  await button(page,'참고 자료 접기').click();
  assert.equal(await handle.isVisible(),false);
  await button(page,'참고 자료 펼치기').click();
  assert.equal(await width(),initial+72);
  await handle.press('End');
  const wide=await width();
  for (const width of [1024,390,320]) {
    await page.setViewportSize({width,height:800});
    await frames(page);
    assert.equal(await handle.isVisible(),width===1024);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await page.locator('.interview-sheet-toolbar').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'검증했어요.');
  }
  await page.setViewportSize({width:1440,height:800});
  await frames(page);
  assert.equal(await width(),wide);
});

test('작성 화면에서도 스크롤바만 숨기고 긴 본문을 스크롤할 수 있다',async t=>{
  const page=await open(t,'/write/1/2');
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.fill('긴 문단\n'.repeat(100));
  assert.ok(await editor.evaluate(el=>{el.scrollTop=120;return el.scrollTop>0;}));
  for(const area of [page.locator('html'),editor,page.locator('.question-tabs'),page.locator('.chat-messages')]) {
    assert.equal(await area.evaluate(el=>getComputedStyle(el).scrollbarWidth),'none');
  }
});

async function editFlow(page) {
  await button(page,'답변 흐름 편집').click();
  const dialog=page.getByRole('dialog');
  await firstKeyword(dialog).waitFor();
  return dialog;
}

async function mockMicrophone(page) {
  await page.evaluate(()=>{
    window.micRequests=0;
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
      window.micRequests++;
      return new MediaStream();
    }}});
    window.MediaRecorder=class {
      mimeType='audio/webm';
      start(){this.state='recording';}
      stop(){
        this.state='inactive';
        this.ondataavailable?.({data:new Blob(['audio'])});
        this.onstop?.();
      }
    };
  });
}

for (const value of ['변경','']) {
  test('면접 회귀 · '+(value?'적용':'모두 지우기')+' 즉시 저장하고 응답 대기 중에만 이탈을 경고한다',async t=>{
    let view=flowView();
    const gate=Promise.withResolvers();
    t.after(()=>gate.resolve());
    const page=await open(t,'/interviews/1',{[interviewPath]:async route=>{
      if(route.request().method()==='PUT') {
        view={...route.request().postDataJSON(),version:2};
        await gate.promise;
      }
      return route.fulfill({json:view});
    }});
    const shouldWarn=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
    const dialog=await editFlow(page);
    await firstKeyword(dialog).fill(value);
    await button(dialog,value?'적용':'모두 지우기').click();
    const status=page.locator('.interview-card-footer [role=status]');
    assert.equal(await status.innerText(),'저장 중');
    assert.equal(await shouldWarn(),true);
    gate.resolve();
    await page.waitForFunction(()=>!document.querySelector('.interview-card-footer [role=status]').textContent);
    assert.equal(await shouldWarn(),false);
    assert.deepEqual(view.questions[0].answerFlow,value?[value]:[]);
    await page.reload();
    await button(page,value?'답변 흐름 편집':'키워드 추가').waitFor();
    assert.deepEqual(await page.locator('.answer-flow [role=listitem]').allInnerTexts(),value?[value]:[]);
  });
}

test('답변을 고쳐도 키워드를 자동 추출하지 않고 편집 창에 보이는 답변으로 직접 요청해 적용한다',async t=>{
  const {responses,view}=roundFixture();
  const sent=[];
  responses[interviewPath+'/answer-flow']=route=>{
    sent.push(route.request().postDataJSON());
    return route.fulfill({json:{answerFlow:['제안']}});
  };
  const page=await open(t,'/interviews/1?round=r1',responses);
  const answer='수정한 답변\n\n'+('긴 답변 '.repeat(200))+'마지막 문장';
  const saved=page.waitForResponse(interviewPut);
  await page.getByLabel('답변',{exact:true}).fill(answer);
  await saved;
  const dialog=await editFlow(page);
  const reference=dialog.getByRole('region',{name:'현재 답변'});
  const extract=button(dialog,'AI 추출');
  assert.ok(await extract.evaluate(async el=>{
    const icon=el.querySelector('img');
    await icon?.decode();
    return icon?.alt==='' && icon.naturalWidth>0 && !el.querySelector('.lucide-sparkles,.lucide-diamond');
  }), 'AI 추출은 글자와 함께 JaNovel AI 로고를 표시한다');
  assert.deepEqual(sent,[]);
  assert.equal(await firstKeyword(dialog).inputValue(),'기존');
  assert.equal(await reference.locator('p').textContent(),answer);
  for(const width of [1280,320]){
    await page.setViewportSize({width,height:640});
    const pane=await reference.boundingBox(), input=await firstKeyword(dialog).boundingBox();
    assert.ok(width===320 ? pane.y+pane.height<=input.y : pane.x+pane.width<=input.x);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await reference.evaluate(el=>el.scrollTop=el.scrollHeight);
    assert.ok(await reference.evaluate(el=>el.scrollTop>0));
    assert.ok(await firstKeyword(dialog).evaluate(el=>el.getBoundingClientRect().bottom<innerHeight));
  }
  await button(dialog,'AI 추출').click();
  await button(dialog,'되돌리기').waitFor();
  assert.deepEqual(sent,[{answer}]);
  assert.deepEqual(view.questions[0].answerFlow,['기존']);
  await firstKeyword(dialog).fill('직접 수정');
  const applied=page.waitForResponse(interviewPut);
  await button(dialog,'적용').click();
  await applied;
  assert.deepEqual(view.questions[0].answerFlow,['직접 수정']);
  assert.equal(view.questions[0].answer,answer);
});

test('면접 답변 흐름 편집 중 화면 높이가 줄어도 첫 키워드가 하단 버튼에 가리지 않는다',async t=>{
  const view=flowView();
  view.questions[0].answer='긴 답변 '.repeat(200);
  const page=await open(t,'/interviews/1',{[interviewPath]:view});
  await page.setViewportSize({width:390,height:800});
  const dialog=await editFlow(page);
  for(const width of [390,667]){
    await page.setViewportSize({width,height:320});
    await frames(page);
    const input=await firstKeyword(dialog).boundingBox();
    const fields=await dialog.locator('.flow-fields').boundingBox();
    assert.ok(input.y>=fields.y && input.y+input.height<=fields.y+fields.height);
  }
});

test('면접 회귀 · 같은 키워드나 AI 되돌리기를 적용하고 질문을 옮겨도 저장하지 않는다',async t=>{
  let puts=0;
  const page=await open(t,'/interviews/1',{
    [interviewPath]:route=>{
      if(route.request().method()==='PUT') puts++;
      return route.fulfill({json:flowView()});
    },
    [interviewPath+'/answer-flow']:{answerFlow:['추천']},
  });
  let dialog=await editFlow(page);
  await firstKeyword(dialog).fill(' 기존 ');
  await button(dialog,'적용').click();
  dialog=await editFlow(page);
  await button(dialog,'AI 추출').click();
  await button(dialog,'되돌리기').click();
  await button(dialog,'적용').click();
  await page.getByText('결과는요?',{exact:true}).click();
  await frames(page);
  assert.equal(puts,0);
});

test('면접 회귀 · 구버전 서버에서 편집을 막고 저장 도중 지원이 사라져도 적용한 키워드를 남긴다',async t=>{
  const legacy=flowView();
  for(const q of legacy.questions) delete q.answerFlow;
  const page=await open(t,'/interviews/1',{[interviewPath]:route=>
    route.fulfill({json:route.request().method()==='GET'?flowView():{...legacy,version:2}})});
  const dialog=await editFlow(page);
  await firstKeyword(dialog).fill('살릴 입력');
  await button(dialog,'적용').click();
  await page.getByRole('alert').filter({hasText:'답변 흐름'}).waitFor();
  await page.getByText('살릴 입력',{exact:true}).waitFor();
  const old=await open(t,'/interviews/1',{[interviewPath]:legacy});
  await old.getByLabel('답변',{exact:true}).waitFor();
  assert.equal(await button(old,'키워드 추가').isEnabled(),false);
  assert.equal(await old.getByLabel('답변',{exact:true}).isEditable(),true);
});

for (const [endpoint,denied] of [['/applications/1',404],[interviewPath,403]]) {
  test('면접 재검토 · '+denied+' 후 재조회가 실패해도 정상 응답 전까지 이전 질문을 다시 열지 않는다',async t=>{
    let status=200;
    const page=await open(t,'/interviews/1',{
      [interviewPath]:flowView(),
      [endpoint]:route=>status===200 ? route.fulfill({json:endpoint===interviewPath?flowView():writing})
        : route.fulfill({status,json:{error:status===404?'APPLICATION_NOT_FOUND':'UNAVAILABLE'}}),
    });
    const answer=page.getByLabel('답변',{exact:true});
    await answer.waitFor();
    status=denied;
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('alert').filter({hasText:denied===404?'찾을 수 없어요':'접근 권한이 없어요'}).waitFor();
    assert.equal(await answer.count(),0);
    status=503;
    await button(page,'다시 시도').click();
    await page.getByRole('alert').filter({hasText:/연결하지 못했어요|최신 정보를 불러오지 못했어요/}).waitFor();
    assert.equal(await answer.count(),0);
    status=200;
    await button(page,'다시 시도').click();
    await answer.waitFor();
  });
}

test('면접 재검토 · 빈 키워드를 그대로 두고 본문만 저장하면 구버전 서버에서도 녹음을 시작한다',async t=>{
  const page=await open(t,'/interviews/1',{
    [recordingPath]:noRecording,
    [interviewPath]:route=>{
      if(route.request().method()==='GET') return route.fulfill({json:flowView([])});
      const body=route.request().postDataJSON();
      for(const question of body.questions) delete question.answerFlow;
      return route.fulfill({json:{...body,version:2}});
    },
  });
  await mockMicrophone(page);
  const saved=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/interview'));
  const answer=page.getByLabel('답변',{exact:true});
  await answer.fill('본문만 수정');
  await saved;
  await frames(page);
  assert.equal(await page.locator('.interview-card-footer [role=status]').innerText(),'');
  assert.equal(await answer.inputValue(),'본문만 수정');
  await button(page,'답변 녹음').click();
  const dialog=page.getByRole('dialog');
  await button(dialog,'녹음 시작').click();
  await button(dialog,'녹음 끝내기').waitFor();
});

test('면접 재검토 · 저장 충돌 뒤 지원 기록 삭제에 성공한 경우에만 이탈 경고를 해제한다',async t=>{
  const application={...writing,version:1};
  let removed=false, fail=true;
  const page=await open(t,'/interviews/1',{
    '/experiences':[saved],
    '/applications':route=>route.fulfill({json:removed?[]:[application]}),
    '/applications/1':route=>{
      if(route.request().method()!=='DELETE') return route.fulfill({json:application});
      if(fail) return route.fulfill({status:503,json:{error:'UNAVAILABLE'}});
      removed=true;
      return route.fulfill({status:204});
    },
    [interviewPath]:route=>route.request().method()==='PUT'
      ? route.fulfill({status:409,json:{error:'INTERVIEW_CONFLICT'}}) : route.fulfill({json:flowView()}),
  });
  const shouldWarn=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  const dialog=await editFlow(page);
  await firstKeyword(dialog).fill('저장 충돌');
  await button(dialog,'적용').click();
  await page.locator('.storage-banner').waitFor();
  await page.getByRole('link',{name:'JaNovel 지원 현황'}).click();
  await button(page,'소담식품 더보기').click();
  await page.getByRole('menuitem',{name:'지원 기록 삭제'}).click();
  await button(dialog,'삭제').click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await shouldWarn(),true);
  fail=false;
  await button(dialog,'삭제').click();
  await dialog.waitFor({state:'hidden'});
  await frames(page);
  assert.ok(removed);
  assert.equal(await shouldWarn(),false);
});

test('면접 회귀 · 다른 탭이 먼저 저장하면 키워드 충돌 해결 전에 마이크를 열지 않는다',async t=>{
  let view=flowView();
  const responses={
    [recordingPath]:noRecording,
    [interviewPath]:route=>{
      if(route.request().method()==='PUT'){
        if(route.request().headers()['if-match']!=='"'+view.version+'"') {
          return route.fulfill({status:409,json:{error:'INTERVIEW_CONFLICT'}});
        }
        view={...route.request().postDataJSON(),version:view.version+1};
      }
      return route.fulfill({json:view});
    },
  };
  const a=await open(t,'/interviews/1',responses);
  await mockMicrophone(a);
  const dialog=await editFlow(a);
  await firstKeyword(dialog).fill('중요');
  const b=await open(t,'/interviews/1',responses);
  const saved=b.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/interview'));
  await b.getByLabel('답변',{exact:true}).fill('다른 탭의 답변');
  await saved;
  await button(dialog,'적용').click();
  await button(a,'답변 녹음').click();
  await button(dialog,'녹음 시작').click();
  await a.locator('.storage-banner').waitFor();
  await frames(a);
  assert.equal(await a.evaluate(()=>window.micRequests),0);
  await button(a,'다시 불러오기').click();
  await button(a,'내 입력 버리고 서버 내용 사용').click();
  await a.waitForFunction(()=>document.querySelector('#interview-answer')?.value==='다른 탭의 답변');
  await button(a,'답변 녹음').click();
  await button(dialog,'녹음 시작').click();
  await button(dialog,'녹음 끝내기').waitFor();
});

test('면접 회귀 · 인증 갱신 중 추출을 취소하고 이동하면 이전 답변을 재전송하지 않는다',async t=>{
  const resume=Promise.withResolvers(), posts=[];
  t.after(()=>resume.resolve());
  let signedIn=false;
  const page=await open(t,'/interviews/1',{
    [interviewPath]:flowView(),
    [interviewPath+'/answer-flow']:route=>{
      posts.push(route.request().postDataJSON());
      return route.fulfill(posts.length===1?{status:401,json:{error:'AUTH_REQUIRED'}}:{json:{answerFlow:['추천']}});
    },
    '/auth/refresh':async route=>{
      if(signedIn) await resume.promise;
      signedIn=true;
      return route.fulfill({json:session});
    },
  });
  const dialog=await editFlow(page);
  const refresh=page.waitForRequest(r=>r.url().endsWith('/auth/refresh'));
  await button(dialog,'AI 추출').click();
  await refresh;
  await button(dialog,'취소').click();
  await page.getByText('결과는요?',{exact:true}).click();
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/auth/refresh'));
  resume.resolve();
  await refreshed;
  await frames(page);
  assert.deepEqual(posts,[{answer:'검증했어요.'}]);
});

test('면접 키워드 AI 로고는 추출을 기다릴 때만 움직이고 동작 줄이기를 따르며 실패하면 멈춘다',async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const page=await open(t,'/interviews/1',{
    [interviewPath]:flowView(),
    [interviewPath+'/answer-flow']:async route=>{await gate.promise;return route.fulfill({status:503});},
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  const dialog=await editFlow(page);
  const extract=button(dialog,'AI 추출');
  const logo=dialog.locator('.flow-assist img');
  const reading=()=>logo.evaluate(async img=>{await img.decode();return img.currentSrc.endsWith('#reading');});
  assert.equal(await reading(),false);
  await extract.click();
  await button(dialog,'추출 중').waitFor();
  assert.equal(await reading(),true);
  const frame=await logo.screenshot();
  await page.waitForTimeout(320);
  assert.ok(!frame.equals(await logo.screenshot()));
  await page.emulateMedia({reducedMotion:'reduce'});
  await frames(page);
  assert.equal(await reading(),false);
  const still=await logo.screenshot();
  await page.waitForTimeout(320);
  assert.ok(still.equals(await logo.screenshot()));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await frames(page);
  assert.equal(await reading(),true);
  gate.resolve();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await reading(),false);
  assert.ok(await extract.isEnabled());
});

test('면접 회귀 · 키보드 추출 중과 제안 수신 후에 편집 창 안에서 Escape를 쓸 수 있다',async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const page=await open(t,'/interviews/1',{
    [interviewPath]:flowView(),
    [interviewPath+'/answer-flow']:async route=>{await gate.promise;return route.fulfill({json:{answerFlow:['추천']}});},
  });
  const dialog=await editFlow(page);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await button(dialog,'추출 중').waitFor();
  assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
  gate.resolve();
  await button(dialog,'되돌리기').waitFor();
  await frames(page);
  assert.ok(await firstKeyword(dialog).evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
});

for (const recording of [false,true]) {
  test('면접 회귀 · 백그라운드 재조회가 두 번 실패해도 '+(recording?'녹음':'키워드 편집')+'을 이어간다',async t=>{
    let unavailable=false, uploads=0;
    const page=await open(t,'/interviews/1',{
      [interviewPath]:route=>unavailable ? route.fulfill({status:503,json:{error:'UNAVAILABLE'}}) : route.fulfill({json:flowView()}),
      [recordingPath]:route=>{
        if(route.request().method()==='GET') return noRecording(route);
        uploads++;
        return route.fulfill({status:204});
      },
    });
    const dialog=page.getByRole('dialog');
    if(recording) {
      await mockMicrophone(page);
      await button(page,'답변 녹음').click();
      await button(dialog,'녹음 시작').click();
      await button(dialog,'녹음 끝내기').waitFor();
    } else {
      await editFlow(page);
      await firstKeyword(dialog).fill('편집 중');
    }
    unavailable=true;
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('alert').filter({hasText:'최신 정보를 불러오지 못했어요'}).waitFor();
    assert.equal(await dialog.isVisible(),true);
    unavailable=false;
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('alert').filter({hasText:'최신 정보를 불러오지 못했어요'}).waitFor({state:'hidden'});
    if(recording) {
      await button(dialog,'녹음 끝내기').click();
      await button(dialog,'다시 녹음').waitFor();
      assert.equal(uploads,1);
    } else {
      assert.equal(await firstKeyword(dialog).inputValue(),'편집 중');
    }
  });
}

test('면접 회귀 · 320px에서 긴 키워드 열 개를 넣어도 질문과 첫 키워드부터 녹음한다',async t=>{
  const page=await open(t,'/interviews/1',{
    [interviewPath]:flowView(Array.from({length:10},(_,i)=>i+'가'.repeat(39))),
    [recordingPath]:noRecording,
  });
  await page.setViewportSize({width:320,height:568});
  await mockMicrophone(page);
  const dialog=page.getByRole('dialog');
  await button(page,'답변 녹음').click();
  await button(dialog,'녹음 시작').waitFor();
  const inView=locator=>locator.evaluate(el=>{
    const rect=el.getBoundingClientRect(), parent=el.closest('[role=dialog]').getBoundingClientRect();
    return rect.top>=parent.top && rect.bottom<=parent.bottom;
  });
  assert.ok(await inView(dialog.getByText('무엇을 했나요?')));
  await dialog.getByRole('listitem').last().scrollIntoViewIfNeeded();
  await button(dialog,'녹음 시작').click();
  await button(dialog,'녹음 끝내기').waitFor();
  assert.ok(await inView(dialog.getByText('무엇을 했나요?')));
  assert.ok(await inView(dialog.getByRole('listitem').first()));
  assert.ok(await inView(button(dialog,'녹음 끝내기')));
});

test('답변 흐름을 추가하고 순서를 바꿔 저장하면 키워드 보기와 녹음 창에서 본문 없이 연습한다',async t=>{
  let view={version:1,source:'',records:[],questions:[
    {id:'first',prompt:'어떤 문제를 해결했나요?',answer:'본문을 숨깁니다.',answerFlow:[]},
    {id:'second',prompt:'결과는요?',answer:'다른 답변입니다.',answerFlow:['응답 시간 단축']},
  ]};
  const page=await open(t,'/interviews/1',{
    '/applications/1/interview':route=>{
      if(route.request().method()==='PUT') view={...route.request().postDataJSON(),version:view.version+1};
      return route.fulfill({json:view});
    },
    '/applications/1/interview/questions/first/recording':route=>route.fulfill({status:404,json:{error:'RECORDING_NOT_FOUND'}}),
  });
  await page.setViewportSize({width:375,height:760});
  await button(page,'키워드 추가').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('키워드 1',{exact:true}).fill('보상\u2028 처리');
  assert.equal(await dialog.getByLabel('키워드 1',{exact:true}).inputValue(),'보상 처리');
  await dialog.getByLabel('키워드 1',{exact:true}).press('Enter');
  await dialog.getByLabel('키워드 2',{exact:true}).fill('부분 실패');
  await button(dialog,'2번 키워드 위로').click();
  const saved=page.waitForResponse(response=>response.request().method()==='PUT' && response.url().endsWith('/interview'));
  await button(dialog,'적용').click();
  await saved;
  assert.deepEqual(view.questions[0].answerFlow,['부분 실패','보상 처리']);
  await page.reload();
  await button(page,'키워드만 보기').click();
  await page.getByText('응답 시간 단축',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('답변',{exact:true}).count(),0);
  assert.doesNotMatch(await page.locator('.interview-question-sheet').innerText(),/본문을 숨깁니다|다른 답변입니다/);
  await button(page,'답변 녹음').click();
  await button(dialog,'녹음 시작').waitFor();
  assert.match(await dialog.innerText(),/부분 실패[^]*보상 처리/);
  await button(dialog,'닫기').click();
  await page.getByText('결과는요?').click();
  assert.equal(await button(page,'키워드만 보기').getAttribute('aria-pressed'),'true');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await button(page,'키워드만 보기').click();
  assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'다른 답변입니다.');
});

test('좁은 화면에서도 긴 키워드와 녹음 재생 버튼이 창 안에 들어간다',async t=>{
  const page=await open(t,'/interviews/1',{
    '/applications/1/interview':{version:1,source:'',records:[],questions:[
      {id:'q',prompt:'무엇을 했나요?',answer:'',hasRecording:true,answerFlow:['대기 시간 측정','가'.repeat(40)]},
    ]},
    '/applications/1/interview/questions/q/recording':{url:'data:audio/wav;base64,',expiresAt:'2099-12-30T14:00:00Z'},
  });
  await page.setViewportSize({width:320,height:640});
  await button(page,'녹음 듣기').click();
  const dialog=page.getByRole('dialog');
  await button(dialog,'다시 녹음').waitFor();
  const bounds=await dialog.boundingBox();
  for(const name of ['다시 녹음','삭제','닫기']){
    const box=await button(dialog,name).boundingBox();
    assert.ok(box.x>=bounds.x && box.x+box.width<=bounds.x+bounds.width,name);
  }
  assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth));
});

test('키워드 추출 오류는 AI_BUSY를 포함해 서버 안내를 우선하고 없을 때만 기본 문구를 보여 준다',async t=>{
  const errors=[
    {status:503,json:{error:'AI_BUSY',message:'지금 사용자가 많아요. 잠시 후 다시 시도해 주세요.'}},
    {status:429,json:{error:'TOO_MANY_REQUESTS',message:'잠시 후 다시 요청해 주세요.'}},
    {status:503,json:{error:'WRITING_CHAT_UNAVAILABLE'}},
  ];
  let next=0;
  const page=await open(t,'/interviews/1',{
    '/applications/1/interview':{version:1,source:'',records:[],questions:[
      {id:'q',prompt:'무엇을 했나요?',answer:'검증했습니다.',answerFlow:['내 키워드']},
    ]},
    '/applications/1/interview/answer-flow':route=>route.fulfill(errors[next++]),
  });
  await button(page,'답변 흐름 편집').click();
  const dialog=page.getByRole('dialog');
  for (const {json} of errors) {
    await button(dialog,'AI 추출').click();
    assert.equal(await dialog.getByRole('alert').innerText(),
      json.message || '키워드를 추출하지 못했어요. 직접 입력하거나 다시 시도해 주세요.');
  }
});

test('AI가 제안한 답변 흐름을 취소하거나 추출이 실패하면 직접 쓴 키워드를 유지한다',async t=>{
  let sent;
  const page=await open(t,'/interviews/1',{
    '/applications/1/interview':{version:1,source:'',records:[],questions:[
      {id:'q',prompt:'무엇을 했나요?',answer:'검증했습니다.',answerFlow:['내 키워드']},
    ]},
    '/applications/1/interview/answer-flow':route=>{
      if(sent) return route.fulfill({status:503,json:{error:'WRITING_CHAT_UNAVAILABLE'}});
      sent=route.request().postDataJSON();
      return route.fulfill({json:{answerFlow:['검증']}});
    },
  });
  const dialog=page.getByRole('dialog');
  await button(page,'답변 흐름 편집').click();
  assert.doesNotMatch(await dialog.innerText(),/문항 대화|1회 사용/);
  await button(dialog,'AI 추출').click();
  await dialog.locator('input[value="검증"]').waitFor();
  assert.deepEqual(sent,{answer:'검증했습니다.'});
  await button(dialog,'취소').click();
  await page.getByText('내 키워드',{exact:true}).waitFor();
  await button(page,'답변 흐름 편집').click();
  await button(dialog,'AI 추출').click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('키워드 1',{exact:true}).inputValue(),'내 키워드');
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

test('AI 채팅 너비를 마우스와 키보드로 바꿀 때 전체 테두리 대신 손잡이에만 초점이 보인다',async t=>{
  const page=await open(t,'/write/1/2');
  const handle=page.getByRole('separator',{name:'AI 채팅 너비 조절'});
  const width=async()=>Number(await handle.getAttribute('aria-valuenow'));
  const initial=await width();
  await page.getByLabel('자소서 본문',{exact:true}).focus();
  const {x,y,width:w}=await handle.boundingBox();
  await page.mouse.move(x+w/2,y+100);
  await page.mouse.down();
  await page.mouse.move(x+w/2-30,y+100);
  await page.mouse.up();
  await page.mouse.move(x+50,y+100);
  await frames(page);
  assert.equal(await width(),initial+30);
  assert.equal(await handle.evaluate(el=>getComputedStyle(el).outlineStyle),'none');
  await button(page,'AI 채팅 접기').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('ArrowRight');
  assert.equal(await width(),initial+22);
  assert.ok(await handle.evaluate(el=>{
    const grip=getComputedStyle(el,'::before');
    return el.matches(':focus-visible') && getComputedStyle(el).outlineStyle==='none'
      && grip.opacity==='1' && parseFloat(grip.height)>0 && parseFloat(grip.height)<el.clientHeight;
  }));
});

test('넓힌 AI 채팅은 창 크기와 버전 패널에 맞춰 줄고 공간이 생기면 저장한 폭으로 돌아온다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/chat':[
    {id:1,role:'assistant',kind:'draft',text:'초안입니다.'},
    {id:2,role:'assistant',kind:'chat',action:'answer',text:'반영했어요.'},
  ]});
  const handle=page.getByRole('separator',{name:'AI 채팅 너비 조절'});
  const panel=page.locator('#chat-panel');
  const width=async()=>Math.round((await panel.boundingBox()).width);
  await page.setViewportSize({width:1800,height:900});
  await handle.press('End');
  await frames(page);
  assert.equal(await width(),900);
  await page.reload();
  await handle.waitFor();
  assert.equal(await width(),900);
  await page.setViewportSize({width:1280,height:800});
  await frames(page);
  const limited=await width();
  assert.ok(limited>500 && limited<900);
  assert.ok((await page.locator('#writing-panel').boundingBox()).width>=420);
  assert.equal(await handle.getAttribute('aria-valuenow'),String(limited));
  await button(page,'왼쪽 패널 접기').click();
  assert.ok(await width()>limited);
  await page.setViewportSize({width:1024,height:768});
  await frames(page);
  assert.ok(await panel.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  await page.setViewportSize({width:1800,height:900});
  await frames(page);
  assert.equal(await width(),900);
  assert.ok(await panel.getByText('초안 작성',{exact:true}).isVisible());
  assert.ok(await panel.getByText('답변 반영',{exact:true}).isVisible());
});

const feedbackMessage={id:2,clientId:'feedback',role:'assistant',kind:'chat',action:'feedback',
  source:'draft:server-version-3',baseText:'첫 글',text:'표현을 다듬어 보세요.',
  feedback:{checks:[],points:[{type:'improve',title:'표현',quote:'첫 글',reason:'순서를 명확하게 써 주세요.',suggestion:'첫 번째 글'}]}};

const tourHistory={...history,versions:[{
  ...history.versions[0],draft:{...draft,baseSnapshotId:5},
  snapshots:[{id:5,title:'처음 쓴 글',body:'처음 쓴 내용',parentIds:[],number:1,createdAt:draft.updatedAt}],
},{...history.versions[0],id:4,position:2,name:'다른 경험'}]};

async function checkTourTarget(page,selector){
  await frames(page);
  const target=await page.locator(selector).boundingBox();
  const spot=await page.locator('.tour-spotlight').boundingBox();
  const bubble=await page.locator('.tour-bubble').boundingBox();
  const {width,height}=page.viewportSize();
  assert.ok(target && target.y>=0 && target.y+target.height<=height,selector);
  assert.ok(spot.x<=target.x && spot.x+spot.width>=target.x+target.width && spot.y<=target.y && spot.y+spot.height>=target.y+target.height,selector);
  assert.ok(bubble.x>=0&&bubble.y>=0&&bubble.x+bubble.width<=width&&bubble.y+bubble.height<=height);
  // 말풍선 끝의 화살표까지 강조한 버튼을 가리지 않아야 한다.
  assert.ok(Math.max(bubble.y-spot.y-spot.height,spot.y-bubble.y-bubble.height,
    bubble.x-spot.x-spot.width,spot.x-bubble.x-bubble.width)>=8,selector);
  assert.ok(await page.locator('.writing-tour').evaluate(el=>el.contains(document.activeElement)));
}

test('작성 안내는 접힌 버전 목록을 잠시 열고 작은 화면에서도 스냅샷과 비교를 보여 준 뒤 원래 글로 돌아간다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/writing':tourHistory});
  const launch=button(page,'사용법 보기');
  await button(page,'왼쪽 패널 접기').click();
  const before=page.url(), writes=[];
  page.on('request',r=>{if(r.method()!=='GET'&&r.url().includes('/api/'))writes.push(r.url())});
  await launch.click();
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  const next=button(dialog,'다음');
  await checkTourTarget(page,'.option-choice[aria-current=true]');
  await next.click();
  await checkTourTarget(page,'.option-add');
  await page.setViewportSize({width:360,height:720});
  await checkTourTarget(page,'.option-add');
  await next.click();
  await checkTourTarget(page,'.snapshot-action');
  await next.click();
  await checkTourTarget(page,'.option-record[aria-label="처음 쓴 글"]');
  assert.match(await dialog.textContent(),/새 버전으로 이어 쓰기/);
  await next.click();
  await checkTourTarget(page,'.compare-action');
  await next.click();
  await checkTourTarget(page,'.plan-launch');
  await next.click();
  await checkTourTarget(page,'.writing-chat-actions button:first-child');
  await page.setViewportSize({width:740,height:360});
  await button(dialog,'버전·스냅샷').click();
  await checkTourTarget(page,'.option-choice[aria-current=true]');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await frames(page);
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),draft.body);
  assert.ok(await launch.evaluate(el=>el===document.activeElement));
  await page.setViewportSize({width:1440,height:800});
  await button(page,'왼쪽 패널 펼치기').click();
  await button(page,'전체 버전 그래프').click();
  await button(page,'기록형 보기').click();
  await launch.click();
  await checkTourTarget(page,'.option-choice[aria-current=true]');
  await button(dialog,'건너뛰기').click();
  assert.ok(await button(page,'지도형 보기').isVisible());
  assert.equal(page.url(),before);
  assert.deepEqual(writes,[]);
});

test('작성 안내는 스냅샷을 읽거나 나란히 비교할 때도 이어 쓰기와 일괄 반영을 설명하고 글을 고치지 않는다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/writing':tourHistory});
  const launch=button(page,'사용법 보기'),dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  const next=button(dialog,'다음');
  await button(page,'처음 쓴 글').click();
  await page.setViewportSize({width:740,height:360});
  await launch.click();
  await checkTourTarget(page,'.option-choice[aria-current=true]');
  await next.click();await next.click();await next.click();
  await checkTourTarget(page,'.option-record[aria-current=true]');
  assert.match(await dialog.textContent(),/새 버전으로 이어 쓰기/);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1440,height:800});
  await button(page,'비교하기').click();
  await button(page,'나란히 보기').click();
  await launch.click();
  assert.match(await dialog.textContent(),/열어 둔 스냅샷/);
  await next.click();await next.click();
  await checkTourTarget(page,'.comparison-actions button');
  assert.doesNotMatch(await dialog.textContent(),/일괄 반영/);
  await button(dialog,'완료').click();
  await button(page,'비교 닫기').click();
  await button(page,'작성으로').click();
  await button(page,'비교하기').click();
  const before=page.url();
  await launch.click();
  await checkTourTarget(page,'.comparison-basis');
  await next.click();await checkTourTarget(page,'.comparison-toolbar .dropdown-trigger');
  await next.click();await checkTourTarget(page,'.comparison-actions button:last-child');
  await button(dialog,'완료').click();
  await button(page,'나란히 보기').click();
  await launch.click();
  await next.click();await next.click();
  await checkTourTarget(page,'.compare-tabs [role=tablist]');
  await next.click();
  await checkTourTarget(page,'.compare-tabs > button');
  assert.match(await dialog.textContent(),/일괄 반영/);
  await button(dialog,'완료').click();
  assert.equal(page.url(),before);
  await button(page,'비교 닫기').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),draft.body);
});

test('작성 안내는 보이는 도구만 짚고 너비 변경과 Esc 종료 후에도 글과 초점을 지킨다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
  const launch=button(page,'사용법 보기');
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  const writes=[];
  const input=page.getByLabel('AI에게 보낼 메시지');
  await input.fill('다음에 물어볼 내용');
  page.on('request',r=>{if(/\/api\/(questions|versions)\//.test(r.url())&&r.method()!=='GET')writes.push(r.url())});
  await launch.click();
  await button(dialog,'AI 작성').click();
  await checkTourTarget(page,'.plan-launch');
  await button(dialog,'다음').click();
  const checkFocus=selector=>checkTourTarget(page,selector);
  await checkFocus('.writing-chat-actions button:first-child');
  for(let i=0;i<5;i++){
    await page.keyboard.press('Tab');
    assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
  }
  await page.setViewportSize({width:1024,height:700});
  await checkFocus('.writing-chat-actions button:first-child');
  await button(dialog,'다음').click();
  await checkFocus('.feedback-point h4 button');
  await page.setViewportSize({width:740,height:360});
  await checkFocus('.feedback-point h4 button');
  await page.setViewportSize({width:360,height:640});
  await checkFocus('.feedback-point h4 button');
  await button(dialog,'다음').click();
  await checkFocus('.chat-compose');
  await button(dialog,'이전').click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await frames(page);
  assert.ok(await launch.evaluate(el=>document.activeElement===el));
  assert.equal(await page.getByLabel('자소서 본문').inputValue(),'첫 글');
  await button(page,'AI 채팅').click();
  assert.equal(await input.inputValue(),'다음에 물어볼 내용');
  assert.deepEqual(writes,[]);
});

test('작성 안내 첫 단계로 돌아와도 초점이 남고 실행 취소로 본문이 바뀌거나 저장되지 않는다',async t=>{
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
  await editor.fill('첫 글에 글자 추가');
  await savedRequest;
  await button(page,'사용법 보기').click();
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  const focused=await button(dialog,'다음').evaluate(el=>el===document.activeElement);
  await page.keyboard.press('Meta+z');
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(1400);
  assert.deepEqual(writes,['첫 글에 글자 추가']);
  assert.equal(await editor.inputValue(),'첫 글에 글자 추가');
  assert.equal(focused,true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await editor.focus();
  await page.keyboard.press('Control+z');
  assert.equal(await editor.inputValue(),'첫 글');
});

test('작성 안내는 최근 피드백을 짚고 종료하면 읽던 대화 위치로 돌아간다',async t=>{
  const messages=Array.from({length:8},(_,i)=>({...feedbackMessage,id:i+1,clientId:'feedback-'+i}));
  const page=await open(t,'/write/1/2',{'/questions/2/chat':messages});
  const scroller=page.locator('.chat-messages');
  const recent=page.locator('.feedback-point h4 button').last();
  await recent.waitFor();
  await scroller.evaluate(node=>{node.scrollTop=100});
  await button(page,'사용법 보기').click();
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  await button(dialog,'AI 작성').click();
  await checkTourTarget(page,'.plan-launch');
  await button(dialog,'다음').click();
  await button(dialog,'다음').click();
  await frames(page);
  const spot=await dialog.locator('.tour-spotlight').boundingBox();
  const title=await recent.boundingBox();
  assert.ok(spot.y<=title.y && spot.y+spot.height>=title.y+title.height);
  for(const [width,height] of [[1024,720],[360,640],[1440,800]]){
    await page.setViewportSize({width,height});
    await frames(page);
    const area=await scroller.boundingBox(), target=await recent.boundingBox();
    const highlight=await dialog.locator('.tour-spotlight').boundingBox();
    assert.ok(target.y>=Math.max(0,area.y)&&target.y+target.height<=Math.min(height,area.y+area.height),width+'px');
    assert.ok(highlight.y<=target.y&&highlight.y+highlight.height>=target.y+target.height);
  }
  await button(dialog,'건너뛰기').click();
  await frames(page);
  assert.equal(await scroller.evaluate(node=>node.scrollTop),100);
});

test('작성 안내를 빈 문항에서 열면 초안과 채팅을 짚고 접혀 있던 패널을 복원한다',async t=>{
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
  });
  await button(page,'경험 배치').waitFor();
  await button(page,'AI 채팅 접기').click();
  await button(page,'사용법 보기').click();
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  await button(dialog,'다음').click();
  await button(dialog,'다음').click();
  await checkTourTarget(page,'.option-history-heading');
  assert.match(await dialog.textContent(),/글을 쓰/);
  await button(dialog,'다음').click();
  await checkTourTarget(page,'.plan-launch');
  await button(dialog,'다음').click();
  await checkTourTarget(page,'.chat-draft-action');
  await button(dialog,'다음').click();
  assert.ok(await page.locator('.chat-compose').isVisible());
  await button(dialog,'완료').click();
  assert.ok(await button(page,'AI 채팅 펼치기').isVisible());
  await button(page,'사용법 보기').click();
  await button(dialog,'건너뛰기').click();
  await page.getByRole('link',{name:'지원 현황'}).click();
  await page.waitForURL('**/applications');
  assert.equal(await button(page,'사용법 보기').count(),0);
});

test('작성 안내는 첫 글을 쓴 뒤 스냅샷을 짚고 비교할 기록이 없으면 비교를 건너뛴다',async t=>{
  const page=await open(t,'/write/1/2');
  await button(page,'사용법 보기').click();
  const dialog=page.locator('dialog.writing-tour'),next=button(dialog,'다음');
  await next.click();await next.click();
  await checkTourTarget(page,'.snapshot-action');
  await next.click();await next.click();
  await checkTourTarget(page,'.plan-launch');
  await next.click();
  await checkTourTarget(page,'.writing-chat-actions button:first-child');
});

test('작성 안내는 긴 문항을 휴대폰에서 비교할 때 하단 회사 정보 위에 반영 버튼을 보여 준다',async t=>{
  const prompt='지원 직무에 필요한 역량을 키운 경험을 설명하세요. '.repeat(12);
  const page=await open(t,'/write/1/2',{'/questions/2/writing':tourHistory,
    '/applications/1':{...writing,questions:[{...writing.questions[0],prompt}]}});
  await page.setViewportSize({width:360,height:640});
  await button(page,'비교하기').click();
  await button(page,'나란히 보기').click();
  await button(page,'사용법 보기').click();
  for(const selector of ['.comparison-basis','.comparison-toolbar .dropdown-trigger','.compare-tabs [role=tablist]','.compare-tabs > button']){
    if(selector!=='.comparison-basis')await page.locator('.tour-next').click();
    await checkTourTarget(page,selector);
    const spot=await page.locator('.tour-spotlight').boundingBox();
    assert.ok(spot.y+spot.height<=(await page.locator('.writing-foot').boundingBox()).y,selector);
  }
});

test('작성 안내 중 경험 목록이 늦게 열려도 초안 만들기 단계로 이어진다',async t=>{
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId],false),
    '/experiences':async route=>{await gate.promise;return route.fulfill({json:[saved]});},
  });
  await page.locator('.planned-experiences').getByText('경험을 불러오는 중이에요.').waitFor();
  await button(page,'사용법 보기').click();
  await button(page.locator('dialog.writing-tour'),'AI 작성').click();
  gate.resolve();
  await page.locator('.planned-chip').waitFor();
  await checkTourTarget(page,'.plan-launch');
  await button(page.locator('dialog.writing-tour'),'다음').click();
  await frames(page);
  assert.equal(await page.locator('.tour-bubble h2').textContent(),'경험으로 초안 만들기');
  await checkTourTarget(page,'.chat-draft-action');
});

test('작성 안내 중 빈 문항에 AI 초안이 도착해도 새 도구로 이어서 안내한다',async t=>{
  const gate=Promise.withResolvers(),messages=[];
  t.after(()=>gate.resolve());
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/experiences':[saved],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId],false),
    '/questions/2/chat':async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const input=route.request().postDataJSON();
      await gate.promise;
      const user={...input,id:1,role:'user'};
      const assistant={...input,id:2,clientId:'reply',role:'assistant',text:'초안입니다.',candidate:'새로 도착한 글'};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
  });
  await button(page.locator('.planned-experiences'),'초안 만들기').click();
  await page.locator('.planned-experiences .chat-pending').waitFor({state:'attached'});
  await button(page,'사용법 보기').click();
  const dialog=page.locator('dialog.writing-tour');
  await button(dialog,'AI 작성').click();
  await checkTourTarget(page,'.plan-launch');
  await button(dialog,'다음').click();
  gate.resolve();
  await page.locator('.writing-chat-actions').waitFor();
  await checkTourTarget(page,'.writing-chat-actions button:first-child');
  await button(dialog,'다음').click();
  await checkTourTarget(page,'.chat-compose');
  await button(dialog,'완료').click();
  assert.equal(await page.getByLabel('자소서 본문').inputValue(),'새로 도착한 글');
});

test('작성 안내 중 도착한 피드백을 강조하고 닫을 때 새 답변을 화면 밖으로 밀지 않는다',async t=>{
  const messages=Array.from({length:7},(_,i)=>({...feedbackMessage,id:i+1,clientId:'feedback-'+i}));
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:messages});
    const input=route.request().postDataJSON();
    await gate.promise;
    const user={...input,id:8,role:'user'};
    const assistant={...feedbackMessage,id:9,clientId:'latest',text:'새 피드백',
      feedback:{checks:[],points:[{...feedbackMessage.feedback.points[0],title:'새 구절'}]}};
    messages.push(user,assistant);
    return route.fulfill({json:{user,assistant}});
  }});
  await button(page,'다시 피드백 받기').click();
  await page.locator('.chat-pending').waitFor();
  await button(page,'사용법 보기').click();
  const dialog=page.locator('dialog.writing-tour');
  await button(dialog,'AI 작성').click();
  await checkTourTarget(page,'.plan-launch');
  await button(dialog,'다음').click();
  await button(dialog,'다음').click();
  gate.resolve();
  await page.getByText('새 구절',{exact:true}).waitFor();
  const latest='.feedback-point h4 button:has-text("새 구절")';
  await checkTourTarget(page,latest);
  await page.keyboard.press('Escape');
  await frames(page);
  const area=await page.locator('.chat-messages').boundingBox(),title=await page.locator(latest).boundingBox();
  assert.ok(title.y>=area.y && title.y+title.height<=area.y+area.height);
});

test('작성 안내는 AI 검토 중 선택과 적용을 설명하고 실제 선택은 바꾸지 않는다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
  await button(page,'수정안 보기').click();
  await button(page,'부분 수정').click();
  const card=page.locator('.review-card');
  await card.click();
  await button(page,'사용법 보기').click();
  const dialog=page.getByRole('dialog',{name:'자소서 작성 안내'});
  assert.match(await dialog.textContent(),/비교/);
  await button(dialog,'다음').click();
  assert.match(await dialog.textContent(),/카드/);
  await button(dialog,'다음').click();
  assert.match(await dialog.textContent(),/본문에 적용/);
  await page.setViewportSize({width:740,height:360});
  await frames(page);
  const target=await dialog.locator('.tour-spotlight').boundingBox();
  const bubble=await dialog.locator('.tour-bubble').boundingBox();
  assert.ok(bubble.x+bubble.width<=target.x||bubble.y+bubble.height<=target.y||bubble.y>=target.y+target.height);
  await button(dialog,'완료').click();
  assert.equal(await card.getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByLabel('선택 결과').locator('.review-doc').textContent(),'첫 번째 글');
});

for(const width of [1440,360]){
  test('지원 현황으로 이동할 때 AI 검토 중 직접 쓴 글을 보호한다 · '+width,async t=>{
    const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
    await page.setViewportSize({width,height:800});
    if(width===360)await button(page,'AI 채팅').click();
    await button(page,'수정안 보기').click();
    const edit=page.getByRole('textbox',{name:'적용할 글 수정'});
    await edit.press('ControlOrMeta+a');
    await page.keyboard.insertText('직접 고친 글');
    const back=page.getByRole('link',{name:'지원 현황'});
    await back.click();
    await button(page,'계속 검토').click();
    assert.match(await edit.textContent(),/직접 고친 글/);
    await back.click();
    await button(page,'버리고 이동').click();
    await page.waitForURL('**/applications');
  });
}

test('AI 중간 문장을 고치고 앞뒤 제안을 모두 선택해도 실행 취소는 중간 문장만 고친다',async t=>{
  const body='대학 축제에 갔습니다.\n\n점심시간에 주문이 몰렸습니다.\n\n대기 시간이 10분이었습니다.';
  const candidate=body.replace('대학','학교').replace('점심시간에','점심').replace('10분','5분');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox');
  await button(review,'부분 수정').click();
  await review.locator('.review-card').nth(1).click();
  await button(review,'변경 비교').click();
  await edit.locator('ins').dblclick();
  await page.keyboard.insertText('오후');
  await button(review,'부분 수정').click();
  await button(review,'모두 선택').click();
  await button(review,'변경 비교').click();
  const preview=review.getByLabel('적용할 글',{exact:true});
  await edit.press('ControlOrMeta+z');
  await button(review,'결과 미리보기').click();
  assert.equal(await preview.textContent(),candidate);
  await button(review,'검토로 돌아가기').click();
  await edit.press('ControlOrMeta+Shift+z');
  await button(review,'결과 미리보기').click();
  assert.equal(await preview.textContent(),candidate.replace('점심','오후'));
});

test('AI가 문단 사이에 빈 줄만 추가해도 검토하고 취소할 수 있다',async t=>{
  const body='첫 문장입니다.\n다음 문장입니다.',candidate=body.replace('\n','\n\n');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await review.getByRole('textbox').getByText('줄바꿈 1회 → 2회').waitFor();
  await button(review,'부분 수정').click();
  const card=review.getByRole('button',{name:/줄바꿈/});
  await card.click();
  assert.equal(await review.getByLabel('선택 결과').locator('.review-doc').textContent(),candidate);
  await card.click();
  assert.ok(await button(review,'본문에 적용').isDisabled());
});

test('자소서 채팅이 실패한 뒤 맞춤법 검사를 해도 실패한 글만 같은 요청으로 다시 보낼 수 있다',async t=>{
  const requests=[],messages=[];
  const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:messages});
    const request=route.request().postDataJSON();
    requests.push(request);
    if(requests.length===1)return route.abort('connectionreset');
    const user={...request,id:messages.length+1,role:'user'};
    const assistant={id:user.id+1,clientId:request.clientId+'-reply',role:'assistant',text:request.action?'검사 완료':'답변 완료'};
    messages.push(user,assistant);
    return route.fulfill({json:{user,assistant}});
  }});
  const input=page.getByLabel('AI에게 보낼 메시지');
  await input.fill('첫 문장을 다듬어 줘');
  await input.press('Enter');
  await button(page,'다시 시도').waitFor();
  await input.fill('다음 질문');
  await button(page,'맞춤법 검사').click();
  await page.getByText('검사 완료',{exact:true}).waitFor();
  await button(page,'다시 시도').click();
  await page.getByText('답변 완료',{exact:true}).waitFor();
  assert.deepEqual(requests[0],requests[2]);
  assert.equal(await input.inputValue(),'다음 질문');
  assert.equal(await button(page,'다시 시도').count(),0);
  assert.equal(await page.getByText('첫 문장을 다듬어 줘',{exact:true}).count(),1);
});

for(const entry of ['버전 목록','작성 메뉴']){
  test(entry+'에서 새 버전을 만들기 전에 검토 중 직접 쓴 내용을 버릴지 확인한다',async t=>{
    const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
    await button(page,'수정안 보기').click();
    const edit=page.getByRole('textbox',{name:'적용할 글 수정'});
    await edit.press(process.platform==='darwin'?'Meta+ArrowDown':'Control+End');
    await page.keyboard.insertText(' 직접 입력');
    async function newVersion(){
      if(entry==='버전 목록')await button(page,'새 버전').click();
      else{
        await button(page,'작성 메뉴').click();
        await page.getByRole('menuitem',{name:'새 버전',exact:true}).click();
      }
      await page.getByRole('dialog').waitFor();
      assert.ok(await button(page,'계속 검토').isVisible());
    }
    await newVersion();
    await button(page,'계속 검토').click();
    assert.match(await edit.innerText(),/직접 입력/);
    await newVersion();
    await button(page,'버리고 이동').click();
    await page.getByRole('dialog',{name:'새 버전'}).waitFor();
    assert.equal(await edit.count(),0);
  });
}

test('대화 삭제 중 다시 연 문항에서는 전송을 막고 입력은 그대로 남긴다',async t=>{
  const gate=Promise.withResolvers(),requests=[],messages=[feedbackMessage];
  const page=await open(t,'/application/1',{
    '/questions/2/chat':async route=>{
      const method=route.request().method();
      if(method==='GET')return route.fulfill({json:messages});
      if(method==='DELETE'){
        await gate.promise;
        messages.length=0;
        return route.fulfill({status:204});
      }
      const user={...route.request().postDataJSON(),id:3,role:'user'};
      requests.push(user.text);
      const assistant={id:4,role:'assistant',clientId:'answer',text:'응답'};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
  });
  t.after(()=>gate.resolve());
  await button(page,'자소서 작성').click();
  await button(page,'대화 지우기').click();
  await button(page.getByRole('dialog'),'대화 지우기').click();
  await page.getByText('지우는 중…').waitFor();
  await page.goBack();
  await button(page,'자소서 작성').waitFor();
  await page.goForward();
  const input=page.getByLabel('AI에게 보낼 메시지');
  await input.fill('남아야 하는 메시지');
  await input.press('Enter');
  assert.equal(await input.inputValue(),'남아야 하는 메시지');
  assert.ok(await button(page,'보내기').isDisabled());
  assert.deepEqual(requests,[]);
  gate.resolve();
  await button(page,'보내기').click();
  await page.getByRole('log').getByText('응답',{exact:true}).waitFor();
  assert.deepEqual(requests,['남아야 하는 메시지']);
  assert.equal(await input.inputValue(),'');
});

for(const [body,candidate,label] of [
  ['첫 글  ','첫 글','공백 2칸 삭제'],
  ['첫  문장','첫 문장','공백 2칸 → 1칸'],
  ['첫 글','첫 글  ','공백 2칸 추가'],
]){
  test('맞춤법에서 공백만 달라져도 위치와 개수를 보고 부분 수정을 선택한다 · '+label,async t=>{
    const page=await open(t,'/write/1/2',{
      '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
      '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
    });
    await button(page,'본문에서 검토').click();
    const review=page.getByRole('region',{name:'AI 수정안 검토'});
    const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
    await edit.waitFor();
    for(const mode of ['변경 비교','나란히']){
      await button(review,mode).click();
      assert.ok(await edit.getByText(label,{exact:true}).isVisible());
    }
    await button(review,'부분 수정').click();
    const card=review.getByRole('button',{name:/공백/});
    const box=await card.boundingBox();
    assert.ok(box.width>0&&box.height>0);
    assert.equal(await card.getAttribute('aria-pressed'),'false');
    assert.equal(await review.getByLabel('선택 결과').locator('.review-doc').textContent(),body);
    await card.click();
    assert.equal(await review.getByLabel('선택 결과').locator('.review-doc').textContent(),candidate);
    await card.press('Enter');
    assert.equal(await review.getByLabel('선택 결과').locator('.review-doc').textContent(),body);
    await card.press('Enter');
    await button(review,'결과 미리보기').click();
    assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),candidate);
  });
}

test('축약 제안 반영 뒤 다른 구절을 고쳐도 원래 위치의 반영 상태만 유지한다',async t=>{
  const first={...feedbackMessage.feedback.points[0],title:'축약',quote:'직접 문제를 해결했습니다.',suggestion:'문제를 해결했습니다.'};
  const second={...first,title:'성과',quote:'결과를 공유했습니다.',suggestion:'동료에게 결과를 공유했습니다.'};
  const body=first.quote+' '+second.quote;
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body,feedback:{checks:[],points:[first,second]}}],
  });
  for(const point of [first,second]){
    const card=page.locator('.feedback-point').filter({hasText:point.title});
    await button(card,'수정안 보기').click();
    await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
    await button(page,'본문에 적용').click();
    await button(page,'아니요, 바로 적용').click();
    await card.getByText('반영됨').waitFor();
  }
  assert.equal(await page.getByText('반영됨',{exact:true}).count(),2);
  const editor=page.getByLabel('자소서 본문',{exact:true});
  assert.equal(await editor.inputValue(),first.suggestion+' '+second.suggestion);
  await editor.fill('다른 글입니다. '+second.suggestion+' '+first.suggestion);
  await page.getByText('이전 본문 기준').first().waitFor();
  assert.equal(await page.getByRole('button',{name:/축약.*반영됨/}).count(),0);
});

for(const retry of [false,true]){
  test('자소서 채팅 전송 즉시 입력을 비우고 '+(retry?'실패와 재시도':'응답')+' 뒤에도 새로 입력한 같은 문장을 남긴다',async t=>{
    const requests=[],messages=[],gate=Promise.withResolvers();
    const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const sent=route.request().postDataJSON();
      requests.push(sent);
      await gate.promise;
      if(retry&&requests.length===1)return route.abort('connectionreset');
      const user={...sent,id:1,role:'user'};
      const assistant={id:2,clientId:'reply',role:'assistant',text:'함께 다듬어 볼게요.'};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    }});
    t.after(()=>gate.resolve());
    const panel=page.locator('#chat-panel'), input=panel.getByLabel('AI에게 보낼 메시지');
    const text='첫 문장을 다듬어 줘';
    await input.fill(text);
    await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    await input.press('Shift+Enter');
    assert.equal(await input.inputValue(),text+'\n');
    if(retry)await button(panel,'보내기').click();
    else await input.press('Enter');
    const loading=panel.getByRole('status').filter({hasText:'답변을 작성'});
    await loading.waitFor();
    assert.equal(await loading.locator('.lucide-sparkles').count(),0);
    assert.equal(await input.inputValue(),'');
    assert.ok(await input.evaluate(el=>document.activeElement===el));
    const bubble=panel.locator('.chat-messages').getByText(text,{exact:true});
    assert.equal(await bubble.count(),1);
    await input.fill(text);
    await input.press('Enter');
    assert.ok(await button(panel,'보내기').isDisabled());
    gate.resolve();
    if(retry){
      await button(panel,'다시 시도').waitFor();
      assert.equal(await bubble.count(),1);
      assert.equal(await input.inputValue(),text);
      await button(panel,'다시 시도').click();
    }
    await panel.getByText('함께 다듬어 볼게요.').waitFor();
    assert.equal(requests.length,retry?2:1);
    assert.deepEqual(requests.at(-1),requests[0]);
    assert.equal(await bubble.count(),1);
    assert.ok(await loading.isHidden());
    assert.equal(await input.inputValue(),text);
  });
}

test('자소서 채팅 응답을 기다리며 이전 대화를 읽으면 새 답변이 스크롤을 빼앗지 않는다',async t=>{
  const messages=Array.from({length:30},(_,i)=>({id:i+1,role:'user',text:'이전 대화 '+i,clientId:'old'+i}));
  const gate=Promise.withResolvers();
  const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:messages});
    await gate.promise;
    const user={...route.request().postDataJSON(),id:31,role:'user'};
    const assistant={id:32,role:'assistant',clientId:'reply',text:'새 답변'};
    messages.push(user,assistant);
    return route.fulfill({json:{user,assistant}});
  }});
  await page.getByLabel('AI에게 보낼 메시지').fill('다듬어 줘');
  await button(page,'보내기').click();
  await page.getByText(/답변을 작성하고/).waitFor();
  const scroll=page.locator('.chat-messages');
  await scroll.evaluate(el=>el.scrollTop=0);
  await frames(page);
  gate.resolve();
  await page.getByText('새 답변',{exact:true}).waitFor();
  await frames(page);
  assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
});

test('AI 제안 본문을 눌러 비교하며 고친 글은 적용 전까지 저장되지 않고 미리보기와 되돌리기에도 유지된다',async t=>{
  const body='서버에서 주문을 조회하는 평균 응답 시간을 줄였습니다.\n\n주문 과정도 개선했습니다.';
  const candidate=body.replace('줄였습니다.','단축했습니다.');
  const point={...feedbackMessage.feedback.points[0],quote:'줄였습니다.',suggestion:'단축했습니다.'};
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body,feedback:{checks:[],points:[point]}}],
    '/versions/3/draft':route=>{
      const saved=route.request().postDataJSON();
      writes.push(saved.body);
      return route.fulfill({json:{...draft,body:saved.body,revision:2}});
    },
  });
  await button(page,'수정안 보기').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.click({position:{x:14,y:18}});
  assert.ok(await edit.evaluate(el=>el.contains(document.getSelection().anchorNode)&&document.getSelection().anchorOffset<5));
  assert.equal(await edit.locator('del').textContent(),'줄였습니다.');
  assert.equal(await edit.locator('ins').textContent(),'단축했습니다.');
  await edit.press(process.platform==='darwin'?'Meta+ArrowDown':'Control+End');
  await page.keyboard.insertText(' 다시 확인했습니다.');
  await edit.press('ControlOrMeta+z');
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),candidate);
  await button(review,'검토로 돌아가기').click();
  await edit.press(process.platform==='darwin'?'Meta+ArrowDown':'Control+End');
  await edit.press('Enter');
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'테스',selectionStart:2,selectionEnd:2});
  await page.waitForTimeout(220);
  await cdp.send('Input.insertText',{text:'테스트를 추가했습니다.'});
  await edit.locator('ins').filter({hasText:'테스트를 추가했습니다.'}).waitFor();
  const result=candidate+'\n테스트를 추가했습니다.';
  await button(review,'결과 미리보기').click();
  await button(review,'검토로 돌아가기').click();
  await edit.press('ControlOrMeta+z');
  assert.doesNotMatch(await edit.textContent(),/테스트를 추가했습니다/);
  await edit.press('ControlOrMeta+Shift+z');
  assert.match(await edit.textContent(),/테스트를 추가했습니다/);
  await button(review,'나란히').click();
  assert.match(await edit.textContent(),/테스트를 추가했습니다/);
  await button(review,'검토 닫기').click();
  await button(page,'계속 검토').click();
  assert.deepEqual(writes,[]);
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),result);
  await button(review,'본문에 적용').click();
  await button(review,'아니요, 바로 적용').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),result);
  await page.getByRole('button',{name:/^되돌리기 \(/}).click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),body);
});

test('AI가 첫 문장을 바꾼 뒤 다음 문장에 한글을 입력해도 해당 어절만 비교한다',async t=>{
  const quote='중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다.';
  const suggestion='주문 처리 방식을 바꿔 축제 부스의 대기 시간을 4분의 1로 줄였습니다.';
  const rest=' 대학 축제에서 주문 처리 시스템을 만들며 협업의 중요성을 배웠습니다.';
  const body=quote+rest;
  const point={...feedbackMessage.feedback.points[0],quote,suggestion};
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body,feedback:{checks:[],points:[point]}}],
  });
  await button(page,'수정안 보기').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  for(const char of ' 대학 축제에')await edit.press('ArrowRight');
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'에',selectionStart:1,selectionEnd:1});
  await page.waitForTimeout(200);
  await cdp.send('Input.insertText',{text:'ㄹㅇ'});
  await page.waitForTimeout(220);
  assert.deepEqual(await edit.locator('del').allTextContents(),[quote,'축제에서']);
  assert.deepEqual(await edit.locator('ins').allTextContents(),[suggestion,'축제에ㄹㅇ서']);
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),suggestion+rest.replace('축제에서','축제에ㄹㅇ서'));
});

test('AI 변경 비교는 연필 없이 제안을 직접 고치고 나란히에서도 원문과 최신 수정안을 비교한다',async t=>{
  const body='대학 축제에서 주문 시스템을 개발했습니다. 점심시간에 주문이 몰렸습니다.';
  const candidate=body.replace('대학','학교').replace('점심시간에','점심 무렵');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  assert.equal(await review.getByRole('button',{name:/직접 수정|전체 제안 수정|선택|그대로 두기|변경 내용 보기/}).count(),0);
  assert.deepEqual(await edit.locator('ins').allTextContents(),['학교','점심 무렵']);
  await edit.locator('ins').first().dblclick();
  assert.equal(await page.evaluate(()=>getSelection().toString()),'학교');
  await page.keyboard.insertText('교내');
  await button(review,'나란히').click();
  const left=review.getByLabel('원문',{exact:true}).locator('.review-doc');
  const right=review.getByLabel('수정안',{exact:true});
  assert.equal(await left.textContent(),body);
  assert.equal(await left.locator('mark,ins,del,button,[contenteditable=true]').count(),0);
  assert.equal(await right.getByRole('textbox').count(),1);
  assert.equal(await right.locator('button,[role=button]').count(),0);
  assert.equal(await review.getByRole('button',{name:/선택|그대로 두기|이전 변경|다음 변경/}).count(),0);
  await edit.locator('ins').filter({hasText:'교내'}).waitFor();
  assert.deepEqual(await edit.locator('ins').allTextContents(),['교내','점심 무렵']);
  assert.equal(await edit.locator('del').count(),0);
  assert.equal(await right.locator('[aria-pressed=true],[title="다시 누르면 취소"]').count(),0);
  await button(review,'부분 수정').click();
  const choices=review.getByLabel('바뀌는 문장').getByRole('button');
  assert.equal(await choices.count(),1);
  assert.match(await choices.innerText(),/점심 무렵/);
  await button(review,'나란히').click();
  await edit.locator('ins').last().click();
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.keyboard.insertText(' ajkxu');
  await button(review,'변경 비교').click();
  await edit.locator('ins').filter({hasText:'ajkxu'}).waitFor();
  await edit.press('ControlOrMeta+z');
  assert.doesNotMatch(await edit.textContent(),/ajkxu/);
  await edit.press('ControlOrMeta+Shift+z');
  await button(review,'결과 미리보기').click();
  const expected=candidate.replace('학교','교내')+' ajkxu';
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),expected);
  await button(review,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),expected);
});

test('AI 나란히는 오른쪽에 바뀐 단어만 파란색으로 표시하고 변경 비교에서만 교체 전 표현을 겹쳐 보여 준다',async t=>{
  const body='중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다. 대학 축제에서 주문 처리 시스템을 만들었습니다.';
  const candidate=body.replace('대학','학교');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await page.setViewportSize({width:1440,height:850});
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await button(review,'나란히').click();
  const edit=review.getByRole('textbox');
  await edit.locator('ins').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await edit.locator('del').count(),0);
  assert.equal(await edit.innerText(),candidate);
  const style=await edit.locator('ins').evaluate(el=>{
    const css=getComputedStyle(el);
    return [css.color,css.backgroundColor,css.textDecorationLine];
  });
  assert.deepEqual(style,['rgb(38, 83, 180)','rgb(238, 244, 255)','none']);
  await button(review,'변경 비교').click();
  const removed=await edit.locator('del').boundingBox(),added=await edit.locator('ins').boundingBox();
  assert.ok(Math.abs(removed.x-added.x)<2 && added.y-removed.y>0 && added.y-removed.y<22,JSON.stringify({removed,added}));
});

test('AI 부분 수정은 기존 글로 시작하고 오른쪽에서 누른 문장만 왼쪽에 반영하거나 취소한다',async t=>{
  const body='대학 축제에서 주문을 받았습니다. 점심시간에 손님이 몰렸습니다.';
  const candidate=body.replace('대학','학교').replace('점심시간에','점심 무렵');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const apply=button(review,'본문에 적용');
  await button(review,'부분 수정').click();
  const left=review.getByLabel('선택 결과').locator('.review-doc');
  const choices=review.getByLabel('바뀌는 문장').getByRole('button');
  assert.equal(await left.textContent(),body);
  assert.ok((await left.boundingBox()).x<(await choices.first().boundingBox()).x);
  assert.ok(await apply.isDisabled());
  assert.equal(await review.locator('.review-card[aria-pressed=true]').count(),0);
  await button(review,'변경 비교').click();
  assert.deepEqual(await review.getByRole('textbox').locator('ins').allTextContents(),['학교','점심 무렵']);
  await button(review,'부분 수정').click();
  await choices.last().click();
  assert.equal(await left.textContent(),body.replace('점심시간에','점심 무렵'));
  assert.ok(await apply.isEnabled());
  await choices.first().click();
  assert.equal(await left.textContent(),candidate);
  await choices.last().click();
  assert.equal(await left.textContent(),body.replace('대학','학교'));
  await choices.first().click();
  assert.equal(await left.textContent(),body);
  assert.ok(await apply.isDisabled());
});

test('AI 적용 버튼은 세 가지 검토 보기와 결과 미리보기에서 항상 글 위에 위치한다',async t=>{
  const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
  await button(page,'수정안 보기').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await review.getByRole('textbox').waitFor();
  for(const view of ['변경 비교','나란히','부분 수정','결과 미리보기']){
    await button(review,view).click();
    const bar=await button(review,'본문에 적용').boundingBox();
    const content=await review.locator('.review-body').boundingBox();
    assert.ok(bar.y>=0&&bar.y+bar.height<=content.y,view);
  }
});

test('AI 나란히에서 직접 원문으로 되돌린 곳은 강조가 사라지고 새로 쓴 부분만 강조한다',async t=>{
  const body='대학 축제에서 주문 시스템을 개발했습니다.';
  const candidate=body.replace('대학','학교');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await button(review,'나란히').click();
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  await edit.press('ControlOrMeta+a');
  await page.keyboard.insertText(body);
  await edit.locator('ins').waitFor({state:'detached'});
  assert.equal(await edit.locator('del').count(),0);
  assert.ok(await button(review,'본문에 적용').isDisabled());
  await page.keyboard.insertText(' 운영했습니다.');
  await edit.locator('ins').filter({hasText:'운영했습니다.'}).waitFor();
  await button(review,'변경 비교').click();
  assert.deepEqual(await edit.locator('ins').allTextContents(),['운영했습니다.']);
  assert.equal(await edit.locator('del').count(),0);
});

test('AI 구절을 한글로 바꾸다가 바로 나란히와 부분 수정으로 이동해도 입력과 선택이 모두 남는다',async t=>{
  const body='대학 축제에서 주문 시스템을 개발했습니다. 점심시간에 주문이 몰렸습니다.';
  const candidate=body.replace('대학','학교').replace('점심시간에','점심 무렵');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.locator('ins').first().dblclick();
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition',{text:'교내',selectionStart:2,selectionEnd:2});
  const choice=await button(review,'나란히').boundingBox();
  await page.mouse.click(choice.x+12,choice.y+12);
  await edit.locator('ins').filter({hasText:'교내'}).waitFor();
  assert.deepEqual(await edit.locator('ins').allTextContents(),['교내','점심 무렵']);
  await button(review,'부분 수정').click();
  const cards=review.getByLabel('바뀌는 문장').getByRole('button');
  assert.equal(await cards.count(),1);
  const result=review.getByLabel('선택 결과').locator('.review-doc');
  assert.equal(await result.textContent(),body.replace('대학','교내'));
  await cards.first().click();
  assert.equal(await result.textContent(),candidate.replace('학교','교내'));
  await cards.first().click();
  await button(review,'변경 비교').click();
  assert.deepEqual(await edit.locator('ins').allTextContents(),['교내']);
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),body.replace('대학','교내'));
});

test('AI 편집 중 긴 글의 처음과 끝으로 이동해도 선택한 어절은 위아래 도구에 가리지 않는다',async t=>{
  const body='대학 축제에서 주문 시스템을 개발했습니다.\n'+'팀원들과 문제를 해결했습니다.\n'.repeat(45)+'점심시간에 주문이 몰렸습니다.';
  const candidate=body.replace('대학','학교').replace('점심시간에','점심 무렵');
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await page.setViewportSize({width:360,height:740});
  await button(page,'AI 채팅').click();
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  for(const name of ['변경 비교','나란히']){
    await button(review,name).click();
    for(const end of [true,false]){
      await edit.press(process.platform==='darwin'?(end?'Meta+ArrowDown':'Meta+ArrowUp'):(end?'Control+End':'Control+Home'));
      await frames(page);
      const mark=await edit.evaluate(el=>{
        const selection=getSelection(),rect=selection.getRangeAt(0).getBoundingClientRect();
        return {focused:el.contains(selection.anchorNode),top:rect.top,bottom:rect.bottom};
      });
      const footer=await review.locator('.review-footer').boundingBox();
      assert.ok(mark.focused&&mark.top>=footer.y+footer.height&&mark.bottom<=page.viewportSize().height,JSON.stringify({mark,footer}));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
    }
  }
});

test('AI에서 선택한 구절만 비교 편집하고 직접 바꾼 문장은 보기 전환과 일괄 선택 뒤에도 보존한다',async t=>{
  const body='처음입니다.\n\n중간입니다.\n\n끝입니다.';
  const candidate='시작입니다.\n\n가운데입니다.\n\n마지막입니다.';
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,feedback:null,action:'proofread',baseText:body,candidate}],
  });
  await page.setViewportSize({width:360,height:740});
  await button(page,'AI 채팅').click();
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await button(review,'부분 수정').click();
  await review.getByLabel('바뀌는 문장').getByRole('button').first().click();
  await button(review,'나란히').click();
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  assert.equal(await edit.locator('ins').textContent(),'시작입니다.');
  await edit.press(process.platform==='darwin'?'Meta+ArrowUp':'Control+Home');
  await edit.press(process.platform==='darwin'?'Meta+Shift+ArrowRight':'Shift+End');
  await page.keyboard.insertText('직접 고친 첫 문장입니다.');
  await button(review,'변경 비교').click();
  await edit.locator('ins').filter({hasText:'직접 고친 첫 문장입니다.'}).waitFor();
  await button(review,'부분 수정').click();
  const selected=review.getByLabel('선택 결과').locator('.review-doc');
  assert.equal(await selected.textContent(),'직접 고친 첫 문장입니다.\n\n중간입니다.\n\n끝입니다.');
  await button(review,'모두 선택').click();
  await button(review,'결과 미리보기').click();
  const result=review.getByLabel('적용할 글',{exact:true});
  assert.equal(await result.textContent(),'직접 고친 첫 문장입니다.\n\n가운데입니다.\n\n마지막입니다.');
  await button(review,'검토로 돌아가기').click();
  await button(review,'전체 해제').click();
  await button(review,'결과 미리보기').click();
  assert.equal(await result.textContent(),'직접 고친 첫 문장입니다.\n\n중간입니다.\n\n끝입니다.');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  await button(review,'검토 닫기').click();
  await button(page,'버리고 이동').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),body);
});

test('AI 변경 비교는 스냅샷과 같이 본문 안에서 바뀐 어절만 짚고 누른 위치에서 바로 편집한다',async t=>{
  const body='저는 프로젝트의 응답 시간을 줄였습니다. 많은 성과가 있었습니다.';
  const candidate='저는 주문 API의 응답 시간을 단축했습니다. 많은 성과가 있었습니다.';
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  const snapshot={id:7,body,parentIds:[],number:1,createdAt:draft.updatedAt};
  const historyPage=await open(t,'/write/1/2?compare=1',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],snapshots:[snapshot],draft:{...draft,body:candidate,baseSnapshotId:7}}]},
  });
  const snapshotText=historyPage.locator('.inline-comparison .document-body');
  await snapshotText.waitFor();
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  assert.deepEqual(await edit.locator('del').allTextContents(),await snapshotText.locator('del').allTextContents());
  assert.deepEqual(await edit.locator('ins').allTextContents(),await snapshotText.locator('ins').allTextContents());
  assert.deepEqual(await edit.locator('ins').allTextContents(),['주문 API의','단축했습니다.']);
  assert.equal(await page.locator('.ai-review .lucide-sparkles,#chat-panel .lucide-sparkles').count(),0);
  await edit.locator('ins').last().click({position:{x:1,y:7}});
  await page.keyboard.insertText('크게 ');
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),candidate.replace('단축','크게 단축'));
});

test('AI 나란히는 오른쪽 제안에만 변경을 표시하고 부분 수정은 본문 옆 문장을 골라 위에서 적용한다',async t=>{
  const body='대학 축제에서 주문 시스템을 만들었습니다.\n팀과 협력했습니다.\n반복된 문장입니다.';
  const candidate='학교 축제에서 주문 시스템을 만들었습니다.\n팀과 협력했습니다.';
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await button(review,'나란히').click();
  const original=review.getByLabel('원문',{exact:true}).locator('.review-doc');
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  assert.equal(await original.textContent(),body);
  assert.equal(await original.locator('button,[role=button],mark,ins,del').count(),0);
  assert.equal(await review.getByLabel('수정안',{exact:true}).getByRole('button').count(),0);
  assert.deepEqual(await edit.locator('ins').allTextContents(),['학교']);
  assert.deepEqual(await edit.locator('del').allTextContents(),['반복된 문장입니다.']);
  for(const width of [1440,1280]){
    await page.setViewportSize({width,height:800});
    await frames(page);
    const left=await original.boundingBox(),right=await edit.boundingBox();
    assert.ok(left.x+left.width<right.x);
    assert.ok(Math.abs(left.width-right.width)<1&&Math.abs(left.y-right.y)<1,JSON.stringify({left,right}));
  }
  await button(review,'부분 수정').click();
  const result=review.getByLabel('선택 결과').locator('.review-doc');
  const cards=review.getByLabel('바뀌는 문장');
  assert.ok((await result.boundingBox()).x<(await cards.boundingBox()).x);
  assert.equal(await result.textContent(),body);
  assert.equal(await cards.getByRole('button',{pressed:true}).count(),0);
  const deletion=cards.getByRole('button',{name:/반복된 문장/});
  await deletion.press('Space');
  assert.equal(await result.textContent(),body.replace('\n반복된 문장입니다.',''));
  await deletion.press('Space');
  await cards.getByRole('button',{name:/학교 축제/}).click();
  assert.equal(await result.textContent(),body.replace('대학','학교'));
  await deletion.click();
  assert.equal(await result.textContent(),candidate);
  const apply=button(review,'본문에 적용');
  const bar=await apply.boundingBox();
  assert.ok(bar.y+bar.height<=(await cards.boundingBox()).y);
  await apply.click();
  assert.ok((await review.getByRole('dialog').boundingBox()).y>=bar.y+bar.height);
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),candidate);
});

test('AI 변경 비교에서 피드백 한 건은 긴 교체를 문맥 안에 표시하고 따로 선택하지 않아도 미리 본 글을 적용한다',async t=>{
  const quote='여러 팀과 소통하며 끈기 있게 문제를 해결했습니다.';
  const suggestion='주문 처리 방식을 바꿔 평균 대기 시간을 20분에서 5분으로 줄였습니다.';
  const point={...feedbackMessage.feedback.points[0],quote,suggestion};
  const body='대학 축제에 참여했습니다. '+quote+'\n\n마지막 문장입니다.';
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body,feedback:{checks:[],points:[point]}}],
  });
  await button(page,'수정안 보기').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  await edit.waitFor();
  assert.equal(await button(review,'선택').count(),0);
  assert.equal(await edit.locator('del').textContent(),quote);
  assert.equal(await edit.locator('ins').textContent(),suggestion);
  assert.match(await edit.textContent(),/^대학 축제에 참여했습니다\..+마지막 문장입니다\.$/s);
  await button(review,'결과 미리보기').click();
  const proposed=body.replace(quote,suggestion);
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),proposed);
  await button(review,'검토로 돌아가기').click();
  await button(review,'본문에 적용').click();
  assert.equal(await review.getByText(/선택하지 않은/).count(),0);
  await page.keyboard.press('Escape');
  await button(review,'검토 닫기').click();
  const editor=page.getByLabel('자소서 본문',{exact:true});
  assert.equal(await editor.inputValue(),body);
  await button(page,'수정안 보기').click();
  await button(review,'본문에 적용').click();
  await button(review,'아니요, 바로 적용').click();
  assert.equal(await editor.inputValue(),proposed);
});

test('AI 변경 두 곳 중 한 곳만 선택하면 결과 미리보기와 실제 적용 결과가 같다',async t=>{
  const body='처음입니다.\n\n끝입니다.';
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate:'시작입니다.\n\n마지막입니다.'}],
    '/versions/3/draft':route=>{
      const saved=route.request().postDataJSON();
      writes.push(saved.body);
      return route.fulfill({json:{...draft,body:saved.body,revision:2}});
    },
  });
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  await button(review,'부분 수정').click();
  assert.ok(await button(review,'본문에 적용').isDisabled());
  await review.locator('.review-card').first().press('Enter');
  for(const name of ['나란히','부분 수정','변경 비교'])await button(review,name).click();
  await button(review,'결과 미리보기').click();
  const preview=review.getByLabel('적용할 글',{exact:true});
  assert.equal(await preview.textContent(),'시작입니다.\n\n끝입니다.');
  await page.keyboard.press('a');
  assert.equal(await preview.textContent(),'시작입니다.\n\n끝입니다.');
  await button(review,'검토 닫기').click();
  await button(page,'버리고 이동').click();
  const editor=page.getByLabel('자소서 본문',{exact:true});
  assert.equal(await editor.inputValue(),body);
  assert.deepEqual(writes,[]);
  await button(page,'본문에서 검토').click();
  await button(review,'부분 수정').click();
  await review.locator('.review-card').first().click();
  await button(review,'결과 미리보기').click();
  await button(review,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await editor.inputValue(),'시작입니다.\n\n끝입니다.');
});

test('모바일에서 피드백 한 건의 원문과 제안을 읽고 버튼에 가리지 않게 마지막 문단까지 검토한다',async t=>{
  const body='기존 설명입니다.\n'.repeat(50)+'첫 글';
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body}],
  });
  await page.setViewportSize({width:360,height:740});
  await button(page,'AI 채팅').click();
  await button(page,'수정안 보기').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  const edit=review.getByRole('textbox',{name:'적용할 글 수정'});
  const change=edit.locator('ins');
  await change.waitFor();
  assert.equal((await change.textContent()).trim(),'번째');
  assert.equal(await edit.locator('del').count(),0);
  await frames(page);
  assert.ok((await button(review,'본문에 적용').boundingBox()).y>=0);
  const bounds=await change.boundingBox();
  const bar=await review.locator('.review-footer').boundingBox();
  assert.ok(bounds.y>=bar.y+bar.height&&bounds.y+bounds.height<=page.viewportSize().height);
  await change.click();
  assert.ok(await button(review,'본문에 적용').isEnabled());
  await button(review,'결과 미리보기').click();
  const preview=review.getByLabel('적용할 글',{exact:true});
  await preview.evaluate(el=>el.scrollIntoView({block:'end'}));
  const apply=button(review,'본문에 적용');
  assert.ok(await preview.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
  assert.ok((await apply.boundingBox()).y>=0);
  await apply.click();
  await button(page,'아니요, 바로 적용').click({trial:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
});

test('긴 글의 처음과 끝에 삽입과 삭제가 있을 때 모바일에서 활성 구절이 적용 막대에 가리지 않는다',async t=>{
  const middle=Array(50).fill('본문입니다.').join('\n');
  const body=middle+'\n마지막으로 삭제할 문장입니다.';
  const candidate='새 문장을 넣습니다.\n'+middle;
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,action:'proofread',feedback:null,baseText:body,candidate}],
  });
  await page.setViewportSize({width:360,height:740});
  await button(page,'AI 채팅').click();
  await button(page,'본문에서 검토').click();
  const review=page.getByRole('region',{name:'AI 수정안 검토'});
  for(const name of ['나란히','부분 수정','변경 비교']){
    await button(review,name).click();
    if(name!=='부분 수정')await review.getByRole('textbox').press(process.platform==='darwin'?'Meta+ArrowDown':'Control+End');
    const active=name==='부분 수정'?review.locator('.review-card').last():review.locator('.inline-comparison del').last();
    await active.waitFor();
    await active.evaluate(el=>el.scrollIntoView({block:'center'}));
    await frames(page);
    assert.match(await active.innerText(),/마지막으로 삭제할 문장입니다[.]/);
    const box=await active.boundingBox();
    const bar=await review.locator('.review-footer').boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=page.viewportSize().height,name);
    assert.ok(box.y>=bar.y+bar.height,name);
  }
  await button(review,'결과 미리보기').click();
  assert.equal(await review.getByLabel('적용할 글',{exact:true}).textContent(),candidate);
});

for(const scenario of ['버전 삭제','본문 저장','본문 저장 후 스냅샷 선택','직접 수정 중 본문 저장']){
  test('검토 중 다른 탭에서 '+scenario+' 시 이전 수정안을 저장하지 않는다',async t=>{
    const removed=scenario==='버전 삭제';
    const other={...history.versions[0],id:4,name:'별도 버전',position:2};
    let current={...history,versions:[...history.versions,other]};
    const writes=[];
    const responses={
      '/questions/2/writing':route=>route.fulfill({json:current}),
      '/questions/2/chat':[removed?feedbackMessage:{...feedbackMessage,action:'proofread',feedback:null,candidate:'첫 번째 글'}],
    };
    const page=await open(t,'/write/1/2',responses);
    page.on('request',req=>{
      if(/\/versions\/\d+\/(draft|snapshots)$/.test(req.url()))writes.push(req.postDataJSON());
    });
    await button(page,removed?'수정안 보기':'본문에서 검토').click();
    await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
    const manual=scenario.startsWith('직접 수정');
    if(manual){
      const edit=page.getByRole('textbox',{name:'적용할 글 수정'});
      await edit.waitFor();
      await edit.press('ControlOrMeta+a');
      await page.keyboard.insertText('아직 적용하지 않은 수정입니다.');
    }
    const second=await open(t,'/write/1/2',{
      ...responses,
      '/versions/3':route=>{
        current={...history,activeVersionId:4,versions:[other]};
        return route.fulfill({json:current});
      },
      '/versions/3/draft':route=>{
        const saved={...draft,body:route.request().postDataJSON().body,revision:2};
        current={...current,versions:[{...history.versions[0],draft:saved},other]};
        return route.fulfill({json:saved});
      },
    });
    if(removed){
      await button(second,'기본 버전 수정').click();
      await button(second,'버전 삭제').click();
      await button(second,'버전 삭제').click();
      await button(second,'기본 버전 수정').waitFor({state:'detached'});
    }else{
      const saved=second.waitForResponse('**/versions/3/draft');
      await second.getByLabel('자소서 본문',{exact:true}).fill('첫 글에 문장을 추가했습니다.');
      await saved;
    }
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('log').getByText(removed?'다른 버전의 피드백':'이전 본문 기준').waitFor();
    await button(page,'본문에 적용').click();
    await button(page,scenario.endsWith('선택')?'네, 남기고 적용':'아니요, 바로 적용').click();
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await frames(page);
    assert.deepEqual(writes,[]);
    if(manual){
      await page.getByText(/수정안을 적용하지 않았어요/).waitFor();
      await button(page,'결과 미리보기').click();
      assert.equal(await page.getByLabel('적용할 글',{exact:true}).textContent(),'아직 적용하지 않은 수정입니다.');
      await button(page,'검토 닫기').click();
      await button(page,'버리고 이동').click();
    }
    assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),removed?'첫 글':'첫 글에 문장을 추가했습니다.');
    assert.ok(await page.getByText(/수정안을 적용하지 않았어요/).isVisible());
  });
}

for(const width of [1024,1440]){
  test(width+'px에서 검토 도구가 줄바꿈돼도 적용 확인창의 두 버튼이 본문 안에 보인다',async t=>{
    const page=await open(t,'/write/1/2',{'/questions/2/chat':[feedbackMessage]});
    await page.setViewportSize({width,height:768});
    if(width===1440)await page.getByRole('separator',{name:'AI 채팅 너비 조절'}).press('End');
    await button(page,'수정안 보기').click();
    await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
    await button(page,'본문에 적용').click();
    const panel=await page.locator('#writing-panel').boundingBox();
    const dialog=page.getByRole('dialog',{name:'본문에 적용'});
    const box=await dialog.boundingBox();
    assert.ok(box.x>=panel.x && box.x+box.width<=panel.x+panel.width);
    await button(dialog,'네, 남기고 적용').click({trial:true});
    await button(dialog,'아니요, 바로 적용').click();
    assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 번째 글');
  });
}

for(const edited of [false,true]){
  test('답변 재시도에 성공하면 '+(edited?'실패 후 고쳐 쓴 입력을 보존한다':'해당 질문에 보낸 입력만 닫는다'),async t=>{
    const requests=[];
    const messages=[{...feedbackMessage,feedback:{checks:[],points:[
      {type:'ask',title:'역할',quote:'첫 글',reason:'역할이 모호해요.',question:'무엇을 맡았나요?'},
      {type:'ask',title:'결과',quote:'첫 글',reason:'결과가 없어요.',question:'어떤 결과가 있었나요?'},
    ]}}];
    const page=await open(t,'/write/1/2',{
      '/questions/2/chat':route=>{
        if(route.request().method()==='GET')return route.fulfill({json:messages});
        const sent=route.request().postDataJSON();
        requests.push(sent);
        if(requests.length===1)return route.abort('connectionreset');
        const user={...sent,id:3,role:'user'};
        const assistant={...user,id:4,role:'assistant',clientId:sent.clientId+':reply',text:'답변을 받았어요.'};
        messages.push(user,assistant);
        return route.fulfill({json:{user,assistant}});
      },
    });
    const points=page.locator('.feedback-point');
    const role=points.first(), result=points.last();
    const field=area=>area.getByLabel('피드백 질문에 답변');
    await button(result,'답변하기').click();
    await field(result).fill('다른 답변도 작성 중입니다.');
    await button(role,'답변하기').click();
    await field(role).fill('설계를 맡았습니다.');
    await button(role,'답변 보내기').click();
    await button(page,'다시 시도').waitFor();
    if(edited)await field(role).fill('설계와 구현을 맡았습니다.');
    await button(page,'다시 시도').click();
    await page.getByText('답변을 받았어요.').waitFor();
    assert.equal(requests.length,2);
    assert.equal(requests[0].clientId,requests[1].clientId);
    assert.equal(await field(result).inputValue(),'다른 답변도 작성 중입니다.');
    if(edited)assert.equal(await field(role).inputValue(),'설계와 구현을 맡았습니다.');
    else{
      assert.equal(await button(role,'답변 보내기').count(),0);
      await button(role,'답변하기').click();
      assert.equal(await field(role).inputValue(),'');
    }
  });
}

test('채팅이 닫혀 있을 때 받은 피드백도 패널을 열면 첫 항목부터 보인다',async t=>{
  const gate=Promise.withResolvers();
  const messages=Array.from({length:35},(_,i)=>({id:i+1,role:'user',clientId:'old'+i,text:'지난 대화 '+i}));
  const points=Array.from({length:5},(_,i)=>({...feedbackMessage.feedback.points[0],title:'표현 '+i}));
  const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
    await gate.promise;
    return route.fulfill({json:[...messages,{...feedbackMessage,id:36,feedback:{checks:[],points}}]});
  }});
  await button(page,'AI 채팅 접기').click();
  gate.resolve();
  await page.locator('.feedback-point').first().waitFor({state:'attached'});
  await button(page,'AI 채팅 펼치기').click();
  await frames(page);
  const first=page.locator('.feedback-point').first();
  const panel=await page.locator('.chat-messages').boundingBox();
  const item=await first.boundingBox();
  assert.ok(item.y>=panel.y&&item.y+item.height<=panel.y+panel.height);
});

test('긴 피드백 첫 질문에 답변해도 읽던 카드를 유지하고 새 답변으로 이동할 수 있다',async t=>{
  const gate=Promise.withResolvers();
  const points=[{type:'ask',title:'역할',quote:'첫 글',question:'무엇을 했나요?',reason:'역할을 적어 주세요.'},
    ...Array(5).fill(feedbackMessage.feedback.points[0])];
  const messages=[{...feedbackMessage,feedback:{checks:[],points}}];
  const page=await open(t,'/write/1/2',{'/questions/2/chat':async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:messages});
    await gate.promise;
    const user={...route.request().postDataJSON(),id:3,role:'user'};
    const assistant={...user,id:4,role:'assistant',clientId:'reply',text:'역할을 확인했어요.'};
    messages.push(user,assistant);
    return route.fulfill({json:{user,assistant}});
  }});
  t.after(()=>gate.resolve());
  await button(page,'답변하기').click();
  await page.getByLabel('피드백 질문에 답변').fill('개발을 맡았어요.');
  const first=page.locator('.feedback-point').first();
  const start=(await first.boundingBox()).y;
  await button(page,'답변 보내기').click();
  await page.getByText(/답변을 작성하고/).waitFor();
  assert.equal((await first.boundingBox()).y,start);
  gate.resolve();
  const reply=page.getByText('역할을 확인했어요.');
  await reply.waitFor();
  assert.equal((await first.boundingBox()).y,start);
  await button(page,'새 답변 보기').click();
  const panel=await page.locator('.chat-messages').boundingBox();
  assert.ok((await reply.boundingBox()).y<panel.y+panel.height);
});

test('피드백으로 문장을 줄였을 때도 반영됨으로 접고 원문으로 되돌리면 다시 검토할 수 있다',async t=>{
  const body='직접 문제를 해결했습니다.';
  const point={...feedbackMessage.feedback.points[0],quote:body,suggestion:'문제를 해결했습니다.'};
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':[{...feedbackMessage,baseText:body,feedback:{checks:[],points:[point]}}],
  });
  await button(page,'수정안 보기').click();
  await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
  await button(page,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  assert.ok(await page.getByText('반영됨',{exact:true}).isVisible());
  await page.getByRole('button',{name:/^되돌리기 \(/}).click();
  assert.ok(await button(page,'수정안 보기').isEnabled());
});

test('최근 대화가 200개여도 새 피드백의 첫 항목까지 스크롤한다',async t=>{
  let messages=Array.from({length:200},(_,i)=>({id:i+1,role:i%2?'assistant':'user',clientId:'old'+i,kind:'chat',text:'이전 대화 '+i}));
  const page=await open(t,'/write/1/2',{
    '/questions/2/chat':async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const user={...route.request().postDataJSON(),id:201,role:'user'};
      const assistant={...feedbackMessage,id:202,feedback:{checks:[],points:Array.from({length:4},(_,i)=>
        ({...feedbackMessage.feedback.points[0],title:'표현 '+i,suggestion:'첫 문장의 의미를 좀 더 분명하게 적습니다.'}))}};
      await page.getByText('문항과 본문을 살펴보고 있어요.').waitFor();
      await frames(page);
      messages=[...messages.slice(2),user,assistant];
      return route.fulfill({json:{user,assistant}});
    },
  });
  await button(page,'피드백 받기').click();
  const first=page.getByRole('button',{name:/표현 0 · 본문에서 보기/});
  await first.waitFor();
  await frames(page);
  assert.equal(await page.getByRole('log').locator('.chat-message').count(),200);
  const scroll=await page.locator('.chat-messages').boundingBox();
  const item=await first.boundingBox();
  assert.ok(item.y>=scroll.y && item.y+item.height<=scroll.y+scroll.height);
});

test('스냅샷 응답보다 먼저 최신 글을 받으면 고른 변경을 유지하고 다시 적용해도 그 글을 지킨다',async t=>{
  let current=history;
  const writes=[];
  const pending=Promise.withResolvers();
  const page=await open(t,'/write/1/2',{
    '/questions/2/chat':[feedbackMessage],
    '/questions/2/writing':route=>route.fulfill({json:current}),
    '/versions/3/snapshots':route=>pending.resolve(route),
    '/versions/3/draft':route=>{writes.push(route.request().postDataJSON());return route.abort();},
  });
  await button(page,'수정안 보기').click();
  await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
  await button(page,'본문에 적용').click();
  await button(page,'네, 남기고 적용').click();
  const response=await pending.promise;
  const snapshot={id:7,body:'첫 글',parentIds:[],number:1,createdAt:draft.updatedAt};
  const saved={...draft,revision:2,baseSnapshotId:7};
  current={...history,versions:[{...history.versions[0],snapshots:[snapshot],draft:{...saved,revision:3,body:'다른 탭에서 바꾼 글'}}]};
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#history-panel').getByText('스냅샷 1개').waitFor();
  await response.fulfill({json:{snapshot,draft:saved}});
  await page.getByText(/수정안을 적용하지 않았어요/).waitFor();
  assert.ok(await page.getByRole('textbox',{name:'적용할 글 수정'}).isVisible());
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'다른 탭에서 바꾼 글');
  assert.deepEqual(writes,[]);
});

test('이전에 받은 AI 초안도 검토를 연 뒤 글이 그대로면 그 글을 스냅샷으로 남기고 적용한다',async t=>{
  const page=await open(t,'/write/1/2',{
    '/questions/2/chat':[{id:2,role:'assistant',kind:'draft',baseText:'',candidate:'새 본문',source:'draft:server-version-3'}],
    '/versions/3/snapshots':route=>route.fulfill({json:{
      snapshot:{id:7,body:'첫 글',parentIds:[],number:1,createdAt:draft.updatedAt},
      draft:{...draft,revision:2,baseSnapshotId:7},
    }}),
    '/versions/3/draft':route=>route.fulfill({json:{...draft,body:'새 본문',revision:3,baseSnapshotId:7}}),
  });
  await button(page,'본문에서 검토').click();
  assert.equal(await button(page,'모두 선택').count(),0);
  await button(page,'본문에 적용').click();
  const before=page.waitForRequest('**/versions/3/snapshots');
  const after=page.waitForRequest('**/versions/3/draft');
  await button(page,'네, 남기고 적용').click();
  assert.equal((await before).postDataJSON().body,'첫 글');
  assert.deepEqual((await after).postDataJSON(),{body:'새 본문',revision:2});
});

test('수정안을 검토하는 동안에도 다른 항목을 열고 반영한 뒤에는 최신 글을 기준으로 나머지 수정과 답변을 이어간다',async t=>{
  const body='문제를 발견했습니다.\n\n저장 순서를 바꿨습니다.\n\n결과를 확인했습니다.';
  const first='장애를 재현했습니다.';
  const second='저장 전에 정보를 기록했습니다.';
  const requests=[];
  const messages=[{id:2,clientId:'review',role:'assistant',kind:'chat',action:'feedback',
    source:'draft:server-version-3',baseText:body,text:'검토 결과',feedback:{checks:[],points:[
      {type:'improve',title:'발견 과정',quote:'문제를 발견했습니다.',reason:'경위를 밝혀 주세요.',suggestion:first},
      {type:'improve',title:'저장 순서',quote:'저장 순서를 바꿨습니다.',reason:'무엇이 바뀌었는지 구체적으로 써 주세요.',suggestion:second},
      {type:'ask',title:'검증',quote:'결과를 확인했습니다.',reason:'실제 확인 방법을 설명해 주세요.',question:'어떻게 확인했나요?'},
    ]}}];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const sent=route.request().postDataJSON();
      requests.push(sent);
      const user={...sent,id:3,role:'user'};
      const assistant={...user,id:4,clientId:'answer',role:'assistant',text:'답변을 확인했어요.'};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const log=page.getByRole('log');
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await button(log,'답변하기').click();
  const answer=page.getByLabel('피드백 질문에 답변');
  await answer.fill('통합 테스트로 확인했습니다.');
  await button(log,'수정안 보기').last().click();
  const active=log.locator('[aria-current=true]');
  assert.match(await active.innerText(),/저장 순서/);
  await button(log,'수정안 보기').click();
  assert.match(await active.innerText(),/발견 과정/);
  const inlineEdit=page.getByRole('textbox',{name:'적용할 글 수정'});
  await inlineEdit.waitFor();
  await inlineEdit.press(process.platform==='darwin'?'Meta+ArrowDown':'Control+End');
  await page.keyboard.insertText('!');
  assert.equal(await answer.inputValue(),'통합 테스트로 확인했습니다.');
  await button(log,'수정안 보기').click();
  await button(page,'계속 검토').click();
  await inlineEdit.press('ControlOrMeta+z');
  await button(page,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await editor.inputValue(),body.replace('문제를 발견했습니다.',first));
  assert.equal(await active.count(),0);
  const applied=log.getByRole('button',{name:/발견 과정.*반영됨/});
  assert.equal(await applied.getAttribute('aria-expanded'),'false');
  await applied.click();
  assert.ok(await log.getByText('경위를 밝혀 주세요.').isVisible());
  await applied.click();
  await button(log,'수정안 보기').click();
  await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
  await button(page,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  const latest=first+'\n\n'+second+'\n\n결과를 확인했습니다.';
  assert.equal(await editor.inputValue(),latest);
  assert.equal(await answer.inputValue(),'통합 테스트로 확인했습니다.');
  await button(log,'답변 보내기').click();
  await log.getByText('답변을 확인했어요.').waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].baseText,latest);
  assert.equal(requests[0].action,'answer');
  await editor.fill(latest+' 결과를 확인했습니다.');
  assert.equal(await button(log,'답변하기').count(),0);
  assert.ok(await log.getByText('같은 구절이 여러 곳에 있어요.').isVisible());
  await editor.fill(latest);
  assert.ok(await button(log,'답변하기').isEnabled());
});

test('긴 글 아래쪽의 피드백 구절을 누르면 선택한 문장까지 스크롤하고 인용한 구절이 사라지면 제안을 막는다',async t=>{
  const quote='마지막 문장입니다.';
  const body='같은 내용을 반복한 긴 문장입니다.\n'.repeat(60)+quote;
  const message={id:2,clientId:'feedback',role:'assistant',kind:'chat',action:'feedback',
    source:'draft:server-version-3',baseText:body,text:'문장을 간결하게 바꿔 보세요.',
    feedback:{points:[{type:'improve',title:'간결한 표현',quote,reason:'짧게',suggestion:'끝입니다.'}],checks:[]}};
  const page=await open(t,'/write/1/2',{
    '/questions/2/chat':[{...message,id:1,source:'draft:server-version-4'},message],
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body}}]},
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  const passages=page.getByRole('button',{name:/본문에서 보기/});
  assert.ok(await passages.first().isDisabled());
  assert.equal(await button(page,'수정안 보기').count(),1);
  const passage=passages.last();
  await passage.click();
  await frames(page);
  assert.ok(await editor.evaluate(el=>el.scrollTop>0&&el.scrollTop+el.clientHeight>=el.scrollHeight-2));
  assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),quote);
  await editor.fill('다른 글');
  assert.ok(await passage.isDisabled());
  assert.equal(await button(page,'수정안 보기').count(),0);
  assert.ok(await page.getByText('이전 본문 기준').isVisible());
});

test('문항에서 경험 추출 시 본문을 유지하고 같은 제목을 제외한 선택 항목만 내 경험에 저장한다', async t=>{
  const messages=[], requests=[], savedKeys=[];
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved],
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const sent=route.request().postDataJSON();
      requests.push(sent);
      const user={...sent,id:1,role:'user'};
      const assistant={...user,id:2,role:'assistant',clientId:sent.clientId+':reply',text:'경험을 정리했어요.',
        candidatesStatus:'pending',experienceCandidates:[
          {key:'1',category:'experience',title:saved.title},
          {key:'2',category:'project',title:'축제 홍보',action:'안내문을 작성했습니다.'},
        ]};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
    '/chat-messages/2/experience-candidates':route=>{
      savedKeys.push(route.request().postDataJSON().keys);
      messages[1].candidatesStatus='saved';
      return route.fulfill({json:{status:'saved',created:1,skipped:0}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await button(page,'경험 추출').click();
  const cards=page.getByRole('region',{name:'경험 후보'});
  await cards.getByText('이미 있음').waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].action,'extract');
  assert.equal(requests[0].baseText,draft.body);
  assert.equal(requests[0].source,'draft:server-version-3');
  assert.deepEqual(savedKeys,[]);
  assert.ok(!await cards.getByRole('checkbox').first().isChecked());
  await cards.getByText('상세 보기').click();
  assert.ok(await cards.getByText('안내문을 작성했습니다.').isVisible());
  await button(cards,'1개 저장').click();
  await page.getByText('내 경험에 저장했어요.').waitFor();
  assert.deepEqual(savedKeys,[['2']]);
  assert.equal(await editor.inputValue(),draft.body);
  assert.equal(await page.locator('.chat-candidate').count(),0);
});

test('문항 피드백에서 원문을 찾고 질문에 답하거나 선택한 수정만 반영한 다음 개선 여부를 재검토한다', async t=>{
  const requests=[], messages=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const sent=route.request().postDataJSON();
      requests.push(sent);
      const user={...sent,id:messages.length+1,role:'user'};
      const assistant={...user,role:'assistant',id:user.id+1,clientId:sent.clientId+':reply',text:'검토했어요.'};
      if(sent.action==='feedback')assistant.feedback={
        points:requests.length===1?[
          {type:'ask',title:'기여 범위',quote:'첫 글',reason:'개인 역할이 불명확해요.',question:'무엇을 맡았나요?',suggestion:''},
          {type:'improve',title:'표현',quote:'첫 글',reason:'의미를 명확히 해요.',suggestion:'첫 번째 글',question:''},
        ]:[{type:'keep',title:'문장',quote:sent.baseText,reason:'의미가 명확해요.'}],
        checks:requests.length===1?[]:[{title:'기여 범위',resolved:false},{title:'표현',resolved:true}],
      };
      else assistant.candidate=sent.baseText+' 수정';
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await button(page,'피드백 받기').click();
  const log=page.getByRole('log');
  await log.getByText('무엇을 맡았나요?').waitFor();
  const reason=log.getByText('개인 역할이 불명확해요.');
  assert.ok(await reason.isHidden());
  const details=button(log,'원문과 이유').first();
  await details.click();
  assert.ok(await reason.isVisible());
  assert.ok(await log.getByText('의미를 명확히 해요.').isHidden());
  await details.click();
  assert.ok(await reason.isHidden());
  assert.equal(requests[0].source,'draft:server-version-3');
  assert.equal(requests[0].baseText,'첫 글');
  assert.equal(requests[0].kind,'chat');
  await log.getByRole('button',{name:/본문에서 보기/}).first().click();
  await frames(page);
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),[0,3]);
  await button(log,'수정안 보기').click();
  await button(log,'답변하기').click();
  await page.getByLabel('피드백 질문에 답변').fill('복구를 담당했습니다.');
  await button(log,'답변 보내기').click();
  await button(log,'본문에서 검토').waitFor();
  assert.equal(requests[1].action,'answer');
  assert.match(requests[1].text,/무엇을 맡았나요[?][\s\S]*복구를 담당했습니다/);
  assert.ok(await log.getByText('본문에서 검토 중').isVisible());
  await page.getByRole('textbox',{name:'적용할 글 수정'}).waitFor();
  await button(page,'본문에 적용').click();
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await editor.inputValue(),'첫 번째 글');
  assert.equal(await button(log,'수정안 보기').count(),0);
  assert.equal(await button(log,'본문에서 검토').count(),0);
  assert.ok(await log.getByText('반영됨').isVisible());
  await button(page,'다시 피드백 받기').click();
  await log.getByText('이전 2개 중 1개 개선').waitFor();
  assert.equal(requests[2].baseText,'첫 번째 글');
  const proof=page.waitForResponse(r=>r.url().endsWith('/questions/2/chat')&&r.request().method()==='POST');
  await button(page,'맞춤법 검사').click();
  await proof;
  assert.deepEqual(requests.map(r=>r.action),['feedback','answer','feedback','proofread']);
  assert.equal(await editor.inputValue(),'첫 번째 글');
  await page.setViewportSize({width:360,height:740});
  await button(page,'AI 채팅').click();
  assert.ok(await page.locator('#chat-panel').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.ok(await button(page,'다시 피드백 받기').isVisible());
});

test('긴 AI 초안은 본문에 안내 없이 들어가고 스크롤 막대 없이 끝까지 읽고 되돌릴 수 있다',async t=>{
  const candidate='경험을 바탕으로 문제를 해결했습니다.\n'.repeat(50)+'마지막 문장';
  const messages=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/experiences':[saved],
    '/applications/1/experience-plan':experiencePlan(writing,[saved.clientId],false),
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const user={...route.request().postDataJSON(),id:1,role:'user'};
      const assistant={id:2,clientId:'reply',role:'assistant',kind:'draft',source:user.source,
        text:'초안을 작성했어요.',candidate,usedExperiences:[{id:saved.clientId,title:saved.title}]};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  await button(page.locator('.planned-experiences'),'초안 만들기').click();
  const panel=page.locator('.writing-panel');
  const editor=panel.getByLabel('자소서 본문',{exact:true});
  await page.getByRole('log').getByText('사용한 경험 1개').waitFor();
  assert.equal(await editor.inputValue(),candidate);
  assert.equal(await panel.getByText(/AI 초안을 넣었어요|사용한 경험/).count(),0);
  assert.ok(await page.getByRole('log').getByText('사용한 경험 1개').isVisible());
  await panel.locator('.question-heading').getByText('저장됨',{exact:true}).waitFor();
  assert.ok(await panel.locator('.writing-foot').isHidden());
  assert.equal(await editor.evaluate(el=>getComputedStyle(el).scrollbarWidth),'none');
  await editor.hover();
  await page.mouse.wheel(0,4000);
  await page.waitForFunction(()=>{const el=document.querySelector('.body-editor');return el.scrollTop>0&&el.scrollTop+el.clientHeight>=el.scrollHeight-1;});
  await panel.getByRole('button',{name:/^되돌리기/}).click();
  assert.equal(await editor.inputValue(),'');
  await panel.getByRole('button',{name:/^다시 실행/}).click();
  assert.equal(await editor.inputValue(),candidate);
});

test('빈 문항에서 선택한 경험을 빼도 실행 취소가 이전 본문을 복원해 자동 저장하지 않는다',async t=>{
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/experiences':[saved],
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  const cleared=page.waitForResponse('**/versions/3/draft');
  await editor.fill('');
  await cleared;
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await button(picker,saved.title).click();
  await button(picker,saved.title+' 빼기').click();
  const focused=await picker.evaluate(node=>node.contains(document.activeElement));
  await page.keyboard.press('Control+z');
  await frames(page);
  assert.ok(await picker.isVisible());
  assert.ok(focused);
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('Meta+z');
  await frames(page);
  assert.ok(await picker.isVisible());
  assert.deepEqual(writes,['']);

  await button(picker,'취소').click();
  const restored=page.waitForResponse('**/versions/3/draft');
  await page.keyboard.press('Control+z');
  await restored;
  assert.equal(await editor.inputValue(),'첫 글');
  assert.deepEqual(writes,['','첫 글']);
});

test('빈 문항의 경험 선택 창이 열린 동안 초점이 빠져도 본문 다시 실행을 막는다',async t=>{
  const empty={...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]};
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':empty,'/experiences':[saved],
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  const savedRequest=page.waitForResponse('**/versions/3/draft');
  await editor.fill('되살릴 글');
  await savedRequest;
  const cleared=page.waitForResponse('**/versions/3/draft');
  await page.keyboard.press('Control+z');
  await cleared;
  assert.equal(await editor.inputValue(),'');
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await picker.waitFor();
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Meta+Shift+z');
  await frames(page);
  assert.ok(await picker.isVisible());
  await button(picker,'취소').click();
  await page.keyboard.press('Control+y');
  await frames(page);
  assert.equal(await editor.inputValue(),'되살릴 글');
});

test('경험 상세는 선택과 따로 열고 검색으로 숨겨진 선택도 해제할 수 있다',async t=>{
  const page=await open(t,'/write/1/2',{'/experiences':[saved,
    {...received,clientId:'festival',organization:'대학 축제 기획단',result:'대기 시간을 5분으로 줄였습니다.'}]});
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  const preview=button(picker,'축제 대기 시간 단축 상세 보기');
  await preview.click();
  assert.ok(await picker.getByText('대기 시간을 5분으로 줄였습니다.').isVisible());
  assert.ok(await button(picker,'초안 만들기').isDisabled());
  await button(picker,saved.title).click();
  await picker.getByLabel('경험 검색').fill('축제');
  await page.setViewportSize({width:360,height:720});
  const search = picker.getByLabel('경험 검색');
  const top = (await search.boundingBox()).y;
  await search.fill('일치하는 경험 없음');
  assert.equal((await search.boundingBox()).y,top);
  await search.fill('축제');
  await preview.click();
  assert.ok(await picker.getByText('대기 시간을 5분으로 줄였습니다.').isVisible());
  assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth));
  await button(picker,saved.title+' 빼기').click();
  assert.ok(await search.evaluate(node=>node===document.activeElement));
  assert.ok(await button(picker,'초안 만들기').isDisabled());
});

test('빈 문항의 전체 경험 목록에서도 가져오기를 다녀오면 검색과 선택을 유지한다',async t=>{
  const empty={...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]};
  const page=await open(t,'/write/1/2',{'/questions/2/writing':empty,'/experiences':[saved],'/experience-inbox':[]});
  await button(page,'경험으로 초안 받기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await picker.getByLabel('경험 검색').fill('동아리');
  await button(picker,saved.title).click();
  await button(picker,'경험 가져오기').click();
  const guide=page.getByRole('dialog',{name:'내 AI 연결'});
  await guide.waitFor();
  assert.equal(await page.getByRole('dialog').count(),1);
  await button(guide,'나중에').click();
  assert.equal(await picker.getByLabel('경험 검색').inputValue(),'동아리');
  assert.equal(await button(picker,saved.title).getAttribute('aria-pressed'),'true');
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
  const row=button(page,saved.title);
  await row.click();
  await button(page,'경험 가져오기').click();
  await button(page,'받은 경험 1개 보기').click();
  await button(page,'선택한 1개 저장').click();
  await button(page,received.title).waitFor();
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

async function openConnection(t,resource='https://ja.example/mcp'){
  const page=await open(t,'/applications',{'/experiences':[saved]});
  await page.route('**/.well-known/**',route=>route.fulfill({json:{resource}}));
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  await button(page,'연결된 AI').click();
  await button(page,'내 AI 연결').click();
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  await dialog.getByText('어떤 AI를 쓰고 있나요?').waitFor();
  // 외부 계정 화면을 열지 않고 실제 링크와 안내 전환을 확인한다.
  await dialog.evaluate(el=>el.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()}));
  return {page,dialog};
}

for(const name of ['ChatGPT','Claude']){
  test('AI별 웹과 데스크톱 안내를 바꾸면 해당 메뉴와 입력 단계가 함께 바뀐다 · '+name,async t=>{
    const {page,dialog}=await openConnection(t);
    const gpt=name==='ChatGPT';
    await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copied=text}});
    const link=dialog.getByRole('link',{name:new RegExp(name+' 연결하기')});
    const url=new URL(await link.getAttribute('href'));
    if(gpt)assert.equal(url.href,'https://chatgpt.com/plugins');
    else assert.equal(url.searchParams.get('connectorUrl'),'https://ja.example/mcp');
    await link.click();
    const art=dialog.getByRole('img',{name:/설정 예시/});
    const next=button(dialog,'다음 단계');
    const expectScene=async text=>{
      await frames(page);
      assert.ok((await art.textContent()).includes(text),text);
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    await expectScene(gpt?'사용자 지정 MCP 서버 추가':'https://ja.example/mcp');
    if(gpt)assert.ok(await art.locator('.mock-toolbar .lucide-plus').isVisible());
    assert.equal(await page.evaluate(()=>window.copied),gpt?'https://ja.example/mcp':undefined);
    await next.click();
    await expectScene(gpt?'서버 URL':'Automatic registration (DCR)');
    if(gpt){
      await next.click();
      await expectScene('플러그인으로 생성');
      await next.click();
      await expectScene('허용할 작업');
      await expectScene('돌아갈 주소');
    }
    await button(dialog,'이전 단계').click();
    if(!gpt){
      await button(dialog,'직접 입력하기').click();
      await expectScene('Add custom connector');
    }
    await page.setViewportSize({width:1024,height:720});
    await button(dialog,'데스크톱 앱').click();
    await expectScene(gpt?'설정':'Plugins');
    if(gpt){
      await next.click();
      await expectScene('통합');
      await next.click();
      await expectScene('사용자 지정 MCP 서버 추가');
      assert.ok(await art.locator('.mock-toolbar .lucide-chevron-down').isVisible());
    }
    await page.setViewportSize({width:360,height:720});
    await next.click();
    await expectScene('https://ja.example/mcp');
    await next.click();
    await expectScene(gpt?'플러그인으로 생성':'Automatic registration (DCR)');
    await next.click();
    await expectScene('허용할 작업');
    await expectScene('돌아갈 주소');
    const {workScopes,defaultScopes}=await import('../src/mcp-api.js');
    const rows=art.locator('.permission-options span');
    assert.deepEqual(await rows.allTextContents(),Object.values(workScopes).map(([label])=>label));
    assert.deepEqual(await rows.filter({has:page.locator('.lucide-check')}).allTextContents(),
      defaultScopes(Object.keys(workScopes)).map(scope=>workScopes[scope][0]));
    assert.ok(await art.evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft)>0));
    assert.equal(await dialog.getByText('연결 완료',{exact:true}).count(),0);
    await button(dialog,'웹').click();
    await expectScene(gpt?'사용자 지정 MCP 서버 추가':'Continue');
    await button(dialog,'이전').click();
    await button(dialog,'데스크톱 앱').click();
    assert.equal(await dialog.locator('a[href]').count(),0);
    await dialog.getByRole('button',{name:new RegExp(name+' 연결 안내')}).click();
    await expectScene(gpt?'설정':'Plugins');
    await page.evaluate(()=>{window.copied=undefined});
    await dialog.getByRole('link',{name:'웹에서 열기'}).click();
    await expectScene(gpt?'사용자 지정 MCP 서버 추가':'Continue');
    assert.equal(await button(dialog,'웹').getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>window.copied),gpt?'https://ja.example/mcp':undefined);
  });
}

test('연결 안내에서 휴대폰을 가로로 돌려 다음 단계로 가도 새 메뉴 예시가 보인다',async t=>{
  const {page,dialog}=await openConnection(t);
  await page.setViewportSize({width:740,height:360});
  await button(dialog,'데스크톱 앱').click();
  await dialog.getByRole('button',{name:/ChatGPT 연결 안내/}).click();
  for(let i=0;i<5;i++){
    await button(dialog,'다음 단계').click();
    await frames(page);
    const target=await dialog.locator('.guide-highlight').boundingBox(),area=await dialog.boundingBox();
    assert.ok(target.y>=area.y && target.y+target.height<=area.y+area.height);
    const help=await dialog.locator('.setup-step p').boundingBox();
    assert.ok(help.y>=area.y && help.y+help.height<=area.y+area.height);
  }
});

test('작은 가로·세로 화면에서 권한 예시와 하단 이동 버튼이 스크롤 없이 함께 보인다',async t=>{
  const {page,dialog}=await openConnection(t);
  await page.setViewportSize({width:568,height:320});
  await dialog.getByRole('link',{name:/ChatGPT 연결하기/}).click();
  for(let i=0;i<3;i++)await button(dialog,'다음 단계').click();
  await frames(page);
  for(const [width,height] of [[568,320],[375,667]]){
    await page.setViewportSize({width,height});
    const box=await dialog.boundingBox();
    for(const target of [dialog.locator('.guide-highlight'),button(dialog,'이전 단계'),button(dialog,'첫 요청 준비하기')]){
      const rect=await target.boundingBox();
      assert.ok(rect.y>=box.y && rect.y+rect.height<=box.y+box.height,width+'×'+height);
    }
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight));
  }
  await button(dialog,'이전 단계').click();
  await button(dialog,'이전 단계').click();
  assert.ok(await dialog.getByLabel('MCP 서버 주소').isVisible());
});

test('Claude 수동 안내에서 추가 화면 링크를 다시 열면 자동 입력 주소 확인으로 돌아간다',async t=>{
  const {dialog}=await openConnection(t);
  await dialog.getByRole('link',{name:/Claude 연결하기/}).click();
  await button(dialog,'직접 입력하기').click();
  await button(dialog,'다음 단계').click();
  await dialog.getByRole('link',{name:'추가 화면 열기'}).click();
  assert.ok(await dialog.getByRole('heading',{name:'자동 입력된 주소 확인하기'}).isVisible());
});

for(const manual of [false,true]){
  test('연결 안내에서 '+(manual?'직접 입력하기':'첫 단계로 돌아가기')+' 후에도 초점이 남고 Esc로 닫힌다',async t=>{
    const {page,dialog}=await openConnection(t);
    await dialog.getByRole('link',{name:/Claude 연결하기/}).click();
    const next=button(dialog,'다음 단계');
    if(!manual)await next.click();
    await button(dialog,manual?'직접 입력하기':'이전 단계').press('Enter');
    const focused=await next.evaluate(el=>el===document.activeElement);
    await page.keyboard.press('Escape');
    await frames(page);
    assert.equal(await dialog.isVisible(),false);
    assert.equal(focused,true);
  });
}

test('ChatGPT 주소 자동 복사 실패 시 직접 선택하고 복사를 재시도할 수 있다',async t=>{
  const {page,dialog}=await openConnection(t);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied')}});
  await dialog.getByRole('link',{name:/ChatGPT 연결하기/}).click();
  await dialog.getByText(/자동 복사를 못 했어요/).waitFor();
  const address=dialog.getByLabel('MCP 서버 주소');
  await address.focus();
  assert.equal(await address.evaluate(el=>el.value.substring(el.selectionStart,el.selectionEnd)),'https://ja.example/mcp');
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copied=text}});
  await button(dialog,'서버 주소 복사').click();
  await dialog.getByText('서버 주소를 복사했어요.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),'https://ja.example/mcp');
  assert.equal(await dialog.getByText(/자동 복사를 못 했어요/).count(),0);
});

test('서버 주소 복사 성공 뒤 실패하면 마지막 결과만 표시하고 웹에서 다시 열면 오류를 지운다',async t=>{
  const {page,dialog}=await openConnection(t);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{}});
  await dialog.getByRole('link',{name:/ChatGPT 연결하기/}).click();
  await dialog.getByText('서버 주소를 복사했어요.').waitFor();
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied')}});
  await button(dialog,'서버 주소 복사').click();
  await dialog.getByText(/직접 선택해 복사하세요/).waitFor();
  assert.equal(await dialog.getByText(/복사했어요/).count(),0);
  await button(dialog,'데스크톱 앱').click();
  assert.equal(await dialog.getByText(/직접 선택해 복사하세요/).count(),0);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{}});
  await dialog.getByRole('link',{name:'웹에서 열기'}).click();
  await dialog.getByText('서버 주소를 복사했어요.').waitFor();
  assert.equal(await dialog.getByText(/직접 선택해 복사하세요/).count(),0);
});

test('비공개 주소에서는 두 서비스의 연결 안내에 외부 링크나 복사할 주소를 노출하지 않는다',async t=>{
  const {dialog}=await openConnection(t,'https://192.168.0.10/mcp');
  for(const name of ['Claude','ChatGPT']){
    await dialog.getByRole('button',{name:new RegExp(name+' 연결 안내')}).click();
    await dialog.getByText(/공개 HTTPS 주소/).first().waitFor();
    assert.equal(await dialog.locator('a[href],input').count(),0);
    assert.doesNotMatch(await dialog.textContent(),/자동 입력된 주소/);
    assert.doesNotMatch(await dialog.textContent(),/192\.168/);
    await button(dialog,'이전').click();
  }
});

test('연결한 AI는 처음 연결 안내를 생략하고 앱마다 허용한 작업만 보여 준다',async t=>{
  const page=await open(t,'/applications',{'/experience-inbox':[], '/mcp/connections':[
    {clientId:'a',name:'Claude',scopes:['experiences.import','schedule.add']},
    {clientId:'b',name:'ChatGPT',scopes:['postings.add']},
  ]});
  const group=page.getByRole('group',{name:'연결한 AI'});
  const rows=group.getByRole('button');
  await rows.last().waitFor();
  assert.equal(await page.getByText('내 AI로 취업 준비하기').count(),0);
  assert.deepEqual(await rows.allInnerTexts(),['Claude','ChatGPT']);
  assert.equal(await page.getByText(/연결하기/).count(),0);
  const [a,b]=await rows.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect()));
  assert.ok(b.left>a.right && b.top===a.top);
  await rows.last().click();
  assert.deepEqual(await page.getByRole('group',{name:'요청할 작업'}).getByRole('button').allTextContents(),['공고 등록']);
  assert.equal(await page.getByRole('group',{name:'추가 권한 필요'}).getByRole('listitem').count(),7);
  await button(page,'이전').click();
  await page.setViewportSize({width:375,height:667});
  await rows.first().click();
  const check=button(page,'받은 경험 확인');
  await check.waitFor();
  assert.equal(await page.getByRole('complementary',{name:'내 AI 활용 예시'}).count(),0);
  assert.ok(await check.evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight));
  await page.evaluate(()=>{navigator.clipboard.writeText=async value=>{window.copied=value;};});
  await button(page,'요청 문구 복사').click();
  await button(page,'전체 보기').click();
  const prompt=page.getByRole('dialog').locator('.request p');
  assert.equal(await prompt.textContent(),await page.evaluate(()=>window.copied));
  assert.ok(await prompt.evaluate(node=>node.scrollHeight<=node.clientHeight));
  await button(page,'접기').click();
  await button(page,'이전').click();
  await group.waitFor();
});

test('연결 도움말은 기본 권한만 있어도 모든 MCP 작업을 안내하고 실제 요청은 허용한 작업만 보여 준다',async t=>{
  const page=await open(t,'/applications',{'/experience-inbox':[], '/mcp/connections':[
    {clientId:'a',name:'Claude',scopes:['experiences.import','schedule.add','postings.add']},
    {clientId:'b',name:'ChatGPT',scopes:['experiences.import','schedule.add','postings.add']},
  ]});
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  const help=button(dialog,'AI 연결 도움말');
  const {workScopes}=await import('../src/mcp-api.js');
  for(const width of [1280,660,375,320]){
    await page.setViewportSize({width,height:640});
    await help.waitFor();
    const box=await help.boundingBox(), close=await button(dialog,'닫기').boundingBox();
    assert.ok(box.x+box.width<=close.x);
    await help.press('Enter');
    const heading=dialog.getByRole('heading',{name:'내 AI로 할 수 있는 일'});
    await heading.waitFor();
    assert.ok(await heading.evaluate(el=>el===document.activeElement));
    assert.equal(await page.getByRole('dialog').count(),1);
    const labels=await dialog.getByRole('listitem').locator('strong').allTextContents();
    assert.deepEqual(labels.sort(),Object.values(workScopes).map(([label])=>label).sort());
    assert.match(await dialog.innerText(),/스냅샷/);
    assert.match(await dialog.innerText(),/허용한 작업만/);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok(await dialog.evaluate(el=>el.scrollHeight<=el.clientHeight));
    await page.keyboard.press('Tab');
    assert.ok(await button(dialog,'이전').evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Enter');
    await dialog.getByRole('group',{name:'연결한 AI'}).waitFor();
  }
  await dialog.getByRole('button',{name:/^Claude로/}).click();
  assert.deepEqual(await dialog.getByRole('group',{name:'요청할 작업'}).getByRole('button').allTextContents(),
    ['경험 가져오기','일정 추가','공고 등록']);
});

test('하나만 연결하면 남은 AI의 연결 안내만 열 수 있다',async t=>{
  const page=await open(t,'/applications',{'/experience-inbox':[], '/mcp/connections':[
    {clientId:'a',name:'Claude',scopes:['schedule.add']},
  ]});
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  await button(dialog,'AI 연결 도움말').click();
  assert.equal(await dialog.getByRole('listitem').count(),8);
  await button(dialog,'이전').click();
  await button(dialog,'ChatGPT 연결하기').click();
  await dialog.getByRole('link',{name:/ChatGPT 연결하기/}).waitFor();
  assert.equal(await dialog.getByText(/Claude 연결/).count(),0);
  await button(dialog,'데스크톱 앱').click();
  await dialog.getByRole('button',{name:/ChatGPT 연결 안내/}).waitFor();
  await button(dialog,'이전').click();
  await button(dialog,'Claude로 일정 추가').click();
  await dialog.getByRole('group',{name:'요청할 작업'}).waitFor();
});

test('제출본 변경으로 조회도 허용되면 여덟 작업을 모두 요청할 수 있고 추가 권한을 안내하지 않는다',async t=>{
  const {workScopes}=await import('../src/mcp-api.js');
  const scopes=Object.keys(workScopes).filter(scope=>scope!=='submissions.read');
  const page=await open(t,'/applications',{'/experience-inbox':[], '/mcp/connections':[
    {clientId:'a',name:'ChatGPT',scopes,scopeSets:[scopes]},
  ]});
  const dialog=page.getByRole('dialog',{name:'내 AI 연결'});
  await dialog.getByRole('button',{name:/^ChatGPT로/}).click();
  const options=dialog.getByRole('group',{name:'요청할 작업'});
  assert.equal(await options.getByRole('button').count(),8);
  await button(options,'제출본 조회').click();
  assert.match(await dialog.locator('.request').innerText(),/문항별로 보여/);
  assert.equal(await dialog.locator('.missing-scopes, .scope-guide').count(),0);
});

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
      return route.fulfill({json:question,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+template.version+'"'}});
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

test('작성 화면에서 보조 동작은 더보기에 두고 문항과 저장 상태는 바로 보여 준다',async t=>{
  const page=await open(t,'/write/1/2',{'/me/essay-template':{version:0,questions:[]}});
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.waitFor();
  const more=button(page,'작성 메뉴');
  assert.ok(await more.isVisible());
  assert.equal(await page.getByText('내 공통 자소서',{exact:true}).count(),0);
  await more.click();
  const menu=page.getByRole('menu');
  for(const name of ['내 공통 자소서','제출 서류','면접 연습','합쳐서 새 버전 만들기']) {
    assert.ok(await menu.getByRole('menuitem',{name,exact:true}).isVisible());
  }
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate(el=>document.activeElement===el));
  await page.setViewportSize({width:390,height:844});
  assert.ok((await editor.boundingBox()).y<260);
  assert.ok(await page.locator('.question-heading').getByText('저장됨',{exact:true}).isVisible());
  assert.equal(await page.locator('.writing-foot').getByRole('status').count(),0);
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
  const edit=button(tabs,'문항 추가');
  await edit.waitFor();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:720});
    await frames(page);
    const selected=await button(tabs,'Q29').boundingBox();
    assert.ok(selected.x>=(await tabs.boundingBox()).x && selected.x+selected.width<=(await edit.boundingBox()).x);
  }
  await edit.click();
  assert.equal(await button(tabs,'Q30').getAttribute('aria-current'),'page');
  assert.ok(await page.getByLabel('문항 내용').evaluate(node=>document.activeElement===node));
  await button(page,'취소').click();
  assert.equal(await button(tabs,'Q29').getAttribute('aria-current'),'page');
});

test('작성 화면의 프로필은 패널을 접어도 개인 설정으로 연결되고 작성 중인 글을 유지한다',async t=>{
  const page=await open(t,'/write/1/2',{'/me/settings':{version:1}});
  const account=button(page.locator('#history-panel'),'테스트 계정 설정');
  const editor=page.getByLabel('자소서 본문',{exact:true});
  await editor.waitFor();
  assert.ok((await account.boundingBox()).y>700);
  for(const toggle of ['왼쪽 패널 접기','왼쪽 패널 펼치기']){
    await button(page,toggle).click();
    await account.click();
    const settings=page.getByRole('dialog',{name:'개인 설정'});
    await settings.getByText(session.user.email,{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await editor.inputValue(),'첫 글');
  }
});

for(const common of [false,true]){
  test((common?'공통':'회사')+' 자소서 문항 탭에서 바로 수정하고 새 문항을 추가하면 그 문항으로 이동한다',async t=>{
    const path=common?'/me/essay-template':'/applications/1';
    const entry=common?'/essay-template':'/write/1/2';
    const key=common?'version':'questionSetVersion';
    const data={...writing,version:11,[key]:4};
    const writes=[];
    const save=route=>{
      const updating=route.request().method()==='PUT';
      const body=route.request().postDataJSON();
      writes.push([route.request().method(),route.request().headers()['if-match'],body]);
      const saved={id:updating?2:8,...body};
      data.questions=updating?[saved]:[...data.questions,saved];
      return route.fulfill({json:saved,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+(++data[key])+'"'}});
    };
    const page=await open(t,entry,{
      [path]:route=>route.fulfill({json:data}),
      [path+'/questions/2']:save,[path+'/questions']:save,
      '/questions/8/writing':{...history,questionId:8,activeVersionId:9,versions:[{...history.versions[0],id:9,draft:{...draft,body:''}}]},
    });
    if(common)await page.setViewportSize({width:390,height:844});
    const tabs=page.getByRole('navigation',{name:'자소서 문항'});
    const prompt=page.getByLabel('문항 내용',{exact:true});
    const limit=page.getByLabel('글자 수 제한',{exact:true});
    await button(page,'문항 수정').click();
    assert.equal(await prompt.inputValue(),'지원 동기');
    await prompt.fill('함께 일한 경험');
    await limit.fill('600');
    await button(page,'변경 저장').click();
    await page.locator('.question-heading').getByText('3 / 600자').waitFor();
    assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 글');
    await button(tabs,'문항 추가').click();
    assert.equal(await button(tabs,'Q2').getAttribute('aria-current'),'page');
    assert.equal(new URL(page.url()).pathname,entry);
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.equal(await prompt.inputValue(),'');
    await prompt.fill('새 문항');
    assert.ok(await page.locator('.writing-panel').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await button(page,'추가하고 쓰기').click();
    await page.waitForURL(url+'/write/'+(common?'essay-template':'1')+'/8');
    await page.getByRole('heading',{name:'새 문항'}).waitFor();
    assert.equal(await button(tabs,'Q2').getAttribute('aria-current'),'page');
    assert.deepEqual(writes,[['PUT','"4"',{prompt:'함께 일한 경험',limit:600}],['POST','"5"',{prompt:'새 문항',limit:null}]]);
    await button(tabs,'Q1').click();
    await page.getByRole('heading',{name:'함께 일한 경험'}).waitFor();
    assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 글');
  });
}

test('새 문항 탭을 잠시 떠나도 입력이 남고 취소하면 원래 문항을 계속 쓴다',async t=>{
  const page=await open(t,'/write/1/2',{
    '/applications/1':{...writing,questions:[...writing.questions,{id:5,prompt:'입사 후 포부'}],questionSetVersion:7},
    '/questions/5/writing':{...history,questionId:5},
  });
  const tabs=page.getByRole('navigation',{name:'자소서 문항'});
  await button(tabs,'문항 추가').click();
  const prompt=page.getByLabel('문항 내용',{exact:true});
  const limit=page.getByLabel('글자 수 제한',{exact:true});
  await prompt.fill('함께하고 싶은 일');
  await limit.fill('700');
  await button(tabs,'Q2').click();
  await page.getByRole('heading',{name:'입사 후 포부'}).waitFor();
  await button(tabs,'Q3').click();
  assert.equal(await prompt.inputValue(),'함께하고 싶은 일');
  assert.equal(await limit.inputValue(),'700');
  await page.keyboard.press('Escape');
  assert.equal(await button(tabs,'Q3').count(),0);
  assert.equal(await button(tabs,'Q2').getAttribute('aria-current'),'page');
});

test('문항이 30개면 추가만 제한하고 기존 문항의 제목은 수정할 수 있다',async t=>{
  const questions=Array.from({length:30},(_,i)=>({id:i+2,prompt:'질문 '+(i+1)}));
  const page=await open(t,'/write/1/2',{'/applications/1':{...writing,questions,questionSetVersion:30}});
  await button(page,'문항 수정').waitFor();
  assert.ok(await button(page,'문항 추가').isDisabled());
  await button(page,'문항 수정').click();
  assert.equal(await page.getByLabel('문항 내용').inputValue(),'질문 1');
});

test('문항 수정과 개인 설정에서 포커스가 빠져도 실행 취소로 본문을 바꾸지 않는다',async t=>{
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/me/settings':{version:1},
    '/versions/3/draft':route=>{
      const {body,revision}=route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({json:{...draft,body,revision:revision+1}});
    },
  });
  const editor=page.getByLabel('자소서 본문',{exact:true});
  const saved=page.waitForResponse('**/versions/3/draft');
  await editor.fill('고친 본문');
  await saved;
  for(const label of ['문항 수정','테스트 계정 설정']){
    await button(page,label).click();
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press('Meta+z');
    await page.keyboard.press('Control+z');
    assert.equal(await editor.inputValue(),'고친 본문');
    if(label==='문항 수정')await button(page,'취소').click();
    else await button(page.getByRole('dialog',{name:'개인 설정'}),'닫기').click();
  }
  assert.deepEqual(writes,['고친 본문']);
});

test('다른 탭이 문항을 추가해도 새 문항의 입력을 유지하고 최신 번호로 다시 저장한다',async t=>{
  let current={...writing,questionSetVersion:2};
  const versions=[];
  const page=await open(t,'/write/1/2',{
    '/applications/1':route=>route.fulfill({json:current}),
    '/applications/1/questions':route=>{
      versions.push(route.request().headers()['if-match']);
      if(versions.length===1) {
        current={...writing,questionSetVersion:3,questions:[...writing.questions,{id:7,prompt:'다른 탭에서 추가한 문항'}]};
        return route.fulfill({status:409,json:{error:'QUESTION_SET_CONFLICT'}});
      }
      const question={id:8,...route.request().postDataJSON()};
      current={...current,questionSetVersion:4,questions:[...current.questions,question]};
      return route.fulfill({json:question,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"4"'}});
    },
    '/questions/8/writing':{...history,questionId:8},
  });
  await button(page,'문항 추가').click();
  const prompt=page.getByLabel('문항 내용',{exact:true});
  await prompt.fill('추가하던 질문');
  await button(page,'추가하고 쓰기').click();
  await button(page,'다시 불러오기').click();
  await button(page,'Q3').waitFor();
  assert.equal(await prompt.inputValue(),'추가하던 질문');
  await button(page,'추가하고 쓰기').click();
  await page.getByRole('heading',{name:'추가하던 질문'}).waitFor();
  assert.deepEqual(versions,['"2"','"3"']);
});

test('문항 수정 중 충돌이 나면 입력을 보존하고 최신 문항만 다시 읽는다',async t=>{
  let current={...writing,questionSetVersion:2};
  const page=await open(t,'/write/1/2',{
    '/applications/1':route=>route.fulfill({json:current}),
    '/applications/1/questions/2':route=>route.fulfill({status:409,json:{error:'QUESTION_SET_CONFLICT'}}),
  });
  await button(page,'문항 수정').click();
  const prompt=page.getByLabel('문항 내용',{exact:true});
  await prompt.fill('수정하던 질문');
  current={...writing,questionSetVersion:3,questions:[{id:2,prompt:'다른 탭의 질문'}]};
  await button(page,'변경 저장').click();
  await button(page,'다시 불러오기').waitFor();
  assert.equal(await prompt.inputValue(),'수정하던 질문');
  await button(page,'다시 불러오기').click();
  await page.getByRole('heading',{name:'다른 탭의 질문'}).waitFor();
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).inputValue(),'첫 글');
});

test('사본 보호 · 같은 버전에서 B가 저장해도 새로고침한 A는 자신의 글을 복구한다',async t=>{
  const context=await browser.newContext();
  t.after(()=>context.close());
  let current=history;
  const responses={
    '/questions/2/writing':route=>route.fulfill({json:current}),
    '/versions/3/draft':route=>{
      const {body}=route.request().postDataJSON();
      if(body==='A의 글')return route.fulfill({status:503,json:{}});
      const saved={...draft,body,revision:2};
      current={...history,versions:[{...history.versions[0],draft:saved}]};
      return route.fulfill({json:saved});
    },
  };
  const a=await open(t,'/write/1/2',responses,url,context);
  const b=await open(t,'/write/1/2',responses,url,context);
  const body=page=>page.getByLabel('자소서 본문',{exact:true});
  await body(b).waitFor();
  await body(a).fill('A의 글');
  await a.getByText(/브라우저에 글이 남아/).waitFor();
  await body(b).fill('B의 글');
  await b.getByText('저장됨',{exact:true}).waitFor();
  await a.reload();
  await body(a).waitFor();
  assert.equal(await body(a).inputValue(),'B의 글');
  await button(a,'복구').click();
  await a.waitForFunction(()=>document.querySelector('textarea[aria-label="자소서 본문"]').value==='A의 글');
});

test('사본 보호 · 계정 번호가 재사용되어도 이전 계정의 사본을 열지 않는다',async t=>{
  const responses={'/versions/3/draft':route=>route.fulfill({status:503,json:{}})};
  const page=await open(t,'/write/1/2',responses);
  const body=page.getByLabel('자소서 본문',{exact:true});
  await body.fill('이전 계정의 내용');
  await page.getByText(/브라우저에 글이 남아/).waitFor();
  responses['/auth/refresh']={...session,user:{...session.user,accountId:'00000000-0000-4000-8000-000000000002'}};
  await page.reload();
  await body.waitFor();
  await frames(page);
  assert.equal(await button(page,'복구').count(),0);
});

test('사본 보호 · 저장 공간과 서버가 모두 실패하면 이탈 위험과 복사 방법을 알린다',async t=>{
  const page=await open(t,'/write/1/2',{'/versions/3/draft':route=>route.fulfill({status:503,json:{}})});
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')};});
  await page.getByLabel('자소서 본문',{exact:true}).fill('여기에만 있는 글');
  const alert=page.getByRole('alert').filter({hasText:'다시 시도'});
  await alert.waitFor();
  assert.match(await alert.innerText(),/사라질 수/);
  await page.evaluate(()=>{navigator.clipboard.writeText=async value=>{window.copied=value;};});
  await button(alert,'내 글 복사').click();
  await page.getByText('복사했어요',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.copied),'여기에만 있는 글');
});

test('문항 경로 보호 · 지운 문항 번호로 접근하면 다른 문항을 열지 않는다',async t=>{
  const paths=[];
  const page=await open(t,'/write/1/99',{'/questions/2/writing':r=>{paths.push(r.request().url());return r.fulfill({json:history})}});
  await page.getByText('문항을 찾을 수 없어요',{exact:true}).or(page.getByLabel('자소서 본문',{exact:true})).first().waitFor();
  assert.deepEqual(paths,[]);
  assert.equal(await page.getByLabel('자소서 본문',{exact:true}).count(),0);
  await page.getByText('지원 동기',{exact:true}).click();
  await page.getByLabel('자소서 본문',{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/write/1/2');
});

test('제출본 조회와 PDF는 지원 건 목록을 공유하고 버전 선택에서만 해당 문항 이력을 읽는다',async t=>{
  const questions=Array.from({length:30},(_,i)=>({id:i+2,prompt:'문항 '+(i+1)}));
  const submissions=questions.map((q,i)=>({questionId:q.id,position:i+1,prompt:q.prompt,
    body:'제출한 글 '+(i+1),sourceVersionId:null,sourceSnapshotId:null,label:'직접 수정',updatedAt:draft.updatedAt}));
  const reads=[];
  let lists=0;
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1':{...writing,questions},
    '/applications/1/submissions':route=>{lists++;return route.fulfill({json:submissions})},
    ...Object.fromEntries(questions.map(q=>['/questions/'+q.id+'/writing',route=>{
      reads.push(q.id);
      return q.id===3?route.fulfill({status:503,json:{}}):route.fulfill({json:{...history,questionId:q.id}});
    }])),
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await dialog.getByText('제출한 글 30',{exact:true}).waitFor();
  await button(dialog,'내보내기').click();
  await button(page,'미리보기').click();
  await page.getByRole('dialog',{name:'PDF 미리보기'}).getByText('제출한 글 1',{exact:true}).waitFor();
  await button(page,'돌아가기').click();
  await button(page,'제출본으로').click();
  await button(dialog,'제출본 수정').nth(1).click();
  await dialog.getByLabel('Q2 제출본 본문').fill('고친 글');
  assert.deepEqual(reads,[]);
  assert.equal(lists,1);
  await button(dialog,'버전 선택').click();
  await button(dialog,'다시 불러오기').waitFor();
  assert.deepEqual([...new Set(reads)],[3]);
  await dialog.getByText('제출한 글 30',{exact:true}).waitFor();
  await button(dialog,'본문 수정').click();
  assert.equal(await dialog.getByLabel('Q2 제출본 본문').inputValue(),'고친 글');
});

test('제출본 편집 중 목록이 갱신돼도 처음 본 시각으로 저장하고 충돌하면 내 입력과 최신 본문을 함께 보여 준다',async t=>{
  const initial={questionId:2,position:1,prompt:writing.questions[0].prompt,body:'처음 지정한 글',
    sourceVersionId:3,sourceSnapshotId:null,label:'작성 중 · 기본',updatedAt:'2026-12-10T01:02:03.123456Z'};
  let current=initial;
  const changes=[];
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1/submissions':route=>route.fulfill({json:[current]}),
    '/questions/2/writing':route=>route.fulfill({json:{...history,submission:current}}),
    '/questions/2/submission':route=>{
      const request=route.request();
      const tag=request.headers()['if-match'];
      changes.push([tag,request.postDataJSON()]);
      if(tag!=='"'+current.updatedAt+'"')return route.fulfill({status:409,json:{error:'SUBMISSION_CONFLICT'}});
      current={...current,body:request.postDataJSON().body,updatedAt:'2026-12-10T01:02:05Z'};
      return route.fulfill({json:current});
    },
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'제출본 수정').click();
  const edit=dialog.getByLabel('Q1 제출본 본문');
  await edit.fill('B가 입력한 글');
  current={...initial,body:'A가 먼저 저장한 글',updatedAt:'2026-12-10T01:02:04Z'};
  const refreshed=page.waitForResponse(r=>/\/(submissions|writing)$/.test(r.url()));
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await frames(page);
  await button(dialog,'수정 저장').click();
  await dialog.getByText('A가 먼저 저장한 글',{exact:true}).waitFor();
  assert.deepEqual(changes,[['"'+initial.updatedAt+'"',{body:'B가 입력한 글'}]]);
  assert.equal(await edit.inputValue(),'B가 입력한 글');
  await edit.fill('두 글을 합친 본문');
  await button(dialog,'내 글로 교체').click();
  await dialog.getByText('두 글을 합친 본문',{exact:true}).waitFor();
  assert.deepEqual(changes[1],['"2026-12-10T01:02:04Z"',{body:'두 글을 합친 본문'}]);
});

test('작성 화면에서 별로 제출본 교체를 확인하는 사이 다른 탭이 저장하면 교체를 멈추고 두 본문을 보여 준다',async t=>{
  let current={body:'처음 제출본',label:'직접 수정',sourceVersionId:3,sourceSnapshotId:null,updatedAt:draft.updatedAt};
  const tags=[];
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':route=>route.fulfill({json:{...history,submission:current}}),
    '/applications/1/submissions':route=>route.fulfill({json:[{...current,questionId:2,position:1,prompt:writing.questions[0].prompt}]}),
    '/questions/2/submission':route=>{
      tags.push(route.request().headers()['if-match']);
      return route.fulfill({status:409,json:{error:'SUBMISSION_CONFLICT'}});
    },
  });
  await button(page,'제출본 지정').click();
  const dialog=page.getByRole('dialog',{name:'제출본 교체'});
  await dialog.waitFor();
  current={...current,body:'다른 탭의 제출본',updatedAt:'2026-12-10T01:02:04Z'};
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/questions/2/writing'));
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await frames(page);
  await button(dialog,'제출본 교체').click();
  await dialog.getByText('다른 탭의 제출본',{exact:true}).waitFor();
  await dialog.getByText(draft.body,{exact:true}).waitFor();
  assert.deepEqual(tags,['"'+draft.updatedAt+'"']);
});

const weeklyTask={clientId:'series',version:3,applicationId:null,kind:'task',type:null,title:'주간리뷰',
  startDate:'2026-12-10',endDate:'2026-12-10',startTime:null,endTime:null,color:'green',note:'',
  repeat:'weekly',repeatUntil:'2026-12-17',completedDates:[],skippedDates:[]};

test('이 날짜만 수정할 때 원본 버전 충돌로 새 일정만 남지 않는다',async t=>{
  const rows=[weeklyTask], writes=[];
  const page=await open(t,'/schedule?date=2026-12-17',{'/schedule-items':route=>route.fulfill({json:rows})});
  await page.route('**/api/schedule-items/**',route=>{
    const request=route.request(), path=new URL(request.url()).pathname;
    writes.push([path,request.headers()['if-match']]);
    if (path.startsWith('/api/schedule-items/series')) return route.fulfill({status:409,json:{error:'SCHEDULE_CONFLICT'}});
    const row={...request.postDataJSON(),clientId:path.split('/').at(-1),version:1};
    rows.push(row);
    return route.fulfill({json:row});
  });
  const week=page.locator('[data-week-day="2026-12-17"]');
  await button(week,'주간리뷰').click();
  await button(page,'수정').click();
  await button(page,'이 날짜만 수정').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('제목').fill('바꾼 리뷰');
  await button(dialog,'확인').click();
  await button(dialog,'다시 불러오기').waitFor();
  assert.equal(await dialog.getByLabel('제목').inputValue(),'바꾼 리뷰');
  await page.reload();
  await button(week,'주간리뷰').waitFor();
  assert.deepEqual(await week.locator('.schedule-week-main').allTextContents(),['주간리뷰']);
  assert.deepEqual(writes,[['/api/schedule-items/series/occurrences/2026-12-17','"3"']]);
});

test('완료 표시가 저장되지 않으면 변경을 되돌리고 다시 불러오기가 조회임을 알린다',async t=>{
  const requests=[];
  const page=await open(t,'/schedule?date=2026-12-17',{
    '/schedule-items':route=>{requests.push(route.request().method());return route.fulfill({json:[weeklyTask]});},
    '/schedule-items/series':route=>{requests.push(route.request().method());return route.fulfill({status:503,json:{}});},
  });
  const check=page.locator('[data-week-day="2026-12-17"]').getByRole('checkbox',{name:'주간리뷰 완료'});
  await check.click();
  const banner=page.locator('.storage-banner[role="alert"]');
  await banner.waitFor();
  assert.equal(await check.getAttribute('aria-checked'),'false');
  assert.match(await banner.innerText(),/완료 표시.*저장하지 못했어요/);
  await button(banner,'다시 불러오기').click();
  await banner.waitFor({state:'hidden'});
  assert.deepEqual(requests,['GET','PUT','GET']);
  assert.equal(await check.getAttribute('aria-checked'),'false');
});

test('대화 삭제 보호 · 늦은 답변이 거절되면 다른 탭에서 지운 대화를 화면에서도 비운다',async t=>{
  let cleared=false;
  const page=await open(t,'/experiences?chat=1',{
    '/experiences':[saved],
    '/experience-chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:cleared?[]:[{id:1,role:'assistant',text:'지우기 전의 대화'}]});
      cleared=true;
      return route.fulfill({status:409,json:{error:'CHAT_CLEARED',message:'답을 기다리는 동안 대화를 지워서 이 답은 저장하지 않았어요.'}});
    },
  });
  const previous=page.getByText('지우기 전의 대화');
  await previous.waitFor();
  await page.getByLabel('AI에게 보낼 메시지').fill('다음 답변');
  await button(page,'보내기').click();
  await page.getByText(/대화를 지워서 이 답은/).waitFor();
  assert.equal(await previous.count(),0);
});

test('문항 재시도 · 공통 문항 일부만 저장되면 실패한 문항부터 다시 저장한다',async t=>{
  let template={version:0,questions:[]};
  const writes=[];
  const page=await open(t,'/essay-template',{
    '/me/essay-template':route=>route.fulfill({json:template}),
    '/me/essay-template/questions':route=>{
      const q={...route.request().postDataJSON(),id:template.version+2};
      writes.push([q.prompt,route.request().headers()['if-match']]);
      if(writes.length===2)return route.fulfill({status:503,json:{}});
      if(route.request().headers()['if-match']!=='"'+template.version+'"')return route.fulfill({status:409,json:{}});
      template={version:template.version+1,questions:[...template.questions,q]};
      return route.fulfill({json:q,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+template.version+'"'}});
    },
  });
  await page.getByLabel('문항 1',{exact:true}).fill('첫 질문');
  await button(page,'문항 추가').click();
  await page.getByLabel('문항 2',{exact:true}).fill('두 번째 질문');
  await button(page,'작성 시작').click();
  await page.getByText(/문항을 저장하지 못했어요/).waitFor();
  await button(page,'작성 시작').click();
  await page.getByRole('heading',{name:'첫 질문'}).or(button(page,'다시 불러오기')).first().waitFor();
  assert.deepEqual(writes,[['첫 질문','"0"'],['두 번째 질문','"1"'],['두 번째 질문','"1"']]);
  assert.equal(template.questions.length,2);
});

test('문항 재시도 · 추가 응답이 유실되면 같은 문항을 한 번 더 만들기 전에 기존 문항을 열 수 있다',async t=>{
  let current={...writing,questionSetVersion:1};
  const writes=[];
  const page=await open(t,'/write/1/2',{
    '/applications/1':route=>route.fulfill({json:current}),
    '/applications/1/questions':route=>{
      writes.push(route.request().headers()['if-match']);
      if(writes.length===1) {
        current={...writing,questionSetVersion:2,questions:[...writing.questions,{id:7,...route.request().postDataJSON()}]};
        return route.abort();
      }
      return route.fulfill({status:409,json:{error:'QUESTION_SET_CONFLICT'}});
    },
    '/questions/7/writing':{...history,questionId:7},
  });
  await button(page,'문항 추가').click();
  await page.getByLabel('문항 내용',{exact:true}).fill('새 질문');
  await button(page,'추가하고 쓰기').click();
  await page.getByText(/문항을 저장하지 못했어요/).waitFor();
  await button(page,'추가하고 쓰기').click();
  await button(page,'다시 불러오기').click();
  await button(page,'기존 문항 열기').click();
  await page.waitForURL(url+'/write/1/7');
  assert.deepEqual(writes,['"1"','"1"']);
});

test('미지정 상태에서 제출할 버전을 고르면 원본의 작성 중인 글과 미지정 조건을 보낸다',async t=>{
  const writes=[];
  let submissions=[];
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1/submissions':route=>route.fulfill({json:submissions}),
    '/questions/2/submission':route=>{
      writes.push([route.request().headers()['if-match'],route.request().postDataJSON()]);
      const submission={body:draft.body,label:'작성 중 · 기본',sourceVersionId:3,sourceSnapshotId:null,updatedAt:draft.updatedAt};
      submissions=[{...submission,questionId:2,position:1,prompt:writing.questions[0].prompt}];
      return route.fulfill({json:submission});
    },
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'제출본 지정').click();
  await button(dialog,'제출본으로 지정').click();
  await button(dialog,'제출본 수정').waitFor();
  assert.deepEqual(writes,[['"none"',{versionId:3,versionBody:draft.body}]]);
});

for (const method of ['DELETE','PUT']) {
  test('녹음 충돌 · '+(method==='DELETE'?'삭제가 거절되면 최신 녹음을 다시 보여 준다':'내 녹음을 유지하고 최신 녹음을 확인한 뒤에만 교체한다'),async t=>{
    const first='a7eff321-23cf-4ec2-b77b-b02bc8e92117';
    const second='bd33e042-ee3a-423c-8e57-5959b20d2d61';
    const third='1545ad05-50f8-435e-bc5d-ca1f60c67aad';
    const writes=[];
    const page=await open(t,'/interviews/1',{
      '/applications/1/interview':{version:1,source:'',records:[],questions:[
        {id:'q',prompt:'어떤 문제를 해결했나요?',answer:'',hasRecording:true,answerFlow:[]},
      ]},
      '/applications/1/interview/questions/q/recording':route=>{
        const request=route.request();
        if(request.method()==='GET') {
          const version=writes.length ? second : first;
          return route.fulfill({json:{version,url:'data:audio/wav;base64,#'+version,expiresAt:'2099-12-30T14:00:00Z'}});
        }
        writes.push([request.method(),request.headers()['if-match']]);
        if(writes.length===1) return route.fulfill({status:409,json:{error:'RECORDING_CONFLICT'}});
        return route.fulfill({status:204,headers:{ETag:'"'+third+'"'}});
      },
    });
    const dialog=page.getByRole('dialog');
    const remove=async()=>{
      await button(dialog,'삭제').click();
      await dialog.getByText('저장된 답변 녹음을 삭제합니다.').waitFor();
      await button(dialog,'삭제').click();
    };
    await button(page,'녹음 듣기').click();
    if(method==='DELETE') {
      await remove();
    } else {
      await page.evaluate(()=>{
        const context=new AudioContext();
        const source=context.createOscillator(), destination=context.createMediaStreamDestination();
        source.connect(destination);
        source.start();
        Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>destination.stream}});
      });
      await button(dialog,'다시 녹음').click();
      await button(dialog,'녹음 시작').click();
      await button(dialog,'녹음 끝내기').click();
      await button(dialog,'최신 녹음 확인').waitFor();
      assert.match(await dialog.locator('audio').getAttribute('src'),/^blob:/);
      await button(dialog,'최신 녹음 확인').click();
    }
    await dialog.locator('audio[src$="'+second+'"]').waitFor({state:'attached'});
    assert.match(await dialog.getByRole('alert').innerText(),/최신 녹음/);
    assert.deepEqual(writes,[[method,'"'+first+'"']]);
    if(method==='PUT') {
      await button(dialog,'내 녹음 확인').click();
      await dialog.locator('audio[src^="blob:"]').waitFor({state:'attached'});
      await button(dialog,'최신 녹음 확인').click();
      await button(dialog,'내 녹음으로 교체').click();
      await dialog.getByText('저장됨',{exact:true}).waitFor();
      assert.deepEqual(writes[1],['PUT','"'+second+'"']);
    }
    await remove();
    await button(dialog,'녹음 시작').waitFor();
    assert.deepEqual(writes.at(-1),['DELETE','"'+(method==='DELETE'?second:third)+'"']);
  });
}

for(const lost of [false,true]){
  test('문항 재시도 · 첫 공통 문항 '+(lost?'응답 유실':'성공')+' 뒤 충돌로 다시 불러와도 남은 입력을 지키고 최신 버전을 쓴다',async t=>{
    let template={version:0,questions:[]};
    const writes=[];
    const page=await open(t,'/essay-template',{
      '/me/essay-template':route=>route.fulfill({json:template}),
      '/me/essay-template/questions':route=>{
        const q={...route.request().postDataJSON(),id:template.version+2};
        writes.push([q.prompt,route.request().headers()['if-match']]);
        if(writes.length===2) {
          template={version:2,questions:[...template.questions,{id:3,prompt:'다른 창에서 저장'}]};
          return route.fulfill({status:409,json:{error:'QUESTION_SET_CONFLICT'}});
        }
        template={version:template.version+1,questions:[...template.questions,q]};
        if(lost && writes.length===1)return route.abort();
        return route.fulfill({json:q,headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"'+template.version+'"'}});
      },
    });
    await page.getByLabel('문항 1',{exact:true}).fill('첫 질문');
    await button(page,'문항 추가').click();
    const second=page.getByLabel('문항 2',{exact:true});
    await second.fill('남은 질문');
    await button(page,'작성 시작').click();
    if(lost){
      await page.getByText(/문항을 저장하지 못했어요/).waitFor();
      await button(page,'작성 시작').click();
    }
    await button(page,'다시 불러오기').click();
    await button(page,'작성 시작').click();
    await page.getByRole('heading',{name:'첫 질문'}).waitFor();
    assert.deepEqual(writes,[['첫 질문','"0"'],lost?['첫 질문','"0"']:['남은 질문','"1"'],['남은 질문','"2"']]);
  });
}

test('제출본 교체를 확인하는 동안 원본이 바뀌어도 처음 고른 글을 저장하고 PDF는 저장 응답을 즉시 쓴다',async t=>{
  let source=history, savedBody;
  const initial={questionId:2,position:1,prompt:writing.questions[0].prompt,body:'이전 제출본',
    sourceVersionId:3,sourceSnapshotId:null,label:'직접 수정',updatedAt:draft.updatedAt};
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1/submissions':route=>savedBody?route.fulfill({status:503,json:{}}):route.fulfill({json:[initial]}),
    '/questions/2/writing':route=>route.fulfill({json:source}),
    '/questions/2/submission':route=>{
      savedBody=route.request().postDataJSON().versionBody;
      return route.fulfill({json:{body:savedBody,sourceVersionId:3,sourceSnapshotId:null,
        label:'작성 중 · 기본',updatedAt:'2026-12-11T01:02:03Z'}});
    },
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'제출본 수정').click();
  await button(dialog,'버전 선택').click();
  await button(dialog,'제출본으로 지정').click();
  await button(dialog,'제출본 교체').waitFor();
  source={...history,versions:[{...history.versions[0],draft:{...draft,body:'다른 탭에서 수정한 원본',revision:2}}]};
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/questions/2/writing'));
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await frames(page);
  await button(dialog,'제출본 교체').click();
  await button(dialog,'제출본 수정').waitFor();
  assert.equal(savedBody,'첫 글');
  await button(dialog,'내보내기').click();
  await button(page,'미리보기').click();
  await page.getByRole('dialog',{name:'PDF 미리보기'}).getByText('첫 글',{exact:true}).waitFor();
});

test('사본 보호 · 브라우저 저장소 접근이 막혀도 로그인 확인과 서버 저장을 계속한다', async t=>{
  const context=await browser.newContext();
  t.after(()=>context.close());
  await context.addInitScript(()=>{
    for (const name of ['localStorage','indexedDB']) {
      Object.defineProperty(window,name,{get(){throw new DOMException('차단','SecurityError')}});
    }
  });
  const page=await open(t,'/write/1/2',{
    '/versions/3/draft':r=>r.fulfill({json:{...draft,body:r.request().postDataJSON().body,revision:2}}),
  },url,context);
  const text=page.getByLabel('자소서 본문',{exact:true});
  const sent=page.waitForResponse('**/versions/3/draft');
  await text.fill('서버에 저장할 글');
  await sent;
  await page.getByText('저장됨',{exact:true}).waitFor();
  assert.equal(await text.inputValue(),'서버에 저장할 글');
});
function reviewInterview(count=1,answer='첫 답변') {
  return {version:1,source:'',records:[],questions:Array.from({length:count},(_,i)=>({
    id:'q'+i,prompt:'예상 질문 '+(i+1),answer,answerFlow:[],
  }))};
}
const interviewPut=response=>response.request().method()==='PUT' && response.url().endsWith('/interview');

test('면접 답변 충돌 후 내 입력과 최신 내용을 비교하고 직접 버릴 때만 교체한다',async t=>{
  let view=reviewInterview();
  const requests=[];
  const responses={'/applications/1/interview':route=>{
    if(route.request().method()==='PUT') {
      const version=route.request().headers()['if-match'];
      requests.push(version);
      if(version!=='"'+view.version+'"')return route.fulfill({status:409,json:{error:'INTERVIEW_CONFLICT'}});
      view={...route.request().postDataJSON(),version:view.version+1};
    }
    return route.fulfill({json:view});
  }};
  const a=await open(t,'/interviews/1',responses);
  await a.setViewportSize({width:320,height:720});
  const input=a.locator('#interview-answer');
  await input.waitFor();
  const b=await open(t,'/interviews/1',responses);
  const saved=b.waitForResponse(interviewPut);
  await b.locator('#interview-answer').fill('다른 탭의 답변');
  await saved;
  await input.fill('이 탭에서 쓴 답변');
  await button(a,'다시 불러오기').click();
  const compare=a.getByRole('dialog',{name:'면접 준비 변경 내용 비교'});
  await compare.waitFor();
  assert.ok(await compare.evaluate(dialog=>[...dialog.querySelectorAll('button')].every(button=>{
    const box=button.getBoundingClientRect(), bounds=dialog.getBoundingClientRect();
    return box.left>=bounds.left && box.right<=bounds.right;
  })));
  assert.match(await compare.getByLabel('내 입력').inputValue(),/이 탭에서 쓴 답변/);
  assert.match(await compare.getByLabel('서버 내용').inputValue(),/다른 탭의 답변/);
  await button(compare,'내 입력 유지').click();
  assert.equal(await input.inputValue(),'이 탭에서 쓴 답변');
  await input.fill('비교 후에도 남길 답변');
  await button(a,'다시 불러오기').click();
  await compare.waitFor();
  assert.match(await compare.getByLabel('내 입력').inputValue(),/비교 후에도 남길 답변/);
  await a.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}}));
  await button(compare,'내 입력 복사').click();
  assert.match(await a.evaluate(()=>window.copied),/비교 후에도 남길 답변/);
  await button(compare,'내 입력 버리고 서버 내용 사용').click();
  assert.equal(await input.inputValue(),'다른 탭의 답변');
  const again=a.waitForResponse(interviewPut);
  await input.fill('최신 버전에서 수정');
  await again;
  assert.deepEqual(requests,['"1"','"1"','"2"']);
});

for(const [name,path] of [['일정','/schedule-items'],['지원 목록','/applications'],['공고 상세','/applications/1']]) {
  test('공고 문항 편집 중 '+name+' 재조회가 실패해도 입력과 포커스를 보존한다',async t=>{
    let fail=false;
    const page=await open(t,'/application/1?edit=questions',{
      [path]:route=>fail ? route.fulfill({status:503,json:{}})
        :route.fulfill({json:path==='/applications/1'?writing:path==='/applications'?[writing]:[]}),
    });
    const input=page.getByLabel('문항 1',{exact:true});
    await input.fill('미저장 공고 문항');
    fail=true;
    await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
    const retry=button(page,'다시 시도').first();
    await retry.waitFor({timeout:6500});
    assert.ok(await input.isVisible());
    assert.equal(await input.evaluate(node=>node===document.activeElement),true);
    fail=false;
    await retry.click();
    await retry.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),'미저장 공고 문항');
  });
}

test('면접 질문 200개에서는 추가를 막고 기존 답변을 그대로 수정할 수 있다',async t=>{
  let view=reviewInterview(200);
  const page=await open(t,'/interviews/1',{'/applications/1/interview':route=>{
    if(route.request().method()==='PUT')view={...route.request().postDataJSON(),version:view.version+1};
    return route.fulfill({json:view});
  }});
  assert.ok(await button(page,'질문 추가').isDisabled());
  await page.getByText(/질문은 .*200개까지/).waitFor();
  const saved=page.waitForResponse(interviewPut);
  await page.locator('#interview-answer').fill('기존 답변 수정');
  await saved;
  assert.equal(view.questions.length,200);
  assert.equal(view.questions[0].answer,'기존 답변 수정');
});

test('면접 답변 저장 대기 중 새로고침하면 경고하고 즉시 저장한다',async t=>{
  let view=reviewInterview();
  const writes=[];
  const page=await open(t,'/interviews/1',{'/applications/1/interview':route=>{
    if(route.request().method()==='PUT') {
      view={...route.request().postDataJSON(),version:view.version+1};
      writes.push(view.questions[0].answer);
    }
    return route.fulfill({json:view});
  }});
  const input=page.locator('#interview-answer');
  await input.click();
  await input.fill('새로고침 직전 입력');
  const pending=await page.locator('.interview-card-footer [role=status]').innerText();
  const dialogs=[];
  page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.accept();});
  await page.waitForTimeout(160);
  await page.reload();
  await input.waitFor();
  assert.deepEqual(dialogs,['beforeunload']);
  assert.deepEqual(writes,['새로고침 직전 입력']);
  assert.equal(pending,'저장 대기 중');
  assert.equal(await input.inputValue(),'새로고침 직전 입력');
  await page.reload();
  assert.equal(dialogs.length,1);
});

test('면접 답변 저장 대기 중 탭을 숨기면 700ms 전에 한 번만 전송한다',async t=>{
  let view=reviewInterview();
  const writes=[];
  const page=await open(t,'/interviews/1',{'/applications/1/interview':route=>{
    if(route.request().method()==='PUT') {
      view={...route.request().postDataJSON(),version:view.version+1};
      writes.push(view.questions[0].answer);
    }
    return route.fulfill({json:view});
  }});
  await page.locator('#interview-answer').fill('탭 전환 직전 입력');
  const saved=page.waitForResponse(interviewPut,{timeout:500});
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{value:'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  await saved;
  await page.waitForTimeout(750);
  assert.deepEqual(writes,['탭 전환 직전 입력']);
});

test('면접 저장 용량이 부족하면 남은 용량과 초과분을 알리고 입력을 줄인 뒤 저장한다',async t=>{
  let view=reviewInterview(59,'가'.repeat(12000));
  view.questions[0].answer='';
  const sizes=[];
  const page=await open(t,'/interviews/1',{'/applications/1/interview':route=>{
    if(route.request().method()==='PUT') {
      sizes.push(route.request().postDataBuffer().length);
      view={...route.request().postDataJSON(),version:view.version+1};
    }
    return route.fulfill({json:view});
  }});
  const input=page.locator('#interview-answer');
  await input.fill('한'.repeat(12000));
  await page.getByText(/2 MiB.*초과/).first().waitFor();
  assert.equal((await input.inputValue()).length,12000);
  await page.waitForTimeout(800);
  assert.deepEqual(sizes,[]);
  const saved=page.waitForResponse(interviewPut);
  await input.fill('용량을 줄인 글');
  await saved;
  await page.getByText(/면접 준비 저장 용량.*남았어요/).waitFor();
  assert.equal(sizes.length,1);
  assert.ok(sizes[0]<=2*1024*1024);
  assert.equal(view.questions[0].answer,'용량을 줄인 글');
});

test('공고 삭제를 확인한 뒤 재조회가 다시 실패해도 이전 편집란이 나타나지 않는다',async t=>{
  let status=200;
  const page=await open(t,'/application/1?edit=questions',{
    '/applications/1':route=>route.fulfill({status,json:status===200?writing:{}}),
  });
  const input=page.getByLabel('문항 1',{exact:true});
  await input.waitFor();
  status=404;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('요청한 내용을 찾을 수 없어요.').waitFor();
  status=503;
  await button(page,'다시 시도').click();
  await page.getByText('서버에 연결하지 못했어요. 다시 시도해 주세요.').waitFor();
  assert.equal(await input.count(),0);
});

test('면접 충돌 비교를 위한 조회가 실패해도 재시도만으로 내 입력을 버리지 않는다',async t=>{
  let status=200;
  const page=await open(t,'/interviews/1',{'/applications/1/interview':route=>{
    if(route.request().method()==='PUT')return route.fulfill({status:409,json:{error:'INTERVIEW_CONFLICT'}});
    return route.fulfill({status,json:status===200?reviewInterview():{}});
  }});
  const input=page.locator('#interview-answer');
  await input.fill('보존할 문장');
  status=503;
  await button(page,'다시 불러오기').click();
  const retry=button(page,'다시 시도');
  await retry.waitFor();
  status=200;
  await retry.click();
  await button(page,'다시 불러오기').waitFor();
  assert.equal(await input.inputValue(),'보존할 문장');
});

test('면접 준비가 이미 2 MiB를 넘으면 편집 전에 용량을 안내한다',async t=>{
  const page=await open(t,'/interviews/1',{'/applications/1/interview':reviewInterview(60,'가'.repeat(12000))});
  await page.locator('#interview-answer').waitFor();
  assert.ok(await page.getByText(/2 MiB.*초과/).isVisible());
});

test('지원 현황에서 연 공고 수정 창도 일정 재조회 실패 후 입력을 유지한다',async t=>{
  let fail=false;
  const page=await open(t,'/applications',{
    '/experiences':[saved],'/schedule-items':route=>route.fulfill({status:fail?503:200,json:[]}),
  });
  await button(page,'소담식품 공고 수정').click();
  const input=page.getByRole('dialog',{name:'공고 수정'}).getByPlaceholder('회사명');
  await input.fill('수정 중인 회사');
  fail=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await button(page,'다시 시도').first().waitFor({timeout:6500});
  assert.ok(await input.isVisible());
  assert.equal(await input.inputValue(),'수정 중인 회사');
});

test('공고 인사이트까지 여섯 기능을 호출해도 비율 차트와 한글 범례를 표시한다',async t=>{
  const features=['chat','draft','experience','posting','answerflow','insight'].map(name=>({name,calls:1}));
  const page=await open(t,'/admin',{'/auth/refresh':adminSession,'/admin/dashboard':{...dashboardData,features}});
  const ring=page.locator('.admin-ring');
  assert.match(await ring.evaluate(el=>getComputedStyle(el).backgroundImage),/^conic-gradient/);
  assert.match(await page.locator('.admin-share ul').innerText(),/공고 인사이트/);
  const colors=await page.locator('.admin-share li i').evaluateAll(items=>items.map(el=>el.style.backgroundColor));
  assert.equal(new Set(colors.filter(Boolean)).size,6);
});

for (const mobile of [false,true]) {
  test('면접 회사 정보에서 같은 지원 건의 공고 인사이트와 원문을 함께 본다'+(mobile?' (휴대폰)':' (PC)'),async t=>{
    const calls=[];
    const page=await open(t,'/interviews/1',{
      '/applications/1':{...writing,sourceText:'소담식품 채용 공고 원문'},
      [interviewPath]:flowView(),
      '/applications/1/insight':route=>{
        calls.push(route.request().method());
        return route.fulfill({json:{janovel:{state:'done',result:{summary:'면접 참고용 회사 조사',sources:[]}},
          mine:{version:23,updatedAt:'2026-12-19T10:00:00Z',markdown:'나의 직무 분석'}}});
      },
    });
    if(mobile){
      await page.setViewportSize({width:390,height:800});
      await page.reload();
      await button(page,'참고 자료 펼치기').click();
    }
    const materials=page.getByRole('complementary',{name:'면접 참고 자료'});
    await button(materials,'회사 정보').waitFor();
    assert.deepEqual(calls,[]);
    await button(materials,'회사 정보').click();
    await materials.getByText('면접 참고용 회사 조사').waitFor();
    await button(materials,'내 AI').click();
    await materials.getByText('나의 직무 분석').waitFor();
    await materials.getByText('소담식품 채용 공고 원문').waitFor();
    assert.equal(await materials.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await button(materials,'제출 자소서').click();
    assert.equal(await materials.getByText('나의 직무 분석').count(),0);
    assert.deepEqual(calls,['GET']);
  });
}

test('면접에서 구독 전에도 공고 원문을 읽고 내 AI 연결 안내를 열 수 있다',async t=>{
  const page=await open(t,'/interviews/1',{
    '/applications/1':{...writing,sourceText:'잠기지 않는 공고 원문'},
    [interviewPath]:flowView(),
    '/applications/1/insight':{janovel:{state:'locked'}},
  });
  const materials=page.getByRole('complementary',{name:'면접 참고 자료'});
  await button(materials,'회사 정보').click();
  await materials.getByText('구독하면 볼 수 있어요').waitFor();
  await materials.getByText('잠기지 않는 공고 원문').waitFor();
  assert.equal(await button(materials,'분석하기').count(),0);
  await button(materials,'내 AI로 인사이트 만들기').click();
  await page.getByRole('dialog',{name:'내 AI 연결'}).waitFor();
});

for(const direct of [true,false]){
  test('기기 승인 전에는 코드를 확인만 하고 승인 버튼을 눌러야 연결한다 '+(direct?'(링크)':'(직접 입력)'),async t=>{
    const approvals=[];
    const page=await open(t,direct?'/device?user_code=BCDF-GHJK':'/device',{
      '/device/approvals/BCDF-GHJK':{agent:'codex',name:'Codex'},
      '/device/approvals':route=>{
        approvals.push(route.request().postDataJSON());
        return route.fulfill({status:204});
      },
    });
    if(!direct){
      await page.getByLabel('기기 코드').fill('bcdf ghjk');
      await button(page,'코드 확인').click();
    }
    await page.getByText('BCDF-GHJK',{exact:true}).waitFor();
    assert.equal(await page.getByRole('textbox').count(),0);
    assert.deepEqual(approvals,[]);
    await button(page,'승인').click();
    await page.getByText('기기를 연결했어요',{exact:true}).waitFor();
    assert.deepEqual(approvals,[{userCode:'BCDF-GHJK'}]);
  });
}

const onlinePc={agent:'codex',name:'Codex',connectedAt:'2026-12-19T12:00:00Z',online:true};
test('온라인 기기를 선택하면 내 PC의 Codex로 맞춤법 검사를 보내고 저장한 답에도 표시한다',async t=>{
  const sent=[],messages=[];
  const page=await open(t,'/write/1/2',{
    '/device/connections':[onlinePc],
    '/questions/2/chat':route=>{
      if(route.request().method()==='GET')return route.fulfill({json:messages});
      const request=route.request().postDataJSON();
      sent.push(request);
      const user={...request,id:1,role:'user'};
      const assistant={id:2,clientId:request.clientId+'-reply',role:'assistant',responder:request.responder,text:'수정 완료'};
      messages.push(user,assistant);
      return route.fulfill({json:{user,assistant}});
    },
  });
  const ai=button(page,'JaNovel AI'),pc=button(page,'내 PC의 Codex');
  assert.equal(await ai.getAttribute('aria-pressed'),'true');
  await pc.click();
  assert.equal((await pc.boundingBox()).y,(await ai.boundingBox()).y);
  await button(page,'맞춤법 검사').click();
  await page.getByText('수정 완료',{exact:true}).waitFor();
  assert.equal(sent[0].responder,'codex');
  assert.equal(sent[0].action,'proofread');
  await page.reload();
  await page.getByText('Codex',{exact:true}).waitFor();
});

test('기기 연결을 끊으면 설정에서 Codex만 사라지고 MCP 연결은 유지된다',async t=>{
  let deleted=false;
  const page=await open(t,'/applications',{
    '/device/connections':route=>route.fulfill({json:deleted?[]:[onlinePc]}),
    '/device/connections/codex':route=>{
      deleted=route.request().method()==='DELETE';
      return route.fulfill({status:204});
    },
    '/mcp/connections':[{clientId:'chat',name:'ChatGPT',connectedAt:onlinePc.connectedAt,scopes:['experiences.import']}],
    '/experiences':[saved],
  });
  await page.getByRole('button',{name:/테스트.*계정 설정/}).click();
  const dialog=page.getByRole('dialog',{name:'개인 설정'});
  await button(dialog,'연결된 AI').click();
  const pc=dialog.locator('article').filter({hasText:'Codex (내 PC)'});
  await button(pc,'연결 끊기').click();
  await pc.waitFor({state:'hidden'});
  assert.equal(deleted,true);
  await dialog.getByText('ChatGPT',{exact:true}).first().waitFor();
});

test('채팅을 접어도 본문에서 초안을 요청할 수 있어 선택한 기기의 연결 만료를 확인한다',async t=>{
  let reads=0;
  const page=await open(t,'/write/1/2',{
    '/questions/2/writing':{...history,versions:[{...history.versions[0],draft:{...draft,body:''}}]},
    '/device/connections':route=>route.fulfill({json:[{...onlinePc,online:++reads===1,onlineForMs:1200}]}),
  });
  await button(page,'내 PC의 Codex').click();
  await button(page,'AI 채팅 접기').click();
  await button(page,'AI 채팅 펼치기').waitFor();
  await page.waitForResponse(r=>r.url().endsWith('/api/device/connections'));
  await button(page,'AI 채팅 펼치기').click();
  assert.equal(await button(page,'내 PC의 Codex').count(),0);
});

test('면접 인사이트 · 직무와 인성을 함께 준비하고 조사 결과를 회사·직무·후기로 구분해 보여 준다',async t=>{
  const {rows,responses}=roundFixture();
  rows[0].interviewType='직무·인성';
  responses[interviewPath+'/research']=route=>{
    assert.equal(route.request().method(),'GET');
    return route.fulfill({json:{status:'ready',findings:[
      {type:'company',title:'기업 발표',point:'새 유통 채널을 연다',url:'https://example.org/press'},
      {type:'role',title:'채용 인터뷰',point:'점포별 전환율을 분석한다',url:'https://example.org/job'},
      {type:'review',title:'1차 면접 후기',point:'협업 경험을 질문했다',url:'https://example.org/review'},
    ]}});
  };
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.getByText('1차 직무·인성 면접',{exact:false}).first().waitFor();
  await button(page,'면접 인사이트').click();
  const panel=page.getByRole('region',{name:'면접 인사이트 내용'});
  await panel.getByText('점포별 전환율을 분석한다').waitFor();
  assert.match(await panel.innerText(),/직무·인성[^]*새 유통 채널[^]*점포별 전환율[^]*협업 경험/);
  assert.equal(await panel.getByRole('link').count(),3);
  assert.equal(await panel.getByRole('link',{name:/채용 인터뷰/}).getAttribute('href'),'https://example.org/job');
  await page.setViewportSize({width:320,height:844});
  const tabs=page.locator('.interview-source-types');
  assert.ok(await tabs.evaluate(el=>el.scrollWidth<=el.clientWidth));
  const lines=await tabs.locator('button').evaluateAll(items=>items.map(item=>item.offsetTop));
  assert.equal(lines[0],lines[1]);
  assert.equal(lines[2],lines[3]);
  assert.ok(lines[2]>lines[0]);
});

test('면접 인사이트 · 조사 중에만 쳇바퀴가 돌고 동작 줄이기를 켜면 정지 그림을 쓴다',async t=>{
  const {responses}=roundFixture();
  let running=true;
  responses[interviewPath+'/research']=route=>route.fulfill({json:running
    ? {status:'running'} : {status:'ready',findings:[]}});
  const page=await open(t,'/interviews/1?round=r1',responses);
  await button(page,'면접 인사이트').click();
  const panel=page.getByRole('region',{name:'면접 인사이트 내용'});
  const mascot=panel.getByRole('status').locator('img[alt=""]');
  assert.match(await mascot.evaluate(async img=>{await img.decode();return img.currentSrc;}),/wheel-hamster.*#still$/);
  const still=await mascot.screenshot();
  await page.waitForTimeout(160);
  assert.ok(still.equals(await mascot.screenshot()));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForTimeout(260);
  assert.ok(!still.equals(await mascot.screenshot()));
  running=false;
  await panel.getByText('출처를 확인할 수 있는 공개 자료가 없어요.').waitFor();
  assert.equal(await mascot.count(),0);
});

test('면접 인사이트 · 등록 때 시작한 조사가 끝난 뒤 질문 생성으로 이어진다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const calls=[];
  responses[interviewPath+'/research']=route=>{
    const method=route.request().method();
    calls.push(method);
    return route.fulfill({json:method==='POST'?{count:0,running:true}:{status:'ready',findings:[
      {type:'company',title:'공식 발표',point:'새 상품 출시',url:'https://example.org/new'}]}});
  };
  responses[interviewPath+'/suggestions']=route=>{
    calls.push('questions');
    return route.fulfill({json:{questions:[]}});
  };
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'자소서 없이 예상 질문 만들기').click();
  await page.locator('.suggestion-review').waitFor();
  assert.deepEqual(calls,['POST','GET','questions']);
});

test('면접 예상 질문 · 빈 회차에서 직접 입력한 질문과 답변을 AI 화면 왕복 중 유지한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'질문 직접 추가').click();
  const prompt=page.getByPlaceholder('질문을 입력하세요');
  const answer=page.getByPlaceholder('답변을 작성해 보세요.');
  await answer.fill('직접 작성한 답변');
  await prompt.fill('직접 입력한 질문');
  const ai=button(page,'AI 예상 질문 만들기');
  assert.equal(await ai.count(),1);
  await ai.click();
  await page.getByRole('button',{name:/자소서 없이 예상 질문 만들기/}).waitFor();
  await button(page,'작성으로 돌아가기').click();
  assert.equal(await prompt.inputValue(),'직접 입력한 질문');
  assert.equal(await answer.inputValue(),'직접 작성한 답변');
  assert.equal(view.questions.length,1);
});

test('면접 예상 질문 · AI 화면에서 새로고침하면 직접 쓰던 질문과 답변을 원래 회차에 한 번 저장하고 경고한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'질문 직접 추가').click();
  await page.getByLabel('답변',{exact:true}).fill('완료한 주문만 집계했어요.');
  await page.getByPlaceholder('질문을 입력하세요').fill('무엇을 집계했나요?');
  await button(page,'AI 예상 질문 만들기').click();
  await button(page,'작성으로 돌아가기').waitFor();
  const dialogs=[],version=view.version;
  page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.accept();});
  await page.reload();
  await page.getByRole('button',{name:/면접 회차 · 2차/}).waitFor();
  assert.deepEqual(dialogs,['beforeunload']);
  assert.equal(view.version,version+1);
  assert.deepEqual(view.questions.filter(q=>q.roundId==='r2').map(q=>[q.prompt,q.answer]),
    [['무엇을 집계했나요?','완료한 주문만 집계했어요.']]);
  assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'완료한 주문만 집계했어요.');
});

test('면접 예상 질문 · AI 화면에서 기록으로 이동해도 직접 쓰던 질문과 답변은 원래 회차에 한 번만 저장한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'질문 직접 추가').click();
  await page.getByLabel('답변',{exact:true}).fill('신규 주문만 집계했습니다.');
  await page.getByPlaceholder('질문을 입력하세요').fill('전환율의 기준은?');
  await button(page,'AI 예상 질문 만들기').click();
  await button(page,'작성으로 돌아가기').waitFor();
  const saved=page.waitForResponse(interviewPut);
  await page.getByRole('link',{name:'기록',exact:true}).click();
  await saved;
  assert.deepEqual(view.questions.filter(q=>q.roundId==='r2').map(q=>[q.prompt,q.answer]),
    [['전환율의 기준은?','신규 주문만 집계했습니다.']]);
});

test('면접 예상 질문 · AI 화면에서 뒤로 가면 직접 쓴 질문이 이전 회차에 섞이지 않는다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r1',responses);
  await page.getByRole('button',{name:/면접 회차 · 1차/}).click();
  await page.getByRole('menuitemradio',{name:'2차 면접'}).click();
  await button(page,'질문 직접 추가').click();
  await page.getByPlaceholder('질문을 입력하세요').fill('두 번째 면접에서 물을 질문');
  await button(page,'AI 예상 질문 만들기').click();
  await button(page,'작성으로 돌아가기').waitFor();
  const saved=page.waitForResponse(interviewPut);
  await page.goBack();
  await saved;
  await page.getByRole('button',{name:/면접 회차 · 1차/}).waitFor();
  assert.equal(view.questions.at(-1).roundId,'r2');
  assert.equal(view.questions.at(-1).prompt,'두 번째 면접에서 물을 질문');
});

test('면접 예상 질문 · 답변만 쓴 채 AI 화면에서 다른 회차로 이동할 때 취소하면 입력을 보존한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'질문 직접 추가').click();
  await page.getByLabel('답변',{exact:true}).fill('아직 질문이 없는 답변');
  await button(page,'AI 예상 질문 만들기').click();
  page.once('dialog',prompt=>prompt.dismiss());
  await page.getByRole('button',{name:/면접 회차 · 2차/}).click();
  await page.getByRole('menuitemradio',{name:'1차 면접'}).click();
  await button(page,'작성으로 돌아가기').click();
  assert.equal(await page.getByLabel('답변',{exact:true}).inputValue(),'아직 질문이 없는 답변');
  assert.equal(view.questions.length,1);
});

test('면접 예상 질문 · 선택 중 면접 유형이 바뀌면 기존 질문 추가를 막고 서류 선택을 유지한 채 다시 생성한다',async t=>{
  const {view,responses,rows}=roundFixture();
  view.questions.pop();
  rows[1].interviewType='직무';
  responses[interviewPath+'/resume']={body:'신입 프로젝트',version:4};
  responses[interviewPath+'/suggestions']={questions:[
    {prompt:'배포 순서는 어떻게 정했나요?',source:'posting',quote:'배포',intent:'업무 경험'}]};
  const page=await open(t,'/interviews/1?round=r2',responses);
  const generate=button(page,'자소서 없이 예상 질문 만들기');
  const resume=page.getByRole('checkbox',{name:'이력서',exact:true});
  await resume.uncheck();
  await generate.click();
  await page.getByRole('checkbox',{name:'배포 순서는 어떻게 정했나요?'}).check();
  rows[1].interviewType='임원';
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('button',{name:/면접 회차 · 2차 임원 면접/}).waitFor();
  assert.equal(await button(page,'질문 1개 추가').count(),0);
  await page.getByText(/면접 유형이 바뀌었어요/).waitFor();
  assert.ok(!await resume.isChecked());
  responses[interviewPath+'/suggestions']={questions:[
    {prompt:'우리 회사에 지원한 이유는요?',source:'posting',quote:'마케팅',intent:'지원 동기'}]};
  await generate.click();
  await page.getByRole('checkbox',{name:'우리 회사에 지원한 이유는요?'}).check();
  const saved=page.waitForResponse(interviewPut);
  await button(page,'질문 1개 추가').click();
  await saved;
  assert.deepEqual(view.questions.filter(q=>q.roundId==='r2').map(q=>q.prompt),['우리 회사에 지원한 이유는요?']);
});

test('면접 예상 질문 · 웹 조사 중 면접 유형이 바뀌면 이전 요청을 취소하고 질문 생성을 멈춘다',async t=>{
  const {view,responses,rows}=roundFixture();
  view.questions.pop();
  rows[1].interviewType='인성';
  const gate=Promise.withResolvers();
  t.after(()=>gate.resolve());
  responses[interviewPath+'/research']=async route=>{
    await gate.promise;
    return route.fulfill({json:{count:1}});
  };
  let generated=false;
  responses[interviewPath+'/suggestions']=route=>{generated=true;return route.fulfill({json:{questions:[]}});};
  const page=await open(t,'/interviews/1?round=r2',responses);
  const request=page.waitForRequest(r=>r.url().includes('/interview/research?'));
  await button(page,'자소서 없이 예상 질문 만들기').click();
  const id=new URL((await request).url()).searchParams.get('requestId');
  const cancelled=page.waitForRequest(r=>r.method()==='DELETE' && r.url().endsWith('/suggestions/'+id));
  rows[1].interviewType='직무·인성';
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await cancelled;
  gate.resolve();
  await page.getByText(/면접 유형이 바뀌었어요/).waitFor();
  assert.equal(generated,false);
});

test('면접 예상 질문 · 생성 후 이력서를 교체하면 기존 인용을 새 이력서로 연결하지 않고 질문 선택은 유지한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  let resume={body:'기존 행사 20명',version:1};
  responses[interviewPath+'/resume']=route=>{
    if(route.request().method()==='PUT')resume={body:'새 행사 300명',version:2};
    return route.fulfill({json:resume});
  };
  responses[interviewPath+'/suggestions']={questions:[
    {prompt:'인원을 어떻게 정했나요?',source:'resume',quote:'기존 행사 20명',intent:'기획 기준'},
    {prompt:'어떤 지표를 보나요?',source:'posting',quote:'마케팅',intent:'지표 선정'},
  ]};
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'자소서 없이 예상 질문 만들기').click();
  const chosen=page.getByRole('checkbox',{name:'인원을 어떻게 정했나요?'});
  await chosen.check();
  const review=page.locator('.suggestion-review');
  const original=review.getByRole('button',{name:/기존 행사 20명/});
  await original.click();
  await button(page,'제출 서류 관리').click();
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await dialog.getByLabel('이력서 본문').fill('새 행사 300명');
  await button(dialog,'이력서 저장').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await original.count(),0);
  assert.match(await review.innerText(),/기존 행사 20명/);
  assert.match(await review.innerText(),/이력서.*바뀌/);
  assert.ok(await chosen.isChecked());
  assert.ok(await review.getByRole('button',{name:/마케팅/}).isEnabled());
});

test('면접 예상 질문 · 15개를 추천 순으로 보여 주고 선택한 순서와 무관하게 추천 순으로 추가한다',async t=>{
  const {view,responses}=roundFixture();
  view.questions.pop();
  const questions=Array.from({length:15},(_,i)=>({prompt:'채널 '+(i+1)+'의 효과는?',source:'posting',quote:'마케팅',intent:'기여도'}));
  responses[interviewPath+'/suggestions']={questions};
  const page=await open(t,'/interviews/1?round=r2',responses);
  await button(page,'자소서 없이 예상 질문 만들기').click();
  const review=page.locator('.suggestion-review');
  await review.waitFor();
  assert.match(await review.locator('header').innerText(),/우선순위/);
  assert.deepEqual(await review.locator('.suggestion-prompt strong').allTextContents(),questions.map(q=>q.prompt));
  await review.getByRole('checkbox').last().check();
  await review.getByRole('checkbox').first().check();
  const saved=page.waitForResponse(interviewPut);
  await button(page,'질문 2개 추가').click();
  await saved;
  assert.deepEqual(view.questions.filter(q=>q.roundId==='r2').map(q=>q.prompt),['채널 1의 효과는?','채널 15의 효과는?']);
});

test('면접 예상 질문 · 긴 제출본의 범위를 알리고 조사 후 화면에서 확인한 제출본 버전으로 요청한다',async t=>{
  const {responses}=roundFixture();
  const doc={questionId:2,position:1,prompt:'동기',body:'가'.repeat(12001),updatedAt:'2026-12-20T12:00:00Z'};
  responses['/applications/1/submissions']=[doc];
  let researched=false, sent;
  responses[interviewPath+'/research']=route=>{researched=true;return route.fulfill({json:{count:1}});};
  responses[interviewPath+'/suggestions']=route=>{
    sent=route.request().postDataJSON();
    return route.fulfill({json:{questions:[{prompt:'선택 기준은?',source:'review',quote:'지원 동기',intent:'의도',
      followUp:'다른 방법은?',url:'https://example.org/review',title:'실무 후기'}]}});
  };
  const page=await open(t,'/interviews/1?round=r1',responses);
  await button(page,'AI 예상 질문 만들기').click();
  await button(page,'예상 질문 만들기').waitFor();
  assert.match(await page.locator('.interview-suggestions').innerText(),/12,000/);
  await button(page,'예상 질문 만들기').click();
  await page.getByText('선택 기준은?').waitFor();
  assert.ok(researched);
  assert.equal(await page.locator('.suggestion-review details').count(),0);
  await button(page,'전체 선택').click();
  assert.equal(await page.getByRole('checkbox',{name:'선택 기준은?'}).isChecked(),true);
  assert.deepEqual(sent.submissionVersions,{'2':doc.updatedAt});
  assert.match(await page.locator('.suggestion-review').innerText(),/다른 방법은/);
  assert.equal(await page.locator('.suggestion-review a').getAttribute('href'),'https://example.org/review');
});

test('면접 예상 질문 · 세 서류를 동시에 반영하고 해제한 서류의 버전은 보내지 않는다',async t=>{
  const {responses}=roundFixture();
  const doc={questionId:2,position:1,prompt:'동기',body:'지원 동기',updatedAt:'2026-12-20T12:00:00Z'};
  responses['/applications/1/submissions']=[doc];
  responses[interviewPath+'/resume']={body:'기획 경험',version:4};
  responses['/applications/1/portfolio']={body:'행사 기획안 제작',fileName:'포트폴리오'.repeat(24)+'.pdf',version:3};
  const calls=[];
  responses[interviewPath+'/suggestions']=route=>{
    calls.push(route.request().postDataJSON());
    return route.fulfill({json:{questions:[{prompt:'어떻게 기획했나요?',source:'portfolio',quote:'행사 기획안',intent:'기여도'}]}});
  };
  const page=await open(t,'/interviews/1?round=r1',responses);
  await button(page,'AI 예상 질문 만들기').click();
  const panel=page.getByRole('group',{name:'질문에 반영할 서류'});
  const pick=name=>panel.getByRole('checkbox',{name,exact:true});
  await pick('포트폴리오').waitFor();
  assert.ok(await pick('자소서').isChecked());
  assert.ok(await pick('이력서').isChecked());
  assert.equal(await pick('포트폴리오').isChecked(),false);
  await page.setViewportSize({width:360,height:780});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth && document.documentElement.scrollWidth<=innerWidth));
  await pick('포트폴리오').check();
  await button(page,'예상 질문 만들기').click();
  await button(page,'돌아가기').click();
  assert.deepEqual(calls[0],{requestId:calls[0].requestId,roundId:'r1',useSubmissions:true,
    submissionVersions:{'2':doc.updatedAt},resumeVersion:4,portfolioVersion:3});
  await pick('자소서').uncheck();
  await pick('이력서').uncheck();
  await button(page,'예상 질문 만들기').click();
  await page.locator('.suggestion-rationale button').click();
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  assert.equal(await dialog.getByLabel('포트폴리오 본문').inputValue(),'행사 기획안 제작');
  await page.keyboard.press('Escape');
  await button(page,'돌아가기').click();
  assert.deepEqual(calls[1],{requestId:calls[1].requestId,roundId:'r1',useSubmissions:false,portfolioVersion:3});
  await pick('포트폴리오').uncheck();
  await button(page,'예상 질문 만들기').click();
  await page.locator('.suggestion-review').waitFor();
  assert.deepEqual(calls[2],{requestId:calls[2].requestId,roundId:'r1',useSubmissions:false});
});

test('면접 예상 질문 · 기본 이력서를 선택하면 저장한 버전을 지정하고 제출본을 갱신한다',async t=>{
  const {responses,view}=roundFixture();
  view.questions.pop();
  responses['/resume']={body:'신입 프로젝트',version:4};
  let sent;
  responses[interviewPath+'/resume']=route=>{
    if(route.request().method()==='PUT')sent=route.request().postDataJSON();
    return route.fulfill({json:sent?{version:1,body:'신입 프로젝트'}:{version:0,body:''}});
  };
  const page=await open(t,'/interviews/1?round=r2',responses);
  await page.locator('.interview-suggestions').getByText('이력서 추가하기').click();
  await button(page,'기본 이력서 사용').click();
  await button(page,'이력서 저장').click();
  const resume=page.getByRole('checkbox',{name:'이력서',exact:true});
  await resume.waitFor();
  assert.ok(await resume.isChecked());
  assert.equal(sent.defaultVersion,4);
});

test('면접 이력서 · 내 경험과 공고 상세에서 기본 파일과 지원 건 이력서를 따로 연다',async t=>{
  const responses={'/resume':{body:'기본 내용',version:2},[interviewPath+'/resume']:{body:'제출 내용',version:1}};
  const page=await open(t,'/experiences',responses);
  await button(page,'기본 이력서').click();
  const field=page.getByLabel('이력서 본문',{exact:true});
  await field.waitFor();
  assert.equal(await field.inputValue(),'기본 내용');
  await page.goto(url+'/application/1');
  await button(page,'제출 서류').click();
  await button(page.getByRole('dialog'),'이력서').click();
  await field.waitFor();
  assert.equal(await field.inputValue(),'제출 내용');
});

test('면접 이력서 · PDF에서 읽은 본문은 제어 문자와 중복된 공백을 정리하고 줄바꿈을 보존한다',async t=>{
  const page=await open(t,'/experiences');
  const sample=await browser.newPage();
  await sample.setContent('<h1>Resume</h1><p>Developed event registration platform.</p>');
  const buffer=await sample.pdf();
  await sample.close();
  await button(page,'기본 이력서').click();
  await page.getByLabel('이력서 PDF 선택').setInputFiles({name:'resume.pdf',mimeType:'application/pdf',buffer});
  const body=await page.getByLabel('이력서 본문',{exact:true}).inputValue();
  assert.match(body,/Resume\s*\nDeveloped event registration platform/);
});

test('면접 예상 질문 · 웹 조사 요청 한도에 걸려도 선택한 자료로 질문을 만들고 질문 생성 자체의 한도는 지킨다',async t=>{
  const {responses,view}=roundFixture();
  view.questions.pop();
  const limited=route=>route.fulfill({status:429,json:{error:'TOO_MANY_REQUESTS'}});
  responses[interviewPath+'/research']=limited;
  responses[interviewPath+'/resume']={body:'신입 프로젝트',version:4};
  const requests=[];
  responses[interviewPath+'/suggestions']=route=>{
    requests.push(route.request().postDataJSON());
    if(requests.length>1)return limited(route);
    return route.fulfill({json:{questions:[
      {prompt:'어떤 프로젝트였나요?',source:'resume',quote:'신입 프로젝트',intent:'경험'}]}});
  };
  const page=await open(t,'/interviews/1?round=r2',responses);
  const generate=button(page,'자소서 없이 예상 질문 만들기');
  await generate.click();
  await page.getByText(/웹 조사 요청 한도|요청이 많아요/).waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].resumeVersion,4);
  await page.locator('.suggestion-review').getByText(/웹 조사 요청 한도/).waitFor();
  await button(page,'돌아가기').click();
  await generate.click();
  await page.getByText(/요청이 많아요/).waitFor();
  assert.equal(requests.length,2);
});

test('면접 예상 질문 · 회사 조사 도중 취소하면 같은 요청을 서버에 취소하고 개인 서류 전송을 건너뛴다',async t=>{
  const {responses,view}=roundFixture();
  view.questions.pop();
  const gate=Promise.withResolvers();
  let generated=false;
  responses[interviewPath+'/research']=async route=>{
    await gate.promise;
    await route.fulfill({json:{count:1}});
  };
  responses[interviewPath+'/suggestions']=route=>{generated=true;return route.fulfill({json:{questions:[]}});};
  const page=await open(t,'/interviews/1?round=r2',responses);
  const request=page.waitForRequest(r=>r.url().includes('/interview/research?'));
  await page.getByRole('button',{name:/자소서 없이 예상 질문 만들기/}).click();
  const id=new URL((await request).url()).searchParams.get('requestId');
  const cancel=page.waitForRequest(r=>r.method()==='DELETE' && r.url().endsWith('/suggestions/'+id));
  await button(page,'생성 취소').click();
  await cancel;
  gate.resolve();
  await frames(page);
  assert.equal(generated,false);
});

const portfolioPdf={name:'portfolio.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')};

test('제출 서류 · 포트폴리오 PDF에서 읽은 본문은 확인 후 파일과 함께 저장한다',async t=>{
  let saved;
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1/portfolio':route=>{
      if(route.request().method()==='PUT') saved=route.request().postDataBuffer().toString();
      return route.fulfill({json:saved ? {version:1,body:'검토한 본문',fileName:'work.pdf'} : {version:0}});
    },
  });
  const paper=await browser.newPage();
  await paper.setContent('<p>Portfolio sample</p>');
  const buffer=await paper.pdf();
  await paper.close();
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'포트폴리오').click();
  await dialog.getByLabel('포트폴리오 PDF 선택').setInputFiles({name:'work.pdf',mimeType:'application/pdf',buffer});
  const body=dialog.getByLabel('포트폴리오 본문');
  assert.match(await body.inputValue(),/Portfolio sample/);
  await body.fill('검토한 본문');
  await button(dialog,'포트폴리오 저장').click();
  await dialog.waitFor({state:'hidden'});
  assert.match(saved,/name="body"\r\n\r\n검토한 본문/);
  assert.match(saved,/filename="work.pdf"/);
});

test('제출 서류 · 자소서 문항이 없어도 포트폴리오는 링크 없이 PDF만 등록하고 삭제한다',async t=>{
  let current={version:0};
  const page=await open(t,'/application/1',{
    '/applications/1':{...writing,questions:[]},
    [interviewPath+'/resume']:{body:'',version:0},
    '/applications/1/portfolio':route=>{
      const req=route.request();
      if(req.method()==='PUT'){
        assert.equal(req.headers()['if-match'],'"0"');
        assert.match(req.headers()['content-type'],/^multipart\/form-data/);
        assert.match(req.postDataBuffer().toString(),/name="file"; filename="portfolio.pdf"/);
        current={fileName:portfolioPdf.name,fileUrl:'https://example.org/signed.pdf',version:1};
      }else if(req.method()==='DELETE'){
        assert.equal(req.headers()['if-match'],'"1"');
        current={version:2};
      }
      return route.fulfill({json:current});
    },
  });
  await button(page,'제출 서류').click();
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'이력서').click();
  await dialog.getByLabel('이력서 PDF 선택').waitFor({state:'attached'});
  assert.doesNotMatch(await dialog.innerText(),/40,000|연락처|이력서를 제출하지 않았어요/);
  await button(dialog,'포트폴리오').click();
  const pdf=dialog.getByLabel('포트폴리오 PDF 선택');
  await pdf.waitFor({state:'attached'});
  assert.equal(await dialog.locator('input[type=url]').count(),0);
  assert.doesNotMatch(await dialog.innerText(),/링크/);
  await pdf.setInputFiles(portfolioPdf);
  await button(dialog,'포트폴리오 저장').click();
  await dialog.waitFor({state:'hidden'});
  await button(page,'제출 서류').click();
  await button(dialog,'포트폴리오').click();
  current={...current,fileUrl:'https://example.org/refreshed.pdf'};
  await page.context().route('https://example.org/**',route=>route.fulfill({body:'PDF',contentType:'text/plain'}));
  const opened=page.waitForEvent('popup');
  await dialog.getByText('원본 보기',{exact:true}).click();
  const original=await opened;
  await original.waitForURL('https://example.org/**');
  assert.equal(original.url(),current.fileUrl);
  await original.close();
  await button(dialog,'포트폴리오 삭제').click();
  await button(dialog,'삭제').click();
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(current,{version:2});
});

test('제출 서류 · 원본 보기 전에 교체된 이력서는 다른 버전의 PDF를 열지 않는다',async t=>{
  let version=1;
  const page=await open(t,'/application/1?submissions=open',{
    [interviewPath+'/resume']:route=>route.fulfill({json:{version,body:'내용 '+version,fileName:'이력서.pdf',
      fileUrl:'https://example.org/resume-'+version+'.pdf'}}),
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'이력서').click();
  const original=dialog.getByText('원본 보기',{exact:true});
  await original.waitFor();
  version=2;
  const requests=[];
  await page.context().route('https://example.org/**',route=>{requests.push(route.request().url());return route.abort();});
  await original.click();
  await dialog.getByText(/서류가 바뀌었어요/).waitFor();
  assert.deepEqual(requests,[]);
  assert.equal(await dialog.getByLabel('이력서 본문').inputValue(),'내용 1');
});

test('제출 서류 · 포트폴리오 등록을 취소해도 이력서 편집 내용이 남고 닫기 전에 확인한다',async t=>{
  const page=await open(t,'/application/1?submissions=open',{'/applications/1/portfolio':{version:0}});
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'이력서').click();
  await button(dialog,'본문 붙여넣기').click();
  const body=dialog.getByLabel('이력서 본문');
  await body.fill('이력서에만 작성한 내용');
  await button(dialog,'포트폴리오').click();
  await dialog.getByLabel('포트폴리오 PDF 선택').setInputFiles(portfolioPdf);
  await button(dialog,'취소').click();
  assert.ok(await body.isVisible());
  assert.equal(await body.inputValue(),'이력서에만 작성한 내용');
  await button(dialog,'자소서').click();
  page.once('dialog',prompt=>prompt.dismiss());
  await page.keyboard.press('Escape');
  await button(dialog,'이력서').click();
  assert.equal(await body.inputValue(),'이력서에만 작성한 내용');
  await button(dialog,'취소').click();
  await dialog.waitFor({state:'hidden'});
});

test('제출 서류 · 포트폴리오를 저장해도 다른 탭에서 수정 중인 이력서가 남는다',async t=>{
  const page=await open(t,'/application/1?submissions=open',{
    [interviewPath+'/resume']:{body:'',version:0},
    '/applications/1/portfolio':route=>route.fulfill({json:route.request().method()==='PUT' ?
      {version:1,fileName:portfolioPdf.name} : {version:0}}),
  });
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'이력서').click();
  await button(dialog,'본문 붙여넣기').click();
  const body=dialog.getByLabel('이력서 본문');
  await body.fill('탭을 전환하기 전에 쓴 글');
  await button(dialog,'포트폴리오').click();
  await dialog.getByLabel('포트폴리오 PDF 선택').setInputFiles(portfolioPdf);
  await button(dialog,'포트폴리오 저장').click();
  await body.waitFor();
  assert.equal(await body.inputValue(),'탭을 전환하기 전에 쓴 글');
});

test('면접 예상 질문 · 선택 중에 제출 서류를 열어도 선택한 질문과 면접 회차를 유지한다',async t=>{
  const {responses,view}=roundFixture();
  view.questions.pop();
  responses[interviewPath+'/research']={count:0};
  responses[interviewPath+'/suggestions']={questions:[{prompt:'구체적인 성과는?',source:'posting',quote:'성과',intent:'기여도'}]};
  const page=await open(t,'/interviews/1?round=r2',responses);
  await page.getByRole('button',{name:/자소서 없이 예상 질문 만들기/}).click();
  const chosen=page.getByRole('checkbox',{name:'구체적인 성과는?'});
  await chosen.check();
  await page.setViewportSize({width:390,height:844});
  const panel=await page.locator('.interview-source').boundingBox();
  const manage=await button(page,'제출 서류 관리').boundingBox();
  assert.ok(manage.y>=panel.y && manage.y+manage.height<=panel.y+panel.height);
  await button(page,'제출 서류 관리').click();
  const dialog=page.getByRole('dialog',{name:'제출 서류'});
  await button(dialog,'이력서').click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await chosen.isChecked(),true);
  assert.match(page.url(),/interviews\/1\?round=r2/);
});

test('공고 상세 · 키보드로 원문을 펼치면 표시 방향이 바뀌고 제목 위치는 유지된다',async t=>{
  const page=await open(t,'/application/1',{'/applications/1':{...writing,sourceText:'등록할 때 가져온 원문'}});
  const summary=page.locator('.posting-original > summary');
  assert.equal(await summary.evaluate(el=>getComputedStyle(el).listStyleType),'none');
  const indicator=()=>summary.evaluate(el=>getComputedStyle(el,'::after').transform);
  const closed=await indicator();
  const bounds=await summary.boundingBox();
  await summary.press('Enter');
  await page.getByText('등록할 때 가져온 원문',{exact:true}).last().waitFor();
  assert.notEqual(await indicator(),closed);
  assert.deepEqual(await summary.boundingBox(),bounds);
  await summary.press('Space');
  assert.equal(await indicator(),closed);
  assert.equal(await summary.evaluate(el=>getComputedStyle(el,'::after').transitionDuration),'0s');
  assert.equal(await page.locator('.posting-original').evaluate(el=>el.open),false);
});

test('자소서 PDF · 1,000자 안팎의 세 문항을 미리보기와 인쇄에서 같은 두 쪽으로 나눈다',async t=>{
  const questions=['지원 동기','직무 역량','협업 경험'].map((prompt,i)=>({id:i+2,prompt}));
  const body=Array(4).fill('매장에서 손님이 시식한 제품의 이름과 의견을 매일 기록했습니다. '.repeat(7).trim()).join('\n\n');
  const submissions=questions.map(({id,prompt},i)=>({questionId:id,position:i+1,prompt,body,
    sourceVersionId:null,sourceSnapshotId:null,label:'직접 수정',updatedAt:draft.updatedAt}));
  const page=await open(t,'/application/1?submissions=open',{
    '/applications/1':{...writing,questions},'/applications/1/submissions':submissions,
  });
  await button(page,'내보내기').click();
  await button(page,'미리보기').click();
  const preview=page.locator('.essay-preview .essay-document');
  await preview.waitFor();
  const frame=page.locator('.essay-preview');
  assert.ok(await frame.evaluate(el=>el.scrollHeight<=el.clientHeight+1 && el.scrollWidth<=el.clientWidth+1));
  await button(page,'미리보기 확대').click();
  assert.ok(await frame.evaluate(el=>el.scrollHeight>el.clientHeight));
  const first=await preview.textContent();
  await frame.evaluate(el=>el.scrollTop=el.scrollHeight);
  await button(page,'다음 쪽').click();
  const second=await preview.textContent();
  assert.equal(await frame.evaluate(el=>el.scrollTop),0);
  await page.emulateMedia({media:'print'});
  const sheets=page.locator('.essay-print .essay-document');
  assert.equal(await sheets.count(),2);
  assert.deepEqual(await sheets.allTextContents(),[first,second]);
  assert.ok(await sheets.evaluateAll(nodes=>nodes.every(sheet=>sheet.offsetHeight<=1123 &&
    [...sheet.querySelectorAll('span')].every(line=>line.scrollWidth<=line.clientWidth+1))));
  const pdf=await page.pdf({preferCSSPageSize:true});
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(pdf)});
  try {
    const doc=await task.promise;
    assert.equal(doc.numPages,2);
    const compact=value=>value.replace(/\s/g,'');
    for (const [index,expected] of [first,second].entries()) {
      const sheet=await doc.getPage(index+1);
      const {items}=await sheet.getTextContent();
      assert.equal(compact(items.map(item=>item.str).join('')),compact(expected));
      const paragraph=items.find(item=>item.str.includes('매장에서'));
      assert.ok(Math.abs(paragraph.height-11)<.05);
    }
  } finally {
    await task.destroy();
  }
});
