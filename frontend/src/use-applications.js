import {useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {applicationKey, applicationsApi, applicationsKey, applicationView, basicsBody, createVersionChain,
  postingRequests, savePostingRequests, statusRefetchKeys, statusesKey} from './applications-query.js';
import {serverRequest} from './server-api.js';

const empty = [];

export function useApplications() {
  const client = useQueryClient();
  const api = useMemo(() => applicationsApi(serverRequest()), []);
  const list = useQuery({queryKey: applicationsKey, queryFn: api.list});
  const statusQuery = useQuery({queryKey: statusesKey, queryFn: api.statuses});
  const statuses = statusQuery.data ?? empty;
  const applications = useMemo(() => (list.data ?? empty).map(data => applicationView(data, statuses)), [list.data, statuses]);
  const isError = list.isError || (statusQuery.isError && !statusQuery.data);
  const query = {
    isPending: !isError && (list.isPending || statusQuery.isPending),
    isError,
    error: list.error ?? statusQuery.error,
  };
  async function changeStatuses(request, apply, change) {
    let result;
    try {
      result = await request();
    } catch (error) {
      if (['STATUS_NOT_FOUND', 'STATUS_MOVE_REQUIRED', 'STATUS_ORDER_MISMATCH'].includes(error.code)) {
        void client.invalidateQueries({queryKey: statusesKey});
      }
      throw error;
    }
    await client.cancelQueries({queryKey: statusesKey});
    client.setQueryData(statusesKey, rows => rows && apply(rows, result));
    await Promise.all(statusRefetchKeys(change).map(queryKey => client.invalidateQueries({queryKey})));
  }

  const statusEditor = {
    add: input => changeStatuses(() => api.addStatus(input), (rows, added) => [...rows, added]),
    update: (id, input) => changeStatuses(() => api.updateStatus(id, input),
      (rows, updated) => rows.map(status => status.id === id ? updated : status)),
    reorder: ids => changeStatuses(() => api.orderStatuses(ids), (_rows, ordered) => ordered),
    remove: (id, moveTo) => changeStatuses(() => api.deleteStatus(id, moveTo),
      rows => rows.filter(status => status.id !== id), {moveTo}),
    refresh: statusQuery.refetch,
    refreshing: statusQuery.isFetching,
    refreshFailed: statusQuery.isRefetchError,
  };
  return {query, statuses, statusEditor, applications,
    reload: () => Promise.all([list.refetch(), statusQuery.refetch()])};
}

export function useApplication(id, statuses) {
  const client = useQueryClient();
  const api = useMemo(() => applicationsApi(serverRequest()), []);
  const chains = useRef(new Map());
  const [problem, setProblem] = useState(null);
  const detailOptions = id => ({
    queryKey: applicationKey(id),
    queryFn: ({signal}) => api.detail(id, {signal}),
  });
  const query = useQuery({...detailOptions(id), enabled: id != null});
  const application = useMemo(() => query.data ? applicationView(query.data, statuses) : null, [query.data, statuses]);

  async function detail(id) {
    return client.getQueryData(applicationKey(id)) ?? client.fetchQuery(detailOptions(id));
  }

  function cacheDetail(id, body) {
    client.setQueryData(applicationKey(id), body);
    void client.invalidateQueries({queryKey: applicationsKey});
  }

  async function run(id, action, kind, expectedVersion) {
    const attempt = () => run(id, action, kind, expectedVersion);
    try {
      const initial = await detail(id);
      let chain = chains.current.get(id);
      if (!chain) {
        chain = createVersionChain(expectedVersion ?? initial.version);
        chains.current.set(id, chain);
      }
      const result = await chain.run(async version => {
        await client.cancelQueries({queryKey: applicationKey(id)});
        const current = client.getQueryData(applicationKey(id)) ?? initial;
        return action(current, version);
      }, expectedVersion);
      setProblem(previous => previous?.id === id ? null : previous);
      return result.body;
    } catch (error) {
      setProblem({id, error, attempt, kind});
      throw error;
    }
  }

  async function reload(id) {
    try {
      const latest = await client.fetchQuery(detailOptions(id));
      chains.current.get(id)?.reset(latest.version);
      void client.invalidateQueries({queryKey: applicationsKey});
      setProblem(previous => previous?.id === id ? null : previous);
    } catch (error) {
      setProblem({id, error, attempt: () => reload(id)});
    }
  }

  async function register(input, file) {
    const created = await api.register(input);
    cacheDetail(created.id, created);
    await client.invalidateQueries({queryKey: statusesKey});
    if (!file) return {created, imageFailed: false};
    try {
      await api.uploadImage(created.id, file);
      cacheDetail(created.id, {...created, hasImage: true});
      return {created, imageFailed: false};
    } catch {
      return {created, imageFailed: true};
    }
  }

  async function reloadPosting(id) {
    const latest = await client.fetchQuery(detailOptions(id));
    chains.current.get(id)?.reset(latest.version);
    void client.invalidateQueries({queryKey: applicationsKey});
    return applicationView(latest, statuses);
  }

  async function savePosting(base, values, {onAdded, onStages, onRefresh}) {
    const id = base.id;
    let application = chains.current.get(id);
    if (!application) {
      application = createVersionChain(base.version);
      chains.current.set(id, application);
    }
    try {
      await client.cancelQueries({queryKey: applicationKey(id)});
      await savePostingRequests(api, id, postingRequests(base, values), {
        application, questions: createVersionChain(base.questionSetVersion), onAdded, onStages,
      });
    } catch (error) {
      try {
        if (error.status === 409) {
          await client.fetchQuery(detailOptions(id));
          void client.invalidateQueries({queryKey: applicationsKey});
        } else {
          onRefresh(await reloadPosting(id));
        }
      } catch {
        // 저장 오류를 먼저 안내한다. 재조회는 열린 창에서 다시 할 수 있다.
      }
      throw error;
    }
    void client.invalidateQueries({queryKey: applicationKey(id)});
    void client.invalidateQueries({queryKey: applicationsKey});
  }

  const saveFor = id => ({
    basics: (change, {deadlineChanged = false, expectedVersion} = {}) => run(id, async (current, version) => {
      const view = applicationView(current, statuses);
      const next = typeof change === 'function' ? change(view) : {...view, ...change};
      const result = await api.update(id, basicsBody(next, {deadlineChanged}), version);
      cacheDetail(id, result.body);
      return result;
    }, 'basics', expectedVersion),
    status: (statusId, expectedVersion) => run(id, async (_current, version) => {
      const result = await api.setStatus(id, statusId, version);
      client.setQueryData(applicationsKey, rows => rows?.map(row => row.id === id
        ? {...row, statusId: result.body.statusId, version: result.version} : row));
      cacheDetail(id, result.body);
      await client.invalidateQueries({queryKey: statusesKey});
      return result;
    }, 'status', expectedVersion),
    sections: sections => run(id, async (current, version) => {
      const result = await api.sections(id, sections.map(({title, body}) => ({title, body})), version);
      cacheDetail(id, {...current, sections: result.body, version: result.version});
      return result;
    }),
    stages: stages => run(id, async (current, version) => {
      const result = await api.stages(id, stages, version);
      cacheDetail(id, {...current, stages: result.body, version: result.version});
      return result;
    }, 'stages'),
    remove: () => run(id, async (_current, version) => {
      const result = await api.remove(id, version);
      client.removeQueries({queryKey: applicationKey(id)});
      client.setQueryData(applicationsKey, rows => rows?.filter(item => item.id !== id));
      void client.invalidateQueries({queryKey: applicationsKey});
      void client.invalidateQueries({queryKey: ['schedule-items']});
      void client.invalidateQueries({queryKey: ['interviews']});
      await client.invalidateQueries({queryKey: statusesKey});
      return result;
    }, 'remove'),
  });
  return {query, application, save: saveFor(id), saveFor, problem, reload, register, savePosting, reloadPosting, imageLink: api.imageLink};
}
