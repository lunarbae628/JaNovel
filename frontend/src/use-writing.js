import {useEffect, useMemo, useReducer, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {
  createDraftWriter, draftBackup, snapshotIdOf, snapshotKey, submissionsKey, versionIdOf, versionKey,
  writingApi, writingChanges, writingKey, writingQuestion,
} from './writing-query.js';

export function recoveryFor(backup, history) {
  for (const {id, draft} of history.versions) {
    const stored = backup.read(id);
    if (stored && stored.body !== draft.body) return {versionId: id, body: stored.body, revision: stored.revision};
  }
  return null;
}

// 복구한 글은 사본을 쓰던 저장 번호를 기준으로 보낸다. 그사이 다른 탭이 저장했으면 서버가 충돌로 알려 준다.
export function recoveryDraft(history, recovery) {
  const version = history?.versions.find(item => item.id === recovery.versionId);
  return version ? {...version.draft, revision: recovery.revision} : null;
}

export function withVersion(history, version) {
  const versions = history.versions.some(item => item.id === version.id)
    ? history.versions.map(item => item.id === version.id ? version : item)
    : [...history.versions, version];
  return {...history, versions, activeVersionId: version.id};
}

export function withSnapshot(history, versionId, {snapshot, draft}) {
  const versions = history.versions.map(version => {
    if (version.id !== versionId) return version;
    const snapshots = version.snapshots.some(item => item.id === snapshot.id)
      ? version.snapshots : [...version.snapshots, snapshot];
    return {...version, snapshots, draft: draft.revision < version.draft.revision ? version.draft : draft};
  });
  return {...history, versions};
}

export function withRenamedVersion(history, {id, name, description}) {
  return {...history, versions: history.versions.map(version => version.id === id ? {...version, name, description} : version)};
}

export function writingHistoryOptions(api, questionId) {
  return {
    queryKey: writingKey(questionId),
    queryFn: ({signal}) => api.history(questionId, {signal}),
    enabled: questionId != null,
    refetchOnMount: 'always',
  };
}

export async function submitWritingAnswer(api, client, questionId, applicationId, change) {
  const submission = await api.submit(questionId, change);
  const key = writingKey(questionId);
  await client.cancelQueries({queryKey: key, exact: true});
  client.setQueryData(key, history => history && {...history, submission});
  void client.invalidateQueries({queryKey: submissionsKey(applicationId), exact: true});
  return submission;
}

function userDraftBackup(userId) {
  let storage;
  try { storage = globalThis.localStorage; } catch {}
  return draftBackup(storage, userId);
}

export function useWriting({questionId, question, userId, sessions, onMessages, onOpenVersion}) {
  const api = useMemo(() => writingApi(serverRequest()), [userId]);
  const backup = useMemo(() => userDraftBackup(userId), [userId]);
  const key = writingKey(questionId);
  const client = useQueryClient();
  const query = useQuery(writingHistoryOptions(api, questionId));
  const [recovery, setRecovery] = useState(null);
  const [, redraw] = useReducer(count => count + 1, 0);

  useEffect(() => sessions.subscribe(redraw), [sessions]);
  useEffect(() => {
    if (!query.data) return;
    for (const {id, draft} of query.data.versions) {
      const writer = sessions.writer(id);
      writer?.receive(draft);
      if ((!writer || writer.state() === 'saved') && backup.read(id)?.body === draft.body) backup.remove(id);
    }
    setRecovery(recoveryFor({
      read(id) {
        const state = sessions.writer(id)?.state();
        return ['pending', 'saving', 'conflict'].includes(state) ? null : backup.read(id);
      },
    }, query.data));
  }, [query.data, backup, sessions]);

  useEffect(() => {
    function leave() {
      const history = client.getQueryData(writingKey(questionId));
      for (const {id} of history?.versions ?? []) {
        const writer = sessions.writer(id);
        if (['pending', 'saving'].includes(writer?.state())) void writer.flush({keepalive: true}).catch(() => {});
      }
    }
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [client, questionId, sessions]);

  function setHistory(update) {
    client.setQueryData(key, history => history && update(history));
  }

  function writerFor(history, versionId, base) {
    const version = history?.versions.find(item => item.id === versionId);
    if (!version) return null;
    return sessions.writer(versionId, () => createDraftWriter(api, versionId, base ?? version.draft, {
      backup,
      onStateChange: sessions.notify,
      onSaved: draft => setHistory(current => ({
        ...current,
        versions: current.versions.map(item =>
          item.id === versionId && draft.revision >= item.draft.revision ? {...item, draft} : item),
      })),
    }));
  }

  function view(history) {
    if (!history) return null;
    const drafts = new Map();
    for (const {id} of history.versions) {
      const writer = sessions.writer(id);
      if (writer && writer.state() !== 'saved' && recovery?.versionId !== id) drafts.set(id, writer.text());
    }
    return writingQuestion(history, {question, drafts});
  }

  function openVersion(versionId) {
    setHistory(history => ({...history, activeVersionId: versionId}));
    onOpenVersion?.(questionId, versionId);
  }

  function save(update) {
    const history = client.getQueryData(key);
    const before = view(history);
    if (!before) return;
    const after = typeof update === 'function' ? update(before) : update;
    const changes = writingChanges(before, after);
    for (const {versionId, text} of changes.drafts) writerFor(history, versionId)?.change(text);
    if (changes.activeVersionId != null) openVersion(changes.activeVersionId);
    if (changes.messages) onMessages?.(changes.messages);
  }

  function forBranch(branchId) {
    const writer = sessions.writer(versionIdOf(branchId));
    const phase = writer?.state() ?? 'saved';
    if (phase === 'conflict') return {phase, serverBody: writer.conflict()?.body,
      choose: choice => { void writer.resolve(choice).catch(() => {}); }};
    if (phase === 'save-error') return {phase, retry: () => { void writer.flush().catch(() => {}); }};
    return {phase};
  }

  async function createVersion(name, description) {
    const version = await api.createVersion(questionId, {name, description});
    await client.cancelQueries({queryKey: key, exact: true});
    setHistory(history => withVersion(history, version));
    return versionKey(version.id);
  }

  async function saveSnapshot(branchId, text, title, description) {
    const versionId = versionIdOf(branchId);
    const writer = writerFor(client.getQueryData(key), versionId);
    if (!writer) return null;
    if (writer.text() !== text) writer.change(text);
    const response = await writer.snapshot({title, description});
    if (!response) return null;
    await client.cancelQueries({queryKey: key, exact: true});
    setHistory(history => withSnapshot(history, versionId, response));
    return snapshotKey(response.snapshot.id);
  }

  async function renameVersion(branchId, name, description) {
    const version = await api.renameVersion(versionIdOf(branchId), {name, description});
    await client.cancelQueries({queryKey: key, exact: true});
    setHistory(history => withRenamedVersion(history, version));
  }

  async function applyDeletion(remove) {
    try {
      const history = await remove();
      await client.cancelQueries({queryKey: key, exact: true});
      client.setQueryData(key, history);
      return history;
    } catch (error) {
      if (error.status !== 404) throw error;
      const result = await query.refetch();
      return result.isSuccess ? result.data : null;
    }
  }

  async function deleteVersion(branchId) {
    const versionId = versionIdOf(branchId);
    const history = await applyDeletion(() => api.deleteVersion(versionId));
    if (history && !history.versions.some(item => item.id === versionId)) {
      sessions.drop(versionId);
      backup.remove(versionId);
    }
    return view(history);
  }

  async function deleteSnapshot(id) {
    return view(await applyDeletion(() => api.deleteSnapshot(snapshotIdOf(id))));
  }

  async function combine(input) {
    const version = await api.combine(questionId, input);
    await client.cancelQueries({queryKey: key, exact: true});
    setHistory(history => withVersion(history, version));
    return {branchId: versionKey(version.id), snapshotKey: snapshotKey(version.snapshots[0].id)};
  }

  function takeRecovery() {
    if (!recovery) return null;
    setRecovery(null);
    sessions.drop(recovery.versionId);
    return recovery;
  }

  function recover() {
    const stored = takeRecovery();
    if (!stored) return null;
    const history = client.getQueryData(key);
    const writer = writerFor(history, stored.versionId, recoveryDraft(history, stored));
    if (!writer) return null;
    writer.change(stored.body);
    openVersion(stored.versionId);
    return versionKey(stored.versionId);
  }

  function discardRecovery() {
    const stored = takeRecovery();
    if (stored) backup.remove(stored.versionId);
  }

  return {
    query, question: view(query.data), phase: query.isError ? 'load-error' : query.isPending ? 'loading' : 'ready',
    reload: query.refetch, save, forBranch, createVersion, saveSnapshot, renameVersion, deleteVersion, deleteSnapshot,
    combine, recovery, recover, discardRecovery,
  };
}
