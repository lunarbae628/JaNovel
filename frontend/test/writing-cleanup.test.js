import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuestion, snapshot, updateDraft, validateStore} from '../src/model.js';
import {createWritingOption} from '../src/writing-options.js';
import {applyWritingHistory, dropBrowserOnlyRecords} from '../src/writing-sync.js';

const key = 'preview:12';
const draft = (body, revision, baseSnapshotId = null) => ({body, revision, baseSnapshotId, dirty: !!body, updatedAt: '2026-12-02T00:00:00Z'});
const shot = (id, number, body, parentIds = []) => ({id, number, title: null, description: null, body, createdAt: '2026-12-02T00:00:00Z', parentIds});
const version = (id, record, fields = {}) => ({id, name: '기본', position: 1, createdAt: record.updatedAt, fromSnapshotId: null, draft: record, snapshots: [], ...fields});
const history = versions => ({questionId: 12, versions, activeVersionId: versions[0].id, submission: null});
const inStore = question => ({version: 1, applications: [{...seedApplication(), questions: [question]}], profile: {name: ''}, preferences: {}});
import {createApplication} from '../src/seed.js';
const seedApplication = () => createApplication({company: '정리 검증', role: '백엔드', questions: [{prompt: '문항', limit: 700}]});

// 서버와 연결하기 전에 브라우저에서 기본 버전에 스냅샷을 남기고 버전을 하나 더 만든 문항
function localQuestion() {
  let q = createQuestion();
  const main = q.branches[0].id;
  q = snapshot(updateDraft(q, main, '브라우저에서 남긴 글'), main, '브라우저 기록');
  q = createWritingOption(q, '브라우저 버전');
  return snapshot(updateDraft(q, q.activeBranchId, '브라우저 버전 글'), q.activeBranchId, '브라우저 버전 기록');
}
const serverHistory = () => history([version(11, draft('서버 기록 글', 2, 31), {snapshots: [shot(31, 1, '서버 기록 글')]})]);

test('서버 이력을 불러오면 서버 문항 안의 브라우저 전용 버전과 스냅샷을 지운다', () => {
  const local = localQuestion();
  const loaded = applyWritingHistory(local, serverHistory(), key);
  assert.deepEqual(loaded.branches.map(item => item.name), ['기본']);
  assert.deepEqual(loaded.snapshots.map(item => item.id), ['server-snapshot-31']);
  assert.equal(loaded.branches[0].draft.text, '브라우저에서 남긴 글');
  assert.doesNotThrow(() => validateStore(inStore(loaded)));
});

test('지운 브라우저 스냅샷을 기준으로 쓰던 글은 그대로 두고 기준을 서버 기준으로 바꾼다', () => {
  const loaded = applyWritingHistory(createQuestion(), serverHistory(), key);
  const main = loaded.branches[0].id;
  const local = {id: 'snapshot-local', branchId: main, text: '브라우저 기록', title: '브라우저 기록', description: '', label: 'v9',
    order: 9, createdAt: '2026-12-02T00:00:00Z', parentIds: ['server-snapshot-31']};
  const pointed = {...loaded, snapshots: [...loaded.snapshots, local], branches: loaded.branches.map(item => item.id === main
    ? {...item, snapshotIds: [...item.snapshotIds, local.id], draft: {...item.draft, text: '쓰던 글', baseIds: [local.id], dirty: true}} : item)};
  const result = dropBrowserOnlyRecords(pointed, key).question;
  const branch = result.branches.find(item => item.id === main);
  assert.equal(branch.draft.text, '쓰던 글');
  assert.deepEqual(branch.draft.baseIds, ['server-snapshot-31']);
  assert.equal(branch.draft.dirty, true);
  assert.doesNotThrow(() => validateStore(inStore(result)));
});

test('서버 이력을 받은 적 없는 문항은 무엇이 브라우저 전용인지 알 수 없어 건드리지 않는다', () => {
  assert.equal(dropBrowserOnlyRecords(createQuestion(), key), null);
});

test('지울 기록이 없으면 같은 문항을 돌려준다', () => {
  const synced = applyWritingHistory(createQuestion(), history([version(11, draft('서버 글', 1))]), key);
  const result = dropBrowserOnlyRecords(synced, key);
  assert.deepEqual({versions: result.versions, snapshots: result.snapshots}, {versions: 0, snapshots: 0});
  assert.equal(result.question, synced);
});
