import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuestion, graphRecords, snapshot, updateDraft} from '../src/model.js';
import {applyWritingHistory, draftWrites, markUnconfirmed, receiveDraft, receiveSnapshot, receiveSnapshotConflict,
  receiveVersion, removeServerSnapshot, removeServerVersion, renameServerVersion, resolveDraftConflict,
  serverSnapshotId} from '../src/writing-sync.js';

const key = 'preview:12';
const draft = (body, revision, baseSnapshotId = null) => ({body, revision, baseSnapshotId, dirty: !!body, updatedAt: '2026-11-28T00:00:00Z'});
const version = (id, record, fields = {}) => ({id, name: '기본', position: 1, createdAt: record.updatedAt,
  fromSnapshotId: null, draft: record, snapshots: [], ...fields});
const history = (versions, activeVersionId = versions[0].id, submission = null) => ({questionId: 12, versions, activeVersionId, submission});

test('작성 화면을 다시 열면 캐시와 달라도 서버에서 마지막으로 연 버전을 고른다', () => {
  const versions = [version(11, draft('첫 글', 1)), version(12, draft('두 번째 글', 1), {name: '다른 안', position: 2})];
  const cached = applyWritingHistory(createQuestion(), history(versions), key);
  const reopened = applyWritingHistory(cached, history(versions, 12), key, {preferActive: true});
  assert.equal(reopened.activeBranchId, 'server-version-12');
});

test('서버에서 확정한 제출본이 브라우저에만 남은 이전 제출본을 대신한다', () => {
  const question = {...createQuestion(), submissionHistory: [{id: 'old-submission', text: '이전 브라우저 글'}]};
  const remote = {body: '서버에서 확정한 글', sourceVersionId: 11, sourceSnapshotId: null, updatedAt: '2026-11-28T00:00:00Z'};
  const loaded = applyWritingHistory(question, history([version(11, draft('쓰던 글', 1))], 11, remote), key);
  assert.equal(loaded.submissionHistory.at(-1).text, remote.body);
});

test('새 서버 버전을 열고 처음 쓴 글을 그 버전의 저장 번호로 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('기본 본문', 1))]), key);
  const created = receiveVersion(loaded, key, version(12, draft('', 0), {name: '두 번째 안', position: 2}));
  assert.equal(created.activeBranchId, 'server-version-12');
  assert.equal(created.branches[0].draft.text, '기본 본문');
  const edited = updateDraft(created, created.activeBranchId, '새 버전의 초안');
  assert.deepEqual(draftWrites(edited, key), [{versionId: 12, body: '새 버전의 초안', revision: 0}]);
});

const snapshotSaved = {
  snapshot: {id: 32, number: 2, title: '두 번째 기록', description: '설명', body: '보관할 글',
    createdAt: '2026-11-28T00:00:00Z', parentIds: [31]},
  draft: {...draft('보관할 글', 3, 32), dirty: false},
};
const previousSnapshot = {id: 31, number: 1, title: '첫 기록', description: null, body: '첫 글',
  createdAt: snapshotSaved.snapshot.createdAt, parentIds: []};

test('서버 스냅샷을 이어 붙이고 다시 불러와도 한 건만 표시한다', () => {
  const first = version(11, draft('보관할 글', 2, 31), {snapshots: [previousSnapshot]});
  const loaded = applyWritingHistory(createQuestion(), history([first]), key);
  const saved = receiveSnapshot(loaded, key, 11, snapshotSaved);
  assert.deepEqual(saved.branches[0].draft.baseIds, ['server-snapshot-32']);
  assert.equal(saved.branches[0].draft.dirty, false);
  assert.deepEqual(saved.snapshots.at(-1).parentIds, ['server-snapshot-31']);
  const reloaded = applyWritingHistory(saved, history([{...first, draft: snapshotSaved.draft,
    snapshots: [previousSnapshot, snapshotSaved.snapshot]}]), key);
  assert.equal(reloaded.snapshots.length, 2);
  assert.doesNotThrow(() => graphRecords(reloaded));
});

test('스냅샷 응답을 기다리는 사이에 쓴 글은 새 스냅샷을 기준으로 다시 저장한다', () => {
  const first = version(11, draft('보관할 글', 2, 31), {snapshots: [previousSnapshot]});
  const loaded = applyWritingHistory(createQuestion(), history([first]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '그 뒤에 쓴 글');
  const saved = receiveSnapshot(edited, key, 11, snapshotSaved);
  assert.equal(saved.snapshots.at(-1).text, '보관할 글');
  assert.deepEqual(saved.branches[0].draft.baseIds, ['server-snapshot-32']);
  assert.deepEqual(draftWrites(saved, key), [{versionId: 11, body: '그 뒤에 쓴 글', revision: 3}]);
});

test('스냅샷 생성이 충돌하면 내 글과 서버 글을 기존 충돌 처리에 넘긴다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '내 기록');
  const result = receiveSnapshotConflict(edited, key, 11, draft('다른 탭의 글', 2));
  assert.deepEqual(result.snapshots, []);
  assert.deepEqual(draftWrites(result, key), []);
  assert.equal(result.branches[0].draft.text, '내 기록');
  assert.equal(resolveDraftConflict(result, key, 11, 'server').branches[0].draft.text, '다른 탭의 글');
});

test('스냅샷을 남기기 전 조회는 빠진 기록만 가져와 충돌 뒤에도 내 글을 저장할 수 있다', () => {
  const saved = applyWritingHistory(createQuestion(), history([version(11, draft('내 글', 3, 31))]), key);
  const remote = draft('다른 탭에서 다시 고친 글', 4, 31);
  const recent = history([version(11, remote, {snapshots: [previousSnapshot]})]);
  const loaded = applyWritingHistory(saved, recent, key, {snapshotsOnly: true});
  assert.equal(loaded.branches[0].draft.text, '내 글');
  assert.equal(loaded.writingServer.versions[11].revision, 3);
  assert.deepEqual(loaded.branches[0].snapshotIds, ['server-snapshot-31']);

  const conflict = receiveSnapshotConflict(loaded, key, 11, remote);
  assert.deepEqual(draftWrites(resolveDraftConflict(conflict, key, 11, 'local'), key),
    [{versionId: 11, body: '내 글', revision: 4}]);
});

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

test('비어 있는 서버 기본 버전에는 브라우저에서 쓰던 글을 보내고 브라우저 스냅샷은 지운다', () => {
  let local = createQuestion();
  const id = local.branches[0].id;
  local = snapshot(updateDraft(local, id, '보관한 로컬 글'), id, '예전 기록');
  local = updateDraft(local, id, '새 로컬 글');
  const loaded = applyWritingHistory(local, history([version(11, draft('', 0))]), key);
  assert.deepEqual(loaded.snapshots, []);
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

test('다른 곳에서 지운 서버 버전은 화면에서도 지우고 그 버전으로 다시 저장하지 않는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '서버 삭제 전 편집한 글');
  const pulled = applyWritingHistory(edited, history([version(12, draft('', 0))]), key);
  assert.deepEqual(pulled.branches.map(branch => branch.id), ['server-version-12']);
  assert.deepEqual(draftWrites(pulled, key), []);
});

test('서버의 현재 버전을 처음 열면 사용하지 않은 빈 기본 버전을 표시하지 않는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(12, draft('현재 글', 1), {name:'현재 버전', position:2})]), key);
  assert.deepEqual(loaded.branches.map(branch => branch.name), ['현재 버전']);
  assert.equal(loaded.activeBranchId, loaded.branches[0].id);
});

// 서버는 '추가한 글'을 반영했지만 브라우저가 응답을 받지 못한 뒤, 사용자가 마지막으로 확인한 '원문'으로 되돌린 상태
function revertedAfterLostResponse() {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const id = loaded.branches[0].id;
  const unconfirmed = markUnconfirmed(updateDraft(loaded, id, '추가한 글'), key, 11, '추가한 글');
  return updateDraft(unconfirmed, id, '원문');
}

test('저장 응답을 받지 못한 뒤 마지막 확인 본문으로 되돌리면 되돌린 글을 다시 보낸다', () => {
  assert.deepEqual(draftWrites(revertedAfterLostResponse(), key), [{versionId: 11, body: '원문', revision: 1}]);
});

test('응답을 못 받은 요청이 서버에 반영돼 있으면 되돌린 글을 충돌 없이 새 번호로 보낸다', () => {
  const rejected = receiveDraft(revertedAfterLostResponse(), key, 11, draft('추가한 글', 2), '원문', true);
  assert.deepEqual(draftWrites(rejected, key), [{versionId: 11, body: '원문', revision: 2}]);
});

test('다시 열 때 응답을 못 받은 요청이 반영돼 있어도 되돌린 글을 남기고 새 번호로 보낸다', () => {
  const pulled = applyWritingHistory(revertedAfterLostResponse(), history([version(11, draft('추가한 글', 2))]), key);
  assert.equal(pulled.branches[0].draft.text, '원문');
  assert.deepEqual(draftWrites(pulled, key), [{versionId: 11, body: '원문', revision: 2}]);
});

test('응답을 못 받은 사이 다른 곳에서 다른 글을 저장했으면 충돌로 선택하게 한다', () => {
  const pulled = applyWritingHistory(revertedAfterLostResponse(), history([version(11, draft('다른 기기에서 쓴 글', 2))]), key);
  assert.equal(pulled.branches[0].draft.text, '원문');
  assert.deepEqual(draftWrites(pulled, key), []);
  assert.equal(pulled.writingServer.versions[11].conflict, true);
});

test('응답을 못 받은 요청이 반영되지 않았으면 다시 열 때 같은 본문을 저장된 상태로 둔다', () => {
  const pulled = applyWritingHistory(revertedAfterLostResponse(), history([version(11, draft('원문', 1))]), key);
  assert.deepEqual(draftWrites(pulled, key), []);
  assert.equal(pulled.writingServer.versions[11].unconfirmed, undefined);
});

test('스냅샷 요청이 409여도 서버 글이 보낸 글과 같으면 충돌 안내 없이 새 저장 번호를 받는다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '고친 글');
  const result = receiveSnapshotConflict(edited, key, 11, draft('고친 글', 2), '고친 글');
  assert.equal(result.writingServer.versions[11].conflict, false);
  assert.equal(result.writingServer.versions[11].revision, 2);
});

test('응답을 못 받은 내 저장이 서버에 있으면 스냅샷 409를 충돌로 보지 않고 지금 글을 새 번호로 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('원문', 1))]), key);
  const id = loaded.branches[0].id;
  const lost = markUnconfirmed(updateDraft(loaded, id, '먼저 보낸 글'), key, 11, '먼저 보낸 글');
  const edited = updateDraft(lost, id, '그 뒤에 고친 글');
  const result = receiveSnapshotConflict(edited, key, 11, draft('먼저 보낸 글', 2), '그 뒤에 고친 글');
  assert.equal(result.writingServer.versions[11].conflict, false);
  assert.deepEqual(draftWrites(result, key), [{versionId: 11, body: '그 뒤에 고친 글', revision: 2}]);
});

const shot = (id, number, body, parentIds = []) => ({id, number, title: null, description: null, body, createdAt: '2026-11-28T00:00:00Z', parentIds});

test('스냅샷을 지워 기준만 바뀐 버전은 쓰던 글을 충돌 없이 새 저장 번호로 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(),
    history([version(11, draft('둘째 기록', 2, 32), {snapshots: [shot(31, 1, '첫 기록'), shot(32, 2, '둘째 기록', [31])]})]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '이어서 쓰던 글');
  const after = history([version(11, draft('둘째 기록', 3, 31), {snapshots: [shot(31, 1, '첫 기록')]})]);
  const removed = removeServerSnapshot(edited, key, 'server-snapshot-32', after);
  assert.deepEqual(removed.snapshots.map(item => item.id), ['server-snapshot-31']);
  assert.deepEqual(removed.branches[0].draft.baseIds, ['server-snapshot-31']);
  assert.equal(removed.branches[0].draft.text, '이어서 쓰던 글');
  assert.equal(removed.writingServer.versions[11].conflict, false);
  assert.deepEqual(draftWrites(removed, key), [{versionId: 11, body: '이어서 쓰던 글', revision: 3}]);
  assert.deepEqual(applyWritingHistory(removed, after, key).snapshots.map(item => item.id), ['server-snapshot-31']);
});

test('서버 버전을 지우면 그 버전과 기록이 사라지고 남은 버전의 기록 연결은 서버와 같게 남는다', () => {
  const base = version(11, draft('기본 글', 2, 31), {snapshots: [shot(31, 1, '기본 기록')]});
  const branch = version(12, draft('갈래 글', 2, 32), {name: '갈래', position: 2, fromSnapshotId: 31, snapshots: [shot(32, 2, '갈래 기록', [31])]});
  const child = version(13, draft('손자 글', 1, 33), {name: '손자', position: 3, fromSnapshotId: 32, snapshots: [shot(33, 3, '손자 기록', [32])]});
  const loaded = applyWritingHistory(createQuestion(), history([base, branch, child]), key);
  const after = history([base, version(13, draft('손자 글', 1, 33), {name: '손자', position: 3, fromSnapshotId: 31,
    snapshots: [shot(33, 3, '손자 기록', [31])]})]);
  const removed = removeServerVersion(loaded, key, 'server-version-12', after);
  assert.deepEqual(removed.branches.map(item => item.name), ['기본', '손자']);
  assert.deepEqual(Object.keys(removed.writingServer.versions), ['11', '13']);
  assert.deepEqual(removed.snapshots.find(item => item.id === 'server-snapshot-33').parentIds, ['server-snapshot-31']);
  assert.deepEqual(applyWritingHistory(removed, after, key).branches.map(item => item.name), ['기본', '손자']);
  assert.deepEqual(draftWrites(removed, key), []);
});

test('서버가 돌려준 버전 이름과 설명으로 바꾼다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('글', 1))]), key);
  const renamed = renameServerVersion(loaded, loaded.branches[0].id, {id: 11, name: '지원 동기', description: null});
  assert.equal(renamed.branches[0].name, '지원 동기');
  assert.equal(renamed.branches[0].description, '');
});

test('다른 곳에서 기준만 바뀌어 저장이 409로 거절되면 충돌 안내 없이 새 번호로 다시 보낸다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('확인한 글', 2, 31), {snapshots: [shot(31, 1, '확인한 글')]})]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '고친 글');
  const rejected = receiveDraft(edited, key, 11, draft('확인한 글', 3, null), '고친 글', true);
  assert.equal(rejected.writingServer.versions[11].conflict, false);
  assert.deepEqual(draftWrites(rejected, key), [{versionId: 11, body: '고친 글', revision: 3}]);
});

test('다른 기기에서 기준 스냅샷만 바뀌면 쓰던 글은 두고 기준을 서버와 맞춘다', () => {
  const loaded = applyWritingHistory(createQuestion(),
    history([version(11, draft('둘째 기록', 2, 32), {snapshots: [shot(31, 1, '첫 기록'), shot(32, 2, '둘째 기록', [31])]})]), key);
  const edited = updateDraft(loaded, loaded.branches[0].id, '이어 쓰던 글');
  const pulled = applyWritingHistory(edited, history([version(11, draft('둘째 기록', 3, 31), {snapshots: [shot(31, 1, '첫 기록')]})]), key);
  assert.equal(pulled.branches[0].draft.text, '이어 쓰던 글');
  assert.deepEqual(pulled.branches[0].draft.baseIds, ['server-snapshot-31']);
  const rejected = receiveDraft(edited, key, 11, draft('둘째 기록', 3, 31), '이어 쓰던 글', true);
  assert.deepEqual(rejected.branches[0].draft.baseIds, ['server-snapshot-31']);
  assert.equal(rejected.writingServer.versions[11].conflict, false);
});

test('스냅샷 키에서 서버 번호를 읽는다', () => {
  assert.equal(serverSnapshotId('server-snapshot-302'), 302);
  assert.equal(serverSnapshotId('snapshot-local'), null);
});

test('조합으로 만든 서버 버전은 첫 스냅샷과 함께 열고 그 스냅샷을 기준으로 둔다', () => {
  const loaded = applyWritingHistory(createQuestion(), history([version(11, draft('기본 글', 1))]), key);
  const combined = version(12, {...draft('합친 글', 1, 41), dirty: false}, {name: '합친 버전', position: 2, snapshots: [shot(41, 1, '합친 글')]});
  const received = receiveVersion(loaded, key, combined);
  const branch = received.branches.find(item => item.id === 'server-version-12');
  assert.equal(received.activeBranchId, 'server-version-12');
  assert.deepEqual(branch.snapshotIds, ['server-snapshot-41']);
  assert.deepEqual(branch.draft.baseIds, ['server-snapshot-41']);
  assert.equal(branch.draft.text, '합친 글');
  assert.equal(branch.draft.dirty, false);
  assert.deepEqual(draftWrites(received, key), []);
  const reloaded = applyWritingHistory(received, history([version(11, draft('기본 글', 1)), combined]), key);
  assert.deepEqual(reloaded.snapshots.map(item => item.id), ['server-snapshot-41']);
  assert.equal(reloaded.branches.length, 2);
});
