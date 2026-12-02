import {colors} from './model.js';
import {canDeleteSnapshot, deleteBranch, deleteSnapshot} from './history-actions.js';

const SNAPSHOT_PREFIX = 'server-snapshot-';
export const snapshotKey = id => SNAPSHOT_PREFIX + id;
export const versionKey = id => 'server-version-' + id;
// 서버 스냅샷의 화면 키에서 서버 번호를 읽는다. 서버 번호가 없는 스냅샷이면 null이다.
export function serverSnapshotId(key) {
  return key.startsWith(SNAPSHOT_PREFIX) ? Number(key.slice(SNAPSHOT_PREFIX.length)) : null;
}
const serverState = (question, key) => question?.writingServer?.key === key ? question.writingServer : null;

export function writingVersionId(question, branchId) {
  const entry = Object.entries(question.writingServer?.versions ?? {}).find(([, version]) => version.branchId === branchId);
  return entry ? Number(entry[0]) : null;
}

// 다른 곳에서 기준 스냅샷만 바뀌었으면 쓰던 글은 두고 기준을 서버와 맞춘다. 화면이 서버 기준을 따르고 있을 때만 바꾼다.
function followServerBase(branch, beforeBase, remote, snapshots) {
  const draft = branch.draft;
  if (beforeBase === undefined || remote.baseSnapshotId === beforeBase) return draft;
  const followed = beforeBase == null ? [] : [snapshotKey(beforeBase)];
  if (draft.baseIds.length !== followed.length || draft.baseIds.some((id, index) => id !== followed[index])) return draft;
  const base = remote.baseSnapshotId == null ? null : snapshots.find(item => item.id === snapshotKey(remote.baseSnapshotId));
  if (remote.baseSnapshotId != null && !base) return draft;
  const dirty = draft.text !== (base?.text || '') || (branch.snapshotIds.length > 0 && branch.snapshotIds.at(-1) !== base?.id);
  return {...draft, baseIds: base ? [base.id] : [], dirty, closed: !dirty};
}

function serverBranch(version, id, order) {
  return {id, name: version.name, description: version.description || '', color: colors[order % colors.length],
    order, createdAt: version.createdAt, snapshotIds: [], fromIds: [], draft: {baseIds: [], text: ''}};
}

function serverSnapshot(snapshot, branchId, order, known) {
  return {id: snapshotKey(snapshot.id), branchId, text: snapshot.body, title: snapshot.title || '스냅샷 ' + snapshot.number,
    description: snapshot.description || '', label: 'v' + snapshot.number, order, createdAt: snapshot.createdAt,
    parentIds: snapshot.parentIds.map(snapshotKey).filter(id => known.has(id))};
}

function draftFromServer(branch, remote, snapshotIds) {
  const base = snapshotKey(remote.baseSnapshotId);
  if (!snapshotIds.has(base) && branch.draft.baseIds.length) {
    return {...branch.draft, text: remote.body, dirty: true, closed: false, updatedAt: remote.updatedAt};
  }
  return {text: remote.body, baseIds: snapshotIds.has(base) ? [base] : [], dirty: remote.dirty,
    closed: !remote.dirty, updatedAt: remote.updatedAt};
}

export function receiveSubmission(question, submission) {
  const existing = question.submissionHistory || [];
  const id = 'server-submission-' + question.id;
  const previous = existing.at(-1);
  if (!submission) return previous?.id === id ? {...question, submissionHistory: []} : question;
  if (previous?.id === id && Date.parse(previous.createdAt) > Date.parse(submission.updatedAt)) return question;
  const snapshot = snapshotKey(submission.sourceSnapshotId);
  const source = submission.sourceSnapshotId != null ? {kind: 'snapshot', id: snapshot}
    : {kind: 'draft', id: question.writingServer?.versions[submission.sourceVersionId]?.branchId || ''};
  return {...question, submissionHistory: [{id, questionId: question.id, prompt: question.prompt, limit: question.limit,
    label: submission.label || '제출본', text: submission.body, source, createdAt: submission.updatedAt}]};
}

// 서버 목록을 처음 읽을 때 같은 기본 버전의 브라우저 ID를 이어 쓴다.
export function applyWritingHistory(question, history, key, {snapshotsOnly = false, preferActive = false} = {}) {
  const previous = serverState(question, key);
  if (snapshotsOnly && !previous) return question;
  const local = new Map(question.branches.map(branch => [branch.id, branch]));
  const existingSnapshots = new Set(question.snapshots.map(item => item.id));
  const seen = new Set(previous?.seenSnapshots || []);
  const incomingVersionIds = new Set(history.versions.map(version => String(version.id)));
  const versions = Object.fromEntries(Object.entries(previous?.versions || {}).filter(([id]) => incomingVersionIds.has(id)));
  const versionIds = new Map();
  const initial = !question.writingServer && question.branches.find(branch => branch.order === 0);
  const pristine = initial?.name === '기본' && !initial.description && question.branches.length === 1
    && !initial.draft.text && !question.snapshots.length;
  const incomingSnapshots = [];
  let branchOrder = Math.max(-1, ...question.branches.map(branch => branch.order)) + 1;
  let snapshotOrder = Math.max(-1, ...question.snapshots.map(item => item.order)) + 1;

  for (const version of history.versions) {
    const before = versions[version.id];
    if (snapshotsOnly && !before) continue;
    const sameDefault = initial && version.position === 1 && version.name === '기본';
    const id = before?.branchId || (sameDefault ? initial.id : versionKey(version.id));
    versionIds.set(version.id, id);
    const branch = local.get(id);
    // 지운 직후 늦게 도착한 이력 응답이 지운 버전을 되살리지 않게 한다.
    if (before && !branch) continue;
    if (!branch) local.set(id, serverBranch(version, id, branchOrder++));
    for (const snapshot of version.snapshots) {
      const sid = snapshotKey(snapshot.id);
      if (!seen.has(snapshot.id) && !existingSnapshots.has(sid)) {
        incomingSnapshots.push({snapshot, branchId: id});
        existingSnapshots.add(sid);
      }
      seen.add(snapshot.id);
    }
  }

  const snapshots = [...question.snapshots];
  for (const {snapshot, branchId} of incomingSnapshots.sort((a, b) => a.snapshot.number - b.snapshot.number)) {
    const id = snapshotKey(snapshot.id);
    snapshots.push(serverSnapshot(snapshot, branchId, snapshotOrder++, existingSnapshots));
    const branch = local.get(branchId);
    local.set(branchId, {...branch, snapshotIds: [...branch.snapshotIds, id]});
  }

  if (snapshotsOnly) {
    return {...question, branches: [...local.values()], snapshots,
      writingServer: {...previous, seenSnapshots: [...seen]}};
  }

  for (const version of history.versions) {
    const id = versionIds.get(version.id);
    const branch = local.get(id);
    if (!branch) continue;
    const remote = version.draft;
    const before = versions[version.id];
    if (before && remote.revision < before.revision) continue;
    const same = branch.draft.text === remote.body;
    // 응답을 받지 못한 요청이 있으면 마지막으로 확인한 본문과 같아도 로컬 글이 서버에 보낼 최신 글이다.
    const unconfirmed = before?.unconfirmed;
    const useRemote = same || (unconfirmed === undefined
      && (before ? !before.conflict && branch.draft.text === before.body : !branch.draft.text));
    // 서버 본문이 마지막으로 확인한 본문과 같으면 기준 스냅샷만 바뀐 것이라 쓰던 글을 새 번호로 보내면 된다.
    const remoteChanged = before ? before.conflict || (remote.revision !== before.revision && remote.body !== before.body)
      : remote.revision !== 0 || remote.body !== '';
    versions[version.id] = {...remote, branchId: id, conflict: !useRemote && remoteChanged && remote.body !== unconfirmed};
    const origin = snapshotKey(version.fromSnapshotId);
    local.set(id, {...branch,
      fromIds: !before && !question.branches.some(item => item.id === id) && existingSnapshots.has(origin) ? [origin] : branch.fromIds,
      draft: useRemote ? draftFromServer(branch, remote, existingSnapshots)
        : before && remote.body === before.body ? followServerBase(branch, before.baseSnapshotId, remote, snapshots) : branch.draft});
  }

  const active = versionIds.get(history.activeVersionId);
  if (pristine && local.has(active) && ![...versionIds.values()].includes(initial.id)) local.delete(initial.id);
  const next = {...question, branches: [...local.values()], snapshots,
    ...((pristine || preferActive) && local.has(active) ? {activeBranchId: active} : {}),
    writingServer: {key, versions, seenSnapshots: [...seen]}};
  // 서버 문항에는 서버 기록만 둔다. 서버에 없는 버전과 스냅샷은 이력을 받을 때 지운다.
  const merged = receiveSubmission(next, history.submission);
  return dropBrowserOnlyRecords(merged, key)?.question ?? merged;
}

export function draftWrites(question, key) {
  const state = serverState(question, key);
  if (!state) return [];
  const branches = new Map(question.branches.map(branch => [branch.id, branch]));
  return Object.entries(state.versions).flatMap(([id, saved]) => {
    const body = branches.get(saved.branchId)?.draft.text;
    return body === undefined || (body === saved.body && saved.unconfirmed === undefined) || saved.conflict ? []
      : [{versionId: Number(id), body, revision: saved.revision}];
  });
}

function changeSavedDraft(question, state, versionId, values) {
  return {...question, writingServer: {...state, versions: {...state.versions, [versionId]: values}}};
}

export function receiveVersion(question, key, version) {
  const state = serverState(question, key);
  if (!state) return question;
  const id = versionKey(version.id);
  if (question.branches.some(branch => branch.id === id)) return {...question, activeBranchId: id};
  const order = Math.max(-1, ...question.branches.map(branch => branch.order)) + 1;
  const known = new Set(question.snapshots.map(item => item.id));
  // 조합으로 만든 버전은 첫 스냅샷과 함께 온다.
  let snapshotOrder = Math.max(-1, ...question.snapshots.map(item => item.order)) + 1;
  const added = (version.snapshots || []).filter(item => !known.has(snapshotKey(item.id)) && !state.seenSnapshots.includes(item.id))
    .map(item => {
      const snapshot = serverSnapshot(item, id, snapshotOrder++, known);
      known.add(snapshot.id);
      return snapshot;
    });
  const branch = {...serverBranch(version, id, order), snapshotIds: added.map(item => item.id)};
  const writingServer = {...state, seenSnapshots: [...state.seenSnapshots, ...added.map(item => serverSnapshotId(item.id))]};
  const next = {...question, activeBranchId: id, snapshots: [...question.snapshots, ...added], writingServer,
    branches: [...question.branches, {...branch, draft: draftFromServer(branch, version.draft, known)}]};
  return changeSavedDraft(next, writingServer, version.id, {...version.draft, branchId: id, conflict: false});
}

export function receiveSnapshot(question, key, versionId, {snapshot, draft}) {
  const state = serverState(question, key);
  const saved = state?.versions[versionId];
  const branch = question.branches.find(item => item.id === saved?.branchId);
  if (!branch) return question;
  const id = snapshotKey(snapshot.id);
  const known = new Set(question.snapshots.map(item => item.id));
  if (known.has(id) || state.seenSnapshots.includes(snapshot.id)) return question;
  const order = Math.max(-1, ...question.snapshots.map(item => item.order)) + 1;
  const nextBranch = {...branch, snapshotIds: [...branch.snapshotIds, id]};
  if (draft.revision >= saved.revision) {
    const dirty = branch.draft.text !== draft.body;
    nextBranch.draft = {...branch.draft, baseIds: [id], dirty, closed: !dirty,
      updatedAt: dirty ? branch.draft.updatedAt : draft.updatedAt};
  }
  const next = {...question,
    branches: question.branches.map(item => item === branch ? nextBranch : item),
    snapshots: [...question.snapshots, serverSnapshot(snapshot, branch.id, order, known)],
    writingServer: {...state, seenSnapshots: [...state.seenSnapshots, snapshot.id]}};
  return draft.revision < saved.revision ? next
    : changeSavedDraft(next, next.writingServer, versionId, {...draft, branchId: branch.id, conflict: false});
}

// 서버 글이 방금 보낸 글, 응답을 못 받은 내 저장, 마지막으로 확인한 글 중 하나면 다른 곳에서 본문을 바꾼 것이 아니다.
export function unchangedElsewhere(saved, remote, sentText) {
  return remote.body === sentText || remote.body === saved?.body
    || (saved?.unconfirmed !== undefined && remote.body === saved.unconfirmed);
}

export function receiveSnapshotConflict(question, key, versionId, remote, sentText) {
  const state = serverState(question, key);
  const saved = state?.versions[versionId];
  if (!saved || remote.revision < saved.revision) return question;
  return changeSavedDraft(question, state, versionId,
    {...remote, branchId: saved.branchId, conflict: !unchangedElsewhere(saved, remote, sentText)});
}

export function receiveDraft(question, key, versionId, remote, sentText, rejected = false) {
  const state = serverState(question, key);
  const saved = state?.versions[versionId];
  if (!saved || remote.revision < saved.revision) return question;
  const branch = question.branches.find(item => item.id === saved.branchId);
  if (!branch) return question;
  // 서버가 이미 같은 글을 받은 경우에는 응답이 유실된 재시도도 새 수정이나 충돌로 처리하지 않는다.
  const conflict = rejected && !unchangedElsewhere(saved, remote, sentText) && remote.body !== branch.draft.text;
  const draft = conflict ? branch.draft : followServerBase(branch, saved.baseSnapshotId, remote, question.snapshots);
  const next = draft === branch.draft ? question
    : {...question, branches: question.branches.map(item => item === branch ? {...branch, draft} : item)};
  return changeSavedDraft(next, state, versionId, {...remote, branchId: saved.branchId, conflict});
}

// 응답을 받지 못한 요청은 서버에 반영됐을 수 있다. 서버가 확인할 때까지 본문이 같아 보여도 다시 보낸다.
export function markUnconfirmed(question, key, versionId, sentText, expectedRevision) {
  const state = serverState(question, key);
  const saved = state?.versions[versionId];
  if (!saved || (expectedRevision !== undefined && saved.revision !== expectedRevision)) return question;
  return changeSavedDraft(question, state, versionId, {...saved, unconfirmed: sentText});
}

export function resolveDraftConflict(question, key, versionId, choice) {
  const state = serverState(question, key);
  const saved = state?.versions[versionId];
  if (!saved?.conflict) return question;
  const next = changeSavedDraft(question, state, versionId, {...saved, conflict: false});
  if (choice === 'local') return next;
  const ids = new Set(question.snapshots.map(item => item.id));
  return {...next, branches: next.branches.map(branch => branch.id === saved.branchId
    ? {...branch, draft: draftFromServer(branch, saved, ids)} : branch)};
}

// 서버에서 지운 스냅샷을 화면에서도 지우고, 삭제로 바뀐 기준과 저장 번호를 서버 이력에서 받는다.
export function removeServerSnapshot(question, key, snapshotId, history) {
  const next = canDeleteSnapshot(question, snapshotId) ? deleteSnapshot(question, snapshotId) : question;
  return applyWritingHistory(next, history, key);
}

// 서버에서 지운 버전을 화면에서도 지운다. 남은 기록의 연결은 서버와 같은 규칙으로 다시 잇는다.
export function removeServerVersion(question, key, branchId, history) {
  const exists = question.branches.some(branch => branch.id === branchId);
  const next = exists && question.branches.length > 1 ? deleteBranch(question, branchId) : question;
  return applyWritingHistory(next, history, key);
}

export function renameServerVersion(question, branchId, {name, description}) {
  return {...question, branches: question.branches.map(branch => branch.id === branchId
    ? {...branch, name, description: description || ''} : branch)};
}

// 서버와 연결된 문항에서 서버에 없는 버전과 스냅샷을 지우고 지운 개수를 돌려준다.
// 서버 이력을 받은 적이 없으면 어느 기록이 서버에 있는지 알 수 없어 null이다.
export function dropBrowserOnlyRecords(question, key) {
  const state = serverState(question, key);
  if (!state) return null;
  const saved = new Map(Object.values(state.versions).map(item => [item.branchId, item]));
  const keptBranches = question.branches.filter(branch => saved.has(branch.id));
  if (!keptBranches.length) return null;
  const keptSnapshots = question.snapshots.filter(item => serverSnapshotId(item.id) != null && saved.has(item.branchId));
  const versions = question.branches.length - keptBranches.length;
  const snapshots = question.snapshots.length - keptSnapshots.length;
  if (!versions && !snapshots) return {question, versions, snapshots};
  const kept = new Map(keptSnapshots.map(item => [item.id, item]));
  const branches = keptBranches.map(branch => {
    const snapshotIds = branch.snapshotIds.filter(id => kept.has(id));
    const next = {...branch, snapshotIds, fromIds: branch.fromIds.filter(id => kept.has(id))};
    if (next.autoFromId !== undefined && !kept.has(next.autoFromId)) delete next.autoFromId;
    // 지운 브라우저 스냅샷을 기준으로 쓰던 글은 그대로 두고 기준만 서버 기준으로 바꾼다.
    if (branch.draft.baseIds.some(id => !kept.has(id))) {
      const serverBase = saved.get(branch.id).baseSnapshotId;
      const base = serverBase == null ? null : kept.get(snapshotKey(serverBase));
      const dirty = branch.draft.text !== (base?.text || '') || (snapshotIds.length > 0 && snapshotIds.at(-1) !== base?.id);
      next.draft = {...branch.draft, baseIds: base ? [base.id] : [], dirty, closed: !dirty};
    }
    return next;
  });
  return {versions, snapshots, question: {...question, branches,
    snapshots: keptSnapshots.map(item => ({...item, parentIds: item.parentIds.filter(id => kept.has(id))})),
    activeBranchId: branches.some(branch => branch.id === question.activeBranchId) ? question.activeBranchId : branches[0].id}};
}
