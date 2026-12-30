import {replaceOccurrence} from './schedule.js';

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
    ...(event.type === '면접' && event.interviewType && {interviewType:event.interviewType}),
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
  const event = {id: view.clientId, title: view.title, type: view.type ?? '기타', date, time: date ? hhmm(view.startTime) || '' : '', note: view.note ?? ''};
  if (view.type === '면접' && view.interviewType) event.interviewType = view.interviewType;
  if (date && view.endDate && view.endDate !== date) event.endDate = view.endDate;
  if (date && view.endTime) event.endTime = hhmm(view.endTime);
  if (view.color && view.color !== 'default') event.color = view.color;
  return event;
}


export const scheduleKey = ['schedule-items'];
export const visibleSchedule = (rows, applications) => rows.filter(row => row.applicationId == null ||
  applications.some(application => application.id === row.applicationId));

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
    async replaceOccurrence(clientId, date, replacement, version) {
      const body = {replacementId:replacement.id, replacement:scheduleBody(replacement)};
      return (await send('PUT', path(clientId) + '/occurrences/' + encodeURIComponent(date), body, version)).body;
    },
    async remove(clientId, version) { await send('DELETE', path(clientId), undefined, version); },
  };
}

// 체크·수정·삭제는 같은 항목의 앞 응답 버전을 이어받는다.
export function createScheduleWriter(api, {read, update}) {
  const tails = new Map();
  const owned = new Map();
  function enqueue(id, action) {
    const pending = (tails.get(id) || Promise.resolve()).then(action);
    tails.set(id, pending);
    pending.finally(() => { if (tails.get(id) === pending) tails.delete(id); }).catch(() => {});
    return pending;
  }
  const put = async (id, body, version) => {
    const saved = await api.save(id, body, version);
    const chain=owned.get(id);
    owned.set(id,{base:chain?.version===version ? chain.base : version,version:saved.version});
    update(rows => [...rows.filter(row => row.clientId !== id),saved]);
    return saved;
  };
  // 캐시의 버전이 이 탭의 성공 응답일 때만 승격한다. 포커스 재조회가 받은 다른 탭 버전은 쓰지 않는다.
  function latestOwnVersion(id,version) {
    const row=read().find(row=>row.clientId===id),chain=owned.get(id);
    return chain && row?.version===chain.version && version>=chain.base && version<=chain.version ? row.version : version;
  }
  return {
    save:(id,body,version=0) => enqueue(id, () => put(id,body,latestOwnVersion(id,version))),
    replaceOccurrence:(original,date,item) => enqueue(original.id, async () => {
      const version = latestOwnVersion(original.id,original.version);
      const source = version === original.version ? original : scheduleFromView(read().find(row => row.clientId === original.id));
      const [, replacement] = replaceOccurrence(source,date,item);
      const saved = await api.replaceOccurrence(original.id,date,replacement,version);
      // 분리 전의 전체 일정 저장이 새로 제외한 날짜를 되살리지 않게 한다.
      owned.delete(original.id);
      update(rows => [...rows.filter(row => row.clientId !== original.id && row.clientId !== replacement.id),
        saved.original,saved.replacement]);
      return saved;
    }),
    remove:(id,version) => enqueue(id, async () => {
      await api.remove(id,latestOwnVersion(id,version));
      update(rows => rows.filter(row => row.clientId !== id));
    }),
    change:(id,change) => enqueue(id, async () => {
      const before = read().find(row => row.clientId === id);
      const next = change(before);
      update(rows => rows.map(row => row.clientId === id ? next : row));
      try { return await put(id,next,before.version); }
      catch(error) {
        update(rows => rows.map(row => row.clientId === id ? before : row));
        throw error;
      }
    }),
  };
}

export function scheduleStore(store, rows) {
  const visible = visibleSchedule(rows, store.applications);
  return {...store, scheduleItems: visible.filter(row => row.applicationId == null)
    .map(row => ({...scheduleFromView(row), version:row.version})),
    applications: store.applications.map(application => ({...application,
      events: visible.filter(row => row.applicationId === application.id)
        .map(row => ({...eventFromView(row), version:row.version})),
    })),
  };
}

export function moveScheduleItem(item, dates) {
  return {...item,...dates,completed:item.repeat || dates.start===item.start ? item.completed : item.completed.length ? [dates.start] : []};
}
