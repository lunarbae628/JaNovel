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

for(const [width,height] of [[1366,768],[390,844],[375,667]]) {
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
  const count=await page.locator('.interview-count').innerText();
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

test('랜딩에서 제출본과 답변에 이어지는 꼬리 질문, 피드백과 다인 면접을 둘러본다',async t=>{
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
  await step('친구와 연습');
  assert.match(await demo.innerText(),/지원자/);
  await step('복기');
  assert.match(await demo.innerText(),/발언 시간/);
  await step('혼자 연습');
  assert.match(await demo.innerText(),/제출본/);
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

test('면접 방식을 바꾼 뒤에는 스크롤이 첫 질문이나 직접 재생을 덮어쓰지 않는다',async t=>{
  const page=await open(t,1440,900);
  await page.getByRole('navigation').getByRole('button',{name:'AI 모의면접'}).click();
  const demo=page.locator('#interview-tour');
  await scrollByViewport(page,.64);
  const active=()=>demo.locator('.rehearsal-controls [aria-pressed=true]').innerText();
  assert.equal(await active(),'꼬리 질문');
  const before=(await demo.locator('.rehearsal').boundingBox()).y;
  await demo.getByRole('button',{name:'친구와 연습'}).click();
  await scrollByViewport(page,.16);
  assert.ok(before-(await demo.locator('.rehearsal').boundingBox()).y>110);
  assert.equal(await active(),'공통 질문');
  await demo.getByRole('button',{name:'재생',exact:true}).click();
  await scrollByViewport(page,.13);
  assert.equal(await active(),'공통 질문');
  await demo.getByRole('button',{name:'일시정지'}).click();
});
