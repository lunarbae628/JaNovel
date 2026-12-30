import {beforeHistoryChange, clickedRoute, useHistoryWarning} from '../navigation.js';
import {useQuery} from '@tanstack/react-query';
import {ServerState} from '../components/ServerState.jsx';
import {leaveInterview, interviewRemainingBytes, interviewSizeMessage, interviewApi, interviewListOptions, interviewList, interviewRounds, plannedInterviews} from '../interview-query.js';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, ArrowUpDown, AudioLines, Building2, CalendarDays, ChevronDown, ChevronRight, ChevronUp, FileDown, FileText, MessageSquare, Mic, PanelRightClose, PanelRightOpen, Pencil, Plus, Trash2} from 'lucide-react';
import {BackLink, IconButton, Modal, Notice, dateLabel} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import PanelResizer from '../components/PanelResizer.jsx';
import AnswerRecording from '../components/AnswerRecording.jsx';
import {AnswerFlow, FlowKeywords} from '../components/AnswerFlow.jsx';
import InterviewSuggestions from '../components/InterviewSuggestions.jsx';
import InterviewInsights from '../components/InterviewInsights.jsx';
import {SubmissionDocuments} from './Editor.jsx';
import {ResumeSource, resumeKey} from '../components/InterviewResume.jsx';
import janovelAI from '../assets/janovel-ai.svg';
import InterviewSetup from '../components/InterviewSetup.jsx';
import InterviewQuestionOrder from '../components/InterviewQuestionOrder.jsx';
import {InterviewAnswers, InterviewPdf} from '../components/InterviewReview.jsx';
import {serverRequest} from '../server-api.js';
import {ensureQuestionSynced, recordingApi} from '../recording-api.js';
import {interviewFor, interviewRoundView, patchInterviewQuestion, reorderInterviewQuestions, maxInterviewQuestions, appendSuggestedQuestions, addQuestionFromDraft, materialAnswers, interviewDirectory, settlePrompt, practiceModeLabels, timecode} from '../interview.js';
import {routeId} from '../applications-query.js';
import {applicationSubmissionsPath, writingPath, answerLabel, postingSections, safeUrl} from '../model.js';
import {submissionsKey,writingApi} from '../writing-query.js';
import CompanyInitial from '../components/CompanyInitial.jsx';
import PostingInsight from '../components/PostingInsight.jsx';
import {untilEvent} from '../application-dashboard.js';
import {todayKey} from '../schedule.js';
import {EventForm} from './Applications.jsx';
import './interview-layout.css';

const timeLabel = (day, time) => new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC',
}).format(new Date(day)) + (time ? ' · ' + time : '');
const recordDate = value => new Date(value).toLocaleDateString('ko-KR', {month: '2-digit', day: '2-digit'});


export function interviewTitle(application) {
  return application.company + ' · ' + (application.role || '면접 준비');
}

function InterviewRecords({records, onOpen}) {
  return records.length > 0 ? <div className="interview-records">
    {records.map(({record, application}) => <article className="career-sheet" key={application.id + '/' + record.id}>
      <div className="interview-record-symbol" aria-hidden="true"><AudioLines size={20}/></div>
      <div><strong>{interviewTitle(application)}</strong>
        <p>{recordDate(record.createdAt)} · {practiceModeLabels[record.mode || 'expected']} · {timecode(record.duration)}</p></div>
      <button className="career-button" onClick={() => onOpen(application.id, record.id)}>기록 보기</button>
    </article>)}
  </div> : <p className="career-empty-copy">아직 연습 기록이 없어요.</p>;
}

function AddInterview({applications, onSave, onClose}) {
  const [id, setId] = useState(() => applications.length === 1 ? applications[0].id : '');
  const application = applications.find(item => item.id === id);
  const rounds = application ? interviewRounds(application) : [];
  const next = Math.max(0, ...rounds.map(round => round.number)) + 1;
  const [saving, setSaving] = useState(false);
  return <Modal title="어떤 면접을 준비할까요?" onClose={onClose} className="interview-modal interview-create">
    <EventForm fixedType="면접" suggestedTitle={next + '차 면접'} allowUndated submitDisabled={!application || saving}
      onClose={onClose} onSubmit={async event => {
        setSaving(true);
        try { await onSave(application, event, rounds.at(-1)); }
        finally { setSaving(false); }
      }}>
      <Dropdown field label="지원 건" value={id} placeholder="지원 건 선택" onChange={setId} disabled={saving}
        options={applications.map(item => ({value: item.id, label: item.company + ' · ' + item.role}))}/>
    </EventForm>
  </Modal>;
}

function InterviewSpotlight({company, hasApplications, onAdd}) {
  const application = company?.application;
  const next = company?.next;
  const event = company?.events[0];
  const path = application && '/interviews/' + application.id;
  return <section className="interview-spotlight" aria-labelledby="interview-focus-title">
    <svg className="interview-sound-art" viewBox="0 0 270 160" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({length:15},(_,i)=><path key={i} d={`M0 85 C80 ${95-i*4} 93 ${i*12} 149 75 S219 ${122-i*12} 282 ${10+i*5}`}/>)}
    </svg>
    <div>
      <p className="interview-focus-label"><Mic size={15} aria-hidden="true"/>{next ? '다가오는 면접' : application ? '준비 중인 면접' : '첫 면접 준비'}
        {next && <b className="event-countdown" data-today={next.date <= todayKey()}>{next.date < todayKey() ? '진행 중' : untilEvent(next.date,todayKey())}</b>}</p>
      <div className="interview-focus-company">
        <h2 id="interview-focus-title">{application?.company ?? '어느 회사의 면접을 준비할까요?'}</h2>
        <p>{application ? application.role : hasApplications
          ? '지원한 회사에 면접을 추가하세요. 날짜는 나중에 정해도 돼요.'
          : '지원할 공고를 등록하면 예상 질문과 답변을 준비할 수 있어요.'}</p>
      </div>
    </div>
    {event && <div className="interview-focus-date">
      <strong>{event.title}</strong>
      <p><CalendarDays size={15} aria-hidden="true"/>{event.date
        ? <time dateTime={event.date}>{timeLabel(event.date, event.time)}</time> : '날짜 미정'}</p>
    </div>}
    <div className="interview-focus-actions">{path ? <>
      <a className="career-button primary" href={path}>예상 질문 열기<ArrowRight size={15}/></a>
      <a className="career-button" href={path + '?tab=practice'}><Mic size={15}/>모의면접</a>
    </> : <button className="career-button primary" onClick={onAdd}><Plus size={15}/>{hasApplications ? '면접 추가' : '공고 등록'}</button>}</div>
  </section>;
}

export function Interviews({view, navigate, query, onInterviewChange, schedules}) {
  const [adding, setAdding] = useState(false);
  const {applications} = view;
  const api=useMemo(()=>interviewApi(serverRequest()),[]);
  const listQuery=useQuery(interviewListOptions(api));
  const summaries=interviewList(applications,listQuery.data || []);
  const records=summaries.flatMap(({application,records})=>records.map(record=>({application,record})))
    .sort((a,b)=>b.record.createdAt.localeCompare(a.record.createdAt));
  const {companies, upcoming} = interviewDirectory(summaries, todayKey());
  const tab = query.get('tab') === 'records' ? 'records' : 'planned';
  const recordsPath = '/interviews?tab=records';
  const opened = tab === 'records' && records.find(({application, record}) =>
    application.id === routeId(query.get('application')) && record.id === query.get('record'));
  const open = (id, record) => navigate(recordsPath + '&' + new URLSearchParams({application: id, record}));

  const add = () => applications.length ? setAdding(true) : navigate('/posting');
  if(listQuery.isPending || listQuery.isError)return <ServerState query={listQuery} onRetry={listQuery.refetch}/>;
  return <>
    <div className="career-content interview-list">
      <header className="interview-page-title"><h1>면접 준비</h1>
        {(companies.length > 0 || tab === 'records') && <button className="career-button primary" onClick={add}>
          <Plus size={16} aria-hidden="true"/>{applications.length ? '면접 추가' : '공고 등록'}
        </button>}
      </header>
      <nav className="career-tabs" aria-label="면접 준비 보기">
        <a href="/interviews" aria-current={tab === 'planned' ? 'page' : undefined}>준비 목록</a>
        <a href={recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>연습 기록</a>
      </nav>
      {tab === 'planned' ? <>
        <div className="interview-overview">
          <InterviewSpotlight company={upcoming ?? companies[0]} hasApplications={applications.length > 0} onAdd={add}/>
          {companies.length > 0 && <section className="interview-directory" aria-label="준비 중인 회사">
            <h2>준비 중인 회사 <small>{companies.length}</small></h2>
            <ul>{companies.map(({application, rounds, questionCount}) => <li key={application.id}>
              <a className="interview-company" href={'/interviews/' + application.id} aria-label={application.company + ' · ' + application.role + ' 면접 준비하기'}>
                <CompanyInitial company={application.company}/>
                <span><strong>{application.company}</strong><small>{application.role}</small></span>
              </a>
              <div className="interview-dates">{rounds.length ? rounds.map(event =>
                <a key={event.id} href={'/interviews/' + application.id + '?' + new URLSearchParams({round:event.id})}>
                  <span className="visually-hidden">{application.company} {application.role} </span>
                  <strong>{event.title}</strong>
                  <small>{dateLabel(event.date, event.time)}</small>
                  <ChevronRight size={14} aria-hidden="true"/>
                </a>) : '일정 미정'}</div>
              <span className="interview-count"><MessageSquare size={14} aria-hidden="true"/>예상 질문 {rounds.length > 1 && '총 '}{questionCount}개</span>
            </li>)}</ul>
          </section>}
        </div>
        {records.length > 0 && <section className="interview-recent"><h2>최근 연습</h2>
          <InterviewRecords records={records.slice(0, 3)} onOpen={open}/>
        </section>}
      </> : opened ? <InterviewRecord key={opened.application.id + '/' + opened.record.id} {...opened} backPath={recordsPath}
        onChange={action => onInterviewChange(opened.application.id, action)}/> : <InterviewRecords records={records} onOpen={open}/>}
    </div>
    {adding && <AddInterview applications={applications} onClose={() => setAdding(false)} onSave={async (application, event, previous) => {
      await schedules.save(event, application);
      setAdding(false);
      const params = new URLSearchParams({round:event.id});
      if (previous) params.set('from', previous.id);
      navigate('/interviews/' + application.id + '?' + params);
    }}/>}
  </>;
}

function SourceChoices({source, onSelect, resume}) {
  const choices = [['essay', '제출 자소서', FileText], ['company', '회사 정보', Building2]];
  if (resume) {
    choices.splice(1, 0, ['resume', '이력서', FileText]);
    choices.push(['research', '면접 인사이트', MessageSquare]);
  }
  return choices.map(([value, label, Icon]) =>
    <button type="button" key={value} aria-pressed={source === value}
      onClick={() => onSelect(value)}><Icon size={14} aria-hidden="true"/>{label}</button>);
}

function InterviewMaterials({application, submissions, designated, source, onSelect, onOpenSettings, openInsight, api, round,
  open, setOpen, resume, onResume, onEssay}) {
  const panel = useRef(null);
  const [available, setAvailable] = useState(0);
  const [preferred, setPreferred] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    observer.observe(panel.current.parentElement);
    return () => observer.disconnect();
  }, []);
  const min = 280;
  const max = Math.max(min, Math.min(800, available - 428));
  const width = Math.min(max, preferred ?? Math.max(min, Math.min(560, Math.round(available * .36))));
  const label = open ? '참고 자료 접기' : '참고 자료 펼치기';
  const sections = postingSections(application).filter(section => section.body.trim());
  const url = safeUrl(application.url);
  return <aside ref={panel} className="interview-source" aria-label="면접 참고 자료"
    style={{'--source-width': open ? width + 'px' : '44px'}}>
    {open && max > min && <PanelResizer side="right" label="참고 자료 너비 조절" controls="interview-materials"
      min={min} max={max} value={width} onChange={setPreferred}/>}
    {open && resume && <button type="button" className="interview-manage-documents"
      onClick={source==='resume' ? onResume : onEssay}>제출 서류 관리</button>}
    <button type="button" className="interview-source-toggle" aria-label={label} title={label}
      aria-expanded={open} aria-controls="interview-materials" onClick={() => setOpen(!open)}>
      <span>참고 자료</span>{open ? <PanelRightClose size={17}/> : <PanelRightOpen size={17}/>}
    </button>
    <div id="interview-materials" hidden={!open}>
      <div className="interview-source-types" role="group" aria-label="자료 종류">
        <SourceChoices source={source} onSelect={onSelect} resume={resume}/>
      </div>
      <div className="interview-source-body" key={source} tabIndex={0} role="region"
        aria-label={{essay:'제출 자소서 내용',resume:'이력서 내용',company:'회사 정보 내용',research:'면접 인사이트 내용'}[source]}>
        {source === 'research' && open ? <InterviewInsights api={api} applicationId={application.id} interviewType={round?.interviewType}/> :
        source === 'resume' && resume ? <ResumeSource resume={resume} onEdit={onResume}/> : source === 'company' ? <>
          <section><h3>{application.company} · {application.role}</h3>
            <a href={'/application/' + application.id}>공고 상세 보기</a>
            {url && <a href={url} target="_blank" rel="noopener noreferrer">원본 공고 열기</a>}
          </section>
          {open && <section className="interview-insight">
            <h3>공고 인사이트</h3>
            <PostingInsight applicationId={application.id} active preferMine={openInsight} onOpenSettings={onOpenSettings}/>
          </section>}
          {sections.map(section => <section key={section.id}><h3>{section.title}</h3><p>{section.body}</p></section>)}
          {application.sourceText && <section><h3>공고 원문</h3><p>{application.sourceText}</p></section>}
        </> : submissions.isPending ? <Notice>제출본을 불러오는 중이에요.</Notice> :
          submissions.isError ? <Notice type="error">제출본을 불러오지 못했어요.{' '}
            <button className="text-button" onClick={() => void submissions.refetch()}>다시 불러오기</button>
          </Notice> : designated.length ? designated.map(answer => <section key={answer.questionId}>
            <h3>문항 {answer.number} · {answer.title || answerLabel(answer.label)}</h3><p>{answer.text}</p>
          </section>) : <section><p>설정한 제출본이 없어요.</p>
            {resume ? <button type="button" className="text-button" onClick={onEssay}>제출본 설정하러 가기</button> :
              <a href={applicationSubmissionsPath(application.id)}>제출본 설정하러 가기</a>}</section>}
      </div>
    </div>
  </aside>;
}

function ImportInterviewQuestions({previous, round, questions, interview, onClose, onImport}) {
  const [selectedIds, setSelected] = useState([]);
  const selected = questions.filter(item => selectedIds.includes(item.id));
  const [error, setError] = useState('');
  const available = maxInterviewQuestions - interview.questions.length;
  const allSelected = selected.length === questions.length;
  function copy() {
    const copies = selected.map(({prompt, answer, answerFlow}) => ({
      id: 'question-' + crypto.randomUUID(), roundId: round.id, prompt, answer, answerFlow,
    }));
    const next = {...interview, questions: [...interview.questions, ...copies]};
    if (interviewRemainingBytes(next) < 0) {
      setError('면접 준비 저장 용량을 초과했어요. 가져올 질문을 줄여 주세요.');
      return;
    }
    onImport(next);
  }
  return <Modal title={previous.title + ' 합격을 축하해요!'} className="interview-import" onClose={onClose}>
    <p className="interview-import-intro">{round.title}에 가져올 질문을 골라 주세요.</p>
    <div className="interview-import-tools">
      <h3>예상 질문 <span>{questions.length}</span></h3>
      <button type="button" className="text-button" onClick={() => {
        setError('');
        setSelected(allSelected ? [] : questions.map(item => item.id));
      }}>{allSelected ? '선택 해제' : '전체 선택'}</button>
    </div>
    <div className="interview-import-list">
      {questions.map(item => <label key={item.id}>
        <input type="checkbox" checked={selectedIds.includes(item.id)} aria-label={item.prompt}
          onChange={event => {
            setError('');
            setSelected(event.target.checked ? [...selectedIds, item.id] : selectedIds.filter(id => id !== item.id));
          }}/>
        <span>{item.prompt}{item.answer && <small>{item.answer}</small>}</span>
      </label>)}
    </div>
    <p className="interview-import-note">답변과 키워드도 함께 복사돼요. 녹음은 이전 면접에 남아요.</p>
    {selected.length > available && <Notice type="error">지원 건 한도까지 {available}개 더 가져올 수 있어요.</Notice>}
    {error && <Notice type="error">{error}</Notice>}
    <div className="form-actions">
      <button className="button" onClick={onClose}>건너뛰기</button>
      <button className="button primary" disabled={!selected.length || selected.length > available} onClick={copy}>
        {selected.length ? selected.length + '개 가져오기' : '가져오기'}
      </button>
    </div>
  </Modal>;
}

export function InterviewRoundRecovery({application, preparation, schedules, navigate}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(null);
  const rounds = interviewRounds(application);
  const options = rounds.length ? rounds : [{id:'', title:'일정 미정'}];
  const saved = new Set(preparation.editor.saved().questions.map(item => item.id));
  const pending = preparation.value.questions.filter(item => item.roundId && !saved.has(item.id)
    && !rounds.some(round => round.id === item.roundId));
  async function choose() {
    const result = await schedules.query.refetch();
    if (!result.isError) {
      setTarget(null);
      setOpen(true);
    }
  }
  function save() {
    const ids = new Set(pending.map(item => item.id));
    preparation.change(current => ({...current, questions:current.questions.map(item =>
      ids.has(item.id) ? {...item, roundId:target || undefined} : item)}));
    setOpen(false);
    preparation.flush().catch(() => {});
    navigate('/interviews/' + application.id + '?' + new URLSearchParams({round:target, question:pending[0].id}), {replace:true});
  }
  return <>
    <div className="storage-banner" role="alert">면접 일정이 바뀌어 새 질문을 저장하지 못했어요.
      <button onClick={choose} disabled={schedules.query.isFetching || preparation.saving}>저장할 회차 선택</button>
    </div>
    {open && <Modal title="저장할 회차 선택" className="interview-modal interview-recovery" onClose={() => setOpen(false)}>
      {pending.length ? <>
        <p>아래 질문과 답변을 어디에 저장할까요?</p>
        <ul>{pending.map(item => <li key={item.id}>{item.prompt}</li>)}</ul>
        {options.map(round => <label key={round.id}>
          <input type="radio" name="recovery-round" checked={target === round.id} onChange={() => setTarget(round.id)}/>
          {round.title}{round.date && ' · ' + timeLabel(round.date, round.time)}
        </label>)}
      </> : <p>일정이 다시 바뀌었어요. 현재 회차에 저장을 다시 시도해 주세요.</p>}
      <div className="form-actions">
        <button className="button" onClick={() => setOpen(false)}>취소</button>
        {pending.length ? <button className="button primary" disabled={!options.some(item => item.id === target) || preparation.saving}
          onClick={save}>저장</button> : <button className="button primary" onClick={() => preparation.flush().catch(() => {})}>다시 시도</button>}
      </div>
    </Modal>}
  </>;
}

export function InterviewDetail({application, record, query, navigate, onChange, onPracticeStart, onOpenSettings, sync, preparation, offline}) {
  const interview = interviewFor(application);
  // 회사명에서 들어온 뒤 일정이 갱신돼도 입력과 녹음을 시작한 회차를 유지한다.
  const [defaultRoundId] = useState(() => plannedInterviews(application)[0]?.id);
  const [editing, setEditing] = useState(null);
  const {rounds, round, questions, forRound} = interviewRoundView(application, query, {defaultRoundId, addingRoundId:editing?.roundId});
  const previous = round && !round.removed && round.id === query.get('round') && !questions.length
    ? rounds.find(item => item.id === query.get('from') && item.id !== round.id) : null;
  const candidates = previous ? forRound(previous.id) : [];
  const total = questions.length;
  const full = interview.questions.length >= maxInterviewQuestions;
  const remaining = interviewRemainingBytes(interview);
  const answered = questions.filter(item => item.hasRecording || item.answer.trim()).length;
  const root = '/interviews/' + application.id;
  const requestedTab = query.get('tab');
  const tab = record ? 'records' : ['practice', 'records'].includes(requestedTab) ? requestedTab : 'questions';
  const question = questions.find(item => item.id === query.get('question')) || questions[0];
  const path = params => {
    const search = new URLSearchParams({...(round && {round:round.id}), ...params});
    return root + (search.size ? '?' + search : '');
  };
  const active = question && {question:question.id};
  const questionsPath = path(active);
  const practicePath = path({tab:'practice', ...active});
  const recordsPath = path({tab:'records'});
  const [dialog, setDialog] = useState(null);
  const closeDialog = () => setDialog(null);
  const [error, setError] = useState('');
  const openInsight = query.get('panel') === 'insight';
  const [source, setSource] = useState(openInsight ? 'company' : 'essay');
  const [panelOpen, setPanelOpen] = useState(() => openInsight || !window.matchMedia('(max-width: 760px)').matches);
  const [generating, setGenerating] = useState(false);
  useEffect(() => {setGenerating(false);}, [application.id, round?.id, tab, preparation.reloadCount]);
  const editButton = useRef(null);
  const promptInput = useRef(null);
  const settledEdit = useRef(null);
  const addButton = useRef(null);
  const addingQuestion = editing?.adding === true;
  const [display, setDisplay] = useState('full');
  const expanded = display === 'expanded';
  const keywordsOnly = display === 'keywords';
  const answerInput = useRef(null);
  const focusAnswer = useRef(null);
  function addQuestion() {
    if (full) return;
    setDisplay('full');
    setGenerating(false);
    setEditing({adding: true, prompt: '', answer: '', roundId:round?.id});
  }
  useEffect(() => { setEditing(null); }, [preparation.reloadCount, query.get('question'), round?.id, tab]);
  useEffect(() => { setDialog(null); }, [question?.id, round?.id, tab]);
  useEffect(() => {
    if (!answerInput.current || !question) return;
    if (focusAnswer.current === question.id) {
      focusAnswer.current = null;
      answerInput.current.focus();
    } else if (query.get('question') === question.id) {
      answerInput.current.closest('li')?.scrollIntoView({block: 'nearest'});
    }
  }, [question?.id, display, tab]);
  // 서버에 저장한 질문의 녹음만 다룬다.
  const loggedIn = Boolean(sync);
  const send = useMemo(() => loggedIn ? serverRequest() : null, [loggedIn]);
  const serverId = loggedIn ? application.id : undefined;
  const writing=useMemo(()=>send&&writingApi(send),[send]);
  const submissions=useQuery({
    queryKey: submissionsKey(serverId),
    queryFn: () => writing.submissions(serverId),
    enabled: serverId!=null,
  });
  const api = useMemo(() => send && interviewApi(send), [send]);
  const canSuggest = Boolean(api && !offline && !round?.removed && tab === 'questions');
  const showingSuggestions = canSuggest && (generating || (!addingQuestion && !total));
  const resume = useQuery({
    queryKey:resumeKey(serverId), queryFn:({signal}) => api.resume(serverId, signal),
    enabled:!!api && !offline && tab === 'questions', retry:false,
  });
  const editResume = () => setDialog({type:'documents', section:'resume'});
  const editEssay = () => setDialog({type:'documents', section:'essay'});
  const editPortfolio = () => setDialog({type:'documents', section:'portfolio'});
  function showSource(key) {
    if (key === 'portfolio') return editPortfolio();
    setSource(key);
    setPanelOpen(true);
    requestAnimationFrame(() => document.getElementById('interview-materials')?.scrollIntoView({block:'nearest'}));
  }
  function applySuggestions(prompts) {
    const next = appendSuggestedQuestions(interview, round?.id, questions, prompts);
    if (!next) return '추가할 수 있는 질문 수를 초과했어요.';
    if (next === interview) return '이번 회차에 이미 있는 질문이에요.';
    const bytes = interviewRemainingBytes(next);
    if (bytes < 0) return interviewSizeMessage(bytes);
    onChange(() => next);
    setGenerating(false);
    setDisplay('full');
    if (addingQuestion && (editing.prompt || editing.answer)) return;
    select(next.questions[interview.questions.length].id);
  }
  const loadingSubmissions=serverId!=null&&submissions.isPending;
  const recordingServer = serverId != null && question ? {
    api: (()=>{
      const api=recordingApi(send,serverId,question.id);
      return {
        async link() {
          const link = await api.link();
          if (Boolean(question.hasRecording) !== Boolean(link)) preparation.recordingChanged(question.id, Boolean(link));
          return link;
        },
        async upload(blob, version) {
          const next = await api.upload(blob, version);
          preparation.recordingChanged(question.id, true);
          return next;
        },
        async remove(version) {
          await api.remove(version);
          preparation.recordingChanged(question.id, false);
        },
      };
    })(),
    ensureQuestionSynced: () => ensureQuestionSynced({questionId: question.id, flush:sync.flush, saved:sync.saved}),
  } : null;

  const answerOnly = addingQuestion && !editing.prompt.trim() && !!editing.answer.trim();
  const discardAnswer = '질문을 입력하지 않아 답변이 저장되지 않아요. 작성한 답변을 버리고 이동할까요?';
  useHistoryWarning(answerOnly, discardAnswer);
  function go(path) {
    if (answerOnly && !window.confirm(discardAnswer)) return;
    if (addingQuestion && showingSuggestions) finishPrompt(false);
    setEditing(null);
    leaveInterview(preparation.flush,navigate,path);
  }
  function followLink(event) {
    const path = clickedRoute(event);
    if (!path) return;
    event.preventDefault();
    go(path);
  }
  function select(id) {
    focusAnswer.current = keywordsOnly ? null : id;
    if (expanded) setDisplay('full');
    go(path({question:id}));
  }
  function finishPrompt(selectNew = true) {
    if (!editing || settledEdit.current === editing) return;
    const prompt = settlePrompt(editing.prompt, addingQuestion ? '' : question.prompt);
    if (addingQuestion && (!prompt || full)) return;
    settledEdit.current = editing;
    if (addingQuestion) {
      const next = addQuestionFromDraft(interview, {...editing, prompt});
      onChange(() => next);
      if (selectNew) select(next.questions.at(-1).id);
      else setEditing(null);
    } else {
      if (prompt !== question.prompt) updateQuestion({prompt});
      setEditing(null);
    }
  }
  useEffect(() => {
    if (!editing) return;
    // AI 화면을 열면 입력 칸이 사라져 다른 화면으로 이동해도 blur가 발생하지 않는다.
    const hiddenDraft = addingQuestion && showingSuggestions;
    function saveBeforeHistoryChange(event) {
      if (event.defaultPrevented || (!hiddenDraft && document.activeElement !== promptInput.current)) return;
      finishPrompt(false);
      preparation.flush().catch(() => {});
    }
    // 입력란을 벗어나기 전에는 저장 대기열에 질문이 없어 일반 이탈 처리에서 보이지 않는다.
    function saveBeforeUnload(event) {
      const prompt = editing.prompt.trim();
      if (!prompt || settledEdit.current === editing || (!addingQuestion && (!question || prompt === question.prompt))) return;
      if (event.type === 'beforeunload') {
        event.preventDefault();
        event.returnValue = true;
      }
      finishPrompt(false);
      preparation.flush({keepalive:true}).catch(() => {});
    }
    if (hiddenDraft || answerOnly) document.addEventListener('click', followLink, true);
    window.addEventListener('beforeunload', saveBeforeUnload);
    window.addEventListener('pagehide', saveBeforeUnload);
    window.addEventListener(beforeHistoryChange, saveBeforeHistoryChange);
    return () => {
      document.removeEventListener('click', followLink, true);
      window.removeEventListener('beforeunload', saveBeforeUnload);
      window.removeEventListener('pagehide', saveBeforeUnload);
      window.removeEventListener(beforeHistoryChange, saveBeforeHistoryChange);
    };
  });
  function updateQuestion(patch) {
    onChange(current => patchInterviewQuestion(current, question.id, patch));
  }
  function removeQuestion() {
    if (dialog?.questionId !== question?.id || !question) return;
    try {
      // 서버 녹음은 질문을 뺀 면접 준비를 보낼 때 서버가 지운다.
      onChange(current => ({...current, questions: current.questions.filter(item => item.id !== dialog.questionId)}));
      go(path());
    } catch {
      setError('질문을 삭제하지 못했어요. 다시 시도해 주세요.');
    }
    closeDialog();
  }
  function renderAnswer(number) {
    const answer = addingQuestion ? editing.answer : question.answer;
    return <section className="interview-active-card" aria-label={'질문 ' + number + ' 답변 작성'}>
      <header className="interview-card-header">
        <span className="interview-number">{number}</span>
        {editing ? <textarea ref={promptInput} aria-label="예상 질문" className="interview-prompt" placeholder="질문을 입력하세요"
          autoFocus rows={2} maxLength={1000} value={editing.prompt} onBlur={event => {
            if (!event.relatedTarget?.classList.contains('interview-suggest')) finishPrompt();
          }}
          onChange={event => setEditing({...editing, prompt: event.target.value})}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              setEditing(null);
              requestAnimationFrame(() => (addingQuestion ? addButton : editButton).current?.focus());
            } else if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              finishPrompt();
              if (!addingQuestion) requestAnimationFrame(() => answerInput.current?.focus());
            }
          }}/> : <h3>{question.prompt}</h3>}
        {!addingQuestion && <div className="interview-card-tools">
          <button type="button" ref={editButton} className="icon-button" aria-label="질문 수정" title="질문 수정" disabled={Boolean(editing)}
            onClick={() => setEditing({prompt: question.prompt})}><Pencil size={15}/></button>
          <IconButton label="질문 삭제" onClick={() => setDialog({type:'delete',questionId:question.id})}><Trash2 size={15}/></IconButton>
        </div>}
      </header>
      {!addingQuestion && <AnswerFlow key={question.id} question={question}
        supported={offline || sync?.saved?.().questions.every(item => Array.isArray(item.answerFlow))}
        suggest={!offline && send && (signal => interviewApi(send).suggestFlow(serverId, answer, signal))}
        onChange={answerFlow => {
          updateQuestion({answerFlow});
          preparation.flush().catch(() => {});
        }}/>}
      {!keywordsOnly && <textarea ref={answerInput} id="interview-answer" aria-label="답변" placeholder="답변을 작성해 보세요." maxLength={12000}
        value={answer} onChange={event => addingQuestion
          ? setEditing({...editing, answer: event.target.value}) : updateQuestion({answer: event.target.value})}/>}
      <footer className="interview-card-footer">
        <button type="button" className="interview-record-answer" disabled={addingQuestion || !recordingServer} onClick={() => setDialog({type:'audio',questionId:question.id})}>
          {!addingQuestion && question.hasRecording ? <><AudioLines size={16}/>녹음 듣기</> : <><Mic size={15}/>답변 녹음</>}
        </button>
        <span role="status">{preparation.error ? '저장 실패' : preparation.saving ? '저장 중' : preparation.editor?.unsaved() ? '저장 대기 중' : ''}</span>
        {!keywordsOnly && <span>{answer.length.toLocaleString('ko-KR')}자</span>}
      </footer>
    </section>;
  }
  const designated = materialAnswers(submissions.data??[]);
  const practiceMode = query.get('mode') || (designated.length ? 'materials' : 'expected');

  return <>
    <div className={'career-content interview-content' + (tab === 'questions' ? ' is-question-view' : '')} onClickCapture={followLink}>
      <BackLink to="/interviews" className="interview-back">면접 준비 목록</BackLink>
      <header className="interview-page-title interview-detail-title">
        <CompanyInitial company={application.company}/>
        <div><h1>{application.company}</h1><p>{application.role}</p>
          {tab !== 'records' && rounds.length > 1 && <Dropdown label="면접 회차" className="interview-round" value={round.id}
            options={rounds.map(item => ({value:item.id, label:item.title + (item.date ? ' · ' + timeLabel(item.date, item.time) : '')}))}
            onChange={id => go(path({round:id, ...(tab === 'practice' && {tab})}))}/>}
          {tab !== 'records' && rounds.length === 1 && <span className="interview-single-round">{round.title}</span>}
        </div>
        {tab==='questions' && total>0 && <div className="interview-progress">
          <span>답변 준비 <b>{answered} / {total}</b></span>
          <progress value={answered} max={total} aria-label={`답변 준비 ${answered}개, 전체 ${total}개`}/>
        </div>}
      </header>
      <div className="interview-list-toolbar">
        <nav className="career-tabs" aria-label="면접 준비">
          <a href={questionsPath} aria-current={tab === 'questions' ? 'page' : undefined}>예상 질문</a>
          <a href={practicePath} aria-current={tab === 'practice' ? 'page' : undefined}>
            <Mic size={14} aria-hidden="true"/>AI 모의면접
          </a>
          <a href={recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>기록</a>
        </nav>
        {showingSuggestions && <div className="interview-sheet-toolbar">
          {addingQuestion ? <button type="button" className="career-button" onClick={() => setGenerating(false)}>작성으로 돌아가기</button> : <>
          {total > 0 && <button type="button" className="career-button" onClick={() => setGenerating(false)}>목록으로</button>}
          <button type="button" className="career-button near-action" ref={addButton} disabled={full} onClick={addQuestion}>
            <Plus size={16} aria-hidden="true"/>질문 직접 추가
          </button></>}
        </div>}
        {tab === 'questions' && (total > 0 || (addingQuestion && canSuggest)) && !showingSuggestions && <div className="interview-sheet-toolbar">
          {total > 0 && !round?.removed && <button type="button" className="career-button primary near-action interview-add" ref={addButton} disabled={addingQuestion || full} onClick={addQuestion}>
            <Plus size={16} aria-hidden="true"/>질문 추가
          </button>}
          {canSuggest && <button type="button" className="career-button near-action interview-suggest" disabled={(!!editing && !addingQuestion) || full}
            onMouseDown={event => event.preventDefault()} onClick={() => setGenerating(true)}>
            <img src={janovelAI} width="19" height="19" alt=""/>AI 예상 질문 만들기
          </button>}
          {total > 1 && <button type="button" className="career-button near-action" disabled={addingQuestion} onClick={() => setDialog({type:'order'})}>
            <ArrowUpDown size={15} aria-hidden="true"/>순서 변경
          </button>}
          {total > 0 && <><button type="button" className="career-button near-action" disabled={addingQuestion} onClick={() => setDialog({type:'pdf'})}>
            <FileDown size={15} aria-hidden="true"/>PDF 저장
          </button>
          <div className="interview-density" role="group" aria-label="질문 보기">
            <button type="button" aria-expanded={expanded} disabled={addingQuestion} onClick={() => setDisplay(expanded ? 'full' : 'expanded')}>
              {expanded ? <><ChevronUp size={16} aria-hidden="true"/>하나씩 보기</> : <><ChevronDown size={16} aria-hidden="true"/>모두 펼치기</>}
            </button>
            <button type="button" aria-pressed={keywordsOnly} disabled={addingQuestion} onClick={() => setDisplay(keywordsOnly ? 'full' : 'keywords')}>
              키워드만 보기<span aria-hidden="true"/>
            </button>
          </div></>}
        </div>}
      </div>
      {error && <Notice type="error">{error}</Notice>}
      {tab === 'questions' && full && <Notice>질문은 지원 건마다 {maxInterviewQuestions}개까지 추가할 수 있어요.</Notice>}
      {remaining < 0 && <Notice type="error">{interviewSizeMessage(remaining)}</Notice>}
      {remaining >= 0 && remaining < 128 * 1024 &&
        <Notice>면접 준비 저장 용량이 {remaining.toLocaleString('ko-KR')}바이트 남았어요. 질문과 연습 기록을 합해 2 MiB까지 저장할 수 있어요.</Notice>}
      {tab === 'practice' && submissions.isError && <Notice type="error">서버 제출본을 불러오지 못했어요.{' '}
        <button type="button" className="text-button" onClick={()=>void submissions.refetch()}>다시 불러오기</button>
      </Notice>}
      {record ? <InterviewRecord key={record.id} record={record} application={application} backPath={recordsPath} onChange={onChange}/> :
        tab === 'records' ? <InterviewRecords records={interview.records.map(record => ({record, application}))}
        onOpen={(_, id) => go(root + '/' + id)}/> : tab === 'practice' && loadingSubmissions ?
        <Notice>서버 제출본을 불러오는 중이에요.</Notice> : tab === 'practice' ?
        <InterviewSetup key={practiceMode} application={application} designated={designated} questions={questions}
          initialMode={practiceMode === 'materials' ? 'materials' : 'expected'} expired={query.has('expired')}
          questionsPath={questionsPath} readHistory={writing?.history} onStart={session => onPracticeStart({...session,roundId:round?.id})}/> :
        <div className="interview-desk">
          <InterviewMaterials application={application} submissions={submissions} designated={designated} source={source} onSelect={setSource}
            api={api} round={round}
            openInsight={openInsight} onOpenSettings={onOpenSettings} open={panelOpen} setOpen={setPanelOpen}
            resume={api && !offline ? resume : null} onResume={editResume} onEssay={editEssay}/>
          {showingSuggestions ? <InterviewSuggestions key={JSON.stringify([serverId, round?.id, preparation.reloadCount])}
            api={api} applicationId={serverId} round={round} limit={Math.max(0, maxInterviewQuestions - interview.questions.length - (addingQuestion && (editing.prompt || editing.answer) ? 1 : 0))}
            submissions={submissions} count={designated.filter(answer => answer.text?.trim()).length} resume={resume}
            onResume={editResume} onEssay={editEssay} onPortfolio={editPortfolio} onAdd={applySuggestions} onSource={showSource}
            congratulation={previous && !candidates.length && previous.title + ' 합격을 축하해요!'}/> :
          expanded ? <InterviewAnswers questions={questions} onSelect={select}/> :
          <ol className="interview-question-sheet" aria-label="예상 질문 목록">
            {questions.map((item, index) => <li key={item.id}>
              {!addingQuestion && item.id === question.id ? renderAnswer(index + 1) :
                <button type="button" className="interview-question-preview" onClick={() => select(item.id)}>
                  <span className="interview-card-title"><span className="interview-number">{index + 1}</span>
                    <strong>{item.prompt}</strong>
                    {item.hasRecording && <AudioLines className="answer-audio" size={17} role="img" aria-label="녹음 있음"/>}
                    <ChevronRight size={15} aria-hidden="true"/>
                  </span>
                  {keywordsOnly ? <FlowKeywords keywords={item.answerFlow}/> : <span className="interview-preview-answer">
                    {item.answer.trim() || (item.hasRecording ? '녹음한 답변' : '답변 미작성')}
                  </span>}
                </button>}
            </li>)}
            {addingQuestion && <li>{renderAnswer(total + 1)}</li>}
          </ol>}
          {!showingSuggestions && !question && !addingQuestion && <div className="interview-question-empty">
            <MessageSquare size={24} aria-hidden="true"/>
            <h3>{previous && !candidates.length ? previous.title + ' 합격을 축하해요!' : '아직 예상 질문이 없어요.'}</h3>
            <button className="career-button primary" type="button" disabled={full} ref={addButton} onClick={addQuestion}><Plus size={16}/>첫 질문 추가</button>
          </div>}
        </div>}

    </div>
    {dialog?.type === 'documents' && <SubmissionDocuments application={application} initialSection={dialog.section} onClose={closeDialog}/>}
    {candidates.length > 0 && <ImportInterviewQuestions previous={previous} round={round} questions={candidates}
      interview={interview} onClose={() => navigate(questionsPath, {replace:true})}
      onImport={next => {
        onChange(() => next);
        preparation.flush().catch(() => {});
        navigate(questionsPath, {replace:true});
      }}/>}
    {dialog?.type==='delete' && dialog.questionId === question?.id && <Modal title="질문 삭제" onClose={closeDialog}><p>이 질문과 녹음을 삭제할까요?</p>
      <div className="form-actions"><button className="button" onClick={closeDialog}>취소</button><button className="button danger" onClick={removeQuestion}>삭제</button></div></Modal>}

    {dialog?.type === 'order' && <InterviewQuestionOrder questions={questions} onClose={closeDialog} onApply={ids => {
      onChange(current => reorderInterviewQuestions(current, ids));
      preparation.flush().catch(() => {});
      if (question && query.get('question') !== question.id) {
        navigate(path({...active, ...(openInsight && {panel:'insight'})}), {replace:true});
      }
      closeDialog();
    }}/>}
    {dialog?.type === 'pdf' && <InterviewPdf title={interviewTitle(application)} round={round} questions={questions} onClose={closeDialog}/>}

    {dialog?.type === 'audio' && dialog.questionId === question?.id && <AnswerRecording key={question.id + ':' + (serverId ?? '')}
      prompt={question.prompt} answerFlow={question.answerFlow} server={recordingServer} onClose={closeDialog}/>}
  </>;
}

function InterviewRecord({application, record, backPath, onChange}) {
  const [index, setIndex] = useState(0);
  const question = record.questions[index];
  return <section className="practice-record career-sheet" aria-label="면접 연습 기록">
    <div className="practice-record-meta">
      <a className="career-button" href={backPath}><ArrowLeft size={14}/>기록 목록</a>
      <span>{application.company} · {practiceModeLabels[record.mode || 'expected']} · {recordDate(record.createdAt)} · {timecode(record.duration)}</span>
    </div>
    <div className="practice-record-nav">
      <span className="practice-record-position">질문 {index + 1} / {record.questions.length}</span>
      {record.questions.length > 1 && <div>
        <button className="career-button" disabled={index === 0} onClick={() => setIndex(index - 1)}>이전</button>
        <button className="career-button" disabled={index === record.questions.length - 1} onClick={() => setIndex(index + 1)}>다음</button>
      </div>}
    </div>
    <progress aria-label="연습 기록 순서" max={record.questions.length} value={index+1}/>
    <h2>{question.prompt}</h2>
    <label htmlFor="practice-note">다음 연습에서 확인할 것</label>
    <textarea id="practice-note" maxLength={12000} value={record.note} onChange={event => {
      const note = event.target.value;
      onChange(previous => ({...previous, records: previous.records.map(item => item.id === record.id ? {...item, note} : item)}));
    }}/>
    <div className="practice-controls">
      <a className="career-button primary" href={'/interviews/' + application.id + '?tab=practice&mode=' + (record.mode || 'expected')}>다시 연습</a>
      <a className="career-button" href={writingPath(application)}>자소서 확인</a>
    </div>
  </section>;
}
