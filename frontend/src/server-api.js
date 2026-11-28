import {essayTemplateAccessKey} from './essay-template.js';

// 서버 API를 부르는 함수를 만든다. 사용자는 공통 자소서와 같은 미리보기 접근 키로 구분한다.
// version이 있으면 If-Match로 보내고, 응답 ETag의 새 버전을 돌려준다. 실패하면 status·code를 담아 던진다.
export function serverRequest(profile) {
  return async (method, path, body, version, {signal, keepalive = false} = {}) => {
    const headers = {Authorization: 'Bearer ' + essayTemplateAccessKey(profile)};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (version != null && method !== 'GET') headers['If-Match'] = '"' + version + '"';
    const textBody = body === undefined ? undefined : JSON.stringify(body);
    const timeout = AbortSignal.timeout(10_000);
    const response = await fetch(path, {method, headers, body: textBody, cache: 'no-store',
      keepalive: keepalive && new TextEncoder().encode(textBody).length < 60 * 1024,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout});
    const tag = response.headers.get('ETag');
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
    return {body: data, version: tag ? Number(tag.replace(/\D/g, '')) : null};
  };
}
