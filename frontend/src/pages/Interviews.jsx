import {useQuery} from '@tanstack/react-query';
import {ServerState} from '../components/ServerState.jsx';
import {leaveInterview, interviewApi, interviewListOptions, interviewList} from '../interview-query.js';
import React, {useEffect, useMemo, useState} from 'react';
import {ArrowLeft, ArrowRight, CalendarDays, Mic, Plus, Trash2} from 'lucide-react';
import {Field, Modal, Notice} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import AnswerRecording from '../components/AnswerRecording.jsx';
import InterviewSetup from '../components/InterviewSetup.jsx';
import {serverRequest} from '../server-api.js';
import {ensureQuestionSynced, recordingApi} from '../recording-api.js';
import {interviewFor, patchInterviewQuestion, addQuestionFromDraft, materialAnswers, materialsBesideEditor, practiceModeLabels, timecode} from '../interview.js';
import {applicationSubmissionsPath, writingPath, answerLabel} from '../model.js';
import {submissionsKey,writingApi} from '../writing-query.js';
import {todayKey} from '../schedule.js';
import {EventForm} from './Applications.jsx';

const timeLabel = (day, time) => new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC',
}).format(new Date(day)) + (time ? ' · ' + time : '');
const recordDate = value => new Date(value).toLocaleDateString('ko-KR', {month: '2-digit', day: '2-digit'});


function plannedInterviews(application) {
  const today = todayKey();
  const events = application.events.filter(event => event.type === '면접');
  const dated = events.filter(event => event.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const active = [...dated.filter(event => (event.endDate || event.date) >= today), ...events.filter(event => !event.date)];
  return active.length ? active : dated.slice(-1);
}

export function interviewTitle(application) {
  return application.company + ' · ' + (plannedInterviews(application)[0]?.title || '면접 준비');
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

export function Interviews({store, navigate, query, onApplicationChange, onInterviewChange, schedules}) {
  const [adding, setAdding] = useState(false);
  const {applications} = store;
  const api=useMemo(()=>interviewApi(serverRequest()),[]);
  const listQuery=useQuery(interviewListOptions(api));
  const summaries=interviewList(applications,listQuery.data || []);
  const records=summaries.flatMap(({application,records})=>records.map(record=>({application,record})))
    .sort((a,b)=>b.record.createdAt.localeCompare(a.record.createdAt));
  const planned=summaries.map(summary=>({...summary,events:plannedInterviews(summary.application)}))
    .filter(({application,events,questionCount})=>events.length || questionCount ||
      ['서류 전형','작성 중','최종 면접','기술 면접'].includes(application.status));
  const tab = query.get('tab') === 'records' ? 'records' : 'planned';
  const recordsPath = '/interviews?tab=records';
  const opened = tab === 'records' && records.find(({application, record}) =>
    application.id === query.get('application') && record.id === query.get('record'));
  const open = (id, record) => navigate(recordsPath + '&' + new URLSearchParams({application: id, record}));

  if(listQuery.isPending || listQuery.isError)return <ServerState query={listQuery} onRetry={listQuery.refetch}/>;
  return <>
    <div className="career-content interview-list">
      <h1 className="visually-hidden">면접 준비</h1>
      <div className="interview-list-toolbar">
        <nav className="career-tabs" aria-label="면접 준비 보기">
          <a href="#/interviews" aria-current={tab === 'planned' ? 'page' : undefined}>준비 목록 <span>{planned.length}</span></a>
          <a href={'#' + recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>연습 기록</a>
        </nav>
        <button className="career-button primary near-action" onClick={() => applications.length ? setAdding(true) : navigate('/posting')}>
          <Plus size={15} aria-hidden="true"/>{applications.length ? '면접 추가' : '공고 등록'}
        </button>
      </div>
      {tab === 'planned' ? <>
        <section className="interview-cards" aria-label="준비할 면접">
          {planned.map(({application, events, questionCount}) => {
            const count = questionCount;
            return <article className="interview-card" key={application.id}>
              <div className="interview-card-identity">
                <h2>{application.company}</h2><p>{application.role}</p>
                {count > 0 && <small>예상 질문 {count}개</small>}
              </div>
              <div className="interview-card-schedule">
                <CalendarDays size={17} strokeWidth={1.65} aria-hidden="true"/>
                <ul>{events.length ? events.map(event => <li key={event.id}>
                  <strong>{event.title}</strong>
                  <span>{event.date ? timeLabel(event.date, event.time) : '날짜 미정'}</span>
                </li>) : <li><strong>{application.status}</strong><span>일정 미정</span></li>}</ul>
              </div>
              <a className="career-button interview-open" href={'#/interviews/' + application.id}
                aria-label={application.company + ' 면접 준비하기'}>준비하기<ArrowRight size={14}/></a>
            </article>;
          })}
          {!planned.length && <p className="career-empty-copy">예정된 면접이 없어요.</p>}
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

export function InterviewDetail({application, record, query, navigate, onChange, onPracticeStart, storageError, sync, preparation}) {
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
  const [addingQuestion,setAddingQuestion]=useState(false);
  const [draft,setDraft]=useState({prompt:'',basis:'',answer:''});
  const [promptInputs,setPromptInputs]=useState({});
  const [materialsOpen,setMaterialsOpen]=useState(materialsBesideEditor);
  const showEditor=()=>{if(!materialsBesideEditor())setMaterialsOpen(false);};
  useEffect(()=>{setPromptInputs({});setAddingQuestion(false);},[preparation.reloadCount]);
  // 서버에 저장한 질문의 녹음만 다룬다.
  const loggedIn = Boolean(sync);
  const send = useMemo(() => loggedIn ? serverRequest() : null, [loggedIn]);
  const serverId = loggedIn && !application.example ? application.server?.id : undefined;
  const submissionApi=useMemo(()=>send&&writingApi(send),[send]);
  const submissions=useQuery({
    queryKey: submissionsKey(serverId),
    queryFn: () => submissionApi.submissions(serverId),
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
  function select(id) {setAddingQuestion(false); showEditor(); go(root + '?question=' + encodeURIComponent(id));}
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
      const link=event.target.closest('a[href^="#/interviews/"]');
      if(!link)return;
      event.preventDefault();
      setAddingQuestion(false); go(link.getAttribute('href').slice(1));
    }}>
      <div className="interview-context">
        <h1>{application.company}</h1>
        <p>{[application.role, plannedInterviews(application)[0]?.title].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="interview-list-toolbar">
        <nav className="career-tabs" aria-label="면접 준비">
          <a href={'#' + questionsPath} aria-current={tab === 'questions' ? 'page' : undefined}>예상 질문</a>
          <a href={'#' + practicePath} aria-current={tab === 'practice' ? 'page' : undefined}>
            <Mic size={14} aria-hidden="true"/>AI 모의면접
          </a>
          <a href={'#' + recordsPath} aria-current={tab === 'records' ? 'page' : undefined}>기록</a>
        </nav>
        {tab !== 'practice' && <button className="career-button near-action" aria-expanded={materialsOpen} onClick={() => setMaterialsOpen(value=>!value)}>자료</button>}
      </div>
      {error && <Notice type="error">{error}</Notice>}
      {submissions.isError && <Notice type="error">서버 제출본을 불러오지 못했어요.{' '}
        <button type="button" className="text-button" onClick={()=>void submissions.refetch()}>다시 불러오기</button>
      </Notice>}
      {record ? <InterviewRecord key={record.id} record={record} application={application} backPath={recordsPath} onChange={onChange}/> :
        tab === 'records' ? <InterviewRecords records={interview.records.map(record => ({record, application}))}
        onOpen={(_, id) => go(root + '/' + id)}/> : tab === 'practice' && loadingSubmissions ?
        <Notice>서버 제출본을 불러오는 중이에요.</Notice> : tab === 'practice' ?
        <InterviewSetup key={practiceMode} application={application} designated={designated} questions={interview.questions}
          initialMode={practiceMode === 'materials' ? 'materials' : 'expected'} expired={query.has('expired')}
          questionsPath={questionsPath} onStart={onPracticeStart}/> :
        <div className={'interview-workspace' + (materialsOpen ? ' with-materials' : '')}>
          <aside className="interview-questions">
            <div className="interview-question-header"><h2>질문 <span>{interview.questions.length}</span></h2>
              <button className="career-button" onClick={()=>{preparation.flush().catch(()=>{});setDraft({prompt:'',basis:'',answer:''});setAddingQuestion(true);showEditor();}}><Plus size={13}/>질문</button>
            </div>
            <ol>{interview.questions.map((item,index)=><li key={item.id}>
              <button aria-current={!addingQuestion && item.id===question?.id ? 'true' : undefined} onClick={()=>select(item.id)}>
                <span>{String(index+1).padStart(2,'0')}</span>{item.prompt}
              </button></li>)}</ol>
          </aside>
          {question || addingQuestion ? <section className="interview-answer" aria-label="질문 편집">
            <Field label="질문"><textarea aria-label="질문" className="interview-prompt" autoFocus={addingQuestion} rows={2} maxLength={1000}
              value={addingQuestion ? draft.prompt : promptInputs[question.id] ?? question.prompt}
              onChange={event=>{
                const prompt=event.target.value;
                if(addingQuestion){
                  setDraft(current=>({...current,prompt}));
                  const next=addQuestionFromDraft(interview,{...draft,prompt});
                  if(next){onChange(()=>next);setAddingQuestion(false);go(root+'?question='+encodeURIComponent(next.questions.at(-1).id));}
                }else{
                  setPromptInputs(current=>({...current,[question.id]:prompt}));
                  if(prompt.trim())updateQuestion({prompt});
                }
              }}/></Field>
            <Field label="참고 내용"><input maxLength={200} value={addingQuestion ? draft.basis : question.basis}
              onChange={event=>addingQuestion ? setDraft(current=>({...current,basis:event.target.value})) : updateQuestion({basis:event.target.value})}/></Field>
            {!addingQuestion && question.basis && <button className="interview-basis" onClick={()=>setMaterialsOpen(true)}>자소서 보기</button>}
            <div className="interview-answer-heading"><label htmlFor="interview-answer">답변</label>
              <span role="status">{preparation.error ? '저장 실패' : preparation.saving ? '저장 중' : ''}</span>
              <button className="career-button" disabled={addingQuestion || !recordingServer} onClick={()=>setDialog('audio')}><Mic size={16}/>녹음</button>
            </div>
            <textarea id="interview-answer" maxLength={12000} value={addingQuestion ? draft.answer : question.answer}
              onChange={event=>addingQuestion ? setDraft(current=>({...current,answer:event.target.value})) : updateQuestion({answer:event.target.value})}/>
            {!addingQuestion && <button className="career-button interview-delete" onClick={()=>setDialog('delete')}><Trash2 size={14}/>질문 삭제</button>}
          </section> : <section className="interview-answer interview-answer-empty"><p>예상 질문을 추가해 주세요.</p></section>}
          {materialsOpen && <aside className="interview-material-panel" aria-label="제출본 자소서">
            <div className="interview-material-heading"><h2>자소서</h2><button className="career-button" onClick={()=>setMaterialsOpen(false)}>닫기</button></div>
            <a href={'#/application/'+application.id}>채용 공고 · {application.company}</a>
            {loadingSubmissions ? <Notice>제출본을 불러오는 중이에요.</Notice> : designated.length ? designated.map(answer=><section key={answer.questionId}>
              <h3>문항 {answer.number} · {answer.title || answerLabel(answer.label)}</h3><p>{answer.text}</p>
            </section>) : <Notice>참고할 제출본이 설정되지 않았어요.<br/><a href={'#'+applicationSubmissionsPath(application.id)}>제출본 설정하러 가기</a></Notice>}
          </aside>}
        </div>}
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
