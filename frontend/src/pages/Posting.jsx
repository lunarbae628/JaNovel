import {auth, authorizedFetch} from '../auth.js';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BriefcaseBusiness, ChevronDown, FileText, Image, Link, ListOrdered, NotebookPen, PencilLine, Plus, Trash2, Upload, X} from 'lucide-react';
import {Field, IconButton, Modal, Notice} from '../components/UI.jsx';
import {normalizeQuestionLimit, postingSections, safeUrl, uid} from '../model.js';
import {appendEssayTemplate, essayTemplateApi, importItems} from '../essay-template.js';
import {serverRequest} from '../server-api.js';
import {registrationBody, questionPayload, questionPublication, reportableQuestions} from '../posting-questions.js';
import {serverErrorMessage} from '../server-errors.js';

const defaultStages = ['서류 전형', '면접'];
const newStages = names => names.map(name => ({id: null, name}));
const pasteKey = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '') ? '⌘' : 'Ctrl';
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const suggestedSections = ['주요 업무', '지원 요건', '우대 사항'];
const importFailure = '공고 내용을 가져오지 못했어요. 직접 입력할 수 있어요.';
const sharedQuestionsPath = '/api/postings/shared-questions';
const sharedQuestionLimitHint = '공통 문항은 최대 30개, 문항당 2,000자까지 저장할 수 있어요. 글자 수 제한은 1~100,000자 범위로 입력해 주세요.';
const importMessages = {
  link:'공고 원문을 읽고 내용을 정리하고 있어요.',
  upload:'공고 이미지를 보내고 있어요.',
  queued:'이미지를 읽을 차례를 기다리고 있어요.',
  image:'이미지에서 공고 내용을 읽고 있어요.',
};

function waitBeforePolling(response, signal) {
  const retryAfter = response.headers.get('Retry-After');
  const delay = /^\d+$/.test(retryAfter ?? '')
    ? Number(retryAfter) * 1_000 : Date.parse(retryAfter) - Date.now();
  const wait = Number.isNaN(delay) ? 1_000 : Math.min(2_000, Math.max(0, delay));
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, wait);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', stop, {once:true});
  });
}

function useImagePreview(file) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : '';
    setPreview(url);
    if (url) return () => URL.revokeObjectURL(url);
  }, [file]);
  return preview;
}

function PostingSource({type, onTypeChange, url, onUrlChange, file, onFileChange, onDropImage, preview, error, importing, onPrepare, onManualEntry}) {
  const imageMode = type === 'image';
  const [dragging,setDragging] = useState(false);
  const fieldRef = useRef(null);
  const focusSource = useRef(false);
  useLayoutEffect(() => {
    if (focusSource.current) fieldRef.current?.focus();
    focusSource.current = false;
  }, [type]);

  const manual = <button type="button" className="posting-manual" disabled={importing} onClick={onManualEntry}>
    <PencilLine size={15} aria-hidden="true"/>직접 입력
  </button>;
  return <form className="posting-source-card" onSubmit={onPrepare} aria-busy={importing}>
        <div className="posting-source-modes" role="group" aria-label="공고를 가져올 방법">
          {[[false, Link, '링크'], [true, Image, '이미지']].map(([image, Icon, label]) =>
            <button type="button" key={label} aria-pressed={imageMode === image} disabled={importing} onClick={() => {
              focusSource.current = true;
              onTypeChange(image ? 'image' : 'link');
              if (imageMode === image) fieldRef.current?.focus();
            }}><Icon size={16} aria-hidden="true"/>{label}</button>)}
        </div>
        {!imageMode ? <>
          <label className="posting-source-label" htmlFor="posting-source-url">채용공고 링크</label>
          <div className="posting-link-row">
            <div className="posting-link-field">
              <Link size={18} aria-hidden="true"/>
              <input ref={fieldRef} id="posting-source-url" type="url" inputMode="url" value={url} onChange={onUrlChange}
                placeholder="공고 주소를 붙여넣으세요" required disabled={importing} aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'posting-source-error' : undefined}/>
            </div>
            <button type="submit" className="button primary posting-source-submit" disabled={importing}>
              공고 가져오기 <ArrowRight size={16} aria-hidden="true"/>
            </button>
          </div>
        </> : <>
          <label className="posting-upload" data-dragging={dragging}
            onDragOver={event=>{event.preventDefault();setDragging(true);}}
            onDragLeave={()=>setDragging(false)}
            onDrop={event=>{
              event.preventDefault();
              setDragging(false);
              const selected = event.dataTransfer.files[0];
              if (selected && !importing) onDropImage(selected);
            }}>
            <input ref={fieldRef} type="file" accept={imageTypes.join(',')} onChange={onFileChange} disabled={importing}
              aria-describedby={error ? 'posting-source-error' : undefined}/>
            <Upload size={20} aria-hidden="true"/>
            <span>{file ? '이미지 바꾸기' : '공고 이미지 선택'}</span>
            <small>{file ? file.name : <>여기에 끌어 놓거나 <kbd>{pasteKey}</kbd><kbd>V</kbd>로 붙여넣기</>}</small>
            {!file && <small>JPG, PNG, WEBP · 최대 10MB</small>}
          </label>
          {preview && <img className="posting-source-thumbnail" src={preview} alt="선택한 공고 이미지"/>}
          <div className="posting-image-actions">
            <button type="submit" className="button primary posting-source-submit" disabled={importing || !file}>
              공고 가져오기 <ArrowRight size={16} aria-hidden="true"/>
            </button>
          </div>
        </>}
        {error && <div id="posting-source-error"><Notice type="error">{error}</Notice></div>}
        <div className="posting-source-alternatives">공고를 가져오기 어렵다면 {manual}</div>
      </form>;

}

function PostingImportWaiting({phase, onManualEntry}) {
  const [elapsed, setElapsed] = useState(0);
  const [processingTime, setProcessingTime] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (phase === 'queued' || phase === 'upload') return;
    const start = performance.now();
    const timer = setInterval(() => setProcessingTime((performance.now() - start) / 1000), 300);
    return () => clearInterval(timer);
  }, [phase]);

  const percent = Math.min(94, Math.round(100 * (1 - Math.exp(-processingTime / 6))));

  return <>
    <div className="posting-import-progress" data-phase={phase}>
      <div className="posting-import-visual" aria-hidden="true">
        <span className="posting-import-document"><FileText size={39} strokeWidth={1.35}/></span>
      </div>
      <div className="posting-import-meter">
        <p role="status">{importMessages[phase]}</p>
        <div className="posting-import-metrics" aria-hidden="true">
          <span>예상 진행률 <strong>{percent}%</strong></span>
          <span>경과 {elapsed}초</span>
        </div>
        <div className="posting-import-track" role="progressbar" aria-label="공고 가져오기 예상 진행률"
          aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{transform:`scaleX(${percent / 100})`}}/>
        </div>
      </div>
    </div>
    <div className="posting-import-actions">
      <button type="button" className="button" onClick={onManualEntry}>
        직접 입력하기 <ArrowRight size={16} aria-hidden="true"/>
      </button>
    </div>
  </>;
}

function StageFields({stages, onChange}) {
  function move(index, offset) {
    const next = [...stages];
    const other = index + offset;
    [next[index], next[other]] = [next[other], next[index]];
    onChange(next);
  }
  return <div className="stage-fields">
    {stages.map((stage, index) => <div key={stage.id ?? 'new-' + index}>
      <input aria-label={'채용 단계 ' + (index + 1)} value={stage.name} maxLength={50}
        onChange={event => onChange(stages.map((row, position) => position === index
          ? {...row, name: event.target.value} : row))}/>
      <IconButton label={'단계 ' + (index + 1) + ' 위로'} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15}/></IconButton>
      <IconButton label={'단계 ' + (index + 1) + ' 아래로'} disabled={index === stages.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15}/></IconButton>
      <IconButton label={'단계 ' + (index + 1) + ' 삭제'} onClick={() => onChange(stages.filter((_, position) => position !== index))}><Trash2 size={15}/></IconButton>
    </div>)}
    <button type="button" className="text-button" onClick={() => onChange([...stages, {id: null, name: ''}])}><Plus size={15}/>단계 추가</button>
  </div>;
}

function PostingSectionFields({sections, onChange}) {
  const list = useRef(null);
  const added = useRef('');
  useLayoutEffect(() => {
    if (added.current) {
      list.current?.querySelector('[data-section-id="' + added.current + '"]')?.querySelector('input:placeholder-shown, textarea')?.focus();
      added.current = '';
    }
  }, [sections]);

  function add(title) {
    const id = uid('section');
    added.current = id;
    onChange([...sections, {id, title, body:''}]);
  }

  function update(id, field, value) {
    onChange(sections.map(section => section.id === id ? {...section, [field]: value} : section));
  }

  function move(index, offset) {
    const next = [...sections];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  }

  const missing = suggestedSections.filter(title => !sections.some(section => section.title.trim() === title));
  return <section className="posting-review-group" aria-labelledby="posting-sections-title">
    <div className="posting-group-heading">
      <h3 id="posting-sections-title">공고 내용</h3>
      <button type="button" className="text-button" onClick={() => add('')}><Plus size={16}/>항목 추가</button>
    </div>
    {missing.length > 0 && <div className="posting-section-suggestions" aria-label="추천 공고 항목">
      {missing.map(title => <button type="button" className="button small" key={title} onClick={() => add(title)}>
        <Plus size={13} aria-hidden="true"/>{title}
      </button>)}
    </div>}
    <div className="posting-section-list" ref={list}>
      {sections.map((section, index) => <div className="posting-section" key={section.id} data-section-id={section.id}>
        <div className="posting-section-heading">
          <input aria-label={'항목 ' + (index + 1) + ' 제목'} placeholder="항목 이름" required maxLength={100}
            value={section.title} onChange={event => update(section.id, 'title', event.target.value)}/>
          <div className="posting-section-actions">
            <IconButton label={'항목 ' + (index + 1) + ' 위로'} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15}/></IconButton>
            <IconButton label={'항목 ' + (index + 1) + ' 아래로'} disabled={index === sections.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15}/></IconButton>
            <IconButton label={'항목 ' + (index + 1) + ' 삭제'} onClick={() => onChange(sections.filter(item => item.id !== section.id))}><Trash2 size={15}/></IconButton>
          </div>
        </div>
        <textarea aria-label={'항목 ' + (index + 1) + ' 내용'} placeholder="공고 내용을 입력하세요." rows={Math.min(8, Math.max(2, section.body.split('\n').length))}
          value={section.body} onChange={event => update(section.id, 'body', event.target.value)}/>
      </div>)}
    </div>
  </section>;
}

function postingDraft(existing) {
  return {
    company: existing?.company || '',
    role: existing?.role || '',
    deadlineKind: existing ? existing.serverDeadline?.kind ?? 'unknown' : 'fixed',
    deadline: existing?.deadline || '',
    deadlineTime: existing?.deadlineTime || '',
    stages: existing ? existing.stages.map((name, index) => ({id: existing.stageIds[index], name})) : newStages(defaultStages),
    questions: existing?.questions.length ? existing.questions.map(({id, prompt, limit}) => ({id, prompt, limit}))
      : [{prompt:'', limit:null}],
    sections: existing ? postingSections(existing) : [],
  };
}

function positionFields(posting, position) {
  const questions = [...posting.questions, ...(position?.questions ?? [])].filter(question => question.prompt?.trim());
  const schedule = position?.deadline || position?.deadlineKind ? position : posting;
  return {
    role: position?.role ?? posting.role,
    deadlineKind: schedule.deadlineKind || 'fixed',
    deadline: schedule.deadline,
    deadlineTime: schedule.deadlineTime,
    sections: [...posting.sections, ...(position?.sections ?? [])].map(section => ({...section, id:uid('section')})),
    stages: newStages(position?.stages.length ? position.stages : posting.stages),
    questions: questions.length ? questions : [{prompt:'', limit:null}],
  };
}

function sendSharedQuestions(path, body, signal = AbortSignal.timeout(2_000)) {
  return authorizedFetch(sharedQuestionsPath + path, {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body),
    signal,
  });
}

// 자동으로 채운 문항을 입력칸에서 고친 뒤 제보한다. 서버는 고친 세트에 내 표를 옮기고 보여 준 세트에 다름을 남긴다.
function SharedQuestionReport({version, scopeKey, questions, onReported}) {
  const [status, setStatus] = useState('');
  const corrected = reportableQuestions(version, questions);
  const sending = status === 'sending';

  async function report() {
    if (!corrected) return;
    setStatus('sending');
    try {
      const response = await sendSharedQuestions('/reports', {...JSON.parse(scopeKey), setId:version.id, questions:corrected});
      if (!response.ok) throw new Error('REPORT_FAILED');
      setStatus('');
      onReported(scopeKey);
    } catch {
      setStatus('failed');
    }
  }

  return <div className="posting-shared-questions">
    <div className="posting-shared-heading">
      <p>실제 문항과 다를 수 있어요. 고친 뒤 제보하기를 눌러 주세요.</p>
      <button type="button" className="text-button" disabled={!corrected || sending} onClick={report}>
        {sending ? '보내는 중…' : '제보하기'}
      </button>
    </div>
    {status === 'failed' && <Notice type="error">제보를 보내지 못했어요. 다시 시도해 주세요.</Notice>}
  </div>;
}

const reviewLinks = [
  ['basics','기본 정보',BriefcaseBusiness],
  ['sections','공고 내용',FileText],
  ['stages','채용 절차',ListOrdered],
  ['questions','자소서 문항',NotebookPen],
];

function OptionalGroup({id, title, compact, action, children}) {
  const heading = 'posting-' + id + '-title';
  const [foldable] = useState(()=>compact && globalThis.matchMedia?.('(max-width:560px)').matches);
  const content = <>
    <div className={'posting-group-heading'+(id==='questions'?' posting-questions-heading':'')}>
      {!foldable && <h3 id={heading}>{title}</h3>}
      {action}
    </div>
    {children}
  </>;
  return <section className="posting-review-group" aria-labelledby={heading}>
    {foldable ? <details className="posting-optional">
      <summary id={heading}>{title}<ChevronDown size={18}/></summary>
      {content}
    </details> : content}
  </section>;
}

function ReviewNav({scrollRef}) {
  const [active,setActive] = useState('basics');
  useEffect(()=>{
    const scroller = scrollRef.current;
    const track = ()=>{
      const sections = [...scroller.querySelectorAll('.posting-review-group')];
      const top = scroller.getBoundingClientRect().top;
      const focused = sections.findIndex(section=>section.contains(document.activeElement));
      if (focused>=0) {
        const bounds = document.activeElement.getBoundingClientRect();
        if (bounds.top>=top && bounds.bottom<=top+scroller.clientHeight) {
          setActive(reviewLinks[focused][0]);
          return;
        }
      }
      const atEnd = scroller.scrollTop>0 && scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-1;
      const index = atEnd ? sections.length-1 : sections.findLastIndex(section=>section.getBoundingClientRect().top<=top+45);
      setActive(reviewLinks[Math.max(0,index)][0]);
    };
    scroller.addEventListener('scroll',track);
    scroller.addEventListener('focusin',track);
    return ()=>{
      scroller.removeEventListener('scroll',track);
      scroller.removeEventListener('focusin',track);
    };
  },[scrollRef]);

  function jump(id) {
    const heading = scrollRef.current.querySelector('#posting-'+id+'-title');
    const details = heading.closest('details');
    if (details) details.open = true;
    heading.closest('section').scrollIntoView({block:'start'});
    if (!details) heading.tabIndex = -1;
    heading.focus({preventScroll:true});
    setActive(id);
  }
  return <nav className="posting-review-nav" aria-label="공고 항목 이동">
    {reviewLinks.map(([id,label,Icon])=>
      <button type="button" key={id} aria-current={active===id?'location':undefined} onClick={()=>jump(id)}>
        <Icon size={16} aria-hidden="true"/>{label}
      </button>)}
  </nav>;
}

export default function Posting({first, onRegistered, navigate, existing, profile, register, savePosting, reloadPosting, group, onClose, onSaved}) {
  const [type, setType] = useState('link');
  const editingBase = useRef(existing);
  const editedFields = useRef(new Set());
  const editAll = existing && !group;
  const formRef = useRef(null);
  const reviewScroll = useRef(null);
  useLayoutEffect(() => {
    if (group) (formRef.current?.querySelector('input, textarea') ?? formRef.current?.querySelector('button'))?.focus();
  }, [group]);
  const [conflict, setConflict] = useState(false);
  const [review, setReview] = useState(Boolean(existing));
  const [url, setUrl] = useState(existing?.url || '');
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const importing = Boolean(importProgress);
  const [importNotice, setImportNotice] = useState('');
  const [reusedPosting, setReusedPosting] = useState(false);
  const [sourceText, setSourceText] = useState(existing?.sourceText || '');
  const [data, setData] = useState(() => postingDraft(existing));
  const [importedPosting, setImportedPosting] = useState(null);
  const [positionSelection, setPositionSelection] = useState('');
  const [questionLookup, setQuestionLookup] = useState(null);
  const [manualQuestionKey, setManualQuestionKey] = useState(null);
  const [sharedEdits, setSharedEdits] = useState(null);
  const [reportedKey, setReportedKey] = useState('');
  const [templateStatus, setTemplateStatus] = useState('');
  const templateRequest = useRef(null);
  const questionList = useRef(null);
  const focusAddedQuestion = useRef(false);
  const positions = importedPosting?.positions ?? [];
  const needsPosition = positions.length > 1 && !positionSelection;
  const selectedPosition = positions.length === 1 ? positions[0] : positions[Number(positionSelection)];
  const hasImportedQuestions = [...(importedPosting?.questions ?? []), ...(selectedPosition?.questions ?? [])]
    .some(question => question.prompt?.trim());
  const referenceLink = safeUrl(url.trim());
  const role = data.role.trim();
  const show = section => !group || group === section;
  const questionKey = !editAll && show('questions') && !existing?.questions.length && review && !needsPosition && !hasImportedQuestions && referenceLink && role
    ? JSON.stringify({url:referenceLink, role}) : '';
  const lookup = questionKey && questionLookup?.key === questionKey ? questionLookup : null;
  const sharedVersion = manualQuestionKey === null ? lookup?.version : null;
  const displayedQuestions = !sharedVersion ? data.questions
    : sharedEdits?.id === sharedVersion.id ? sharedEdits.questions : sharedVersion.questions;
  const sharedQuestions = questionPayload(displayedQuestions);
  const latestQuestions = useRef(displayedQuestions);
  latestQuestions.current = displayedQuestions;
  const latestQuestionKey = useRef(questionKey);
  latestQuestionKey.current = questionKey;
  const publication = questionPublication(questionKey, manualQuestionKey, lookup, displayedQuestions);
  const canLoadTemplate = !existing && !displayedQuestions.some(question => question.personalTemplate) && (!questionKey || lookup);
  const preparedSource = useRef(null);
  const importedSource = useRef(null);
  const importRequest = useRef(null);
  useLayoutEffect(() => {
    if (focusAddedQuestion.current) {
      questionList.current?.querySelector('li:last-child textarea')?.focus();
      focusAddedQuestion.current = false;
    }
  }, [displayedQuestions.length]);
  useEffect(() => () => {
    const request = importRequest.current;
    importRequest.current = null;
    request?.abort();
  }, []);
  useEffect(() => {
    if (!questionKey) return;
    setManualQuestionKey(key => key === '' ? questionKey : key);
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(2_000)]);
        const response = await sendSharedQuestions('/lookup', JSON.parse(questionKey), signal);
        const version = response.status === 200 ? await response.json() : null;
        if (!request.signal.aborted) setQuestionLookup({key:questionKey, available:response.ok, version});
      } catch {
        if (!request.signal.aborted) setQuestionLookup({key:questionKey, available:false});
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [questionKey]);
  useEffect(() => {
    setTemplateStatus('');
    return () => {
      templateRequest.current?.abort();
      templateRequest.current = null;
    };
  }, [review, questionKey, profile, sharedVersion?.id]);
  const preview = useImagePreview(file);
  const change = (key, value) => {
    if (editAll) editedFields.current.add(key);
    setData(current => ({...current, [key]:value}));
  };

  async function loadEssayTemplate() {
    if (!canLoadTemplate || templateRequest.current) return;
    const request = new AbortController();
    templateRequest.current = request;
    setTemplateStatus('loading');
    try {
      const items = importItems(await essayTemplateApi(serverRequest()).get({signal:request.signal}));
      if (request.signal.aborted) return;
      if (!items.length) {
        setTemplateStatus('empty');
        return;
      }
      const next = appendEssayTemplate(displayedQuestions, items);
      if (next === displayedQuestions) {
        setTemplateStatus('already-added');
        return;
      }
      if (sharedVersion) {
        setSharedEdits({id:sharedVersion.id, questions:next});
      } else {
        setManualQuestionKey(questionKey);
        change('questions', next);
      }
      setTemplateStatus('loaded');
    } catch {
      if (!request.signal.aborted) setTemplateStatus('failed');
    } finally {
      if (templateRequest.current === request) templateRequest.current = null;
    }
  }

  // 제보 응답이 오기 전에 문항을 더 고쳤으면 그 최신 입력을 남기고, 공고나 직무가 바뀌었으면 입력칸을 건드리지 않는다.
  function applyReport(sentKey) {
    if (latestQuestionKey.current !== sentKey) return;
    setManualQuestionKey(sentKey);
    setReportedKey(sentKey);
    change('questions', latestQuestions.current.map(({prompt, limit}) => ({prompt, limit})));
  }

  function changeQuestions(questions) {
    if (templateRequest.current) {
      templateRequest.current.abort();
      templateRequest.current = null;
      setTemplateStatus('');
    }
    if (sharedVersion) {
      setSharedEdits({id:sharedVersion.id, questions});
    } else {
      setManualQuestionKey(current => data.questions.some(question => question.prompt.trim())
        ? current ?? questionKey : questionKey);
      change('questions', questions);
    }
  }

  function changeQuestion(index, field, value) {
    changeQuestions(displayedQuestions.map((question, i) => i === index ? {...question, [field]:value} : question));
  }

  function addQuestion() {
    focusAddedQuestion.current = true;
    changeQuestions([...displayedQuestions, {prompt:'', limit:null}]);
  }

  function choosePosition(event) {
    const value = event.target.value;
    const position = positions[Number(value)];
    setPositionSelection(value);
    setError('');
    setManualQuestionKey(null);
    setSharedEdits(null);
    setData(current => ({...current, ...positionFields(importedPosting, position), role:position?.role ?? ''}));
  }

  function cancelImport() {
    const request = importRequest.current;
    if (!request) return;
    importRequest.current = null;
    request.abort();
    setImportProgress('');
  }

  function updateUrl(value) {
    cancelImport();
    if (editAll) editedFields.current.add('url');
    setUrl(value);
    setError('');
    setImportNotice('');
  }

  function acceptImage(selected) {
    if (!imageTypes.includes(selected.type) || selected.size > 10 * 1024 * 1024) {
      setError('10MB 이하의 JPG, PNG, WEBP 이미지를 선택해 주세요.');
      return;
    }
    setError('');
    setFile(selected);
  }

  function selectImage(event) {
    const selected = event.currentTarget.files[0];
    event.currentTarget.value = '';
    if (selected) acceptImage(selected);
  }

  useEffect(() => {
    if (existing || review || importing) return undefined;
    const paste = event => {
      if (document.querySelector('[aria-modal="true"]') && !event.target.closest?.('.posting-source-modal')) return;
      const image = Array.from(event.clipboardData?.files || []).find(item => item.type.startsWith('image/'));
      if (!image) return;
      event.preventDefault();
      setType('image');
      acceptImage(image);
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [existing, review, importing]);

  function resetPreparedSource(source) {
    if (preparedSource.current === source) return;
    preparedSource.current = source;
    importedSource.current = null;
    setData(postingDraft());
    setImportedPosting(null);
    setPositionSelection('');
    setManualQuestionKey(null);
    setSharedEdits(null);
    setSourceText('');
    setImportNotice('');
  }

  function prepare(event) {
    event.preventDefault();
    if (importRequest.current) return;
    const input = type === 'image' ? file : safeUrl(url.trim());
    if (!input) {
      if (type === 'link' && url.trim()) setError('http 또는 https 공고 주소를 입력해 주세요.');
      return;
    }
    setError('');
    resetPreparedSource(input);
    if (importedSource.current === input) {
      setReview(true);
      return;
    }
    loadPosting(type === 'image' ? 'import-image' : 'import', input);
  }

  function startManualEntry() {
    resetPreparedSource('manual');
    setUrl(type === 'link' ? safeUrl(url.trim()) : '');
    setFile(null);
    setType('link');
    enterManually();
  }

  // refresh는 저장한 추출 결과를 건너뛰고 원문을 다시 읽게 한다.
  async function loadPosting(path, input, refresh = false) {
    if (importRequest.current || saving) return;
    const isUpload = path === 'import-image';
    const body = isUpload ? new FormData() : JSON.stringify({url:input, refresh});
    if (isUpload) body.set('image', input);

    const request = new AbortController();
    importRequest.current = request;
    const timeout = setTimeout(() => request.abort(), isUpload ? 25_000 : 30_000);
    setImportProgress(isUpload ? 'upload' : 'link');
    setImportNotice('');
    setReusedPosting(false);
    try {
      const send = auth.bindFetch();
      let response = await send('/api/postings/' + path, {
        method: 'POST',
        headers: isUpload ? undefined : {'Content-Type': 'application/json'},
        body,
        signal: request.signal,
      });
      let payload = await response.json();
      if (isUpload && response.status === 202) {
        if (payload?.status !== 'QUEUED' || typeof payload.jobId !== 'string' || !payload.jobId) {
          throw new Error('Invalid posting job');
        }
        const jobUrl = '/api/postings/import-jobs/' + encodeURIComponent(payload.jobId);
        while (response.ok && (payload?.status === 'QUEUED' || payload?.status === 'PROCESSING')) {
          if (importRequest.current !== request) return;
          setImportProgress(payload.status === 'QUEUED' ? 'queued' : 'image');
          await waitBeforePolling(response, request.signal);
          response = await send(jobUrl, {signal:request.signal, cache:'no-store'});
          payload = await response.json();
        }
      }
      if (importRequest.current !== request) return;
      if (response.ok && (!isUpload || payload?.status === 'COMPLETED')) {
        const imported = isUpload ? payload.result : payload;
        const options = imported.positions ?? [];
        const fields = positionFields(imported, options.length === 1 ? options[0] : undefined);
        setData(current => ({...current, ...fields, company:imported.company, role:options.length > 1 ? '' : fields.role}));
        setImportedPosting(imported);
        setPositionSelection('');
        importedSource.current = input;
        setReusedPosting(!isUpload && response.headers.get('X-Posting-Reused') === 'true');
        if (imported.sourceText) setSourceText(imported.sourceText);
      } else {
        const problem = response.ok && isUpload ? payload?.error : payload;
        const message = typeof problem?.message === 'string' && problem.message ? problem.message : importFailure;
        setImportNotice(response.status === 401 ? '로그인하면 쓸 수 있어요.' : message);
      }
      setReview(true);
    } catch {
      if (importRequest.current !== request) return;
      setImportNotice(request.signal.aborted ? '공고를 가져오는 시간이 초과됐어요.' : importFailure);
      setReview(true);
    } finally {
      clearTimeout(timeout);
      if (importRequest.current === request) {
        importRequest.current = null;
        setImportProgress('');
      }
    }
  }

  function closeReview() {
    if (saving) return;
    cancelImport();
    if (existing) onClose();
    else {
      setError('');
      setReview(false);
    }
  }

  function enterManually() {
    cancelImport();
    setImportNotice('');
    setReusedPosting(false);
    setError('');
    setReview(true);
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || importRequest.current || needsPosition || (editAll && conflict)) return;

    const openWriting = event.nativeEvent.submitter?.value === 'write';
    const questions = displayedQuestions.map(question => ({...question, prompt:question.prompt.trim(), limit:normalizeQuestionLimit(question.limit)}))
      .filter(question => question.prompt);
    const company = data.company.trim();
    const link = safeUrl(url.trim());
    if (!company || !role) {setError('회사와 직무를 입력해 주세요.');return;}
    if (displayedQuestions.some(question => question.id && !question.prompt.trim())) {
      setError('작성 기록을 보관하려면 기존 문항의 내용을 입력해 주세요.');
      return;
    }
    if (show('basics') && url.trim() && !link) {setError('http 또는 https 공고 주소를 입력해 주세요.');return;}
    if (show('sections') && data.sections.some(section => !section.title.trim())) {setError('공고 항목의 이름을 입력해 주세요.');return;}

    setError('');
    setSaving(true);
    try {
      const values = {
        ...data, company, role, questions, url:link, sourceText,
        deadlineTime:data.deadline ? data.deadlineTime : '',
        sections:data.sections.map(section => ({...section, title:section.title.trim(), body:section.body.trim()})),
        stages:data.stages.map(stage => ({...stage, name:stage.name.trim()})).filter(stage => stage.name),
      };
      let nextPath;
      let newApplication;
      if (existing) {
        // 통합 수정에서는 열어 본 다른 항목을 정규화하거나 덮어쓰지 않는다.
        const keys = editAll ? [...editedFields.current] : group === 'basics'
          ? ['company', 'role', 'url', 'deadlineKind', 'deadline', 'deadlineTime']
          : [group];
        const changes = Object.fromEntries(keys.map(key => [key, values[key]]));
        await savePosting(editingBase.current, changes, {
          onRefresh: latest => { editingBase.current = latest; },
          onStages: stages => setData(current => ({...current, stages})),
          onAdded: (row, id) => {
            questions[row] = {...questions[row], id};
            setManualQuestionKey(questionKey);
            setData(current => ({...current, questions: [...questions]}));
          },
        });
      } else {
        const {created, imageFailed} = await register(registrationBody(values), type === 'image' ? file : null);
        newApplication = created;
        nextPath = imageFailed ? '/application/' + created.id + '?image=failed'
          : openWriting && created.questions.length ? '/write/' + created.id : null;
      }
      if (publication === 'shareable' && sharedQuestions.length) {
        await sendSharedQuestions('', {...JSON.parse(questionKey), questions:sharedQuestions})
          .catch(() => {});
      }
      if (existing) {
        if (editedFields.current.size) onSaved?.(company);
        onClose();
      } else if (nextPath) navigate(nextPath);
      else onRegistered(newApplication);
    } catch (problem) {
      setConflict(problem.status === 409);
      setError(serverErrorMessage(problem));
    } finally {
      setSaving(false);
    }
  }

  async function reloadEdit() {
    try {
      const latest = await reloadPosting(existing.id);
      editingBase.current = latest;
      editedFields.current.clear();
      setData(postingDraft(latest));
      setUrl(latest.url || '');
      setManualQuestionKey(null);
      setSharedEdits(null);
      setConflict(false);
      setError('');
    } catch (problem) {
      setError(serverErrorMessage(problem));
    }
  }

  const form = (
      <form ref={formRef} className={group ? "detail-inline-form" : "posting-review-form"} onSubmit={submit}>
        {!group && !needsPosition && <ReviewNav scrollRef={reviewScroll}/>}
        <div className="posting-review-scroll" ref={reviewScroll}>
          {importNotice && <Notice>{importNotice}</Notice>}
          {reusedPosting && <div className="posting-reused">
            <p>이전에 가져온 공고예요</p>
            <button type="button" className="text-button" disabled={saving}
              onClick={() => loadPosting('import', importedSource.current, true)}>다시 가져오기</button>
          </div>}
          {positions.length > 1 && <div className="posting-position-picker">
            <Field label="지원할 직무" hint="선택한 직무의 공고 내용이 채워져요.">
              <select value={positionSelection} onChange={choosePosition} disabled={saving} required>
                <option value="" disabled>지원할 직무를 선택하세요</option>
                {positions.map((position, index) => <option key={position.role} value={String(index)}>{position.role}</option>)}
                <option value="manual">직무 직접 입력</option>
              </select>
            </Field>
          </div>}
          {!needsPosition && <fieldset className="posting-review-fields" disabled={saving}>
            {show('basics') && <section className="posting-review-group" aria-labelledby="posting-basics-title">
              <div className="posting-group-heading"><h3 id="posting-basics-title">기본 정보</h3></div>
              <div className="posting-basics-grid">
                <Field label={<>회사 <span className="posting-required" aria-hidden="true">*</span></>}>
                  <input placeholder="회사명" value={data.company} onChange={event => change('company', event.target.value)} maxLength={100} required/>
                </Field>
                <Field label={<>직무 <span className="posting-required" aria-hidden="true">*</span></>}>
                  <input placeholder="지원하는 직무" value={data.role} onChange={event => change('role', event.target.value)} maxLength={150} required/>
                </Field>
              </div>
              <div className="posting-deadline-grid">
                <Field label="지원 마감">
                  <select value={data.deadlineKind} onChange={event => change('deadlineKind', event.target.value)}>
                    <option value="fixed">날짜 지정</option>
                    <option value="rolling">수시채용</option>
                    <option value="always_open">상시채용</option>
                    <option value="unknown">미정</option>
                    {data.deadlineKind === 'until_filled' && <option value="until_filled" disabled hidden>채용 시 마감</option>}
                  </select>
                </Field>
                {data.deadlineKind === 'fixed' && <>
                  <Field label="마감일"><input type="date" value={data.deadline} onChange={event => change('deadline', event.target.value)}/></Field>
                  <Field label="마감 시간"><input type="time" value={data.deadlineTime} onChange={event => change('deadlineTime', event.target.value)}/></Field>
                </>}
              </div>
              <Field label="지원 링크"><input type="url" value={url} onChange={event => updateUrl(event.target.value)} placeholder="https://"/></Field>
            </section>}
            {show('sections') && <PostingSectionFields sections={data.sections} onChange={value => change('sections', value)}/>}
            {show('stages') && <OptionalGroup id="stages" title="채용 절차" compact={!existing && !importedPosting}>
              <StageFields stages={data.stages} onChange={value => change('stages', value)}/>
            </OptionalGroup>}
            {show('questions') && <OptionalGroup id="questions" title="자소서 문항" compact={!existing && !importedPosting && !sharedVersion} key={sharedVersion ? 'shared' : 'manual'}
              action={canLoadTemplate && <button type="button" className="button small posting-question-template"
                disabled={templateStatus === 'loading'} onClick={loadEssayTemplate}>
                {templateStatus === 'loading' ? '불러오는 중…' : '내 공통 자소서 불러오기'}
              </button>}>
              {!sharedQuestions.length && lookup?.available === false && <p className="posting-question-hint" role="status">
                공통 문항을 불러오지 못했어요.
              </p>}
              {!sharedVersion && sharedQuestions.length > 0 && publication === 'shareable' && <p className="posting-question-hint">
                입력한 질문은 같은 공고에 재사용될 수 있어요.
              </p>}
              {publication === 'different-posting' && <p className="posting-question-hint">
                공고 주소나 직무가 바뀌어 현재 문항은 내 지원 건에만 저장돼요.
              </p>}
              {publication === 'out-of-range' && <p className="posting-question-hint">
                {sharedQuestionLimitHint} 현재 문항은 내 지원 건에만 저장돼요.
              </p>}
              {canLoadTemplate && templateStatus === 'empty' && <Notice>지원 목록의 내 공통 자소서에서 먼저 작성해 주세요.</Notice>}
              {canLoadTemplate && templateStatus === 'already-added' && <Notice>가져올 문항이 이미 이 지원 건에 있어요.</Notice>}
              {canLoadTemplate && templateStatus === 'failed' && <Notice type="error">공통 자소서를 불러오지 못했어요. 다시 시도해 주세요.</Notice>}
              {displayedQuestions.some(question => question.personalTemplate) && <p className="posting-question-hint">
                내 공통 자소서를 불러왔어요.
              </p>}
              {sharedVersion && <SharedQuestionReport key={sharedVersion.id} version={sharedVersion}
                scopeKey={questionKey} questions={displayedQuestions} onReported={applyReport}/>}
              {!sharedVersion && reportedKey && reportedKey === questionKey && <Notice>제보를 보냈어요.</Notice>}
              <ol className="posting-question-list" role="list" ref={questionList}>
                {displayedQuestions.map((question, index) => {
                  const label = '문항 ' + (index + 1);
                  return <li className="posting-question-row" key={question.id || index}>
                    <textarea rows={1} value={question.prompt} placeholder="자소서 문항" aria-label={label}
                      onChange={event => changeQuestion(index, 'prompt', event.target.value)}/>
                    <label className="posting-question-limit">
                      <input type="number" min={1} max={100000} value={question.limit ?? ''} placeholder="제한 없음"
                        aria-label={label + ' 글자 수 제한'} onChange={event => changeQuestion(index, 'limit', event.target.value)}/>
                      {question.limit != null && question.limit !== '' && <span aria-hidden="true">자</span>}
                    </label>
                    {displayedQuestions.length > 1 && !question.id && <IconButton label={label + ' 삭제'}
                      onClick={() => changeQuestions(displayedQuestions.filter((_, i) => i !== index))}><X size={17} aria-hidden="true"/></IconButton>}
                  </li>;
                })}
              </ol>
              <button type="button" className="button posting-question-add" onClick={addQuestion}>
                <Plus size={16} aria-hidden="true"/>문항 추가
              </button>
            </OptionalGroup>}
          </fieldset>}
        </div>
        <div className="posting-review-footer">
          {error && <Notice type="error">{error}</Notice>}
          {conflict && <button type="button" className="text-button" disabled={saving} onClick={() => void reloadEdit()}>서버 값 다시 불러오기</button>}
          <div className="posting-review-buttons">
            <button type="button" className="button" disabled={saving} onClick={closeReview}>
              {!existing && <ArrowLeft size={15} aria-hidden="true"/>}{existing ? '취소' : '이전'}
            </button>
            <div className="posting-save-actions">
              <button type="submit" className="button primary" disabled={saving || needsPosition || (editAll && conflict)}>
                {saving ? '저장 중…' : existing ? '변경 저장' : '공고 등록'}
              </button>
              {!existing && sharedQuestions.length > 0 && <button type="submit" value="write" className="button" disabled={saving || needsPosition}>등록하고 작성</button>}
            </div>
          </div>
        </div>
      </form>
  );
  if (editAll) return <Modal title="공고 수정" className="posting-review-modal" onClose={closeReview}>{form}</Modal>;
  if (existing) return form;
  const source = <section className="posting-welcome" aria-label="공고 등록">
    <header>
      {first ? <div className="posting-messages" aria-hidden="true">
        <span>이번 공고가<br/>마지막이길!</span>
        <span>오늘도 정말<br/>애썼어요.</span>
        <span>좋은 소식이<br/>찾아오길!</span>
      </div> : <strong>오늘도 정말<br/>애썼어요.</strong>}
      <div className="posting-folder" aria-hidden="true"><i/><b/><span/></div>
    </header>
    <PostingSource type={type} onTypeChange={value => {setType(value);setError('');}}
      url={url} onUrlChange={event => updateUrl(event.target.value)} file={file} onFileChange={selectImage} onDropImage={acceptImage}
      preview={preview} error={review ? '' : error} importing={importing} onPrepare={prepare} onManualEntry={startManualEntry}/>
  </section>;
  const stage = importing ? 'import' : review ? 'review' : 'source';
  return <>
    {first && source}
    {(!first || stage !== 'source') && <Modal key={stage}
      title={importing ? '채용공고를 가져오고 있어요' : review ? '공고 내용 확인' : '공고 추가'}
      className={importing ? 'posting-import-modal' : review ? 'posting-review-modal' : 'posting-source-modal'}
      onClose={first ? closeReview : () => {if (!saving) {cancelImport(); onClose();}}}>
      {importing ? <PostingImportWaiting phase={importProgress} onManualEntry={enterManually}/>
        : review ? form : source}
    </Modal>}
  </>;
}
