import {setTimeout as wait} from 'node:timers/promises';
import {Notice, trustedUrl} from './config.js';
import {postForm, save} from './credentials.js';

export async function login(agent, {fetch = globalThis.fetch, print = console.log, sleep = wait} = {}) {
  const auth = await postForm(fetch, 'device_authorization', {scope: 'device.chat offline_access', agent});
  if (!auth.ok) throw new Notice('기기 코드를 받지 못했어요. 서버 주소와 기기 연결 설정을 확인해 주세요.');
  const code = await auth.json();
  const uri = code.verification_uri_complete ?? code.verification_uri;
  if (!code.device_code || !/^[A-Z]{4}-[A-Z]{4}$/.test(code.user_code) ||
      !uri || uri.includes(code.device_code) || /[\u0000-\u001f\u007f]/.test(uri)) {
    throw new Notice('기기 승인 코드나 주소가 올바르지 않아요.');
  }
  const approval = trustedUrl(uri);
  const deadline = Date.now() + code.expires_in * 1000;
  let interval = (code.interval || 5) * 1000;
  print('JaNovel에서 코드를 확인하고 연결을 승인해 주세요.');
  print(code.user_code);
  print(approval.href);

  while (Date.now() + interval < deadline) {
    await sleep(interval);
    const response = await postForm(fetch, 'token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: code.device_code,
    });
    const result = await response.json();
    if (response.ok) {
      save(agent, result);
      print('기기를 등록했어요. node connect codex로 연결해 주세요.');
      return;
    }
    if (result.error === 'authorization_pending') continue;
    if (result.error === 'slow_down') interval += 5000;
    else if (result.error === 'expired_token') break;
    else if (result.error === 'access_denied') return print('기기 연결이 거절됐어요.');
    else throw new Notice('기기 연결에 실패했어요. 다시 등록해 주세요.');
  }
  print('기기 코드가 만료됐어요. 다시 등록해 주세요.');
}
