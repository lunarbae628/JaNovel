import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {serverRequest} from './server-api.js';
import {applyServerDetail, detailsToFetch, mergeServerList, needsPush, pushApplication, serverFields} from './server-sync.js';
import {mergeServerSchedule, pushSchedule, setScheduleRecord, takeServerSchedule} from './schedule-sync.js';

const PUSH_DELAY = 700;

// 지원 건·문항과 일정을 서버와 맞춘다. 처음에 서버 목록을 받아 합치고, 그 뒤에는 바뀐 내용을 입력이 멈춘 뒤 보낸다.
// 일정은 지원 건 다음 차례로 받고 보낸다. 그래야 같은 회차에 서버 번호를 받은 지원 건의 일정도 올라간다.
// 예시 지원 건은 올리지 않는다. 서버에 못 붙으면 브라우저 저장은 그대로 하고 다시 시도할 수 있게 한다.
export function useServerSync({store, setStore, enabled, workspace}) {
  const send = useMemo(serverRequest, [enabled]);
  const [sync, setSync] = useState({phase: 'loading', conflicts: [], scheduleConflicts: [], error: ''});
  const storeRef = useRef(store);
  storeRef.current = store;
  const conflictsRef = useRef(new Set());
  const failed = useRef(new Map());
  const scheduleConflictsRef = useRef(new Set());
  const scheduleFailed = useRef(new Map());
  const running = useRef(false);
  const again = useRef(false);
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
  const setServer = useCallback((id, server) => update(previous => ({...previous,
    applications: previous.applications.map(item => item.id === id ? {...item, server} : item)})), [update]);
  const setConflicts = ids => {
    conflictsRef.current = new Set(ids);
    setSync(current => ({...current, conflicts: [...conflictsRef.current]}));
  };
  const setScheduleConflicts = ids => {
    scheduleConflictsRef.current = new Set(ids);
    setSync(current => ({...current, scheduleConflicts: [...scheduleConflictsRef.current]}));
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
    setSync(current => ({...current, phase: 'ready', error: error || scheduleError}));
  }, [update, setServer]);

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

  const wanted = useRef({reload: false, pull: false});
  const run = useCallback(async ({reload: reloading = false, pull: pulling = false} = {}) => {
    wanted.current = {reload: wanted.current.reload || reloading, pull: wanted.current.pull || pulling};
    again.current = true;
    if (running.current) return;
    running.current = true;
    try {
      while (again.current) {
        const work = wanted.current;
        wanted.current = {reload: false, pull: false};
        again.current = false;
        try {
          if (work.reload) await reload(send);
          if (work.pull) await pull(send);
          if (leadingRef.current) await push(send);
          else setSync(current => ({...current, phase: 'ready'}));
        } catch {
          setSync(current => ({...current, phase: 'offline'}));
          break;
        }
      }
    } finally {
      running.current = false;
    }
  }, [pull, push, reload, send]);

  const ready = sync.phase === 'ready';
  useEffect(() => { if (enabled) run({pull: true}); }, [enabled, run]);
  useEffect(() => {
    if (!enabled || !ready) return;
    const timer = setTimeout(() => run(), PUSH_DELAY);
    return () => clearTimeout(timer);
  }, [enabled, ready, leading, store.applications, store.scheduleItems, store.serverDeletes, run]);

  const retry = useCallback(() => run({pull: true}), [run]);
  // 충돌한 지원 건과 일정은 서버의 최신 내용으로 바꾼다. 브라우저에서 고친 공고 정보·문항·일정 변경은 버린다.
  const reloadConflicts = useCallback(() => run({reload: true}), [run]);

  return {...sync, retry, reloadConflicts};
}
