import React, {useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {experienceCategories, experienceFields} from '../experiences.js';
import {needsCheck, normalizedTitle} from '../experience-import.js';
import {serverErrorMessage} from '../server-errors.js';
import {Notice} from './UI.jsx';
import './experience-candidates.css';

const categoryNames = Object.fromEntries(experienceCategories);

function highlight(text) {
  return text.split(/(\d+(?:[.,]\d+)*(?:\s?(?:ms|초|건|명|%))?)/g)
    .map((part,i) => i%2 ? <mark key={i}>{part}</mark> : part);
}

export function ExperiencePreviewRow({item, checked, onChange, disabled, duplicate, compact = false}) {
  const fields = experienceFields(item.category).slice(compact ? 1 : 3).filter(([key]) => item[key]);
  const details = fields.map(([key,label]) =>
    <span className="import-detail" key={key}><b>{label}</b><span>{compact
      ? (key === 'period' ? <mark>{item[key]}</mark> : highlight(item[key])) : item[key]}</span></span>);
  if (!compact) {
    const meta = [categoryNames[item.category], item.organization, item.period].filter(Boolean).join(' · ');
    const summary = item.result || item.action || item.content;
    const identity = <span className="import-identity"><strong>{item.title}</strong>
      <small>{meta}</small>
      {summary && <span className="import-summary">{summary}</span>}
      {(duplicate || item.truncated) && <small className="import-state">
        {[duplicate && '이미 있음', item.truncated && '긴 내용 잘림'].filter(Boolean).join(' · ')}</small>}
    </span>;
    return <div className="import-choice">
      <label className="import-check"><input type="checkbox" aria-label={item.title+' 저장 선택'}
        checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)}/></label>
      {details.length ? <details><summary>{identity}<ChevronDown size={16} aria-hidden="true"/></summary>
        <div className="import-facts">{details}</div></details> : identity}
    </div>;
  }
  return <div className="experience-preview-row">
    <label className="import-row">
      <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} disabled={disabled}/>
      <span className="import-entry"><small>{categoryNames[item.category]}</small><strong>{item.title}</strong>
        {item.result && <span className="experience-candidate-result">{item.result}</span>}
        <span className="import-flags">{needsCheck(item) && <small>기간·수치 확인</small>}
          {duplicate && <small>이미 있음</small>}{item.truncated && <small>긴 내용 잘림</small>}</span>
      </span>
    </label>
    {details.length > 0 && <details><summary>상세 보기</summary>{details}</details>}
  </div>;
}

export default function ExperienceCandidates({message, existing = [], experienceQuery, onResolve}) {
  if (message.candidatesStatus === 'saved') return <p className="candidate-resolution">내 경험에 저장했어요.</p>;
  if (message.candidatesStatus === 'dismissed') return <p className="candidate-resolution">내 경험에 넣지 않았어요.</p>;
  if (message.candidatesStatus !== 'pending' || !message.experienceCandidates?.length) return null;
  if (experienceQuery && !experienceQuery.data) {
    return experienceQuery.isError ? <div role="alert" className="chat-failure"><p>내 경험을 불러오지 못했어요.</p>
      <button type="button" className="text-button" onClick={() => experienceQuery.refetch()}>다시 시도</button></div>
      : <p role="status">내 경험을 확인하고 있어요.</p>;
  }
  return <PendingCandidates message={message} existing={experienceQuery?.data ?? existing} onResolve={onResolve}/>;
}

export function candidateRows(items, existing, overrides) {
  const titles = new Set(existing.map(item => normalizedTitle(item.title)));
  return items.map(item => {
    const duplicate = titles.has(normalizedTitle(item.title));
    return {item, duplicate, checked:overrides.get(item.key) ?? !duplicate};
  });
}

function PendingCandidates({message, existing, onResolve}) {
  const [overrides, setOverrides] = useState(() => new Map());
  const rows = candidateRows(message.experienceCandidates, existing, overrides);
  const selection = rows.filter(row => row.checked).map(row => row.item.key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function resolve(keys) {
    setBusy(true); setError('');
    try {await onResolve(message.id, keys);}
    catch (cause) {setError(serverErrorMessage(cause));}
    finally {setBusy(false);}
  }
  return <section className="experience-candidates" aria-label="경험 후보">
    <strong>경험 후보</strong>
    {rows.map(({item, duplicate, checked}) => <ExperiencePreviewRow key={item.key} item={item} compact checked={checked}
      duplicate={duplicate} disabled={busy} onChange={value => setOverrides(current => new Map(current).set(item.key, value))}/>)}
    {error && <Notice type="error">{error}</Notice>}
    <div className="candidate-actions"><button type="button" className="button small" disabled={busy} onClick={() => resolve([])}>넣지 않기</button>
      <button type="button" className="button small primary" disabled={busy || !selection.length} onClick={() => resolve(selection)}>
        {busy ? '처리 중…' : selection.length+'개 저장'}</button></div>
  </section>;
}
