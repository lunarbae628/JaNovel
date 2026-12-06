import {test} from 'node:test';
import assert from 'node:assert/strict';
import {QueryClient} from '@tanstack/react-query';
import {interviewApi, interviewListOptions, interviewList, interviewAddressState, interviewPreparationList} from '../src/interview-query.js';
for(const count of [1,20])test(`지원 건 ${count}개의 목록은 GET 한 번이며 상세를 받지 않는다`,async()=>{
  const apps=Array.from({length:count},(_,i)=>({id:i+1,events:[]}));
  const calls=[];const api=interviewApi(async(method,path)=>{calls.push(path);return {body:apps.map(a=>({applicationId:a.id,questionCount:2,records:[]}))};});
  const client=new QueryClient(); const rows=await client.fetchQuery(interviewListOptions(api));
  assert.equal(interviewList(apps,rows).length,count); assert.deepEqual(calls,['/api/interviews']);client.clear();
});
test('지운 지원 건은 목록에서 제외하고 질문 수·기록 요약과 날짜 미정 일정을 보존한다',()=>{
  const apps=[{id:1,events:[{id:'e',date:'',type:'면접'}]}];
  const rows=[{applicationId:1,questionCount:2,records:[{id:'r',createdAt:'2026-12-05T00:00:00Z',duration:10}]},{applicationId:2,questionCount:5,records:[]}];
  const list=interviewList(apps,rows);assert.equal(list.length,1);assert.equal(list[0].questionCount,2);assert.equal(list[0].application.events[0].date,'');assert.equal(list[0].records[0].id,'r');
});
test('면접 주소에서 서버 번호가 있는 지원 건을 바로 연다',()=>{
  assert.equal(interviewAddressState(undefined),'notFound');assert.equal(interviewAddressState({id:1}),'ready');
});

test('면접 일정이나 예상 질문이 있는 지원 건만 준비 목록에 표시한다', () => {
  const applications = [
    {id: 1, status: '작성 중', events: []},
    {id: 2, status: '지원 취소', events: [{id: 'added', type: '면접', date: '', time: ''}]},
    {id: 3, status: '관심', events: []},
    {id: 4, status: '기술 면접', events: [{id: 'task', type: '과제', date: '2026-12-07', time: ''}]},
  ];
  const rows = [{applicationId: 3, questionCount: 1, records: []}];

  const prepared = interviewPreparationList(interviewList(applications, rows));
  assert.deepEqual(prepared.map(item => item.application.id), [2, 3]);
  assert.equal(prepared[0].events[0].id, 'added');
  assert.equal(prepared[1].questionCount, 1);
});
