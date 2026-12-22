import {useMemo} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {experienceKey} from './experiences.js';
import {mergeItems} from './use-experiences.js';

export const inboxKey = ['experience-inbox'];
const path = '/api/experience-inbox';

export function inboxSelection(items, choices) {
  const checked = new Set(choices);
  const selected = items.filter(item => checked.has(item.id)).map(item => item.id);
  const remaining = items.filter(item => !checked.has(item.id)).map(item => item.id);
  return {selected, remaining};
}

export function useExperienceInbox(enabled) {
  const client = useQueryClient();
  const send = useMemo(() => serverRequest(), []);
  const query = useQuery({
    enabled, queryKey:inboxKey,
    queryFn:async ({signal}) => (await send('GET', path, undefined, undefined, {signal})).body,
  });

  async function resolve(ids, accepting) {
    const {body} = accepting ? await send('POST', path + '/accept', {ids}) : await send('DELETE', path, {ids});
    await client.cancelQueries({queryKey:inboxKey});
    const resolved = new Set(ids);
    client.setQueryData(inboxKey, rows => rows?.filter(row => !resolved.has(row.id)));
    if (accepting) {
      await client.cancelQueries({queryKey:experienceKey});
      client.setQueryData(experienceKey, rows => rows && mergeItems(rows, body.items));
      void client.invalidateQueries({queryKey:['insight']});
      await client.invalidateQueries({queryKey:experienceKey});
    }
    await client.invalidateQueries({queryKey:inboxKey});
    return body;
  }
  return {query, accept:ids => resolve(ids, true), discard:ids => resolve(ids, false)};
}
