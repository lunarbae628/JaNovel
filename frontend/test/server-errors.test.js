import assert from 'node:assert/strict';
import test from 'node:test';
import {serverErrorKind, serverErrorMessage} from '../src/server-errors.js';

for (const [status, kind, message] of [
  [undefined, 'offline', '서버에 연결하지 못했어요. 다시 시도해 주세요.'],
  [409, 'conflict', '다른 곳에서 바뀌었어요.'],
  [400, 'invalid', '서버가 설명한 입력 오류'],
  [413, 'invalid', '서버가 설명한 입력 오류'],
  [415, 'invalid', '서버가 설명한 입력 오류'],
  [404, 'notFound', '요청한 내용을 찾을 수 없어요.'],
  [401, 'auth', '다시 로그인해 주세요.'],
  [403, 'auth', '접근 권한이 없어요.'],
  [503, 'server', '서버에 연결하지 못했어요. 다시 시도해 주세요.'],
]) {
  test((status ?? '네트워크 오류') + ' 상태의 오류를 ' + kind + '로 분류하고 문구를 고른다', () => {
    const error = Object.assign(new Error('서버가 설명한 입력 오류'), {status});
    assert.equal(serverErrorKind(error), kind);
    assert.equal(serverErrorMessage(error), message);
  });
}
