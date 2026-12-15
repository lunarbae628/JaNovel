import {useMemo, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {applicationKey, applicationsApi, applicationsKey, applicationView, basicsBody, checkApplicationVersion, createVersionChain,
  postingRequests, refreshStatusQueries, savePostingRequests, statusesKey} from './applications-query.js';
import {serverRequest} from './server-api.js';

const empty = [];

export function useApplications(chains) {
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
    isRefetchError: list.isRefetchError && Boolean(statusQuery.data),
    error: list.error ?? statusQuery.error,
  };
  function changeStatuses(request, apply, change) {
    return refreshStatusQueries(client, chains, change, async () => {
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
    });
  }

  const statusEditor = {
    add: input => changeStatuses(() => api.addStatus(input), (rows, added) => [...rows, added]),
    update: (id, input) => changeStatuses(() => api.updateStatus(id, input),
      (rows, updated) => rows.map(status => status.id === id ? updated : status)),
    reorder: ids => changeStatuses(() => api.orderStatuses(ids), (_rows, ordered) => ordered),
    remove: (id, moveTo) => changeStatuses(() => api.deleteStatus(id, moveTo),
      rows => rows.filter(status => status.id !== id), {id, moveTo}),
    refresh: statusQuery.refetch,
    refreshing: statusQuery.isFetching,
    refreshFailed: statusQuery.isRefetchError,
  };
  return {query, statuses, statusEditor, applications,
    reload: () => Promise.all([list.refetch(), statusQuery.refetch()])};
}

export function useApplication(id, statuses, chains) {
  const client = useQueryClient();
  const api = useMemo(() => applicationsApi(serverRequest()), []);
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
      let chain = chains.get(id);
      if (!chain) {
        chain = createVersionChain(expectedVersion ?? initial.version);
        chains.set(id, chain);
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
      chains.get(id)?.reset(latest.version);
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
    chains.get(id)?.reset(latest.version);
    void client.invalidateQueries({queryKey: applicationsKey});
    return applicationView(latest, statuses);
  }

  async function savePosting(base, values, {onAdded, onStages, onRefresh}) {
    const id = base.id;
    const questions = createVersionChain(base.questionSetVersion);
    let application = chains.get(id);
    if (!application) {
      application = createVersionChain(base.version);
      chains.set(id, application);
    }
    try {
      await client.cancelQueries({queryKey: applicationKey(id)});
      await savePostingRequests(api, id, postingRequests(base, values), {
        application, questions, onAdded, onStages,
      });
    } catch (error) {
      const version = application.version();
      let latest;
      try {
        if (error.status === 409) {
          await client.fetchQuery(detailOptions(id));
          void client.invalidateQueries({queryKey: applicationsKey});
        } else {
          latest = await reloadPosting(id);
        }
      } catch {
        // 저장 오류를 먼저 안내한다. 재조회는 열린 창에서 다시 할 수 있다.
      }
      if (latest) {
        // 확인된 저장까지만 이어서 보낸다. 다른 탭에서 추가한 문항을 삭제 대상으로 해석하지 않는다.
        checkApplicationVersion(latest.version, version);
        checkApplicationVersion(latest.questionSetVersion, questions.version());
        onRefresh(latest);
      }
      throw error;
    }
    await Promise.all([
      client.invalidateQueries({queryKey: applicationKey(id)}),
      client.invalidateQueries({queryKey: applicationsKey}),
    ]);
  }

  const saveFor = id => ({
    basics: (change, {deadlineChanged = false, expectedVersion} = {}) => run(id, async (current, version) => {
      // 목록이 상세 캐시보다 앞서면 본문도 다시 읽되, 편집 중 생긴 외부 변경은 덮어쓰지 않는다.
      if (current.version < version) current = await client.fetchQuery(detailOptions(id));
      checkApplicationVersion(current.version, version);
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
    remove: (expectedVersion, onRemoved) => run(id, async (_current, version) => {
      const result = await api.remove(id, version);
      onRemoved?.(id);
      client.removeQueries({queryKey: applicationKey(id)});
      client.setQueryData(applicationsKey, rows => rows?.filter(item => item.id !== id));
      void client.invalidateQueries({queryKey: applicationsKey});
      void client.invalidateQueries({queryKey: ['schedule-items']});
      void client.invalidateQueries({queryKey: ['interviews']});
      await client.invalidateQueries({queryKey: statusesKey});
      return result;
    }, 'remove', expectedVersion),
  });
  return {query, application, save: saveFor(id), saveFor, problem, reload, register, savePosting, reloadPosting, imageLink: api.imageLink};
}
