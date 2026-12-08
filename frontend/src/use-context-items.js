import {useMemo} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {contextApi, contextKey} from './context-items.js';
import {serverRequest} from './server-api.js';

function mergeItems(current, saved) {
  const byId = new Map(current.map(item => [item.clientId, item]));
  for (const item of saved) {
    if ((byId.get(item.clientId)?.version ?? 0) <= item.version) byId.set(item.clientId, item);
  }
  return [...byId.values()];
}

export function useContextItems({section, introClosed = true, pickingExperience = false}) {
  const client = useQueryClient();
  const api = useMemo(() => contextApi(serverRequest()), []);
  const enabled = !introClosed || section === 'context' || pickingExperience;
  const query = useQuery({enabled, queryKey:contextKey, queryFn:({signal}) => api.list({signal})});
  async function refreshAfter(request, update) {
    const result = await request;
    await client.cancelQueries({queryKey:contextKey});
    client.setQueryData(contextKey, current => current && update(current, result));
    await client.invalidateQueries({queryKey:contextKey});
    return result;
  }
  return {
    query,
    save:item => refreshAfter(api.save(item, item.version), (current, saved) => mergeItems(current, [saved])),
    remove:item => refreshAfter(api.remove(item.clientId, item.version),
      current => current.filter(row => row.clientId !== item.clientId)),
    importItems:(source, items) => refreshAfter(api.importItems(source, items),
      (current, result) => mergeItems(current, result.items)),
  };
}
