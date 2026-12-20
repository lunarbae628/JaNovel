// 부하 시험용 가짜 OpenAI Responses API. 실제 모델 대신 정해진 시간만큼 기다린 뒤 형식에 맞는 답을 준다.
// 문항 대화: FAKE_MIN_MS~FAKE_MAX_MS(기본 5~15초). 실측 응답은 약 4~8초다.
// 공고 추출: 글만 보내면 POSTING_TEXT_MIN_MS~MAX_MS(기본 5~10초), 이미지가 있으면 POSTING_IMAGE_MIN_MS~MAX_MS(기본 9~14초).
// 실측은 링크 공고 7.8초, 이미지 조각 11.89초다.
import http from 'node:http';

const port = Number(process.env.FAKE_PORT ?? 18080);
const range = (name, min, max) => [Number(process.env[`${name}_MIN_MS`] ?? min), Number(process.env[`${name}_MAX_MS`] ?? max)];
const delays = {
  chat: range('FAKE', 5000, 15000),
  postingText: range('POSTING_TEXT', 5000, 10000),
  postingImage: range('POSTING_IMAGE', 9000, 14000),
};
const stats = Object.fromEntries(Object.keys(delays).map(kind => [kind, {active: 0, peak: 0, total: 0}]));

const respond = text => JSON.stringify({
  id: 'resp_loadtest',
  object: 'response',
  status: 'completed',
  output: [{type: 'message', role: 'assistant', content: [{type: 'output_text', text}]}],
  usage: {
    input_tokens: 3000,
    input_tokens_details: {cached_tokens: 2000},
    output_tokens: 400,
    output_tokens_details: {reasoning_tokens: 200},
  },
});

const chatBody = respond(JSON.stringify({
  reply: '부하 시험용 답변입니다. 지원 동기에서 경험과 직무의 연결을 한 문장 더 보여 주면 좋겠어요.',
  candidate: '',
  changes: [],
  experienceCandidates: [],
}));

const postingBody = respond(JSON.stringify({
  company: '부하시험 회사',
  positions: [],
  deadline: '2027-01-31',
  deadlineTime: '23:59',
  deadlineKind: 'fixed',
  sections: [
    {title: '주요 업무', body: 'Java와 Spring Boot로 주문과 결제 API를 개발하고 운영합니다.'},
    {title: '자격 요건', body: 'Java 또는 Kotlin으로 웹 서비스를 만들어 본 경험이 있는 분'},
  ],
  stages: ['서류 전형', '과제 전형', '1차 면접', '최종 면접'],
  questions: [
    {prompt: '지원 동기와 입사 후 하고 싶은 일을 적어 주세요.', limit: 1000},
    {prompt: '가장 어려웠던 기술 문제와 해결 과정을 적어 주세요.', limit: 1000},
  ],
}));

http.createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/stats') {
    response.writeHead(200, {'content-type': 'application/json'});
    response.end(JSON.stringify({pid: process.pid, ...stats}));
    return;
  }
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const raw = Buffer.concat(chunks).toString();
    const posting = raw.includes('"job_posting"');
    const kind = posting ? (raw.includes('"input_image"') ? 'postingImage' : 'postingText') : 'chat';
    const stat = stats[kind];
    stat.active += 1;
    stat.total += 1;
    stat.peak = Math.max(stat.peak, stat.active);
    const [min, max] = delays[kind];
    setTimeout(() => {
      stat.active -= 1;
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(posting ? postingBody : chatBody);
    }, min + Math.random() * (max - min));
  });
}).listen(port, '0.0.0.0', () => {
  console.log(`fake-openai listening on ${port}`, JSON.stringify(delays));
});
