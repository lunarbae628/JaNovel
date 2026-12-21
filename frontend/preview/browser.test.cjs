// 실행 절차는 frontend/README.md 참고. 오프라인 파일만 열고 외부 계정을 사용하지 않는다.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {chromium} = require('playwright');

let browser;
before(async()=>{ browser=await chromium.launch({channel:'chrome'}); });
after(async()=>{ await browser?.close(); });
async function open(t,width,height,file='JaNovel.html') {
  const page=await browser.newPage({viewport:{width,height},reducedMotion:'no-preference'});
  t.after(()=>page.close());
  await page.goto(pathToFileURL(resolve(__dirname,'../../_workspace',file)).href);
  return page;
}

test('오프라인 랜딩에서도 SVG의 비행기와 점선을 각각 한 번만 그린다',async t=>{
  const page=await open(t,390,844);
  const layers=await page.locator('.land-trail,.land-plane').evaluateAll(nodes=>
    nodes.map(el=>getComputedStyle(el).backgroundImage.match(/#(trail|plane)["']?\)$/)?.[1]));
  assert.deepEqual(layers,['trail','plane']);
});

test('랜딩에서 탭 키를 누르면 비행을 끝내고 첫 링크에 포커스를 둔다',async t=>{
  const page=await open(t,390,844);
  const intro=page.locator('.land-intro');
  await intro.waitFor({timeout:1500});
  await page.keyboard.press('Tab');
  await intro.waitFor({state:'detached',timeout:750});
  assert.equal(await page.locator('.land-logo').evaluate(el=>el===document.activeElement),true);
  assert.equal(await page.locator('.land-plane').evaluate(el=>el.getAnimations().length),0);
});

for(const [width,height] of [[1366,768],[390,844],[375,667],[320,640]]) {
  test(width+'px 첫 화면에서 스크롤 없이 경험이 도착하고 다시 재생할 수 있다', async t=>{
    const page=await open(t,width,height);
    const demo=page.locator('.transfer');
    await demo.getByRole('button',{name:'다시 재생'}).waitFor({timeout:6500});
    const receipt=demo.locator('.arrival');
    assert.match(await receipt.innerText(),/축제/);
    const box=await receipt.boundingBox();
    assert.ok(box && box.y+box.height<=height);
    assert.equal(await page.evaluate(()=>scrollY),0);
  });
}

test('같은 버전에서 수정 전후 보기를 끄면 보고 있던 스냅샷을 복원한다',async t=>{
  const page=await open(t,1366,768);
  const branch=page.getByRole('group',{name:'동아리 신입 모집 작성 이력'});
  const snapshot=branch.getByRole('button',{name:'스냅샷'});
  await snapshot.click();
  const before=await page.locator('.version-excerpt').innerText();
  const toggle=page.getByRole('switch');
  await toggle.click();
  assert.equal(await page.locator('.version-excerpt ins').count(),1);
  await toggle.click();
  assert.equal(await snapshot.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.version-excerpt').innerText(),before);
});

test('면접 목록의 질문 수가 실제 문항 수와 같고 자료를 접어도 답변이 유지된다',async t=>{
  const page=await open(t,390,844,'JaNovel-interview.html');
  const count=await page.locator('.interview-count').first().innerText();
  await page.getByText('예상 질문 열기').click();
  const questions=page.locator('.interview-question-sheet li');
  await questions.first().waitFor();
  assert.equal(count,'예상 질문 '+await questions.count()+'개');
  const answer=page.getByRole('textbox',{name:'답변',exact:true});
  await answer.fill('현장을 직접 관찰했습니다.');
  await page.getByRole('button',{name:'참고 자료 펼치기'}).click();
  await page.getByRole('button',{name:'회사 정보'}).click();
  await page.getByRole('button',{name:'참고 자료 접기'}).click();
  assert.equal(await answer.inputValue(),'현장을 직접 관찰했습니다.');
});

test('오프라인 면접 미리보기에서 2차 면접을 추가하고 선택한 질문만 복사할 수 있다', async t=>{
  const page=await open(t,1440,900,'JaNovel-interview.html');
  page.setDefaultTimeout(4000);
  await page.getByRole('button',{name:'면접 추가'}).click();
  await page.getByRole('button',{name:/지원 건 ·/}).click();
  await page.getByRole('menuitemradio',{name:'소담식품 · 마케팅'}).click();
  assert.equal(await page.getByLabel('일정 제목').inputValue(),'2차 면접');
  await page.getByRole('button',{name:'일정 저장'}).click();
  const dialog=page.getByRole('dialog',{name:/1차 실무 면접 합격/});
  await dialog.getByRole('button',{name:'전체 선택'}).click();
  assert.equal(await dialog.getByRole('checkbox',{checked:true}).count(),4);
  await dialog.getByRole('button',{name:'선택 해제'}).click();
  assert.equal(await dialog.getByRole('checkbox',{checked:true}).count(),0);
  await dialog.getByRole('checkbox',{name:/대기 시간/}).check();
  await dialog.getByRole('button',{name:'1개 가져오기'}).click();
  const rows=page.locator('.interview-question-sheet li');
  await rows.first().waitFor();
  assert.equal(await rows.count(),1);
  const answer=page.getByLabel('답변',{exact:true});
  assert.match(await answer.inputValue(),/줄을 선 순간/);
  await answer.fill('2차에서만 수정한 답변');
  await page.getByRole('button',{name:/면접 회차 · 2차/}).click();
  await page.getByRole('menuitemradio',{name:/1차 실무 면접/}).click();
  await rows.nth(1).click();
  assert.match(await answer.inputValue(),/줄을 선 순간/);
  await page.getByRole('link',{name:'면접 준비 목록'}).click();
  await page.getByRole('link',{name:/파인랩스.*면접 준비하기/}).click();
  await page.getByRole('button',{name:'첫 질문 추가'}).waitFor();
  assert.equal(await rows.count(),0);
  await page.getByRole('link',{name:'면접 준비 목록'}).click();
  await page.getByRole('link',{name:/노을테크.*2차 인성 면접/}).click();
  await page.getByRole('button',{name:/면접 회차 · 2차/}).waitFor();
  await page.getByRole('button',{name:'첫 질문 추가'}).waitFor();
});

test('오프라인에서도 키워드 순서를 보고 직접 고칠 수 있고 외부 AI 추출은 제공하지 않는다', async t=>{
  const page=await open(t,320,640,'JaNovel-interview.html');
  page.setDefaultTimeout(3500);
  await page.getByText('예상 질문 열기').click();
  await page.getByRole('button',{name:'키워드만 보기'}).click();
  await page.getByRole('button',{name:'답변 흐름 편집'}).click();
  const dialog=page.getByRole('dialog');
  assert.equal(await dialog.getByText('AI 추출').count(),0);
  await dialog.getByLabel('키워드 1',{exact:true}).fill('관찰');
  await dialog.getByRole('button',{name:'적용'}).click();
  await page.getByText('관찰',{exact:true}).waitFor();
});

test('오프라인 모의면접에서 추가한 PDF 본문이 연습 질문에 반영된다', async t=>{
  const source=await browser.newPage();
  t.after(()=>source.close());
  await source.setContent('<p>We cut the waiting time by fifteen minutes.</p>');
  const buffer=await source.pdf();
  const page=await open(t,1366,768,'JaNovel-interview.html');
  await page.getByText('모의면접',{exact:true}).click();
  await page.getByText('자료 기반 연습',{exact:true}).click();
  await page.getByText('다른 자료 추가').click();
  await page.getByLabel('자료 파일 추가').setInputFiles({name:'축제.pdf',mimeType:'application/pdf',buffer});
  await page.getByText('질문 미리보기',{exact:true}).click();
  await page.locator('.practice-preview-list').getByText(/waiting time/).waitFor({timeout:5000});
});

test('랜딩의 MCP 예시는 연결한 AI를 유지하며 자소서와 제출본, 면접 준비의 결과를 구분한다',async t=>{
  const page=await open(t,375,667);
  await page.emulateMedia({reducedMotion:'reduce'});
  const demo=page.locator('.transfer');
  assert.match(await demo.innerText(),/MCP/);
  const provider=demo.getByRole('button',{name:'Claude'});
  await provider.click();
  const choices=demo.getByRole('group',{name:'연결 예시 선택'});
  for (const [name,expected] of [
    ['자소서 작성',/새 버전[^]*스냅샷/],
    ['제출본 변경',/제출본[^]*20분에서 5분/],
    ['면접 준비',/예상 질문[^]*어떻게 측정/],
    ['공고 등록',/소담식품[^]*금요일 마감/],
    ['일정 추가',/소담식품 면접[^]*오후 2시/],
    ['경험 가져오기',/축제[^]*20분에서 5분/],
  ]) {
    await choices.getByRole('button',{name}).click({timeout:1500});
    assert.match(await demo.locator('.arrival').innerText(),expected);
    assert.equal(await provider.getAttribute('aria-pressed'),'true');
    assert.equal(await demo.getByText('준비 중').count(),0,name);
    assert.ok(await demo.evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
});

test('랜딩의 MCP 안내는 새 작업과 제출본 기반 면접 준비에 함께 필요한 권한을 설명한다',async t=>{
  const page=await open(t,390,844);
  const faq=page.locator('#faq details').filter({hasText:'내 AI를 연결하면'});
  await faq.locator('summary').click();
  const answer=await faq.locator('p').innerText();
  assert.doesNotMatch(answer,/준비 중/);
  for (const label of ['자소서','제출본 변경','면접 질문·답변','제출본 조회']) assert.ok(answer.includes(label),label);
  assert.match(answer,/함께/);
});

test('랜딩의 JaNovel AI에서 원하는 첨삭만 반영하고 개별 수정안을 되돌린다',async t=>{
  const page=await open(t,1440,900);
  assert.doesNotMatch(await page.locator('.landing').textContent(),/Luna|Terra|Sol|Astra|모델을 고르/);
  await page.getByRole('navigation').getByRole('button',{name:'JaNovel AI'}).click({timeout:1500});
  const demo=page.locator('#janovel-ai');
  assert.match(await demo.innerText(),/OpenAI API/);
  const essay=demo.getByRole('article');
  const original=await essay.innerText();
  assert.match(original,/동선을 개선했습니다[^]*크게 줄었습니다/);
  const apply=demo.getByRole('button',{name:/반영하기/});
  await apply.first().click();
  assert.match(await essay.innerText(),/수령대[^]*크게 줄었습니다/);
  await apply.click();
  assert.match(await essay.innerText(),/수령대[^]*20분에서 5분/);
  const undo=demo.getByRole('button',{name:/되돌리기/});
  await undo.first().press('Enter');
  assert.match(await essay.innerText(),/동선을 개선했습니다[^]*20분에서 5분/);
  await undo.click();
  assert.equal(await essay.innerText(),original);
  const faq=page.locator('#faq details').filter({hasText:'AI가 고친 문장'});
  await faq.locator('summary').click();
  const answer=await faq.locator('p').innerText();
  assert.match(answer,/구절/);
  assert.doesNotMatch(answer,/준비 중/);
});

test('랜딩에서 제출본과 답변에 이어지는 꼬리 질문과 피드백을 혼자 연습한다',async t=>{
  const page=await open(t,1440,900);
  const jump=page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'});
  assert.equal(await jump.count(),1);
  await jump.click();
  const demo=page.getByRole('region',{name:'AI 모의면접 미리보기'});
  assert.ok((await demo.boundingBox()).y<80);
  assert.match(await demo.innerText(),/제출본/);
  const step=name=>demo.getByRole('button',{name,exact:true}).click();
  await step('내 답변');
  assert.match(await demo.innerText(),/주문 시간/);
  await step('꼬리 질문');
  assert.match(await demo.innerText(),/주문하기 전/);
  await step('피드백');
  assert.match(await demo.innerText(),/측정/);
  assert.doesNotMatch(await page.locator('.landing').textContent(),/친구|커뮤니티/);
  await page.locator('.tour-nav').getByRole('button',{name:'면접 준비'}).click();
  const keywords=await page.locator('.tour-keywords').innerText();
  assert.match(keywords,/AI로 답변 흐름 정리/);
  assert.doesNotMatch(keywords,/준비 중/);
  assert.match(await demo.innerText(),/AI 음성 모의면접\s*준비 중/);
});

test('작은 화면에서 동작 줄이기를 켜도 면접 장면을 직접 선택할 수 있다',async t=>{
  const page=await open(t,320,640);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.reload();
  const demo=page.getByRole('region',{name:'AI 모의면접 미리보기'});
  assert.equal(await demo.count(),1);
  await demo.getByRole('button',{name:'꼬리 질문'}).click();
  assert.match(await demo.innerText(),/주문하기 전/);
  assert.equal(await demo.getByRole('button',{name:'일시정지'}).count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('넓은 화면에서 랜딩은 가운데 모이고 실제 면접 화면은 작업 영역을 다 쓴다',async t=>{
  const page=await open(t,1920,1080);
  const list=await open(t,1920,1080,'JaNovel-interview.html');
  const width=async (p,selector)=>(await p.locator(selector).boundingBox()).width;
  assert.equal(await width(list,'.interview-list'),await width(list,'.career-main'));
  for (const selector of ['.land-nav','.transfer','.version-demo','.tour-frame','.interview-showcase']) {
    const box=await page.locator(selector).boundingBox();
    assert.ok(box.width>1056 && box.width<=1200,selector+' '+box.width);
    assert.ok(Math.abs(box.x*2+box.width-1920)<2,selector);
  }
  await list.getByRole('link',{name:'모의면접',exact:true}).click();
  await list.getByRole('button',{name:'면접 시작'}).click();
  assert.ok(await width(list,'.practice-question')>1920*.85);
});

test('작은 휴대폰에서도 자료 기반 연습 첫 질문과 진행 버튼이 함께 보인다',async t=>{
  const page=await open(t,320,640,'JaNovel-interview.html');
  await page.getByRole('link',{name:'모의면접',exact:true}).click();
  await page.getByRole('button',{name:'면접 시작'}).click();
  const next=page.getByRole('button',{name:'다음 질문',exact:true});
  const box=await next.boundingBox();
  assert.ok(box.y+box.height<=640);
  assert.equal(await page.evaluate(()=>scrollY),0);
});

test('준비 화면에서는 질문 수를 먼저 보고 원하는 경우에만 질문을 확인한다',async t=>{
  const page=await open(t,1366,768,'JaNovel-interview.html');
  await page.getByRole('link',{name:'모의면접',exact:true}).click();
  const setup=page.getByRole('region',{name:'AI 모의면접 설정'});
  const questions=setup.locator('.practice-preview-list li');
  const show=setup.getByText('질문 미리보기',{exact:true});
  assert.match(await setup.innerText(),/2문항/);
  assert.doesNotMatch(await setup.innerText(),/브라우저 음성 읽기/);
  assert.equal(await questions.first().isVisible(),false);
  await show.click();
  assert.equal(await questions.count(),2);
  assert.ok(await questions.first().isVisible());
  await setup.getByText('예상 질문 연습',{exact:true}).click();
  assert.match(await setup.innerText(),/4문항/);
  assert.equal(await questions.first().isVisible(),false);
  await show.click();
  assert.equal(await questions.count(),4);
  await setup.getByText('자료 기반 연습',{exact:true}).click();
  await setup.getByRole('checkbox',{name:/제출 자소서/}).uncheck();
  assert.ok(await setup.getByRole('button',{name:'면접 시작'}).isDisabled());
  assert.equal(await show.count(),0);
});

test('첫 공고와 추가 창에서 직접 입력으로 들어가도 마감 방식을 선택할 수 있다',async t=>{
  const page=await open(t,1440,900,'JaNovel-posting.html');
  const source=page.getByRole('region',{name:'공고 등록'});
  await source.waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  const left=await source.locator('header').boundingBox();
  const right=await source.locator('form').boundingBox();
  assert.ok(left.x+left.width<=right.x+1);
  const manual=page.getByRole('button',{name:'직접 입력',exact:true});
  const checkDeadline=async()=>{
    await manual.click();
    await page.getByRole('dialog').getByRole('option',{name:'상시채용'}).waitFor({state:'attached',timeout:2000});
  };
  await checkDeadline();
  await page.getByRole('button',{name:'이전',exact:true}).click();
  await page.getByRole('link',{name:'공고 추가 창 보기'}).click();
  await page.getByRole('dialog').waitFor();
  await checkDeadline();
});

async function scrollByViewport(page,amount) {
  await page.evaluate(fraction=>window.scrollBy(0,innerHeight*fraction),amount);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}

test('스크롤로 스냅샷과 작성 중인 글을 지나 비교하고 직접 선택한 버전을 유지한다',async t=>{
  const page=await open(t,1440,900);
  await page.getByRole('button',{name:'자소서 비교해 보기'}).click();
  const demo=page.locator('.version-demo');
  const branch=demo.getByRole('group',{name:'축제 부스 운영 작성 이력'});
  const pressed=async label=>branch.getByRole('button',{name:label,exact:true}).getAttribute('aria-pressed');
  const toggle=demo.getByRole('switch');
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  assert.equal(await pressed('스냅샷'),'true');
  const start=(await demo.boundingBox()).y;
  await scrollByViewport(page,.32);
  assert.equal(await pressed('작성 중'),'true');
  assert.equal(await pressed('스냅샷'),'false');
  assert.ok(Math.abs((await demo.boundingBox()).y-start)<3);
  await scrollByViewport(page,.32);
  assert.equal(await toggle.getAttribute('aria-checked'),'true');
  assert.ok(Math.abs((await demo.boundingBox()).y-start)<3);
  assert.match(await demo.locator('ins').innerText(),/20분에서 5분/);
  await demo.getByRole('group',{name:'동아리 신입 모집 작성 이력'}).getByRole('button',{name:'스냅샷'}).click();
  await scrollByViewport(page,-.55);
  await scrollByViewport(page,.6);
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  assert.match(await demo.locator('.version-excerpt').innerText(),/대다수가/);
});

test('스크롤로 면접 질문부터 피드백까지 넘기고 직접 고른 장면에서 멈춘다',async t=>{
  const page=await open(t,1366,768);
  await page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'}).click();
  const interview=page.locator('.rehearsal');
  const active=()=>interview.locator('[aria-pressed=true]').innerText();
  assert.equal(await active(),'첫 질문');
  const start=(await interview.boundingBox()).y;
  for (const label of ['내 답변','꼬리 질문','피드백']) {
    await scrollByViewport(page,.32);
    assert.equal(await active(),label);
    assert.ok(Math.abs((await interview.boundingBox()).y-start)<3);
  }
  await scrollByViewport(page,1.3);
  await scrollByViewport(page,-1.3);
  assert.equal(await active(),'피드백');
  await scrollByViewport(page,-.32);
  assert.equal(await active(),'꼬리 질문');
  await interview.getByRole('button',{name:'내 답변'}).click();
  await scrollByViewport(page,-.55);
  await scrollByViewport(page,.52);
  assert.equal(await active(),'내 답변');
});

test('면접을 지나 다음 구간을 읽을 때 창 높이가 고정 기준을 넘어도 면접으로 돌아가지 않는다',async t=>{
  const page=await open(t,1366,768);
  const panel=page.locator('.interview-showcase');
  await page.evaluate(()=>document.fonts.ready);
  const height=await panel.evaluate(el=>el.offsetHeight);
  const resize=async extra=>{
    await page.setViewportSize({width:1366,height:height+extra});
    await scrollByViewport(page,0);
  };
  await resize(31);
  const next=page.locator('#tour');
  await next.evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-innerHeight*.4));
  await scrollByViewport(page,0);
  const before=(await next.boundingBox()).y;
  await resize(33);
  assert.ok(Math.abs((await next.boundingBox()).y-before)<5);
  await scrollByViewport(page,.15);
  assert.ok((await next.boundingBox()).y<before-80);
  // 위로 돌아와 새로 진입할 때는 넓어진 화면에서 다시 스크롤로 진행한다.
  await page.evaluate(()=>window.scrollTo(0,0));
  await scrollByViewport(page,0);
  await page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'}).click();
  await scrollByViewport(page,.32);
  assert.equal(await panel.locator('.rehearsal-controls [aria-pressed=true]').innerText(),'내 답변');
});

test('피드백 글이 한 줄 더 길어져도 스크롤 구간이 사라지지 않는다',async t=>{
  const page=await open(t,1366,650);
  await page.evaluate(()=>document.fonts.ready);
  await page.addStyleTag({content:'.rehearsal-turn p {font-size:160%}'});
  await page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'}).click();
  const next=page.locator('#tour');
  await scrollByViewport(page,.64);
  const before=(await next.boundingBox()).y;
  await scrollByViewport(page,.32);
  await scrollByViewport(page,0);
  assert.equal(await page.locator('.rehearsal-controls [aria-pressed=true]').innerText(),'피드백');
  assert.ok((await next.boundingBox()).y>before-300);
});

test('경험 폴더가 시야에 절반 들어오면 재생하고 화면 밖에서는 멈춘다',async t=>{
  const page=await open(t,1440,900);
  const scene=page.locator('.file-scene');
  const cards=scene.locator('.file-note[data-in=true]');
  await scene.evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-innerHeight+el.offsetHeight*.5));
  await cards.first().waitFor({timeout:1500});
  await page.evaluate(()=>window.scrollTo(0,0));
  await scene.getByRole('button',{name:'재생',exact:true}).waitFor({state:'attached',timeout:1000});
  const count=await cards.count();
  assert.ok(count>0 && count<3);
  await page.waitForTimeout(800);
  assert.equal(await cards.count(),count);
  await scene.evaluate(el=>el.scrollIntoView({block:'center'}));
  await scene.locator('.note-2[data-in=true]').waitFor({timeout:1800});
});

test('휴대폰과 동작 줄이기에서는 고정 구간 없이 직접 내용을 볼 수 있다',async t=>{
  const page=await open(t,390,844);
  for (const width of [390,1440]) {
    if(width===1440) {
      await page.setViewportSize({width,height:900});
      await page.emulateMedia({reducedMotion:'reduce'});
    }
    for (const selector of ['.version-demo','.rehearsal']) {
      const demo=page.locator(selector);
      await demo.evaluate(el=>el.scrollIntoView({block:'center'}));
      const top=(await demo.boundingBox()).y;
      await scrollByViewport(page,.18);
      assert.ok(top-(await demo.boundingBox()).y>120);
    }
  }
  assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'true');
  assert.equal(await page.locator('.rehearsal [aria-pressed=true]').innerText(),'첫 질문');
});

test('면접 첫 질문으로 돌아간 뒤에는 스크롤이 직접 고른 장면이나 재생을 덮어쓰지 않는다',async t=>{
  const page=await open(t,1440,900);
  await page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'}).click();
  const demo=page.locator('#interview-tour');
  await scrollByViewport(page,.64);
  const active=()=>demo.locator('.rehearsal-controls [aria-pressed=true]').innerText();
  assert.equal(await active(),'꼬리 질문');
  const before=(await demo.locator('.rehearsal').boundingBox()).y;
  await demo.getByRole('button',{name:'첫 질문'}).click();
  await scrollByViewport(page,.16);
  assert.ok(before-(await demo.locator('.rehearsal').boundingBox()).y>110);
  assert.equal(await active(),'첫 질문');
  await demo.getByRole('button',{name:'재생',exact:true}).click();
  await scrollByViewport(page,.13);
  assert.equal(await active(),'첫 질문');
  await demo.getByRole('button',{name:'일시정지'}).click();
});

test('공고 원문을 읽은 뒤 문항과 마감을 채우고 이미지 예시로 전환한다',async t=>{
  const page=await open(t,1366,768);
  await page.getByRole('navigation').getByRole('button',{name:'공고·일정 관리'}).click();
  const posting=page.getByRole('region',{name:'공고 자동 추출'});
  const result=posting.getByRole('group',{name:'추출한 공고'});
  await posting.locator('.scan-beam').waitFor({timeout:2000});
  await posting.getByRole('button',{name:'다시 재생'}).waitFor({timeout:6000});
  assert.match(await result.innerText(),/소담식품[^]*마케팅[^]*3월 20일[^]*500자/);
  await posting.getByRole('button',{name:'이미지',exact:true}).click();
  await posting.getByRole('button',{name:'다시 재생'}).waitFor({timeout:6000});
  assert.match(await result.innerText(),/다정문구[^]*상품 기획[^]*3월 18일[^]*700자/);
  assert.match(await page.locator('[data-day="18"]').innerText(),/다정문구[^]*마감/);
});

test('공고 아래 달력이 조금만 보일 때 재생을 누르면 달력으로 이동해 시연을 시작한다',async t=>{
  const page=await open(t,1600,1180);
  await page.evaluate(()=>document.fonts.ready);
  await page.getByRole('navigation').getByRole('button',{name:'공고·일정 관리'}).click();
  const calendar=page.getByRole('region',{name:'달력에서 일정 관리'});
  await calendar.getByRole('button',{name:'재생',exact:true}).click({timeout:2000});
  await calendar.getByRole('button',{name:'일시정지'}).waitFor({timeout:1500});
  const box=await calendar.locator('.demo-dates').boundingBox();
  assert.ok(box.y>=0 && box.y+box.height<=1180);
  assert.equal(await calendar.locator('.calendar-hand').evaluate(el=>getComputedStyle(el).animationPlayState),'running');
});

test('달력은 한 번의 재생으로 면접 이동, 준비 기간, 매주 스터디까지 이어서 보여 준다',async t=>{
  const page=await open(t,1440,900);
  const calendar=page.getByRole('region',{name:'달력에서 일정 관리'});
  await calendar.evaluate(el=>el.scrollIntoView({block:'center'}));
  assert.equal(await calendar.locator('.plan-options').count(),0);
  const day=n=>calendar.locator('[data-day="'+n+'"]');
  const ticket=calendar.locator('.calendar-ticket');
  const before=await ticket.boundingBox();
  const start=await day(17).boundingBox();
  assert.ok(before.x>=start.x && before.x<start.x+start.width);
  assert.ok(await ticket.locator('svg').evaluate(icon=>{
    const holder=icon.parentElement.getBoundingClientRect();
    const handle=icon.getBoundingClientRect();
    return handle.top>=holder.top && handle.bottom<=holder.bottom;
  }), '드래그 손잡이가 움직이는 면접 일정 안에 있어야 한다');
  await calendar.getByRole('button',{name:'일시정지'}).click();
  const hand=calendar.locator('.calendar-hand');
  assert.equal(await hand.evaluate(el=>getComputedStyle(el).animationPlayState),'paused');
  await calendar.getByRole('button',{name:'재생'}).click();
  const replay=calendar.getByRole('button',{name:'다시 재생'});
  await replay.waitFor({timeout:8500});
  assert.match(await day(19).innerText(),/봄날여행/);
  assert.match(await day(16).innerText(),/면접 준비/);
  for(const n of [10,17,24]) assert.match(await day(n).innerText(),/스터디/);
  await replay.click();
  await calendar.getByRole('button',{name:'일시정지'}).waitFor({timeout:1000});
  await calendar.getByRole('button',{name:'일시정지'}).click();
  const source=await ticket.boundingBox();
  assert.ok(source.x<start.x+start.width);
  await page.mouse.move(source.x+24,source.y+14);
  await page.mouse.down();
  await page.mouse.move(source.x+48,source.y+14,{steps:5});
  assert.ok(Math.abs((await ticket.boundingBox()).x-source.x-24)<2,'재생 도중 일정을 잡으면 현재 위치에서부터 움직여야 한다');
  await page.mouse.up();
});

test('같은 달력에서 면접을 옮긴 뒤 기간과 매주 반복을 끌어 정해도 앞서 바꾼 일정이 남는다',async t=>{
  const page=await open(t,1440,900);
  await page.emulateMedia({reducedMotion:'reduce'});
  const calendar=page.getByRole('region',{name:'달력에서 일정 관리'});
  await calendar.evaluate(el=>el.scrollIntoView({block:'center'}));
  const day=n=>calendar.locator('[data-day="'+n+'"]');
  assert.equal(await calendar.locator('[data-day]').evaluateAll(nodes=>nodes.some(node=>getComputedStyle(node).cursor==='crosshair')),false);
  const ticket=calendar.locator('.calendar-ticket');
  assert.equal(await ticket.evaluate(node=>getComputedStyle(node).cursor),'grab');
  await ticket.dragTo(day(15));
  await day(10).dragTo(day(12));
  await day(12).dragTo(day(26));
  assert.match(await day(15).innerText(),/봄날여행/);
  assert.doesNotMatch(await day(19).innerText(),/봄날여행/);
  const bars=await calendar.locator('.month-study').evaluateAll(nodes=>nodes.map(node=>[node.parentElement.dataset.day,node.getBoundingClientRect().top]));
  assert.deepEqual(bars.map(([day])=>day),['10','11','12']);
  assert.equal(new Set(bars.map(([,y])=>y)).size,1,'다른 일정이 있는 날에도 기간 막대가 한 줄로 이어져야 한다');
  assert.deepEqual(await calendar.locator('.month-weekly').evaluateAll(nodes=>nodes.map(node=>node.parentElement.dataset.day)),['12','19','26']);
});

test('동작 줄이기에서는 최종 일정을 바로 보여 주고 키보드로 면접을 옮길 수 있다',async t=>{
  const page=await open(t,375,667);
  await page.emulateMedia({reducedMotion:'reduce'});
  const calendar=page.getByRole('region',{name:'달력에서 일정 관리'});
  const day=n=>calendar.locator('[data-day="'+n+'"]');
  await day(19).press('Enter');
  await day(16).press('Enter');
  assert.match(await day(16).innerText(),/봄날여행/);
  assert.match(await day(16).innerText(),/면접 준비/);
  assert.match(await day(17).innerText(),/스터디/);
  await day(16).press('Enter');
  await day(17).press('Enter');
  assert.ok(await day(17).evaluate(el=>el.lastElementChild.getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom),
    '면접과 준비 기간, 스터디가 겹쳐도 일정이 다음 주까지 넘치지 않아야 한다');
  assert.equal(await calendar.locator('.scene-control,.calendar-hand').count(),0);
  for (const name of ['달력에서 일정 관리','공고 자동 추출']) {
    assert.ok(await page.getByRole('region',{name}).evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
});

test('화면 폭에 맞춰 메뉴와 MCP 작업 이름, 달력 날짜를 한 줄로 표시한다',async t=>{
  const page=await open(t,820,700);
  await page.locator('.demo-day').first().waitFor();
  await page.evaluate(()=>document.fonts.ready);
  for(const width of [320,601,801,820,960,991,1020,1021,1100,1161]) {
    await page.setViewportSize({width,height:700});
    const wrapped=await page.locator('.land-nav a,.land-nav button,.transfer-bar button[aria-pressed],.demo-day').evaluateAll(items=>items.filter(item=>{
      const range=document.createRange();
      range.selectNodeContents(item);
      return range.getClientRects().length>1;
    }).map(item=>item.textContent));
    assert.deepEqual(wrapped,[],width+'px');
  }
});

test('터치 화면에서 첫날과 마지막 날을 탭하면 방향에 맞춰 기간과 매주 반복을 구분한다',async t=>{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'});
  t.after(()=>page.close());
  await page.goto(pathToFileURL(resolve(__dirname,'../../_workspace/JaNovel.html')).href);
  const calendar=page.getByRole('region',{name:'달력에서 일정 관리'});
  const tap=n=>calendar.locator('[data-day="'+n+'"]').tap();
  await tap(25);
  await tap(23);
  await tap(9);
  await tap(23);
  const dates=selector=>calendar.locator(selector).evaluateAll(nodes=>nodes.map(node=>node.parentElement.dataset.day));
  assert.deepEqual(await dates('.month-study'),['23','24','25']);
  assert.deepEqual(await dates('.month-weekly'),['9','16','23']);
});
