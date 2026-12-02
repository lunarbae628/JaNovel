import {useEffect, useRef, useState} from 'react';
import {essayTemplateOwner} from './essay-template.js';
import {designateQuestionSubmission, recordKey, reviseQuestionSubmission} from './model.js';
import {serverRequest} from './server-api.js';
import {readHistory, writingKey} from './use-writing-sync.js';
import {applyWritingHistory, receiveSubmission, serverSnapshotId, writingVersionId} from './writing-sync.js';

export async function saveQuestionSubmission({question, serverQuestionId, profile, onSave, record, text}) {
  if (serverQuestionId == null) {
    const next = record ? designateQuestionSubmission(question, recordKey(record)) : reviseQuestionSubmission(question, text);
    if (next === question) return;
    const answer = next.submissionHistory.at(-1);
    onSave(current => ({...current, submissionHistory: [...(current.submissionHistory || []), answer]}), question.id);
    return;
  }
  const key = writingKey(profile, serverQuestionId);
  if (question.writingServer?.key !== key) throw new Error('WRITING_HISTORY_UNAVAILABLE');
  let change = {body: text};
  if (record) {
    if (record.kind === 'snapshot') {
      const snapshotId = serverSnapshotId(record.id);
      if (!Number.isSafeInteger(snapshotId)) throw new Error('WRITING_HISTORY_UNAVAILABLE');
      change = {snapshotId};
    } else {
      const versionId = writingVersionId(question, record.branchId);
      if (versionId == null) throw new Error('WRITING_HISTORY_UNAVAILABLE');
      change = {versionId, versionBody: record.text};
    }
  }
  const {body} = await serverRequest(profile)('PUT', '/api/questions/' + serverQuestionId + '/submission', change);
  if (typeof body?.body !== 'string' || !Number.isFinite(Date.parse(body.updatedAt))) throw new Error('INVALID_SUBMISSION');
  onSave(current => current.writingServer?.key === key ? receiveSubmission(current, body) : current, question.id);
}

// 제출본 창은 다른 문항의 버전도 고를 수 있어 이력을 받고, 면접은 확정한 본문만 반영한다.
export function useApplicationSubmissionHistory({application, profile, onSave, includeVersions = false}) {
  const owner = essayTemplateOwner(profile);
  const questionIds = application.example ? {} : application.server?.questions ?? {};
  const ids = JSON.stringify(application.questions.flatMap(({id}) => questionIds[id] == null ? [] : [[id, questionIds[id]]]));
  const key = JSON.stringify([application.id, owner, ids]);
  const [load, setLoad] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(null);
  latest.current = {application, onSave};

  useEffect(() => {
    const questions = JSON.parse(ids);
    if (!questions.length) return;
    const request = new AbortController();
    const {application, onSave} = latest.current;
    const profile = {email: owner};
    const send = serverRequest(profile);
    setLoad({key, phase: 'loading'});
    Promise.all(questions.map(async ([localId, serverId]) => ({localId, serverId,
      history: await readHistory(send, serverId, request.signal)}))).then(results => {
      if (request.signal.aborted) return;
      for (const {localId, serverId, history} of results) {
        const before = application.questions.find(question => question.id === localId)?.submissionHistory;
        onSave(current => {
          const next = includeVersions ? applyWritingHistory(current, history, writingKey(profile, serverId))
            : receiveSubmission(current, history.submission);
          return !history.submission && current.submissionHistory !== before ? {...next, submissionHistory: current.submissionHistory} : next;
        }, localId);
      }
      setLoad({key, phase: 'ready'});
    }).catch(() => {
      if (!request.signal.aborted) setLoad({key, phase: 'load-error'});
    });
    return () => request.abort();
  }, [key, owner, ids, includeVersions, attempt]);

  return {phase: ids === '[]' ? 'ready' : load?.key === key ? load.phase : 'loading',
    retry: () => setAttempt(value => value + 1)};
}
