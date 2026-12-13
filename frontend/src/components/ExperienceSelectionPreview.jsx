import React, {useState} from 'react';
import {Check, Loader2, Search, Sparkles, X} from 'lucide-react';
import {pickerSections, relatedExperiences} from '../experience-recommend.js';
import {Modal, Notice} from './UI.jsx';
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

function DraftError({failure, onRetry, busy}) {
  if (!failure) return null;
  const tooLong = failure.code === 'CHAT_EXPERIENCE_TOO_LONG';
  return <div className="draft-error">
    <Notice type="error">{tooLong ? '고른 경험이 너무 길어 한 번에 보낼 수 없어요.' : failure.message}</Notice>
    {!tooLong && <button type="button" className="text-button" disabled={busy} onClick={onRetry}>다시 시도</button>}
  </div>;
}

function ExperiencePicker({experiences, application, question, recommended, selectedIds, onDraft, onClose, busy, failure, onRetry, onImport, importing}) {
  const [query, setQuery] = useState('');
  const [reviewedId, setReviewedId] = useState(selectedIds[0] ?? recommended[0]?.experience.id);
  const [pendingIds, setPendingIds] = useState(selectedIds);
  const [category, setCategory] = useState('');
  // 가져오기 창만 표시하되 기존 검색어와 선택은 유지한다.
  if (importing) return null;
  const reasonsById = new Map(recommended.map(({experience, reasons}) => [experience.id, reasons]));
  const sections = pickerSections(experiences, recommended, category, query);
  const visible = sections.flatMap(([,items]) => items);
  const reviewed = visible.find(item => item.id === reviewedId) ?? visible[0];
  const availableIds = pendingIds.filter(id => experiences.some(item => item.id === id));

  return <Modal title="경험 고르기" className="experience-picker-modal" wide onClose={onClose}>
    <div className="experience-picker-context">
      <div className="experience-picker-job">
        <strong className="experience-picker-company">{application.company}</strong>
        {application.role && <span>{application.role}</span>}
      </div>
      <p className="experience-picker-prompt">{question.prompt}</p>
    </div>
    <div className="experience-picker-layout">
      <section className="experience-picker-library" aria-label="경험 목록">
        <div className="experience-picker-search"><Search size={16} aria-hidden="true"/>
          <input type="search" aria-label="경험 검색" placeholder="경험 제목, 키워드 검색"
            value={query} onChange={event => setQuery(event.target.value)}/>
        </div>
        <div className="experience-picker-filter"><select aria-label="경험 분류" value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">전체 분류 ({experiences.length})</option>
          {groupExperiences(experiences).map(group => <option key={group.category} value={group.category}>{group.label} ({group.items.length})</option>)}
        </select>
          {onImport && <button type="button" className="text-button" onClick={onImport} disabled={busy}>경험 가져오기</button>}
        </div>
        <div className="experience-picker-list">
          {sections.length ? sections.map(([label, items]) => <div key={label} className="experience-picker-section">
            <p className="experience-picker-list-label">{label} <span>{items.length}</span></p>
            {items.map(item => {
              const selected = pendingIds.includes(item.id);
              return <button key={item.id} type="button" data-experience={item.id} aria-pressed={selected} disabled={busy}
                className={'experience-picker-row' + (reviewed?.id === item.id ? ' reviewed' : '')}
                onFocus={() => setReviewedId(item.id)}
                onClick={() => {setReviewedId(item.id); setPendingIds(current => toggleExperience(current, item.id));}}>
                <span className="experience-check" aria-hidden="true">{selected && <Check size={12}/>}</span>
                <strong>{item.title}</strong>
                <small>{summaryOf(item)}</small>
                <Reasons reasons={reasonsById.get(item.id)}/>
              </button>;
            })}
          </div>) : <p className="experience-picker-empty">검색 조건에 맞는 경험이 없어요.</p>}
        </div>
      </section>
      <section className="experience-picker-detail" aria-label="경험 상세" aria-live="polite">
        {reviewed ? <>
          <h3>{reviewed.title}</h3>
          <dl className="experience-facts">{experienceFields(reviewed.category).slice(1).filter(([key]) => reviewed[key]).map(([key,label]) =>
            <div key={key}><dt>{label}</dt><dd>{reviewed[key]}</dd></div>)}</dl>
        </> : <p className="experience-picker-empty">표시할 경험이 없어요.</p>}
      </section>
    </div>
    <DraftError failure={failure} onRetry={onRetry} busy={busy}/>
    <footer className="experience-picker-footer">
      <span aria-live="polite">선택 <strong>{availableIds.length}</strong>개</span>
      <div>
        <button type="button" className="button" onClick={onClose}>취소</button>
        <button type="button" className="button primary" disabled={busy || !availableIds.length}
          onClick={() => onDraft(availableIds)}><Sparkles size={14} aria-hidden="true"/>{draftLabel(availableIds.length)}</button>
      </div>
    </footer>
  </Modal>;
}

// 본문을 쓰기 시작한 뒤 경험으로 다시 초안을 받을 때 여는 창.
export function ExperienceDraftDialog({contextQuery, importing, onImport, application, question, onDraft, onClose, busy, failure, onRetry}) {
  const experiences = library(contextQuery);
  if (!experiences.length || contextQuery.isError) return importing ? null : <Modal title="경험 고르기" onClose={onClose}>
    <LibraryState query={contextQuery} onImport={onImport} onWrite={onClose}/></Modal>;
  const recommended = relatedExperiences(experiences, application, question);
  return <ExperiencePicker importing={importing} onImport={onImport} experiences={experiences} application={application} question={question} recommended={recommended} selectedIds={failure?.request.experienceIds ?? []}
    busy={busy} failure={failure} onRetry={onRetry} onDraft={onDraft} onClose={onClose}/>;
}

// 본문이 빈 문항에서 본문 자리에 보여 준다. 공고·문항에 맞는 경험을 고르면 바로 초안을 요청한다.
export default function DraftStarter({contextQuery, onImport, application, question, busy, drafting, failure, onRetry, onDraft, onWrite}) {
  const [open, setOpen] = useState(false);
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
    <DraftError failure={failure} onRetry={onRetry} busy={busy}/>
    <div className="draft-starter-actions">
      <button type="button" className="text-button" disabled={busy} onClick={() => setOpen(true)}>
        <Search size={14} aria-hidden="true"/>전체 경험에서 고르기</button>
      <span/>
      <button type="button" className="text-button draft-starter-write" onClick={onWrite}>직접 쓰기</button>
      <button type="button" className="button primary" disabled={busy || !selectedIds.length} onClick={() => onDraft(selectedIds)}>
        {drafting ? <><Loader2 size={14} className="draft-starter-spin" aria-hidden="true"/>초안을 쓰고 있어요</>
          : <><Sparkles size={14} aria-hidden="true"/>{draftLabel(selectedIds.length)}</>}
      </button>
    </div>
    {open && <ExperiencePicker experiences={experiences} application={application} question={question} recommended={recommended} selectedIds={selectedIds} busy={busy}
      onDraft={ids => {setSelectedIds(ids); setOpen(false); onDraft(ids);}} onClose={() => setOpen(false)}/>}
  </section>;
}
