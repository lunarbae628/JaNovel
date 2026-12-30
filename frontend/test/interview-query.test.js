import {test} from 'node:test';
import assert from 'node:assert/strict';
import {interviewApi, interviewBody, createInterviewEditor, appendPracticeRecord} from '../src/interview-query.js';
const view = (version=4, answer='원문') => ({version, source:'그대로', questions:[{id:'q1',prompt:'질문',answer,hasRecording:true}],records:[]});
test('회차 정보가 저장 응답에서 빠지면 다른 회차로 섞지 않고 입력을 유지한다',async()=>{
  const editor=createInterviewEditor({save:async()=>view(5)},7,view());
  editor.change(v=>({...v,questions:[{...v.questions[0],roundId:'second'}]}));
  assert.equal(interviewBody(editor.value()).questions[0].roundId,'second');
  await assert.rejects(editor.flush(),{code:'INTERVIEW_ROUND_UNSUPPORTED'});
  assert.equal(editor.unsaved(),true);
  assert.equal(editor.value().questions[0].roundId,'second');
});
test('답변 A 저장 중 B·C 입력은 A와 C만 버전 4·5로 저장하고 재조회로 덮지 않는다', async () => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers(), calls = [];
  const api = interviewApi(async (method,path,body,version) => {
    calls.push({method,path,body,version});
    if (calls.length === 1) {started.resolve(); await gate.promise;}
    return {body:{...body,version:version+1}};
  });
  const editor = createInterviewEditor(api, 7, view());
  const edit = answer => editor.change(v => ({...v,questions:v.questions.map(q => ({...q,answer}))}));
  edit('A'); const saving = editor.flush(); await started.promise;
  edit('B'); edit('C'); editor.receive(view(5,'다른 탭'));
  assert.equal(editor.value().questions[0].answer,'C');
  gate.resolve(); await saving;
  assert.deepEqual(calls.map(c => [c.body.questions[0].answer,c.version]),[['A',4],['C',5]]);
  assert.equal(calls[0].body.questions[0].hasRecording,undefined);
  assert.equal(calls[1].body.source,'그대로');
});
test('일반 실패 후 최신 입력을 재시도하고 질문 이동 전에 flush하면 입력이 저장된다', async () => {
  let fail = true; const bodies = [];
  const editor = createInterviewEditor({save:async (id,body,version) => {
    if (fail) throw new Error('연결 실패'); bodies.push(body); return {...body,version:version+1};
  }},7,view());
  editor.change(v => ({...v,questions:v.questions.map(q => ({...q,answer:'마지막 입력'}))}));
  await assert.rejects(editor.flush());
  fail = false; await editor.flush();
  assert.equal(bodies.at(-1).questions[0].answer,'마지막 입력');
  editor.change(v => ({...v,source:'이동 전 입력'})); await editor.flush();
  assert.equal(bodies.at(-1).source,'이동 전 입력');
});
test('충돌 뒤 입력을 보존하고 명시적으로 다시 불러오면 새 버전으로 저장한다', async () => {
  let conflict = true; const versions = [];
  const editor = createInterviewEditor({save:async (id,body,version) => {
    versions.push(version); if(conflict)throw Object.assign(new Error('충돌'),{status:409}); return {...body,version:version+1};
  }},7,view());
  editor.change(v=>({...v,source:'내 입력'})); await assert.rejects(editor.flush());
  editor.change(v=>({...v,source:'나중 입력'})); await assert.rejects(editor.flush());
  assert.deepEqual(versions,[4]); assert.equal(editor.value().source,'나중 입력');
  conflict=false; editor.reset(view(7)); editor.change(v=>({...v,source:'다시 작성'})); await editor.flush();
  assert.deepEqual(versions,[4,7]);
});
test('연습 종료를 재시도해도 같은 ID의 기록은 하나만 남는다', () => {
  const record={id:'r1',createdAt:'2026-12-04T00:00:00Z',duration:10,questions:[{id:'q1',prompt:'질문'}],note:''};
  const once=appendPracticeRecord(view(),record);
  assert.deepEqual(appendPracticeRecord(once,record).records,[record]);
});

test('다시 불러온 뒤 늦게 끝난 옛 저장 응답은 새 편집값을 덮지 않는다', async () => {
  const gate=Promise.withResolvers(), started=Promise.withResolvers();
  const editor=createInterviewEditor({save:async(id,body,version)=>{started.resolve();await gate.promise;return {...body,version:version+1};}},7,view());
  editor.change(v=>({...v,source:'옛 저장'})); const saving=editor.flush(); await started.promise;
  editor.reset(view(7)); gate.resolve(); await saving;
  assert.equal(editor.value().version,7); assert.equal(editor.value().source,'그대로');
  assert.equal(editor.saved().version,7);
});

test('같은 계정에서 화면을 나갔다 돌아와도 미저장 입력을 유지하고 계정 종료 때 폐기한다', async () => {
  const {createInterviewSessions}=await import('../src/interview-query.js');
  const sessions=createInterviewSessions();
  const editor=sessions.open(7,()=>createInterviewEditor({},7,view()));
  editor.change(v=>({...v,source:'이동 직전 입력'}));
  sessions.open(8,()=>createInterviewEditor({},8,view()));
  assert.equal(sessions.open(7,()=>{throw new Error('다시 만들면 안 됨');}).value().source,'이동 직전 입력');
  sessions.dispose();
  assert.notEqual(sessions.open(7,()=>createInterviewEditor({},7,view())),editor);
});

test('화면 안 이동은 저장이 지연되거나 충돌해도 마지막 입력을 큐에 넣고 바로 진행한다', async () => {
  const {leaveInterview}=await import('../src/interview-query.js');
  const gate=Promise.withResolvers(), order=[];
  leaveInterview(()=>{order.push('queue');return gate.promise;},path=>order.push(path),'/next');
  assert.deepEqual(order,['queue','/next']); gate.reject(Object.assign(Error('충돌'),{status:409})); await Promise.resolve();
});

test('녹음 갱신은 답변과 저장 기준 버전을 유지하고 녹음 여부만 바꾼다',()=>{
  const editor=createInterviewEditor({},7,view());
  editor.change(v=>({...v,source:'편집 중'}));editor.recordingChanged('q1',false);
  assert.equal(editor.value().source,'편집 중');assert.equal(editor.value().questions[0].hasRecording,false);
  assert.equal(editor.saved().version,4);
});
test('면접 저장 가능 용량은 키워드·메모·이스케이프까지 포함한 실제 UTF-8 본문으로 계산한다',async()=>{
  const {interviewRemainingBytes}=await import('../src/interview-query.js');
  const initial=view(1,'한글😀"\n');
  const record={id:'r',note:'기록',duration:1,createdAt:'2026-12-16T00:00:00Z',questions:initial.questions};
  const changed={...initial,questions:[...initial.questions,{id:'q2',prompt:'두 번째',answer:'',answerFlow:['단계']}],
    records:[record,{...record,id:'r2'}]};
  for(const value of [initial,changed,{...changed,questions:[],records:[]}]) {
    assert.equal(interviewRemainingBytes(value),2*1024*1024-Buffer.byteLength(JSON.stringify(interviewBody(value))));
  }
});

test('면접 본문 2 MiB 경계까지 허용하고 초과한 답변과 연습 기록은 보내지 않는다',async()=>{
  let calls=0;
  const api=interviewApi(async()=>{calls++;return {body:{}};});
  const full={source:'',questions:Array.from({length:59},(_,i)=>({id:'q'+i,prompt:'질문',answer:i?'가'.repeat(12000):''})),records:[]};
  const extra=2*1024*1024-Buffer.byteLength(JSON.stringify(interviewBody(full)));
  const exact={...full,questions:[{...full.questions[0],answer:'a'.repeat(extra)},...full.questions.slice(1)]};
  await api.save(1,exact,1);
  await assert.rejects(api.save(1,{...exact,source:'a'},2),{status:413});
  assert.equal(calls,1);
  assert.throws(()=>appendPracticeRecord(exact,{id:'r',questions:exact.questions}),/2 MiB/);
  assert.equal(exact.records.length,0);
});

test('면접 화면 이탈 시 기존 버전으로 한 번만 저장하며 다음 일반 저장에는 keepalive를 넘기지 않는다',async()=>{
  const calls=[];
  const editor=createInterviewEditor(interviewApi(async(method,path,body,version,options)=>{
    calls.push([version,Boolean(options?.keepalive)]);
    return {body:{...body,version:version+1}};
  }),1,view());
  editor.change(v=>({...v,source:'변경'}));
  await Promise.all([editor.flush({keepalive:true}),editor.flush({keepalive:true})]);
  editor.change(v=>({...v,source:'후속 변경'}));
  await editor.flush();
  assert.deepEqual(calls,[[4,true],[5,false]]);
});

test('탭을 숨길 때 전송이 실패하면 같은 입력 재시도는 일반 저장으로 인증 갱신을 허용한다',async()=>{
  const attempts=[];
  const editor=createInterviewEditor(interviewApi(async(method,path,body,version,options)=>{
    attempts.push([version,Boolean(options?.keepalive)]);
    if(attempts.length===1)throw Object.assign(new Error('갱신 필요'),{status:401});
    return {body:{...body,version:version+1}};
  }),1,view());
  editor.change(v=>({...v,source:'저장할 입력'}));
  await assert.rejects(editor.flush({keepalive:true}),{status:401});
  await editor.flush();
  assert.deepEqual(attempts,[[4,true],[4,false]]);
  assert.equal(editor.unsaved(),false);
});

test('면접 준비 저장 요청에는 질문의 참고 내용(basis)을 보내지 않는다', () => {
  const body = interviewBody({source:'', questions:[{id:'q1',prompt:'질문',basis:'예전 값',answer:'답',hasRecording:false}], records:[]});
  assert.deepEqual(body.questions, [{id:'q1',prompt:'질문',answer:'답'}]);
});

test('질문별 답변 흐름과 명시적으로 비운 배열을 저장하고 연습 기록에는 넣지 않는다', () => {
  const questions = [
    {id:'q1',prompt:'첫째',answer:'내 글',answerFlow:['장애 확인','보상 처리']},
    {id:'q2',prompt:'둘째',answer:'',answerFlow:[]},
  ];
  const body = interviewBody({source:'',questions,records:[{id:'r',questions}]});
  assert.deepEqual(body.questions, questions);
  assert.deepEqual(body.records[0].questions[0], {id:'q1',prompt:'첫째'});
});

test('키워드 내용과 순서가 같으면 구버전 응답에도 본문만 저장한 것으로 처리한다', async () => {
  const initial=view();
  initial.questions[0].answerFlow=['문제','해결'];
  const editor=createInterviewEditor({save:async()=>view(5,'본문만 수정')},7,initial);
  editor.change(v=>({...v,questions:[{...v.questions[0],answer:'본문만 수정',answerFlow:['문제','해결']}]}));
  await editor.flush();
  assert.equal(editor.saved().questions[0].answer,'본문만 수정');
  assert.equal(editor.unsaved(),false);
});

test('본문 저장 중 구버전 서버로 바뀌어도 대기 중인 키워드 삭제를 저장 완료로 보지 않는다', async () => {
  const initial=view();
  initial.questions[0].answerFlow=['기존'];
  const gate=Promise.withResolvers();
  const editor=createInterviewEditor({save:async(id,body,version)=>{
    await gate.promise;
    return view(version+1,'본문 수정');
  }},7,initial);
  editor.change(v=>({...v,questions:[{...v.questions[0],answer:'본문 수정'}]}));
  const saving=editor.flush();
  editor.change(v=>({...v,questions:[{...v.questions[0],answerFlow:[]}]}));
  gate.resolve();
  await assert.rejects(saving,{code:'ANSWER_FLOW_UNSUPPORTED'});
  assert.deepEqual(editor.value().questions[0].answerFlow,[]);
  assert.ok(editor.unsaved());
});

test('지원 기록을 삭제하면 해당 면접의 대기 입력과 늦게 온 저장 응답만 버린다', async () => {
  const {createInterviewSessions}=await import('../src/interview-query.js');
  const sessions=createInterviewSessions(), gate=Promise.withResolvers(), started=Promise.withResolvers();
  const requests=[], saved=[];
  const editor=sessions.open(7,()=>createInterviewEditor({save:async(id,body)=>{
    requests.push(body.source);started.resolve();await gate.promise;return view(5);
  }},7,view(),{onSaved:value=>saved.push(value)}));
  const other=sessions.open(8,()=>createInterviewEditor({},8,view()));
  other.change(v=>({...v,source:'다른 지원 건'}));
  editor.change(v=>({...v,source:'보내는 중'}));
  const saving=editor.flush();
  await started.promise;
  editor.change(v=>({...v,source:'대기 중'}));
  sessions.remove(7);
  gate.resolve();await saving;
  assert.deepEqual(requests,['보내는 중']);
  assert.deepEqual(saved,[]);
  assert.ok(sessions.unsaved());
  assert.equal(sessions.open(8).value().source,'다른 지원 건');
  sessions.remove(8);
  assert.equal(sessions.unsaved(),false);
});

for (const answerFlow of [['새 키워드'], []]) {
  test('서버가 키워드 '+(answerFlow.length?'변경을':'삭제를')+' 무시하면 입력을 보존하고 응답 버전으로 재시도한다', async () => {
    const versions=[];
    const initial=view();
    initial.questions[0].answerFlow=['기존'];
    const editor=createInterviewEditor({save:async(id,body,version)=>{
      versions.push(version);
      return versions.length===1 ? view(5) : {...body,version:6};
    }},7,initial);
    editor.change(v=>({...v,questions:[{...v.questions[0],answerFlow}]}));
    await assert.rejects(editor.flush(),{code:'ANSWER_FLOW_UNSUPPORTED'});
    editor.receive(view(7,'다른 탭'));
    assert.deepEqual(editor.value().questions[0].answerFlow,answerFlow);
    await editor.flush();
    assert.deepEqual(versions,[4,5]);
    assert.deepEqual(editor.saved().questions[0].answerFlow,answerFlow);
  });
}

test('면접 키워드 추출은 AI 자리 대기를 포함해 50초까지 기다린다', async () => {
  let options;
  const api = interviewApi(async (method, path, body, version, given) => {
    options = given;
    return {body:{answerFlow:['부분 실패']}};
  });
  assert.deepEqual(await api.suggestFlow(3, '답변'), ['부분 실패']);
  assert.equal(options.timeoutMs, 50_000);
});

test('질문 생성은 현재 회차와 선택한 자료만 요청하며 사용자가 취소할 수 있다',async()=>{
  const sent=[];
  const api=interviewApi(async(...params)=>{sent.push(params);return {body:{questions:[{prompt:'질문'}]}}});
  const signal=new AbortController().signal;
  assert.deepEqual(await api.suggestQuestions(1,{roundId:'r2',useSubmissions:false},signal),[{prompt:'질문'}]);
  assert.deepEqual(sent[0].slice(0,3),['POST','/api/applications/1/interview/suggestions',{roundId:'r2',useSubmissions:false}]);
  assert.equal(sent[0][4].signal,signal);
  // 모델 응답(75초)과 자리 대기(최대 15초)가 모두 끝나기 전에 브라우저가 끊지 않는다.
  assert.ok(sent[0][4].timeoutMs > 90_000);
  await api.saveResume(1,'경력',3);
  assert.deepEqual(sent[1].slice(0,4),['PUT','/api/applications/1/interview/resume',{body:'경력'},3]);
});
