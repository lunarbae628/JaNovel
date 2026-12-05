import {useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {applicationKey, applicationsApi, applicationsKey, applicationView, basicsBody, createVersionChain,
  outcomesKey, postingRequests, progressFor, savePostingRequests, stageRemovalResets} from './applications-query.js';
import {serverRequest} from './server-api.js';

const empty = [];

export function useApplications() {
  const api = useMemo(() => applicationsApi(serverRequest()), []);
  const list = useQuery({queryKey: applicationsKey, queryFn: api.list});
  const choices = useQuery({queryKey: outcomesKey, queryFn: api.outcomes});
  const outcomes = choices.data ?? empty;
  const applications = useMemo(() => (list.data ?? empty).map(data => applicationView(data, outcomes)), [list.data, outcomes]);
  const isError = list.isError || choices.isError;
  const query = {
    isPending: !isError && (list.isPending || choices.isPending),
    isError,
    error: list.error ?? choices.error,
  };
  return {query, outcomes, applications, reload: () => Promise.all([list.refetch(), choices.refetch()])};
}

export function useApplication(id, outcomes) {
  const client = useQueryClient();
  const api = useMemo(() => applicationsApi(serverRequest()), []);
  const chains = useRef(new Map());
  const [problem, setProblem] = useState(null);
  const detailOptions = id => ({
    queryKey: applicationKey(id),
    queryFn: ({signal}) => api.detail(id, {signal}),
  });
  const query = useQuery({...detailOptions(id), enabled: id != null});
  const application = useMemo(() => query.data ? applicationView(query.data, outcomes) : null, [query.data, outcomes]);

  async function detail(id) {
    return client.getQueryData(applicationKey(id)) ?? client.fetchQuery(detailOptions(id));
  }

  function cacheDetail(id, body) {
    client.setQueryData(applicationKey(id), body);
    void client.invalidateQueries({queryKey: applicationsKey});
  }

  async function run(id, action, kind) {
    const attempt = () => run(id, action, kind);
    try {
      const initial = await detail(id);
      let chain = chains.current.get(id);
      if (!chain) {
        chain = createVersionChain(initial.version);
        chains.current.set(id, chain);
      }
      const result = await chain.run(async version => {
        await client.cancelQueries({queryKey: applicationKey(id)});
        const current = client.getQueryData(applicationKey(id)) ?? initial;
        return action(current, version);
      });
      if (result.followUpError) throw result.followUpError;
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
    return applicationView(latest, outcomes);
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
    basics: (change, {deadlineChanged = false} = {}) => run(id, async (current, version) => {
      const view = applicationView(current, outcomes);
      const next = typeof change === 'function' ? change(view) : {...view, ...change};
      const result = await api.update(id, basicsBody(next, {deadlineChanged}), version);
      cacheDetail(id, result.body);
      return result;
    }),
    progress: label => run(id, async (current, version) => {
      const result = await api.progress(id, progressFor(label, applicationView(current, outcomes), outcomes), version);
      cacheDetail(id, result.body);
      return result;
    }),
    sections: sections => run(id, async (current, version) => {
      const result = await api.sections(id, sections.map(({title, body}) => ({title, body})), version);
      cacheDetail(id, {...current, sections: result.body, version: result.version});
      return result;
    }),
    stages: stages => {
      let resetProgress = false;
      const setInterested = async version => {
        const result = await api.progress(id, {status: 'interested', currentStageId: null, outcomeOptionId: null}, version);
        cacheDetail(id, result.body);
        return result;
      };
      return run(id, async (current, version) => {
        if (resetProgress) return setInterested(version);
        const result = await api.stages(id, stages, version);
        resetProgress = stageRemovalResets(current, result.body);
        // 서버는 상태와 상관없이 지운 현재 전형의 선택을 비운다.
        const kept = result.body.some(stage => stage.id === current.currentStageId);
        cacheDetail(id, {...current, stages: result.body, version: result.version,
          currentStageId: kept ? current.currentStageId : null});
        if (!resetProgress) return result;
        try {
          return await setInterested(result.version);
        } catch (error) {
          if (error.status === 409) throw error;
          // 전형은 이미 서버에 반영됐다. 재시도는 그 응답 번호로 진행 상태만 보낸다.
          return {...result, followUpError: error};
        }
      }, 'stages');
    },
    remove: () => run(id, async (_current, version) => {
      const result = await api.remove(id, version);
      client.removeQueries({queryKey: applicationKey(id)});
      client.setQueryData(applicationsKey, rows => rows?.filter(item => item.id !== id));
      void client.invalidateQueries({queryKey: applicationsKey});
      void client.invalidateQueries({queryKey: ['schedule-items']});
      void client.invalidateQueries({queryKey: ['interviews']});
      return result;
    }, 'remove'),
  });
  return {query, application, save: saveFor(id), saveFor, problem, reload, register, savePosting, reloadPosting, imageLink: api.imageLink};
}
