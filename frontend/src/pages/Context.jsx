import React, {useEffect, useRef, useState} from 'react';
import {Award, BadgeCheck, BriefcaseBusiness, ChevronDown, ChevronRight, Download, Folder, GraduationCap, PenLine, Plus, Search, SlidersHorizontal, Target, Trash2, Wrench, X} from 'lucide-react';
import {contextCategories, contextFields, filterContext, groupContext} from '../context-items.js';
import ImportGuide from '../components/ImportGuide.jsx';
import ContextImport from '../components/ContextImport.jsx';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Field, IconButton, Modal, Notice} from '../components/UI.jsx';
import {ServerState} from '../components/ServerState.jsx';
import './context.css';

const icons = {experience:BriefcaseBusiness, project:Folder, education:GraduationCap, skill:Wrench,
  certificate:BadgeCheck, award:Award, style:PenLine, goal:Target};
const limits = Object.fromEntries(contextFields.map(([key,,max]) => [key,max]));
const previewCount = 3;

function ContextForm({item, change, busy, error, onReload, onSave, onCancel, onDelete}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleInput = useRef(null);
  useEffect(() => {
    // 재조회 버튼이 사라지거나 저장 중 비활성화되면 키보드 초점을 입력창 안으로 돌린다.
    const input = titleInput.current;
    if (!busy && input && !input.closest('[role=dialog]').contains(document.activeElement)) input.focus();
  }, [busy, confirmDelete]);
  const [showDetails, setShowDetails] = useState(() => Boolean(item.organization || item.period || item.role));
  const text = key => ({
    value:item[key] ?? '', maxLength:limits[key], onChange:event => change(key, event.target.value),
  });
  const title = item.version ? '맥락 수정' : '맥락 추가';
  return <Modal title={title} className="context-editor" onClose={() => {if (!busy) onCancel();}} showClose={!busy}>
    <form onSubmit={event => {event.preventDefault(); if (!confirmDelete && item.title.trim()) onSave();}}>
      <fieldset disabled={busy}>
        <div className="context-identity">
          <Field label="제목"><input ref={titleInput} {...text('title')} required placeholder="어떤 경험을 기록할까요?"/></Field>
          <Field label="분류"><select value={item.category} onChange={event => change('category',event.target.value)}>
            {contextCategories.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        </div>
        <Field label="내용"><textarea {...text('content')} rows={5} placeholder="어떤 상황에서 무엇을 했나요?"/></Field>
        <Field label="결과"><textarea {...text('result')} rows={3} placeholder="그 일로 달라진 점을 적어 주세요."/></Field>
        <div className="context-meta">
          <button type="button" className="context-meta-toggle" aria-expanded={showDetails} aria-controls="context-extra-fields"
            onClick={() => setShowDetails(!showDetails)}><span>기관 · 기간 · 역할</span><small>선택 입력</small>
            <ChevronDown size={16} aria-hidden="true"/></button>
          {showDetails && <div id="context-extra-fields">
            <Field label="기관"><input {...text('organization')}/></Field>
            <Field label="기간"><input {...text('period')}/></Field>
            <Field label="역할"><input {...text('role')}/></Field>
          </div>}
        </div>
        {error && <div><Notice type="error">{serverErrorMessage(error)}</Notice>
          {serverErrorKind(error) === 'conflict' && <button type="button" className="button" onClick={onReload}>최신 내용 불러오기</button>}</div>}
      </fieldset>
      <footer className="context-editor-actions">
        {confirmDelete ? <><strong>이 맥락을 삭제할까요?</strong>
          <button type="button" className="button" disabled={busy} onClick={() => setConfirmDelete(false)}>취소</button>
          <button type="button" className="button danger" disabled={busy} onClick={() => {setConfirmDelete(false); onDelete();}}>삭제</button></> : <>
          {item.version > 0 && <IconButton label="맥락 삭제" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={17}/></IconButton>}
          <button type="button" className="button" disabled={busy} onClick={onCancel}>취소</button>
          <button className="button primary" disabled={busy || !item.title?.trim()}>저장</button></>}
      </footer>
    </form>
  </Modal>;
}

function ContextGroup({group, overview, onBrowse, onEdit, savedId}) {
  const Icon = icons[group.category];
  const rows = overview ? group.items.slice(0,previewCount) : group.items;
  return <section className={'context-collection category-'+group.category}>
    <header><span className="context-symbol"><Icon size={19} aria-hidden="true"/></span>
      <h2>{group.label}</h2><span className="context-count">{group.items.length}개</span>
      {overview && group.items.length > previewCount && <button className="context-more" onClick={() => onBrowse(group.category)}
        aria-label={group.label+' '+group.items.length+'개 전체 보기'}>전체 보기<ChevronRight size={14}/></button>}
    </header>
    <ul>{rows.map(item => {
      const meta = [item.organization, item.period, item.role].filter(Boolean).join(' · ');
      return <li key={item.clientId}><button className={'context-row'+(savedId === item.clientId ? ' saved' : '')}
        data-context-id={item.clientId} onClick={() => onEdit(item)}>
        <span><strong>{item.title}</strong>
          {(item.result || item.content) && <span className="context-summary">{item.result || item.content}</span>}
          {!overview && meta && <small>{meta}</small>}</span><ChevronRight size={15} aria-hidden="true"/>
      </button></li>;
    })}</ul>
  </section>;
}

export default function Context({contexts, importing, navigate}) {
  const {query, save, remove, importItems} = contexts;
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [savedId, setSavedId] = useState(null);
  const library = useRef(null);
  const items = query.data ?? [];
  const groups = groupContext(items);
  const overview = !category && !search.trim();
  const visible = filterContext(items, category, search);
  const visibleGroups = groupContext(visible);
  const openImport = () => navigate('/context?import=1');
  const closeImport = () => navigate('/context');
  useEffect(() => {
    if (savedId) library.current?.querySelector('[data-context-id="'+CSS.escape(savedId)+'"]')?.focus({preventScroll:false});
  }, [savedId]);
  function edit(item) {setEditing(item); setError(null); setMessage(''); setSavedId(null);}
  function add() {edit({clientId:'ctx-' + crypto.randomUUID(), category:category || 'experience', title:'', version:0});}
  async function submit(deleting) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (deleting) {
        await remove(editing);
        if (category && items.filter(row => row.category === category).length === 1) setCategory('');
      } else {
        const saved = await save(editing);
        const previous = items.find(row => row.clientId === saved.clientId);
        if (previous?.category !== saved.category) setCategory(saved.category);
        if (!filterContext([saved], '', search).length) setSearch('');
        setSavedId(saved.clientId);
      }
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
  return <div className="career-content context-page" ref={library}>
    <header className="context-header"><div><h1>내 맥락</h1>
      {query.data && <p>총 <b>{items.length}</b>개 항목 <span>·</span> {groups.length}개 분류</p>}</div>
      {items.length > 0 && <div className="context-actions">
        <button className="button" onClick={openImport}><Download size={16}/>가져오기</button>
        <button className="button primary" onClick={add}><Plus size={16}/>맥락 추가</button></div>}
    </header>
    {message && <Notice>{message}</Notice>}
    {!query.data && <ServerState query={query} onRetry={() => query.refetch()}/>}
    {query.data && !items.length && <div className="context-empty"><h2>아직 저장한 맥락이 없어요.</h2>
      <ImportGuide/><div className="context-actions"><button className="button primary" onClick={openImport}>가져오기</button>
      <button className="button" onClick={add}>직접 추가</button></div></div>}
    {!!items.length && <>
      <div className="context-toolbar">
        <label className="context-search"><Search size={17}/><input type="search" aria-label="맥락 검색" placeholder="제목, 내용, 기관 검색"
          value={search} onChange={event => setSearch(event.target.value)}/></label>
        <label className="context-filter"><SlidersHorizontal size={16}/><select aria-label="맥락 분류" value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">전체 분류</option>
          {groups.map(group => <option key={group.category} value={group.category}>{group.label} ({group.items.length})</option>)}
        </select><ChevronDown size={15}/></label>
      </div>
      {!overview && <div className="context-results"><span>{search.trim() ? '검색 결과' : contextCategories.find(([key]) => key === category)?.[1]} <b>{visible.length}</b>개</span>
        <button type="button" onClick={() => {setCategory(''); setSearch('');}}>전체 맥락 보기<X size={13}/></button></div>}
      <div className={'context-collections'+(overview ? ' overview' : '')}>
        {visibleGroups.map(group => <ContextGroup key={group.category} group={group} overview={overview} onBrowse={setCategory} onEdit={edit} savedId={savedId}/>)}
      </div>
      {!visible.length && <p className="context-no-results">조건에 맞는 맥락이 없어요.</p>}
    </>}
    {editing && <ContextForm item={editing} busy={busy} error={error} change={(key,value) => setEditing(current => ({...current,[key]:value}))}
      onReload={reload} onSave={() => submit(false)} onCancel={() => setEditing(null)} onDelete={() => submit(true)}/>}
    {importing && query.data && <ContextImport existing={items} importItems={importItems} onClose={closeImport}
      onSaved={({created,skipped}) => {setCategory(''); setSearch(''); setMessage(created+'개를 저장했어요'+(skipped ? ' (이미 있던 '+skipped+'개 제외)' : '')+'.'); closeImport();}}/>}
  </div>;
}
