import test from 'node:test';
import assert from 'node:assert/strict';
import {asExperience, contextApi, experienceItems, filterContext, groupContext} from '../src/context-items.js';
import {serverRequest} from '../src/server-api.js';
import {serverErrorKind} from '../src/server-errors.js';

test('맥락 목록은 경험부터 분류 순서로 묶고 빈 분류는 생략한다', () => {
  const school = {category:'education', title:'학력'};
  const job = {category:'experience', title:'인턴'};
  assert.deepEqual(groupContext([school, job]), [
    {category:'experience', label:'경험', items:[job]}, {category:'education', label:'학력', items:[school]},
  ]);
});

test('새 맥락의 생성 버전은 0이고 이미 있는 식별자는 저장 충돌로 안내한다', async () => {
  const api = contextApi(serverRequest(async (url, init) => {
    assert.equal(url, '/api/context-items/ctx-1');
    assert.equal(init.headers['If-Match'], '"0"');
    assert.equal(JSON.parse(init.body).clientId, undefined);
    return Response.json({error:'CONTEXT_CONFLICT'}, {status:409});
  }));
  await assert.rejects(api.save({clientId:'ctx-1', category:'skill', title:'Java'}, 0), error => serverErrorKind(error) === 'conflict');
});

test('경험 글은 값이 있는 기관·기간·역할·내용·결과만 순서대로 담는다', () => {
  const item = {clientId:'c', category:'project', title:'검색 개선', period:'2025년', content:'검색 추가', result:'오류 감소'};
  assert.deepEqual(asExperience(item), {id:'c', title:'검색 개선', text:'기간: 2025년\n내용: 검색 추가\n결과: 오류 감소', result:'오류 감소'});
  assert.deepEqual(experienceItems([{category:'style'}, item, {category:'goal'}]), [item]);
});

test('맥락 검색은 선택한 분류 안에서 제목·기관·기간·역할·내용·결과를 찾고 목록 순서를 유지한다', () => {
  const items = [
    {category:'project', title:'기록 도구', organization:'JaNovel', result:'p95 140ms'},
    {category:'experience', title:'기록 이전', period:'겨울', role:'기획', content:'JaNovel'},
    {category:'project', title:'다른 일'},
  ];
  assert.deepEqual(filterContext(items, '', '  JANOVEL '), items.slice(0,2));
  assert.deepEqual(filterContext(items, 'project', '140ms'), [items[0]]);
  for (const word of ['기록','겨울','기획']) assert.deepEqual(filterContext(items, 'experience', word), [items[1]]);
  assert.deepEqual(filterContext(items, 'project', ''), [items[0],items[2]]);
});
