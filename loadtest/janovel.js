// JaNovel 부하 시험. 자소서를 쓰는 활성 사용자를 흉내 낸다.
// 사용자 한 명(VU)은 몇 초마다 작성 중인 글을 저장하고, 가끔 화면을 다시 열고, 평균 AI_EVERY_SEC초에 한 번 AI 채팅을 보낸다.
// 동시 사용자 수를 STEPS 단계로 올리면서 단계별 응답 시간과 AI 거절 비율을 본다.
import http from 'k6/http';
import exec from 'k6/execution';
import {check, sleep} from 'k6';
import {Counter, Rate, Trend} from 'k6/metrics';

const BASE = __ENV.BASE_URL ?? 'http://127.0.0.1:18081';
const ORIGIN = __ENV.ORIGIN ?? 'http://localhost:5173';
const STEPS = (__ENV.STEPS ?? '50,100,200,400').split(',').map(Number);
const USERS = Number(__ENV.USERS ?? Math.max(...STEPS));
const RAMP_SEC = Number(__ENV.RAMP_SEC ?? 60);
const HOLD_SEC = Number(__ENV.HOLD_SEC ?? 180);
const AI_EVERY_SEC = Number(__ENV.AI_EVERY_SEC ?? 180);
const TYPE_MIN = 3, TYPE_MAX = 8;

const stages = [];
for (const target of STEPS) {
  stages.push({duration: `${RAMP_SEC}s`, target}, {duration: `${HOLD_SEC}s`, target});
}
stages.push({duration: '30s', target: 0});

// 요약에 단계별 값이 나오도록 모든 단계·요청 조합에 기준을 건다. 기준 자체는 결과 판정용이다.
const thresholds = {
  'http_req_failed{name:draft}': ['rate<0.01'],
  'http_req_duration{name:draft}': ['p(95)<500'],
};
for (const step of STEPS) {
  thresholds[`http_req_duration{name:draft,step:${step}}`] = ['p(95)<500'];
  thresholds[`http_req_duration{name:writing,step:${step}}`] = ['p(95)<1000'];
  thresholds[`ai_chat_ok{step:${step}}`] = ['rate>0.95'];
  thresholds[`ai_chat_duration{step:${step}}`] = ['p(95)<30000'];
  thresholds[`ai_busy{step:${step}}`] = ['count>=0'];
  thresholds[`draft_conflict{step:${step}}`] = ['count>=0'];
}

export const options = {
  setupTimeout: '10m',
  scenarios: {writers: {executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '90s'}},
  thresholds,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const aiOk = new Rate('ai_chat_ok');
const aiDuration = new Trend('ai_chat_duration', true);
const aiBusy = new Counter('ai_busy');
const aiOther = new Counter('ai_other_error');
const conflicts = new Counter('draft_conflict');

const token = i => `loadtest-${String(i).padStart(34, '0')}`;
const json = (accessToken) => ({
  headers: {'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}`},
});

export function setup() {
  const users = [];
  const chunk = 50;
  for (let start = 1; start <= USERS; start += chunk) {
    const ids = [];
    for (let i = start; i < Math.min(start + chunk, USERS + 1); i++) ids.push(i);

    const refreshed = http.batch(ids.map(i => ['POST', `${BASE}/api/auth/refresh`, null, {
      headers: {Origin: ORIGIN, Cookie: `janovel_refresh=${token(i)}`},
      tags: {name: 'setup'},
    }]));
    const access = refreshed.map((response, n) => {
      if (response.status !== 200) throw new Error(`refresh ${ids[n]} -> ${response.status} ${response.body}`);
      return response.json('accessToken');
    });

    const created = http.batch(access.map(accessToken => ['POST', `${BASE}/api/applications`, JSON.stringify({
      company: '부하시험 회사',
      role: '백엔드 개발자',
      questions: [{prompt: '지원 동기를 알려 주세요.', limit: 1000, draftBody: '처음 쓰는 글입니다.'}],
    }), {...json(accessToken), tags: {name: 'setup'}}]));
    const questions = created.map(response => {
      if (response.status !== 200 && response.status !== 201) throw new Error(`application -> ${response.status} ${response.body}`);
      return response.json('questions.0.id');
    });

    const writing = http.batch(questions.map((questionId, n) => ['GET', `${BASE}/api/questions/${questionId}/writing`,
      null, {...json(access[n]), tags: {name: 'setup'}}]));
    writing.forEach((response, n) => {
      if (response.status !== 200) throw new Error(`writing -> ${response.status} ${response.body}`);
      const detail = response.json();
      const version = detail.versions.find(v => v.id === detail.activeVersionId) ?? detail.versions[0];
      users.push({accessToken: access[n], questionId: questions[n], versionId: version.id});
    });
  }
  return {users, startedAt: Date.now()};
}

function currentStep(startedAt) {
  const elapsed = (Date.now() - startedAt) / 1000;
  const index = Math.min(Math.floor(elapsed / (RAMP_SEC + HOLD_SEC)), STEPS.length - 1);
  // 올리는 중인 구간은 별도 표시해 단계별 수치에서 뺀다.
  return elapsed % (RAMP_SEC + HOLD_SEC) < RAMP_SEC ? `ramp${STEPS[index]}` : String(STEPS[index]);
}

let state;

function reload(user, step) {
  const response = http.get(`${BASE}/api/questions/${user.questionId}/writing`,
    {...json(user.accessToken), tags: {name: 'writing', step}});
  check(response, {'writing 200': r => r.status === 200});
  if (response.status === 200) {
    const version = response.json().versions.find(v => v.id === user.versionId);
    state.revision = version.draft.revision;
    state.body = version.draft.body;
  }
}

export default function (data) {
  const user = data.users[(exec.vu.idInTest - 1) % data.users.length];
  const step = currentStep(data.startedAt);
  if (!state) {
    state = {revision: 0, body: '', sent: 0};
    reload(user, step);
  }

  // 1. 작성 중인 글 저장. 프론트는 입력이 1초 멈추면 저장한다.
  state.body = (state.body + ` 문장 ${++state.sent}.`).slice(-3000);
  const saved = http.put(`${BASE}/api/versions/${user.versionId}/draft`,
    JSON.stringify({body: state.body, revision: state.revision}),
    {...json(user.accessToken), tags: {name: 'draft', step}, responseCallback: http.expectedStatuses(200, 409)});
  if (saved.status === 200) {
    state.revision = saved.json('revision');
  } else if (saved.status === 409) {
    conflicts.add(1, {step});
    reload(user, step);
  }
  check(saved, {'draft 200': r => r.status === 200});

  // 2. 가끔 화면을 다시 연다(새로고침, 다른 지원 건으로 이동 후 복귀).
  if (Math.random() < 0.1) {
    http.get(`${BASE}/api/applications`, {...json(user.accessToken), tags: {name: 'applications', step}});
    reload(user, step);
  }

  // 3. 평균 AI_EVERY_SEC초마다 한 번 AI 채팅을 보낸다. 0이면 보내지 않는다.
  const cycle = (TYPE_MIN + TYPE_MAX) / 2;
  if (AI_EVERY_SEC > 0 && Math.random() < cycle / AI_EVERY_SEC) {
    const started = Date.now();
    const response = http.post(`${BASE}/api/questions/${user.questionId}/chat`, JSON.stringify({
      clientId: `lt-${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${started}`,
      kind: 'chat',
      text: '이 글에서 고칠 점을 알려 주세요.',
      baseText: state.body,
      source: `draft:server-version-${user.versionId}`,
    }), {...json(user.accessToken), tags: {name: 'chat', step}, timeout: '90s',
      responseCallback: http.expectedStatuses(200, 503)});
    const ok = response.status === 200;
    aiOk.add(ok, {step});
    if (ok) aiDuration.add(Date.now() - started, {step});
    else if (response.status === 503 && String(response.body).includes('AI_BUSY')) aiBusy.add(1, {step});
    else aiOther.add(1, {step, status: String(response.status)});
  }

  sleep(TYPE_MIN + Math.random() * (TYPE_MAX - TYPE_MIN));
}

export function handleSummary(data) {
  const out = __ENV.SUMMARY_FILE;
  const result = {stdout: textSummary(data)};
  if (out) result[out] = JSON.stringify(data, null, 2);
  return result;
}

function textSummary(data) {
  const m = data.metrics;
  const ms = v => (v === undefined ? '-' : `${Math.round(v)}ms`);
  const lines = ['', '단계별 결과 (올리는 구간 제외)', '동시 사용자 | 저장 p95 | 조회 p95 | AI 성공률 | AI p95 | AI_BUSY | 저장 충돌'];
  for (const step of STEPS) {
    const draft = m[`http_req_duration{name:draft,step:${step}}`]?.values;
    const writing = m[`http_req_duration{name:writing,step:${step}}`]?.values;
    const ok = m[`ai_chat_ok{step:${step}}`]?.values;
    const ai = m[`ai_chat_duration{step:${step}}`]?.values;
    const busy = m[`ai_busy{step:${step}}`]?.values;
    const conflict = m[`draft_conflict{step:${step}}`]?.values;
    lines.push([
      String(step).padStart(11),
      ms(draft?.['p(95)']).padStart(8),
      ms(writing?.['p(95)']).padStart(8),
      (ok ? `${(ok.rate * 100).toFixed(1)}% (${ok.passes}/${ok.passes + ok.fails})` : '-').padStart(16),
      ms(ai?.['p(95)']).padStart(8),
      String(busy?.count ?? 0).padStart(7),
      String(conflict?.count ?? 0).padStart(8),
    ].join(' | '));
  }
  const failed = m.http_req_failed?.values;
  lines.push('', `전체 요청 ${m.http_reqs?.values.count ?? 0}건, 실패율 ${((failed?.rate ?? 0) * 100).toFixed(2)}%`,
    `AI 기타 오류 ${m.ai_other_error?.values.count ?? 0}건`, '');
  return lines.join('\n');
}
