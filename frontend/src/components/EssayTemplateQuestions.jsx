import React, {useRef, useState} from 'react';
import {Plus, Trash2} from 'lucide-react';
import {Field, IconButton, Notice} from './UI.jsx';
import {saveTemplateQuestions, templateQuestionChanges} from '../essay-template.js';
import {uid} from '../model.js';

const blank = () => ({key: uid('template-prompt'), prompt: '', limit: ''});

function fieldsFor(questions) {
  return questions.length ? questions.map(question => ({
    key: String(question.id), prompt: question.prompt, limit: question.limit ?? '',
  })) : [blank()];
}

export default function EssayTemplateQuestions({view, api, reload, onClose}) {
  const [base, setBase] = useState(view);
  const [fields, setFields] = useState(() => fieldsFor(view.questions));
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef(false);
  const existing = new Set(base.questions.map(question => String(question.id)));

  function change(key, values) {
    setFields(current => current.map(field => field.key === key ? {...field, ...values} : field));
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (request.current || conflict) return;
    if (fields.some(field => existing.has(field.key) && !field.prompt.trim())) {
      setError('기존 작성 기록을 보관하려면 문항을 입력해 주세요.');
      return;
    }
    if (!fields.some(field => field.prompt.trim())) {
      setError('문항을 하나 이상 입력해 주세요.');
      return;
    }
    const changes = templateQuestionChanges(base.questions, fields);
    request.current = true;
    setSaving(true);
    setError('');
    try {
      await saveTemplateQuestions(api, changes, base.version);
      await reload();
      onClose();
    } catch (problem) {
      if (problem.status === 409) setConflict(true);
      else setError('문항을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      request.current = false;
      setSaving(false);
    }
  }

  async function reloadFields() {
    if (request.current) return;
    request.current = true;
    setSaving(true);
    setError('');
    try {
      const latest = await reload();
      setBase(latest);
      setFields(fieldsFor(latest.questions));
      setConflict(false);
    } catch {
      setError('공통 자소서를 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      request.current = false;
      setSaving(false);
    }
  }

  return <form onSubmit={submit}>
    {fields.map((field, index) => <div className="essay-template-fields" key={field.key}>
      <Field label={'문항 ' + (index + 1)}><textarea rows={2} value={field.prompt} maxLength={2000} disabled={saving}
        onChange={event => change(field.key, {prompt:event.target.value})}/></Field>
      <Field label="글자 수 제한 (선택)"><input type="number" min={1} max={100000} value={field.limit} disabled={saving}
        onChange={event => change(field.key, {limit:event.target.value})}/></Field>
      {!existing.has(field.key) &&
        <IconButton label={'문항 ' + (index + 1) + ' 삭제'} disabled={saving}
          onClick={() => setFields(current => current.filter(item => item.key !== field.key))}><Trash2 size={16}/></IconButton>}
    </div>)}
    <button type="button" className="text-button" disabled={saving || fields.length >= 30}
      onClick={() => setFields(current => [...current, blank()])}><Plus size={16}/>문항 추가</button>
    {conflict && <Notice type="error">다른 곳에서 바뀌었어요.{' '}
      <button type="button" className="text-button" disabled={saving} onClick={reloadFields}>다시 불러오기</button>
    </Notice>}
    {error && <Notice type="error">{error}</Notice>}
    <div className="form-actions">
      <button type="button" className="button" disabled={saving} onClick={onClose}>취소</button>
      <button type="submit" className="button primary" disabled={saving || conflict}>
        {saving ? '저장 중…' : base.questions.length ? '문항 저장' : '작성 시작'}
      </button>
    </div>
  </form>;
}
