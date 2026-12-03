import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {serverRequest} from './server-api.js';
import {addWanted, applyServerDetail, cycleSteps, detailsToFetch, mergeServerList, needsPush, pushApplication, serverFields} from './server-sync.js';
import {mergeServerSchedule, pushSchedule, setScheduleRecord, takeServerSchedule} from './schedule-sync.js';
import {applyServerInterview, interviewMergeResult, interviewPullKey, interviewsToPull, pushInterviews, savedInterview, splitInterviewPushes,
  withApplicationServer} from './interview-sync.js';

const PUSH_DELAY = 700;

// 지원 건·문항, 일정, 면접 준비를 서버와 맞춘다. 처음에 서버 목록을 받아 합치고, 그 뒤에는 바뀐 내용을 입력이 멈춘 뒤 보낸다.
// 일정과 면접 준비는 지원 건 다음 차례로 보낸다. 그래야 같은 회차에 서버 번호를 받은 지원 건의 일정·면접 준비도 올라간다.
// 면접 준비는 목록에 없으므로 면접 목록·상세·연습 화면을 열 때(pullInterviews·pullInterview) 받는다.
// 이번 세션에 받은 적 없는 면접 준비는 보내기 전에 먼저 받는다.
// 예시 지원 건은 올리지 않는다. 서버에 못 붙으면 브라우저 저장은 그대로 하고 다시 시도할 수 있게 한다.
export function useServerSync({store, setStore, enabled, workspace}) {
  const send = useMemo(serverRequest, [enabled]);
  const [sync, setSync] = useState({phase: 'loading', conflicts: [], scheduleConflicts: [], interviewConflicts: [], error: ''});
  const storeRef = useRef(store);
  storeRef.current = store;
  const conflictsRef = useRef(new Set());
  const failed = useRef(new Map());
  const scheduleConflictsRef = useRef(new Set());
  const scheduleFailed = useRef(new Map());
  const interviewConflictsRef = useRef(new Set());
  const interviewFailed = useRef(new Map());
  // 이번 세션에 서버 면접 준비를 받은 지원 건(interviewPullKey). 받기 전에는 그 면접 준비를 보내지 않는다.
  const interviewPulled = useRef(new Set());
  const running = useRef(false);
  const pulled = useRef(false);
  const again = useRef(false);
  // 다음 회차에 할 일(목록 받기·충돌 다시 받기·면접 준비 받기)과 그 회차가 끝나길 기다리는 쪽.
  const wanted = useRef({reload: false, pull: false, interviews: new Map()});
  const waiters = useRef([]);
  // 같은 브라우저의 탭들은 작업공간을 나눠 쓰므로 서버에 지원 건을 올리는 탭은 하나로 둔다. 둘이 올리면 같은 지원 건을 두 번 등록한다.
  const [leading, setLeading] = useState(() => !globalThis.navigator?.locks);
  const leadingRef = useRef(leading);
  leadingRef.current = leading;
  useEffect(() => {
    if (!enabled || !globalThis.navigator?.locks) return;
    const request = new AbortController();
    let release;
    navigator.locks.request('janovel-server-sync:' + workspace, {signal: request.signal}, () => {
      setLeading(true);
      return new Promise(resolve => { release = resolve; });
    }).catch(() => {});
    return () => {
      request.abort();
      release?.();
      setLeading(false);
    };
  }, [enabled, workspace]);

  // 화면 상태와 진행 중인 동기화가 같은 값을 보도록 storeRef에도 바로 반영한다.
  const update = useCallback(change => {
    storeRef.current = change(storeRef.current);
    setStore(change);
  }, [setStore]);
  const changeApplication = useCallback((id, change) => update(previous => ({...previous,
    applications: previous.applications.map(item => item.id === id ? change(item) : item)})), [update]);
  const setServer = useCallback((id, server) => changeApplication(id, item => withApplicationServer(item, server)), [changeApplication]);
  const setConflicts = ids => {
    conflictsRef.current = new Set(ids);
    setSync(current => ({...current, conflicts: [...conflictsRef.current]}));
  };
  const setScheduleConflicts = ids => {
    scheduleConflictsRef.current = new Set(ids);
    setSync(current => ({...current, scheduleConflicts: [...scheduleConflictsRef.current]}));
  };
  const setInterviewConflict = (id, conflict) => {
    const ids = new Set(interviewConflictsRef.current);
    if (conflict) ids.add(id);
    else ids.delete(id);
    interviewConflictsRef.current = ids;
    setSync(current => ({...current, interviewConflicts: [...ids]}));
  };

  const push = useCallback(async send => {
    for (const id of storeRef.current.serverDeletes || []) {
      try { await send('DELETE', '/api/applications/' + id); } catch (error) { if (error.status !== 404) throw error; }
      update(previous => ({...previous, serverDeletes: (previous.serverDeletes || []).filter(item => item !== id)}));
    }
    let error = '';
    for (const application of storeRef.current.applications) {
      if (application.example || conflictsRef.current.has(application.id) || !needsPush(application)) continue;
      const key = JSON.stringify(serverFields(application));
      if (failed.current.get(application.id) === key) { error ||= failed.current.get(application.id + ':message'); continue; }
      try {
        setServer(application.id, await pushApplication(application, send));
        failed.current.delete(application.id);
      } catch (cause) {
        if (cause.server !== undefined) setServer(application.id, cause.server);
        if (cause.status === 409) setConflicts([...conflictsRef.current, application.id]);
        else if (cause.status === 404) { setServer(application.id, undefined); again.current = true; }
        else if (!cause.status || cause.status >= 500) throw cause;
        else {
          failed.current.set(application.id, key);
          failed.current.set(application.id + ':message', application.company + ': ' + cause.message);
          error ||= application.company + ': ' + cause.message;
        }
      }
    }
    const scheduleError = await pushSchedule(storeRef.current, send, {conflicts: scheduleConflictsRef.current, failed: scheduleFailed.current,
      onRecord: (clientId, record) => update(previous => setScheduleRecord(previous, clientId, record)),
      onConflict: clientId => setScheduleConflicts([...scheduleConflictsRef.current, clientId])});
    const {push: interviews, pullFirst} = splitInterviewPushes(storeRef.current.applications, interviewPulled.current);
    const waiting = pullFirst.filter(id => !interviewConflictsRef.current.has(id));
    if (waiting.length) {
      // 다음 회차에 먼저 받고 이어서 보낸다.
      wanted.current = addWanted(wanted.current, {interviews: waiting.map(id => [id, 'merge'])});
      again.current = true;
    }
    const interviewError = await pushInterviews(interviews, send, {conflicts: interviewConflictsRef.current,
      failed: interviewFailed.current, onSaved: (id, sent, view) => changeApplication(id, item => savedInterview(item, sent, view)),
      onConflict: id => setInterviewConflict(id, true)});
    setSync(current => ({...current, phase: 'ready', error: error || scheduleError || interviewError}));
  }, [update, setServer, changeApplication]);

  const pull = useCallback(async send => {
    const {body: summaries} = await send('GET', '/api/applications');
    const ids = detailsToFetch(storeRef.current.applications, summaries);
    const details = new Map(await Promise.all(ids.map(async id => [id, (await send('GET', '/api/applications/' + id)).body])));
    const {conflicts} = mergeServerList(storeRef.current.applications, summaries, details);
    update(previous => ({...previous, applications: mergeServerList(previous.applications, summaries, details).applications}));
    setConflicts(conflicts);
    const {body: views} = await send('GET', '/api/schedule-items');
    const schedule = mergeServerSchedule(storeRef.current, views);
    update(previous => mergeServerSchedule(previous, views).store);
    setScheduleConflicts(schedule.conflicts);
    pulled.current = true;
  }, [update]);

  // 충돌 다시 받기·목록 받기·보내기 요청을 모아 한 번에 하나씩 처리한다. 처리 중에 들어온 요청은 끝난 뒤 이어서 한다.
  const reload = useCallback(async send => {
    for (const id of [...conflictsRef.current]) {
      const application = storeRef.current.applications.find(item => item.id === id);
      if (application?.server) {
        try {
          const {body} = await send('GET', '/api/applications/' + application.server.id);
          update(previous => ({...previous, applications: previous.applications.map(item => item.id === id
            ? applyServerDetail(body, item) : item)}));
        } catch (error) {
          if (error.status !== 404) throw error;
          setServer(id, undefined);
        }
      }
      setConflicts([...conflictsRef.current].filter(item => item !== id));
    }
    const ids = [...scheduleConflictsRef.current];
    if (!ids.length) return;
    const {body: views} = await send('GET', '/api/schedule-items');
    update(previous => takeServerSchedule(previous, views, ids));
    setScheduleConflicts([...scheduleConflictsRef.current].filter(id => !ids.includes(id)));
  }, [update, setServer]);

  // 지원 건 하나의 면접 준비를 받는다. 'merge'는 interviewMergeResult대로 합치고, 'take'는 충돌을 풀며 서버 값으로 바꾼다.
  const fetchInterviews = useCallback(async (send, requests) => {
    for (const [id, mode] of requests) {
      const application = storeRef.current.applications.find(item => item.id === id);
      const serverId = application?.server?.id;
      if (!application || application.example || serverId == null) { if (mode === 'take') setInterviewConflict(id, false); continue; }
      let view;
      try {
        const result = await send('GET', '/api/applications/' + serverId + '/interview');
        view = {...result.body, version: result.version ?? result.body.version};
      } catch (error) {
        if (error.status !== 404) throw error;
        // 서버에서 지워진 지원 건이다. 받은 것으로 쳐서 보내기가 받기를 다시 기다리지 않게 한다(보내기도 404로 멈춘다).
        interviewPulled.current.add(interviewPullKey(application));
        setInterviewConflict(id, false);
        continue;
      }
      const decide = item => mode === 'take' ? 'apply' : interviewMergeResult(item, view);
      const current = storeRef.current.applications.find(item => item.id === id);
      if (current?.server?.id !== serverId) continue; // 받는 동안 지원 건이 지워지거나 다시 등록됐다.
      interviewPulled.current.add(interviewPullKey(current));
      let result = decide(current);
      if (result === 'apply') {
        // 실제로 바꿀 때 다시 정한 결과로 충돌을 기록한다. update는 storeRef에 먼저 바로 적용하므로 첫 결과가 지금 값이다.
        let decided;
        changeApplication(id, item => {
          const next = item.server?.id === serverId ? decide(item) : 'same';
          decided ??= next;
          return next === 'apply' ? applyServerInterview(item, view) : item;
        });
        result = decided ?? 'same';
        if (result === 'apply') interviewFailed.current.delete(id);
      }
      setInterviewConflict(id, result === 'conflict');
    }
  }, [changeApplication]);

  const run = useCallback(async (request = {}) => {
    wanted.current = addWanted(wanted.current, request);
    again.current = true;
    if (running.current) return;
    running.current = true;
    try {
      while (again.current) {
        const work = wanted.current;
        const requestedInterviews = new Map(work.interviews);
        const done = waiters.current;
        wanted.current = {reload: false, pull: false, interviews: new Map()};
        waiters.current = [];
        again.current = false;
        try {
          const stepsNow = () => cycleSteps({wanted: work, pulled: pulled.current, leading: leadingRef.current});
          const steps = stepsNow();
          if (steps.reload) {
            await reload(send);
            for (const id of interviewConflictsRef.current) work.interviews.set(id, 'take');
          }
          if (steps.pull) await pull(send);
          await fetchInterviews(send, work.interviews);
          // 받는 동안 올리는 탭이 바뀔 수 있으므로 보내기 직전에 다시 본다.
          if (stepsNow().push) await push(send);
          else setSync(current => ({...current, phase: 'ready'}));
        } catch {
          // 받지 못한 면접 준비는 다시 모아 두어 다시 시도할 때 받는다. 오프라인에서 연 면접 화면이 빈 채로 남지 않게 한다.
          wanted.current = addWanted(wanted.current, {interviews: requestedInterviews});
          setSync(current => ({...current, phase: 'offline'}));
          break;
        } finally {
          done.forEach(resolve => resolve());
        }
      }
    } finally {
      running.current = false;
      // 연결이 끊겨 멈췄으면 기다리던 요청도 끝낸다.
      waiters.current.splice(0).forEach(resolve => resolve());
    }
  }, [fetchInterviews, pull, push, reload, send]);

  const ready = sync.phase === 'ready';
  useEffect(() => { if (enabled) run({pull: true}); }, [enabled, run]);
  useEffect(() => {
    if (!enabled || !ready) return;
    const timer = setTimeout(() => run(), PUSH_DELAY);
    return () => clearTimeout(timer);
  }, [enabled, ready, leading, store.applications, store.scheduleItems, store.serverDeletes, run]);

  const retry = useCallback(() => run({pull: true}), [run]);
  // 충돌한 지원 건과 일정은 서버의 최신 내용으로 바꾼다. 브라우저에서 고친 공고 정보·문항·일정 변경은 버린다.
  // 면접 준비 충돌도 함께 서버 값으로 바꾼다.
  const reloadConflicts = useCallback(() => run({reload: true}), [run]);
  // 면접 준비 화면을 열 때 서버 값을 받아 합친다. 예시 지원 건과 로그아웃한 체험에서는 하지 않는다.
  const pullInterview = useCallback(applicationId => {
    if (enabled) run({interviews: [[applicationId, 'merge']]});
  }, [enabled, run]);
  // 면접 목록 화면처럼 여러 지원 건의 면접 준비를 한 번에 받는다.
  const pullInterviews = useCallback(applicationIds => {
    if (enabled && applicationIds.length) run({interviews: applicationIds.map(id => [id, 'merge'])});
  }, [enabled, run]);
  // 이번 세션에 이 지원 건의 면접 준비를 아직 받지 못했으면 받고 끝난다. 이미 받았거나 서버에 없는 지원 건이면 바로 끝난다.
  // 연습 기록을 더하기 전에 불러 서버 값 위에 기록을 더하게 한다. 서버에 못 붙어도 던지지 않고 끝난다.
  const ensureInterviewPulled = useCallback(applicationId => {
    const application = storeRef.current.applications.find(item => item.id === applicationId);
    if (!enabled || !application || !interviewsToPull([application], interviewPulled.current).length) return Promise.resolve();
    return new Promise(resolve => {
      waiters.current.push(resolve);
      run({interviews: [[applicationId, 'merge']]});
    });
  }, [enabled, run]);
  // 충돌한 면접 준비 하나를 서버 값으로 바꾼다. 브라우저에서 고친 면접 준비는 버린다.
  const reloadInterview = useCallback(applicationId => {
    if (enabled) run({interviews: [[applicationId, 'take']]});
  }, [enabled, run]);
  // 지금 바뀐 내용을 한 번 보내고, 그 회차가 끝나면 끝난다. 서버에 못 붙어도 실패로 던지지 않고 끝나므로
  // 부르는 쪽이 결과(예: isQuestionSynced)를 다시 확인한다. 이 탭이 서버에 올리는 탭이 아니면 보내지 않고 끝나며,
  // 그 탭의 바뀐 내용은 올리는 탭이 보낸 뒤 작업공간을 통해 이 탭에 들어온다.
  const syncNow = useCallback(() => {
    if (!enabled) return Promise.resolve();
    return new Promise(resolve => {
      waiters.current.push(resolve);
      run();
    });
  }, [enabled, run]);

  // 진행 중인 동기화가 바꾼 값까지 담은 지금의 작업공간. syncNow가 끝난 직후에는 화면이 아직 다시 그려지지 않았을 수 있다.
  const currentStore = useCallback(() => storeRef.current, []);

  return {...sync, retry, reloadConflicts, pullInterview, pullInterviews, ensureInterviewPulled, reloadInterview, syncNow, currentStore};
}
