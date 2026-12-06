import {serverErrorMessage} from '../server-errors.js';
import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {QuestionSubmissions} from './Editor.jsx';
import {Plus,ChevronRight,Search,ArrowUp,ArrowDown,Trash2,CalendarDays,FileText,Pencil,List,Columns3} from 'lucide-react';
import {BackLink,IconButton,Modal,Field,Notice,Empty,ApplyLink,dateLabel} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import {applicationGroup, dashboardGroups, dashboardRows, dashboardStages} from '../application-dashboard.js';
import './applications-dashboard.css';
import {applicationSubmissionsPath,postingSections,safeUrl,submissionsOpen,uid,writingPath} from '../model.js';
import {applicationEventTypes, saveApplicationEvent, todayKey, validateScheduleItem} from '../schedule.js';
const stageOptions = (application, outcomes) => [...new Set(['관심', '작성 중', ...application.stages, application.status,
  ...outcomes.map(outcome => outcome.name)])];
export function allEvents(application) {
  const {id, company, deadline, deadlineTime, deadlineDetails, events} = application;
  const due = {id: 'deadline-' + id, title: '지원 마감', note: '', ...deadlineDetails,
    type: '마감', date: deadline, time: deadlineTime || '', deadline: true};
  return (deadline ? [due, ...events] : events).map(event => ({...event, applicationId: id, company}));
}
const weekdayLabel = new Intl.DateTimeFormat('ko-KR', {weekday: 'short', timeZone: 'UTC'});
function upcomingEvents(applications, today) {
  return applications.flatMap(allEvents).filter(event => event.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function EditableField({label, value, maxLength, onSave, href}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const button = useRef(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      button.current?.focus();
    }
  }, [editing]);

  async function finish(input, save, fromKeyboard = false) {
    if (saving.current) return;
    const next = input.value.trim();
    restoreFocus.current = fromKeyboard;
    if (save && next && next !== value) {
      saving.current = true;
      setIsSaving(true);
      try {
        await onSave(next);
      } catch {
        return;
      } finally {
        saving.current = false;
        setIsSaving(false);
      }
    }
    setEditing(false);
  }

  return editing ? <input autoFocus aria-label={label} value={draft} readOnly={isSaving} onChange={event => setDraft(event.target.value)} maxLength={maxLength}
    onFocus={event => event.target.select()}
    onBlur={event => finish(event.currentTarget, true)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      finish(event.currentTarget, event.key === 'Enter', true);
    }}/> : <div className="application-edit-field">
      {href && <a href={href} className="application-name" title={value}>{value}</a>}
      <button className={href ? 'application-edit-icon' : 'application-role'} title={href ? label : value} ref={button} aria-label={label + ': ' + value}
    onClick={() => {setDraft(value); setEditing(true);}}>{!href && value}<Pencil size={12} aria-hidden="true"/></button>
    </div>;
}

function StagePicker({application, outcomes, onSave, ...props}) {
  const [draft, setDraft] = useState(null);
  return <Dropdown {...props} value={draft ?? application.status} options={stageOptions(application, outcomes)}
    onChange={value => {
      setDraft(value);
      // 고른 단계를 바로 보이고, 저장이 끝나거나 실패하면 서버 값으로 돌아간다. 실패 안내는 저장 안내 칸이 맡는다.
      const settle = () => setDraft(current => current === value ? null : current);
      void onSave(value).then(settle, settle);
    }}/>;
}

function ApplicationSchedule({application, onSave, onClose, onReload, reloadApplication}) {
  const events = allEvents(application);
  const [event, setEvent] = useState(() => events.length ? null : {});
  const title = event ? event.deadline ? '지원 마감 수정' : event.id ? '일정 수정' : '일정 추가' : application.company + ' 일정';
  return <Modal key={title} title={title}
    onClose={onClose}>
    {event ? <EventForm onReload={event.deadline ? () => reloadApplication(application.id) : onReload} event={event} allowUndated onSubmit={async next => {await onSave(next); onClose();}} onClose={onClose}/> : <>
      <div className="dashboard-schedule-list">
        {events.map(item => <button key={item.id} type="button" onClick={() => setEvent(item)}>
          <span><strong>{item.title}</strong><small>{dateLabel(item.date, item.time)}</small></span><Pencil size={14}/>
        </button>)}
      </div>
      <div className="form-actions"><button className="button primary" onClick={() => setEvent({})}><Plus size={15}/>일정 추가</button></div>
    </>}
  </Modal>;
}

function UpcomingApplications({events}) {
  return <section className="application-upcoming" aria-labelledby="upcoming-title">
    <header><h2 id="upcoming-title">다가오는 일정</h2>
      <a href="#/schedule">전체 일정<ChevronRight size={14}/></a></header>
    {events.length ? <ul>{events.slice(0, 3).map(event => <li key={event.applicationId + '/' + event.id}>
      <a href={event.type === '면접' ? '#/interviews/' + event.applicationId : '#/schedule?date=' + event.date}>
        <time dateTime={event.date}><small>{Number(event.date.slice(5, 7))}월</small><b>{event.date.slice(8)}</b></time>
        <span><strong>{event.company} · {event.title}</strong>
          <small>{weekdayLabel.format(new Date(event.date))}요일{event.time && ' · ' + event.time}</small></span>
      </a>
    </li>)}</ul> : <p>다가오는 지원 일정이 없어요.</p>}
  </section>;
}

function ApplicationRow({application, today, outcomes, onChange, openSchedule}) {
  const schedules = [...application.events].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const future = schedules.filter(event => event.date >= today);
  const next = future[0] || schedules.find(event => !event.date) || schedules.at(-1);
  const interview = future.find(item => item.type === '면접') || schedules.find(item => item.type === '면접' && !item.date);
  const otherInterview = interview && interview.id !== next?.id;
  const remaining = schedules.length - (otherInterview ? 2 : 1);
  const writingLabel = application.questionCount ? '자소서 열기' : '문항 추가';
  const setField = (field, value) => onChange(application.id, {[field]: value});
  return <tr>
    <td className="application-company">
      <EditableField label="회사명 수정" value={application.company} maxLength={100} href={'#/application/' + application.id}
        onSave={value => setField('company', value)}/>
      <EditableField label="직무 수정" value={application.role} maxLength={150} onSave={value => setField('role', value)}/>
    </td>
    <td className="application-schedule">
      <span className="application-mobile-label">일정</span>
      <button className="application-event-button" type="button" aria-label={application.company + ' 일정 수정'}
        onClick={() => openSchedule(application.id)}>
        {next ? <><strong>{dateLabel(next.date, next.time)}</strong>
          <small>{next.title}{!otherInterview && remaining > 0 && ' 외 ' + remaining + '건'}</small>
          {otherInterview && <small className="application-interview-note">{interview.title} · {dateLabel(interview.date)}
            {remaining > 0 && ' 외 ' + remaining + '건'}</small>}
        </> : '일정 없음'}
      </button>
    </td>
    <td className="application-deadline"><span className="application-mobile-label">마감</span>
      {application.deadline ? <time dateTime={application.deadline}>{dateLabel(application.deadline, application.deadlineTime)}</time> : '마감 미정'}
    </td>
    <td className="application-stage">
      <StagePicker className="dashboard-stage-field" application={application} outcomes={outcomes}
        triggerClassName={'application-status tone-' + applicationGroup(application)}
        label={application.company + ' 지원 단계 수정'} onSave={value => setField('status', value)}/>
    </td>
    <td className="application-writing"><a href={'#' + (application.questionCount ? '/write/' : '/posting/') + application.id}
      aria-label={application.company + ' ' + writingLabel}>{writingLabel}<ChevronRight size={14}/></a></td>
  </tr>;
}

function ApplicationBoard({rows, stages, stageGroups}) {
  return <div className="application-board" role="region" aria-label="상태별 지원 보드" tabIndex={0}>
    {stages.map(stage => {
      const items = rows.filter(application => application.status === stage);
      const group = items.length ? applicationGroup(items[0]) : Object.keys(stageGroups).find(key => stageGroups[key].includes(stage));
      return <section className="application-lane" key={stage}>
        <header><h2 className={'application-status tone-' + group}>{stage}</h2>
          <span aria-label={items.length + '건'}>{items.length}</span></header>
        {items.length ? items.map(application => <a key={application.id} className="application-board-card" href={'#/application/' + application.id}>
          <strong>{application.company}</strong><span>{application.role}</span>
          <small><CalendarDays aria-hidden="true" size={14}/>{application.deadline ? '마감 ' + dateLabel(application.deadline) : '마감 미정'}</small>
        </a>) : <p>지원 건 없음</p>}
      </section>;
    })}
  </div>;
}

const sortOptions = [
  {value: 'deadline', label: '마감 임박순'}, {value: 'newest', label: '최근 등록순'}, {value: 'company', label: '회사명순'},
];

export function Applications({view, navigate, onApplicationChange, schedules, outcomes, reloadApplication}) {
  const [layout, setLayout] = useState('list');
  const [group, setGroup] = useState('');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('deadline');
  const [scheduleId, setScheduleId] = useState('');
  useEffect(() => setScheduleId(''), [schedules.reloadCount]);
  const {applications} = view;
  const today = todayKey();
  const events = upcomingEvents(applications, today);
  const stageGroups = dashboardStages(applications, outcomes);
  const stages = [...new Set(Object.values(stageGroups).flat())];
  const shownStages = filter ? [filter] : group ? stageGroups[group] : stages;
  const filtered = dashboardRows(applications, {today, group, status: filter, search, sort});
  const hasFilters = group || filter || search.trim();
  const scheduleApplication = applications.find(application => application.id === scheduleId);

  function selectGroup(next) {
    setGroup(next);
    if (next && filter && !stageGroups[next].includes(filter)) setFilter('');
  }
  function selectStage(next) {
    setFilter(next);
    if (group && next && !stageGroups[group].includes(next)) setGroup('');
  }

  return <>
    <div className="career-content applications-dashboard">
      <header className="application-page-heading">
        <h1>지원 현황</h1>
        <div><a className="career-button" href="#/essay-template"><FileText size={15} aria-hidden="true"/>내 공통 자소서</a>
          <button className="career-button primary" onClick={() => navigate('/posting')}><Plus size={16}/>공고 등록</button></div>
      </header>
      <UpcomingApplications events={events}/>
      <div className="application-tools">
        <div className="application-view-row">
          <div className="application-groups" role="group" aria-label="상태 묶음">
            {dashboardGroups.map(({id, label}) => <button key={id} type="button" aria-pressed={group === id} onClick={() => selectGroup(id)}>
              {label}<span>{id ? applications.filter(application => applicationGroup(application) === id).length : applications.length}</span>
            </button>)}
          </div>
          <div className="application-view-switch" role="group" aria-label="지원 현황 보기">
            <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={15}/>목록</button>
            <button type="button" aria-pressed={layout === 'board'} onClick={() => setLayout('board')}><Columns3 size={15}/>보드</button>
          </div>
        </div>
        <div className="application-filters">
          <label className="dashboard-search"><Search size={16} aria-hidden="true"/>
            <input type="search" aria-label="회사·직무 검색" placeholder="회사·직무 검색" value={search} onChange={event => setSearch(event.target.value)}/>
          </label>
          <Dropdown label="지원 단계 필터" value={filter} options={[{value: '', label: '전체 상태'}, ...stages]} onChange={selectStage}/>
          <Dropdown label="정렬" value={sort} options={sortOptions} onChange={setSort}/>
        </div>
      </div>
      <span className="visually-hidden" role="status">지원 {filtered.length}건</span>
      {filtered.length || (layout === 'board' && applications.length > 0 && !search.trim() && !filter && shownStages.length > 0)
        ? layout === 'board' ? <ApplicationBoard rows={filtered} stages={shownStages} stageGroups={stageGroups}/>
          : <div className="career-sheet application-list-sheet"><table className="application-table">
            <caption className="visually-hidden">지원 목록</caption>
            <thead><tr>{['회사·직무', '일정', '마감', '상태', '자소서'].map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
            <tbody>{filtered.map(application => <ApplicationRow key={application.id} application={application} today={today}
              outcomes={outcomes} onChange={onApplicationChange} openSchedule={setScheduleId}/>)}</tbody>
          </table></div>
        : <div className="career-sheet"><Empty title={hasFilters ? '조건에 맞는 지원이 없어요' : '등록한 지원이 없어요'}
          action={hasFilters && <button className="career-button" onClick={() => {setGroup(''); setFilter(''); setSearch('');}}>필터 초기화</button>}/></div>}
    </div>
    {scheduleApplication && <ApplicationSchedule onReload={schedules.reload} reloadApplication={reloadApplication} application={scheduleApplication} onClose={() => setScheduleId('')}
      onSave={event => event.deadline ? onApplicationChange(scheduleId, current => saveApplicationEvent(current, event), {deadlineChanged: true}) : schedules.save(event, scheduleApplication)}/>}
  </>;
}

export function StageFields({stages, onChange}) {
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
export function EventForm({event, allowUndated = false, fixedType, children, onSubmit, onClose, onReload, submitDisabled = false}) {
  const [data, setData] = useState(() => ({
    id:uid('event'), version:0, title: fixedType || '', type: fixedType || '면접', date: '', time: '', note: '', ...event,
  }));
  const [error, setError] = useState('');
  const [conflict,setConflict]=useState(false);
  const change = (field, value) => setData(current => ({...current, [field]: value}));
  const hasEnd = !event?.deadline && Boolean(event?.endTime || (event?.endDate && event.endDate !== event.date));
  const dateOptional = allowUndated || Boolean(event?.id && !event.date);

  async function submit(formEvent) {
    formEvent.preventDefault();
    if (submitDisabled) return;
    const title = data.title.trim();
    if (!title) {setError('일정 제목을 입력해 주세요.'); return;}
    const {date, time, endTime = '', note, type} = data;
    const endDate = hasEnd && data.endDate ? data.endDate : date;
    if (date) {
      const problem = validateScheduleItem({title, start: date, end: endDate, time, endTime});
      if (problem) {setError(problem); return;}
    }
    try {
    if (data.deadline) await onSubmit({deadline: true, title, date, time: date ? time : '', note});
    else await onSubmit({id: data.id, version:data.version, date, time: date ? time : '', title, type, note,
      ...(date && endDate !== date && {endDate}), ...(date && endTime && {endTime}), ...(data.color && {color: data.color})});
    } catch (cause) {setError(serverErrorMessage(cause));setConflict(cause.status===409);}
  }

  return <form onSubmit={submit}>
    {children}
    <Field label="일정 제목"><input value={data.title} onChange={e => change('title', e.target.value)}
      maxLength={100} required/></Field>
    {!fixedType && !data.deadline && <Dropdown field label="종류" value={data.type}
      options={[...new Set([...applicationEventTypes, data.type])]} onChange={value => change('type', value)}/>}
    <div className="form-grid">
      <Field label={hasEnd ? '시작일' : dateOptional ? '날짜 (선택)' : '날짜'}>
        <input type="date" value={data.date} onChange={e => {
          const date = e.target.value;
          setData(current => ({...current, date, endDate: current.endDate === current.date ? date : current.endDate}));
        }} required={!dateOptional || hasEnd}/>
      </Field>
      <Field label={hasEnd ? '시작 시간' : '시간'}>
        <input type="time" value={data.time} disabled={!data.date} onChange={e => change('time', e.target.value)}/>
      </Field>
    </div>
    {hasEnd && <div className="form-grid">
      <Field label="종료일"><input type="date" value={data.endDate || data.date} onChange={e => change('endDate', e.target.value)} required/></Field>
      <Field label="종료 시간"><input type="time" value={data.endTime || ''} onChange={e => change('endTime', e.target.value)}/></Field>
    </div>}
    <Field label="메모"><textarea value={data.note} onChange={e => change('note', e.target.value)} rows={3}/></Field>
    {error && <Notice type="error">{error}</Notice>}
    {conflict && onReload && <button type="button" className="button" onClick={onReload}>다시 불러오기</button>}
    <div className="form-actions">
      <button type="button" className="button" onClick={onClose}>취소</button>
      <button className="button primary" type="submit" disabled={submitDisabled}>일정 저장</button>
    </div>
  </form>;
}
function useSectionDraft(sections, save) {
  const [draft, setDraft] = useState(null);
  const latest = useRef(null);
  const pending = useRef(null);
  const timer = useRef(null);
  const active = useRef(true);
  const saveRef = useRef(save);
  saveRef.current = save;

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const rows = pending.current;
    if (!rows) return;
    pending.current = null;
    void saveRef.current(rows).then(() => {
      if (latest.current === rows && active.current) {
        latest.current = null;
        setDraft(null);
      }
    }).catch(() => {
      if (latest.current === rows) pending.current = rows;
    });
  }, []);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      flush();
    };
  }, [flush]);

  return {
    sections: draft ?? sections, flush,
    change(id, body) {
      const rows = (latest.current ?? sections).map(section => section.id === id ? {...section, body} : section);
      latest.current = rows;
      pending.current = rows;
      setDraft(rows);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 1000);
    },
  };
}

function PostingImage({applicationId, imageLink}) {
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef(false);
  const renewed = useRef(false);

  async function load() {
    if (request.current) return;
    request.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const link = await imageLink(applicationId);
      setImage(link.url);
    } catch {
      setImage('');
      setFailed(true);
    } finally {
      request.current = false;
      setLoading(false);
    }
  }

  function renew() {
    if (renewed.current) {
      setFailed(true);
      setImage('');
      return;
    }
    renewed.current = true;
    setImage('');
    void load();
  }

  return <details className="image-details" onToggle={event => {
    if (event.currentTarget.open && !image && !failed) void load();
  }}>
    <summary>등록한 공고 이미지</summary>
    {image && <img className="posting-image" src={image} alt="보관한 공고" onError={renew}/>}
    {loading && <Notice>불러오는 중</Notice>}
    {failed && <Notice type="error">공고 이미지를 불러오지 못했어요.{' '}
      <button type="button" className="text-button" onClick={() => {renewed.current = false; void load();}}>다시 시도</button>
    </Notice>}
  </details>;
}

export function Detail({application:a,query,navigate,save,schedules,outcomes,reloadApplication,saveProblem,imageLink}) {
 const[event,setEvent]=useState(null),[procedure,setProcedure]=useState(false),[stages,setStages]=useState([]);
 const[remove,setRemove]=useState(false);
 const sectionDraft=useSectionDraft(postingSections(a),save.sections);
 React.useEffect(()=>setEvent(null),[schedules.reloadCount]);
 const events = allEvents(a).sort((x, y) => x.date.localeCompare(y.date));
 return <><main className="page detail-page">
  <header className="application-header">
   <BackLink className="page-back" to="/applications">지원 현황</BackLink>
   <div className="application-title-row">
    <div><p>{a.company}</p><h1>{a.role}</h1></div>
    <div className="detail-actions">
     <button className="button" onClick={() => navigate('/posting/' + a.id)}>공고 수정</button>
     <button className="button primary" onClick={() => navigate(writingPath(a))}>{a.questions.length ? '자소서 작성' : '문항 추가'}</button>
    </div>
   </div>
   {query.get('image') === 'failed' && <Notice type="error">공고 이미지를 올리지 못했어요</Notice>}
  </header>
  <div className="detail-main">
   <section className="detail-card">
    <div className="section-heading"><h2>공고 내용</h2><ApplyLink url={safeUrl(a.url)} onMissing={() => navigate('/posting/' + a.id)}/></div>
    {sectionDraft.sections.length > 0 && <div className="posting-detail-sections">
     {/* 서버가 저장할 때마다 항목 번호를 새로 매기므로 순번을 키로 써 입력 중인 칸을 유지한다. */}
     {sectionDraft.sections.map((section, index) => <Field label={section.title} key={index}>
      <textarea rows={Math.min(6, Math.max(2, section.body.split('\n').length))} value={section.body}
       onBlur={sectionDraft.flush} onChange={event => sectionDraft.change(section.id, event.target.value)}/>
     </Field>)}
    </div>}
    {a.sourceText && <details className="image-details posting-original"><summary>공고 원문 보기</summary><p>{a.sourceText}</p></details>}
    {a.hasImage && <PostingImage applicationId={a.id} imageLink={imageLink}/>}
    {!sectionDraft.sections.length && !a.sourceText && !a.hasImage && <p className="muted">등록한 공고 내용이 없어요.</p>}
   </section>
   <section className="detail-card">
    <div className="section-heading"><h2>자소서 문항</h2><button className="text-button" onClick={() => navigate('/posting/' + a.id)}>
     <Plus size={15}/>{a.questions.length ? '문항 추가·수정' : '문항 추가'}</button></div>
    {!a.questions.length && <p className="muted">등록한 자소서 문항이 없어요.</p>}
    {a.questions.map((q, i) => <button className="question-link" key={q.id} onClick={() => navigate('/write/' + a.id + '/' + q.id)}>
     <span>Q{i + 1}</span><strong>{q.prompt}</strong><small>{q.limit == null ? '제한 없음' : q.limit + '자'}</small><ChevronRight size={16}/></button>)}
    {a.questions.length > 0 && <button className="text-button" onClick={() => navigate(applicationSubmissionsPath(a.id))}>제출본</button>}
   </section>
   <button className="text-button danger" onClick={() => setRemove(true)}>지원 기록 삭제</button>
  </div>
  <aside className="application-side" aria-label="지원 정보">
   <section className="detail-card detail-facts">
    <h2>지원 정보</h2>
    <StagePicker field label="현재 단계" application={a} outcomes={outcomes} onSave={save.progress}/>
    <dl><dt>지원 마감</dt><dd>{dateLabel(a.deadline, a.deadlineTime)}{a.deadline && !a.deadlineTime ? ' · 시간 미정' : ''}</dd></dl>
    <div className="section-heading"><h3>채용 절차</h3><button className="text-button" onClick={() => {
     setStages(a.stages.map((name, index) => ({id: a.stageIds[index], name}))); setProcedure(true);
    }}>절차 수정</button></div>
    <p className="procedure-line">{a.stages.length ? a.stages.join(' → ') : '등록한 채용 절차 없음'}</p>
   </section>
   <section className="detail-card detail-schedule">
    <div className="section-heading"><h2>일정</h2><button className="text-button" onClick={() => setEvent({})}><Plus size={15}/>추가</button></div>
    {events.length === 0 && <p className="muted">등록한 일정이 없어요.</p>}
    {events.map(e => <div className="detail-event" key={e.id}><button onClick={() => setEvent(e)}>
     <small>{dateLabel(e.date, e.time)}</small><strong>{e.title}</strong></button>{!e.deadline &&
      <IconButton label={e.title + ' 삭제'} onClick={() => schedules.remove(e).catch(() => {})}><Trash2 size={14}/></IconButton>}</div>)}
   </section>
  </aside>
 </main>
 {submissionsOpen(query)&&<QuestionSubmissions application={a} currentQuestion={a.questions[0]} onClose={()=>navigate('/application/'+a.id)}/>}
 {event && <Modal title={event.deadline ? '지원 마감 수정' : event.id ? '일정 수정' : '일정 추가'} onClose={() => setEvent(null)}>
   <EventForm onReload={event.deadline ? () => reloadApplication(a.id) : schedules.reload}
     event={event.id ? event : undefined} onClose={() => setEvent(null)} onSubmit={async next => {
       if (next.deadline) await save.basics(current => saveApplicationEvent(current, next), {deadlineChanged: true});
       else await schedules.save(next, a);
       setEvent(null);
     }}/>
 </Modal>}
 {procedure && <Modal title="채용 절차 수정" onClose={() => setProcedure(false)}>
   <StageFields stages={stages} onChange={setStages}/>
   {saveProblem?.kind === 'stages' && <SaveRecovery problem={saveProblem} reload={() => reloadApplication(a.id)}
     afterRetry={() => setProcedure(false)}/>}
   <div className="form-actions">
     <button className="button" onClick={() => setProcedure(false)}>취소</button>
     <button className="button primary" onClick={() => {
       const next = stages.map(stage => ({...stage, name: stage.name.trim()})).filter(stage => stage.name);
       save.stages(next).then(() => setProcedure(false)).catch(() => {});
     }}>변경 반영</button>
   </div>
 </Modal>}
 {remove && <Modal title="지원 기록 삭제" onClose={() => setRemove(false)}>
   <p>{a.company}의 문항·기록·일정을 함께 삭제합니다.</p>
   {saveProblem?.kind === 'remove' && <SaveRecovery problem={saveProblem} reload={() => reloadApplication(a.id)}
     afterRetry={() => navigate('/applications')}/>}
   <div className="form-actions">
     <button className="button" onClick={() => setRemove(false)}>취소</button>
     <button className="button danger-button" onClick={() => save.remove().then(() => navigate('/applications')).catch(() => {})}>삭제</button>
   </div>
 </Modal>}
 </>;
}

function SaveRecovery({problem, reload, afterRetry}) {
  const conflict = problem.error.status === 409;
  return <Notice type="error">
    {conflict ? '다른 곳에서 바뀌었어요' : serverErrorMessage(problem.error)}{' '}
    <button type="button" className="text-button" onClick={() => {
      if (conflict) void reload();
      else void problem.attempt().then(afterRetry).catch(() => {});
    }}>{conflict ? '다시 불러오기' : '다시 시도'}</button>
  </Notice>;
}
