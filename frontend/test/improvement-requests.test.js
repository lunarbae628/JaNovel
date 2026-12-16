import assert from 'node:assert/strict';
import test from 'node:test';
import {improvementApi, inboxItems, submission, markRead} from '../src/improvement-requests.js';

test('의견 내용만 다듬어 보내고 전송 결과를 모를 때 같은 글은 같은 번호로 재시도한다', async () => {
  const calls = [];
  const api = improvementApi(async (...args) => {calls.push(args); return {};});
  const first = submission('  알림을 받고 싶어요. ');
  assert.ok(first.requestId);
  assert.equal(submission(first.content, first), first);
  assert.notEqual(submission('다른 내용', first).requestId, first.requestId);
  assert.notEqual(submission(first.content).requestId, first.requestId);
  assert.equal(submission('  \n\uFEFF'), null);
  assert.equal(submission('가'.repeat(1001)), null);
  assert.ok(submission('가'.repeat(1000)));
  await api.submit(first);
  assert.deepEqual(calls, [['POST','/api/improvement-requests',{requestId:first.requestId,content:'알림을 받고 싶어요.'}]]);
});

test('운영자 목록은 마지막 번호 이전의 안 읽은 의견을 요청하고 열람한 항목만 읽음으로 바꾼다', async () => {
  const calls = [];
  const api = improvementApi(async (...args) => {calls.push(args); return {body:{items:[]}};});
  assert.deepEqual(await api.list(true, 53), {items:[]});
  await api.read(51);
  assert.equal(calls[0][1], '/api/admin/improvement-requests?unread=true&before=53');
  assert.deepEqual(calls[1], ['PUT','/api/admin/improvement-requests/51/read']);
  const data = {pages:[{unread:2,items:[{id:53}]},{unread:2,items:[{id:51}]}]};
  const updated = markRead(data, 51);
  assert.equal(updated.pages[0].unread, 1);
  assert.ok(updated.pages[1].items[0].readAt);
  assert.equal(updated.pages[0].items[0].readAt, undefined);
  assert.equal(markRead(updated, 51).pages[0].unread, 1);
});

test('재조회에서 빠진 본문은 펼친 동안만 원래 순서에 남기고 서버가 다시 보내면 중복하지 않는다', () => {
  const open = {id:4, content:'읽던 의견', readAt:'2026-12-16T01:00:00Z'};
  const pages = [{items:[{id:5}]},{items:[{id:3}]}];
  assert.deepEqual(inboxItems(pages, true, open), [{id:5}, open, {id:3}]);
  assert.deepEqual(inboxItems(pages, true, null), [{id:5}, {id:3}]);
  assert.deepEqual(inboxItems([{items:[]}], true, open), [open]);
  const saved = {...open, readAt:'2026-12-16T00:58:00Z'};
  assert.deepEqual(inboxItems([{items:[saved]}], false, open), [saved]);
  assert.deepEqual(inboxItems([{items:[saved]}], true, null), []);
});
