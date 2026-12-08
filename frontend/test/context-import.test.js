import test from 'node:test';
import assert from 'node:assert/strict';
import {importGuideSteps, isDuplicate, needsCheck, parseImport, shouldShowContextIntro} from '../src/context-import.js';
import {readPreferences, writePreferences} from '../src/preferences.js';

const record = {category:'프로젝트', title:' 재고 중복 배정 해결 ', content:'기능 장애 분석'};

test('앞뒤 설명이 붙은 JSON 코드 블록은 알려진 분류와 제목이 있는 항목만 읽는다', () => {
  const input = '정리했어요\n```json\n' + JSON.stringify({items:[record, {...record, category:'취미'}, {...record,title:' '}]}) + '\n```\n끝';
  const {items, skipped, error} = parseImport(input);
  assert.equal(error, ''); assert.equal(skipped, 2); assert.equal(items.length, 1);
  assert.equal(items[0].category, 'project'); assert.equal(items[0].title, '재고 중복 배정 해결');
  assert.equal(items[0].content, '기능 장애 분석');
});

test('설명 속 배열과 영어 분류를 읽고 긴 내용은 표시하며 새 미리보기에는 새로운 식별자를 쓴다', () => {
  const input = '결과 ' + JSON.stringify([{...record, category:'project', content:'가'.repeat(4001)}]) + ' 입니다.';
  const first = parseImport(input).items[0];
  assert.equal(first.content.length, 4000); assert.equal(first.truncated, true);
  assert.notEqual(parseImport(input).items[0].clientId, first.clientId);
  assert.match(parseImport('그냥 글이에요').error, /형식을 읽지 못했어요/);
});

test('기간·수치와 같은 분류에 이미 있는 제목을 확인한다', () => {
  assert.equal(needsCheck({...record, result:'p95 820ms → 140ms'}), true);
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
  assert.equal(shouldShowContextIntro(empty, readPreferences(storage, 'first')), false);
  const other = readPreferences(storage, 'other');
  assert.equal(shouldShowContextIntro(empty, other), true);
  for (const state of [{items:[record]}, {isPending:true}, {isError:true}]) {
    assert.equal(shouldShowContextIntro({...empty,...state}, other), false);
  }
  assert.deepEqual(importGuideSteps, ['프롬프트를 복사해요','쓰던 AI에 붙여 넣어요','AI의 답을 복사해요','붙여 넣고 남길 항목만 골라요']);
});

test('대괄호 머리말과 꼬리말 사이에서 실제 맥락 객체와 배열을 읽는다', () => {
  const item = {...record, content:'기호 ]와 "문장"을 [검토]했다'};
  for (const payload of [{items:[item]}, [item]]) {
    const input = '[경력 요약]\n' + JSON.stringify(payload) + '\n[끝]';
    const {items, error} = parseImport(input);
    assert.equal(error, '');
    assert.deepEqual(items.map(row => row.content), [item.content]);
  }
});
