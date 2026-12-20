export const deviceConnectionsKey = ['device-connections'];
export const responderKey = ['chat', 'responder'];

export function normalizeUserCode(input) {
  const code = input?.replace(/[\s-]/g,'');
  if (!/^[a-zA-Z]{8}$/.test(code ?? '')) return null;
  return (code.slice(0,4) + '-' + code.slice(4)).toUpperCase();
}

export function deviceRequest(route) {
  const [path, search] = route.split('?');
  const codes = new URLSearchParams(search).getAll('user_code');
  const userCode = codes.length === 1 && normalizeUserCode(codes[0]);
  return path === '/device' && userCode ? {userCode} : null;
}

export function effectiveResponder(selected, connections) {
  return selected === 'codex' && connections?.some(row => row.agent === 'codex' && row.online) ? 'codex' : 'janovel';
}

// 서버의 마지막 폴링 시각에서 35초가 지나면 정기 조회보다 먼저 확인한다.
export function refreshAfter(connections) {
  if (connections === null) return false;
  const pc = connections?.find(row => row.agent === 'codex' && row.online);
  return Math.min(30_000, pc?.onlineForMs || 30_000);
}

export function deviceApi(send) {
  const approvals = '/api/device/approvals', connections = '/api/device/connections';
  return {
    fetchApproval: async (userCode, signal) =>
      (await send('GET', approvals + '/' + encodeURIComponent(userCode), undefined, undefined, {signal})).body,
    approve: userCode => send('POST', approvals, {userCode}),
    async fetchConnections(signal) {
      try {
        return (await send('GET', connections, undefined, undefined, {signal})).body;
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    disconnect: agent => send('DELETE', connections + '/' + encodeURIComponent(agent)),
  };
}
