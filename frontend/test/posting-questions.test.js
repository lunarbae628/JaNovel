import test from 'node:test';
import assert from 'node:assert/strict';
import {registrationBody, questionPayload, questionPublication, reportableQuestions} from '../src/posting-questions.js';
import {updateDraft, validateStore, writingPath} from '../src/model.js';
import {createApplication, seedStore} from '../src/seed.js';

const questions = [{prompt:'지원 동기를 알려 주세요.', limit:null}];

test('문항 없이 등록한 공고를 저장하고 문항 추가 화면으로 이동할 수 있다', () => {
  const application = createApplication({company:'예시 회사', role:'개발', questions:[]});
  const store = seedStore();
  store.applications.push(application);

  assert.deepEqual(application.questions, []);
  assert.equal(validateStore(JSON.parse(JSON.stringify(store))).applications.at(-1).id, application.id);
  assert.equal(writingPath(application), '/posting/' + application.id);
});

test('문항이 있는 지원 건은 첫 문항의 작성 화면으로 이동한다', () => {
  const application = createApplication({company:'예시 회사', role:'개발', questions});
  assert.equal(writingPath(application), '/write/' + application.id + '/' + application.questions[0].id);
});

test('글자 수를 비운 문항의 작성 중인 글을 보존한다', () => {
  const application = createApplication({company:'예시 회사', role:'개발',
    questions:[{prompt:'지원 동기를 알려 주세요.', limit:''}, {prompt:'협업 경험을 써 주세요.', limit:'700'}]});
  const text = '가'.repeat(1100);
  const [first] = application.questions;
  application.questions[0] = updateDraft(first, first.branches[0].id, text);
  const saved = validateStore(JSON.parse(JSON.stringify({version:1, applications:[application]}))).applications[0];
  assert.deepEqual(saved.questions.map(question => question.limit), [null, 700]);
  assert.equal(saved.questions[0].branches[0].draft.text, text);
});

test('조회가 끝나기 전에도 문항 공유 안내에 쓰는 상태를 반환한다', () => {
  assert.equal(questionPublication('공고 A', '공고 A', null, questions), 'shareable');
  assert.equal(questionPublication('공고 A', '', null, questions), 'shareable');
});

test('자동으로 채운 문항을 그대로 등록해도 표로 보낸다', () => {
  assert.equal(questionPublication('공고 A', '', {version:{id:'a'.repeat(64)}}, questions), 'shareable');
});

test('공유 문항 조회에 실패해도 입력한 문항은 표로 보낸다', () => {
  assert.equal(questionPublication('공고 A', '공고 A', {available:false}, questions), 'shareable');
});

test('제보 뒤에는 고친 문항을 직접 입력한 문항으로 다룬다', () => {
  const lookup = {version:{id:'a'.repeat(64)}};
  assert.equal(questionPublication('공고 A', '공고 A', lookup, questions), 'shareable');
  assert.equal(questionPublication('공고 B', '공고 A', lookup, questions), 'different-posting');
});

test('공통 자소서에서 가져온 문항은 표로 보내지 않는다', () => {
  assert.equal(questionPublication('공고 A', '', null, [{...questions[0], personalTemplate:true}]), '');
});

test('공고나 직무가 바뀌면 기존 입력을 새 공고의 공통 문항으로 저장하지 않는다', () => {
  assert.equal(questionPublication('공고 B', '공고 A', null, questions), 'different-posting');
  assert.equal(questionPublication('', '공고 A', null, questions), '');
});

test('빈 문항을 제외하고 글자 수 미확인을 보존한다', () => {
  assert.deepEqual(questionPayload([{prompt:'   ', limit:1000}, {prompt:' 지원 동기를 알려 주세요. ', limit:''}]), questions);
});

test('공유 입력 한도를 넘으면 개인 지원 건으로만 등록할 수 있다', () => {
  assert.equal(questionPublication('공고 A', '공고 A', null, Array(31).fill(questions[0])), 'out-of-range');
  assert.equal(questionPublication('공고 A', '공고 A', null, [{prompt:'가'.repeat(2001), limit:400}]), 'out-of-range');
  assert.equal(questionPublication('공고 A', '공고 A', null, [{...questions[0], limit:100001}]), 'out-of-range');
});

test('채운 문항을 고치지 않았으면 제보할 문항이 없다', () => {
  const version = {id:'a'.repeat(64), questions:[{prompt:'지원 동기를 알려 주세요.', limit:700}]};
  assert.equal(reportableQuestions(version, [{prompt:' 지원 동기를 알려 주세요. ', limit:'700'}]), null);
});

test('입력칸에서 고친 문항과 글자 수를 제보할 문항으로 돌려준다', () => {
  const version = {id:'a'.repeat(64), questions:[{prompt:'지원 동기를 알려 주세요.', limit:700}]};
  assert.deepEqual(reportableQuestions(version, [{prompt:'지원 동기와 목표', limit:'800'}, {prompt:'  ', limit:null}]),
    [{prompt:'지원 동기와 목표', limit:800}]);
});

test('비었거나 저장 한도를 넘는 문항과 공통 자소서에서 가져온 문항은 제보하지 않는다', () => {
  const version = {id:'a'.repeat(64), questions:[{prompt:'지원 동기를 알려 주세요.', limit:700}]};
  assert.equal(reportableQuestions(version, [{prompt:' ', limit:null}]), null);
  assert.equal(reportableQuestions(version, [{prompt:'지원 동기', limit:100001}]), null);
  assert.equal(reportableQuestions(version, [{prompt:'지원 동기', limit:700, personalTemplate:true}]), null);
});

test('서버가 무시하는 공백·따옴표·끝 마침표·가운뎃점 차이만 고치면 제보할 문항이 없다', () => {
  const version = {id:'a'.repeat(64), questions:[{prompt:'“회사” 지원 동기·포부를 알려 주세요.', limit:700}]};
  assert.equal(reportableQuestions(version, [{prompt:'"회사"  지원 동기 ㆍ 포부를 알려 주세요', limit:700}]), null);
  assert.notEqual(reportableQuestions(version, [{prompt:'"회사" 지원동기 포부를 알려 주세요', limit:700}]), null);
});

test('공통 자소서에서 가져온 첫 글을 새 지원 건의 등록 본문에 담는다', () => {
  const body = registrationBody({company: ' 회사 ', role: ' 개발 ', deadline: '2026-12-19',
    deadlineTime: '16:00', url: 'https://example.test/posting', sourceText: '원문',
    sections: [{id: 2, title: '업무', body: '개발'}], stages: [{id: null, name: '서류'}],
    questions: [{prompt: '지원 동기', limit: '700', draftBody: '이어 쓸 첫 글', personalTemplate: true},
      {prompt: '질문', limit: ''}, {prompt: ' '}]});
  assert.deepEqual(body.questions, [{prompt: '지원 동기', limit: 700, draftBody: '이어 쓸 첫 글'},
    {prompt: '질문', limit: null}]);
  assert.deepEqual(body.stages, ['서류']);
  assert.deepEqual(body.sections, [{title: '업무', body: '개발'}]);
  assert.equal(body.deadline.kind, 'fixed');
  assert.equal(body.sourceText, '원문');
});
