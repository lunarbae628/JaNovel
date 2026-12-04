const REPEAT_TO_SERVER = new Map([[false, 'none'], [true, 'daily'], ['weekly', 'weekly']]);
const REPEAT_FROM_SERVER = {none: false, daily: true, weekly: 'weekly'};
const hhmm = value => value ? String(value).slice(0, 5) : null;

export function scheduleBody(item) {
  return {
    applicationId: null, kind: item.kind, type: null, title: item.title,
    startDate: item.start || null, endDate: item.end || item.start || null,
    startTime: item.time || null, endTime: item.endTime || null,
    color: item.color, note: item.note, repeat: REPEAT_TO_SERVER.get(item.repeat) ?? 'none',
    repeatUntil: item.repeatUntil || null,
    completedDates: [...item.completed], skippedDates: [...item.skipped],
  };
}

export function eventBody(event, serverApplicationId) {
  return {
    applicationId: serverApplicationId, kind: 'event', type: event.type, title: event.title,
    startDate: event.date || null, endDate: event.endDate || event.date || null,
    startTime: event.time || null, endTime: event.endTime || null,
    color: event.color || 'default', note: event.note ?? '', repeat: 'none', repeatUntil: null,
    completedDates: [], skippedDates: [],
  };
}

export function scheduleFromView(view) {
  const item = {
    id: view.clientId, kind: view.kind, title: view.title, start: view.startDate, end: view.endDate || view.startDate,
    time: hhmm(view.startTime) || '', color: view.color, note: view.note ?? '',
    repeat: REPEAT_FROM_SERVER[view.repeat] ?? false, repeatUntil: view.repeatUntil || '',
    completed: [...(view.completedDates || [])], skipped: [...(view.skippedDates || [])],
  };
  if (view.endTime) item.endTime = hhmm(view.endTime);
  return item;
}

export function eventFromView(view) {
  const date = view.startDate || '';
  const event = {id: view.clientId, title: view.title, type: view.type, date, time: date ? hhmm(view.startTime) || '' : '', note: view.note ?? ''};
  if (date && view.endDate && view.endDate !== date) event.endDate = view.endDate;
  if (date && view.endTime) event.endTime = hhmm(view.endTime);
  if (view.color && view.color !== 'default') event.color = view.color;
  return event;
}


export const scheduleKey = ['schedule-items'];
export const visibleSchedule = (rows, applications) => rows.filter(row => row.applicationId == null ||
  applications.some(application => application.server?.id === row.applicationId));

export function scheduleApi(send) {
  const path = id => '/api/schedule-items/' + encodeURIComponent(id);
  return {
    async list() { return (await send('GET', '/api/schedule-items')).body; },
    async save(clientId, body, version) {
      if (body.applicationId !== null && !Number.isInteger(body.applicationId)) {
        throw new Error('지원 건을 서버에 저장한 뒤 다시 시도해 주세요.');
      }
      const {clientId: ignoredId, version: ignoredVersion, ...write} = body;
      return (await send('PUT', path(clientId), write, version)).body;
    },
    async remove(clientId, version) { await send('DELETE', path(clientId), undefined, version); },
  };
}

// 체크는 항목별로 직렬화한다. 다른 항목의 성공 결과는 되돌리지 않는다.
export function createScheduleWriter(api, {read, update}) {
  const tails = new Map();
  return {
    change(id, change) {
      const run = async () => {
        const before = read().find(row => row.clientId === id);
        const next = change(before);
        update(rows => rows.map(row => row.clientId === id ? next : row));
        try {
          const saved = await api.save(id, next, before.version);
          update(rows => rows.map(row => row.clientId === id ? saved : row));
          return saved;
        } catch (error) {
          update(rows => rows.map(row => row.clientId === id ? before : row));
          throw error;
        }
      };
      const pending = (tails.get(id) || Promise.resolve()).then(run);
      // 실패 뒤에 대기하던 변경도 오래된 버전으로 보내지 않는다.
      tails.set(id, pending);
      pending.finally(() => { if (tails.get(id) === pending) tails.delete(id); }).catch(() => {});
      return pending;
    },
  };
}

export function scheduleStore(store, rows) {
  const visible = visibleSchedule(rows, store.applications);
  return {...store, scheduleItems: visible.filter(row => row.applicationId == null)
    .map(row => ({...scheduleFromView(row), version:row.version})),
    applications: store.applications.map(application => ({...application,
      events: visible.filter(row => row.applicationId === application.server?.id)
        .map(row => ({...eventFromView(row), version:row.version})),
    })),
  };
}

export function moveScheduleItem(item, dates) {
  return {...item,...dates,completed:item.repeat || dates.start===item.start ? item.completed : item.completed.length ? [dates.start] : []};
}
