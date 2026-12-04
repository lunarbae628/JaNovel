import {useEffect, useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {createScheduleWriter, eventBody, scheduleApi, scheduleBody, scheduleKey, scheduleStore} from './schedule-query.js';

export function useSchedule(store) {
  const client = useQueryClient();
  const api = useMemo(() => scheduleApi(serverRequest()), []);
  const query = useQuery({queryKey:scheduleKey, queryFn:() => api.list()});
  const [reloadCount, setReloadCount] = useState(0);
  const [error, setError] = useState(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const writer = useMemo(() => createScheduleWriter(api, {
    read:() => client.getQueryData(scheduleKey) || [],
    update:change => client.setQueryData(scheduleKey, rows => change(rows || [])),
  }), [api, client]);
  async function run(action) {
    if (!active.current) return;
    setError(null);
    try { return await action(); } catch (cause) { if (active.current) setError(cause); throw cause; }
  }
  async function save(item, application) {
    const id = item.id;
    const body = application ? eventBody(item, application.server?.id) : scheduleBody(item);
    return run(async () => {
      await client.cancelQueries({queryKey:scheduleKey});
      const saved = await api.save(id, body, item.version ?? 0);
      if (!active.current) return saved;
      client.setQueryData(scheduleKey, rows => [...(rows || []).filter(row => row.clientId !== id), saved]);
      await client.invalidateQueries({queryKey:scheduleKey});
      return saved;
    });
  }
  return {
    query, error, reloadCount, store:scheduleStore(store, query.data || []), save,
    reload:async () => { const result = await query.refetch(); if (!result.isError) {setError(null); setReloadCount(value => value + 1);} },
    remove:item => run(async () => {
      await api.remove(item.id, item.version);
      await client.invalidateQueries({queryKey:scheduleKey});
    }),
    complete:(id, date, done) => run(async () => {
      await client.cancelQueries({queryKey:scheduleKey});
      return writer.change(id, row => ({...row, completedDates:done
        ? [...new Set([...row.completedDates,date])] : row.completedDates.filter(value => value !== date)}));
    }),
  };
}
