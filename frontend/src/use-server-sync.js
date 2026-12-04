import {useQueryClient} from '@tanstack/react-query';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {serverRequest} from './server-api.js';
import {addWanted, applyServerDetail, cycleSteps, detailsToFetch, mergeServerList, needsPush, pushApplication, serverFields} from './server-sync.js';

const PUSH_DELAY = 700;

// 지원 건·문항의 동기화와 탭별 보내기 잠금을 유지한다.
export function useServerSync({store, setStore, enabled, workspace}) {
  const queryClient = useQueryClient();
  const send = useMemo(serverRequest, [enabled]);
  const [sync, setSync] = useState({phase: 'loading', conflicts: [], error: ''});
  const storeRef = useRef(store);
  storeRef.current = store;
  const conflictsRef = useRef(new Set());
  const failed = useRef(new Map());
  const running = useRef(false);
  const pulled = useRef(false);
  const again = useRef(false);
  // 다음 회차에 할 일(목록 받기·충돌 다시 받기·면접 준비 받기)과 그 회차가 끝나길 기다리는 쪽.
  const wanted = useRef({reload: false, pull: false, interviews: new Map()});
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
  const setServer = useCallback((id, server) => changeApplication(id, item => ({...item,server})), [changeApplication]);
  const setConflicts = ids => {
    conflictsRef.current = new Set(ids);
    setSync(current => ({...current, conflicts: [...conflictsRef.current]}));
  };
  const push = useCallback(async send => {
    for (const id of storeRef.current.serverDeletes || []) {
      try { await send('DELETE', '/api/applications/' + id); } catch (error) { if (error.status !== 404) throw error; }
      queryClient.invalidateQueries({queryKey:['schedule-items']});
      queryClient.invalidateQueries({queryKey:['interviews']});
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
    setSync(current => ({...current, phase: 'ready', error}));
  }, [update, setServer, changeApplication, queryClient]);

  const pull = useCallback(async send => {
    const {body: summaries} = await send('GET', '/api/applications');
    const ids = detailsToFetch(storeRef.current.applications, summaries);
    const details = new Map(await Promise.all(ids.map(async id => [id, (await send('GET', '/api/applications/' + id)).body])));
    const {conflicts} = mergeServerList(storeRef.current.applications, summaries, details);
    update(previous => ({...previous, applications: mergeServerList(previous.applications, summaries, details).applications}));
    setConflicts(conflicts);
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
  }, [update, setServer]);

  const run = useCallback(async (request = {}) => {
    wanted.current = addWanted(wanted.current, request);
    again.current = true;
    if (running.current) return;
    running.current = true;
    try {
      while (again.current) {
        const work = wanted.current;
        wanted.current = {reload: false, pull: false, interviews: new Map()};
        again.current = false;
        try {
          const stepsNow = () => cycleSteps({wanted: work, pulled: pulled.current, leading: leadingRef.current});
          const steps = stepsNow();
          if (steps.reload) {
            await reload(send);

          }
          if (steps.pull) await pull(send);
          // 받는 동안 올리는 탭이 바뀔 수 있으므로 보내기 직전에 다시 본다.
          if (stepsNow().push) await push(send);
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
  }, [enabled, ready, leading, store.applications, store.serverDeletes, run]);

  const retry = useCallback(() => run({pull: true}), [run]);
  // 충돌한 지원 건을 서버의 최신 공고 정보·문항으로 바꾼다.
  const reloadConflicts = useCallback(() => run({reload: true}), [run]);
  return {...sync,retry,reloadConflicts};
}
