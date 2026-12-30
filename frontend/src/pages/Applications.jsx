import {serverErrorMessage} from '../server-errors.js';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {SubmissionDocuments} from './Editor.jsx';
import InterviewTypeField from '../components/InterviewTypeField.jsx';
import {Plus,ChevronRight,Search,Trash2,Ellipsis,FileText,Pencil,List,Columns3} from 'lucide-react';
import {BackLink,IconButton,Modal,Field,Notice,Toast,Empty,ApplyLink,dateLabel} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import StatusEditor from '../components/StatusEditor.jsx';
import StatusPicker from '../components/StatusPicker.jsx';
import {statusOptionLabel} from '../components/StatusChip.jsx';
import {statusGroups, statusMenu} from '../applications-query.js';
import {useApplication} from '../use-applications.js';
import Posting from './Posting.jsx';
import CompanyInitial from '../components/CompanyInitial.jsx';
import ApplicationBoard from '../components/ApplicationBoard.jsx';
import NextSchedule from '../components/NextSchedule.jsx';
import {applyBoardOrder, dashboardRows, dashboardSchedule, dashboardStages, placeBoardCard, untilEvent} from '../application-dashboard.js';
import './applications-dashboard.css';
import {applicationSubmissionsPath,editQuestionsPath,postingSections,safeUrl,submissionsOpen,uid,writingPath} from '../model.js';
import {allEvents, applicationDeadline, applicationEventTypes, saveApplicationEvent, undatedDeadlineLabel, validateScheduleItem} from '../schedule.js';

const weekdayLabel = new Intl.DateTimeFormat('ko-KR', {weekday: 'short', timeZone: 'UTC'});

function EditableRole({value, version, onSave}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const startingVersion = useRef(version);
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
        await onSave(next, startingVersion.current);
      } catch {
        return;
      } finally {
        saving.current = false;
        setIsSaving(false);
      }
    }
    setEditing(false);
  }

  return editing ? <input autoFocus aria-label="직무 수정" value={draft} readOnly={isSaving} onChange={event => setDraft(event.target.value)} maxLength={150}
    onFocus={event => event.target.select()}
    onBlur={event => finish(event.currentTarget, true)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      finish(event.currentTarget, event.key === 'Enter', true);
    }}/> : <button className="application-role" title="직무 수정" ref={button} aria-label={'직무 수정: ' + value}
      onClick={() => {startingVersion.current = version; setDraft(value); setEditing(true);}}>{value}</button>;
}

function ApplicationSchedule({application, onSave, onClose, onReload, reloadApplication}) {
  const events = allEvents(application);
  if (!application.deadline) events.unshift(applicationDeadline(application));
  const [event, setEvent] = useState(null);
  const title = event ? event.deadline ? '지원 마감 수정' : event.id ? '일정 수정' : '일정 추가' : application.company + ' 일정';
  return <Modal key={title} title={title}
    onClose={onClose}>
    {event ? <EventForm onReload={event.deadline ? async () => {await reloadApplication(application.id); onClose();} : onReload} event={event} allowUndated onSubmit={async next => {await onSave(next); onClose();}} onClose={onClose}/> : <>
      <div className="dashboard-schedule-list">
        {events.map(item => <button key={item.id} type="button" onClick={() => setEvent(item)}>
          <span><strong>{item.title}</strong><small>{(item.deadline && undatedDeadlineLabel(application)) || dateLabel(item.date, item.time)}</small></span><Pencil size={14}/>
        </button>)}
      </div>
      <div className="form-actions"><button className="button primary" onClick={() => setEvent({})}><Plus size={15}/>일정 추가</button></div>
    </>}
  </Modal>;
}

function UpcomingApplications({events, today}) {
  return <section className="application-upcoming" aria-labelledby="upcoming-title">
    <header><h2 id="upcoming-title">다가오는 일정</h2>
      <a href="/schedule">전체 일정<ChevronRight size={14}/></a></header>
    {events.length ? <ul>{events.slice(0, 3).map(event => <li key={event.applicationId + '/' + event.id}>
      <a href={event.type === '면접' ? '/interviews/' + event.applicationId : '/schedule?date=' + event.date}>
        <time dateTime={event.date}><small>{Number(event.date.slice(5, 7))}월</small><b>{event.date.slice(8)}</b></time>
        <span><strong>{event.company} · {event.title}</strong>
          <small>{weekdayLabel.format(new Date(event.date))}요일{event.time && ' · ' + event.time}</small></span>
        <b className="event-countdown" data-today={event.date===today}>{untilEvent(event.date,today)}</b>
      </a>
    </li>)}</ul> : <p>다가오는 지원 일정이 없어요.</p>}
  </section>;
}

function ApplicationRow({application, statusOptions, onStatusChange, onEdit, onChange, openSchedule, onRemove, onEditPosting}) {
  const writingLabel = application.questionCount ? '자소서 열기' : '문항 추가';
  return <tr>
    <td className="application-company">
      <div className="company-identity"><CompanyInitial company={application.company}/><div>
      <a href={'/application/' + application.id} className="application-name">{application.company}</a>
      <EditableRole value={application.role} version={application.version}
        onSave={(role, expectedVersion) => onChange(application.id, {role}, {expectedVersion})}/></div></div>
    </td>
    <td className="application-schedule">
      <span className="application-mobile-label">다음 일정</span>
      <button className="application-event-button" type="button" aria-label={application.company + ' 일정 수정'}
        onClick={() => openSchedule(application)}>
        <NextSchedule application={application}/>
      </button>
    </td>
    <td className="application-stage">
      <StatusPicker className="dashboard-status-field" application={application} options={statusOptions}
        label={application.company + ' 상태 수정'} onEdit={onEdit}
        onSave={(statusId, version) => onStatusChange(application.id, statusId, version)}/>
    </td>
    <td className="application-writing">
      <div className="application-row-actions">
        <a href={application.questionCount ? '/write/' + application.id : editQuestionsPath(application.id)}
          aria-label={application.company + ' ' + writingLabel}>{writingLabel}<ChevronRight size={14}/></a>
        <IconButton className="posting-edit-button" label={application.company + ' 공고 수정'} aria-haspopup="dialog"
          onClick={() => onEditPosting(application)}><Pencil size={15}/></IconButton>
        <Dropdown className="application-row-menu" label={application.company + ' 더보기'}
          actionIcon={<Ellipsis size={18} aria-hidden="true"/>}
          options={[{value: 'remove', label: '지원 기록 삭제'}]}
          renderLabel={(_option, label) => <><Trash2 size={15} aria-hidden="true"/>{label}</>}
          onChange={() => onRemove(application)}/>
      </div>
    </td>
  </tr>;
}

const sortOptions = [
  {value: 'next', label: '다음 일정순'}, {value: 'newest', label: '최근 등록순'}, {value: 'company', label: '회사명순'},
];

function EditPosting({item, statuses, chains, onClose, onSaved}) {
  const {application, query, savePosting, reloadPosting} = useApplication(item.id, statuses, chains);
  if (!application || application.version < item.version || application.questionSetVersion < item.questionSetVersion) {
    return <Modal title="공고 수정" className={query.isError ? '' : 'posting-edit-loading'} onClose={onClose}>
      {query.isError ? <>
        <Notice type="error">{serverErrorMessage(query.error)}</Notice>
        <button type="button" className="button" onClick={() => query.refetch()}>다시 시도</button>
      </> : <p role="status">공고를 불러오는 중…</p>}
    </Modal>;
  }
  return <Posting existing={application} savePosting={savePosting} reloadPosting={reloadPosting}
    onClose={onClose} onSaved={onSaved}/>;
}

export function Applications({profile, register, postingEntry, setBoardPreferences, dashboard, setDashboard, onRemove, view, navigate, onApplicationChange, schedules, statuses, statusEditor, onStatusChange, reloadApplication, applicationChains}) {
  const {layout, group, filter: selectedStatus, search, sort} = dashboard;
  const update = changes => setDashboard(previous => ({...previous, ...changes}));
  const [adding, setAdding] = useState(false);
  const [editingPosting, setEditingPosting] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  function editPosting(item) {
    setConfirmation(null);
    setEditingPosting(item);
  }
  const addButton = useRef(null);
  function closePosting() {
    setAdding(false);
    if (postingEntry) navigate('/applications');
    requestAnimationFrame(() => addButton.current?.focus());
  }
  const [editingStatuses, setEditingStatuses] = useState(false);
  const [remove, setRemove] = useState(null);
  const [scheduleEditor, setScheduleEditor] = useState(null);
  useEffect(() => setScheduleEditor(null), [schedules.reloadCount]);
  const {applications, preferences} = view;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - Date.now() % 60_000);
    return () => clearTimeout(timer);
  }, [now]);
  const {events, rows} = dashboardSchedule(applications, now);
  const filter = statuses.some(item => String(item.id) === selectedStatus && (!group || item.group === group)) ? selectedStatus : '';
  const statusOptions = statusMenu(statuses);
  const shownStages = dashboardStages(statuses, group, filter);
  const manual = layout === 'board' && preferences.boardManual;
  const filtered = dashboardRows(rows, {group, status: filter, search, sort});
  const hasFilters = group || filter || search.trim();
  const scheduleApplication = applications.find(application => application.id === scheduleEditor?.id);

  function openSchedule({id, version}) {
    setScheduleEditor({id, version});
  }

  function reorderBoard(id, targetId, after) {
    const allRows = dashboardRows(rows, {sort});
    setBoardPreferences(previous => {
      const ordered = previous.boardManual ? applyBoardOrder(allRows, previous.boardOrder ?? []) : allRows;
      return {...previous, boardOrder: placeBoardCard(ordered, id, targetId, after), boardManual: true};
    });
  }

  function selectSort(next) {
    if (layout === 'board') setBoardPreferences(previous => ({...previous, boardManual: next === 'manual'}));
    if (next !== 'manual') update({sort: next});
  }

  function selectGroup(next) {
    update({group: next, filter: next && !statuses.some(item => String(item.id) === filter && item.group === next) ? '' : filter});
  }
  function selectStage(next) {
    if (next === 'edit-statuses') {
      setEditingStatuses(true);
      return;
    }
    update({filter: next, group: group && next && !statuses.some(item => String(item.id) === next && item.group === group) ? '' : group});
  }

  return <>
    <div className={'career-content applications-dashboard' + (applications.length ? '' : ' is-empty')}>
      <header className="application-page-heading">
        {applications.length > 0 && <h1>지원 현황</h1>}
        <div><a className="career-button" href="/essay-template"><FileText size={15} aria-hidden="true"/>내 공통 자소서</a>
          {applications.length > 0 && <button ref={addButton} className="career-button primary" aria-haspopup="dialog"
            onClick={() => {setConfirmation(null); setAdding(true);}}><Plus size={16}/>공고 추가</button>}</div>
      </header>
      {(!applications.length || adding || postingEntry) && <Posting first={!applications.length} profile={profile}
        navigate={navigate} onClose={closePosting} register={(input, file) => {
          setAdding(true);
          return register(input, file);
        }} onRegistered={created => {setConfirmation({id:created.id, message:created.company+' 공고를 등록했어요.'}); closePosting();}}/>}
      {editingPosting && <EditPosting item={editingPosting} statuses={statuses} chains={applicationChains}
        onClose={() => setEditingPosting(null)}
        onSaved={company => setConfirmation({id:editingPosting.id, message:company+' 공고를 수정했어요.'})}/>}
      {confirmation && applications.some(item => item.id === confirmation.id) && <Toast key={'posting-'+confirmation.id} onClose={()=>setConfirmation(null)}>
        <span>{confirmation.message}</span><a href={'/application/' + confirmation.id}>공고 보기</a>
      </Toast>}
      {applications.length > 0 && <>
      <UpcomingApplications events={events} today={now.toLocaleDateString('sv-SE')}/>
      <div className="application-tools">
        <div className="application-view-row">
          <div className="application-groups" role="group" aria-label="상태 묶음">
            {[{value: '', label: '전체'}, ...statusGroups].map(({value: id, label}) => <button key={id} type="button" aria-pressed={group === id} onClick={() => selectGroup(id)}>
              {label}<span>{id ? applications.filter(application => application.statusGroup === id).length : applications.length}</span>
            </button>)}
          </div>
          <div className="application-view-switch" role="group" aria-label="지원 현황 보기">
            <button type="button" aria-pressed={layout === 'list'} onClick={() => update({layout: 'list'})}><List size={15}/>목록</button>
            <button type="button" aria-pressed={layout === 'board'} onClick={() => update({layout: 'board'})}><Columns3 size={15}/>보드</button>
          </div>
        </div>
        <div className="application-filters">
          <label className="dashboard-search"><Search size={16} aria-hidden="true"/>
            <input type="search" aria-label="회사·직무 검색" placeholder="회사·직무 검색" value={search} onChange={event => update({search: event.target.value})}/>
          </label>
          <Dropdown label="상태 필터" renderLabel={statusOptionLabel} value={filter} options={[{value: '', label: '전체 상태'}, ...statusOptions]} onChange={selectStage}/>
          <Dropdown label="정렬" value={manual ? 'manual' : sort} options={layout === 'board' && preferences.boardOrder?.length
            ? [{value: 'manual', label: '직접 정렬'}, ...sortOptions] : sortOptions} onChange={selectSort}/>
        </div>
      </div>
      <span className="visually-hidden" role="status">지원 {filtered.length}건</span>
      {filtered.length || (layout === 'board' && !search.trim() && shownStages.length > 0)
        ? layout === 'board' ? <ApplicationBoard openSchedule={openSchedule} onRemove={setRemove} rows={manual ? applyBoardOrder(filtered, preferences.boardOrder) : filtered} onReorder={reorderBoard} statuses={shownStages} statusOptions={statusOptions}
            onEditPosting={editPosting} onEdit={() => setEditingStatuses(true)} onStatusChange={onStatusChange}/>
          : <div className="career-sheet application-list-sheet"><table className="application-table">
            <caption className="visually-hidden">지원 목록</caption>
            <thead><tr>{['회사·직무', '다음 일정', '상태', '자소서'].map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
            <tbody>{filtered.map(application => <ApplicationRow key={application.id} application={application}
              statusOptions={statusOptions} onEdit={() => setEditingStatuses(true)} onStatusChange={onStatusChange} onChange={onApplicationChange} openSchedule={openSchedule} onRemove={setRemove} onEditPosting={editPosting}/>)}</tbody>
          </table></div>
        : <div className="career-sheet"><Empty title={hasFilters ? '조건에 맞는 지원이 없어요' : '등록한 지원이 없어요'}
          action={hasFilters && <button className="career-button" onClick={() => update({group:'', filter:'', search:''})}>필터 초기화</button>}/></div>}
      </>}
    </div>
    {remove && <RemoveApplication application={remove} onClose={() => setRemove(null)}
      onRemove={() => onRemove(remove.id, remove.version)} onReload={async () => {await reloadApplication(remove.id); setRemove(null);}}/>}
    {editingStatuses && <StatusEditor statuses={statuses} actions={statusEditor} onClose={() => setEditingStatuses(false)}/>}
    {scheduleApplication && <ApplicationSchedule onReload={schedules.reload} reloadApplication={reloadApplication} application={scheduleApplication} onClose={() => setScheduleEditor(null)}
      onSave={event => event.deadline ? onApplicationChange(scheduleApplication.id, current => saveApplicationEvent(current, event), {deadlineChanged: true, expectedVersion: scheduleEditor.version}) : schedules.save(event, scheduleApplication)}/>}
  </>;
}

export function EventForm({event, allowUndated = false, fixedType, suggestedTitle = '', children, onSubmit, onClose, onReload, submitDisabled = false}) {
  const [data, setData] = useState(() => ({
    id:uid('event'), version:0, type: fixedType || '면접', interviewType:event?.id ? undefined : '직무', date: '', time: '', note: '', ...event,
  }));
  const [error, setError] = useState('');
  const [conflict,setConflict]=useState(false);
  const change = (field, value) => setData(current => ({...current, [field]: value}));
  const hasEnd = !event?.deadline && Boolean(event?.endTime || (event?.endDate && event.endDate !== event.date));
  const dateOptional = allowUndated || Boolean(event?.id && !event.date);

  async function submit(formEvent) {
    formEvent.preventDefault();
    if (submitDisabled) return;
    const title = (data.title ?? suggestedTitle).trim();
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
      ...(type === '면접' && data.interviewType && {interviewType:data.interviewType}),
      ...(date && endDate !== date && {endDate}), ...(date && endTime && {endTime}), ...(data.color && {color: data.color})});
    } catch (cause) {setError(serverErrorMessage(cause));setConflict(cause.status===409);}
  }

  const interviewType = !data.deadline && data.type === '면접' &&
    <InterviewTypeField illustrated={fixedType === '면접'} value={data.interviewType} onChange={value => change('interviewType',value)}/>;
  return <form onSubmit={submit}>
    {fixedType && interviewType}
    {children}
    <Field label="일정 제목"><input value={data.title ?? suggestedTitle} onChange={e => change('title', e.target.value)}
      maxLength={100} required/></Field>
    {!fixedType && !data.deadline && <Dropdown field label="종류" value={data.type}
      options={[...new Set([...applicationEventTypes, data.type])]} onChange={value => change('type', value)}/>}
    {!fixedType && interviewType}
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
function RemoveApplication({application, onRemove, onClose, onReload}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      await onRemove();
      onClose();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="지원 기록 삭제" onClose={() => {if (!busy) onClose();}}>
    <p><strong>{application.company} · {application.role}</strong></p>
    <p>이 지원 기록의 문항·작성 기록·일정도 함께 삭제돼요.</p>
    {error && <Notice type="error">{serverErrorMessage(error)}</Notice>}
    <div className="form-actions">
      <button className="button" disabled={busy} onClick={onClose}>취소</button>
      {error?.status === 409 ? <button className="button" onClick={onReload}>다시 불러오기</button>
        : <button className="button danger-button" disabled={busy} onClick={confirm}>{busy ? '삭제 중…' : '삭제'}</button>}
    </div>
  </Modal>;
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

export function Detail({application:a, query, navigate, save, schedules, reloadApplication, imageLink, savePosting, reloadPosting}) {
  const requestedGroup = query.get('edit');
  const initialGroup = ['basics', 'questions'].includes(requestedGroup) ? requestedGroup : null;
  const [editing, setEditing] = useState(initialGroup);
  useEffect(() => setEditing(initialGroup), [initialGroup]);
  const [event, setEvent] = useState(null);
  useEffect(() => setEvent(null), [schedules.reloadCount]);
  const focusAfterEdit = useRef(null);
  useLayoutEffect(() => {
    if (!editing && focusAfterEdit.current) {
      document.getElementById('edit-' + focusAfterEdit.current)?.focus({preventScroll:true});
      focusAfterEdit.current = null;
    }
  }, [editing]);
  const editingEvent = event !== null;
  const occupied = Boolean(editing || editingEvent);
  const sections = postingSections(a);
  const deadlineEvent = applicationDeadline(a);
  const deadlineLabel = undatedDeadlineLabel(a) || dateLabel(a.deadline, a.deadlineTime);
  const events = [...a.events].sort((x, y) => x.date.localeCompare(y.date));
  const editingDeadline = Boolean(event?.deadline);
  function closeEditor() {
    focusAfterEdit.current = editing;
    setEditing(null);
    if (query.has('edit')) {
      const path = '/application/' + a.id;
      navigate(path, {replace:true});
    }
  }
  const editor = group => <Posting key={group} existing={a} group={group} onClose={closeEditor}
    savePosting={savePosting} reloadPosting={reloadPosting}/>;
  const edit = (group, label) => <button id={'edit-' + group} type="button" className="text-button" disabled={occupied}
    onClick={() => setEditing(group)}>{label}</button>;

  const scheduleForm = event && <EventForm key={event.id ?? 'new'} allowUndated={editingDeadline}
    onReload={editingDeadline ? async () => {await reloadApplication(a.id); setEvent(null);} : schedules.reload}
    event={event.id ? event : undefined} onClose={() => setEvent(null)} onSubmit={async next => {
      if (next.deadline) await save.basics(current => saveApplicationEvent(current, next), {deadlineChanged: true, expectedVersion:event.version});
      else await schedules.save(next, a);
      setEvent(null);
    }}/>;

  return <><main className="page detail-page">
    <header className="application-header">
      <BackLink className="page-back" to="/applications">지원 현황</BackLink>
      <div className="application-title-row">
        <div><p>{a.company}</p><div className="application-name-row"><h1>{a.role}</h1>
          <IconButton className="posting-edit-button" id="edit-all" label="공고 수정" aria-haspopup="dialog"
            disabled={occupied} onClick={() => setEditing('all')}><Pencil size={17}/></IconButton>
        </div></div>
        <div className="detail-actions">
          <ApplyLink url={safeUrl(a.url)}/>
          <button type="button" className="button" disabled={occupied} onClick={() => navigate(applicationSubmissionsPath(a.id))}>
            <FileText size={15} aria-hidden="true"/> 제출 서류
          </button>
          {a.questions.length > 0 && <button type="button" className="button primary" disabled={occupied}
            onClick={() => navigate(writingPath(a))}>자소서 작성</button>}
        </div>
      </div>
      {query.get('image') === 'failed' && <Notice type="error">공고 이미지를 올리지 못했어요</Notice>}
    </header>
    {editing === 'all' && <Posting existing={a} onClose={closeEditor} savePosting={savePosting} reloadPosting={reloadPosting}/>}
    <div className="detail-main detail-card">
      <section>
        {editing === 'sections' ? editor('sections') : <>
          <div className="section-heading"><h2>공고 내용</h2>{edit('sections', sections.length ? '내용 수정' : '내용 추가')}</div>
          {sections.map(section => <div className="detail-section-copy" key={section.id}><h3>{section.title}</h3><p>{section.body}</p></div>)}
          {!sections.length && !a.sourceText && !a.hasImage && <p className="muted">등록한 공고 내용이 없어요.</p>}
        </>}
        {a.sourceText && <details className="image-details posting-original"><summary>공고 원문 보기</summary><p>{a.sourceText}</p></details>}
        {a.hasImage && <PostingImage applicationId={a.id} imageLink={imageLink}/>}
      </section>
      <section>
        {editing === 'questions' ? editor('questions') : <>
          <div className="section-heading"><h2>자소서 문항</h2>{edit('questions', a.questions.length ? '문항 추가·수정' : '문항 추가')}</div>
          {!a.questions.length && <p className="muted">등록한 자소서 문항이 없어요.</p>}
          {a.questions.length > 0 && <ol className="detail-question-list" role="list">
            {a.questions.map((q, index) => <li key={q.id}>
              <span aria-hidden="true">Q{index + 1}</span><strong>{q.prompt}</strong>
              <small>{q.limit == null ? '제한 없음' : q.limit + '자'}</small>
            </li>)}
          </ol>}
        </>}
      </section>
    </div>
    <aside className="detail-management detail-card" aria-label="지원 정보">
      <section className="detail-facts">
        {editing === 'basics' ? editor('basics') : <>
          <div className="section-heading"><h2>지원 정보</h2>{edit('basics', '기본 정보 수정')}</div>
          {editingDeadline ? scheduleForm : <dl>
            <dt>지원 마감</dt>
            <dd><button type="button" className="text-button" disabled={occupied} onClick={() => setEvent(deadlineEvent)}
              aria-label={'지원 마감 수정 · ' + deadlineLabel}>
              {deadlineLabel}
            </button></dd>
          </dl>}
        </>}
      </section>
      <section className="detail-procedure">
        {editing === 'stages' ? editor('stages') : <>
          <div className="section-heading"><h2>채용 절차</h2>{edit('stages', a.stages.length ? '절차 수정' : '절차 추가')}</div>
          {a.stages.length ? <ol className="detail-stage-list" role="list">
            {a.stages.map((name, index) => <li key={a.stageIds[index]}>
              <span aria-hidden="true">{index + 1}</span><strong>{name}</strong>
            </li>)}
          </ol> : <p className="muted">등록한 채용 절차가 없어요.</p>}
        </>}
      </section>
      <section className="detail-schedule">
        <div className="section-heading"><h2>일정</h2>{(!editingEvent || editingDeadline) && <button className="text-button" disabled={occupied} onClick={() => setEvent({})}><Plus size={15}/>추가</button>}</div>
        {editingEvent && !editingDeadline ? scheduleForm : <>
          {!events.length && <p className="muted">등록한 일정이 없어요.</p>}
          {events.map(e => <div className="detail-event" key={e.id}><button disabled={occupied} onClick={() => setEvent(e)}>
            <small>{dateLabel(e.date, e.time)}</small><strong>{e.title}</strong></button>
            <IconButton disabled={occupied} label={e.title + ' 삭제'} onClick={() => schedules.remove(e).catch(() => {})}><Trash2 size={14}/></IconButton></div>)}
        </>}
      </section>
    </aside>
  </main>
  {submissionsOpen(query) && <SubmissionDocuments application={a} currentQuestion={a.questions[0]} onClose={() => navigate('/application/' + a.id)}/>}
  </>;
}
