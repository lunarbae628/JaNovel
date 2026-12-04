import {test} from 'node:test';
import assert from 'node:assert/strict';
import {QueryClient} from '@tanstack/react-query';
import {interviewApi,interviewListOptions,interviewList,interviewAddressState} from '../src/interview-query.js';
for(const count of [1,20])test(`지원 건 ${count}개의 목록은 GET 한 번이며 상세를 받지 않는다`,async()=>{
  const apps=Array.from({length:count},(_,i)=>({id:'a'+i,server:{id:i+1},events:[]}));
  const calls=[];const api=interviewApi(async(method,path)=>{calls.push(path);return {body:apps.map(a=>({applicationId:a.server.id,questionCount:2,records:[]}))};});
  const client=new QueryClient(); const rows=await client.fetchQuery(interviewListOptions(api));
  assert.equal(interviewList(apps,rows).length,count); assert.deepEqual(calls,['/api/interviews']);client.clear();
});
test('지운 지원 건은 목록에서 제외하고 질문 수·기록 요약과 날짜 미정 일정을 보존한다',()=>{
  const apps=[{id:'a',server:{id:1},events:[{id:'e',date:'',type:'면접'}]}];
  const rows=[{applicationId:1,questionCount:2,records:[{id:'r',createdAt:'2026-12-05T00:00:00Z',duration:10}]},{applicationId:2,questionCount:5,records:[]}];
  const list=interviewList(apps,rows);assert.equal(list.length,1);assert.equal(list[0].questionCount,2);assert.equal(list[0].application.events[0].date,'');assert.equal(list[0].records[0].id,'r');
});
test('면접 주소에서 없는 지원 건과 서버 미연결 지원 건을 구별한다',()=>{
  assert.equal(interviewAddressState(undefined),'notFound');assert.equal(interviewAddressState({id:'a'}),'unlinked');assert.equal(interviewAddressState({server:{id:1}}),'ready');
});
