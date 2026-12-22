import {useMemo} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {experienceApi, experienceKey} from './experiences.js';
import {serverRequest} from './server-api.js';

export function mergeItems(current, saved) {
  const byId = new Map(current.map(item => [item.clientId, item]));
  for (const item of saved) {
    if ((byId.get(item.clientId)?.version ?? 0) <= item.version) byId.set(item.clientId, item);
  }
  return [...byId.values()];
}

export function useExperiences({section, introClosed = true, pickingExperience = false}) {
  const client = useQueryClient();
  const api = useMemo(() => experienceApi(serverRequest()), []);
  const enabled = !introClosed || section === 'experiences' || pickingExperience;
  const query = useQuery({enabled, queryKey:experienceKey, queryFn:({signal}) => api.list({signal})});
  async function refreshAfter(request, update) {
    const result = await request;
    await client.cancelQueries({queryKey:experienceKey});
    client.setQueryData(experienceKey, current => current && update(current, result));
    void client.invalidateQueries({queryKey:['insight']});
    await client.invalidateQueries({queryKey:experienceKey});
    return result;
  }
  return {
    query,
    save:item => refreshAfter(api.save(item, item.version), (current, saved) => mergeItems(current, [saved])),
    remove:item => refreshAfter(api.remove(item.clientId, item.version),
      current => current.filter(row => row.clientId !== item.clientId)),
    importItems:items => refreshAfter(api.importItems(items),
      (current, result) => mergeItems(current, result.items)),
  };
}
