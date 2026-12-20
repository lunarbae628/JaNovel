import assert from 'node:assert/strict';
import test from 'node:test';
import {deviceApi, deviceRequest, effectiveResponder, normalizeUserCode, refreshAfter} from '../src/device-api.js';

test('기기 코드는 영문 여덟 자리만 받아 공백과 하이픈을 정리한다',()=>{
  for(const code of ['bcdf ghjk','bcdfghjk','BCDF-GHJK']) assert.equal(normalizeUserCode(code),'BCDF-GHJK');
  for(const code of ['abc','12345678','abcdßef',null]) assert.equal(normalizeUserCode(code),null);
});

test('기기 승인 경로에서만 터미널 코드를 읽는다',()=>{
  assert.deepEqual(deviceRequest('/device?user_code=bcdf-ghjk'),{userCode:'BCDF-GHJK'});
  assert.equal(deviceRequest('/device'),null);
  assert.equal(deviceRequest('/devices?user_code=BCDF-GHJK'),null);
  assert.equal(deviceRequest('/device?user_code=BCDF-GHJK&user_code=ZZZZ-YYYY'),null);
});

test('내 PC의 Codex가 온라인이고 사용자가 선택했을 때만 Codex로 보낸다',()=>{
  const pc={agent:'codex',online:true,onlineForMs:4300};
  assert.equal(effectiveResponder('codex',[pc]),'codex');
  assert.equal(effectiveResponder('janovel',[pc]),'janovel');
  for(const rows of [null,[],[{...pc,online:false}],[{...pc,agent:'other'}]])
    assert.equal(effectiveResponder('codex',rows),'janovel');
  assert.equal(refreshAfter([pc]),4300);
  assert.equal(refreshAfter([]),30000);
  assert.equal(refreshAfter(null),false);
});

test('승인 조회와 명시적 승인, 목록과 연결 해제를 구분하고 기능이 꺼진 서버는 재조회하지 않는다',async()=>{
  const calls=[];
  const api=deviceApi(async (method,path,body)=>{calls.push([method,path,body]);return {body:[]};});
  await api.fetchApproval('BCDF-GHJK');
  await api.approve('BCDF-GHJK');
  await api.fetchConnections();
  await api.disconnect('codex');
  assert.deepEqual(calls,[
    ['GET','/api/device/approvals/BCDF-GHJK',undefined],
    ['POST','/api/device/approvals',{userCode:'BCDF-GHJK'}],
    ['GET','/api/device/connections',undefined],
    ['DELETE','/api/device/connections/codex',undefined],
  ]);
  const missing=deviceApi(async()=>{throw Object.assign(new Error(),{status:404});});
  assert.equal(await missing.fetchConnections(),null);
  await assert.rejects(missing.fetchApproval('BCDF-GHJK'),{status:404});
});
