import React, {useState} from 'react';
import {ArrowRight, Check} from 'lucide-react';
import {normalizeQuestionLimit} from '../model.js';
import {Notice} from './UI.jsx';

export function QuestionLimit({label='글자 수 제한', limit, disabled, onChange}) {
  return <label className="template-limit">글자 수 제한
    <span><input type="number" aria-label={label} inputMode="numeric" min={1} max={100000}
      placeholder="제한 없음" disabled={disabled} value={limit} onChange={event=>onChange(event.target.value)}/>
      {limit!=='' && '자'}</span>
  </label>;
}

export default function QuestionForm({field, value, onChange, onSave, onReload, onClose, saving, setSaving}) {
  const {id, prompt, limit, version} = value;
  const [original] = useState(value);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const input = {prompt:prompt.trim(), limit:normalizeQuestionLimit(limit)};
  const duplicate = value.duplicate?.prompt === input.prompt && normalizeQuestionLimit(value.duplicate?.limit) === input.limit
    ? value.duplicate : null;
  const unchanged = id != null && input.prompt === original.prompt && input.limit === normalizeQuestionLimit(original.limit);

  async function submit(event) {
    event.preventDefault();
    if (saving || conflict || duplicate || value.full || unchanged || !input.prompt) return;
    setSaving(true);
    setError('');
    try {
      const savedId = await onSave(id, input, version);
      if (field.current) onClose(savedId);
    } catch (problem) {
      if (problem.status === 409 || problem.code === 'QUESTION_NOT_FOUND') setConflict(true);
      else setError('문항을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    setSaving(true);
    try {
      const latest = await onReload();
      if (!field.current) return;
      const existing = latest.questions.findLast(item =>
        item.prompt.trim() === input.prompt && normalizeQuestionLimit(item.limit) === input.limit);
      if (id != null || (!existing && latest.questions.length >= 30)) onClose();
      else {
        onChange({...value, version:latest.questionSetVersion ?? latest.version, duplicate:existing, full:latest.questions.length >= 30});
        setConflict(false);
        setError('');
      }
    } catch {
      setError('문항을 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="question-form" onSubmit={submit} onKeyDown={event => {
    if (saving || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') onClose();
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    }
  }}>
    <label htmlFor="question-prompt">{id != null ? '문항 수정' : '새 문항'}</label>
    <textarea id="question-prompt" ref={field} autoFocus aria-label="문항 내용" placeholder="자소서 문항을 입력하세요"
      rows={3} maxLength={2000} required disabled={saving} value={prompt} onChange={event=>onChange({...value,prompt:event.target.value})}/>
    <div className="question-form-actions">
      <QuestionLimit limit={limit} disabled={saving} onChange={limit=>onChange({...value,limit})}/>
      <div>
        <button type="button" className="button" disabled={saving} onClick={()=>onClose()}>취소</button>
        <button type="submit" className="button primary" disabled={saving || conflict || !!duplicate || value.full || !input.prompt || unchanged}>
          {saving ? '저장 중…' : id != null ? <><Check size={15}/>변경 저장</> : <>추가하고 쓰기<ArrowRight size={15}/></>}
        </button>
      </div>
    </div>
    {duplicate && <Notice>같은 내용의 문항이 이미 있어요.{' '}
      <button type="button" className="text-button" onClick={()=>onClose(duplicate.id)}>기존 문항 열기</button>
      {!value.full && <button type="button" className="text-button" onClick={()=>onChange({...value,duplicate:null})}>별도 문항으로 추가</button>}
    </Notice>}
    {value.full && <Notice>문항은 30개까지 추가할 수 있어요.</Notice>}
    {conflict && <Notice type="error">다른 곳에서 문항이 바뀌었어요.{' '}
      <button type="button" className="text-button" disabled={saving} onClick={reload}>다시 불러오기</button>
    </Notice>}
    {error && <Notice type="error">{error}</Notice>}
  </form>;
}
