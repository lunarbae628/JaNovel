import React, {useState} from 'react';
import {Download, Plus, Trash2} from 'lucide-react';
import {contextCategories, contextFields, groupContext} from '../context-items.js';
import ImportGuide from '../components/ImportGuide.jsx';
import ContextImport from '../components/ContextImport.jsx';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Field, IconButton, Modal, Notice} from '../components/UI.jsx';
import {ServerState} from '../components/ServerState.jsx';
import './context.css';

function ContextForm({item, change, busy, error, onReload, onSave, onCancel, onDelete}) {
  return <form className="context-form" onSubmit={event => {event.preventDefault(); onSave();}}>
    <fieldset disabled={busy}><Field label="분류"><select value={item.category}
      onChange={event => change('category', event.target.value)}>
      {contextCategories.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>
    {contextFields.map(([key,label,maxLength]) => {
      const props = {value:item[key] ?? '', maxLength, onChange:event => change(key, event.target.value)};
      return <Field key={key} label={label}>{['content','result'].includes(key)
        ? <textarea {...props} rows={key === 'content' ? 4 : 2}/>
        : <input {...props} autoFocus={key === 'title'} required={key === 'title'}/>}</Field>;
    })}
    {error && <div><Notice type="error">{serverErrorMessage(error)}</Notice>
      {serverErrorKind(error) === 'conflict' && <button type="button" className="button" onClick={onReload}>최신 내용 불러오기</button>}</div>}
    <div className="context-actions">
      {item.version > 0 && <IconButton label="맥락 삭제" onClick={onDelete}><Trash2 size={16}/></IconButton>}
      <button type="button" className="button" onClick={onCancel}>취소</button>
      <button className="button primary" disabled={!item.title?.trim()}>저장</button>
    </div></fieldset>
  </form>;
}

export default function Context({contexts, importing, navigate}) {
  const {query, save, remove, importItems} = contexts;
  const openImport = () => navigate('/context?import=1');
  const closeImport = () => navigate('/context');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState('');
  const items = query.data ?? [];
  function edit(item) {setEditing(item); setError(null); setMessage('');}
  function add() {edit({clientId:'ctx-' + crypto.randomUUID(), category:'experience', title:'', version:0});}
  async function submit(deleting) {
    if (busy) return;
    setBusy(true); setError(null); setConfirmDelete(false);
    try {
      if (deleting) await remove(editing); else await save(editing);
      setEditing(null); setMessage(deleting ? '삭제했어요.' : '저장했어요.');
    } catch (cause) {setError(cause);} finally {setBusy(false);}
  }
  async function reload() {
    setBusy(true);
    try {
      const result = await query.refetch({throwOnError:true});
      const current = result.data.find(row => row.clientId === editing.clientId);
      if (current) edit(current);
      else setError(Object.assign(new Error(), {status:404}));
    } catch (cause) {setError(cause);} finally {setBusy(false);}
  }
  const form = editing && <ContextForm item={editing} busy={busy} error={error}
    change={(key,value) => setEditing(current => ({...current,[key]:value}))} onReload={reload}
    onSave={() => submit(false)} onCancel={() => edit(null)} onDelete={() => setConfirmDelete(true)}/>;
  return <div className="career-content context-page">
    <header className="context-header"><h1>내 맥락</h1>
      {items.length > 0 && <><button className="button" disabled={busy} onClick={openImport}><Download size={16}/>가져오기</button><button className="button" disabled={busy} onClick={add}><Plus size={16}/>추가</button></>}
    </header>
    {message && <Notice>{message}</Notice>}
    {!query.data && <ServerState query={query} onRetry={() => query.refetch()}/>}
    {editing && !items.some(row => row.clientId === editing.clientId) && form}
    {query.data && !items.length && !editing && <div className="context-empty"><h2>아직 저장한 맥락이 없어요.</h2>
      <ImportGuide/><div className="context-actions"><button className="button primary" onClick={openImport}>가져오기</button>
      <button className="button" onClick={add}>직접 추가</button></div></div>}
    {groupContext(items).map(group => <section className="context-group" key={group.category}>
      <h2>{group.label}</h2>
      {group.items.map(item => <div className="context-entry" key={item.clientId}>
        {editing?.clientId === item.clientId ? form : <button className="context-row" disabled={busy} onClick={() => edit(item)}>
          <strong>{item.title}</strong>
          {(item.organization || item.period) && <small>{[item.organization,item.period].filter(Boolean).join(' · ')}</small>}
          {(item.result || item.content) && <span>{(item.result || item.content).split('\n')[0]}</span>}
        </button>}
      </div>)}
    </section>)}
    {importing && query.data && <ContextImport existing={items} importItems={importItems} onClose={closeImport}
      onSaved={({created,skipped}) => {setMessage(created+'개를 저장했어요'+(skipped ? ' (이미 있던 '+skipped+'개 제외)' : '')+'.'); closeImport();}}/>}
    {confirmDelete && <Modal title="맥락을 삭제할까요?" onClose={() => setConfirmDelete(false)}>
      <p>{editing.title}</p><div className="context-actions"><button className="button" onClick={() => setConfirmDelete(false)}>취소</button>
        <button className="button danger" onClick={() => submit(true)}>삭제</button></div></Modal>}
  </div>;
}
