export const tasks = [
  {
    scope:'experiences.import', label:'경험 가져오기', destination:'받은 경험', example:'전에 얘기한 축제 부스 경험을 JaNovel로 보내 줘.',
    prompt:'네가 나에 대해 기억하는 내용과 이전 대화를 최대한 넓게 살펴봐 줘. 이전 대화를 검색할 수 있으면 학교·수업·동아리·아르바이트·인턴·회사·대외활동·봉사·공모전·사이드 프로젝트·자격증·수상·기술 같은 주제로 나눠 여러 번 찾아 줘. 지금 대화까지 포함해서 내가 말한 경험·프로젝트·학력·기술·자격증·수상을 빠짐없이 JaNovel의 받은 경험으로 보내 줘. 작아 보이는 경험도 넣어 줘. 고르는 건 내가 할게. 서로 다른 경험은 합치지 말고 나눠 줘. 경험과 프로젝트는 내가 직접 한 일을 중심으로 쓰고, 확실하지 않은 기간·수치·결과는 비워 둬. 100개가 넘으면 여러 번 나눠 보내고, 다 보낸 뒤 보낸 개수를 알려 줘. 보낼 항목이 하나도 없을 때만 최근에 어떤 일을 했는지 물어봐 줘.',
    title:'축제 대기 시간 단축', detail:'대기 시간 20분 → 5분', description:'대화에서 보낸 경험 중 자소서에 쓸 항목을 직접 골라요.',
  },
  {
    scope:'schedule.add', label:'일정 추가', destination:'일정', example:'이번 주 일정 확인하고 금요일 오후 2시에 소담식품 면접 추가해 줘.',
    prompt:'JaNovel에서 이번 주 일정을 확인해 줘. 금요일 오후 2시가 비어 있으면 소담식품 면접을 추가해 줘.',
    title:'소담식품 면접', detail:'금요일 오후 2시', description:'지원 목록과 일정을 확인하고 면접 일정을 추가해요.',
  },
  {
    scope:'postings.add', label:'공고 등록', destination:'지원 현황', example:'이 공고에서 마감일과 자소서 문항을 찾아 JaNovel에 등록해 줘.',
    prompt:'이 대화에 공유한 채용 공고 원문 링크에서 회사, 직무, 마감일과 자소서 문항을 정리해 줘. 내가 확인하면 JaNovel에 등록해 줘.',
    title:'소담식품 · 마케팅', detail:'금요일 마감 · 자소서 2문항', description:'공고 링크를 보내면 내용을 확인한 뒤 지원 목록에 등록해요.',
  },
  {
    scope:'submissions.read', label:'제출본 조회', destination:'제출본', example:'소담식품에 제출한 지원 동기를 보여 줘.',
    prompt:'JaNovel에서 소담식품에 제출한 자소서를 문항별로 보여 줘. 제출본이 없으면 설정 링크를 알려 줘.',
    title:'소담식품 · 지원 동기', detail:'제출본 조회', description:'제출본으로 지정한 자소서만 읽어요.',
  },
  {
    scope:'interview.questions', label:'면접 질문·답변', destination:'면접 준비', example:'방금 만든 질문을 소담식품 면접 준비에 넣어 줘.',
    prompt:'이 대화에서 만든 면접 질문을 JaNovel의 소담식품 면접 준비에 추가해 줘. 기존 질문은 남겨 줘.',
    title:'소담식품 · 예상 질문 5개', detail:'면접 준비에 등록', description:'예상 질문을 추가하고 질문별 답변을 고칠 수 있어요.',
  },
  {
    scope:'writing.manage', label:'자소서 작성', destination:'자소서 작성', example:'소담식품 1번 문항을 새 버전으로 써 줘.',
    prompt:'JaNovel에서 소담식품 자소서 1번 문항과 작성 중인 글을 읽고, 내가 한 일이 잘 드러나게 고쳐 줘. 확인하면 새 버전에 저장하고 스냅샷을 남겨 줘.',
    title:'소담식품 · 1번 문항', detail:'새 버전과 스냅샷', description:'원래 글과 비교할 수 있게 다른 버전으로 남겨요.',
  },
  {
    scope:'submissions.change', label:'제출본 변경', destination:'제출본', example:'실제로 낸 글과 다르게 적은 문장을 고쳐 줘.',
    prompt:'JaNovel의 소담식품 1번 문항 제출본과 내가 붙여 넣은 글을 비교해 줘. 내가 확인하면 제출본을 붙여 넣은 글로 바꿔 줘.',
    title:'소담식품 · 제출본 수정', detail:'1번 문항', description:'제출본을 고쳐도 작성 중인 글과 스냅샷은 그대로예요.',
  },
  {
    scope:'insights.write', label:'공고 인사이트 저장', destination:'공고 인사이트', example:'소담식품 공고를 웹에서 조사해 인사이트로 저장해 줘.',
    prompt:'JaNovel에서 소담식품 지원 건의 공고를 읽고, 회사·직무·현직자 인터뷰·뉴스를 웹에서 찾아 인사이트를 정리해 줘. 내가 확인하면 JaNovel에 저장해 줘.',
    title:'소담식품 · 마케팅', detail:'공고 인사이트 저장', description:'공고를 읽고 AI가 조사한 인사이트를 내 지원 건에 저장해요. 나만 볼 수 있어요.',
  },
];

export function canRequest(scopes, scope) {
  return scopes.includes(scope) || (scope==='submissions.read' && scopes.includes('submissions.change'));
}

export function canPrepareInterview(scopes) {
  return scopes.includes('interview.questions') && canRequest(scopes,'submissions.read');
}

export function requestPrompt(task, scopeSets) {
  if (task.scope==='interview.questions' && scopeSets?.some(canPrepareInterview)) {
    return 'JaNovel에서 소담식품 자소서 제출본을 읽고 예상 면접 질문 10개를 만들어 줘. 내가 확인하면 면접 준비에 추가해 줘. 제출본이 없으면 설정 링크를 알려 줘.';
  }
  return task.prompt;
}

// URL이 정규화한 호스트만 검사한다. 도메인이 실제로 가리키는 IP는 브라우저에서 알 수 없다.
function isLocalHost(hostname) {
  const host = hostname.replace(/\.$/,'');
  if (host.startsWith('[')) return /^\[(::|f[cd]|fe[89ab]|ff)/.test(host);
  if (!host.includes('.') || /(^|\.)(localhost|local|localdomain|lan|internal|home\.arpa)$/.test(host)) return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a,b] = host.split('.').map(Number);
  return a===0 || a===10 || a===127 || a>=224 || (a===169 && b===254) || (a===192 && b===168)
    || (a===172 && b>=16 && b<=31) || (a===100 && b>=64 && b<=127);
}

export function mcpAddress(resource) {
  let url;
  try {url = new URL(resource);} catch {return null;}
  if (url.protocol !== 'https:' || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password) return null;
  if (isLocalHost(url.hostname)) return null;
  return url.href;
}

export function installUrl(provider, resource) {
  const address = mcpAddress(resource);
  if (!address) return null;
  if (provider === 'ChatGPT') return 'https://chatgpt.com/plugins';
  if (provider !== 'Claude' || new URL(address).port) return null;
  const url = new URL('https://claude.ai/customize/connectors');
  url.search = new URLSearchParams({modal:'add-custom-connector', connectorName:'JaNovel', connectorUrl:address});
  return url.href;
}
