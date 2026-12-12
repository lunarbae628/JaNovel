import React from 'react';
import {dateLabel} from './UI.jsx';
import {undatedDeadlineLabel} from '../schedule.js';

export default function NextSchedule({application}) {
  const {nextEvent: event, laterDeadline} = application;
  if (!event) {
    const label = undatedDeadlineLabel(application);
    return label ? <span className="undated-deadline">{label}</span> : '예정 없음';
  }
  return <>
    <time dateTime={event.date}>{dateLabel(event.date, event.time)}</time>
    <small>{event.title}</small>
    {laterDeadline && <span className="later-deadline">
      지원 마감 {laterDeadline.date.slice(5).replace('-', '/')}{laterDeadline.time && ' ' + laterDeadline.time}
    </span>}
  </>;
}
