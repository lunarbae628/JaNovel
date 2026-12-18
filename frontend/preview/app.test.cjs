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
const writing = {id:1,company:'소담식품',role:'마케팅',stages:[],questions:[{id:2,prompt:'지원 동기'}]};
const draft = {body:'첫 글',revision:1,updatedAt:'2026-12-01T00:00:00Z',baseSnapshotId:null};
const history = {questionId:2,activeVersionId:3,versions:[{id:3,name:'기본',position:1,createdAt:draft.updatedAt,snapshots:[],draft}]};
const button = (area,name) => area.getByRole('button',{name,exact:true});

const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
const loadingStyle=loading=>loading.evaluate(el=>{
  const style=getComputedStyle(el);
  return [style.opacity,style.animationDelay,style.animationDuration];
});

async function open(t,path,responses={},origin=url,context=browser) {
  const page = await context.newPage({viewport:{width:1440,height:800},reducedMotion:'reduce'});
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
  await page.goto(origin+path);
  return page;
}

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
  await button(dialog,'보내기').press('Enter');
  await page.locator('.improvement-dialog [role=alert]').waitFor();
  assert.ok(await dialog.evaluate(node=>node.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await launch.click();
  await button(dialog,'보내기').click();
  await page.getByText('잘 전달했어요!').waitFor();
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
  for (const path of ['/admin','/admin/ai-usage']) {
    const page=await open(t,path,{'/admin/dashboard':block,'/admin/ai-usage':block});
    await page.getByText('접근 권한이 없어요.').waitFor();
    assert.equal(await page.getByRole('link',{name:'운영자 페이지'}).count(),0);
  }
  assert.equal(calls,0);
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
  await dialog.getByText('달력 비서').waitFor();
  await button(dialog,'내 AI 연결').click();
  await page.getByRole('dialog',{name:'내 AI 연결'}).waitFor();
  await page.keyboard.press('Escape');
  await dialog.getByText('달력 비서').waitFor();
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

test('첫 화면의 햄스터는 로그인이 빨리 끝나도 첫 표시부터 최소 300ms 동안 보인다',async t=>{
  const page=await open(t,'/applications',{'/experiences':[saved]});
  const shown=await page.waitForFunction(()=>{
    const first=performance.getEntriesByName('first-contentful-paint')[0];
    if(first && !document.querySelector('#root > .app-loading')) return performance.now()-first.startTime;
  });
  const elapsed=await shown.jsonValue();
  assert.ok(elapsed>=300, '첫 화면 표시 시간 '+elapsed+'ms');
  await page.getByRole('navigation',{name:'전역 메뉴'}).waitFor();
});

test('로그인 확인부터 작성 이력을 열 때까지 로딩 상태를 표시하고 동작 줄이기를 따른다',async t=>{
  const refresh=Promise.withResolvers(), writingReady=Promise.withResolvers();
  t.after(()=>{refresh.resolve();writingReady.resolve()});
  const page=await open(t,'/write/1/2',{
    '/auth/refresh':async route=>{await refresh.promise;await route.fulfill({json:session})},
    '/questions/2/writing':async route=>{await writingReady.promise;await route.fulfill({json:history})},
  });
  const loading=page.getByRole('status',{name:'불러오는 중'});
  await loading.waitFor();
  assert.ok(await loading.getByText('JaNovel.',{exact:true}).isVisible());
  const writer=loading.locator('i');
  assert.ok(await writer.isVisible());
  assert.equal(await loading.evaluate(el=>getComputedStyle(el,'::after').content),'none');
  // 햄스터 위 말풍선만 캡처해 펜이 움직이는 것과 별도로 확인한다.
  const {x,y,width,height}=await writer.boundingBox();
  const bubble=()=>page.screenshot({clip:{x:x+width*.75,y:y-height*.24,width:width*.4,height:height*.31}});
  assert.notEqual(await writer.evaluate(el=>getComputedStyle(el,'::after').backgroundImage),'none');
  assert.equal(await loading.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  // SVG 내부 동작은 getAnimations()에 잡히지 않는다. 가장자리의 미세한 색상 반올림은 무시한다.
  const changed=(before,after)=>page.evaluate(async frames=>{
    const [a,b]=await Promise.all(frames.map(async bytes=>{
      const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      const ctx=new OffscreenCanvas(image.width,image.height).getContext('2d');
      ctx.drawImage(image,0,0);
      return ctx.getImageData(0,0,image.width,image.height).data;
    }));
    return a.some((value,i)=>Math.abs(value-b[i])>8);
  },[Array.from(before),Array.from(after)]);
  const still=await writer.screenshot();
  const quiet=await bubble();
  await page.waitForTimeout(180);
  assert.equal(await changed(still,await writer.screenshot()),false);
  assert.equal(await changed(quiet,await bubble()),false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const start=await writer.screenshot();
  const first=await bubble();
  await page.waitForTimeout(180);
  assert.equal(await changed(start,await writer.screenshot()),true);
  await page.waitForTimeout(450);
  assert.equal(await changed(first,await bubble()),true);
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
  assert.notEqual(await loading.locator('i').evaluate(el=>getComputedStyle(el,'::after').backgroundImage),'none');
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
  await button(page,'전체').click();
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

for(const scenario of ['버전 삭제','본문 저장','본문 저장 후 스냅샷 선택']){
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
    await button(page,'모두 반영').click();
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
    await button(page,'적용하기').click();
    await button(page,scenario.endsWith('선택')?'네, 남기고 적용':'아니요, 바로 적용').click();
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await frames(page);
    assert.deepEqual(writes,[]);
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
    await button(page,'모두 반영').click();
    await button(page,'적용하기').click();
    const panel=await page.locator('#writing-panel').boundingBox();
    const dialog=page.getByRole('dialog',{name:'적용하기'});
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
  await button(page,'모두 반영').click();
  await button(page,'적용하기').click();
  await button(page,'네, 남기고 적용').click();
  const response=await pending.promise;
  const snapshot={id:7,body:'첫 글',parentIds:[],number:1,createdAt:draft.updatedAt};
  const saved={...draft,revision:2,baseSnapshotId:7};
  current={...history,versions:[{...history.versions[0],snapshots:[snapshot],draft:{...saved,revision:3,body:'다른 탭에서 바꾼 글'}}]};
  await page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#history-panel').getByText('스냅샷 1개').waitFor();
  await response.fulfill({json:{snapshot,draft:saved}});
  await page.getByText(/수정안을 적용하지 않았어요/).waitFor();
  assert.ok(await button(page,'모두 되돌리기').isVisible());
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
  await button(page,'모두 반영').click();
  await button(page,'적용하기').click();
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
  await button(log,'수정안 보기').last().click();
  await button(log,'수정안 보기').click();
  await button(page,'모두 반영').click();
  assert.ok(await button(log,'답변하기').isVisible());
  await button(log,'수정안 보기').click();
  await button(page,'계속 검토').click();
  await button(page,'적용하기').click();
  await button(page,'아니요, 바로 적용').click();
  assert.equal(await editor.inputValue(),body.replace('문제를 발견했습니다.',first));
  await button(log,'수정안 보기').click();
  await button(page,'모두 반영').click();
  await button(page,'적용하기').click();
  await button(page,'아니요, 바로 적용').click();
  const latest=first+'\n\n'+second+'\n\n결과를 확인했습니다.';
  assert.equal(await editor.inputValue(),latest);
  await button(log,'답변하기').click();
  await page.getByLabel('피드백 질문에 답변').fill('통합 테스트로 확인했습니다.');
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
  await button(page,'모두 반영').click();
  await button(page,'적용하기').click();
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
  await button(page,'전체 경험에서 고르기').click();
  const picker=page.getByRole('dialog',{name:'경험 고르기'});
  await button(picker,saved.title).click();
  await button(picker,'초안 만들기').click();
  const panel=page.locator('.writing-panel');
  const editor=panel.getByLabel('자소서 본문',{exact:true});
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
  await button(page,'전체 경험에서 고르기').waitFor();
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
  await button(page,'전체 경험에서 고르기').click();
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
  await button(page,'직접 쓰기').click();
  const savedRequest=page.waitForResponse('**/versions/3/draft');
  await editor.fill('되살릴 글');
  await savedRequest;
  const cleared=page.waitForResponse('**/versions/3/draft');
  await page.keyboard.press('Control+z');
  await cleared;
  assert.equal(await editor.inputValue(),'');
  await button(page,'경험으로 초안 받기').click();
  await button(page,'전체 경험에서 고르기').click();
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
  await button(page,'전체 경험에서 고르기').click();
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

test('연결한 AI는 처음 연결 안내를 생략하고 앱마다 허용한 작업만 보여 준다',async t=>{
  const page=await open(t,'/applications',{'/experience-inbox':[], '/mcp/connections':[
    {clientId:'a',name:'Claude',scopes:['experiences.import','schedule.add']},
    {clientId:'b',name:'ChatGPT',scopes:['postings.add']},
  ]});
  const group=page.getByRole('group',{name:'연결한 AI'});
  const rows=group.getByRole('button');
  await rows.last().waitFor();
  assert.equal(await page.getByText('내 AI로 취업 준비하기').count(),0);
  assert.deepEqual(await rows.locator('small').allTextContents(),['경험 가져오기 · 일정 추가','공고 등록']);
  const [a,b]=await rows.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect()));
  assert.ok(b.top>a.bottom);
  await rows.last().click();
  assert.deepEqual(await page.getByRole('group',{name:'요청할 작업'}).getByRole('button').allTextContents(),['공고 등록']);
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
  await page.getByText('다른 AI 연결하기').click();
  assert.ok(await page.getByRole('link',{name:/Claude 연결하기/}).isVisible());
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
  for(const name of ['내 공통 자소서','제출본','면접 연습','합쳐서 새 버전 만들기']) {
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
  const dialog=page.getByRole('dialog',{name:'자소서 제출본'});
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
  const dialog=page.getByRole('dialog',{name:'자소서 제출본'});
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
      return route.fulfill({status:409,json:{error:'CHAT_CLEARED',message:'대화를 지워 답변을 저장하지 않았어요.'}});
    },
  });
  const previous=page.getByText('지우기 전의 대화');
  await previous.waitFor();
  await page.getByLabel('AI에게 보낼 메시지').fill('다음 답변');
  await button(page,'보내기').click();
  await page.getByText(/대화를 지워 답변을/).waitFor();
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
  const dialog=page.getByRole('dialog',{name:'자소서 제출본'});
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
  const dialog=page.getByRole('dialog',{name:'자소서 제출본'});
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
