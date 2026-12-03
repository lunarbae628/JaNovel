// 면접 준비를 서버에 맞춘다. 순수 계산만 둔다.
// application.interviewServer = {version, synced}. synced는 마지막으로 서버와 맞춘 interviewBody 결과다.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 서버는 밀리초가 0이면 .000을 떼어 돌려주므로 toISOString() 모양으로 맞춘다.
const isoOf = value => new Date(value).toISOString();

export function interviewBody(interview) {
  return {
    source: interview.source,
    questions: interview.questions.map(({id, prompt, basis, answer}) => ({id, prompt, basis, answer})),
    records: interview.records.map(record => ({
      id: record.id, createdAt: isoOf(record.createdAt), duration: record.duration, mode: record.mode ?? null,
      note: record.note, questions: record.questions.map(({id, prompt}) => ({id, prompt})),
    })),
  };
}

export function needsInterviewPush(application) {
  return !application.example && application.server?.id != null && Boolean(application.interview) &&
    !same(application.interviewServer?.synced, interviewBody(application.interview));
}

export function applyServerInterview(application, view) {
  const interview = {
    source: view.source,
    questions: view.questions.map(({id, prompt, basis, answer}) => ({id, prompt, basis, answer})),
    records: view.records.map(({mode, createdAt, ...record}) => ({
      id: record.id, createdAt: isoOf(createdAt), duration: record.duration, note: record.note, ...(mode && {mode}),
      questions: record.questions.map(({id, prompt}) => ({id, prompt})),
    })),
  };
  return {...application, interview, interviewServer: {version: view.version, synced: interviewBody(interview)}};
}

export function isQuestionSynced(application, questionId) {
  return Boolean(application.interviewServer?.synced?.questions?.some(question => question.id === questionId));
}
