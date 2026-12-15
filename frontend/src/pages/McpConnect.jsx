import React, {useEffect, useState} from 'react';
import {apiOrigin} from '../auth.js';
import {connectionRequest, defaultScopes, mcpApi, workScopes} from '../mcp-api.js';
import {Notice} from '../components/UI.jsx';
import './mcp.css';

export function ConsentForm({client, scopes, selected, onSelect, onConnect, onCancel, pending, error}) {
  return <>
    <h1><bdi>{client.name}</bdi>에 JaNovel 연결</h1>
    <p>돌아갈 주소 <strong>{client.redirectHost}</strong></p>
    <fieldset disabled={pending}>
      <legend>허용할 작업</legend>
      {scopes.map(scope => <label key={scope}>
        <input type="checkbox" checked={selected.includes(scope)} onChange={event =>
          onSelect(event.target.checked ? [...selected, scope] : selected.filter(value => value !== scope))}/>
        <span><strong>{workScopes[scope][0]}</strong><small>{workScopes[scope][1]}</small></span>
      </label>)}
    </fieldset>
    {error && <Notice type="error">{error}</Notice>}
    <div className="form-actions">
      <button className="button" disabled={pending} onClick={onCancel}>취소</button>
      <button className="button primary" disabled={pending || !selected.length} onClick={onConnect}>
        {pending ? '연결 중…' : '연결'}</button>
    </div>
  </>;
}

export default function McpConnect({route, user}) {
  const [request] = useState(() => connectionRequest(route, apiOrigin || location.origin));
  const [api] = useState(() => mcpApi());
  const [client, setClient] = useState(null);
  const [selected, setSelected] = useState(() => defaultScopes(request?.scopes ?? []));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'JaNovel · AI 연결';
    if (!request) return;
    const controller = new AbortController();
    api.fetchClient(request, controller.signal).then(setClient).catch(() => {
      if (!controller.signal.aborted) setError('연결할 앱을 확인하지 못했어요. AI에서 다시 연결해 주세요.');
    });
    return () => controller.abort();
  }, [api, request]);

  function cancel() {
    window.close();
    if (!window.closed) location.replace('/applications');
  }

  async function connect() {
    if (!selected.length || pending) return;
    setPending(true);
    setError('');
    try {
      await api.approve(request, selected);
    } catch {
      setError('연결하지 못했어요. AI에서 다시 연결해 주세요. 새 작업을 허용할 수 없다면 AI의 연결 설정에서 JaNovel을 제거한 뒤 새로 추가하세요.');
      setPending(false);
    }
  }

  return <main className="mcp-connect">
    <header><span className="auth-wordmark">JaNovel.</span><span>{user.email}</span></header>
    {client ? <ConsentForm client={client} scopes={request.scopes} selected={selected} onSelect={setSelected}
      pending={pending} error={error} onConnect={connect} onCancel={cancel}/>
      : !request || error ? <>
        <Notice type="error">{error || '연결 요청을 확인할 수 없어요. AI에서 다시 연결해 주세요.'}</Notice>
        <button className="button" onClick={cancel}>닫기</button>
      </> : <Notice>연결할 앱을 확인하고 있어요.</Notice>}
  </main>;
}
