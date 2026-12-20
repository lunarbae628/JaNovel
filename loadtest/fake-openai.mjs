// 부하 시험용 가짜 OpenAI Responses API. 실제 모델 대신 정해진 시간만큼 기다린 뒤 문항 대화 형식의 답을 준다.
// FAKE_MIN_MS~FAKE_MAX_MS 사이에서 고르게 기다린다. 기본값은 실측 응답 시간(약 4~8초)보다 넉넉한 5~15초다.
import http from 'node:http';

const port = Number(process.env.FAKE_PORT ?? 18080);
const min = Number(process.env.FAKE_MIN_MS ?? 5000);
const max = Number(process.env.FAKE_MAX_MS ?? 15000);
let active = 0;
let peak = 0;
let total = 0;

const reply = JSON.stringify({
  reply: '부하 시험용 답변입니다. 지원 동기에서 경험과 직무의 연결을 한 문장 더 보여 주면 좋겠어요.',
  candidate: '',
  changes: [],
  experienceCandidates: [],
});

const body = JSON.stringify({
  id: 'resp_loadtest',
  object: 'response',
  status: 'completed',
  output: [{type: 'message', role: 'assistant', content: [{type: 'output_text', text: reply}]}],
  usage: {
    input_tokens: 3000,
    input_tokens_details: {cached_tokens: 2000},
    output_tokens: 400,
    output_tokens_details: {reasoning_tokens: 200},
  },
});

http.createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/stats') {
    response.writeHead(200, {'content-type': 'application/json'});
    response.end(JSON.stringify({active, peak, total}));
    return;
  }
  request.resume();
  request.on('end', () => {
    active += 1;
    total += 1;
    peak = Math.max(peak, active);
    const delay = min + Math.random() * (max - min);
    setTimeout(() => {
      active -= 1;
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(body);
    }, delay);
  });
}).listen(port, '0.0.0.0', () => {
  console.log(`fake-openai listening on ${port} (${min}~${max}ms)`);
});
