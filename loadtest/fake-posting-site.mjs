// 부하 시험용 가짜 채용 사이트. 컨테이너 안에서 80번 포트로 띄운다.
// /text/{id}: HTML에 본문이 있어 서버가 바로 읽는 공고
// /spa/{id}: 빈 화면에 자바스크립트로 본문을 그려 브라우저 렌더링이 필요한 공고
import http from 'node:http';

const port = Number(process.env.PORT ?? 80);

const posting = id => `
<h1>부하시험 회사 백엔드 개발자 채용 (${id})</h1>
<h2>모집 부문</h2>
<p>백엔드 개발자 0명. 서비스의 주문, 결제, 정산 API를 설계하고 운영합니다.</p>
<h2>주요 업무</h2>
<ul>
  <li>Java와 Spring Boot로 주문과 결제 API를 개발하고 운영합니다.</li>
  <li>PostgreSQL 스키마를 설계하고 느린 쿼리를 찾아 개선합니다.</li>
  <li>장애가 나면 원인을 분석하고 재발을 막는 방법을 팀과 함께 정합니다.</li>
  <li>코드 리뷰와 테스트 자동화로 배포 품질을 지킵니다.</li>
</ul>
<h2>자격 요건</h2>
<ul>
  <li>Java 또는 Kotlin으로 웹 서비스를 만들어 본 경험이 있는 분</li>
  <li>관계형 데이터베이스와 트랜잭션을 이해하는 분</li>
  <li>HTTP와 REST API 설계 원칙을 이해하는 분</li>
</ul>
<h2>우대 사항</h2>
<ul>
  <li>대용량 트래픽을 처리하는 서비스를 운영해 본 분</li>
  <li>Docker와 클라우드 환경에서 배포를 자동화해 본 분</li>
</ul>
<h2>전형 절차</h2>
<p>서류 전형, 과제 전형, 1차 면접, 최종 면접 순서로 진행합니다.</p>
<h2>자기소개서 문항</h2>
<p>1. 지원 동기와 입사 후 하고 싶은 일을 적어 주세요. (1000자)</p>
<p>2. 가장 어려웠던 기술 문제와 해결 과정을 적어 주세요. (1000자)</p>
<p>접수 마감: 2027년 1월 31일 23시 59분</p>`;

const page = (title, body, script = '') => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>${title}</title></head>
<body>${body}${script}</body></html>`;

http.createServer((request, response) => {
  const [, kind, id = '0'] = (request.url ?? '').split('?')[0].split('/');
  let html;
  if (kind === 'text') {
    html = page(`공고 ${id}`, `<main><article>${posting(id)}</article></main>`);
  } else if (kind === 'spa') {
    const content = JSON.stringify(posting(id));
    html = page(`공고 ${id}`, '<div id="app"></div>',
      `<script>setTimeout(() => { document.getElementById('app').innerHTML = ${content}; }, 300);</script>`);
  } else {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
  response.end(html);
}).listen(port, '0.0.0.0', () => console.log(`fake-posting-site listening on ${port}`));
