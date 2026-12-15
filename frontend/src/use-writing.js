import {useEffect, useMemo, useReducer, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {
  createDraftWriter, draftBackup, snapshotIdOf, snapshotKey, submissionsKey, versionIdOf, versionKey,
  writingApi, writingChanges, writingKey, writingQuestion,
} from './writing-query.js';

export function recoveryFor(backup, history, sessions) {
  const copies = backup.copies();
  for (const {id, draft} of history.versions) {
    // 현재 탭에서 편집한 버전은 저장 응답이 도착해도 다른 탭의 사본으로 바꾸지 않는다.
    if (sessions?.writer(id)) continue;
    let candidate;
    for (const copy of copies) {
      if (copy.versionId !== id) continue;
      if (copy.body !== draft.body) candidate ??= copy;
      else if (copy.revision < draft.revision) backup.remove(id, copy.key);
    }
    if (candidate) return candidate;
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

export function submissionOptions(api, applicationId) {
  return {queryKey: submissionsKey(applicationId), queryFn: () => api.submissions(applicationId)};
}

export async function submitWritingAnswer(api, client, questionId, application, change, expectedUpdatedAt) {
  const list = submissionOptions(api, application.id);
  let submission;
  let conflict = false;
  try {
    submission = await api.submit(questionId, change, expectedUpdatedAt);
  } catch (error) {
    if (error.code !== 'SUBMISSION_CONFLICT') throw error;
    conflict = true;
    await client.cancelQueries({queryKey: list.queryKey, exact: true});
    const latest = await client.fetchQuery(list);
    submission = latest.find(item => item.questionId === questionId) ?? null;
  }
  const key = writingKey(questionId);
  await client.cancelQueries({queryKey: key, exact: true});
  client.setQueryData(key, history => history && {...history, submission});
  if (!conflict) {
    await client.cancelQueries({queryKey: list.queryKey, exact: true});
    client.setQueryData(list.queryKey, items => {
      if (!items) return;
      const index = application.questions.findIndex(question => question.id === questionId);
      const saved = {...submission, questionId, prompt: application.questions[index].prompt, position: index + 1};
      return [...items.filter(item => item.questionId !== questionId), saved].sort((a, b) => a.position - b.position);
    });
  }
  return {conflict, submission};
}

function userDraftBackup(accountId) {
  let storage;
  try { storage = globalThis.localStorage; } catch {}
  return draftBackup(storage, accountId);
}

export function useWriting({questionId, question, accountId, sessions, onOpenVersion}) {
  const api = useMemo(() => writingApi(serverRequest()), [accountId]);
  const backup = useMemo(() => userDraftBackup(accountId), [accountId]);
  const key = writingKey(questionId);
  const client = useQueryClient();
  const query = useQuery(writingHistoryOptions(api, questionId));
  const [recovery, setRecovery] = useState(null);
  const [, redraw] = useReducer(count => count + 1, 0);

  useEffect(() => sessions.subscribe(redraw), [sessions]);
  useEffect(() => {
    if (!query.data) return;
    for (const {id, draft} of query.data.versions) {
      sessions.writer(id)?.receive(draft);
    }
    setRecovery(recoveryFor(backup, query.data, sessions));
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
      if (writer && writer.state() !== 'saved') drafts.set(id, writer.text());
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
  }

  function forBranch(branchId) {
    const writer = sessions.writer(versionIdOf(branchId));
    const phase = writer?.state() ?? 'saved';
    if (phase === 'conflict') return {phase, serverBody: writer.conflict()?.body,
      choose: choice => { void writer.resolve(choice).catch(() => {}); }};
    if (phase === 'save-error') return {phase, backedUp: writer.backedUp(), text: writer.text(), retry: () => { void writer.flush().catch(() => {}); }};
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
      for (const copy of backup.copies()) if (copy.versionId === versionId) backup.remove(versionId, copy.key);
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
    if (sessions.writer(recovery.versionId)) return null;
    setRecovery(null);
    return recovery;
  }

  function recover() {
    const stored = takeRecovery();
    if (!stored) return null;
    const history = client.getQueryData(key);
    const writer = writerFor(history, stored.versionId, recoveryDraft(history, stored));
    if (!writer) return null;
    writer.change(stored.body);
    if (writer.backedUp()) backup.remove(stored.versionId, stored.key);
    openVersion(stored.versionId);
    return versionKey(stored.versionId);
  }

  function discardRecovery() {
    const stored = takeRecovery();
    if (stored) {
      backup.remove(stored.versionId, stored.key);
      setRecovery(recoveryFor(backup, client.getQueryData(key), sessions));
    }
  }

  return {
    query, question: view(query.data), phase: query.isError ? 'load-error' : query.isPending ? 'loading' : 'ready',
    currentQuestion: () => view(client.getQueryData(key)),
    reload: query.refetch, save, forBranch, createVersion, saveSnapshot, renameVersion, deleteVersion, deleteSnapshot,
    combine, recover, discardRecovery,
    recovery: recovery && !sessions.writer(recovery.versionId) ? recovery : null,
  };
}
