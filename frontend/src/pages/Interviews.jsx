import {clickedRoute} from '../navigation.js';
import {useQuery} from '@tanstack/react-query';
import {ServerState} from '../components/ServerState.jsx';
import {leaveInterview, interviewRemainingBytes, interviewSizeMessage, interviewApi, interviewListOptions, interviewList, plannedInterviews} from '../interview-query.js';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, AudioLines, Building2, CalendarDays, ChevronRight, FileText, MessageSquare, Mic, PanelRightClose, PanelRightOpen, Pencil, Plus, Trash2} from 'lucide-react';
import {BackLink, IconButton, Modal, Notice} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import AnswerRecording from '../components/AnswerRecording.jsx';
import {AnswerFlow, FlowKeywords} from '../components/AnswerFlow.jsx';
import InterviewSetup from '../components/InterviewSetup.jsx';
import {serverRequest} from '../server-api.js';
import {ensureQuestionSynced, recordingApi} from '../recording-api.js';
import {interviewFor, patchInterviewQuestion, maxInterviewQuestions, addQuestionFromDraft, materialAnswers, interviewDirectory, settlePrompt, practiceModeLabels, timecode} from '../interview.js';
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
  return application.company + ' · ' + (plannedInterviews(application, todayKey())[0]?.title || '면접 준비');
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
  return <Modal title="면접 추가" onClose={onClose} className="interview-modal">
    <EventForm fixedType="면접" allowUndated submitDisabled={!id} onClose={onClose} onSubmit={event => onSave(id, event)}>
      <Dropdown field label="지원 건" value={id} placeholder="지원 건 선택" onChange={setId}
        options={applications.map(item => ({value: item.id, label: item.company + ' · ' + item.role}))}/>
    </EventForm>
  </Modal>;
}

function InterviewSpotlight({company, hasApplications, onAdd}) {
  const application = company?.application;
  const next = company?.next;
  const path = application && '/interviews/' + application.id;
  return <section className="interview-spotlight" aria-labelledby="interview-focus-title">
    <svg className="interview-sound-art" viewBox="0 0 270 160" aria-hidden="true">
      {Array.from({length:15},(_,i)=><path key={i} d={`M0 85 C80 ${95-i*4} 93 ${i*12} 149 75 S219 ${122-i*12} 282 ${10+i*5}`}/>)}
    </svg>
    <p className="interview-focus-label"><Mic size={15} aria-hidden="true"/>{next ? '다가오는 면접' : application ? '준비 중인 면접' : '첫 면접 준비'}
      {next && <b>{next.date < todayKey() ? '진행 중' : untilEvent(next.date,todayKey())}</b>}</p>
    <h2 id="interview-focus-title">{application?.company ?? '어느 회사의 면접을 준비할까요?'}</h2>
    <p className="interview-focus-role">{application ? application.role : hasApplications
      ? '지원한 회사에 면접을 추가하세요. 날짜는 나중에 정해도 돼요.'
      : '지원할 공고를 등록하면 예상 질문과 답변을 준비할 수 있어요.'}</p>
    {next && <p className="interview-focus-date"><CalendarDays size={15} aria-hidden="true"/>
      <span>{next.title} · <time dateTime={next.date}>{timeLabel(next.date, next.time)}</time></span></p>}
    <div className="interview-focus-actions">{path ? <>
      <a className="career-button" href={path}>예상 질문 열기<ArrowRight size={15}/></a>
      <a href={path + '?tab=practice'}>모의면접<ChevronRight size={15}/></a>
    </> : <button className="career-button" onClick={onAdd}>{hasApplications ? '면접 추가' : '공고 등록'}<Plus size={15}/></button>}</div>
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
        <div className={'interview-overview' + (companies.length ? '' : ' is-empty')}>
          <InterviewSpotlight company={upcoming ?? companies[0]} hasApplications={applications.length > 0} onAdd={add}/>
          {companies.length > 0 && <section className="interview-directory" aria-label="준비 중인 회사">
            <h2>준비 중인 회사 <small>{companies.length}</small></h2>
            <ul>{companies.map(({application, events, questionCount}) => <li key={application.id}>
              <a href={'/interviews/' + application.id} aria-label={application.company + ' · ' + application.role + ' 면접 준비하기'}>
                <CompanyInitial company={application.company}/>
                <span className="interview-company"><strong>{application.company}</strong><small>{application.role}</small></span>
                <span className="interview-dates">{events.length ? events.map(event => <span key={event.id}>
                  {event.title}<small>{event.date ? timeLabel(event.date, event.time) : '날짜 미정'}</small>
                </span>) : '일정 미정'}</span>
                <span className="interview-count"><MessageSquare size={14} aria-hidden="true"/>예상 질문 {questionCount}개</span><ChevronRight className="interview-chevron" size={16}/>
              </a>
            </li>)}</ul>
          </section>}
        </div>
        {records.length > 0 && <section className="interview-recent"><h2>최근 연습</h2>
          <InterviewRecords records={records.slice(0, 3)} onOpen={open}/>
        </section>}
      </> : opened ? <InterviewRecord key={opened.application.id + '/' + opened.record.id} {...opened} backPath={recordsPath}
        onChange={action => onInterviewChange(opened.application.id, action)}/> : <InterviewRecords records={records} onOpen={open}/>}
    </div>
    {adding && <AddInterview applications={applications} onClose={() => setAdding(false)} onSave={async (id, event) => {
      await schedules.save(event, applications.find(application => application.id === id));
      setAdding(false);
      if (tab === 'records') navigate('/interviews');
    }}/>}
  </>;
}

function SourceChoices({source, onSelect}) {
  return [['essay', '제출 자소서'], ['company', '회사 정보']].map(([value, label]) =>
    <button type="button" key={value} aria-pressed={source === value}
      onClick={() => onSelect(value)}>{value === 'essay' ? <FileText size={14} aria-hidden="true"/> : <Building2 size={14} aria-hidden="true"/>}{label}</button>);
}

function InterviewMaterials({application, submissions, designated, source, onSelect, onOpenSettings, openInsight}) {
  const [open, setOpen] = useState(() => openInsight || !window.matchMedia('(max-width: 760px)').matches);
  const label = open ? '참고 자료 접기' : '참고 자료 펼치기';
  const sections = postingSections(application).filter(section => section.body.trim());
  const url = safeUrl(application.url);
  return <aside className="interview-source" aria-label="자소서 및 회사정보">
    <button type="button" className="interview-source-toggle" aria-label={label} title={label}
      aria-expanded={open} aria-controls="interview-materials" onClick={() => setOpen(!open)}>
      <span>참고 자료</span>{open ? <PanelRightClose size={17}/> : <PanelRightOpen size={17}/>}
    </button>
    <div id="interview-materials" hidden={!open}>
      <div className="interview-source-types" role="group" aria-label="자료 종류">
        <SourceChoices source={source} onSelect={onSelect}/>
      </div>
      <div className="interview-source-body" key={source}>
        {source === 'company' ? <>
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
            <a href={applicationSubmissionsPath(application.id)}>제출본 설정하러 가기</a></section>}
      </div>
    </div>
  </aside>;
}

export function InterviewDetail({application, record, query, navigate, onChange, onPracticeStart, onOpenSettings, sync, preparation, offline}) {
  const interview = interviewFor(application);
  const total = interview.questions.length;
  const full = total >= maxInterviewQuestions;
  const remaining = interviewRemainingBytes(interview);
  const answered = interview.questions.filter(item => item.hasRecording || item.answer.trim()).length;
  const root = '/interviews/' + application.id;
  const requestedTab = query.get('tab');
  const tab = record ? 'records' : ['practice', 'records'].includes(requestedTab) ? requestedTab : 'questions';
  const question = interview.questions.find(item => item.id === query.get('question')) || interview.questions[0];
  const questionsPath = root + (question ? '?question=' + encodeURIComponent(question.id) : '');
  const practicePath = root + '?tab=practice' + (question ? '&question=' + encodeURIComponent(question.id) : '');
  const recordsPath = root + '?tab=records';
  const [dialog, setDialog] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const openInsight = query.get('panel') === 'insight';
  const [source, setSource] = useState(openInsight ? 'company' : 'essay');
  const editButton = useRef(null);
  const promptInput = useRef(null);
  const settledEdit = useRef(null);
  const addButton = useRef(null);
  const addingQuestion = editing?.adding === true;
  const [display, setDisplay] = useState('full');
  const summary = display === 'summary';
  const keywordsOnly = display === 'keywords';
  const answerInput = useRef(null);
  const focusAnswer = useRef(null);
  function addQuestion() {
    if (full) return;
    setDisplay('full');
    setEditing({adding: true, prompt: '', answer: ''});
  }
  useEffect(() => { setEditing(null); }, [preparation.reloadCount, query.get('question'), tab]);
  useEffect(() => {
    if (summary || !answerInput.current || !question) return;
    if (focusAnswer.current === question.id) {
      focusAnswer.current = null;
      answerInput.current.focus();
    } else if (query.get('question') === question.id) {
      answerInput.current.closest('li')?.scrollIntoView({block: 'nearest'});
    }
  }, [question?.id, summary, tab]);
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

  function go(path) {leaveInterview(preparation.flush,navigate,path);}
  function select(id) {
    focusAnswer.current = keywordsOnly ? null : id;
    if (summary) setDisplay('full');
    setEditing(null);
    go(root + '?question=' + encodeURIComponent(id));
  }
  function finishPrompt(selectNew = true) {
    if (!editing || settledEdit.current === editing) return;
    const prompt = settlePrompt(editing.prompt, addingQuestion ? '' : question.prompt);
    if (addingQuestion && (!prompt || full)) return;
    settledEdit.current = editing;
    if (addingQuestion) {
      const next = addQuestionFromDraft(interview, {prompt, answer: editing.answer});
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
    // 브라우저의 뒤로·앞으로 가기는 제목 입력 칸에서 blur가 발생하기 전에 주소를 바꾼다.
    function saveBeforeHistoryChange() {
      if (document.activeElement !== promptInput.current) return;
      finishPrompt(false);
      preparation.flush().catch(() => {});
    }
    window.addEventListener('popstate', saveBeforeHistoryChange);
    return () => window.removeEventListener('popstate', saveBeforeHistoryChange);
  });
  function updateQuestion(patch) {
    onChange(current => patchInterviewQuestion(current, question.id, patch));
  }
  async function removeQuestion() {
    try {
      // 서버 녹음은 질문을 뺀 면접 준비를 보낼 때 서버가 지운다.

      onChange(current => ({...current, questions: current.questions.filter(item => item.id !== question.id)}));
      go(root);
      setDialog('');
    } catch {
      setError('질문을 삭제하지 못했어요. 다시 시도해 주세요.');
      setDialog('');
    }
  }
  function renderAnswer(number) {
    const answer = addingQuestion ? editing.answer : question.answer;
    return <section className="interview-active-card" aria-label={'질문 ' + number + ' 답변 작성'}>
      <header className="interview-card-header">
        <span className="interview-number">{number}</span>
        {editing ? <textarea ref={promptInput} aria-label="예상 질문" className="interview-prompt" placeholder="질문을 입력하세요"
          autoFocus rows={2} maxLength={1000} value={editing.prompt} onBlur={() => finishPrompt()}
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
          <IconButton label="질문 삭제" onClick={() => setDialog('delete')}><Trash2 size={15}/></IconButton>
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
        <button type="button" className="interview-record-answer" disabled={addingQuestion || !recordingServer} onClick={() => setDialog('audio')}>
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
    <div className={'career-content interview-content' + (tab === 'questions' ? ' is-question-view' : '')} onClickCapture={event => {
      const path = clickedRoute(event);
      if (!path) return;
      event.preventDefault();
      setEditing(null); go(path);
    }}>
      <BackLink to="/interviews" className="interview-back">면접 준비 목록</BackLink>
      <header className="interview-page-title interview-detail-title">
        <CompanyInitial company={application.company}/>
        <div><h1>{application.company}</h1><p>{application.role}</p></div>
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
        <InterviewSetup key={practiceMode} application={application} designated={designated} questions={interview.questions}
          initialMode={practiceMode === 'materials' ? 'materials' : 'expected'} expired={query.has('expired')}
          questionsPath={questionsPath} readHistory={writing?.history} onStart={onPracticeStart}/> :
        <div className="interview-desk">
          <div className="interview-sheet-toolbar">
            <h2>질문 목록</h2>
            {interview.questions.length > 0 && <div className="interview-density" role="group" aria-label="질문 보기">
              <button type="button" aria-pressed={display === 'full'} onClick={() => setDisplay('full')}>전체</button>
              <button type="button" aria-label="키워드만 보기" aria-pressed={keywordsOnly} disabled={addingQuestion}
                onClick={() => setDisplay('keywords')}>키워드</button>
              <button type="button" aria-pressed={summary} disabled={addingQuestion} onClick={() => setDisplay('summary')}>요약</button>
            </div>}
            {(question || addingQuestion) && <button type="button" className="career-button interview-add" ref={addButton} disabled={addingQuestion || full} onClick={addQuestion}>
              <Plus size={16} aria-hidden="true"/>질문 추가
            </button>}
          </div>
          <InterviewMaterials application={application} submissions={submissions} designated={designated} source={source} onSelect={setSource}
            openInsight={openInsight} onOpenSettings={onOpenSettings}/>
          <ol className="interview-question-sheet" aria-label="예상 질문 목록">
            {interview.questions.map((item, index) => <li key={item.id}>
              {!summary && !addingQuestion && item.id === question.id ? renderAnswer(index + 1) :
                <button type="button" className="interview-question-preview" onClick={() => select(item.id)}>
                  <span className="interview-card-title"><span className="interview-number">{index + 1}</span>
                    <strong>{item.prompt}</strong>
                    {item.hasRecording && <AudioLines className="answer-audio" size={17} role="img" aria-label="녹음 있음"/>}
                    <ChevronRight size={15} aria-hidden="true"/>
                  </span>
                  {keywordsOnly ? <FlowKeywords keywords={item.answerFlow}/> : !summary && <span className="interview-preview-answer">
                    {item.answer.trim() || (item.hasRecording ? '녹음한 답변' : '답변 미작성')}
                  </span>}
                </button>}
            </li>)}
            {addingQuestion && <li>{renderAnswer(interview.questions.length + 1)}</li>}
          </ol>
          {!question && !addingQuestion && <div className="interview-question-empty">
            <MessageSquare size={24} aria-hidden="true"/><h3>아직 예상 질문이 없어요.</h3>
            <button className="career-button" type="button" ref={addButton} onClick={addQuestion}><Plus size={16}/>첫 질문 추가</button>
          </div>}
        </div>}

    </div>
    {dialog==='delete' && <Modal title="질문 삭제" onClose={()=>setDialog('')}><p>이 질문과 녹음을 삭제할까요?</p>
      <div className="form-actions"><button className="button" onClick={()=>setDialog('')}>취소</button><button className="button danger" onClick={removeQuestion}>삭제</button></div></Modal>}

    {dialog === 'audio' && question && <AnswerRecording key={question.id + ':' + (serverId ?? '')}
      prompt={question.prompt} answerFlow={question.answerFlow} server={recordingServer} onClose={() => setDialog('')}/>}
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
