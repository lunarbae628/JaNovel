import {normalizeQuestionLimit} from './model.js';

export const ESSAY_TEMPLATE_ID = 'essay-template';
export const templateKey = ['essay-template'];

export function essayTemplateApi(send) {
  const path = '/api/me/essay-template';
  const questions = path + '/questions';
  return {
    async get({signal} = {}) {
      return (await send('GET', path, undefined, undefined, {signal})).body;
    },
    add: (input, version) => send('POST', questions, input, version),
    update: (id, input, version) => send('PUT', questions + '/' + id, input, version),
    remove: (id, version) => send('DELETE', questions + '/' + id, undefined, version),
    order: (ids, version) => send('PUT', questions + '/order', {ids}, version),
  };
}

export function templateApplication(view) {
  return {
    id: ESSAY_TEMPLATE_ID,
    company: '내 공통 자소서',
    role: '',
    questions: view.questions.map(({id, prompt, limit}) => ({
      id: String(id), serverId: id, prompt, limit, messages: [],
    })),
    lastQuestionId: view.lastQuestionId == null ? null : String(view.lastQuestionId),
  };
}

export function templateQuestionChanges(questions, fields) {
  const existing = new Map(questions.map(question => [String(question.id), question]));
  return fields.flatMap(field => {
    const question = existing.get(String(field.key));
    const prompt = field.prompt.trim();
    const limit = normalizeQuestionLimit(field.limit);
    if (!prompt || (question?.prompt === prompt && question.limit === limit)) return [];
    const input = {prompt, limit};
    return question ? [{kind: 'update', questionId: question.serverId ?? Number(question.id), input}]
      : [{kind: 'add', input}];
  });
}

export async function saveTemplateQuestions(api, changes, version, onSaved) {
  for (const [index, change] of changes.entries()) {
    const result = change.kind === 'add' ? await api.add(change.input, version)
      : await api.update(change.questionId, change.input, version);
    if (!Number.isSafeInteger(result.version)) throw new Error('INVALID_VERSION');
    version = result.version;
    onSaved?.(index, result);
  }
  return version;
}

export function importItems(view) {
  return view.questions.map(({prompt, limit, draftBody}) => ({prompt, limit, draftBody}));
}

export function appendEssayTemplate(questions, items) {
  const prompts = new Set(questions.map(question => question.prompt.trim()));
  const additions = [];
  for (const item of items) {
    const prompt = item.prompt.trim();
    if (!prompt || prompts.has(prompt)) continue;
    additions.push({...item, prompt, personalTemplate:true});
    prompts.add(prompt);
  }
  return additions.length ? [...questions.filter(question => question.id || question.prompt.trim()), ...additions] : questions;
}
