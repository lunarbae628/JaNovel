import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuestion, graphRecords, snapshot, updateDraft} from '../src/model.js';
import {applyWritingHistory, draftWrites, receiveDraft, resolveDraftConflict} from '../src/writing-sync.js';

const key = 'preview:12';
const draft = (body, revision, baseSnapshotId = null) => ({body, revision, baseSnapshotId, dirty: !!body, updatedAt: '2026-11-28T00:00:00Z'});
const version = (id, record, fields = {}) => ({id, name: '기본', position: 1, createdAt: record.updatedAt,
  fromSnapshotId: null, draft: record, snapshots: [], ...fields});
const history = (versions, activeVersionId = versions[0].id, submission = null) => ({questionId: 12, versions, activeVersionId, submission});

test('서버 버전과 스냅샷, 제출본을 작성 화면의 이력으로 읽는다', () => {
  const original = createQuestion();
  const saved = {id: 31, number: 1, title: '첫 기록', description: null, body: '보관한 글', createdAt: draft('', 0).updatedAt, parentIds: []};
  const first = version(11, draft('첫 본문', 2, 31), {snapshots: [saved]});
  const second = version(12, draft('서버에서 마지막으로 쓰던 글', 1, 31), {position: 2, name: '다른 버전', fromSnapshotId: 31});
  const submission = {body: saved.body, sourceSnapshotId: 31, sourceVersionId: null, label: saved.title, updatedAt: saved.createdAt};
  const loaded = applyWritingHistory(original, history([first, second], 12, submission), key);
  assert.equal(loaded.branches[0].id, original.branches[0].id);
  assert.equal(loaded.branches.find(branch => branch.id === loaded.activeBranchId).draft.text, second.draft.body);
  assert.equal(loaded.snapshots[0].text, saved.body);
  assert.equal(loaded.branches[1].fromIds[0], loaded.snapshots[0].id);
  assert.equal(loaded.submissionHistory.at(-1).text, saved.body);
  assert.doesNotThrow(() => graphRecords(loaded));
  assert.deepEqual(draftWrites(loaded, key), []);
});

test('기존 로컬 이력을 보존하고 비어 있는 서버에는 초안만 보낸다', () => {
  let local = createQuestion();
  const id = local.branches[0].id;
  local = snapshot(updateDraft(local, id, '보관한 로컬 글'), id, '예전 기록');
  local = updateDraft(local, id, '새 로컬 글');
  const loaded = applyWritingHistory(local, history([version(11, draft('', 0))]), key);
  assert.deepEqual(loaded.snapshots, local.snapshots);
  assert.equal(loaded.branches[0].draft.text, '새 로컬 글');
  assert.deepEqual(draftWrites(loaded, key), [{versionId: 11, body: '새 로컬 글', revision: 0}]);
  assert.deepEqual(draftWrites(loaded, 'another-workspace'), []);
});

test('저장 응답 전에 추가로 쓴 글을 남기고 다음 저장 번호로 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '저장 중 다시 고친 글');
  const result = receiveDraft(edited, key, 11, draft('처음 보낸 글', 2), '처음 보낸 글');
  assert.equal(result.branches[0].draft.text, '저장 중 다시 고친 글');
  assert.deepEqual(draftWrites(result, key), [{versionId: 11, body: '저장 중 다시 고친 글', revision: 2}]);
});

test('충돌하면 두 본문을 남기고 선택 전에는 다시 저장하지 않는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '내가 쓴 글');
  const result = receiveDraft(edited, key, 11, draft('다른 탭에서 쓴 글', 2), '내가 쓴 글', true);
  assert.deepEqual(draftWrites(result, key), []);
  assert.equal(result.branches[0].draft.text, '내가 쓴 글');
  assert.deepEqual(draftWrites(resolveDraftConflict(result, key, 11, 'local'), key),
    [{versionId: 11, body: '내가 쓴 글', revision: 2}]);
  const chosen = resolveDraftConflict(result, key, 11, 'server');
  assert.equal(chosen.branches[0].draft.text, '다른 탭에서 쓴 글');
  assert.deepEqual(draftWrites(chosen, key), []);
});

test('재접속 중 서버 초안이 먼저 바뀌어도 저장 대기 중이던 로컬 글을 보존한다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '저장하지 못한 글');
  const pulled = applyWritingHistory(edited, history([version(11, draft('다른 탭에서 쓴 글', 2))]), key);
  assert.equal(pulled.branches[0].draft.text, '저장하지 못한 글');
  assert.deepEqual(draftWrites(pulled, key), []);
});

test('저장 응답이 유실돼도 서버에 같은 글이 있으면 다음 입력을 새 번호로 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '저장 도중 또 고친 글');
  const recovered = receiveDraft(edited, key, 11, draft('이미 저장한 글', 2), '이미 저장한 글', true);
  assert.deepEqual(draftWrites(recovered, key), [{versionId: 11, body: '저장 도중 또 고친 글', revision: 2}]);
});

test('서버에서 삭제한 버전의 로컬 본문을 남기고 그 버전으로 다시 저장하지 않는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '서버 삭제 전 편집한 글');
  const pulled = applyWritingHistory(edited, history([version(12, draft('', 0))]), key);
  assert.equal(pulled.branches[0].draft.text, '서버 삭제 전 편집한 글');
  assert.deepEqual(draftWrites(pulled, key), []);
});

test('서버의 현재 버전을 처음 열면 사용하지 않은 빈 기본 버전을 표시하지 않는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(12, draft('현재 글', 1), {name:'현재 버전', position:2})]), key);
  assert.deepEqual(loaded.branches.map(branch => branch.name), ['현재 버전']);
  assert.equal(loaded.activeBranchId, loaded.branches[0].id);
});

