import {serverRequest} from './server-api.js';

export const connectionsKey = ['mcp-connections'];
export const workScopes = {
  'experiences.import': ['경험 가져오기', '받은 경험에 보냅니다. 내 경험에 저장할 항목은 직접 고릅니다.'],
  'postings.add': ['공고 등록', '지원 건 목록을 보고 새 공고를 등록할 수 있습니다.'],
  'schedule.add': ['일정 추가', '지원 건과 일정 목록을 보고 새 일정을 추가할 수 있습니다.'],
  'submissions.read': ['제출본 조회', '지원 건 목록과 제출본으로 지정한 자소서 전문을 읽습니다.'],
  'interview.questions': ['면접 질문·답변', '지원 건 목록과 면접 질문·답변을 읽고, 질문을 추가하거나 질문과 답변을 수정합니다.'],
  'writing.manage': ['자소서 작성', '지원 건 목록과 공통·회사별 자소서의 문항 및 작성 이력을 읽고 글을 수정합니다. 버전을 만들고 스냅샷을 남길 수 있습니다.'],
  'submissions.change': ['제출본 변경', '지원 건 목록과 제출본 전문을 읽고 바로 수정합니다. 자소서 작성도 허용하면 버전이나 스냅샷을 제출본으로 지정할 수 있습니다.'],
  'insights.write': ['공고 인사이트 저장', '지원 건 공고를 읽고, 내 AI가 만든 인사이트를 저장합니다. 저장한 인사이트는 나만 봅니다.'],
};

export const optionalScopes = ['submissions.read','interview.questions','writing.manage','submissions.change','insights.write'];

export function defaultScopes(scopes) {
  return scopes.filter(scope => !optionalScopes.includes(scope));
}

export function connectionRequest(route, origin) {
  const authorizeUrl = new URLSearchParams(route.slice('/connect?'.length)).get('continue');
  if (!authorizeUrl?.startsWith(origin + '/oauth2/authorize?')) return null;
  const {searchParams, hash} = new URL(authorizeUrl);
  const clientId = searchParams.get('client_id');
  const redirectUri = searchParams.get('redirect_uri');
  const requested = (searchParams.get('scope') ?? '').split(' ');
  const scopes = Object.keys(workScopes).filter(scope => requested.includes(scope));
  if (!clientId || !redirectUri || hash || !scopes.length) return null;
  return {authorizeUrl, clientId, redirectUri, scopes};
}

export function mcpApi(send = serverRequest()) {
  const connections = '/api/mcp/connections';
  return {
    async fetchClient({clientId, redirectUri}, signal) {
      const path = '/api/mcp/clients/' + encodeURIComponent(clientId) + '?redirectUri=' + encodeURIComponent(redirectUri);
      return (await send('GET', path, undefined, undefined, {signal})).body;
    },
    async approve(request, scopes, redirect = url => location.replace(url)) {
      const {body} = await send('POST', '/api/mcp/approvals', {authorizeUrl:request.authorizeUrl, scopes});
      const endpoint = new URL(request.authorizeUrl).origin + '/oauth2/authorize?';
      if (!body?.authorizeUrl?.startsWith(endpoint)) throw new Error('INVALID_APPROVAL');
      redirect(body.authorizeUrl);
    },
    async fetchConnections(signal) {
      return (await send('GET', connections, undefined, undefined, {signal})).body;
    },
    async disconnect(clientId, client) {
      await send('DELETE', connections + '/' + encodeURIComponent(clientId));
      await client.cancelQueries({queryKey:connectionsKey});
      client.setQueryData(connectionsKey, rows => rows?.filter(row => row.clientId !== clientId));
      await client.invalidateQueries({queryKey:connectionsKey});
    },
  };
}
