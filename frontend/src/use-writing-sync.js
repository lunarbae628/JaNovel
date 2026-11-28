import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {essayTemplateOwner} from './essay-template.js';
import {serverRequest} from './server-api.js';
import {applyWritingHistory, draftWrites, markUnconfirmed, receiveDraft, resolveDraftConflict} from './writing-sync.js';

export function useWritingSync({question, serverQuestionId, profile, onSave}) {
  const key = serverQuestionId == null ? null : JSON.stringify([essayTemplateOwner(profile), serverQuestionId]);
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
    send('GET', '/api/questions/' + serverQuestionId + '/writing', undefined, undefined, {signal: request.signal})
      .then(({body}) => {
        if (request.signal.aborted) return;
        if (body?.questionId !== serverQuestionId || !Array.isArray(body.versions)) throw new Error('INVALID_WRITING_HISTORY');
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
        if (saved && !saved.conflict) {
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
          if (typeof body?.body !== 'string' || !Number.isSafeInteger(body.revision)) throw new Error('INVALID_DRAFT');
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

  function forBranch(branchId) {
    if (phase === 'local') return null;
    if (phase === 'load-error') return {phase, retry: () => setRetry(attempt => attempt + 1)};
    if (phase === 'loading') return {phase};
    const versions = question.writingServer?.key === key ? question.writingServer.versions : {};
    const match = Object.entries(versions).find(([, saved]) => saved.branchId === branchId);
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

  return {phase, forBranch};
}
