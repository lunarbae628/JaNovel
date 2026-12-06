export const emptyInterview = () => ({questions: [], records: [], source: ''});

export function interviewFor(application) {
  if (application.interview) return application.interview;
  return emptyInterview();
}

export function patchInterviewQuestion(interview, id, patch) {
  return {...interview, questions: interview.questions.map(question =>
    question.id === id ? {...question, ...patch} : question)};
}

export const practiceModeLabels = {expected: '예상 질문 연습', materials: '자료 기반 연습'};
export const materialKinds = ['이력서', '포트폴리오', '자기소개서'];

const materialFollowups = {
  이력서: ['이 경험에서 맡은 역할과 직접 내린 결정을 설명해 주세요.', '그 성과를 어떻게 확인했나요?'],
  포트폴리오: ['이 작업에서 가장 어려웠던 문제를 어떻게 해결했나요?', '다른 접근도 검토했다면 무엇을 비교했나요?'],
  자기소개서: ['이 경험을 보여 주는 구체적인 상황과 본인의 행동을 설명해 주세요.', '이 경험을 지원 직무에서 어떻게 활용할 수 있나요?'],
};

export function materialExcerpts(text) {
  const lines = text.split(/\n+|(?<=[.!?])\s+/u)
    .map(line => line.replace(/[\s\p{Cc}]+/gu, ' ').trim());
  const body = lines.filter(line => (line.match(/\p{L}/gu)?.length ?? 0) >= 12 &&
    !/@|https?:\/\/|\b01[016789][ -]?\d{3,4}[ -]?\d{4}\b/u.test(line));
  return [...new Set(body.map(line => line.length > 104 ? line.slice(0, 104).trimEnd() + '…' : line))].slice(0, 2);
}

export function materialQuestions(documents) {
  const sources = documents.map(({kind, text}) => ({kind, excerpts: materialExcerpts(text)}));
  return [0, 1].flatMap(index => sources.flatMap(({kind, excerpts}, sourceIndex) => excerpts[index] ? [{
    id: 'material-' + sourceIndex + '-' + index,
    prompt: `“${excerpts[index]}” — ${materialFollowups[kind][index]}`,
  }] : []));
}

export function startPracticeRecord(id, questions, duration, createdAt, mode) {
  return {id, createdAt, duration, note: '', ...(mode && {mode}), questions: questions.map(({id, prompt}) => ({id, prompt}))};
}

export function isInterview(value) {
  const text = item => typeof item === 'string';
  const isPrompt = item => item && text(item.id) && item.id && text(item.prompt) && item.prompt.trim();
  const unique = items => new Set(items.map(item => item.id)).size === items.length;
  return Boolean(value && text(value.source) && Array.isArray(value.questions) &&
    value.questions.every(item => isPrompt(item) && text(item.basis) && text(item.answer)) && unique(value.questions) &&
    Array.isArray(value.records) && value.records.every(record =>
      record && text(record.id) && record.id && text(record.createdAt) && Number.isFinite(Date.parse(record.createdAt)) &&
      (record.mode === undefined || Object.hasOwn(practiceModeLabels, record.mode)) &&
      Number.isInteger(record.duration) && record.duration >= 0 && text(record.note) && Array.isArray(record.questions) &&
      record.questions.length && record.questions.every(isPrompt) && unique(record.questions)) && unique(value.records));
}

export function timecode(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export function addQuestionFromDraft(interview, draft) {
  if (!draft.prompt.trim()) return null;
  return {...interview,questions:[...interview.questions,{id:'question-'+crypto.randomUUID(),prompt:draft.prompt,basis:draft.basis || '',answer:draft.answer || ''}]};
}
export function materialAnswers(rows) {
  return rows.map(({questionId, position, prompt, label, body}) =>
    ({questionId, number: position, title: prompt, label, text: body}));
}

export const settlePrompt = (input, previous) => input.trim() || previous;

export function plannedInterviews(application, today) {
  const events = application.events.filter(event => event.type === '면접');
  const dated = events.filter(event => event.date).sort((a, b) =>
    (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const active = [...dated.filter(event => (event.endDate || event.date) >= today), ...events.filter(event => !event.date)];
  return active.length ? active : dated.slice(-1);
}

export function interviewDirectory(summaries, today) {
  const companies = summaries.map(summary => {
    const events = plannedInterviews(summary.application, today);
    const next = events.find(event => event.date && (event.endDate || event.date) >= today);
    return {...summary, events, next};
  }).filter(({events, questionCount, records, application}) =>
    events.length || questionCount || records?.length || ['서류 전형', '작성 중', '최종 면접', '기술 면접'].includes(application.status));
  const dateKey = ({next}) => next ? next.date + (next.time || '') : '9999';
  companies.sort((a, b) => dateKey(a).localeCompare(dateKey(b)));
  return {companies, upcoming: companies.find(company => company.next)};
}

export async function practiceWritingText(questions, readHistory) {
  const bodies = await Promise.all(questions.map(async question => {
    const {versions, activeVersionId} = await readHistory(question.id);
    const active = versions.find(version => version.id === activeVersionId) ?? versions[0];
    return active?.draft.body || '';
  }));
  return bodies.filter(body => body.trim()).join('\n');
}
