import {ResumeManager} from '../components/InterviewResume.jsx';
import React, {lazy, Suspense, useEffect, useRef, useState} from 'react';
import {Award, BadgeCheck, CircleCheck, BriefcaseBusiness, ChevronDown, ChevronRight, Download, Folder, GraduationCap, MessagesSquare, Plus, Search, SlidersHorizontal, Trash2, Wrench, X} from 'lucide-react';
import {changeExperienceCategory, experienceCategories, experienceFields, filterExperiences, groupExperiences} from '../experiences.js';
import ExperienceInbox from '../components/ExperienceInbox.jsx';
import ExperienceChat from '../components/ExperienceChat.jsx';
import {serverErrorKind, serverErrorMessage} from '../server-errors.js';
import {Field, IconButton, Modal, Notice, Toast} from '../components/UI.jsx';
import {ServerState} from '../components/ServerState.jsx';
import './context.css';

const ContextImport = lazy(() => import('../components/ContextImport.jsx'));

const icons = {experience:BriefcaseBusiness, project:Folder, education:GraduationCap, skill:Wrench,
  certificate:BadgeCheck, award:Award};
const previewCount = 3;
const starHints = {
  situation:'어떤 상황에서 시작했나요?',
  task:'맡은 역할이나 해결해야 했던 과제를 적어 주세요.',
  action:'과제를 해결하기 위해 직접 한 일을 적어 주세요.',
  result:'무엇이 달라졌나요? 수치나 구체적인 변화로 적어 주세요.',
};

function ExperienceForm({item, change, busy, error, onReload, onSave, onCancel, onDelete}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleInput = useRef(null);
  useEffect(() => {
    // 재조회 버튼이 사라지거나 저장 중 비활성화되면 키보드 초점을 입력창 안으로 돌린다.
    const input = titleInput.current;
    if (!busy && input && !input.closest('[role=dialog]').contains(document.activeElement)) input.focus();
  }, [busy, confirmDelete]);
  const [showDetails, setShowDetails] = useState(() => Boolean(item.organization || item.period));
  const [titleField, organizationField, periodField, ...detailFields] = experienceFields(item.category);
  const text = ([key,,maxLength]) => ({
    value:item[key] ?? '', maxLength, onChange:event => change({...item, [key]:event.target.value}),
  });
  const title = item.version ? '경험 수정' : '경험 추가';
  return <Modal title={title} className="context-editor" onClose={() => {if (!busy) onCancel();}} showClose={!busy}>
    <form onSubmit={event => {event.preventDefault(); if (!confirmDelete && item.title.trim()) onSave();}}>
      <fieldset disabled={busy}>
        <div className="context-identity">
          <Field label="제목"><input ref={titleInput} {...text(titleField)} required placeholder="어떤 경험을 기록할까요?"/></Field>
          <Field label="분류"><select value={item.category} onChange={event =>
            change(changeExperienceCategory(item, event.target.value, message => window.confirm(message)))}>
            {experienceCategories.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        </div>
        {detailFields.map(field => <div className="field" key={field[0]}>
          <label htmlFor={'experience-'+field[0]}>{field[1]}</label>
          {starHints[field[0]] && <small id={'hint-'+field[0]}>{starHints[field[0]]}</small>}
          <textarea {...text(field)} id={'experience-'+field[0]} aria-describedby={starHints[field[0]] ? 'hint-'+field[0] : undefined}
            rows={field[0] === 'content' || field[0] === 'action' ? 5 : 3}/>
        </div>)}
        <div className="context-meta">
          <button type="button" className="context-meta-toggle" aria-expanded={showDetails} aria-controls="context-extra-fields"
            onClick={() => setShowDetails(!showDetails)}><span>기관 · 기간</span><small>선택 입력</small>
            <ChevronDown size={16} aria-hidden="true"/></button>
          {showDetails && <div id="context-extra-fields">
            <Field label="기관"><input {...text(organizationField)}/></Field>
            <Field label="기간"><input {...text(periodField)}/></Field>
          </div>}
        </div>
        {error && <div><Notice type="error">{serverErrorMessage(error)}</Notice>
          {serverErrorKind(error) === 'conflict' && <button type="button" className="button" onClick={onReload}>최신 내용 불러오기</button>}</div>}
      </fieldset>
      <footer className="context-editor-actions">
        {confirmDelete ? <><strong>이 경험을 삭제할까요?</strong>
          <button type="button" className="button" disabled={busy} onClick={() => setConfirmDelete(false)}>취소</button>
          <button type="button" className="button danger" disabled={busy} onClick={() => {setConfirmDelete(false); onDelete();}}>삭제</button></> : <>
          {item.version > 0 && <IconButton label="경험 삭제" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={17}/></IconButton>}
          <button type="button" className="button" disabled={busy} onClick={onCancel}>취소</button>
          <button className="button primary" disabled={busy || !item.title?.trim()}>저장</button></>}
      </footer>
    </form>
  </Modal>;
}

function ExperienceGroup({group, overview, onBrowse, onEdit, savedId}) {
  const Icon = icons[group.category];
  const rows = overview ? group.items.slice(0,previewCount) : group.items;
  return <section className={'context-collection category-'+group.category}>
    <header><span className="context-symbol"><Icon size={19} aria-hidden="true"/></span>
      <h2>{group.label}</h2><span className="context-count">{group.items.length}개</span>
      {overview && group.items.length > previewCount && <button className="context-more" onClick={() => onBrowse(group.category)}
        aria-label={group.label+' '+group.items.length+'개 전체 보기'}>전체 보기<ChevronRight size={14}/></button>}
    </header>
    <ul>{rows.map(item => {
      const meta = [item.organization, item.period].filter(Boolean).join(' · ');
      return <li key={item.clientId}><button className={'context-row'+(savedId === item.clientId ? ' saved' : '')}
        data-context-id={item.clientId} onClick={() => onEdit(item)}>
        <span><strong>{item.title}</strong>
          {(item.result || item.action || item.content) && <span className="context-summary">{item.result || item.action || item.content}</span>}
          {!overview && meta && <small>{meta}</small>}</span><ChevronRight size={15} aria-hidden="true"/>
      </button></li>;
    })}</ul>
  </section>;
}

export default function Experiences({experiences, inbox, importing, organizing, navigate, importedCount, hasApplications, onDismiss}) {
  const {query, save, remove, importItems} = experiences;
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [savedId, setSavedId] = useState(null);
  const library = useRef(null);
  const chatEntry = useRef(null);
  function closeChat() {
    navigate('/experiences');
    requestAnimationFrame(() => chatEntry.current?.focus());
  }
  const organizeButton = <button ref={chatEntry} type="button" className="button" aria-expanded={!!organizing}
    aria-controls="experience-chat" onClick={() => organizing ? closeChat() : navigate('/experiences?chat=1')}>
    <MessagesSquare size={16} aria-hidden="true"/>AI와 정리하기</button>;
  const items = query.data ?? [];
  const groups = groupExperiences(items);
  const overview = !category && !search.trim();
  const visible = filterExperiences(items, category, search);
  const visibleGroups = groupExperiences(visible);
  const openImport = () => navigate('/experiences?import=1');
  const closeImport = () => navigate('/experiences');
  useEffect(() => {
    if (savedId) library.current?.querySelector('[data-context-id="'+CSS.escape(savedId)+'"]')?.focus({preventScroll:false});
  }, [savedId]);
  function edit(item) {setEditing(item); setError(null); setMessage(''); setSavedId(null);}
  function add() {edit({clientId:'exp-' + crypto.randomUUID(), category:category || 'experience', title:'', version:0});}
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
        if (!filterExperiences([saved], '', search).length) setSearch('');
        setSavedId(saved.clientId);
      }
      setEditing(null); setMessage(deleting ? '경험을 삭제했어요.' : '경험을 저장했어요.');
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
  return <div className={'career-content context-page'+(organizing ? ' organizing' : '')} ref={library}>
    <header className="context-header"><div><h1>내 경험</h1>
      {query.data && <p>총 <b>{items.length}</b>개 항목 <span>·</span> {groups.length}개 분류</p>}</div>
      <div className="context-actions">
        <ResumeManager/>
        {items.length > 0 && <>{organizeButton}
        <button className="button" onClick={openImport}><Download size={16}/>가져오기</button>
        <button className="button primary" onClick={add}><Plus size={16}/>경험 추가</button></>}
      </div>
    </header>
    <div className="experience-workspace"><div className="experience-library">
      {importedCount > 0 && <div className="experience-receipt" role="status">
        <CircleCheck size={17}/><span>내 경험에 {importedCount}개를 저장했어요.</span>
        <a href={hasApplications?'/applications':'/posting'}>{hasApplications?'지원 현황 보기':'공고 등록하기'}<ChevronRight size={15}/></a>
        <IconButton label="저장 알림 닫기" onClick={onDismiss}><X size={16}/></IconButton>
      </div>}
      {inbox && query.data && <ExperienceInbox inbox={inbox} existing={items} onSaved={count => {
        setCategory(''); setSearch(''); setMessage(count + '개를 저장했어요.');
      }}/>}
      {message && <Toast key={message} onClose={()=>setMessage('')}><span>{message}</span></Toast>}
      {!query.data && <ServerState query={query} onRetry={() => query.refetch()}/>}
      {query.data && !items.length && <div className="context-empty"><div className="experience-art" aria-hidden="true"><Folder size={38}/><Plus size={19}/></div>
        <h2>첫 경험을 기록해 보세요.</h2>
        <p>쓰던 AI를 연결하거나 답변을 붙여넣어 경험을 가져올 수 있어요.</p>
        <div className="context-actions">{organizeButton}<button className="button primary" onClick={openImport}>가져오기</button>
        <button className="button" onClick={add}>직접 추가</button></div></div>}
      {!!items.length && <>
        <div className="context-toolbar">
          <label className="context-search"><Search size={17}/><input type="search" aria-label="경험 검색" placeholder="제목, 내용, 기관 검색"
            value={search} onChange={event => setSearch(event.target.value)}/></label>
          <label className="context-filter"><SlidersHorizontal size={16}/><select aria-label="경험 분류" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">전체 분류</option>
            {groups.map(group => <option key={group.category} value={group.category}>{group.label} ({group.items.length})</option>)}
          </select><ChevronDown size={15}/></label>
        </div>
        {!overview && <div className="context-results"><span>{search.trim() ? '검색 결과' : experienceCategories.find(([key]) => key === category)?.[1]} <b>{visible.length}</b>개</span>
          <button type="button" onClick={() => {setCategory(''); setSearch('');}}>전체 경험 보기<X size={13}/></button></div>}
        <div className={'context-collections'+(overview ? ' overview' : '')}>
          {visibleGroups.map(group => <ExperienceGroup key={group.category} group={group} overview={overview} onBrowse={setCategory} onEdit={edit} savedId={savedId}/>)}
        </div>
        {!visible.length && <p className="context-no-results">조건에 맞는 경험이 없어요.</p>}
      </>}
    </div>
    {organizing && <ExperienceChat experienceQuery={query} onClose={closeChat}/>}
    </div>
    {editing && <ExperienceForm item={editing} busy={busy} error={error} change={setEditing}
      onReload={reload} onSave={() => submit(false)} onCancel={() => setEditing(null)} onDelete={() => submit(true)}/>}
    {importing && query.data && <Suspense fallback={null}>
      <ContextImport existing={items} importItems={importItems} onClose={closeImport}
        onSaved={({created,skipped}) => {setCategory(''); setSearch(''); setMessage(created+'개를 저장했어요'+(skipped ? ' (이미 있던 '+skipped+'개 제외)' : '')+'.'); closeImport();}}/>
    </Suspense>}
  </div>;
}
