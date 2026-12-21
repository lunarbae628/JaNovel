import test from 'node:test';
import assert from 'node:assert/strict';
import {importGuideSteps, importPrompt, isDuplicate, needsCheck, parseImport, shouldShowExperienceIntro} from '../src/experience-import.js';
import {requestPrompt, tasks} from '../src/mcp-guide.js';
import {readPreferences, writePreferences} from '../src/preferences.js';

const record = {category:'프로젝트', title:' 재고 중복 배정 해결 ', role:' 서비스 운영 ', content:'기능 장애 분석'};
const exampleJson = importPrompt.slice(importPrompt.indexOf('{"items"'));

test('연결과 붙여넣기 모두 대화 전반과 접근 가능한 외부 자료에서 활동별 세부 경험을 찾도록 요청한다', () => {
  const task = tasks.find(item => item.scope === 'experiences.import');
  const connected = requestPrompt(task, [[task.scope]]);
  for (const prompt of [connected, importPrompt]) {
    assert.match(prompt, /이전 대화 전체/);
    assert.match(prompt, /접근할 수 있는.*Notion/);
    assert.match(prompt, /여러 번 검색/);
    assert.match(prompt, /시기마다.*갈등.*피드백/);
    assert.match(prompt, /과제.*발표.*평가/);
    assert.match(prompt, /활동 목록과 대조.*몰렸.*검색어를 바꿔 다시/);
    assert.match(prompt, /같은 활동.*따로/);
    assert.match(prompt, /선택한 이유/);
    assert.match(prompt, /확인한 방법/);
  }
  assert.match(connected, /JaNovel.*받은 경험/);
  assert.doesNotMatch(importPrompt, /JaNovel.*보내/);
});

test('붙여넣기 예시를 읽으면 같은 활동에서 다른 판단을 내린 두 경험을 따로 고를 수 있다', () => {
  const {items, skipped, error} = parseImport(exampleJson);
  assert.equal(error, '');
  assert.equal(skipped, 0);
  assert.equal(items.length, 2);
  assert.equal(isDuplicate(items[0], [items[1]]), false);
  for (const item of items) {
    assert.ok(item.situation && item.task && item.action && item.result);
    assert.equal(item.truncated, false);
  }
});

test('붙여넣기 예시에서 측정 조건과 전후 수치가 있는 결과와 관찰로 확인한 결과를 구분해 읽는다', () => {
  const {items} = parseImport(exampleJson);
  const measured = items.find(item => /\d+명/.test(item.result));
  assert.ok(measured);
  assert.match(measured.result, /\d+분.*\d+명.*\d+명/);
  assert.equal(needsCheck(measured), true);
  assert.ok(items.some(item => item.result && !needsCheck(item)));
});

test('앞뒤 설명이 붙은 JSON 코드 블록은 알려진 분류와 제목이 있는 항목만 읽는다', () => {
  const input = '정리했어요\n```json\n' + JSON.stringify({items:[record, {...record, category:'취미'}, {...record,title:' '}]}) + '\n```\n끝';
  const {items, skipped, error} = parseImport(input);
  assert.equal(error, ''); assert.equal(skipped, 2); assert.equal(items.length, 1);
  assert.equal(items[0].category, 'project'); assert.equal(items[0].title, '재고 중복 배정 해결');
  assert.equal(items[0].task, '서비스 운영'); assert.equal(items[0].action, '기능 장애 분석');
});

test('설명 속 배열과 영어 분류를 읽고 긴 내용은 표시하며 새 미리보기에는 새로운 식별자를 쓴다', () => {
  const input = '결과 ' + JSON.stringify([{...record, category:'project', action:'가'.repeat(3001)}]) + ' 입니다.';
  const first = parseImport(input).items[0];
  assert.equal(first.action.length, 3000); assert.equal(first.truncated, true);
  assert.notEqual(parseImport(input).items[0].clientId, first.clientId);
  assert.match(parseImport('그냥 글이에요').error, /형식을 읽지 못했어요/);
});

test('기간·수치와 같은 분류에 이미 있는 제목을 확인한다', () => {
  assert.equal(needsCheck({...record, category:'project', result:'p95 820ms → 140ms'}), true);
  assert.equal(needsCheck({...record, period:'올봄'}), true);
  assert.equal(needsCheck(record), false);
  const existing = [{category:'project', title:'  재고 중복 배정  해결'}];
  assert.equal(isDuplicate({...record, category:'project'}, existing), true);
  assert.equal(isDuplicate({...record, category:'experience'}, existing), false);
});

test('첫 안내는 빈 목록을 읽은 뒤 한 번 뜨며 닫기 설정은 계정마다 따로 남는다', () => {
  const data = new Map();
  const storage = {getItem:key => data.get(key), setItem:(key,val) => data.set(key,val)};
  const empty = {items:[], isPending:false, isError:false};
  writePreferences(storage, 'first', {contextIntroClosed:true});
  assert.equal(shouldShowExperienceIntro(empty, readPreferences(storage, 'first')), false);
  const other = readPreferences(storage, 'other');
  assert.equal(shouldShowExperienceIntro(empty, other), true);
  for (const state of [{items:[record]}, {isPending:true}, {isError:true}]) {
    assert.equal(shouldShowExperienceIntro({...empty,...state}, other), false);
  }
  assert.deepEqual(importGuideSteps, ['프롬프트를 복사해요','쓰던 AI에 붙여 넣어요','AI의 답을 복사해요','붙여 넣고 남길 항목만 골라요']);
});

test('대괄호 머리말과 꼬리말 사이에서 실제 경험 객체와 배열을 읽는다', () => {
  const item = {...record, content:'기호 ]와 "문장"을 [검토]했다'};
  for (const payload of [{items:[item]}, [item]]) {
    const input = '[경력 요약]\n' + JSON.stringify(payload) + '\n[끝]';
    const {items, error} = parseImport(input);
    assert.equal(error, '');
    assert.deepEqual(items.map(row => row.action), [item.content]);
  }
});

test('가져오기는 여섯 분류의 해당 칸만 읽고 옛 개인 설정 항목을 건너뛴다', () => {
  const {items, skipped} = parseImport(JSON.stringify({items:[
    {category:'경험', title:'개발', situation:'장애 1건', task:'담당', action:'수정', result:'복구', content:'무시'},
    {category:'학력', title:'학교', content:'전공', task:'무시'},
    {category:'문체 선호', title:'짧게'}, {category:'goal', title:'백엔드'},
  ]}));
  assert.equal(skipped, 2);
  assert.deepEqual(items.map(({clientId, truncated, ...item}) => item), [
    {category:'experience', title:'개발', organization:'', period:'', situation:'장애 1건', task:'담당', action:'수정', result:'복구'},
    {category:'education', title:'학교', organization:'', period:'', content:'전공'},
  ]);
  assert.equal(needsCheck(items[0]), true);
});

test('옛 학력 항목의 역할과 결과도 내용 칸에서 다시 확인할 수 있다', () => {
  const {items} = parseImport(JSON.stringify([{category:'학력', title:'수업', role:'팀장',
    content:'캡스톤', result:'우수상'}]));
  assert.equal(items[0].content, '캡스톤\n역할: 팀장\n결과: 우수상');
});

test('줄 끝 역슬래시와 공백 엔티티가 붙은 복사본도 원래 JSON과 같은 경험을 읽는다', () => {
  const original = {items:[{category:'프로젝트', title:'검색', period:'봄 ~ 여름',
    action:'C:\\temp\\logs에서 "지연"을 확인\n원문에 &#x20; 기호도 있었다.'}]};
  const json = JSON.stringify(original, null, 2);
  const copied = json.replace(/^ /gm, '&#x20;').replace(/~/g, '\\~').replace(/\n/g, '\\\r\n');
  const result = parseImport(copied);
  assert.equal(result.error, '');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].action, original.items[0].action);
  assert.equal(result.items[0].period, original.items[0].period);
  assert.ok(parseImport(copied.slice(0,-1)).error);
  const literal = {category:'기술', title:'경로', content:'폴더 \\~ 및 &#x20;'};
  assert.equal(parseImport(JSON.stringify([literal])).items[0].content, literal.content);
});
