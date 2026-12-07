import {useMemo} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {contextApi, contextKey} from './context-items.js';
import {serverRequest} from './server-api.js';

export function useContextItems() {
  const client = useQueryClient();
  const api = useMemo(() => contextApi(serverRequest()), []);
  const query = useQuery({queryKey:contextKey, queryFn:({signal}) => api.list({signal})});
  async function refreshAfter(request) {
    const result = await request;
    await client.invalidateQueries({queryKey:contextKey});
    return result;
  }
  return {query, save:item => refreshAfter(api.save(item, item.version)),
    remove:item => refreshAfter(api.remove(item.clientId, item.version)),
    importItems:(source, items) => refreshAfter(api.importItems(source, items))};
}
