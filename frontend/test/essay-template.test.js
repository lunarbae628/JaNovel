import test from 'node:test';
import assert from 'node:assert/strict';
import {appendEssayTemplate} from '../src/essay-template.js';
import {createPostingQuestion, validateStore} from '../src/model.js';
import {questionPublication} from '../src/posting-questions.js';
import {seedStore} from '../src/seed.js';

test('공통 자소서 초안은 지원 건마다 독립된 첫 작성안으로 복사한다', () => {
  const template = {prompt:'지원 동기', limit:700, draftBody:'내 공통 초안'};
  const first = createPostingQuestion(template);
  const second = createPostingQuestion(template);
  assert.notEqual(first.id, second.id);
  assert.equal(first.branches[0].draft.text, template.draftBody);
  assert.equal(first.branches[0].draft.dirty, true);
  first.branches[0].draft.text = '회사에 맞게 수정';
  assert.equal(second.branches[0].draft.text, template.draftBody);
});

test('개인 템플릿에서 가져온 문항이 있으면 공고 공유 문항으로 저장하지 않는다', () => {
  const questions = [{prompt:'개인 프로젝트 경험', limit:700, personalTemplate:true}];
  assert.equal(questionPublication('공고 A', '공고 A', {available:true}, questions), '');
});

test('다른 공고의 기존 질문을 유지하고 템플릿 문항만 개인 초안으로 추가한다', () => {
  const current = [{id:'existing', prompt:'공고 문항', limit:600}, {prompt:'', limit:null}];
  const imported = appendEssayTemplate(current, [
    {prompt:'공고 문항', limit:null, draftBody:'겹치는 본문'},
    {prompt:'내 경험', limit:800, draftBody:'복사할 본문'},
  ]);
  assert.deepEqual(imported, [
    current[0], {prompt:'내 경험', limit:800, draftBody:'복사할 본문', personalTemplate:true},
  ]);
  assert.equal(questionPublication('공고', null, null, imported), '');
  assert.equal(createPostingQuestion(imported[1]).branches[0].draft.text, '복사할 본문');
});


test('공통 문항을 고칠 때 변경한 문항과 새 문항만 저장한다', async () => {
  const {templateQuestionChanges} = await import('../src/essay-template.js');
  const questions = [{id: 41, prompt: '지원 동기', limit: 700}, {id: 42, prompt: '협업 경험', limit: null}];
  const fields = [{key: '41', prompt: ' 지원 동기 ', limit: '700'}, {key: '42', prompt: '프로젝트 경험', limit: ''},
    {key: 'new', prompt: ' 입사 후 포부 ', limit: '800'}, {key: 'empty', prompt: '  ', limit: ''}];

  assert.deepEqual(templateQuestionChanges(questions, fields), [
    {kind: 'update', questionId: 42, input: {prompt: '프로젝트 경험', limit: null}},
    {kind: 'add', input: {prompt: '입사 후 포부', limit: 800}},
  ]);
});

test('공통 문항은 응답의 새 버전을 이어 쓰고 409를 받으면 나머지 요청을 보내지 않는다', async () => {
  const {saveTemplateQuestions} = await import('../src/essay-template.js');
  const conflict = Object.assign(new Error('다른 곳에서 바뀌었어요'), {status: 409});
  const calls = [];
  const api = {
    async add(input, version) {
      calls.push([input.prompt, version]);
      if (input.prompt === '다른 탭과 충돌') throw conflict;
      return {body: {id: 11 + version}, version: version + 1};
    },
  };
  const add = prompt => ({kind: 'add', input: {prompt, limit: null}});
  assert.equal(await saveTemplateQuestions(api, [add('첫 문항'), add('둘째 문항')], 0), 2);
  await assert.rejects(saveTemplateQuestions(api, [add('다른 탭과 충돌'), add('전송하면 안 될 문항')], 2), conflict);
  assert.deepEqual(calls, [['첫 문항', 0], ['둘째 문항', 1], ['다른 탭과 충돌', 2]]);
});

test('공통 자소서를 가져오면 서버 문항 순서와 작성 중인 글을 보존한다', async () => {
  const {importItems, templateApplication} = await import('../src/essay-template.js');
  const view = {questions: [{id: 37, prompt: '경험', limit: null, draftBody: ' 첫 문단\n둘째 문단 '},
    {id: 32, prompt: '동기', limit: 500, draftBody: ''}], lastQuestionId: 32, version: 4};

  assert.deepEqual(importItems(view), [
    {prompt: '경험', limit: null, draftBody: ' 첫 문단\n둘째 문단 '},
    {prompt: '동기', limit: 500, draftBody: ''},
  ]);
  const application = templateApplication(view);
  assert.deepEqual(application.questions, [{id: '37', serverId: 37, prompt: '경험', limit: null, messages: []},
    {id: '32', serverId: 32, prompt: '동기', limit: 500, messages: []}]);
  assert.equal(application.lastQuestionId, '32');
});

test('오래된 브라우저 공통 자소서는 작업공간 표시를 막지 않는다', () => {
  const store = seedStore();
  store.essayTemplates = {legacy: [{retired: true}]};

  assert.equal(validateStore(store), store);
});
