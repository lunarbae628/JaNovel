import {test} from 'node:test';
import assert from 'node:assert/strict';
import {interviewApi, interviewBody, createInterviewEditor, appendPracticeRecord} from '../src/interview-query.js';
const view = (version=4, answer='원문') => ({version, source:'그대로', questions:[{id:'q1',prompt:'질문',answer,hasRecording:true}],records:[]});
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
