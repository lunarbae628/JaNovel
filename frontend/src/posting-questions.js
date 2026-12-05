import {normalizeQuestionLimit} from './model.js';
import {basicsBody} from './applications-query.js';

export function registrationBody(values) {
  return {
    ...basicsBody(values, {deadlineChanged: true}),
    sections: values.sections.map(({title, body}) => ({title, body})),
    stages: values.stages.map(stage => stage.name.trim()).filter(Boolean),
    questions: values.questions.flatMap(({prompt, limit, draftBody}) => {
      const text = prompt.trim();
      return text ? [{prompt: text, limit: normalizeQuestionLimit(limit), ...(draftBody ? {draftBody} : {})}] : [];
    }),
  };
}

export function questionPayload(questions) {
  return questions.map(({prompt, limit}) => ({
    prompt:prompt.trim(),
    limit:normalizeQuestionLimit(limit),
  })).filter(question => question.prompt);
}

export function fitsSharedQuestionLimits(questions) {
  return questions.length <= 30 && questions.every(({prompt, limit}) => prompt.length <= 2000
    && (limit === null || (Number.isInteger(limit) && limit >= 1 && limit <= 100000)));
}

// 공고·직무를 알 수 있으면 입력한 문항을 그 계정의 표로 보낸다. 자동으로 채운 문항을 그대로 등록해도 한 표다.
export function questionPublication(scope, enteredScope, lookup, questions) {
  if (!scope || questions.some(question => question.personalTemplate)) return '';
  if (enteredScope && enteredScope !== scope) return 'different-posting';
  return fitsSharedQuestionLimits(questionPayload(questions)) ? 'shareable' : 'out-of-range';
}

// 자동으로 채운 세트와 비교해 입력칸에서 고친 문항이 있으면 제보할 문항을 돌려준다. 고치지 않았거나 보낼 수 없으면 null이다.
export function reportableQuestions(version, questions) {
  if (questions.some(question => question.personalTemplate)) return null;
  const edited = questionPayload(questions);
  if (!edited.length || !fitsSharedQuestionLimits(edited)) return null;
  return sameQuestionSet(edited, questionPayload(version.questions)) ? null : edited;
}

// 서버의 QuestionConsensus.normalizePrompt와 같은 기준으로 비교한다. 다르면 제보가 같은 세트에 다름을 남긴다.
export function normalizePrompt(prompt) {
  return prompt.normalize('NFC')
    .replace(/[“”＂]/g, '"')
    .replace(/[‘’＇]/g, "'")
    .replace(/[·ㆍ‧•]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[.。]+$/u, '')
    .trim();
}

function sameQuestionSet(left, right) {
  return left.length === right.length && left.every((question, index) =>
    normalizePrompt(question.prompt) === normalizePrompt(right[index].prompt) && question.limit === right[index].limit);
}
