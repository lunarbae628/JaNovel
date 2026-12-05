import {colors} from './model.js';
import {createSaveQueue} from './save-queue.js';

const VERSION_PREFIX = 'server-version-';
const SNAPSHOT_PREFIX = 'server-snapshot-';

export const writingKey = questionId => ['writing', questionId];
export const submissionsKey = applicationId => ['submissions', applicationId];

export const versionKey = id => VERSION_PREFIX + id;
export const snapshotKey = id => SNAPSHOT_PREFIX + id;
export const versionIdOf = key => idOf(key, VERSION_PREFIX);
export const snapshotIdOf = key => idOf(key, SNAPSHOT_PREFIX);

function idOf(key, prefix) {
  if (typeof key !== 'string' || !key.startsWith(prefix)) return null;
  const numeric = key.slice(prefix.length);
  const id = Number(numeric);
  return /^[1-9]\d*$/.test(numeric) && Number.isSafeInteger(id) ? id : null;
}

export function writingApi(send) {
  const request = async (...args) => (await send(...args)).body;
  const questions = id => '/api/questions/' + id;
  const versions = id => '/api/versions/' + id;
  return {
    history: (id, {signal} = {}) => request('GET', questions(id) + '/writing', undefined, undefined, {signal}),
    saveDraft: (id, draft, {keepalive} = {}) => request('PUT', versions(id) + '/draft', draft, undefined, {keepalive}),
    snapshot: (id, input) => request('POST', versions(id) + '/snapshots', input),
    createVersion: (id, input) => request('POST', questions(id) + '/versions', input),
    renameVersion: (id, input) => request('PATCH', versions(id), input),
    deleteVersion: id => request('DELETE', versions(id)),
    deleteSnapshot: id => request('DELETE', '/api/snapshots/' + id),
    combine: (id, input) => request('POST', questions(id) + '/combinations', input),
    openVersion: (id, versionId) => request('PUT', questions(id) + '/active-version', {versionId}),
    submit: (id, input) => request('PUT', questions(id) + '/submission', input),
    clearSubmission: id => request('DELETE', questions(id) + '/submission'),
    submissions: id => request('GET', '/api/applications/' + id + '/submissions'),
  };
}

export function writingQuestion(history, {question, drafts = new Map()}) {
  const knownSnapshots = new Map(history.versions.flatMap(version => version.snapshots.map(item => [item.id, item])));
  const snapshots = history.versions.flatMap(version => version.snapshots.map(item => ({
    id: snapshotKey(item.id),
    branchId: versionKey(version.id),
    text: item.body,
    title: item.title || '스냅샷 ' + item.number,
    description: item.description || '',
    label: 'v' + item.number,
    order: item.number,
    createdAt: item.createdAt,
    parentIds: item.parentIds.filter(id => knownSnapshots.has(id)).map(snapshotKey),
  }))).sort((a, b) => a.order - b.order);

  const branches = [...history.versions].sort((a, b) => a.position - b.position).map(version => {
    const id = versionKey(version.id);
    const snapshotIds = snapshots.filter(item => item.branchId === id).map(item => item.id);
    const base = knownSnapshots.get(version.draft.baseSnapshotId);
    const baseIds = base ? [snapshotKey(base.id)] : [];
    const text = drafts.get(version.id) ?? version.draft.body;
    const dirty = text !== (base?.body ?? '') || (snapshotIds.length > 0 && snapshotIds.at(-1) !== baseIds[0]);
    return {
      id, name: version.name, description: version.description || '',
      color: colors[(version.position - 1) % colors.length],
      order: version.position, createdAt: version.createdAt, snapshotIds,
      fromIds: version.fromSnapshotId == null ? [] : [snapshotKey(version.fromSnapshotId)],
      draft: {text, baseIds, dirty, closed: !dirty, updatedAt: version.draft.updatedAt},
    };
  });

  const {id, prompt, limit, messages = []} = question;
  const submission = history.submission;
  const submissionHistory = submission ? [{
    id: 'server-submission-' + id,
    questionId: id, prompt, limit,
    label: submission.label || '제출본',
    text: submission.body,
    source: submission.sourceSnapshotId != null
      ? {kind: 'snapshot', id: snapshotKey(submission.sourceSnapshotId)}
      : {kind: 'draft', id: branches.find(branch => branch.id === versionKey(submission.sourceVersionId))?.id || ''},
    createdAt: submission.updatedAt,
  }] : [];

  const active = branches.find(branch => branch.id === versionKey(history.activeVersionId)) ?? branches[0];
  return {id, prompt, limit, messages, branches, snapshots, activeBranchId: active?.id ?? null, submissionHistory};
}

function sameRecordIds(before, after) {
  return before.length === after.length && before.every((item, index) => item.id === after[index].id);
}

export function writingChanges(before, after) {
  if (!sameRecordIds(before.branches, after.branches) || !sameRecordIds(before.snapshots, after.snapshots)) {
    throw new Error('UNSUPPORTED_WRITING_CHANGE');
  }
  const drafts = after.branches.flatMap((branch, index) => branch.draft.text === before.branches[index].draft.text
    ? [] : [{versionId: versionIdOf(branch.id), text: branch.draft.text}]);
  const activeVersionId = before.activeBranchId === after.activeBranchId ? null : versionIdOf(after.activeBranchId);
  const messages = JSON.stringify(before.messages) === JSON.stringify(after.messages) ? null : after.messages;
  return {drafts, activeVersionId, messages};
}

export function submissionChange(record, text) {
  if (!record) return {body: text};
  const snapshotId = record.kind === 'snapshot' ? snapshotIdOf(record.id) : null;
  if (snapshotId != null) return {snapshotId};
  const versionId = record.kind === 'draft' ? versionIdOf(record.branchId) : null;
  if (versionId != null) return {versionId, versionBody: record.text};
  throw new Error('WRITING_HISTORY_UNAVAILABLE');
}

export function draftBackup(storage, userId) {
  const key = versionId => 'janovel.writing-draft.' + userId + '.' + versionId;
  return {
    read(versionId) {
      try {
        const value = JSON.parse(storage?.getItem(key(versionId)) ?? 'null');
        return typeof value?.body === 'string' && Number.isSafeInteger(value.revision) ? value : null;
      } catch {
        return null;
      }
    },
    write(versionId, value) {
      try { storage?.setItem(key(versionId), JSON.stringify(value)); } catch {}
    },
    remove(versionId) {
      try { storage?.removeItem(key(versionId)); } catch {}
    },
  };
}

export function createDraftWriter(api, versionId, draft, {onSaved, onConflict, backup, onStateChange} = {}) {
  let confirmed = draft;
  let body = draft.body;
  let phase = 'saved';
  let conflict = null;
  let timer;
  let requestedBody;
  let snapshotting = false;
  let disposed = false;

  function setPhase(next) {
    phase = next;
    onStateChange?.();
  }

  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function accept(saved) {
    confirmed = saved;
    if (disposed) return;
    if (body === saved.body) backup?.remove(versionId);
    else backup?.write(versionId, {body, revision: saved.revision});
    setPhase(body === saved.body ? 'saved' : 'pending');
    onSaved?.(saved);
  }

  function fail(error) {
    if (disposed) return;
    stopTimer();
    conflict = error.status === 409 && error.code === 'DRAFT_CONFLICT' ? error.body?.currentDraft ?? null : null;
    setPhase(conflict ? 'conflict' : 'save-error');
    if (conflict) onConflict?.(conflict);
  }

  const queue = createSaveQueue(async ({body: sent, keepalive}, revision) => {
    setPhase('saving');
    try {
      const saved = await api.saveDraft(versionId, {body: sent, revision}, {keepalive});
      accept(saved);
      return {version: saved.revision};
    } catch (error) {
      fail(error);
      throw error;
    }
  }, {version: draft.revision});

  function sendDraft(text, keepalive) {
    if (queue.pending() && requestedBody === text) return queue.flush();
    if (!queue.pending() && text === confirmed.body && phase !== 'save-error') {
      if (body === text && phase === 'pending') {
        backup?.remove(versionId);
        setPhase('saved');
      }
      return Promise.resolve();
    }
    requestedBody = text;
    return queue.push({body: text, keepalive});
  }

  async function flush({keepalive = false} = {}) {
    if (disposed || snapshotting || conflict) return;
    stopTimer();
    return sendDraft(body, keepalive);
  }

  function change(text) {
    if (disposed || text === body) return;
    body = text;
    backup?.write(versionId, {body, revision: confirmed.revision});
    stopTimer();
    if (!conflict && !snapshotting) {
      timer = setTimeout(() => { void flush().catch(() => {}); }, 1000);
    }
    if (!conflict && phase !== 'saving') setPhase('pending');
    else onStateChange?.();
  }

  async function saveSnapshot({title, description}) {
    if (disposed || snapshotting || conflict) return null;
    const captured = body;
    stopTimer();
    snapshotting = true;
    let saved;
    try {
      await sendDraft(captured, false);
      if (disposed) return null;
      setPhase('saving');
      try {
        saved = await api.snapshot(versionId, {body: captured, revision: queue.version(), title, description});
      } catch (error) {
        fail(error);
        throw error;
      }
      if (disposed) return null;
      queue.reset(saved.draft.revision);
      accept(saved.draft);
      return saved;
    } catch (error) {
      if (conflict) return null;
      throw error;
    } finally {
      snapshotting = false;
      if (saved && body !== saved.draft.body) void flush().catch(() => {});
    }
  }

  function receive(incoming) {
    if (disposed || snapshotting || conflict || phase !== 'saved' || queue.pending()
        || incoming.revision < confirmed.revision) return;
    const changed = body !== incoming.body || confirmed.revision !== incoming.revision;
    confirmed = incoming;
    body = incoming.body;
    queue.reset(incoming.revision);
    if (changed) onStateChange?.();
  }

  async function resolve(choice) {
    if (!conflict || disposed) return;
    const server = conflict;
    conflict = null;
    queue.reset(server.revision);
    if (choice === 'server') {
      body = server.body;
      accept(server);
    } else {
      confirmed = server;
      backup?.write(versionId, {body, revision: server.revision});
      setPhase('pending');
      await flush();
    }
  }

  return {
    change, flush, snapshot: saveSnapshot, receive, resolve,
    text: () => body, state: () => phase, conflict: () => conflict,
    dispose() {
      disposed = true;
      stopTimer();
      queue.reset(queue.version());
    },
  };
}

export function createWritingSessions() {
  const writers = new Map();
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify() {
      listeners.forEach(listener => listener());
    },
    writer(versionId, create) {
      if (create && !writers.has(versionId)) writers.set(versionId, create());
      return writers.get(versionId);
    },
    each(fn) {
      writers.forEach(fn);
    },
    drop(versionId) {
      writers.get(versionId)?.dispose?.();
      writers.delete(versionId);
    },
    dispose() {
      writers.forEach(writer => writer.dispose?.());
      writers.clear();
    },
  };
}
