export const tasks = [
  {
    scope:'experiences.import', label:'경험 가져오기', destination:'받은 경험', example:'아까 얘기한 축제 부스 경험을 JaNovel로 보내 줘.',
    prompt:'이 대화에서 내가 직접 한 일과 결과를 정리해서 JaNovel로 보내 줘. 확인되지 않은 기간과 수치는 빼 줘.',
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
];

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
