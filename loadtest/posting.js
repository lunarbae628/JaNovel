// 공고 가져오기 부하 시험. 분당 가져오기 요청 수를 RATES 단계로 올리며 경로별 성공률과 거절 수를 본다.
// 요청마다 다른 공고 주소를 써서 저장본 재사용 없이 매번 모델을 부르는 최악의 경우를 잰다.
// 경로: text(HTML 본문을 바로 읽음), spa(브라우저 렌더링 필요), image(이미지 첨부 → 작업 조회)
import http from 'k6/http';
import exec from 'k6/execution';
import {sleep} from 'k6';
import {Counter, Rate, Trend} from 'k6/metrics';

const BASE = __ENV.BASE_URL ?? 'http://127.0.0.1:18081';
const ORIGIN = __ENV.ORIGIN ?? 'http://localhost:5173';
const SITE = __ENV.SITE ?? 'http://jobs.loadtest.example';
const RATES = (__ENV.RATES ?? '10,20,30,40,60').split(',').map(Number);
const USERS = Number(__ENV.USERS ?? 200);
const RAMP_SEC = Number(__ENV.RAMP_SEC ?? 30);
const HOLD_SEC = Number(__ENV.HOLD_SEC ?? 180);
const MIX = (__ENV.MIX ?? '60,25,15').split(',').map(Number); // text, spa, image 비율
const KINDS = ['text', 'spa', 'image'];
const image = open(__ENV.IMAGE_FILE, 'b');

const stages = [];
for (const rate of RATES) {
  stages.push({duration: `${RAMP_SEC}s`, target: rate}, {duration: `${HOLD_SEC}s`, target: rate});
}

const thresholds = {};
for (const rate of RATES) {
  for (const kind of KINDS) {
    thresholds[`posting_ok{kind:${kind},step:${rate}}`] = ['rate>0.95'];
    thresholds[`posting_duration{kind:${kind},step:${rate}}`] = ['p(95)<25000'];
    thresholds[`posting_busy{kind:${kind},step:${rate}}`] = ['count>=0'];
    thresholds[`posting_timeout{kind:${kind},step:${rate}}`] = ['count>=0'];
    thresholds[`posting_other{kind:${kind},step:${rate}}`] = ['count>=0'];
  }
}

export const options = {
  setupTimeout: '5m',
  scenarios: {
    imports: {
      executor: 'ramping-arrival-rate', startRate: 0, timeUnit: '1m', stages,
      preAllocatedVUs: 60, maxVUs: 300,
    },
  },
  thresholds,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max'],
};

const ok = new Rate('posting_ok');
const duration = new Trend('posting_duration', true);
const busy = new Counter('posting_busy');
const timeout = new Counter('posting_timeout');
const other = new Counter('posting_other');

const token = i => `loadtest-${String(i).padStart(34, '0')}`;

export function setup() {
  const tokens = [];
  for (let start = 1; start <= USERS; start += 50) {
    const ids = [];
    for (let i = start; i < Math.min(start + 50, USERS + 1); i++) ids.push(i);
    http.batch(ids.map(i => ['POST', `${BASE}/api/auth/refresh`, null, {
      headers: {Origin: ORIGIN, Cookie: `janovel_refresh=${token(i)}`}, tags: {name: 'setup'},
    }])).forEach((response, n) => {
      if (response.status !== 200) throw new Error(`refresh ${ids[n]} -> ${response.status} ${response.body}`);
      tokens.push(response.json('accessToken'));
    });
  }
  return {tokens, startedAt: Date.now()};
}

function currentStep(startedAt) {
  const elapsed = (Date.now() - startedAt) / 1000;
  const index = Math.min(Math.floor(elapsed / (RAMP_SEC + HOLD_SEC)), RATES.length - 1);
  return elapsed % (RAMP_SEC + HOLD_SEC) < RAMP_SEC ? `ramp${RATES[index]}` : String(RATES[index]);
}

function pickKind() {
  const total = MIX.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < KINDS.length; i++) {
    roll -= MIX[i];
    if (roll < 0) return KINDS[i];
  }
  return KINDS[0];
}

function record(kind, step, status, body, started) {
  const tags = {kind, step};
  const success = status === 200;
  ok.add(success, tags);
  if (success) duration.add(Date.now() - started, tags);
  else if (String(body).includes('POSTING_IMPORT_BUSY')) busy.add(1, tags);
  else if (String(body).includes('POSTING_TIMEOUT')) timeout.add(1, tags);
  else {
    const code = (String(body).match(/"code":"([A-Z_]+)"/) ?? [])[1] ?? '';
    other.add(1, {...tags, status: String(status), code});
    if (warned++ < 3) console.warn(`${kind} ${status} ${code} ${String(body).slice(0, 200)}`);
  }
}
let warned = 0;

export default function (data) {
  const n = exec.scenario.iterationInTest;
  const accessToken = data.tokens[n % data.tokens.length];
  const auth = {Authorization: `Bearer ${accessToken}`};
  const kind = pickKind();
  const step = currentStep(data.startedAt);
  const started = Date.now();
  const expected = {responseCallback: http.expectedStatuses(200, 202, 503, 504)};

  if (kind !== 'image') {
    const response = http.post(`${BASE}/api/postings/import`,
      JSON.stringify({url: `${SITE}/${kind}/${n}-${started}`}),
      {headers: {...auth, 'Content-Type': 'application/json'}, tags: {name: `import-${kind}`, step}, timeout: '40s', ...expected});
    record(kind, step, response.status, response.body, started);
    return;
  }

  const submitted = http.post(`${BASE}/api/postings/import-image`,
    {image: http.file(image, 'posting.png', 'image/png')},
    {headers: auth, tags: {name: 'import-image', step}, timeout: '40s', ...expected});
  if (submitted.status !== 202 && submitted.status !== 200) {
    record(kind, step, submitted.status, submitted.body, started);
    return;
  }
  let job = submitted.json();
  // 프론트처럼 1.5초 간격으로 최대 30초까지 조회한다.
  while ((job.status === 'QUEUED' || job.status === 'PROCESSING') && Date.now() - started < 30_000) {
    sleep(1.5);
    const polled = http.get(`${BASE}/api/postings/import-jobs/${job.jobId}`,
      {headers: auth, tags: {name: 'import-job', step}});
    if (polled.status !== 200) {
      record(kind, step, polled.status, polled.body, started);
      return;
    }
    job = polled.json();
  }
  if (job.status === 'COMPLETED') record(kind, step, 200, '', started);
  else record(kind, step, 0, job.error ? JSON.stringify(job.error) : `"code":"JOB_${job.status}"`, started);
}

export function handleSummary(data) {
  const out = __ENV.SUMMARY_FILE;
  const result = {stdout: textSummary(data)};
  if (out) result[out] = JSON.stringify(data, null, 2);
  return result;
}

function textSummary(data) {
  const m = data.metrics;
  const ms = v => (v === undefined ? '-' : `${(v / 1000).toFixed(1)}s`);
  const lines = ['', '단계별 결과 (올리는 구간 제외)', '분당 요청 | 경로 | 성공 | p95 | BUSY | TIMEOUT | 기타'];
  for (const rate of RATES) {
    for (const kind of KINDS) {
      const key = `{kind:${kind},step:${rate}}`;
      const rateValues = m[`posting_ok${key}`]?.values;
      if (!rateValues || rateValues.passes + rateValues.fails === 0) continue;
      lines.push([
        String(rate).padStart(9), kind.padEnd(5),
        `${(rateValues.rate * 100).toFixed(1)}% (${rateValues.passes}/${rateValues.passes + rateValues.fails})`.padStart(16),
        ms(m[`posting_duration${key}`]?.values['p(95)']).padStart(6),
        String(m[`posting_busy${key}`]?.values.count ?? 0).padStart(4),
        String(m[`posting_timeout${key}`]?.values.count ?? 0).padStart(7),
        String(m[`posting_other${key}`]?.values.count ?? 0).padStart(4),
      ].join(' | '));
    }
  }
  lines.push('', `전체 요청 ${m.http_reqs?.values.count ?? 0}건`, '');
  return lines.join('\n');
}
