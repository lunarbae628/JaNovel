import React, {useLayoutEffect, useRef, useState} from 'react';
import {ArrowRight, Check, Plus, X} from 'lucide-react';
import {IconButton, Notice} from './UI.jsx';
import {saveTemplateQuestions, templateQuestionChanges} from '../essay-template.js';
import {QuestionLimit} from './QuestionForm.jsx';
import {normalizeQuestionLimit, uid} from '../model.js';

const suggestions = [
  ['지원 동기', '이 회사와 직무에 지원한 이유를 알려 주세요.'],
  ['직무 역량', '지원한 직무에 필요한 역량을 어떻게 키웠는지 설명해 주세요.'],
  ['협업 경험', '다른 사람과 힘을 합쳐 문제를 해결한 경험을 들려주세요.'],
  ['입사 후 포부', '입사 후 이루고 싶은 목표와 이를 위한 계획을 알려 주세요.'],
];

const blank = () => ({key:uid('template-prompt'), prompt:'', limit:''});

export default function EssayTemplateQuestions({view, api, reload}) {
  const [version, setVersion] = useState(view.version);
  const [fields, setFields] = useState(() => [blank()]);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef(false);

  const form = useRef(null);
  const focusKey = useRef(null);
  const available = fields.find(field=>!field.prompt.trim());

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
    if (!fields.some(field => field.prompt.trim())) {
      setError('문항을 하나 이상 입력해 주세요.');
      return;
    }
    const pending = fields.filter(field => field.savedId == null && field.prompt.trim());
    const changes = templateQuestionChanges([], pending);
    request.current = true;
    setSaving(true);
    setError('');
    try {
      await saveTemplateQuestions(api, changes, version, (index, result) => {
        setVersion(result.version);
        setFields(current => current.map(field => field.key === pending[index].key
          ? {...field, savedId:result.body.id} : field));
      });
      await reload();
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
      // 첫 응답이 유실되면 성공한 ID가 없어도 다음 문항이 남아 있다. 조회 캐시를 바꾸면 폼이 닫힌다.
      const keepForm = fields.some(field => field.savedId != null) || fields.filter(field => field.prompt.trim()).length > 1;
      const latest = keepForm ? await api.get() : await reload();
      if (keepForm) {
        const known = new Set(fields.map(field => field.savedId));
        const added = latest.questions.filter(q => !known.has(q.id));
        const next = fields.map(field => {
          if (field.savedId != null) return field;
          const index = added.findIndex(q => q.prompt === field.prompt.trim() && (q.limit ?? null) === normalizeQuestionLimit(field.limit));
          return index < 0 ? field : {...field, savedId:added.splice(index,1)[0].id};
        });
        setFields(next);
      }
      setVersion(latest.version);
      setConflict(false);
    } catch {
      setError('공통 자소서를 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      request.current = false;
      setSaving(false);
    }
  }

  return <form ref={form} className="template-form" onSubmit={submit}>
    <div className="template-sheet">
      <div className="template-items">
        {fields.map((field,index)=>{
          const label = '문항 '+(index+1);
          return <div className="template-item" key={field.key}>
            <div className="template-row">
              <span className="template-number">Q{index+1}</span>
              {field.savedId != null ? <span>저장됨</span> : fields.length>1 &&
                <IconButton label={label+' 삭제'} disabled={saving} onClick={()=>{
                  setFields(current=>current.filter(item=>item.key!==field.key));
                  setError('');
                }}><X size={17}/></IconButton>}
            </div>
            <textarea rows={2} aria-label={label} data-question={field.key} placeholder="자소서 문항을 입력하세요"
              value={field.prompt} maxLength={2000} disabled={saving || field.savedId != null}
              onChange={event=>change(field.key,{prompt:event.target.value})}/>
            <QuestionLimit label={label+' 글자 수 제한'} limit={field.limit} disabled={saving || field.savedId != null}
              onChange={limit=>change(field.key,{limit})}/>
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
        <button type="submit" className="button primary" disabled={saving || conflict}>
          {saving ? '저장 중…' : <>작성 시작<ArrowRight size={16}/></>}
        </button>
      </div>
    </div>
    <aside className="template-samples">
      <h2>자주 쓰는 문항</h2>
      {suggestions.map(([label,prompt])=>{
        const added = fields.some(field=>field.prompt.trim()===prompt);
        return <button type="button" key={label} title={prompt} onClick={()=>add(prompt)}
          disabled={saving || added || (!available && fields.length>=30)}>
          {label}{added ? <Check size={17}/> : <Plus size={17}/>}
        </button>;
      })}
    </aside>
  </form>;
}
