import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyInterview, isInterview, materialQuestions, patchInterviewQuestion, startPracticeRecord} from '../src/interview.js';

const a = {id: 'a', prompt: '첫 질문', answer: ''};
const b = {id: 'b', prompt: '둘째 질문', answer: '다른 답변'};
const interview = {...emptyInterview(), questions: [a, b]};

test('editing one question leaves the other answer and practice history intact', () => {
  const record = startPracticeRecord('r1', interview.questions, 89, '2026-11-20T12:00:00.000Z');
  const next = patchInterviewQuestion({...interview, records: [record]}, 'a', {answer: '작성한 답변'});
  assert.equal(next.questions[0].answer, '작성한 답변');
  assert.equal(next.questions[1].answer, '다른 답변');
  assert.equal(next.records[0].questions[0].prompt, '첫 질문');
  assert.equal(isInterview(next), true);
});

test('a backup rejects duplicate interview question IDs', () => {
  assert.equal(isInterview({...interview, questions: [a, a]}), false);
});

test('material practice covers each supplied document and records its mode', () => {
  const questions = materialQuestions([
    {kind: '이력서', text: '결제 API에서 중복 요청을 차단하고 지연 시간을 줄였습니다.'},
    {kind: '포트폴리오', text: '재시도 실패를 재현하고 운영 대시보드로 확인했습니다.'},
  ]);
  assert.match(questions[0].prompt, /결제 API에서 중복 요청/);
  assert.match(questions[1].prompt, /재시도 실패를 재현/);
  assert.notEqual(questions[0].id, questions[1].id);
  assert.deepEqual(materialQuestions([{kind: '이력서', text: '이력서\n010-0000-0000'}]), []);
  const record = startPracticeRecord('r1', questions, 10, '2026-11-20T12:00:00.000Z', 'materials');
  assert.equal(record.mode, 'materials');
  assert.equal(isInterview({...interview, records: [record]}), true);
  assert.equal(isInterview({...interview, records: [{...record, mode: 'unknown'}]}), false);
});

test('control characters from PDF text do not leak into questions', () => {
  const [question] = materialQuestions([{kind: '이력서', text: '결제 \u0001 정합성을 검증하고 재시도 경로를 개선했습니다.'}]);
  assert.match(question.prompt, /결제 정합성을 검증하고/);
});

test('빈 새 질문은 보내지 않고 입력한 질문만 목록 끝에 추가한다', async () => {
  const {addQuestionFromDraft}=await import('../src/interview.js');
  assert.equal(addQuestionFromDraft(interview,{prompt:'  '}),null);
  const next=addQuestionFromDraft(interview,{prompt:'새 질문'});
  assert.equal(next.questions.at(-1).prompt,'새 질문'); assert.equal(next.questions.at(-1).answer,'');
  assert.equal(Object.hasOwn(next.questions.at(-1),'basis'),false);
  assert.equal(next.questions.length,3); assert.ok(next.questions.at(-1).id);
});
test('서버 제출본의 문항 번호와 제목, 전체 본문을 자료에 보여 준다', async () => {
  const {materialAnswers}=await import('../src/interview.js');
  const rows=[
    {questionId:31,position:1,prompt:'지원동기',body:'본문 전체\n끝',label:'제출'},
    {questionId:38,position:3,prompt:'경험',body:'경험 전체',label:'최종'},
  ];
  assert.deepEqual(materialAnswers(rows),[
    {questionId:31,number:1,title:'지원동기',text:'본문 전체\n끝',label:'제출'},
    {questionId:38,number:3,title:'경험',text:'경험 전체',label:'최종'},
  ]);
  assert.deepEqual(materialAnswers([]),[]);
});

test('새 질문의 문구보다 먼저 적은 답변도 보존한다',async()=>{
  const {addQuestionFromDraft}=await import('../src/interview.js');
  assert.equal(addQuestionFromDraft(interview,{prompt:'새 질문',answer:'먼저 쓴 답변'}).questions.at(-1).answer,'먼저 쓴 답변');
});

test('질문 수정은 앞뒤 공백을 지우며 빈 제목이면 기존 질문을 보존한다', async () => {
  const {settlePrompt} = await import('../src/interview.js');
  assert.equal(settlePrompt('  수정한 질문  ', '기존 질문'), '수정한 질문');
  assert.equal(settlePrompt('   ', '기존 질문'), '기존 질문');
});

test('회사 목록은 진행 중이거나 다가올 면접을 먼저 두고 지난 면접을 다음 면접에 포함하지 않는다', async () => {
  const {interviewDirectory} = await import('../src/interview.js');
  const row = (id, day, endDate) => ({
    application: {id, events: [{type: '면접', date: day, time: '12:00', endDate}]}, questionCount: 0,
  });
  const rows = [row(1, '2026-10-01'), row(2, ''), row(3, '2026-12-09'), row(4, '2026-12-05', '2026-12-07')];
  const {companies, upcoming} = interviewDirectory(rows, '2026-12-06');
  assert.deepEqual(companies.map(row => row.application.id), [4, 3, 1, 2]);
  assert.equal(upcoming.application.id, 4);
  assert.equal(interviewDirectory([rows[0], rows[1]], '2026-12-06').upcoming, undefined);
});

test('회차를 지정하지 않으면 최근 추가한 날짜 미정 면접을 열고, 이전 질문 링크와 삭제된 회차도 구분한다', async () => {
  const {interviewRoundView}=await import('../src/interview.js');
  const application={events:['one','two'].map(id=>({id,title:'면접',type:'면접',date:''})),
    interview:{questions:[{id:'old'},{id:'new',roundId:'two'},{id:'kept',roundId:'gone'}]}};
  const ids=search=>interviewRoundView(application,new URLSearchParams(search)).questions.map(q=>q.id);
  assert.deepEqual(ids(''),['new']);
  assert.deepEqual(ids('question=old'),['old']);
  assert.deepEqual(ids('round=one'),['old']);
  assert.deepEqual(ids('round=gone'),['kept']);
});

test('선택한 회차의 질문만 옮기고 답변과 녹음, 다른 회차의 위치와 연습 기록을 유지한다', async () => {
  const {interviewRoundView, reorderInterviewQuestions} = await import('../src/interview.js');
  const {interviewBody} = await import('../src/interview-query.js');
  const first = {...a, answer:'수정한 답변', answerFlow:['원인', '해결'], hasRecording:true};
  const other = {...b, roundId:'two'};
  const third = {id:'c', prompt:'세 번째', answer:'', roundId:'one'};
  const fourth = {id:'d', prompt:'네 번째', answer:'', roundId:'one'};
  const record = startPracticeRecord('r', [first, third], 10, '2026-12-22T10:00:00Z');
  const current = {...interview, questions:[first, other, third, fourth], records:[record]};
  const next = reorderInterviewQuestions(current, ['d', 'a', 'c']);
  assert.deepEqual(next.questions, [fourth, other, first, third]);
  assert.deepEqual(current.questions, [first, other, third, fourth]);
  assert.deepEqual(next.records[0].questions.map(item => item.id), ['a', 'c']);
  const events = ['one','two'].map(id => ({id, title:'면접', type:'면접', date:''}));
  const saved = {events, interview:interviewBody(next)};
  assert.deepEqual(interviewRoundView(saved, new URLSearchParams('round=one')).questions.map(item => item.id), ['d', 'a', 'c']);
  assert.deepEqual(interviewRoundView(saved, new URLSearchParams('round=two')).questions, [other]);
});

test('순서를 정하는 중 질문이 삭제되어도 다른 질문을 잃거나 삭제한 질문을 되살리지 않는다', async () => {
  const {reorderInterviewQuestions} = await import('../src/interview.js');
  assert.equal(reorderInterviewQuestions(interview, ['b','missing','a']), interview);
});

test('준비 회사 목록은 일정이나 질문이 있어야 표시하고 연습 기록만 있는 회사는 제외한다', async () => {
  const {interviewDirectory} = await import('../src/interview.js');
  const row = (id, questionCount) => ({application: {id, status: '작성 중', events: []}, records: [{}], questionCount});
  const {companies} = interviewDirectory([row(1, 0), row(2, 1)], '2026-12-06');
  assert.deepEqual(companies.map(item => item.application.id), [2]);
});

test('모의면접 자료 추가는 문항 요약에서 각 문항의 활성 작성 본문만 조회한다', async () => {
  const {practiceWritingText} = await import('../src/interview.js');
  const questions = [{id: 11, prompt: '첫 문항'}, {id: 22, prompt: '둘째 문항'}];
  const histories = new Map([
    [11, {activeVersionId: 2, versions: [{id: 1, draft: {body: '다른 버전'}}, {id: 2, draft: {body: '선택한 버전 본문'}}]}],
    [22, {activeVersionId: null, versions: [{id: 3, draft: {body: '다음 문항의 본문'}}]}],
  ]);
  assert.equal(await practiceWritingText(questions, id => histories.get(id)), '선택한 버전 본문\n다음 문항의 본문');
});

test('199개에서는 마지막 질문을 추가하고 편집 중 이미 200개가 됐으면 더 추가하지 않는다',async()=>{
  const {addQuestionFromDraft}=await import('../src/interview.js');
  const full=addQuestionFromDraft({...interview,questions:Array(199).fill(a)},{prompt:'마지막 질문'});
  assert.equal(full.questions.length,200);
  assert.equal(addQuestionFromDraft(full,{prompt:'초과 질문'}),null);
});

test('선택한 질문만 현재 회차에 추가하고 같은 회차의 중복과 다른 회차의 녹음을 보존한다', async () => {
  const {appendSuggestedQuestions} = await import('../src/interview.js');
  const original = {...interview, questions:[{...a, roundId:'first', hasRecording:true}, {...b, roundId:'second'}]};
  const next = appendSuggestedQuestions(original, 'second', [original.questions[1]], ['둘째 질문?', '첫 질문', '첫 질문 ?']);
  assert.equal(next.questions.length,3);
  assert.equal(next.questions[0],original.questions[0]);
  assert.equal(next.questions[1],original.questions[1]);
  assert.equal(next.questions[2].roundId,'second');
  assert.equal(next.questions[2].prompt,'첫 질문');
  assert.equal(next.questions[2].answer,'');
  assert.equal(next.records,original.records);
  assert.equal(appendSuggestedQuestions({...original,questions:Array(199).fill(a)},'second',[],['가','나']),null);
});
