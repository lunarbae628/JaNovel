import React, {useLayoutEffect, useRef, useState} from 'react';
import {ArrowRight, Check, Pencil, Plus, X} from 'lucide-react';
import {IconButton, Modal, Notice} from './UI.jsx';
import {saveTemplateQuestions, templateQuestionChanges} from '../essay-template.js';
import {uid} from '../model.js';

const suggestions = [
  ['지원 동기', '이 회사와 직무에 지원한 이유를 알려 주세요.'],
  ['직무 역량', '지원한 직무에 필요한 역량을 어떻게 키웠는지 설명해 주세요.'],
  ['협업 경험', '다른 사람과 힘을 합쳐 문제를 해결한 경험을 들려주세요.'],
  ['입사 후 포부', '입사 후 이루고 싶은 목표와 이를 위한 계획을 알려 주세요.'],
];

const blank = () => ({key:uid('template-prompt'), prompt:'', limit:''});

function fieldsFor(questions) {
  const fields = questions.map(question => ({
    key:String(question.id), prompt:question.prompt, limit:question.limit ?? '', collapsed:true,
  }));
  if (fields.length < 30) fields.push(blank());
  return fields;
}

export default function EssayTemplateQuestions({view, api, reload, onClose}) {
  const [base, setBase] = useState(view);
  const [fields, setFields] = useState(() => fieldsFor(view.questions));
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef(false);
  const existing = new Set(base.questions.map(question => String(question.id)));

  const form = useRef(null);
  const focusKey = useRef(null);
  const available = fields.find(field=>!existing.has(field.key) && !field.prompt.trim());

  useLayoutEffect(()=>{
    if (!focusKey.current) return;
    const target = form.current.querySelector('[data-question="'+focusKey.current+'"]');
    target?.focus();
    focusKey.current = null;
  },[fields]);

  function add(prompt = '') {
    const field = prompt && available ? available : blank();
    focusKey.current = field.key;
    if (field===available) change(field.key,{prompt});
    else {
      setFields(current=>[...current,{...field,prompt}]);
      setError('');
    }
  }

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
      onClose?.();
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

  const content = <form ref={form} className="template-form" onSubmit={submit}>
    <div className="template-sheet">
      <div className="template-items">
        {fields.map((field,index)=>{
          const label = '문항 '+(index+1);
          const number = <span className="template-number">Q{index+1}</span>;
          if (field.collapsed) return <button type="button" key={field.key} className="template-summary"
            disabled={saving} onClick={()=>{focusKey.current=field.key; change(field.key,{collapsed:false});}}>
            {number}<span>{field.prompt}</span><small>{field.limit ? field.limit+'자' : '제한 없음'}</small><Pencil size={15}/>
          </button>;
          return <div className="template-item" key={field.key}>
            <div className="template-row">
              {number}
              {!existing.has(field.key) && fields.length>1 &&
                <IconButton label={label+' 삭제'} disabled={saving} onClick={()=>{
                  setFields(current=>current.filter(item=>item.key!==field.key));
                  setError('');
                }}><X size={17}/></IconButton>}
            </div>
            <textarea rows={2} aria-label={label} data-question={field.key} placeholder="자소서 문항을 입력하세요"
              value={field.prompt} maxLength={2000} disabled={saving}
              onChange={event=>change(field.key,{prompt:event.target.value})}/>
            <label className="template-limit">
              글자 수 제한
              <span><input aria-label={label+' 글자 수 제한'} type="number" min={1} max={100000}
                inputMode="numeric" placeholder="제한 없음" value={field.limit} disabled={saving}
                onChange={event=>change(field.key,{limit:event.target.value})}/>
                {field.limit!=='' && '자'}
              </span>
            </label>
          </div>;
        })}
      </div>
      {conflict && <Notice type="error">다른 곳에서 바뀌었어요.{' '}
        <button type="button" className="text-button" disabled={saving} onClick={reloadFields}>다시 불러오기</button>
      </Notice>}
      {error && <Notice type="error">{error}</Notice>}
      <div className="template-actions">
        <button type="button" className="text-button" disabled={saving || fields.length>=30}
          onClick={()=>add()}><Plus size={17}/>문항 추가</button>
        {onClose && <button type="button" className="button" disabled={saving} onClick={onClose}>취소</button>}
        <button type="submit" className="button primary" disabled={saving || conflict}>
          {saving ? '저장 중…' : onClose ? '문항 저장' : <>작성 시작<ArrowRight size={16}/></>}
        </button>
      </div>
    </div>
    {!onClose && <aside className="template-samples">
      <h2>자주 쓰는 문항</h2>
      {suggestions.map(([label,prompt])=>{
        const added = fields.some(field=>field.prompt.trim()===prompt);
        return <button type="button" key={label} title={prompt} onClick={()=>add(prompt)}
          disabled={saving || added || (!available && fields.length>=30)}>
          {label}{added ? <Check size={17}/> : <Plus size={17}/>}
        </button>;
      })}
    </aside>}
  </form>;
  if (!onClose) return content;
  return <Modal title="공통 자소서 문항" className="template-dialog" showClose={!saving}
    onClose={()=>{if (!request.current) onClose();}}>{content}</Modal>;
}
