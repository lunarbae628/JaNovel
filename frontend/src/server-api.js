import {auth} from './auth.js';

// 함수를 만든 시점의 로그인으로 서버 API를 부른다.
// version이 있으면 If-Match로 보내고, 응답 ETag의 새 버전을 돌려준다. 실패하면 status·code를 담아 던진다.
// body가 FormData면 multipart로 보낸다. 경계값이 든 Content-Type은 브라우저가 정하고, 큰 파일을 올릴 수 있게 시간을 넉넉히 준다.
export function serverRequest(send = auth.bindFetch()) {
  return async (method, path, body, version, {signal, keepalive = false, timeoutMs} = {}) => {
    const multipart = body instanceof FormData;
    const headers = {};
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
    if (version != null && method !== 'GET') headers['If-Match'] = '"' + version + '"';
    const sentBody = body === undefined || multipart ? body : JSON.stringify(body);
    const timeout = AbortSignal.timeout(timeoutMs ?? (multipart ? 60_000 : 10_000));
    const response = await send(path, {method, headers, body: sentBody, cache: 'no-store',
      keepalive: keepalive && !multipart && new TextEncoder().encode(sentBody).length < 60 * 1024,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout}, {allowRefresh: !keepalive});
    const tag = response.headers.get('ETag')?.replace(/^(?:W\/)?"|"$/g, '');
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      const error = new Error(data?.message || 'SERVER_ERROR');
      error.status = response.status;
      error.code = data?.error;
      error.body = data;
      throw error;
    }
    // 일반 버전은 숫자이고 녹음 버전은 UUID다.
    return {body: data, version: /^\d+$/.test(tag) ? Number(tag) : tag || null};
  };
}
