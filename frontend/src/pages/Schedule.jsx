import {moveScheduleItem} from '../schedule-query.js';
import {serverErrorMessage} from '../server-errors.js';
import React, {useEffect, useRef, useState} from 'react';
import {Check, ChevronLeft, ChevronRight, ListChecks, GripVertical, Plus, Repeat2, CalendarDays} from 'lucide-react';
import Dropdown from '../components/Dropdown.jsx';
import InterviewTypeField from '../components/InterviewTypeField.jsx';
import {Field, Modal, Notice} from '../components/UI.jsx';
import {uid} from '../model.js';
import {
  allEvents, applicationScheduleEvent, scheduleFormTitle, addDays, applicationEventTypes, calendarSelection, calendarWeeks, completeOccurrence, isDateKey, packWeek, projectSchedule, replaceOccurrence,
  saveApplicationEvent, scheduleColors, scheduleFormDates, scheduleFormRepeat, scheduleItemDates,
  isSingleDaySchedule, scheduleDisplayKey, scheduleTone, shiftDates, todayKey, validateScheduleItem, weekAgenda, weekDays,
} from '../schedule.js';

const colors = ['기본', '파랑', '보라', '초록', '황토', '분홍'];
const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
const formatDay = key => new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC',
}).format(new Date(key));
const dayNumber = key => Number(key.slice(8));
const shortDay = key => Number(key.slice(5, 7)) + '월 ' + dayNumber(key) + '일';
const weekdayName = key => new Intl.DateTimeFormat('ko-KR', {weekday: 'short', timeZone: 'UTC'}).format(new Date(key));
const rangeLabel = event => event.start === event.end ? formatDay(event.start) : shortDay(event.start) + ' ~ ' + shortDay(event.end);
const eventTitle = event => !event.applicationId ? event.title : event.deadline ? '지원 마감' : event.type || event.title;
const isTask = event => event.kind === 'task' && !event.applicationId;
function Checkbox({event, onToggle}) {
  return <button type="button" role="checkbox" className="schedule-check" aria-checked={Boolean(event.done)}
    aria-label={eventTitle(event) + ' 완료'} onPointerDown={down => down.stopPropagation()}
    onClick={click => { click.stopPropagation(); onToggle(event); }}>
    {event.done && <Check size={12} strokeWidth={3} aria-hidden="true"/>}
  </button>;
}
const personalItem = (start, end = start) => ({
  title: '', kind: 'event', start, end, time: '', endTime: '', note: '', color: 'default',
  repeat: false, repeatUntil: '', completed: [], skipped: [],
});

function dateAtPointer(event) {
  const target = document.elementFromPoint(event.clientX, event.clientY);
  const cell = target?.closest('[data-day]') || Array.from(target?.closest('.schedule-week')?.querySelectorAll('[data-day]') || [])
    .find(item => {
      const {left, right} = item.getBoundingClientRect();
      return left <= event.clientX && event.clientX < right;
    });
  return cell?.dataset.day;
}

function ScheduleForm({dialog, applications, onClose, onSave, onRemove, onPrepare, onReload}) {
  const [data, setData] = useState(() => ({interviewType:dialog.item.id ? undefined : '직무',
    ...scheduleFormDates(dialog.item), id:dialog.item.id || uid('event'), version:dialog.item.version ?? 0}));
  const [allDay, setAllDay] = useState(!data.time);
  const [error, setError] = useState('');
  const [conflict,setConflict]=useState(false);
  const change = (key, value) => setData(previous => ({...previous, [key]: value}));
  const support = Boolean(data.applicationId);
  const deadline = Boolean(data.deadline);

  return <Modal title={scheduleFormTitle(dialog.item)} onClose={onClose} className="schedule-modal">
    <form onSubmit={async event => {
      event.preventDefault();
      const keepTitle = data.type === '면접' && dialog.item.type === '면접' && data.title;
      const title = support ? deadline ? data.title || '지원 마감' : keepTitle || data.type || '면접' : data.title.trim();
      const next = {...scheduleItemDates(data), title, time: allDay ? '' : data.time,
        endTime: allDay ? '' : data.endTime ?? ''};
      const problem = validateScheduleItem(next);
      if (problem) setError(problem); else try {await onSave(next);} catch (cause) {setError(serverErrorMessage(cause));setConflict(cause.status===409);}
    }}>
      {!deadline && applications.length > 0 && <Dropdown field label="연결할 지원"
        value={data.applicationId || ''} disabled={Boolean(dialog.item.id)}
        options={[{value: '', label: '개인 일정'}, ...applications.map(item => ({value: item.id, label: item.company + ' · ' + item.role}))]}
        onChange={applicationId => setData(previous => applicationId
          ? {...scheduleFormRepeat(previous, false), applicationId, kind:'event'} : {...previous, applicationId})}/>}
      {!support && <Field label="제목"><input value={data.title} maxLength={100} required onChange={event => change('title', event.target.value)}/></Field>}
      {support && !deadline && <Dropdown field label="채용 절차" value={data.type || '면접'}
        options={[...new Set([...applicationEventTypes, data.type || '면접'])]} onChange={value => change('type', value)}/>}
      {support && !deadline && (data.type || '면접') === '면접' &&
        <InterviewTypeField value={data.interviewType} onChange={value => change('interviewType',value)}/>}
      <div className="form-grid">
        <Field label={deadline ? '마감일' : '시작일'}><input type="date" required value={data.start} onChange={event => {
          const start = event.target.value;
          setData(previous => ({...previous, start, end: !previous.repeat && previous.start === previous.end ? start : previous.end}));
        }}/></Field>
        {!deadline && <Field label="종료일" hint={data.repeat ? '비워 두면 계속 반복해요.' : undefined}>
          <input type="date" min={data.start} required={!data.repeat} value={data.end}
            onChange={event => change('end', event.target.value)}/>
        </Field>}
      </div>
      <label className="schedule-checkbox"><input type="checkbox" checked={allDay} onChange={event => setAllDay(event.target.checked)}/>{deadline ? '시간 미정' : '종일'}</label>
      {!allDay && <div className="form-grid">
        <Field label={deadline ? '마감 시간' : '시작 시간'}><input type="time" value={data.time} onChange={event => change('time', event.target.value)}/></Field>
        {!deadline && <Field label="종료 시간"><input type="time" value={data.endTime || ''} onChange={event => change('endTime', event.target.value)}/></Field>}
      </div>}
      {!support && dialog.scope !== 'date' && <>
        <div className="form-grid">
          <Dropdown field label="반복" value={data.repeat}
            options={[{value: false, label: '반복 안 함'}, {value: true, label: '매일'}, {value: 'weekly', label: '매주'}]}
            onChange={repeat => setData(previous => scheduleFormRepeat(previous, repeat))}/>
          <div className="field"><span id="schedule-kind-label">관리 방식</span>
            <div className="schedule-segment" role="group" aria-labelledby="schedule-kind-label">
              {[['event', '일반 일정', CalendarDays], ['task', '체크리스트', ListChecks]].map(([value, label, Icon]) =>
                <button key={value} type="button" aria-pressed={data.kind === value} onClick={() => change('kind', value)}>
                  <Icon size={14} aria-hidden="true"/>{label}
                </button>)}
            </div>
          </div>
        </div>
      </>}
      <fieldset className="schedule-palette"><legend>색상</legend>
        {scheduleColors.map((color, i) => <button key={color} type="button" className={'schedule-swatch schedule-tone ' + (color === 'default' ? scheduleTone({...data, color}) : color)}
          aria-label={colors[i]} title={colors[i]} aria-pressed={data.color === color} onClick={() => change('color', color)}/>)}
      </fieldset>
      <Field label="메모"><textarea value={data.note} rows={2} maxLength={240}
        onChange={event => change('note', event.target.value)}/></Field>
      {error && <Notice type="error">{error}</Notice>}
      {conflict && <button type="button" className="button" onClick={onReload}>다시 불러오기</button>}
      {onPrepare && <div className="schedule-context-actions">
        {onPrepare && <button type="button" className="button" onClick={onPrepare}>면접 준비</button>}
      </div>}
      <div className="form-actions">
        {onRemove && <button type="button" className="button schedule-remove" onClick={onRemove}>일정 삭제</button>}
        <button type="button" className="button" onClick={onClose}>취소</button>
        <button type="submit" className="button primary">확인</button>
      </div>
    </form>
  </Modal>;
}

function ScheduleDetail({event, onClose, onEdit, onRemove, onToggle, onPrepare}) {
  const time = event.time && event.time + (event.endTime ? ' ~ ' + event.endTime : '');
  const repeat = event.repeat && (event.repeat === 'weekly' ? '매주' : '매일') + ' 반복' +
    (event.repeatUntil ? ' · ' + shortDay(event.repeatUntil) + '까지' : '');
  const rows = [
    ['날짜', event.repeat ? formatDay(event.date) : rangeLabel(event)], time && ['시간', time], repeat && ['반복', repeat],
    event.note && ['메모', event.note],
  ].filter(Boolean);
  return <Modal title="일정 상세" onClose={onClose} className="schedule-modal schedule-detail">
    <div className={'schedule-detail-title schedule-tone ' + scheduleTone(event) + (event.done ? ' completed' : '')}>
      {isTask(event) && <Checkbox event={event} onToggle={onToggle}/>}
      <h3>{event.company && <small>{event.company}</small>}{eventTitle(event)}</h3>
    </div>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="form-actions">
      <button type="button" className="button schedule-remove" onClick={onRemove}>일정 삭제</button>
      {onPrepare && <button type="button" className="button" onClick={onPrepare}>면접 준비</button>}
      <button type="button" className="button primary" onClick={onEdit}>수정</button>
    </div>
  </Modal>;
}

export default function Schedule({view, initialDate, navigate, schedules, onApplicationChange, reloadApplication, setPreferences}) {
  const today = todayKey();
  const [selected, setSelected] = useState(isDateKey(initialDate) ? initialDate : today);
  const [month, setMonth] = useState(selected.slice(0, 7) + '-01');
  const [drag, setDrag] = useState(null);
  const anchor = useRef('');
  const moving = useRef(null);
  const ghost = useRef(null);
  const ghostFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(ghostFrame.current), []);
  const suppressClick = useRef(false);
  const clickTimer = useRef(0);
  const [move, setMove] = useState(null);
  const [weekAnchor, setWeekAnchor] = useState(selected);
  const selection = drag && calendarSelection(drag.start, drag.end);
  const weeklyColumn = selection?.repeat === 'weekly' ? new Date(selection.start).getUTCDay() : null;
  const [dialog, setDialog] = useState(null);
  useEffect(() => setDialog(null), [schedules.reloadCount]);
  const items = view.scheduleItems;
  const dayOrder = view.preferences.scheduleDayOrder ?? {};
  const applications = view.applications;
  const supportEvents = applications.flatMap(allEvents).map(item => ({
    ...item, start: item.date, end: item.endDate || item.date,
  }));
  const weeks = calendarWeeks(month);
  const events = [...supportEvents.filter(item => isDateKey(item.start)),
    ...projectSchedule(items, weeks[0][0], weeks.at(-1).at(-1))];
  const undated = supportEvents.filter(event => !event.date);
  const days = weekDays(weekAnchor);
  const agenda = weekAgenda([...supportEvents.filter(item => isDateKey(item.start)),
    ...projectSchedule(items, days[0], days[6])], days, dayOrder);
  const weekOffset = Math.round((Date.parse(days[0]) - Date.parse(weekDays(today)[0])) / (7 * 86_400_000));
  const weekTitle = {'-1': '지난 주', 0: '이번 주', 1: '다음 주'}[weekOffset] || shortDay(days[0]) + ' 주';
  const moveRange = move && move.to !== move.from && shiftDates(move.event, move.from, move.to);

  function jump(date) {
    setSelected(date);
    setMonth(date.slice(0, 7) + '-01');
  }
  function moveMonth(direction) {
    const next = new Date(month + 'T00:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + direction);
    jump(next.toISOString().slice(0, 10));
  }
  function add(start = selected, end = start) {
    const dates = calendarSelection(start, end);
    jump(dates.start);
    setDialog({type: 'form', item: {...personalItem(dates.start), ...dates}});
  }
  function edit(event) {
    if (event.applicationId) {
      setDialog({type: 'form', item: {...personalItem(event.start, event.end), ...event}});
    } else {
      const item = items.find(item => item.id === event.id);
      setDialog({type: item.repeat ? 'repeat' : 'form', item, date: event.date, done: event.done});
    }
  }
  async function save(next) {
    const application = applications.find(item => item.id === next.applicationId);
    if (next.deadline) {
      await onApplicationChange(next.applicationId, current => saveApplicationEvent(current, {
        ...next, deadline:true, date:next.start, endDate:next.end,
      }), {deadlineChanged: true, expectedVersion:next.version});
    } else if (dialog.scope === 'date') {
      await schedules.replaceOccurrence(dialog.original, dialog.date, {...next, id:dialog.replacementId});
    } else {
      await schedules.save(application ? applicationScheduleEvent(next) : moveScheduleItem({...next,start:dialog.item.start}, {start:next.start,end:next.end}), application);
    }
    if (next.start) {jump(next.start); setWeekAnchor(next.start);}
    setDialog(null);
  }
  function showDetail(event) {
    clearTimeout(clickTimer.current);
    setDialog({type: 'detail', event});
  }
  function removeTarget(event) {
    setDialog({type: 'remove', from: event,
      item: event});
  }
  function completeEvent(event) {
    schedules.complete(event.id, event.date, !event.done).then(() => {
      setDialog(previous => previous?.type === 'detail' ? {...previous, event:{...previous.event, done:!event.done}} : previous);
    }).catch(() => {});
  }
  function moveEvent(event, {start, end}) {
    if (event.deadline) {
      onApplicationChange(event.applicationId, application => saveApplicationEvent(application,
        {...event, date:start, endDate:end}), {deadlineChanged: true, expectedVersion:event.version}).catch(() => {});
      return;
    }
    const application = applications.find(item => item.id === event.applicationId);
    const item = application ? {...event, date:start, endDate:end} : moveScheduleItem(items.find(item => item.id === event.id), {start,end});
    schedules.save(item, application).catch(() => {});
  }
  async function remove() {
    const item = dialog.item;
    try {
      if (item.deadline) await onApplicationChange(item.applicationId, application =>
        saveApplicationEvent(application, {deadline:true, date:''}), {deadlineChanged: true, expectedVersion:item.version});
      else if (dialog.scope === 'date') await schedules.save(replaceOccurrence(dialog.original, dialog.date)[0]);
      else await schedules.remove(item);
      setDialog(null);
    } catch {}
  }
  function toggleComplete() {
    schedules.complete(dialog.item.id, dialog.date, !dialog.done).then(() => setDialog(null)).catch(() => {});
  }

  function clearDrag() {
    anchor.current = '';
    setDrag(null);
  }

  function previewRange(event) {
    const start = anchor.current;
    if (!start) return;
    const end = dateAtPointer(event);
    if (!end || end === start) {
      setDrag(null);
      return;
    }
    setDrag(previous => previous?.end === end ? previous : {start, end});
  }

  function finishRange(event) {
    const start = anchor.current;
    if (!start) return;
    const end = dateAtPointer(event);
    clearDrag();
    if (end && end !== start) add(start, end);
  }

  function positionGhost() {
    const current = moving.current;
    if (ghost.current && current) {
      ghost.current.style.transform = `translate3d(${current.x - current.offsetX}px, ${current.y - current.offsetY}px, 0)`;
    }
  }

  function startMove(down, event, weekly = false, handle = false) {
    if (down.button !== 0 || (down.pointerType === 'touch' && !handle) || (weekly && !isSingleDaySchedule(event))) return;
    const from = weekly ? event.start : dateAtPointer(down);
    if (!from) return;
    const item = handle ? down.currentTarget.closest('[data-order-key]') : down.currentTarget;
    const {left, top, width} = item.getBoundingClientRect();
    moving.current = {event, from, weekly, key: scheduleDisplayKey(event), pointerId: down.pointerId,
      x: down.clientX, y: down.clientY, offsetX: down.clientX - left, offsetY: down.clientY - top, width, active: false};
  }

  function getOrderTarget(surface, current, pointer, to) {
    if (to !== current.from || !isSingleDaySchedule(current.event)) return null;
    const entries = [...surface.querySelectorAll('[data-order-day="' + to + '"]')].map(node => {
      const {top, height} = node.getBoundingClientRect();
      return {id: node.dataset.orderKey, middle: top + height / 2};
    }).sort((a, b) => a.middle - b.middle);
    if (entries.length < 2) return null;
    const others = entries.filter(entry => entry.id !== current.key);
    const following = others.find(entry => pointer.clientY < entry.middle);
    const position = following ? others.indexOf(following) : others.length;
    if (entries[position]?.id === current.key) return null;
    const keys = others.map(entry => entry.id);
    keys.splice(position, 0, current.key);
    return {id: following?.id ?? others.at(-1).id, edge: following ? 'before' : 'after', keys};
  }

  function orderAttributes(event, weekly) {
    if (!isSingleDaySchedule(event)) return {};
    const key = scheduleDisplayKey(event);
    return {'data-order-day': event.start, 'data-order-key': key,
      'data-drop-edge': move?.weekly === weekly && move?.target?.id === key && move.from === event.start
        ? move.target.edge : undefined};
  }

  function commitOrder(day, keys) {
    setPreferences(previous => ({...previous, scheduleDayOrder: {...previous.scheduleDayOrder, [day]: keys}}));
  }

  function orderWithKeyboard(keyEvent, day, event) {
    const step = {ArrowUp: -1, ArrowDown: 1}[keyEvent.key];
    if (!step) return;
    const dayList = keyEvent.currentTarget.closest('[data-week-day]');
    const keys = [...dayList.querySelectorAll('[data-order-key]')].map(node => node.dataset.orderKey);
    const index = keys.indexOf(scheduleDisplayKey(event));
    const target = index + step;
    if (target < 0 || target >= keys.length) return;
    keyEvent.preventDefault();
    keys.splice(target, 0, keys.splice(index, 1)[0]);
    commitOrder(day, keys);
  }

  function previewMove(event) {
    const current = moving.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!event.buttons && event.pointerType !== 'touch') {
      cancelPointer();
      return;
    }
    const {clientX, clientY} = event;
    if (!current.active) {
      if (Math.hypot(clientX - current.x, clientY - current.y) < 5) return;
      current.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      clearTimeout(clickTimer.current);
    }
    current.x = clientX;
    current.y = clientY;
    const day = current.weekly
      ? document.elementFromPoint(clientX, clientY)?.closest('[data-week-day]')?.dataset.weekDay
      : dateAtPointer(event);
    const to = !current.weekly && !current.event.repeat ? day || current.from : current.from;
    const target = getOrderTarget(event.currentTarget, current, event, day);
    if (!current.preview || current.preview.to !== to || current.preview.target?.id !== target?.id ||
      current.preview.target?.edge !== target?.edge) {
      current.preview = {event: current.event, from: current.from, to, weekly: current.weekly, target};
      setMove(current.preview);
    }
    if (!ghostFrame.current) ghostFrame.current = requestAnimationFrame(() => {
      ghostFrame.current = 0;
      positionGhost();
    });
  }

  function finishMove(event) {
    const current = moving.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const target = current.preview?.target;
    cancelPointer();
    if (!current.active) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 150);
    const to = dateAtPointer(event);
    if (target) commitOrder(current.from, target.keys);
    else if (!current.weekly && !current.event.repeat && to && to !== current.from) {
      moveEvent(current.event, shiftDates(current.event, current.from, to));
    }
  }

  function cancelPointer() {
    clearDrag();
    moving.current = null;
    cancelAnimationFrame(ghostFrame.current);
    ghostFrame.current = 0;
    setMove(null);
  }

  return <>
    <div className="career-content schedule-content">
      <header className="schedule-page-heading">
        <h1>일정</h1><button type="button" className="career-button primary" onClick={() => add()}><Plus size={16}/>일정 추가</button>
      </header>
      <section className="schedule-month" aria-label="월간 캘린더">
        <div className="schedule-month-heading">
          <h2>{Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월</h2>
          <div>
            {undated.length > 0 && <button className="career-button schedule-undated" onClick={() => setDialog({type: 'undated'})}>
              날짜 미정 <span>{undated.length}</span>
            </button>}
            <button className="career-button" onClick={() => jump(today)}>오늘</button>
            <button className="career-button schedule-arrow" aria-label="이전 달" onClick={() => moveMonth(-1)}><ChevronLeft size={15}/></button>
            <button className="career-button schedule-arrow" aria-label="다음 달" onClick={() => moveMonth(1)}><ChevronRight size={15}/></button>
          </div>
        </div>
        <div className="schedule-weekdays" aria-hidden="true">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
        <div className={'schedule-calendar' + (move ? ' moving-event' : '')} onPointerMove={event => { previewRange(event); previewMove(event); }}
          onPointerUp={event => { finishRange(event); finishMove(event); }}
          onPointerCancel={cancelPointer} onLostPointerCapture={event => {if (event.target === event.currentTarget) cancelPointer();}}
          onPointerLeave={() => {if (!moving.current?.active) cancelPointer();}}>
          {weeks.map(days => {
            const bars = packWeek(events, days, dayOrder);
            const lanes = Math.max(1, ...bars.map(bar => bar.lane + 1));
            return <div className="schedule-week" key={days[0]} style={{'--lanes': lanes}}>
              {days.map((day, index) => {
                const marked = (selection && day >= selection.start && day <= (selection.repeatUntil || selection.end) &&
                  (weeklyColumn === null || index === weeklyColumn)) || (moveRange && day >= moveRange.start && day <= moveRange.end);
                return <div data-day={day} key={day} className={'schedule-cell' + (day === selected ? ' selected' : '') + (marked ? ' range' : '')}
                  style={{gridColumn: index + 1}}>
                  <button type="button" className={'schedule-day' + (day === today ? ' today' : '') + (day.slice(0, 7) !== month.slice(0, 7) ? ' outside' : '')}
                    aria-label={formatDay(day) + ' 선택'} aria-pressed={day === selected}
                    onPointerDown={event => {
                      if (event.button !== 0 || event.pointerType === 'touch') return;
                      anchor.current = day;
                      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                        event.currentTarget.releasePointerCapture(event.pointerId);
                      }
                    }}
                    onClick={() => { setSelected(day); setWeekAnchor(day); }} onDoubleClick={() => add(day)}>
                    <span>{Number(day.slice(8))}</span>
                  </button>
                  {day === selected && <button type="button" className="schedule-cell-add"
                    aria-label={formatDay(day) + ' 일정 추가'} onClick={() => add(day)}><Plus size={13}/></button>}
                </div>;
              })}
              {bars.map(({event, startColumn, endColumn, lane}) => <div
                key={(event.applicationId || '') + '/' + event.id + '/' + event.date}
                className={'schedule-bar schedule-tone ' + scheduleTone(event) + (event.done ? ' completed' : '') +
                  ' movable' + (!move?.weekly && move?.from >= event.start && move.from <= event.end &&
                    scheduleDisplayKey(move.event) === scheduleDisplayKey(event) ? ' moving' : '')}
                style={{gridColumn: startColumn + ' / ' + endColumn, gridRow: lane + 2}}
                {...orderAttributes(event, false)} onPointerDown={down => startMove(down, event)}>
                {isTask(event) && <Checkbox event={event} onToggle={completeEvent}/>}
                <button type="button" className="schedule-bar-main"
                  title={[eventTitle(event), event.repeat ? '클릭: 상세 · 더블클릭: 수정 · 끌어서 순서 변경' : '클릭: 상세 · 더블클릭: 수정 · 끌어서 순서나 날짜 변경'].join(' · ')}
                  aria-label={[event.company, eventTitle(event), formatDay(event.date), '상세 보기'].filter(Boolean).join(' · ')}
                  onClick={click => {
                    if (suppressClick.current) return;
                    clearTimeout(clickTimer.current);
                    if (!click.detail || click.nativeEvent.pointerType === 'touch') showDetail(event);
                    else clickTimer.current = setTimeout(() => showDetail(event), 220);
                  }}
                  onDoubleClick={() => { clearTimeout(clickTimer.current); edit(event); }}>
                  {event.company && <strong>{event.company}</strong>}
                  <span>{eventTitle(event)}{event.time ? ' ' + event.time : ''}</span>
                  {event.repeat && <Repeat2 size={13} aria-hidden="true"/>}
                </button>
              </div>)}
            </div>;
          })}
        </div>
      </section>
      {move && <div className={'schedule-drag-ghost schedule-tone ' + scheduleTone(move.event)} aria-hidden="true"
        ref={node => {ghost.current = node; positionGhost();}} style={{width: moving.current?.width}}>
        <strong>{eventTitle(move.event)}</strong>
        <small>{move.target ? '순서 변경' : moveRange ? rangeLabel(moveRange) : '같은 날짜'}</small>
      </div>}
      <section className="schedule-week-panel" aria-labelledby="schedule-week-heading">
        <div className="schedule-week-heading">
          <div>
            <h2 id="schedule-week-heading">{weekTitle} 일정</h2>
            <p>{shortDay(days[0])} ~ {shortDay(days[6])}</p>
          </div>
          <div>
            <button className="career-button schedule-arrow" aria-label="이전 주" onClick={() => setWeekAnchor(addDays(days[0], -7))}><ChevronLeft size={15}/></button>
            <button className="career-button" disabled={weekOffset === 0} onClick={() => setWeekAnchor(today)}>이번 주</button>
            <button className="career-button schedule-arrow" aria-label="다음 주" onClick={() => setWeekAnchor(addDays(days[0], 7))}><ChevronRight size={15}/></button>
          </div>
        </div>
        <ol className="schedule-week-days" onPointerMove={previewMove} onPointerUp={finishMove}
          onPointerCancel={cancelPointer} onLostPointerCapture={event => {if (event.target === event.currentTarget) cancelPointer();}}
          onPointerLeave={() => {if (!moving.current?.active) cancelPointer();}}>
          {agenda.map(({day, events: dayEvents}) => <li key={day} data-week-day={day}
            className={'schedule-week-day' + (day === today ? ' today' : '') + (dayEvents.length ? '' : ' idle')}>
            <div className="schedule-week-date"><span>{weekdayName(day)}</span><strong>{dayNumber(day)}</strong></div>
            {dayEvents.length > 0 && <ul>{dayEvents.map(event =>
              <li key={(event.applicationId || '') + '/' + event.id + '/' + event.date}
                className={'schedule-week-item schedule-tone ' + scheduleTone(event) + (event.done ? ' completed' : '') +
                  (move?.weekly && move.from === day && scheduleDisplayKey(move.event) === scheduleDisplayKey(event) ? ' moving' : '')}
                {...orderAttributes(event, true)} onPointerDown={down => startMove(down, event, true)}>
                {isTask(event) && <Checkbox event={event} onToggle={completeEvent}/>}
                <button type="button" className="schedule-week-main" onClick={() => {if (!suppressClick.current) showDetail(event);}}>
                  {event.time && <small className="time">{event.time}{event.endTime && ' ~ ' + event.endTime}</small>}
                  <strong>{event.company || eventTitle(event)}</strong>
                  {event.company && <em>{eventTitle(event)}</em>}
                  {event.note && <p>{event.note}</p>}
                </button>
                {isSingleDaySchedule(event) && dayEvents.filter(isSingleDaySchedule).length > 1 &&
                  <button type="button" className="schedule-order-handle" aria-label={eventTitle(event) + ' 순서 변경'}
                    title="끌거나 위아래 방향키로 순서 변경"
                    onPointerDown={down => {down.stopPropagation(); startMove(down, event, true, true);}}
                    onKeyDown={keyEvent => orderWithKeyboard(keyEvent, day, event)}>
                    <GripVertical size={16} aria-hidden="true"/>
                  </button>}
              </li>)}</ul>}
          </li>)}
        </ol>
      </section>
    </div>
    {dialog?.type === 'undated' && <Modal title="날짜 미정 일정" onClose={() => setDialog(null)}>
      <div className="dashboard-schedule-list">
        {undated.map(event => <button key={event.applicationId + '/' + event.id}
          onClick={() => edit({...event, start: selected, end: selected})}>
          <span><strong>{event.title}</strong><small>{event.company}</small></span><ChevronRight size={15}/>
        </button>)}
      </div>
    </Modal>}
    {dialog?.type === 'detail' && <ScheduleDetail event={dialog.event} onClose={() => setDialog(null)}
      onEdit={() => edit(dialog.event)} onRemove={() => removeTarget(dialog.event)}
      onToggle={completeEvent}
      onPrepare={dialog.event.type === '면접' ? () => navigate('/interviews/' + dialog.event.applicationId) : undefined}/>}
    {dialog?.type === 'form' && <ScheduleForm dialog={dialog} applications={applications} onClose={() => setDialog(null)}
      onReload={dialog.item.deadline ? async () => {await reloadApplication(dialog.item.applicationId); setDialog(null);} : schedules.reload}
      onSave={save} onRemove={dialog.item.id ? () => setDialog({...dialog, type: 'remove'}) : undefined}
      onPrepare={dialog.item.type === '면접' ? () => navigate('/interviews/' + dialog.item.applicationId) : undefined}/>}
    {dialog?.type === 'remove' && <Modal title="일정 삭제" onClose={() => setDialog(null)}>
      <p>{dialog.item.title} 일정을 삭제할까요?</p>
      {schedules.error && <Notice type="error">{serverErrorMessage(schedules.error)}</Notice>}
      {schedules.error?.status===409 && <button className="button" onClick={schedules.reload}>다시 불러오기</button>}
      {dialog.item.deadline && <p className="muted">지원 건의 마감일과 마감 시간이 지워져요.</p>}
      {dialog.item.repeat && <p className="muted">이 일정의 모든 반복 날짜가 삭제돼요.</p>}
      <div className="form-actions"><button className="button" onClick={() => setDialog(dialog.from ? {type: 'detail', event: dialog.from} : {...dialog, type: 'form'})}>취소</button>
        <button className="button danger" onClick={remove}>삭제</button></div>
    </Modal>}
    {dialog?.type === 'repeat' && <Modal title={(dialog.item.repeat === 'weekly' ? '매주 반복' : '매일 반복') + ' · ' + formatDay(dialog.date)} onClose={() => setDialog(null)}>
      <p>{dialog.item.title}</p><div className="schedule-repeat-actions">
        {dialog.item.kind === 'task' && <button className="button primary" onClick={toggleComplete}>
          {dialog.done ? '완료 취소' : '이 날짜 완료 표시'}
        </button>}
        <button className="button" onClick={() => setDialog({...dialog, type: 'form', scope: 'date', original: dialog.item, replacementId:uid('event'),
          item: {...dialog.item, start: dialog.date, end: dialog.date, repeat: false}})}>이 날짜만 수정</button>
        <button className="button" onClick={() => setDialog({...dialog, type: 'form'})}>전체 반복 수정</button>
        <button className="button" onClick={() => {
          schedules.save(replaceOccurrence(dialog.item, dialog.date)[0]).then(() => setDialog(null)).catch(() => {});
        }}>이 날짜만 건너뛰기</button>
      </div>
    </Modal>}
  </>;
}
