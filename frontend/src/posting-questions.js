import {normalizeQuestionLimit} from './model.js';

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
  return JSON.stringify(edited) === JSON.stringify(questionPayload(version.questions)) ? null : edited;
}

