import test from 'node:test';
import assert from 'node:assert/strict';
import {asExperience} from '../src/experiences.js';
import {relatedExperiences} from '../src/experience-recommend.js';
import {acceptItems, exampleDraft, nextStep, posting, samples} from '../preview/flow.js';

const a = {clientId:'one', category:'project', title:'상품 검색 개선', action:'인덱스를 적용했다.', result:'140ms로 단축했다.'};
const b = {clientId:'two', category:'experience', title:'동아리 운영', result:'리뷰를 진행했다.'};

test('받은 경험이 있으면 연결 안내보다 확인을 우선하고 연결한 AI는 다시 등록하지 않는다', () => {
  assert.equal(nextStep([], ''), 'choose');
  assert.equal(nextStep([], 'Claude'), 'request');
  assert.equal(nextStep([a], 'Claude'), 'review');
  assert.equal(nextStep([a], ''), 'review');
});

test('선택한 경험만 옮기고 나머지는 받은 경험에 남긴다', () => {
  const result = acceptItems([a,b], ['two'], []);
  assert.deepEqual(result.saved, [b]);
  assert.deepEqual(result.inbox, [a]);
  assert.deepEqual(acceptItems([a], ['one'], result.saved).saved, [b,a]);
});

test('AI 초안 예시에는 고른 경험의 내용만 들어간다', () => {
  const draft = exampleDraft([a,b], ['one']);
  assert.match(draft, /인덱스/);
  assert.match(draft, /140ms/);
  assert.doesNotMatch(draft, /동아리|리뷰/);
  assert.equal(exampleDraft([b], ['one']), '');
});

test('다른 경험을 붙여넣으면 예시 인물의 수치나 활동을 끼워 넣지 않는다', () => {
  const draft = exampleDraft([{clientId:'p', title:'작은 도서관', content:'책을 정리했습니다.'}], ['p']);
  assert.match(draft, /책을 정리했습니다/);
  assert.doesNotMatch(draft, /820ms|140ms|인덱스/);
});

test('예시 공고의 성능 문항은 검색 개선을, 협업 문항은 팀 리뷰를 먼저 추천한다', () => {
  const best = posting.questions.map(q => relatedExperiences(samples.map(asExperience),posting,q)[0]);
  assert.deepEqual(best.map(item => item.experience.title), ['상품 검색 속도 개선','팀 코드 리뷰 방식 개선']);
  assert.ok(best[0].reasons.includes('응답 시간'));
  assert.ok(best[1].reasons.includes('리뷰'));
});
