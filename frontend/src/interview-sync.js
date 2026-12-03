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

// 화면을 열 때 받은 서버 면접 준비(view)를 어떻게 할지 정한다.
// 'same'은 그대로 두고(바뀐 것이 있으면 다음 push가 보낸다. 이 브라우저가 아는 버전보다 오래된 응답도 그대로 둔다), 'apply'는 서버 값으로 덮고, 'conflict'는 서버 저장을 멈춘다.
export function interviewMergeResult(application, view) {
  if (application.interviewServer?.version === view.version) return 'same';
  // 이 브라우저가 이미 더 새 버전을 받았다(다른 탭이 그사이 저장함). 오래된 응답으로 덮지 않는다.
  if (application.interviewServer && view.version < application.interviewServer.version) return 'same';
  if (!needsInterviewPush(application)) return 'apply';
  if (same(interviewBody(application.interview), applyServerInterview(application, view).interviewServer.synced)) return 'apply';
  // 서버에 저장한 적이 없고 이 브라우저도 맞춘 적이 없다. 브라우저 값을 처음으로 올리게 둔다.
  if (view.version === 0 && !application.interviewServer) return 'same';
  return 'conflict';
}

// 보낸 본문(sent)이 저장된 뒤의 지원 건. 보내는 동안 고치지 않았으면 서버 응답으로 맞추고,
// 고쳤으면 버전과 보낸 본문만 기록해 새로 고친 내용을 다음 차례에 보낸다.
export function savedInterview(application, sent, view) {
  if (application.interview && same(interviewBody(application.interview), sent)) return applyServerInterview(application, view);
  return {...application, interviewServer: {version: view.version, synced: sent}};
}

// 지원 건의 서버 번호를 바꾼다. 번호가 바뀌면(다시 등록·서버에서 지워짐) 옛 면접 준비 버전은 새 지원 건에 맞지 않으므로 버린다.
export function withApplicationServer(application, server) {
  const next = {...application, server};
  if (application.server?.id !== server?.id) delete next.interviewServer;
  return next;
}

// 이번 세션에 서버 면접 준비를 받았는지 기록할 때 쓰는 열쇠. 다시 등록해 서버 번호가 바뀌면 다른 열쇠다.
export const interviewPullKey = application => application.id + ':' + application.server.id;

// 면접 화면을 열 때 서버 면접 준비를 받을 지원 건. 서버에 등록된 실제 지원 건 중 이번에 아직 요청하지 않은 것이다.
export function interviewsToPull(applications, requested = new Set()) {
  return applications.filter(item => !item.example && item.server?.id != null && !requested.has(interviewPullKey(item)));
}

// 보낼 면접 준비를 나눈다. 이번 세션에 서버에서 받은 적이 없는데 보낼 것이 있으면(pullFirst) 먼저 받는다.
// 다른 기기에서 처음 연 화면이 버전 0으로 보내 충돌하고, 충돌을 풀며 방금 고친 내용을 잃지 않게 한다.
export function splitInterviewPushes(applications, pulled) {
  const waiting = item => needsInterviewPush(item) && !pulled.has(interviewPullKey(item));
  return {push: applications.filter(item => !waiting(item)), pullFirst: applications.filter(waiting).map(item => item.id)};
}

const interviewPath = serverId => '/api/applications/' + serverId + '/interview';

// 바뀐 면접 준비를 보낸다. 지원 건을 다 보낸 뒤에 불러야 같은 회차에 서버 번호를 받은 지원 건도 올라간다.
// 하나씩 끝날 때마다 onSaved(지원 건 id, 보낸 본문, 서버 응답)로 알린다. 버전을 모르면 0을 보내 처음 만들 때도 확인받는다.
// 409는 onConflict로 알린다. 404와 다른 4xx는 failed에 적어 내용이 바뀔 때까지 다시 보내지 않는다.
// 연결 실패와 5xx는 던진다. 돌려주는 값은 화면에 보일 저장 실패 문구다.
export async function pushInterviews(applications, send, {conflicts = new Set(), failed = new Map(), onSaved, onConflict}) {
  let error = '';
  for (const application of applications) {
    if (conflicts.has(application.id) || !needsInterviewPush(application)) continue;
    const body = interviewBody(application.interview);
    const key = JSON.stringify(body);
    const known = failed.get(application.id);
    if (known?.key === key) { error ||= known.message; continue; }
    try {
      const result = await send('PUT', interviewPath(application.server.id), body, application.interviewServer?.version ?? 0);
      failed.delete(application.id);
      onSaved(application.id, body, {...result.body, version: result.version ?? result.body.version});
    } catch (cause) {
      if (cause.status === 409) { onConflict(application.id); continue; }
      if (!cause.status || cause.status >= 500) throw cause;
      const message = cause.status === 404 ? '' : application.company + ' 면접 준비: ' + cause.message;
      failed.set(application.id, {key, message});
      error ||= message;
    }
  }
  return error;
}

// 다른 탭의 작업공간을 받을 때 이 탭이 이미 받은 더 새 면접 준비 버전은 유지한다. 잃으면 옛 버전으로 보내 충돌로 멈춘다.
// 서버 번호가 다르면 다른 지원 건으로 보고 받은 쪽을 따른다.
export function keepNewerInterviewServer(current, incoming) {
  const mine = new Map(current.applications.filter(item => item.interviewServer && item.server).map(item => [item.id, item]));
  const newer = item => {
    const known = mine.get(item.id);
    return known && item.server?.id === known.server.id && (!item.interviewServer || item.interviewServer.version < known.interviewServer.version);
  };
  if (!incoming.applications.some(newer)) return incoming;
  return {...incoming, applications: incoming.applications.map(item => newer(item) ? {...item, interviewServer: mine.get(item.id).interviewServer} : item)};
}
