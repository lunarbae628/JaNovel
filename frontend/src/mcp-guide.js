export const tasks = [
  {
    scope:'schedule.add', label:'일정 추가', destination:'일정', example:'이번 주 일정 확인하고 금요일 오후 2시에 모노랩 면접 추가해 줘.',
    prompt:'JaNovel에서 이번 주 일정을 확인해 줘. 금요일 오후 2시가 비어 있으면 모노랩 면접을 추가해 줘.',
    title:'모노랩 면접', detail:'금요일 오후 2시', description:'지원 목록과 일정을 확인하고 면접 일정을 추가해요.',
  },
  {
    scope:'postings.add', label:'공고 등록', destination:'지원 현황', example:'이 공고에서 마감일과 자소서 문항을 찾아 JaNovel에 등록해 줘.',
    prompt:'이 대화에 공유한 채용 공고 원문 링크에서 회사, 직무, 마감일과 자소서 문항을 정리해 줘. 내가 확인하면 JaNovel에 등록해 줘.',
    title:'모노랩 · 백엔드 엔지니어', detail:'금요일 마감 · 자소서 2문항', description:'공고 링크를 보내면 내용을 확인한 뒤 지원 목록에 등록해요.',
  },
  {
    scope:'experiences.import', label:'경험 가져오기', destination:'받은 경험', example:'아까 얘기한 검색 속도 개선 경험을 JaNovel로 보내 줘.',
    prompt:'이 대화에서 내가 직접 한 일과 결과를 정리해서 JaNovel로 보내 줘. 확인되지 않은 기간과 수치는 빼 줘.',
    title:'상품 검색 속도 개선', detail:'응답 시간 820ms → 140ms', description:'대화에서 보낸 경험 중 자소서에 쓸 항목을 직접 골라요.',
  },
];

export function mcpAddress(resource) {
  let url;
  try {url = new URL(resource);} catch {return null;}
  if (url.protocol !== 'https:' || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password) return null;
  if (/^(localhost|127\..*|0\.0\.0\.0|\[::1\])$/.test(url.hostname)) return null;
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
