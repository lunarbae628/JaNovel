import {useMemo} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {settingsApi, settingsKey} from './settings.js';

export function useSettings() {
  const client = useQueryClient();
  const api = useMemo(() => settingsApi(serverRequest()), []);
  const query = useQuery({queryKey:settingsKey, queryFn:({signal}) => api.get({signal})});
  const save = useMutation({
    mutationFn:api.save,
    onSuccess:async saved => {
      await client.cancelQueries({queryKey:settingsKey});
      client.setQueryData(settingsKey, saved);
    },
  });
  return {query, save};
}
