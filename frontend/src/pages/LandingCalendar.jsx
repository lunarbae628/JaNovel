import React, {useEffect, useRef, useState} from 'react';
import {GripVertical, MousePointer2, Repeat2} from 'lucide-react';
import {calendarSelection} from '../schedule.js';
import {useScene} from './LandingDemos.jsx';

const days = Array.from({length:21},(_,i)=>8+i);
const date = day=>'2026-03-'+String(day).padStart(2,'0');
const sample = {interview:19, prep:[16,17,18], weekly:[10,17,24]};

function rangeFor(start,end) {
  const range = calendarSelection(date(start),date(end));
  const dates = days.filter(day=>date(day)>=range.start && date(day)<=(range.repeatUntil || range.end)
    && (!range.repeat || (day-start)%7===0));
  return {key:range.repeat ? 'weekly' : 'prep', dates};
}

export default function LandingCalendar({posting}) {
  const {ref,step,control,paused,finish} = useScene(1);
  const [plan,setPlan] = useState(sample);
  const [anchor,setAnchor] = useState(null);
  const [drag,setDrag] = useState(null);
  const pointer = useRef(null);
  const running = !step;
  const marked = drag ? (drag.moving ? [drag.day] : rangeFor(drag.start,drag.day).dates) : [anchor];

  useEffect(()=>{
    if (running) {setPlan(sample);setAnchor(null);}
  },[running]);

  function apply(start,end,moving) {
    if (moving) setPlan({...plan,interview:end});
    else {
      const {key,dates} = rangeFor(start,end);
      setPlan({...plan,[key]:dates});
    }
    setAnchor(null);
  }
  function pick(day) {
    finish();
    if (anchor===null || anchor===day) setAnchor(anchor===day ? null : day);
    else apply(anchor,day,anchor===plan.interview);
  }
  function start(event,day) {
    if (event.button!==0 || !event.isPrimary) return;
    pointer.current = null;
    const ticket = event.target.closest('.ticket-slot');
    // 빈 날짜를 손가락으로 쓸 때는 페이지 스크롤을 유지한다.
    if (!ticket && event.pointerType==='touch') return;
    // 자동 이동 도중 잡은 카드는 화면에 보이는 지점부터 따라온다.
    const offset = running && ticket ? ticket.getBoundingClientRect().left-event.currentTarget.getBoundingClientRect().left : 0;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = {id:event.pointerId,x:event.clientX,y:event.clientY,start:day,moving:!!ticket,offset};
  }
  function move(event) {
    const source = pointer.current;
    if (!source || source.id!==event.pointerId || !event.buttons) return;
    const x = event.clientX-source.x, y = event.clientY-source.y;
    if (!source.active && Math.hypot(x,y)<4) return;
    if (!source.active) {source.active=true;finish();setAnchor(null);}
    const cell = document.elementsFromPoint(event.clientX,event.clientY).find(el=>el.matches('.demo-dates [data-day]'));
    setDrag({start:source.start,moving:source.moving,x:x+source.offset,y,day:Number(cell?.dataset.day) || source.start});
  }
  function drop(event) {
    if (pointer.current?.id!==event.pointerId) return;
    pointer.current.id = null;
    if (!drag) return;
    if (drag.start!==drag.day) apply(drag.start,drag.day,drag.moving);
    setDrag(null);
  }

  return <section className="calendar-tour" aria-label="달력에서 일정 관리">
    <header>
      <h2>일정이 바뀌어도 드래그 한 번이면 돼요</h2>
      <p>공고 마감일은 자동으로 표시돼요. 면접 준비 기간과 매주 하는 스터디도 달력에서 바로 잡으세요.</p>
    </header>
    <div className="demo-month" data-paused={paused} data-running={running}>
      <div className="month-title"><strong>2026년 3월</strong>{control}</div>
      <div ref={ref} className="demo-dates" role="group" aria-label="면접과 옮길 날짜를 선택하거나 기간의 첫날과 마지막 날을 선택하세요"
        data-moving={!!drag?.moving} onPointerMove={move} onPointerUp={drop}
        onPointerCancel={()=>{pointer.current=null;setDrag(null);}}>
        {['일','월','화','수','목','금','토'].map(day=><span className="day-heading" key={day}>{day}</span>)}
        {days.map(day=>
          <button key={day} type="button" data-day={day} aria-pressed={marked.includes(day)}
            onPointerDown={event=>start(event,day)}
            onClick={event=>{if (!event.detail || !pointer.current?.active) pick(day);}}>
            <span className="demo-day">{day}</span>
            {plan.prep.includes(day) && <span className="month-study"
              data-before={day%7!==1 && plan.prep.includes(day-1)} data-after={day%7!==0 && plan.prep.includes(day+1)}>
              면접 준비
            </span>}
            {day===9 && <span className="month-memo">이력서 정리</span>}
            {day===11 && <span className="month-task"><b>한결유통</b> 과제 제출</span>}
            {day===13 && <span className="month-deadline"><b>푸른은행</b> 지원 마감</span>}
            {day===26 && <span className="month-memo">모의 면접</span>}
            {day===posting.day && <span className="month-deadline"><b>{posting.company}</b> 지원 마감</span>}
            {day===plan.interview && <span className="ticket-slot"
              style={drag?.moving ? {transform:'translate('+drag.x+'px,'+drag.y+'px)'} : undefined}>
              <span className="calendar-ticket"><b>봄날여행</b> 면접 <time>14:00</time><GripVertical size={15} aria-hidden="true"/></span>
            </span>}
            {plan.weekly.includes(day) && <span className="month-weekly">
              <Repeat2 size={14} aria-hidden="true"/>스터디
            </span>}
            {running && day===17 && <span className="calendar-hand" aria-hidden="true"
              onAnimationEnd={event=>{if (event.target===event.currentTarget) finish();}}>
              <MousePointer2 size={26}/>
            </span>}
          </button>
        )}
      </div>
    </div>
  </section>;
}
