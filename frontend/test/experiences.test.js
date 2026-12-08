import test from 'node:test';
import assert from 'node:assert/strict';
import {asExperience, experienceApi, filterExperiences, groupExperiences} from '../src/experiences.js';
import {serverRequest} from '../src/server-api.js';
import {serverErrorKind} from '../src/server-errors.js';

test('경험 목록은 경험부터 분류 순서로 묶고 빈 분류는 생략한다', () => {
  const school = {category:'education', title:'학력'};
  const job = {category:'experience', title:'인턴'};
  assert.deepEqual(groupExperiences([school, job]), [
    {category:'experience', label:'경험', items:[job]}, {category:'education', label:'학력', items:[school]},
  ]);
});

test('새 경험의 생성 버전은 0이고 이미 있는 식별자는 저장 충돌로 안내한다', async () => {
  const api = experienceApi(serverRequest(async (url, init) => {
    assert.equal(url, '/api/experiences/ctx-1');
    assert.equal(init.headers['If-Match'], '"0"');
    assert.equal(JSON.parse(init.body).clientId, undefined);
    return Response.json({error:'EXPERIENCE_CONFLICT'}, {status:409});
  }));
  await assert.rejects(api.save({clientId:'ctx-1', category:'skill', title:'Java'}, 0), error => serverErrorKind(error) === 'conflict');
});

test('경험 글은 값이 있는 기관·기간·상황·역할·행동·결과만 순서대로 담는다', () => {
  const item = {clientId:'c', category:'project', title:'검색 개선', period:'2025년', action:'검색 추가', result:'오류 감소'};
  assert.deepEqual(asExperience(item), {id:'c', title:'검색 개선', text:'기간: 2025년\n행동: 검색 추가\n결과: 오류 감소', result:'오류 감소'});
});

test('경험 검색은 선택한 분류 안에서 제목·기관·기간·상황·역할·행동·결과를 찾고 목록 순서를 유지한다', () => {
  const items = [
    {category:'project', title:'기록 도구', organization:'JaNovel', result:'p95 140ms'},
    {category:'experience', title:'기록 이전', period:'겨울', task:'기획', action:'JaNovel'},
    {category:'project', title:'다른 일'},
  ];
  assert.deepEqual(filterExperiences(items, '', '  JANOVEL '), items.slice(0,2));
  assert.deepEqual(filterExperiences(items, 'project', '140ms'), [items[0]]);
  for (const word of ['기록','겨울','기획']) assert.deepEqual(filterExperiences(items, 'experience', word), [items[1]]);
  assert.deepEqual(filterExperiences(items, 'project', ''), [items[0],items[2]]);
});

test('내 경험 저장과 가져오기는 현재 분류의 칸만 보내고 출처를 보내지 않는다', async () => {
  const requests = [];
  const api = experienceApi(serverRequest(async (url, init) => {
    requests.push([url, JSON.parse(init.body)]);
    return Response.json({});
  }));
  await api.save({clientId:'one', category:'project', title:'검색 개선', situation:'검색 장애',
    task:'검색 담당', action:'색인 수정', result:'장애 해소', content:'옛 내용', source:'claude'}, 0);
  await api.importItems([{clientId:'two', category:'education', title:'교육', content:'Java',
    action:'옛 행동', source:'chatgpt'}]);
  assert.deepEqual(requests, [
    ['/api/experiences/one', {category:'project', title:'검색 개선', organization:'', period:'',
      situation:'검색 장애', task:'검색 담당', action:'색인 수정', result:'장애 해소'}],
    ['/api/experiences/import', {items:[{clientId:'two', category:'education', title:'교육',
      organization:'', period:'', content:'Java'}]}],
  ]);
});
