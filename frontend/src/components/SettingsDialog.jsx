import React, {lazy, Suspense, useEffect, useRef, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {connectionsKey, mcpApi, workScopes} from '../mcp-api.js';
import '../pages/mcp.css';
import {useSettings} from '../use-settings.js';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {ServerState} from './ServerState.jsx';
import {Field, Modal, Notice} from './UI.jsx';

const ConnectionGuide = lazy(() => import('./ImportGuide.jsx').then(module => ({default:module.LiveConnectionGuide})));

export default function SettingsDialog({onClose}) {
  const [connecting, setConnecting] = useState(false);
  const {query, save} = useSettings();
  const [edited, setEdited] = useState(null);
  const firstField = useRef(null);
  const reloadButton = useRef(null);
  const value = edited ?? query.data;
  const loaded = Boolean(value);
  const conflict = save.isError && serverErrorKind(save.error) === 'conflict';
  const busy = save.isPending || (conflict && query.isFetching);

  useEffect(() => {
    if (loaded) firstField.current?.focus();
  }, [loaded]);
  useEffect(() => {
    if (save.isError && !busy) (reloadButton.current ?? firstField.current)?.focus();
  }, [busy, save.isError]);

  function change(key, text) {
    setEdited({...value, [key]:text});
  }
  async function reload() {
    const latest = await query.refetch();
    if (latest.isSuccess) {
      setEdited(latest.data);
      save.reset();
      firstField.current?.focus();
    }
  }
  function submit(event) {
    event.preventDefault();
    if (!busy && !conflict) save.mutate(value, {onSuccess:onClose});
  }

  if (connecting) return <Modal title="내 AI 연결" className="import-tutorial" onClose={() => setConnecting(false)}>
    <Suspense fallback={<Notice>불러오는 중…</Notice>}>
      <ConnectionGuide onClose={() => setConnecting(false)}/>
    </Suspense>
  </Modal>;
  return <Modal title="개인 설정" onClose={() => {if (!busy) onClose();}}>
    {value ? <form onSubmit={submit}>
      <Field label="희망 직무"><textarea ref={firstField} readOnly={busy} value={value.targetRole} rows={2} maxLength={1000}
        onChange={event => change('targetRole', event.target.value)}/></Field>
      <Field label="문체 선호"><textarea readOnly={busy} value={value.writingStyle} rows={4} maxLength={2000}
        onChange={event => change('writingStyle', event.target.value)}/></Field>
      {save.isError && <Notice type="error">{serverErrorMessage(save.error)}</Notice>}
      {query.isError && <Notice type="error">{serverErrorMessage(query.error)}</Notice>}
      <div className="form-actions">
        {conflict && <button ref={reloadButton} type="button" className="button" disabled={busy} onClick={reload}>최신 내용 불러오기</button>}
        <button className="button primary" type="submit" disabled={busy || conflict}>{save.isPending ? '저장 중…' : '저장'}</button>
      </div>
    </form> : <ServerState query={query} onRetry={() => query.refetch()}/>}
    <Connections onAdd={() => setConnecting(true)} busy={busy}/>
  </Modal>;
}

function Connections({onAdd, busy}) {
  const client = useQueryClient();
  const [api] = useState(() => mcpApi());
  const query = useQuery({queryKey:connectionsKey, queryFn:({signal}) => api.fetchConnections(signal)});
  const disconnect = useMutation({mutationFn:id => api.disconnect(id, client)});
  return <section className="mcp-connections">
    <header><h3>연결된 AI</h3>
      <button type="button" className="button small" disabled={busy || disconnect.isPending} onClick={onAdd}>내 AI 연결</button>
    </header>
    <ServerState query={query} onRetry={() => query.refetch()}>
      {query.data?.length === 0 && <small>연결된 AI가 없어요.</small>}
      {query.data?.map(row => <article key={row.clientId}>
        <div>
          <strong>{row.name}</strong>
          <small>{row.scopes.map(scope => workScopes[scope]?.[0]).join(' · ')}
            <time dateTime={row.connectedAt}>{new Date(row.connectedAt).toLocaleDateString('ko-KR')} 연결</time>
          </small>
          {disconnect.isError && disconnect.variables === row.clientId &&
            <Notice type="error">연결을 끊지 못했어요. 다시 시도해 주세요.</Notice>}
        </div>
        <button type="button" className="button small" disabled={disconnect.isPending}
          onClick={() => disconnect.mutate(row.clientId)}>
          {disconnect.isPending && disconnect.variables === row.clientId ? '끊는 중…' : '연결 끊기'}
        </button>
      </article>)}
    </ServerState>
  </section>;
}
