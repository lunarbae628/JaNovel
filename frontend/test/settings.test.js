import test from 'node:test';
import assert from 'node:assert/strict';
import {settingsApi} from '../src/settings.js';
import {serverRequest} from '../src/server-api.js';

test('개인 설정은 편집을 시작한 버전으로 저장하며 충돌한 입력을 유지한다', async () => {
  const requests = [];
  const api = settingsApi(serverRequest(async (url, init) => {
    assert.equal(url, '/api/me/settings');
    if (init.method === 'GET') return Response.json({targetRole:'개발자', writingStyle:'간결하게', version:3});
    requests.push({body:JSON.parse(init.body), method:init.method, version:init.headers['If-Match']});
    return Response.json({error:'SETTINGS_CONFLICT'}, {status:409});
  }));
  const draft = {...await api.get(), targetRole:'백엔드'};
  await assert.rejects(api.save(draft), {status:409});
  assert.deepEqual(draft, {targetRole:'백엔드', writingStyle:'간결하게', version:3});
  assert.deepEqual(requests, [{method:'PUT', version:'"3"', body:{targetRole:'백엔드', writingStyle:'간결하게'}}]);
});
