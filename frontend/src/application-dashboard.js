import {allEvents} from './schedule.js';

const eventKey = event => event.date + (event.time || '24:00');

export function dashboardSchedule(applications, now) {
  const minute = now.toLocaleDateString('sv-SE') + now.toTimeString().slice(0, 5);
  const events = applications.flatMap(allEvents)
    .filter(event => event.date && eventKey(event) >= minute)
    .sort((a, b) => eventKey(a).localeCompare(eventKey(b)));
  const rows = applications.map(application => ({...application}));
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const event of events) {
    const row = byId.get(event.applicationId);
    if (!row.nextEvent) row.nextEvent = event;
    else if (event.deadline) row.laterDeadline = event;
  }
  return {events, rows};
}

export function dashboardStages(statuses, group, status) {
  return statuses.filter(item => (!group || item.group === group) && (!status || String(item.id) === status));
}

export function dashboardRows(applications, {group, status, search = '', sort}) {
  const query = search.trim().toLocaleLowerCase('ko');
  const rows = applications.filter(application =>
    (!group || application.statusGroup === group) && (!status || String(application.statusId) === status) &&
    (application.company + ' ' + application.role).toLocaleLowerCase('ko').includes(query));
  if (sort === 'company') return rows.sort((a, b) => a.company.localeCompare(b.company, 'ko'));
  if (sort === 'newest') return rows.sort((a, b) => b.id - a.id);
  return rows.sort((a, b) => {
    if (!a.nextEvent || !b.nextEvent) return Number(!!b.nextEvent) - Number(!!a.nextEvent) || b.id - a.id;
    return eventKey(a.nextEvent).localeCompare(eventKey(b.nextEvent)) || b.id - a.id;
  });
}

export function applyBoardOrder(rows, order) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length));
}

export function placeBoardCard(rows, id, targetId, after) {
  const order = rows.map(row => row.id).filter(rowId => rowId !== id);
  const target = order.indexOf(targetId);
  order.splice(target < 0 ? order.length : target + Number(after), 0, id);
  return order;
}

// 대시보드에는 오늘 이후의 일정만 들어온다. 현지 시각 대신 두 날짜를 같은 UTC 자정으로 비교한다.
export function untilEvent(date, today) {
  return date === today ? '오늘' : 'D-' + (Date.parse(date) - Date.parse(today)) / 86_400_000;
}
