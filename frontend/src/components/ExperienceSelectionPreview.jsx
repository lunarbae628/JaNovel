import React, {useEffect, useRef, useState} from 'react';
import {Check, ChevronDown, ChevronRight, Download, Loader2, Plus, Search, X} from 'lucide-react';
import {pickerSections, relatedExperiences} from '../experience-recommend.js';
import {draftExperiences, draftExperienceIds, sameIds} from '../experience-plan.js';
import {Modal, Notice} from './UI.jsx';
import {ChatPending} from './ChatComposer.jsx';
import {asExperience, experienceFields, groupExperiences} from '../experiences.js';
import {serverErrorMessage} from '../server-errors.js';
import './experience-selection-preview.css';

function library(query) {
  return (query.data ?? []).map(item => ({...item, ...asExperience(item)}));
}

function LibraryState({query, onWrite, onImport}) {
  const empty = !query.isPending && !query.isError;
  return <div className="draft-starter">
    {query.isPending && <Notice>경험을 불러오는 중이에요.</Notice>}
    {query.isError && <Notice type="error">{serverErrorMessage(query.error)}</Notice>}
    {empty && <h3>이 문항에 쓸 경험을 가져와 볼까요?</h3>}
    <div className="context-actions">
      {query.isError && <button className="button" onClick={() => query.refetch()}>다시 불러오기</button>}
      {empty && <button type="button" className="button primary" onClick={onImport}>경험 가져오기</button>}
      <button className="button" onClick={onWrite}>직접 쓰기</button>
    </div>
  </div>;
}

function toggleExperience(ids, id) {
  return ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id];
}
// 카드에 보이는 한 줄 요약. 정리된 결과가 있으면 결과를, 없으면 원문을 쓴다.
const summaryOf = item => item.result || (item.action || item.content)?.split('\n')[0] || '';
const draftLabel = count => count ? '경험 ' + count + '개로 초안 만들기' : '초안 만들기';

function Reasons({reasons}) {
  return reasons?.length ? <span className="experience-reasons" title="공고·문항과 겹치는 말">
    일치 {reasons.map(reason => <i key={reason}>{reason}</i>)}
  </span> : null;
}

function DraftError({failure, ids, onRetry, busy}) {
  if (!failure || !sameIds(failure.request.experienceIds, ids)) return null;
  const tooLong = failure.code === 'CHAT_EXPERIENCE_TOO_LONG';
  return <div className="draft-error">
    <Notice type="error">{tooLong ? '고른 경험이 너무 길어 한 번에 보낼 수 없어요. 경험을 줄여 다시 시도해 주세요.' : failure.message}</Notice>
    {!tooLong && <button type="button" className="text-button" disabled={busy} onClick={onRetry}>다시 시도</button>}
  </div>;
}

function ExperienceDetail({item, reasons, inline}) {
  const facts = experienceFields(item.category).slice(3).filter(([key]) => item[key]);
  const meta = [item.organization, item.period].filter(Boolean).join(' · ');
  return <section className="experience-picker-detail" aria-label="경험 상세" aria-live="polite">
    {!inline && <h3>{item.title}</h3>}
    {meta && <p>{meta}</p>}
    <Reasons reasons={reasons}/>
    {facts.length > 0 && <dl className="experience-facts">
      {facts.map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{item[key]}</dd></div>)}
    </dl>}
  </section>;
}

function ExperiencePicker({experiences, application, question, recommended, selectedIds, recommendation, onDraft, onClose, busy, drafting, failure, onRetry, onImport, importing}) {
  const search = useRef(null);
  const [query, setQuery] = useState('');
  const [reviewedId, setReviewedId] = useState(selectedIds[0] ?? recommended[0]?.experience.id);
  const [pendingIds, setPendingIds] = useState(selectedIds);
  const [category, setCategory] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [media] = useState(() => matchMedia('(max-width: 720px)'));
  const [compact, setCompact] = useState(media.matches);
  useEffect(() => {
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  // 초안 요청 버튼이 사라져도 Esc와 탭 이동은 선택 창 안에서 처리한다.
  useEffect(() => {
    if (drafting && document.activeElement === document.body) search.current?.focus({preventScroll:true});
  }, [drafting]);
  // 가져오기 창만 표시하되 기존 검색어와 선택은 유지한다.
  if (importing) return null;
  const reasonsById = new Map(recommended.map(({experience, reasons}) => [experience.id, reasons]));
  const sections = pickerSections(experiences, recommended, category, query);
  const visible = sections.flatMap(([,items]) => items);
  const reviewed = visible.find(item => item.id === reviewedId) ?? visible[0];
  const byId = new Map(experiences.map(item => [item.id, item]));
  const selection = pendingIds.map(id => byId.get(id)).filter(Boolean);
  const toggle = id => setPendingIds(current => toggleExperience(current, id));
  function removeSelection(button, id) {
    // 사라질 버튼 대신 인접한 선택이나 검색 칸에 초점을 둔다.
    (button.nextElementSibling ?? button.previousElementSibling ?? search.current).focus();
    toggle(id);
  }

  return <Modal title="경험 고르기" className="experience-picker-modal" wide onClose={onClose}>
    {onImport && <button type="button" className="text-button picker-import" onClick={onImport} disabled={busy}>
      <Download size={15} aria-hidden="true"/>경험 가져오기
    </button>}
    <div className="experience-picker-context">
      <span>{[application.company, application.role].filter(Boolean).join(' · ')}</span>
      <p>{question.prompt}</p>
    </div>
    <div className="experience-picker-layout">
      <section className="experience-picker-library" aria-label="경험 목록">
        <div className="experience-picker-tools">
          <label><Search size={16} aria-hidden="true"/>
            <input ref={search} type="search" aria-label="경험 검색" placeholder="제목, 키워드 검색"
              value={query} onChange={event => setQuery(event.target.value)}/>
          </label>
          <label>
            <select aria-label="경험 분류" value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">전체 ({experiences.length})</option>
              {groupExperiences(experiences).map(group => <option key={group.category} value={group.category}>{group.label} ({group.items.length})</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true"/>
          </label>
        </div>
        <div className="experience-picker-list">
          {sections.map(([label, items]) => <div key={label} className="experience-picker-section">
            <p className="experience-picker-list-label">{label} <span>{items.length}</span></p>
            {items.map(item => {
              const selected = pendingIds.includes(item.id);
              const expanded = compact && expandedId === item.id;
              const active = compact ? expanded : reviewed?.id === item.id;
              const note = item.organization || item.period || summaryOf(item);
              return <div key={item.id} className={'experience-picker-item' + (active ? ' reviewed' : '')}>
                <button type="button" className="experience-picker-row" data-experience={item.id} disabled={busy}
                  aria-label={item.title} aria-description={note} aria-pressed={selected} onFocus={() => setReviewedId(item.id)}
                  onClick={() => {setReviewedId(item.id); toggle(item.id);}}>
                  <span className="experience-check" aria-hidden="true">{selected && <Check size={13} strokeWidth={3}/>}</span>
                  <strong>{item.title}{recommendation?.experienceId === item.id &&
                    <span className="plan-origin">AI 추천</span>}</strong>
                  {note && <small>{note}</small>}
                </button>
                <button type="button" className="picker-preview" aria-label={item.title+' 상세 보기'}
                  aria-expanded={compact ? expanded : undefined} aria-current={!compact && active ? true : undefined}
                  onClick={() => {setReviewedId(item.id); if (compact) setExpandedId(expanded ? null : item.id);}}>
                  <ChevronRight size={17} aria-hidden="true"/>
                </button>
                {expanded && <ExperienceDetail item={item} reasons={reasonsById.get(item.id)} inline/>}
              </div>;
            })}
          </div>)}
        </div>
      </section>
      {!sections.length && <p className="experience-picker-empty" role="status">검색 조건에 맞는 경험이 없어요.</p>}
      {!compact && reviewed && <ExperienceDetail key={reviewed.id} item={reviewed} reasons={reasonsById.get(reviewed.id)}/>}
    </div>
    <DraftError ids={selection.map(item => item.id)} failure={failure} onRetry={onRetry} busy={busy}/>
    <footer className="experience-picker-footer">
      <span aria-live="polite">선택 <strong>{selection.length}</strong>개</span>
      {selection.length > 0 && <div className="picker-chips">
        {selection.map(item => <button type="button" key={item.id} disabled={busy}
          aria-label={item.title+' 빼기'} onClick={event => removeSelection(event.currentTarget, item.id)}>
          <span>{item.title}</span><X size={13} aria-hidden="true"/>
        </button>)}
      </div>}
      <div className="picker-actions">
        {drafting && <ChatPending kind="draft"/>}
        <button type="button" className="button" onClick={onClose}>{drafting?'닫기':'취소'}</button>
        {!drafting && <button type="button" className="button primary" disabled={busy || !selection.length}
          onClick={() => onDraft(selection.map(item => item.id))}>초안 만들기</button>}
      </div>
    </footer>
  </Modal>;
}

export function PlannedExperiences({row, contextQuery, onOpen, onDraft, busy, drafting, failure, onRetry}) {
  const picked = draftExperiences(row, contextQuery.data ?? []);
  const missing = picked.length < row.experienceIds.length;
  return <section className="planned-experiences" aria-label="이 문항에 배치한 경험">
    <div>
      <h2>경험</h2>
      {drafting ? <ChatPending kind="draft"/> : picked.length > 0 && !missing &&
        <button type="button" className="text-button" disabled={busy}
          onClick={() => onDraft(row.experienceIds)}>초안 만들기</button>}
    </div>
    <div>
      {picked.map(item => <button type="button" className="planned-chip" key={item.clientId} onClick={onOpen}>
        {item.title}{row.recommendation?.experienceId === item.clientId && <span className="plan-origin">AI 추천</span>}
      </button>)}
      {missing ? contextQuery.isPending ? <span>경험을 불러오는 중이에요.</span>
        : contextQuery.isError ? <button type="button" className="text-button" onClick={() => contextQuery.refetch()}>경험 다시 불러오기</button>
        : <button type="button" className="text-button" onClick={onOpen}>삭제된 경험 확인</button>
        : !picked.length && <button type="button" className="planned-chip" onClick={onOpen}><Plus size={16}/>경험 추가</button>}
    </div>
    <DraftError ids={picked.map(item => item.clientId)} failure={failure} onRetry={onRetry} busy={busy}/>
  </section>;
}

// 본문을 쓰기 시작한 뒤 경험으로 다시 초안을 받을 때 여는 창.
export function ExperienceDraftDialog({contextQuery, row, importing, onImport, application, question, onDraft, onClose, busy, drafting, failure, onRetry}) {
  const experiences = library(contextQuery);
  if (!experiences.length || contextQuery.isError) return importing ? null : <Modal title="경험 고르기" onClose={onClose}>
    <LibraryState query={contextQuery} onImport={onImport} onWrite={onClose}/></Modal>;
  const recommended = relatedExperiences(experiences, application, question);
  return <ExperiencePicker importing={importing} onImport={onImport} experiences={experiences} application={application} question={question} recommended={recommended}
    selectedIds={draftExperienceIds(row, failure)} recommendation={row?.recommendation}
    busy={busy} drafting={drafting} failure={failure} onRetry={onRetry} onDraft={onDraft} onClose={onClose}/>;
}

// 본문이 빈 문항에서 본문 자리에 보여 준다. 공고·문항에 맞는 경험을 고르면 바로 초안을 요청한다.
export default function DraftStarter({contextQuery, open, setOpen, importing, onImport, application, question, busy, drafting, failure, onRetry, onDraft, onWrite}) {
  const [selection, setSelectedIds] = useState(failure?.request.experienceIds ?? []);
  const experiences = library(contextQuery);
  const experiencesById = new Map(experiences.map(item => [item.id,item]));
  const selectedIds = selection.filter(id => experiencesById.has(id));
  if (!experiences.length || contextQuery.isError) return <LibraryState query={contextQuery} onImport={onImport} onWrite={onWrite}/>;
  const recommended = relatedExperiences(experiences, application, question);
  const recommendedIds = new Set(recommended.map(({experience}) => experience.id));
  const others = selectedIds.filter(id => !recommendedIds.has(id)).map(id => experiencesById.get(id));
  const toggle = id => setSelectedIds(current => toggleExperience(current, id));

  return <section className="draft-starter" aria-labelledby="draft-starter-title">
    <div className="draft-starter-heading">
      <h2 id="draft-starter-title">어떤 경험으로 쓸까요?</h2>
      <button type="button" className="text-button" onClick={onImport} disabled={busy}>경험 가져오기</button>
    </div>
    {recommended.length ? <div className="draft-starter-grid">{recommended.map(({experience: item, reasons}) => {
      const selected = selectedIds.includes(item.id);
      return <button key={item.id} type="button" className="draft-starter-card" data-experience={item.id}
        aria-pressed={selected} disabled={busy} onClick={() => toggle(item.id)}>
        <span className="experience-check" aria-hidden="true">{selected && <Check size={12}/>}</span>
        <strong>{item.title}</strong>
        <span className="draft-starter-summary">{summaryOf(item)}</span>
        <Reasons reasons={reasons}/>
      </button>;
    })}</div> : <p className="draft-starter-empty">현재 공고와 문항에서 추천할 경험을 찾지 못했어요.</p>}
    {!!others.length && <div className="draft-starter-others">그 밖에 고른 경험
      {others.map(item => <button key={item.id} type="button" disabled={busy} aria-label={item.title + ' 빼기'} onClick={() => toggle(item.id)}>
        {item.title}<X size={12} aria-hidden="true"/></button>)}
    </div>}
    <DraftError ids={selectedIds} failure={failure} onRetry={onRetry} busy={busy}/>
    <div className="draft-starter-actions">
      <button type="button" className="text-button" disabled={busy} onClick={() => setOpen(true)}>
        <Search size={14} aria-hidden="true"/>전체 경험에서 고르기</button>
      <span/>
      <button type="button" className="text-button draft-starter-write" onClick={onWrite}>직접 쓰기</button>
      {drafting && <ChatPending kind="draft"/>}
      <button type="button" className="button primary" disabled={busy || !selectedIds.length} onClick={() => onDraft(selectedIds)}>
        {drafting ? <><Loader2 size={14} className="draft-starter-spin" aria-hidden="true"/>초안을 쓰고 있어요</>
          : draftLabel(selectedIds.length)}
      </button>
    </div>
    {open && <ExperiencePicker importing={importing} onImport={onImport} experiences={experiences} application={application} question={question} recommended={recommended} selectedIds={selectedIds} busy={busy}
      onDraft={ids => {setSelectedIds(ids); setOpen(false); onDraft(ids);}} onClose={() => setOpen(false)}/>}
  </section>;
}
