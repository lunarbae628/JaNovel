import {randomUUID} from 'node:crypto';
import {chmodSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const root = join(homedir(), '.janovel');
export const paths = {
  root,
  workspace: join(root, 'workspace'),
  codexHome: join(root, 'codex-home'),
  credentials: agent => join(root, 'credentials', agent + '.json'),
};
export const model = 'gpt-6.3-astra';
export const effort = 'medium';

// 터미널에는 직접 작성한 안내만 출력한다. 원격 응답과 오류 원문에는 개인정보가 있을 수 있다.
export class Notice extends Error {}

export function trustedUrl(address) {
  const url = new URL(address);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password) {
    throw new Notice('JaNovel에는 HTTPS 주소 또는 로컬 HTTP 주소를 사용해 주세요.');
  }
  return url;
}

export function serverUrl() {
  const url = trustedUrl(process.env.JANOVEL_URL || 'http://localhost:5173');
  if (url.pathname !== '/' || url.search || url.hash) throw new Notice('JANOVEL_URL에서 경로와 쿼리를 빼 주세요.');
  return url.origin;
}

export function privateDir(path) {
  mkdirSync(path, {recursive: true, mode: 0o700});
  if (!lstatSync(path).isDirectory()) throw new Notice('전용 폴더에 바로 가기를 쓸 수 없어요.');
  chmodSync(path, 0o700);
}

export function writePrivate(path, text) {
  const temp = path + '.' + randomUUID();
  try {
    writeFileSync(temp, text, {flag: 'wx', mode: 0o600});
    renameSync(temp, path);
  } finally {
    rmSync(temp, {force: true});
  }
}
