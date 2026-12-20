import React, {lazy, Suspense, useEffect, useRef, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {ChevronRight, Link2, LogOut, Plus, UserRound} from 'lucide-react';
import {auth} from '../auth.js';
import {connectionsKey, mcpApi, workScopes} from '../mcp-api.js';
import {useSettings} from '../use-settings.js';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {ServerState} from './ServerState.jsx';
import {Field, Modal, Notice} from './UI.jsx';
import {ScopeGuide} from './ScopeGuide.jsx';
import './settings.css';

const ConnectionGuide = lazy(() => import('./ImportGuide.jsx').then(module => ({default:module.LiveConnectionGuide})));

export default function SettingsDialog({user, onClose, initialSection = 'account'}) {
  const [section, setSection] = useState(initialSection);
  const logout = useMutation({mutationFn:() => auth.logout()});
  const {query, save} = useSettings();
  const [edited, setEdited] = useState(null);
  const [editField, setEditField] = useState('');
  const accountButton = useRef(null);
  const firstField = useRef(null);
  const reloadButton = useRef(null);
  const conflict = save.isError && serverErrorKind(save.error) === 'conflict';
  const busy = logout.isPending || save.isPending || (conflict && query.isFetching);

  useEffect(() => {
    if (save.isError && !busy) (reloadButton.current ?? firstField.current)?.focus();
  }, [busy, save.isError]);

  function edit(key) {
    setEditField(key);
    setEdited(query.data);
  }
  function cancel() {
    setEdited(null);
    save.reset();
    accountButton.current?.focus();
  }
  function change(key, text) {
    setEdited({...edited, [key]:text});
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
    if (!busy && !conflict) save.mutate(edited, {onSuccess:onClose});
  }

  const backToConnections = () => setSection('connections');
  if (section==='guide') return <Modal key="guide" title="내 AI 연결" className="import-tutorial" onClose={backToConnections}>
    <Suspense fallback={<Notice>불러오는 중…</Notice>}>
      <ConnectionGuide onClose={backToConnections}/>
    </Suspense>
  </Modal>;
  return <Modal title="개인 설정" className="account-settings" onClose={() => {if (!busy) onClose();}}>
    <nav aria-label="설정 메뉴">
      <button ref={accountButton} type="button" aria-current={section==='account' ? 'page' : undefined}
        disabled={busy} onClick={() => setSection('account')}><UserRound size={17}/>계정</button>
      <button type="button" aria-current={section==='connections' ? 'page' : undefined}
        disabled={busy} onClick={backToConnections}><Link2 size={17}/>연결된 AI</button>
    </nav>
    <div className="settings-body" key={section}>
      {section==='connections' ? <Connections onAdd={() => setSection('guide')}/> : <>
        <header className="settings-profile">
          <b className="account-initial" aria-hidden="true">{Array.from(user.name || '계정')[0]}</b>
          <div><h3>{user.name || '계정'}</h3><p>{user.email}</p></div>
        </header>
        <h4>자소서 설정</h4>
        <p>JaNovel AI가 자소서를 쓰고 다듬을 때 참고해요.</p>
        {edited ? <form onSubmit={submit}>
          <Field label="희망 직무"><textarea ref={firstField} autoFocus={editField==='targetRole'}
            readOnly={busy} value={edited.targetRole} rows={2} maxLength={1000}
            onChange={event => change('targetRole', event.target.value)}/></Field>
          <Field label="문체 선호"><textarea autoFocus={editField==='writingStyle'}
            readOnly={busy} value={edited.writingStyle} rows={3} maxLength={2000}
            onChange={event => change('writingStyle', event.target.value)}/></Field>
          {save.isError && <Notice type="error">{serverErrorMessage(save.error)}</Notice>}
          {query.isError && <Notice type="error">{serverErrorMessage(query.error)}</Notice>}
          <div className="form-actions">
            <button type="button" className="button" disabled={busy} onClick={cancel}>취소</button>
            {conflict ? <button ref={reloadButton} type="button" className="button" disabled={busy}
              onClick={reload}>최신 내용 불러오기</button>
              : <button className="button primary" type="submit" disabled={busy}>{save.isPending ? '저장 중…' : '저장'}</button>}
          </div>
        </form> : <>
          <ServerState query={query} onRetry={() => query.refetch()}>
            <div className="settings-rows">
              <button type="button" disabled={busy} onClick={() => edit('targetRole')}>
                희망 직무<span>{query.data?.targetRole || '입력하기'}</span><ChevronRight size={16}/>
              </button>
              <button type="button" disabled={busy} onClick={() => edit('writingStyle')}>
                문체 선호<span>{query.data?.writingStyle || '입력하기'}</span><ChevronRight size={16}/>
              </button>
            </div>
          </ServerState>
          <button className="settings-logout" type="button" disabled={busy} onClick={() => logout.mutate()}>
            <LogOut size={15}/>{logout.isPending ? '로그아웃 중…' : '로그아웃'}
          </button>
          {logout.isError && <Notice type="error">로그아웃하지 못했어요. 다시 시도해 주세요.</Notice>}
        </>}
      </>}
    </div>
  </Modal>;
}

function Connections({onAdd}) {
  const client = useQueryClient();
  const [api] = useState(() => mcpApi());
  const query = useQuery({queryKey:connectionsKey, queryFn:({signal}) => api.fetchConnections(signal)});
  const disconnect = useMutation({mutationFn:id => api.disconnect(id, client)});
  return <section className="mcp-connections">
    <header><h3>연결된 AI</h3>
      <button type="button" className="button primary small" disabled={disconnect.isPending} onClick={onAdd}><Plus size={16}/>내 AI 연결</button>
    </header>
    <ServerState query={query} onRetry={() => query.refetch()}>
      {query.data?.length === 0 && <div className="settings-empty"><Link2 size={26}/>아직 연결된 AI가 없어요.</div>}
      {query.data?.map(row => <article key={row.clientId}>
        <div className="connection-heading">
          <div>
            <strong><bdi>{row.name}</bdi></strong>
            <time dateTime={row.connectedAt}>{new Date(row.connectedAt).toLocaleDateString('ko-KR')} 연결</time>
          </div>
          <button type="button" className="button small" disabled={disconnect.isPending}
            onClick={() => disconnect.mutate(row.clientId)}>
            {disconnect.isPending && disconnect.variables === row.clientId ? '끊는 중…' : '연결 끊기'}
          </button>
        </div>
        <p className="connection-permissions"><span>허용한 작업</span>
          {row.scopes.map(scope => workScopes[scope]?.[0]).join(' · ')}
        </p>
        <ScopeGuide name={row.name} scopes={row.scopes} scopeSets={row.scopeSets}/>
        {disconnect.isError && disconnect.variables === row.clientId &&
          <Notice type="error">연결을 끊지 못했어요. 다시 시도해 주세요.</Notice>}
      </article>)}
    </ServerState>
  </section>;
}
