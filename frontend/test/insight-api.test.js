import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {insightApi, insightKey, insightPanel, insightSections, safeHref} from '../src/insight-api.js';

const view = (janovel, mine = null) => ({janovel: {state:'none', shared:false, inputChanged:false, refreshable:false, result:null, ...janovel}, mine});
const result = {
  summary:'요약 문장', company:{overview:'회사 개요', recent:[{point:'최근 소식', sourceIds:['s1']}]},
  roleReality:[{point:'실무', sourceIds:[]}], hiringSignals:[{signal:'신호', reading:'해석', postingQuote:'인용', sourceIds:['s1']}],
  essayAngles:[{competency:'역량', howToProve:'증명 방법'}], voices:[], caveats:[{point:'확인', sourceIds:[]}],
  sources:[{id:'s1', kind:'news', title:'기사', publisher:'언론', date:'2026-01-01', url:'https://example.com/a'}],
};

test('인사이트 API는 조회·분석 요청·내 인사이트 삭제 경로를 부른다', async () => {
  const calls = [];
  const api = insightApi(async (...args) => {calls.push(args); return {body:{ok:true}};});
  const signal = new AbortController().signal;
  assert.deepEqual(await api.get(7, signal), {ok:true});
  assert.deepEqual(await api.request(7), {ok:true});
  await api.removeMine(7, 1234);
  assert.deepEqual(calls[0], ['GET', '/api/applications/7/insight', undefined, undefined, {signal}]);
  assert.deepEqual(calls[1], ['POST', '/api/applications/7/insight']);
  assert.deepEqual(calls[2], ['DELETE', '/api/applications/7/insight/mine', undefined, 1234]);
  assert.deepEqual(insightKey(7), ['insight', 7]);
});

test('공유 결과는 계속 보이면서 내 전략이 끝날 때까지만 다시 조회하고 별도로 재시도한다', async () => {
  const calls = [];
  const api = insightApi(async (...args) => { calls.push(args); return {body:{ok:true}}; });
  const ready = {state:'done', result, shared:true};
  for (const state of ['queued','running','failed','done','stale','empty','none']) {
    const panel = insightPanel(view({...ready, strategy:{state}}));
    assert.equal(panel.mode, 'done');
    assert.equal(panel.polling, state==='queued'||state==='running');
  }
  await api.request(7, true);
  assert.deepEqual(calls[0], ['POST', '/api/applications/7/insight?strategy=true']);
});

test('구독하지 않으면 잠금 상태이고 분석 버튼이 없다', () => {
  const panel = insightPanel(view({state:'locked'}));
  assert.equal(panel.mode, 'locked');
  assert.equal(panel.canRequest, false);
  assert.equal(panel.canRefresh, false);
});

test('분석 중에는 2~3초 간격 확인을 켜고 이전 결과를 유지한다', () => {
  const panel = insightPanel(view({state:'running', result}));
  assert.equal(panel.mode, 'done');
  assert.equal(panel.polling, true);
  assert.equal(panel.canRefresh, false);
  assert.equal(insightPanel(view({state:'queued'})).mode, 'working');
  assert.equal(insightPanel(view({state:'queued'})).polling, true);
  assert.equal(insightPanel(view({state:'none'})).canRequest, true);
  assert.equal(insightPanel(view({state:'none'})).mode, 'empty');
  assert.equal(insightPanel(view({state:'failed'})).mode, 'failed');
  assert.equal(insightPanel(view({state:'failed', result})).mode, 'done');
  assert.equal(insightPanel(view({state:'failed', result})).notice, '다시 분석하지 못했어요. 이전 결과를 보여 줘요.');
  assert.equal(insightPanel(view({state:'done', result})).polling, false);
  assert.equal(insightPanel(view({state:'done'})).mode, 'empty');
});

test('공고가 바뀌면 안내를 띄우고 다시 분석을 허용한다', () => {
  const panel = insightPanel(view({state:'done', result, inputChanged:true, refreshable:true}));
  assert.equal(panel.notice, '공고 내용이 바뀌었어요');
  assert.equal(panel.canRefresh, true);
  assert.equal(insightPanel(view({state:'done', result})).notice, null);
});

test('자소서에서 증명할 것을 맨 위에 두고 빈 항목은 뺀다', () => {
  const sections = insightSections(result);
  assert.deepEqual(sections.map(s => s.key), ['essayAngles', 'summary', 'hiringSignals', 'roleReality', 'company', 'caveats']);
  assert.equal(sections[0].title, '자소서에서 증명할 것');
  assert.equal(sections.some(s => s.key === 'voices'), false);
  assert.deepEqual(insightSections({summary:'', essayAngles:[]}), []);
  assert.deepEqual(insightSections(null), []);
});

test('안전하지 않은 링크는 렌더링하지 않는다', () => {
  assert.equal(safeHref('javascript:alert(1)'), null);
  assert.equal(safeHref('data:text/html,<script>1</script>'), null);
  assert.equal(safeHref('  JavaScript:alert(1)'), null);
  assert.equal(safeHref('/relative'), null);
  assert.equal(safeHref('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeHref('http://example.com'), 'http://example.com/');
  assert.equal(safeHref('mailto:a@b.co'), 'mailto:a@b.co');
});

test('실제 저장된 인사이트도 모든 표시 값이 문자열이다', () => {
  const real = JSON.parse(readFileSync(new URL('./fixtures/posting-insight.json', import.meta.url), 'utf8'));
  const sections = insightSections(real);
  assert.ok(sections.length >= 4);
  assert.equal(sections.find(s => s.key === 'company').items[0].text.startsWith('‘모노랩’'), true);
  assert.equal(sections.find(s => s.key === 'caveats').items.length, 3);
  for (const section of sections) for (const item of section.items) {
    assert.equal(typeof item.text, 'string');
    for (const key of ['detail', 'quote']) if (key in item) assert.equal(typeof item[key], 'string');
    assert.ok(item.sourceIds.every(id => typeof id === 'string'));
  }
});
