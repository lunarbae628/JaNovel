import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {essayTemplateOwner} from './essay-template.js';
import {serverRequest} from './server-api.js';
import {applyWritingHistory, draftWrites, isServerBranch, markUnconfirmed, receiveDraft, receiveSnapshot, receiveSnapshotConflict,
  receiveVersion, removeServerSnapshot, removeServerVersion, renameServerVersion, resolveDraftConflict, serverSnapshotId,
  snapshotKey, unchangedElsewhere, versionKey} from './writing-sync.js';

const validDraft = draft => typeof draft?.body === 'string' && Number.isSafeInteger(draft.revision);

function requireValidHistory(body, questionId) {
  if (body?.questionId !== questionId || !Array.isArray(body.versions)) throw new Error('INVALID_WRITING_HISTORY');
  return body;
}

async function readHistory(send, questionId, signal) {
  const {body} = await send('GET', '/api/questions/' + questionId + '/writing', undefined, undefined, {signal});
  return requireValidHistory(body, questionId);
}

// 작성 이력 동기화 상태를 구분하는 키. 미리보기 사용자와 서버 문항이 같아야 같은 이력이다.
export const writingKey = (profile, serverQuestionId) => JSON.stringify([essayTemplateOwner(profile), serverQuestionId]);

export function useWritingSync({question, serverQuestionId, profile, onSave}) {
  const key = serverQuestionId == null ? null : writingKey(profile, serverQuestionId);
  const send = useMemo(() => serverRequest(profile), [profile]);
  const [load, setLoad] = useState(null);
  const [retry, setRetry] = useState(0);
  const [activity, setActivity] = useState({});
  const inFlight = useRef(new Map());
  const failed = useRef(new Map());
  const latest = useRef(null);
  const phase = key ? (load?.key === key ? load.phase : 'loading') : 'local';
  latest.current = {question, onSave, key, phase};

  useEffect(() => {
    if (!key) return;
    const request = new AbortController();
    // 서버가 응답할 때의 로컬 값에 병합한다. 화면을 열고 나서 적은 글도 그대로 남긴다.
    setLoad({key, phase: 'loading'});
    readHistory(send, serverQuestionId, request.signal)
      .then(body => {
        if (request.signal.aborted) return;
        latest.current.onSave(current => applyWritingHistory(current, body, key));
        setLoad({key, phase: 'ready'});
      }).catch(() => {
        if (!request.signal.aborted) setLoad({key, phase: 'load-error'});
      });
    return () => request.abort();
  }, [key, send, serverQuestionId, retry]);

  const flush = useCallback(({versionId, retrying = false, keepalive = false} = {}) => {
    const current = latest.current;
    if (!key || current.key !== key || current.phase !== 'ready') return;
    const state = current.question.writingServer;
    if (keepalive && state?.key === key) {
      for (const [id, operation] of inFlight.current) {
        const saved = state.versions[id];
        if (saved && !saved.conflict && !operation.exclusive) {
          operation.onLeave = current.question.branches.find(branch => branch.id === saved.branchId)?.draft.text;
        }
      }
    }
    function writeDraft(id, draft, keepConnection) {
      const operation = {body: draft.body};
      inFlight.current.set(id, operation);
      failed.current.delete(id);
      setActivity(state => ({...state, [id]: 'saving'}));
      let acknowledged;
      send('PUT', '/api/versions/' + id + '/draft', draft, undefined, {keepalive: keepConnection})
        .then(({body}) => {
          if (!validDraft(body)) throw new Error('INVALID_DRAFT');
          acknowledged = body;
          current.onSave(question => receiveDraft(question, key, id, body, draft.body));
          setActivity(state => ({...state, [id]: ''}));
        }).catch(error => {
          const conflict = error.code === 'DRAFT_CONFLICT' && error.body?.currentDraft;
          if (conflict) {
            if (conflict.body === draft.body) acknowledged = conflict;
            current.onSave(question => receiveDraft(question, key, id, conflict, draft.body, true));
            setActivity(state => ({...state, [id]: ''}));
          } else {
            failed.current.set(id, draft.body);
            current.onSave(question => markUnconfirmed(question, key, id, draft.body));
            setActivity(state => ({...state, [id]: 'save-error'}));
          }
        }).finally(() => {
          inFlight.current.delete(id);
          if (acknowledged && operation.onLeave !== undefined && operation.onLeave !== acknowledged.body) {
            writeDraft(id, {body: operation.onLeave, revision: acknowledged.revision}, true);
          }
        });
    }
    for (const {versionId: id, ...draft} of draftWrites(current.question, key)) {
      if (versionId != null && id !== versionId) continue;
      if (inFlight.current.has(id) || (!retrying && failed.current.get(id) === draft.body)) continue;
      writeDraft(id, draft, keepalive);
    }
  }, [key, send]);

  useEffect(() => {
    if (phase !== 'ready') return;
    const timer = setTimeout(flush, 1_000);
    return () => clearTimeout(timer);
  }, [phase, question.branches, question.writingServer, activity, flush]);

  useEffect(() => {
    if (!key) return;
    const leave = () => flush({retrying: true, keepalive: true});
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [key, flush]);

  function requireHistory() {
    if (phase !== 'ready') throw new Error('WRITING_HISTORY_UNAVAILABLE');
  }

  function versionFor(branchId) {
    if (question.writingServer?.key !== key) return undefined;
    return Object.entries(question.writingServer.versions).find(([, saved]) => saved.branchId === branchId);
  }

  async function createVersion(name, description) {
    requireHistory();
    const {body} = await send('POST', '/api/questions/' + serverQuestionId + '/versions', {name, description});
    if (!Number.isSafeInteger(body?.id) || !validDraft(body.draft)) throw new Error('INVALID_VERSION');
    onSave(current => receiveVersion(current, key, body));
    return versionKey(body.id);
  }

  async function saveSnapshot(branchId, text, title, description) {
    requireHistory();
    const [id, saved] = versionFor(branchId);
    if (saved.conflict) return null;
    const versionId = Number(id);
    // 작성 중인 글 저장과 스냅샷 생성은 같은 저장 번호를 바꾸므로 한 버전에서 동시에 요청하지 않는다.
    return exclusively(versionId, () => createSnapshot(id, versionId, saved, text, title, description));
  }

  async function createSnapshot(id, versionId, saved, text, title, description) {
    let snapshotRequested = false, revision = saved.revision;
    try {
      // 다른 탭에서 만든 기준 스냅샷을 가져오되, 충돌을 판정하기 전에는 작성 중인 글을 바꾸지 않는다.
      if (saved.baseSnapshotId != null && !question.writingServer.seenSnapshots.includes(saved.baseSnapshotId)) {
        const history = await readHistory(send, serverQuestionId);
        onSave(current => applyWritingHistory(current, history, key, {snapshotsOnly: true}));
      }
      snapshotRequested = true;
      const create = revision => send('POST', '/api/versions/' + id + '/snapshots', {body: text, revision, title, description});
      let response;
      try {
        response = await create(revision);
      } catch (error) {
        // 서버 글이 내 글이면 저장 번호만 맞추고 한 번 더 요청한다. 다른 곳의 글이면 아래에서 충돌로 처리한다.
        const remote = error.code === 'DRAFT_CONFLICT' && error.body?.currentDraft;
        if (!validDraft(remote) || !unchangedElsewhere(saved, remote, text)) throw error;
        onSave(current => receiveSnapshotConflict(current, key, versionId, remote, text));
        revision = remote.revision;
        response = await create(revision);
      }
      const {body} = response;
      if (!Number.isSafeInteger(body?.snapshot?.id) || !validDraft(body.draft)) throw new Error('INVALID_SNAPSHOT');
      failed.current.delete(versionId);
      onSave(current => receiveSnapshot(current, key, versionId, body));
      return snapshotKey(body.snapshot.id);
    } catch (error) {
      const conflict = error.code === 'DRAFT_CONFLICT' && error.body?.currentDraft;
      if (validDraft(conflict)) {
        onSave(current => receiveSnapshotConflict(current, key, versionId, conflict, text));
        return null;
      }
      if (snapshotRequested && (!error.status || error.status >= 500)) {
        onSave(current => markUnconfirmed(current, key, versionId, text, revision));
      }
      throw error;
    }
  }

  // 버전의 저장 번호를 바꿀 수 있는 요청 동안 같은 버전의 자동 저장과 스냅샷 요청을 막는다.
  async function exclusively(versionId, run) {
    if (inFlight.current.has(versionId)) throw new Error('DRAFT_SAVE_IN_PROGRESS');
    inFlight.current.set(versionId, {exclusive: true});
    setActivity(state => ({...state, [versionId]: 'saving'}));
    try {
      return await run();
    } finally {
      inFlight.current.delete(versionId);
      // 잠금 중 건너뛴 자동 저장은 요청이 끝난 뒤 다시 예약한다.
      const status = failed.current.has(versionId) ? 'save-error' : '';
      setActivity(state => ({...state, [versionId]: status}));
    }
  }

  // 지울 기록이 다른 곳에서 이미 지워졌으면 지금 이력을 받아 화면에서도 지운다.
  async function deleted(path) {
    try {
      const {body} = await send('DELETE', path);
      return requireValidHistory(body, serverQuestionId);
    } catch (error) {
      if (error.status !== 404) throw error;
      return readHistory(send, serverQuestionId);
    }
  }

  async function renameVersion(branchId, name, description) {
    requireHistory();
    const [id] = versionFor(branchId);
    const {body} = await send('PATCH', '/api/versions/' + id, {name, description});
    if (typeof body?.name !== 'string') throw new Error('INVALID_VERSION');
    onSave(current => renameServerVersion(current, branchId, body));
  }

  async function deleteVersion(branchId) {
    requireHistory();
    const versionId = Number(versionFor(branchId)[0]);
    await exclusively(versionId, async () => {
      const history = await deleted('/api/versions/' + versionId);
      failed.current.delete(versionId);
      onSave(current => removeServerVersion(current, key, branchId, history));
    });
  }

  async function deleteSnapshot(snapshotId) {
    requireHistory();
    const branchId = question.snapshots.find(item => item.id === snapshotId)?.branchId;
    const versionId = Number(versionFor(branchId)?.[0]);
    const remove = async () => {
      const history = await deleted('/api/snapshots/' + serverSnapshotId(snapshotId));
      onSave(current => removeServerSnapshot(current, key, snapshotId, history));
    };
    await (Number.isSafeInteger(versionId) ? exclusively(versionId, remove) : remove());
  }

  function forBranch(branchId) {
    if (phase === 'local') return null;
    if (phase === 'load-error') return {phase, retry: () => setRetry(attempt => attempt + 1)};
    if (phase === 'loading') return {phase};
    const match = versionFor(branchId);
    if (!match) return {phase: 'local'};
    const [id, saved] = match;
    const branch = question.branches.find(item => item.id === branchId);
    const choose = choice => onSave(current => resolveDraftConflict(current, key, id, choice));
    if (saved.conflict) return {phase: 'conflict', serverBody: saved.body, choose};
    if (activity[id] === 'saving') return {phase: 'saving'};
    if (activity[id] === 'save-error' && failed.current.get(Number(id)) === branch.draft.text) {
      return {phase: 'save-error', retry: () => flush({versionId: Number(id), retrying: true})};
    }
    return {phase: branch.draft.text === saved.body && saved.unconfirmed === undefined ? 'saved' : 'pending'};
  }

  return {phase, forBranch, createVersion, saveSnapshot, renameVersion, deleteVersion, deleteSnapshot,
    reload: () => setRetry(attempt => attempt + 1),
    // 서버 이력을 아직 못 받았어도 이전 동기화 기록에 없는 버전은 브라우저 전용으로 본다. 기록이 없으면 서버 요청으로 보내 이력부터 불러오게 한다.
    usesServer: branchId => phase !== 'local' && (isServerBranch(question, key, branchId) ?? true),
    isServerSnapshot: snapshotId => phase !== 'local' && serverSnapshotId(snapshotId) != null};
}
