import {useQuery} from '@tanstack/react-query';
import {ServerState} from '../components/ServerState.jsx';
import {leaveInterview, interviewApi, interviewListOptions, interviewList, plannedInterviews} from '../interview-query.js';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, ChevronRight, Mic, Pencil, Plus, Trash2} from 'lucide-react';
import {BackLink, IconButton, Modal, Notice} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import AnswerRecording from '../components/AnswerRecording.jsx';
import InterviewSetup from '../components/InterviewSetup.jsx';
import {serverRequest} from '../server-api.js';
import {ensureQuestionSynced, recordingApi} from '../recording-api.js';
import {interviewFor, patchInterviewQuestion, addQuestionFromDraft, materialAnswers, interviewDirectory, settlePrompt, practiceModeLabels, timecode} from '../interview.js';
import {routeId} from '../applications-query.js';
import {applicationSubmissionsPath, writingPath, answerLabel, postingSections, safeUrl} from '../model.js';
import {submissionsKey,writingApi} from '../writing-query.js';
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

function NextInterview({application, event}) {
  const date = new Date(event.date + 'T12:00:00');
  return <article className="interview-next">
    <time dateTime={event.date} className="interview-date-tile">
      <small>{date.getMonth() + 1}월</small><b>{date.getDate()}</b>
      <span>{date.toLocaleDateString('ko-KR', {weekday: 'long'})}</span>
    </time>
    <div className="interview-next-copy"><p>다가오는 면접</p><h2>{application.company} · {event.title}</h2>
      <span>{[application.role, event.time].filter(Boolean).join(' · ')}</span>
    </div>
    <a className="career-button primary" href={'#/interviews/' + application.id}>면접 준비하기<ArrowRight size={15}/></a>
  </article>;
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

  if(listQuery.isPending || listQuery.isError)return <ServerState query={listQuery} onRetry={listQuery.refetch}/>;
  return <>
    <div className="career-content interview-list">
      <header className="interview-page-title"><h1>면접 준비</h1>
        <button className="career-button primary" onClick={() => applications.length ? setAdding(true) : navigate('/posting')}>
          <Plus size={16} aria-hidden="true"/>{applications.length ? '면접 추가' : '공고 등록'}
        </button>
      </header>
      <nav className="career-tabs" aria-label="면접 준비 보기">
        <a href="#/interviews" aria-current={tab === 'planned' ? 'page' : undefined}>준비 목록</a>
        <a href={'#' + recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>연습 기록</a>
      </nav>
      {tab === 'planned' ? <>
        {upcoming && <NextInterview application={upcoming.application} event={upcoming.next}/>}
        <section className="interview-directory" aria-label="준비 중인 회사">
          <h2>준비 중인 회사 <small>{companies.length}</small></h2>
          {companies.length ? <ul>{companies.map(({application, events, questionCount}) => <li key={application.id}>
            <a href={'#/interviews/' + application.id} aria-label={application.company + ' · ' + application.role + ' 면접 준비하기'}>
              <span className="interview-initial" aria-hidden="true">{Array.from(application.company)[0]}</span>
              <span className="interview-company"><strong>{application.company}</strong><small>{application.role}</small></span>
              <span className="interview-dates">{events.length ? events.map(event => <span key={event.id}>
                {event.title}<small>{event.date ? timeLabel(event.date, event.time) : '날짜 미정'}</small>
              </span>) : '일정 미정'}</span>
              <span className="interview-count">예상 질문 {questionCount}개</span><ChevronRight className="interview-chevron" size={16}/>
            </a>
          </li>)}</ul> : <p className="career-empty-copy">예정된 면접이 없어요.</p>}
        </section>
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

function QuestionReference({question, onChange}) {
  const [open, setOpen] = useState(false);
  if (!question.basis && !open) return null;
  return <details className="interview-question-reference" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>이 질문의 참고 내용</summary>
    <textarea aria-label="이 질문의 참고 내용" maxLength={200} value={question.basis}
      onChange={event => onChange({basis: event.target.value})}/>
  </details>;
}

function SourceChoices({source, onSelect, className}) {
  return [['essay', '자소서'], ['company', '회사정보']].map(([value, label]) =>
    <button type="button" key={value} className={className} aria-pressed={source === value}
      onClick={() => onSelect(value)}>{label}</button>);
}

function InterviewMaterials({application, submissions, designated, panelRef, question, onQuestionChange, source, onSelect}) {
  const sections = postingSections(application).filter(section => section.body.trim());
  const url = safeUrl(application.url);
  return <aside ref={panelRef} className="interview-source" aria-label="자소서 및 회사정보" tabIndex={-1}>
    <div className="interview-source-types" role="group" aria-label="자료 종류">
      <SourceChoices source={source} onSelect={onSelect}/>
    </div>
    <div className="interview-source-body" key={source}>
      {source === 'company' ? <>
        <section><h3>{application.company} · {application.role}</h3>
          <a href={'#/application/' + application.id}>공고 상세 보기</a>
          {url && <a href={url} target="_blank" rel="noopener noreferrer">원본 공고 열기</a>}
        </section>
        {sections.map(section => <section key={section.id}><h3>{section.title}</h3><p>{section.body}</p></section>)}
        {application.sourceText && <section><h3>공고 원문</h3><p>{application.sourceText}</p></section>}
      </> : submissions.isPending ? <Notice>제출본을 불러오는 중이에요.</Notice> :
        submissions.isError ? <Notice type="error">제출본을 불러오지 못했어요.{' '}
          <button className="text-button" onClick={() => void submissions.refetch()}>다시 불러오기</button>
        </Notice> : designated.length ? designated.map(answer => <section key={answer.questionId}>
          <h3>문항 {answer.number} · {answer.title || answerLabel(answer.label)}</h3><p>{answer.text}</p>
        </section>) : <section><p>설정한 제출본이 없어요.</p>
          <a href={'#' + applicationSubmissionsPath(application.id)}>제출본 설정하러 가기</a></section>}
    </div>
    {question && <QuestionReference key={question.id} question={question} onChange={onQuestionChange}/>}
  </aside>;
}

export function InterviewDetail({application, record, query, navigate, onChange, onPracticeStart, sync, preparation}) {
  const interview = interviewFor(application);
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
  const answerPanel = useRef(null);
  const sourcePanel = useRef(null);
  const [source, setSource] = useState('essay');
  const editButton = useRef(null);
  const promptInput = useRef(null);
  const settledEdit = useRef(null);
  const addButton = useRef(null);
  const addingQuestion = editing?.adding === true;
  useEffect(() => { setEditing(null); }, [preparation.reloadCount, query.get('question'), tab]);
  const event = plannedInterviews(application, todayKey())[0];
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
      return {...api,upload:async blob=>{await api.upload(blob);preparation.recordingChanged(question.id,true);},
        remove:async()=>{await api.remove();preparation.recordingChanged(question.id,false);}};
    })(),
    ensureQuestionSynced: () => ensureQuestionSynced({questionId: question.id, flush:sync.flush, saved:sync.saved}),
  } : null;

  function go(path) {leaveInterview(preparation.flush,navigate,path);}
  function select(id) {setEditing(null); go(root + '?question=' + encodeURIComponent(id));}
  function finishPrompt(selectNew = true) {
    if (!editing || settledEdit.current === editing) return;
    const prompt = settlePrompt(editing.prompt, addingQuestion ? '' : question.prompt);
    if (addingQuestion && !prompt) return;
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
  function jumpTo(ref) {
    ref.current?.focus({preventScroll: true});
    ref.current?.scrollIntoView({block: 'start'});
  }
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
  const designated = materialAnswers(submissions.data??[]);
  const practiceMode = query.get('mode') || (designated.length ? 'materials' : 'expected');

  return <>
    <div className="career-content interview-content" onClickCapture={event => {
      const link=event.target.closest('a[href^="#/"]');
      if(!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
      event.preventDefault();
      setEditing(null); go(link.getAttribute('href').slice(1));
    }}>
      <BackLink to="/interviews" className="interview-back">면접 준비 목록</BackLink>
      <header className="interview-page-title"><div><h1>{application.company}</h1>
        <p>{[application.role, event?.title, event?.date && timeLabel(event.date, event.time)].filter(Boolean).join(' · ')}</p>
      </div></header>
      <div className="interview-list-toolbar">
        <nav className="career-tabs" aria-label="면접 준비">
          <a href={'#' + questionsPath} aria-current={tab === 'questions' ? 'page' : undefined}>예상 질문</a>
          <a href={'#' + practicePath} aria-current={tab === 'practice' ? 'page' : undefined}>
            <Mic size={14} aria-hidden="true"/>AI 모의면접
          </a>
          <a href={'#' + recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>기록</a>
        </nav>
      </div>
      {error && <Notice type="error">{error}</Notice>}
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
        <>
          <nav className="interview-jump" aria-label="작업 위치">
            <button className="career-button" onClick={() => jumpTo(answerPanel)}><Pencil size={14}/>답변 작성</button>
            <SourceChoices className="career-button" source={source} onSelect={value => {
              setSource(value);
              jumpTo(sourcePanel);
            }}/>
          </nav>
          <div className="interview-desk">
            <aside className="interview-questions">
              <div className="interview-question-header"><h2>예상 질문 <span>{interview.questions.length}</span></h2>
                <button type="button" className="icon-button" ref={addButton} title="질문 추가" aria-label="질문 추가"
                  onClick={() => setEditing({adding: true, prompt: '', answer: ''})}><Plus size={17}/></button>
              </div>
              <ol>{interview.questions.map((item, index) => <li key={item.id}>
                <button aria-current={!addingQuestion && item.id === question?.id ? 'true' : undefined} onClick={() => select(item.id)}>
                  <span>{String(index + 1).padStart(2, '0')}</span>{item.prompt}
                </button></li>)}</ol>
              <select className="interview-picker" aria-label="예상 질문 선택" value={addingQuestion ? '' : question?.id || ''}
                disabled={!interview.questions.length} onChange={event => select(event.target.value)}>
                {(addingQuestion || !question) && <option value="" disabled>{addingQuestion ? '새 질문' : '등록한 질문이 없어요'}</option>}
                {interview.questions.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {item.prompt}</option>)}
              </select>
            </aside>
            <section ref={answerPanel} tabIndex={-1} className="interview-answer" aria-label="답변 작성">
              {question || addingQuestion ? <>
                <div className="interview-answer-head">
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
                        if (editing.prompt.trim() || !addingQuestion) requestAnimationFrame(() => editButton.current?.focus());
                      }
                    }}/> : <h2>{question.prompt}</h2>}
                  <div className="interview-answer-tools"><span>{(addingQuestion ? editing.answer : question.answer).length}자</span>
                    <span role="status">{preparation.error ? '저장 실패' : preparation.saving ? '저장 중' : ''}</span>
                    <div><IconButton label="녹음" disabled={addingQuestion || !recordingServer} onClick={() => setDialog('audio')}><Mic size={16}/></IconButton>
                      <button type="button" ref={editButton} className="icon-button" aria-label="질문 수정" title="질문 수정" disabled={Boolean(editing)}
                        onClick={() => setEditing({prompt: question.prompt})}><Pencil size={16}/></button>
                      <IconButton label="질문 삭제" disabled={addingQuestion} onClick={() => setDialog('delete')}><Trash2 size={16}/></IconButton>
                    </div>
                  </div>
                </div>
                <textarea id="interview-answer" aria-label="답변" placeholder="답변을 입력하세요" maxLength={12000}
                  value={addingQuestion ? editing.answer : question.answer} onChange={event => addingQuestion
                    ? setEditing({...editing, answer: event.target.value}) : updateQuestion({answer: event.target.value})}/>
              </> : <p className="career-empty-copy">예상 질문을 추가해 주세요.</p>}
            </section>
            <InterviewMaterials application={application} submissions={submissions} designated={designated} panelRef={sourcePanel} source={source} onSelect={setSource}
              question={addingQuestion ? null : question} onQuestionChange={updateQuestion}/>
          </div>
        </>}

    </div>
    {dialog==='delete' && <Modal title="질문 삭제" onClose={()=>setDialog('')}><p>이 질문과 녹음을 삭제할까요?</p>
      <div className="form-actions"><button className="button" onClick={()=>setDialog('')}>취소</button><button className="button danger" onClick={removeQuestion}>삭제</button></div></Modal>}

    {dialog === 'audio' && question && <AnswerRecording key={question.id + ':' + (serverId ?? '')}
      server={recordingServer} onClose={() => setDialog('')}/>}
  </>;
}

function InterviewRecord({application, record, backPath, onChange}) {
  const [index, setIndex] = useState(0);
  const question = record.questions[index];
  return <section className="practice-record career-sheet" aria-label="면접 연습 기록">
    <div className="practice-record-meta">
      <a className="career-button" href={'#' + backPath}><ArrowLeft size={14}/>기록 목록</a>
      <span>{application.company} · {practiceModeLabels[record.mode || 'expected']} · {recordDate(record.createdAt)} · {timecode(record.duration)}</span>
    </div>
    <div className="practice-record-nav">
      <span className="dashboard-stage accented">질문 {index + 1} / {record.questions.length}</span>
      {record.questions.length > 1 && <div>
        <button className="career-button" disabled={index === 0} onClick={() => setIndex(index - 1)}>이전</button>
        <button className="career-button" disabled={index === record.questions.length - 1} onClick={() => setIndex(index + 1)}>다음</button>
      </div>}
    </div>
    <h2>{question.prompt}</h2>
    <label htmlFor="practice-note">다음 연습에서 확인할 것</label>
    <textarea id="practice-note" maxLength={12000} value={record.note} onChange={event => {
      const note = event.target.value;
      onChange(previous => ({...previous, records: previous.records.map(item => item.id === record.id ? {...item, note} : item)}));
    }}/>
    <div className="practice-controls">
      <a className="career-button primary" href={'#/interviews/' + application.id + '?tab=practice&mode=' + (record.mode || 'expected')}>다시 연습</a>
      <a className="career-button" href={'#' + writingPath(application)}>자소서 확인</a>
    </div>
  </section>;
}
