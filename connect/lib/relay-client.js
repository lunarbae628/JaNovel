import {setTimeout as wait} from 'node:timers/promises';
import {Notice, serverUrl} from './config.js';
import * as store from './credentials.js';

export async function runRelay({agent, handle, signal, credentials = store, fetch = globalThis.fetch,
  print = console.log, sleep = wait}) {
  const url = serverUrl() + '/api/device/requests';
  let tokens = await credentials.load(agent);
  if (!tokens) throw new Notice('node connect login codex로 먼저 등록해 주세요.');

  const stillRegistered = () => credentials.load(agent)?.refresh_token === tokens.refresh_token;

  async function retry(url, options) {
    let delay = 1000;
    for (;;) {
      signal?.throwIfAborted();
      try {
        const timeout = AbortSignal.timeout(35_000);
        const response = await fetch(url, {...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout});
        if (options.method === 'GET' && response.status === 200) {
          const task = await response.json();
          return {status: 200, task};
        }
        if (response.status < 500) return response;
        await response.body?.cancel();
      } catch (error) {
        if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
      }
      await sleep(delay, undefined, {signal});
      delay = Math.min(delay * 2, 30_000);
    }
  }

  // 폴링, 답 전송 모두 같은 호출을 한 번만 재인증한다. 모델은 다시 부르지 않는다.
  async function send(path = '', body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!stillRegistered()) return null;
      const headers = {Authorization: 'Bearer ' + tokens.access_token};
      if (body) headers['Content-Type'] = 'application/json';
      const response = await retry(url + path, {
        method: body ? 'POST' : 'GET', headers, body, redirect: 'manual',
      });
      if (response.status !== 401) return response;
      await response.body?.cancel();
      if (attempt === 0) tokens = await credentials.refresh(agent, retry, tokens);
      if (!tokens) break;
    }
    return null;
  }

  for (;;) {
    const poll = await send();
    if (!poll || !stillRegistered()) break;
    if (poll.status === 204) {
      const seconds = Number(poll.headers.get('Retry-After'));
      if (seconds > 0) await sleep(seconds * 1000, undefined, {signal});
      continue;
    }
    if (poll.status !== 200) throw new Notice('기기 요청을 가져올 수 없어요. 서버 설정을 확인해 주세요.');
    const {id, payload} = poll.task;
    const result = await handle(payload);
    const body = result.kind === 'reply' ? result.body : {reason: result.reason};
    const response = await send('/' + encodeURIComponent(id) + '/' + result.kind, JSON.stringify(body));
    if (!response) break;
    // 서버가 이미 만료시켰거나 형식 오류를 처리한 답은 다시 보내지 않는다.
    if (![204, 400, 404].includes(response.status)) throw new Notice('답을 보낼 수 없어요.');
    await response.body?.cancel();
  }
  print('연결이 해제됐어요');
}
