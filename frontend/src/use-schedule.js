import {useEffect, useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {serverErrorKind, serverErrorMessage} from './server-errors.js';
import {createScheduleWriter, eventBody, scheduleApi, scheduleBody, scheduleKey, scheduleStore} from './schedule-query.js';

export function useSchedule(applications) {
  const client = useQueryClient();
  const api = useMemo(() => scheduleApi(serverRequest()), []);
  const query = useQuery({queryKey:scheduleKey, queryFn:() => api.list()});
  const [reloadCount, setReloadCount] = useState(0);
  const [failure, setFailure] = useState(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const writer = useMemo(() => createScheduleWriter(api, {
    read:() => client.getQueryData(scheduleKey) || [],
    update:change => client.setQueryData(scheduleKey, rows => change(rows || [])),
  }), [api, client]);
  async function run(action, message = '일정 변경을 저장하지 못했어요.') {
    if (!active.current) return;
    setFailure(null);
    try { return await action(); } catch (cause) {
      const detail = ['offline','server'].includes(serverErrorKind(cause)) ? '' : ' ' + serverErrorMessage(cause);
      if (active.current) setFailure({cause, message:message + detail});
      throw cause;
    }
  }
  function saveAndRefresh(action) {
    return run(async () => {
      await client.cancelQueries({queryKey:scheduleKey});
      const saved = await action();
      if (!active.current) return saved;
      await client.invalidateQueries({queryKey:scheduleKey});
      return saved;
    });
  }
  return {
    query, error:failure?.cause, errorMessage:failure?.message, reloadCount, view:scheduleStore({applications}, query.data || []),
    save:(item, application) => saveAndRefresh(() => writer.save(item.id,
      application ? eventBody(item, application.id) : scheduleBody(item), item.version ?? 0)),
    replaceOccurrence:(original, date, item) => saveAndRefresh(() => writer.replaceOccurrence(original,date,item)),
    reload:async () => { const result = await query.refetch(); if (!result.isError) {setFailure(null); setReloadCount(value => value + 1);} },
    remove:item => run(async () => {
      await writer.remove(item.id, item.version);
      await client.invalidateQueries({queryKey:scheduleKey});
    }),
    complete:(id, date, done) => run(async () => {
      await client.cancelQueries({queryKey:scheduleKey});
      return writer.change(id, row => ({...row, completedDates:done
        ? [...new Set([...row.completedDates,date])] : row.completedDates.filter(value => value !== date)}));
    }, done ? '완료 표시를 저장하지 못했어요.' : '완료 취소를 저장하지 못했어요.'),
  };
}
