import {lstatSync, mkdirSync, readFileSync, rmdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {Notice, paths, privateDir, serverUrl, writePrivate} from './config.js';

export function save(agent, {access_token, refresh_token}, previous) {
  if (!access_token || !refresh_token) throw new Notice('기기 토큰을 받지 못했어요.');
  const file = paths.credentials(agent);
  privateDir(paths.root);
  privateDir(dirname(file));
  // 로그인 프로세스가 등록을 바꾸는 도중 이전 계정의 갱신 결과가 덮어쓰지 않게 한다.
  const lock = file + '.lock';
  try {
    mkdirSync(lock, {mode: 0o700});
  } catch (error) {
    if (error.code === 'EEXIST') throw new Notice('다른 연결 프로그램이 기기 등록을 갱신 중이에요. 잠시 뒤 다시 시도해 주세요.');
    throw error;
  }
  try {
    if (previous && load(agent)?.refresh_token !== previous.refresh_token) return false;
    writePrivate(file, JSON.stringify({origin: serverUrl(), access_token, refresh_token}));
    return true;
  } finally {
    rmdirSync(lock);
  }
}

export function load(agent) {
  const file = paths.credentials(agent);
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || (stat.mode & 0o077)) throw new Notice('기기 토큰 파일의 권한을 600으로 설정해 주세요.');
    const {origin, access_token, refresh_token} = JSON.parse(readFileSync(file, 'utf8'));
    return origin === serverUrl() && access_token && refresh_token ? {access_token, refresh_token} : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function postForm(fetch, path, fields) {
  return fetch(serverUrl() + '/oauth2/' + path, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({client_id: 'janovel-connect', ...fields}),
  });
}

export async function refresh(agent, fetch, previous = load(agent)) {
  if (!previous || load(agent)?.refresh_token !== previous.refresh_token) return null;
  let tokens;
  try {
    const response = await postForm(fetch, 'token', {
      grant_type: 'refresh_token', refresh_token: previous.refresh_token,
    });
    if (!response.ok) return null;
    tokens = await response.json();
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error.name === 'TimeoutError') return null;
    throw error;
  }
  if (!tokens?.access_token || !tokens.refresh_token) return null;
  return save(agent, tokens, previous) ? tokens : null;
}
