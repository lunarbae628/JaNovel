import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyInterview, isInterview, materialQuestions, materialsBesideEditor, patchInterviewQuestion, startPracticeRecord} from '../src/interview.js';

const a = {id: 'a', prompt: '첫 질문', basis: 'Q1', answer: ''};
const b = {id: 'b', prompt: '둘째 질문', basis: '', answer: '다른 답변'};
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
  assert.equal(addQuestionFromDraft(interview,{prompt:'  ',basis:''}),null);
  const next=addQuestionFromDraft(interview,{prompt:'새 질문',basis:'문항 1'});
  assert.equal(next.questions.at(-1).prompt,'새 질문'); assert.equal(next.questions.at(-1).answer,'');
  assert.equal(next.questions.length,3); assert.ok(next.questions.at(-1).id);
});
test('문항별 지정 제출본의 본문 전체를 문항 순서대로 보여 준다', async () => {
  const {materialAnswers}=await import('../src/interview.js');
  const app={questions:[{id:'q1',prompt:'지원동기',submissionHistory:[{text:'본문 전체\n끝',label:'제출'}]},{id:'q2',title:'둘째'},{id:'q3',title:'경험',submissionHistory:[{text:'경험 전체',label:'최종'}]}]};
  assert.equal(materialAnswers(app)[0].title,'지원동기');
  assert.deepEqual(materialAnswers(app).map(v=>[v.number,v.text]),[[1,'본문 전체\n끝'],[3,'경험 전체']]);
  assert.deepEqual(materialAnswers({questions:[]}),[]);
});

test('새 질문의 문구보다 먼저 적은 답변도 보존한다',async()=>{
  const {addQuestionFromDraft}=await import('../src/interview.js');
  assert.equal(addQuestionFromDraft(interview,{prompt:'새 질문',basis:'',answer:'먼저 쓴 답변'}).questions.at(-1).answer,'먼저 쓴 답변');
});

test('the submission panel starts closed when it would hide the question editor', () => {
  assert.equal(materialsBesideEditor(() => ({matches: true})), false);
  assert.equal(materialsBesideEditor(() => ({matches: false})), true);
  assert.equal(materialsBesideEditor(undefined), true);
});
