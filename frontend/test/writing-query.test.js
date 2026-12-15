import assert from 'node:assert/strict';
import test from 'node:test';
import {branchColor, colors} from '../src/model.js';
import {recoveryDraft, recoveryFor, withRenamedVersion, withSnapshot, withVersion} from '../src/use-writing.js';
import {
  createDraftWriter, createWritingSessions, draftBackup, snapshotIdOf, snapshotKey, submissionsKey,
  submissionChange, versionIdOf, versionKey, writingApi, writingChanges, writingKey, writingQuestion,
} from '../src/writing-query.js';

const question = {id: 'question-1', prompt: '지원 동기', limit: 500, messages: []};
const date = '2026-12-05T00:00:00Z';
const draft = (body, revision, baseSnapshotId = null) => ({body, revision, baseSnapshotId, updatedAt: date});
const snapshot = (id, number, body, parentIds = [], title = '') =>
  ({id, number, body, parentIds, title, description: '', createdAt: date});
const history = {
  questionId: 91,
  activeVersionId: 18,
  versions: [
    {id: 13, name: '기본', description: '', position: 1, createdAt: date, fromSnapshotId: null,
      snapshots: [snapshot(51, 1, '첫 글'), snapshot(56, 3, '고친 글', [51, 99])],
      draft: draft('첫 글', 4, 51)},
    {id: 18, name: '짧은 안', description: '새 설명', position: 2, createdAt: date, fromSnapshotId: 51,
      snapshots: [snapshot(52, 2, '두 번째 글', [51], '제출 전')],
      draft: draft('두 번째 글', 0, 52)},
  ],
  submission: {body: '제출할 글', label: '제출 전', sourceVersionId: 18, sourceSnapshotId: 52, updatedAt: date},
};

test('서버 이력을 문항의 분기와 스냅샷·제출본으로 그린다', () => {
  const view = writingQuestion(history, {question});

  assert.equal(view.id, question.id);
  assert.equal(view.activeBranchId, 'server-version-18');
  assert.deepEqual(view.branches.map(({id, order, color, snapshotIds, fromIds}) => ({id, order, color, snapshotIds, fromIds})), [
    {id: 'server-version-13', order: 1, color: colors[0], snapshotIds: ['server-snapshot-51', 'server-snapshot-56'], fromIds: []},
    {id: 'server-version-18', order: 2, color: colors[1], snapshotIds: ['server-snapshot-52'], fromIds: ['server-snapshot-51']},
  ]);
  assert.deepEqual(view.snapshots.map(({id, title, label, parentIds}) => ({id, title, label, parentIds})), [
    {id: 'server-snapshot-51', title: '스냅샷 1', label: 'v1', parentIds: []},
    {id: 'server-snapshot-52', title: '제출 전', label: 'v2', parentIds: ['server-snapshot-51']},
    {id: 'server-snapshot-56', title: '스냅샷 3', label: 'v3', parentIds: ['server-snapshot-51']},
  ]);
  assert.deepEqual(view.branches[0].draft,
    {text: '첫 글', baseIds: ['server-snapshot-51'], dirty: true, closed: false, updatedAt: date});
  assert.deepEqual(view.branches[1].draft,
    {text: '두 번째 글', baseIds: ['server-snapshot-52'], dirty: false, closed: true, updatedAt: date});
  assert.deepEqual(view.submissionHistory, [{id: 'server-submission-question-1', questionId: 'question-1',
    prompt: '지원 동기', limit: 500, label: '제출 전', text: '제출할 글',
    source: {kind: 'snapshot', id: 'server-snapshot-52'}, createdAt: date}]);
});

test('쓰는 중인 글을 서버 본문보다 먼저 쓰고 연 버전이 없으면 첫 버전을 연다', () => {
  const view = writingQuestion({...history, activeVersionId: null, submission: null},
    {question, drafts: new Map([[18, '']])});

  assert.equal(view.activeBranchId, 'server-version-13');
  assert.equal(view.branches[1].draft.text, '');
  assert.equal(view.branches[1].draft.dirty, true);
  assert.deepEqual(view.submissionHistory, []);
  assert.equal(history.versions[1].draft.body, '두 번째 글');
});

test('작성 이력에는 본문과 연 버전만 저장하고 서버 대화는 포함하지 않는다', () => {
  const before = writingQuestion(history, {question});
  const after = structuredClone(before);
  after.branches[1].draft.text = '고친 답변';
  after.activeBranchId = 'server-version-13';
  after.messages = [{role: 'user', text: '질문'}];

  assert.deepEqual(writingChanges(before, after), {
    drafts: [{versionId: 18, text: '고친 답변'}], activeVersionId: 13,
  });
  assert.deepEqual(writingChanges(before, structuredClone(before)), {drafts: [], activeVersionId: null});

  after.branches.push({id: 'browser-version'});
  assert.throws(() => writingChanges(before, after), {message: 'UNSUPPORTED_WRITING_CHANGE'});
});

test('이력과 제출본의 쿼리 키, 화면 기록 키에서 서버 번호를 읽는다', () => {
  assert.deepEqual(writingKey(91), ['writing', 91]);
  assert.deepEqual(submissionsKey(8), ['submissions', 8]);
  assert.equal(versionIdOf(versionKey(13)), 13);
  assert.equal(snapshotIdOf(snapshotKey(51)), 51);
  for (const key of [null, 'browser-version', 'server-version-', 'server-version-1.5', 'server-version-NaN']) {
    assert.equal(versionIdOf(key), null);
  }
});

test('저장 요청은 저장 번호와 keepalive를 보내고 삭제 404는 호출자에게 전달한다', async () => {
  const missing = Object.assign(new Error('스냅샷이 없어요.'), {status: 404});
  const sent = [];
  const api = writingApi(async (...args) => {
    sent.push(args);
    if (args[1] === '/api/snapshots/51') throw missing;
    return {body: history};
  });

  assert.equal(await api.saveDraft(13, {body: '글', revision: 4}, {keepalive: true}), history);
  assert.equal(await api.deleteVersion(13), history);
  await assert.rejects(api.deleteSnapshot(51), error => error === missing);
  assert.deepEqual(sent, [
    ['PUT', '/api/versions/13/draft', {body: '글', revision: 4}, undefined, {keepalive: true}],
    ['DELETE', '/api/versions/13'],
    ['DELETE', '/api/snapshots/51'],
  ]);
});

const accountId = '00000000-0000-4000-8000-000000000001';
function backupStorage() {
  const values = new Map();
  const storage = {get length() {return values.size;}, key: i => [...values.keys()][i],
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)};
  return {values, storage, backup: draftBackup(storage, accountId)};
}

test('입력이 멈춘 동안 대기하고 저장 중 입력은 마지막 글만 이어 보낸다', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const sent = [];
  const {backup} = backupStorage();
  const writer = createDraftWriter({
    saveDraft(_id, {body, revision}) {
      sent.push([body, revision]);
      if (body === 'A') {
        started.resolve();
        return first.promise;
      }
      return Promise.resolve(draft(body, revision + 1));
    },
  }, 13, draft('', 4), {backup});

  writer.change('A');
  t.mock.timers.tick(999);
  assert.deepEqual(sent, []);
  assert.equal(writer.state(), 'pending');
  t.mock.timers.tick(1);
  await started.promise;
  assert.equal(writer.state(), 'saving');
  writer.change('B');
  writer.change('C');
  const flushed = writer.flush();
  first.resolve(draft('A', 5));
  await flushed;

  assert.deepEqual(sent, [['A', 4], ['C', 5]]);
  assert.equal(writer.state(), 'saved');
  assert.deepEqual(backup.copies(), []);
});

test('스냅샷을 누른 뒤 입력한 글은 스냅샷의 새 번호로 이어서 저장한다', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const savingSnapshot = Promise.withResolvers();
  const started = Promise.withResolvers();
  const sent = [];
  const {backup} = backupStorage();
  const writer = createDraftWriter({
    async saveDraft(_id, {body, revision}) {
      sent.push(['글', body, revision]);
      return draft(body, revision + 1);
    },
    snapshot(_id, {body, revision}) {
      sent.push(['스냅샷', body, revision]);
      started.resolve();
      return savingSnapshot.promise;
    },
  }, 13, draft('', 4), {backup});

  writer.change('누른 글');
  const request = writer.snapshot({title: '첫 스냅샷', description: ''});
  await started.promise;
  writer.change('뒤에 적은 글');
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, [['글', '누른 글', 4], ['스냅샷', '누른 글', 5]]);
  savingSnapshot.resolve({snapshot: snapshot(61, 1, '누른 글'), draft: draft('누른 글', 6, 61)});
  assert.equal((await request).snapshot.body, '누른 글');
  await writer.flush();
  assert.deepEqual(sent.at(-1), ['글', '뒤에 적은 글', 6]);
  assert.deepEqual(backup.copies(), []);
});

test('대기 글이 없으면 다른 탭에서 저장한 글과 새 저장 번호를 받는다', async () => {
  const sent = [];
  const writer = createDraftWriter({
    async saveDraft(_id, {body, revision}) {
      sent.push([body, revision]);
      return draft(body, revision + 1);
    },
  }, 13, draft('기존 글', 4));

  writer.receive(draft('다른 탭 글', 7));
  assert.equal(writer.text(), '다른 탭 글');
  writer.change('새 글');
  await writer.flush();
  assert.deepEqual(sent, [['새 글', 7]]);
});

test('대기 글은 새 이력으로 덮지 않고 충돌을 해결할 때만 서버 번호를 받는다', async () => {
  const sent = [];
  const remote = draft('다른 탭 글', 7);
  const conflict = Object.assign(new Error('충돌'), {status: 409, code: 'DRAFT_CONFLICT', body: {currentDraft: remote}});
  const {backup} = backupStorage();
  const writer = createDraftWriter({
    async saveDraft(_id, {body, revision}) {
      sent.push([body, revision]);
      if (revision !== 7) throw conflict;
      return draft(body, 8);
    },
  }, 13, draft('기존 글', 4), {backup});

  writer.change('내 글');
  writer.receive(remote);
  assert.equal(writer.text(), '내 글');
  await assert.rejects(writer.flush(), conflict);
  assert.equal(writer.state(), 'conflict');
  assert.deepEqual(writer.conflict(), remote);
  await writer.resolve('local');
  assert.deepEqual(sent, [['내 글', 4], ['내 글', 7]]);
  assert.deepEqual(backup.copies(), []);
});

test('충돌 때 서버 글을 고르면 사본을 버리고 다시 보내지 않는다', async () => {
  const remote = draft('서버 글', 7);
  const conflict = Object.assign(new Error('충돌'), {status: 409, code: 'DRAFT_CONFLICT', body: {currentDraft: remote}});
  const {backup} = backupStorage();
  let requests = 0;
  const writer = createDraftWriter({async saveDraft() { requests++; throw conflict; }}, 13, draft('', 4), {backup});

  writer.change('내 글');
  await assert.rejects(writer.flush(), conflict);
  await writer.resolve('server');
  assert.equal(writer.text(), '서버 글');
  assert.equal(writer.state(), 'saved');
  assert.deepEqual(backup.copies(), []);
  assert.equal(requests, 1);
});

for (const status of [404, 500]) {
  test('저장이 ' + status + '로 실패하면 다시 시도할 때까지 복구 사본을 남긴다', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const error = Object.assign(new Error('저장 실패'), {status});
    const {backup} = backupStorage();
    let requests = 0;
    const writer = createDraftWriter({
      async saveDraft(_id, {body, revision}) {
        if (++requests === 1) throw error;
        return draft(body, revision + 1);
      },
    }, 13, draft('', 4), {backup});

    writer.change('못 보낸 글');
    await assert.rejects(writer.flush({keepalive: true}), error);
    t.mock.timers.tick(10_000);
    assert.equal(requests, 1);
    assert.equal(writer.state(), 'save-error');
    assert.deepEqual(backup.copies().map(({body, revision}) => ({body, revision})), [{body: '못 보낸 글', revision: 4}]);

    await writer.flush();
    assert.equal(writer.state(), 'saved');
    assert.deepEqual(backup.copies(), []);
  });
}

test('복구 사본은 한 편집 세션에서 버전별로 최신 글만 남기고 대기열은 다시 그려도 재사용한다', () => {
  const {values, backup} = backupStorage();
  backup.write(13, {body: '쓰던 글', revision: 4});
  backup.write(13, {body: '추가한 글', revision: 4});
  assert.equal(values.size, 1);
  assert.equal(backup.copies()[0].body, '추가한 글');

  const sessions = createWritingSessions();
  const writer = sessions.writer(13, () => ({text: () => '쓰던 글'}));
  assert.equal(sessions.writer(13, () => ({text: () => '다른 글'})), writer);
  sessions.drop(13);
  assert.notEqual(sessions.writer(13, () => ({text: () => '다른 글'})), writer);
});


test('서버에서 받은 첫 버전은 지정한 첫 번째 색으로 보인다', () => {
  const view = writingQuestion(history, {question});

  assert.equal(branchColor(view.branches[0]), colors[0]);
  assert.equal(branchColor(view.branches[1]), colors[1]);
});

test('서버 글과 다른 복구 사본만 먼저 보여 준다', () => {
  const {backup} = backupStorage();
  backup.write(13, {body: '첫 글', revision: 4});
  backup.write(18, {body: '저장 못 한 글', revision: 0});
  backup.write(999, {body: '다른 문항의 글', revision: 0});

  const {versionId, body, revision} = recoveryFor(backup, history);
  assert.deepEqual({versionId, body, revision}, {versionId: 18, body: '저장 못 한 글', revision: 0});
  backup.remove(18);
  assert.equal(recoveryFor(backup, history), null);
});

test('새 버전 응답을 이력에 넣고 그 버전을 연다', () => {
  const added = {id: 26, name: '새 버전', description: '', position: 3, createdAt: date,
    fromSnapshotId: null, snapshots: [], draft: draft('', 0)};
  const next = withVersion(history, added);

  assert.equal(next.activeVersionId, 26);
  assert.deepEqual(next.versions, [...history.versions, added]);
  assert.deepEqual(withVersion(next, added).versions, next.versions);
});

test('늦게 도착한 스냅샷 응답은 스냅샷만 넣고 더 새 작성 중인 글을 보존한다', () => {
  const added = snapshot(71, 4, '버튼을 눌렀을 때');
  const latest = {...history, versions: [{...history.versions[0], draft: draft('누른 뒤에 적은 글', 7, 71)},
    history.versions[1]]};
  const next = withSnapshot(latest, 13, {snapshot: added, draft: draft('버튼을 눌렀을 때', 6, 71)});

  assert.equal(next.versions[0].draft.body, '누른 뒤에 적은 글');
  assert.equal(next.versions[0].draft.revision, 7);
  assert.deepEqual(next.versions[0].snapshots.map(item => item.id), [51, 56, 71]);
  assert.equal(next.activeVersionId, 18);
});

test('이름 수정 응답은 해당 버전의 이름과 설명만 바꾼다', () => {
  const next = withRenamedVersion(history, {id: 18, name: '짧은 안 2', description: null});
  assert.deepEqual(next.versions[1], {...history.versions[1], name: '짧은 안 2', description: null});
  assert.equal(next.versions[0], history.versions[0]);
});

test('제출본은 스냅샷 출처와 화면에서 고른 작성 중인 글, 직접 수정 본문을 구분한다', () => {
  assert.deepEqual(submissionChange({kind: 'snapshot', id: 'server-snapshot-51'}), {snapshotId: 51});
  assert.deepEqual(submissionChange({kind: 'draft', branchId: 'server-version-13', text: '화면에서 고친 글'}),
    {versionId: 13, versionBody: '화면에서 고친 글'});
  assert.deepEqual(submissionChange(null, '직접 고친 글'), {body: '직접 고친 글'});
});

test('복구한 글은 사본을 쓰던 저장 번호로 보내 그사이 다른 탭이 저장했으면 충돌을 묻는다', async () => {
  let server = draft('다른 탭이 나중에 쓴 글', 5);
  const api = {
    async saveDraft(_id, {body, revision}) {
      if (revision !== server.revision) {
        throw Object.assign(new Error('충돌'), {status: 409, code: 'DRAFT_CONFLICT', body: {currentDraft: server}});
      }
      return server = draft(body, revision + 1);
    },
  };
  const {backup} = backupStorage();
  backup.write(18, {body: '저장 못 한 글', revision: 3});
  const current = {...history, versions: history.versions.map(version => version.id === 18 ? {...version, draft: server} : version)};
  const recovery = recoveryFor(backup, current);

  const writer = createDraftWriter(api, 18, recoveryDraft(current, recovery), {backup});
  writer.change(recovery.body);
  await assert.rejects(writer.flush());
  assert.equal(writer.state(), 'conflict');
  assert.equal(writer.conflict().body, '다른 탭이 나중에 쓴 글');
  assert.equal(server.body, '다른 탭이 나중에 쓴 글');

  await writer.resolve('local');
  assert.deepEqual(server, draft('저장 못 한 글', 6));
});

test('복구할 버전이 이력에 없으면 복구 기준 글을 만들지 않는다', () => {
  assert.equal(recoveryDraft(history, {versionId: 999, body: '글', revision: 0}), null);
});

test('다른 탭이 사본을 본 뒤 원래 탭에서 더 쓴 글은 이전 사본을 버려도 남는다', () => {
  const {storage, backup} = backupStorage();
  const other = draftBackup(storage, accountId);
  backup.write(13, {body:'이전', revision:4});
  const previous = recoveryFor(other, history);
  backup.write(13, {body:'추가 작성', revision:4});
  other.remove(13, previous.key);
  assert.equal(recoveryFor(other, history)?.body, '추가 작성');
});

test('숫자 키 사본은 계정 UUID에 귀속하지 않고, 소유자를 모르면 새 사본도 만들지 않는다', () => {
  const {storage, backup, values} = backupStorage();
  const old = {body:'소유자 불명', revision:4};
  storage.setItem('janovel.writing-draft.7.13', JSON.stringify(old));
  assert.equal(recoveryFor(backup, history), null);
  draftBackup(storage, undefined).write(13, old);
  assert.equal(values.size, 1);
});

test('제출본 지정과 해제 요청은 미지정 여부나 조회한 갱신 시각을 If-Match로 전달한다', async () => {
  const {serverRequest} = await import('../src/server-api.js');
  const sent = [];
  const api = writingApi(serverRequest(async (url, options) => {
    sent.push([options.method, url, options.headers['If-Match']]);
    return new Response(null, {status: 204});
  }));
  await api.submit(13, {snapshotId: 8}, 'none');
  await api.clearSubmission(13, '2026-12-16T01:11:35.123456Z');
  assert.deepEqual(sent, [
    ['PUT', '/api/questions/13/submission', '"none"'],
    ['DELETE', '/api/questions/13/submission', '"2026-12-16T01:11:35.123456Z"'],
  ]);
});

test('저장 응답을 잃고 다시 열면 더 높은 저장 번호와 본문이 일치하는 사본만 정리한다', () => {
  const {storage, backup} = backupStorage();
  backup.write(13, {body:'첫 글', revision:3});
  const other = draftBackup(storage, accountId);
  other.write(13, {body:'아직 편집 중', revision:3});
  const reopened = draftBackup(storage, accountId);
  assert.equal(recoveryFor(reopened, history).body, '아직 편집 중');
  assert.deepEqual(reopened.copies().map(item=>item.body), ['아직 편집 중']);
});
