import {interviewPreparationList, interviewRounds, plannedInterviews} from './interview-query.js';

export const emptyInterview = () => ({questions: [], records: [], source: ''});

export function interviewFor(application) {
  if (application.interview) return application.interview;
  return emptyInterview();
}

export function patchInterviewQuestion(interview, id, patch) {
  return {...interview, questions: interview.questions.map(question =>
    question.id === id ? {...question, ...patch} : question)};
}

export function reorderInterviewQuestions(interview, orderedIds) {
  // 모든 회차를 함께 저장하므로 선택한 질문의 자리만 최신 질문 객체로 다시 채운다.
  const ids = new Set(orderedIds);
  const selected = new Map(interview.questions.filter(item => ids.has(item.id)).map(item => [item.id, item]));
  if (selected.size !== orderedIds.length) return interview;
  let index = 0;
  return {...interview, questions: interview.questions.map(item =>
    selected.has(item.id) ? selected.get(orderedIds[index++]) : item)};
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
    value.questions.every(item => isPrompt(item) && text(item.answer)) && unique(value.questions) &&
    Array.isArray(value.records) && value.records.every(record =>
      record && text(record.id) && record.id && text(record.createdAt) && Number.isFinite(Date.parse(record.createdAt)) &&
      (record.mode === undefined || Object.hasOwn(practiceModeLabels, record.mode)) &&
      Number.isInteger(record.duration) && record.duration >= 0 && text(record.note) && Array.isArray(record.questions) &&
      record.questions.length && record.questions.every(isPrompt) && unique(record.questions)) && unique(value.records));
}

export function timecode(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export const maxInterviewQuestions = 200;
export function addQuestionFromDraft(interview, draft) {
  if (!draft.prompt.trim() || interview.questions.length >= maxInterviewQuestions) return null;
  return {...interview,questions:[...interview.questions,{id:'question-'+crypto.randomUUID(),prompt:draft.prompt,answer:draft.answer || '',
    ...(draft.roundId && {roundId:draft.roundId})}]};
}

export function appendSuggestedQuestions(interview, roundId, current, prompts) {
  const normalize = prompt => prompt.replace(/[\s?.!？。！]+/gu,'').toLowerCase();
  const seen = new Set(current.map(item => normalize(item.prompt)));
  let next = interview;
  for (const prompt of prompts) {
    const key = normalize(prompt);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    next = addQuestionFromDraft(next, {roundId, prompt});
    if (!next) return null;
  }
  return next;
}

export function interviewRoundView(application, query, {defaultRoundId, addingRoundId} = {}) {
  const {questions} = interviewFor(application);
  const rounds = interviewRounds(application);
  const first = rounds[0]?.id;
  const roundOf = question => question.roundId || first;
  const ids = new Set(rounds.map(round => round.id));
  // 아직 입력 중인 첫 질문도 일정 삭제 시 원래 회차에 남겨 저장할 곳을 다시 고르게 한다.
  for (const roundId of [...questions.map(item => item.roundId), addingRoundId]) {
    if (roundId && !ids.has(roundId)) {
      ids.add(roundId);
      rounds.push({id:roundId, title:'삭제된 일정 ' + (rounds.length + 1), removed:true});
    }
  }
  if (!first && rounds.length) rounds.unshift({id:'',title:'일정 미정'});
  const selected = questions.find(item => item.id === query.get('question'));
  const requested = query.get('round') ?? (selected && roundOf(selected)) ?? defaultRoundId;
  const round = rounds.find(item => item.id === requested) ?? plannedInterviews(application)[0] ?? rounds[0];
  const forRound = id => questions.filter(item => (roundOf(item) || '') === (id || ''));
  return {rounds, round, questions:forRound(round?.id), forRound};
}
export function materialAnswers(rows) {
  return rows.map(({questionId, position, prompt, label, body}) =>
    ({questionId, number: position, title: prompt, label, text: body}));
}

export const settlePrompt = (input, previous) => input.trim() || previous;

export function interviewDirectory(summaries, today) {
  const companies = interviewPreparationList(summaries, today).map(summary => {
    const {events} = summary;
    const next = events.find(event => event.date && (event.endDate || event.date) >= today);
    return {...summary, next, rounds:interviewRounds(summary.application)};
  });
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
