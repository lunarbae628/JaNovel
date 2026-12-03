// 개인 일정과 지원 건 일정을 서버 /api/schedule-items에 맞추는 순수 계산이다. 요청은 보내지 않는다.
//
// store.scheduleSync = {items: {[clientId]: {version, synced}}}
// synced는 서버와 마지막으로 맞춘 scheduleBody/eventBody 결과다. 지금 본문이 synced와 다르면 브라우저에서 고친 것이다.

const REPEAT_TO_SERVER = new Map([[false, 'none'], [true, 'daily'], ['weekly', 'weekly']]);
const REPEAT_FROM_SERVER = {none: false, daily: true, weekly: 'weekly'};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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

const syncedItems = store => store.scheduleSync?.items || {};
const syncable = application => !application.example && Number.isInteger(application.server?.id);

export function scheduleEntries(store) {
  const entries = new Map();
  for (const item of store.scheduleItems || []) entries.set(item.id, {body: scheduleBody(item), applicationLocalId: null});
  for (const application of store.applications) {
    if (!syncable(application)) continue;
    for (const event of application.events) entries.set(event.id, {body: eventBody(event, application.server.id), applicationLocalId: application.id});
  }
  return entries;
}

export function schedulePushes(store, conflicts = new Set()) {
  const entries = scheduleEntries(store);
  const items = syncedItems(store);
  const puts = [], deletes = [];
  for (const [clientId, {body}] of entries) {
    if (conflicts.has(clientId)) continue;
    const known = items[clientId];
    if (!known || !same(known.synced, body)) puts.push({clientId, body, version: known ? known.version : null});
  }
  for (const clientId of Object.keys(items)) if (!entries.has(clientId) && !conflicts.has(clientId)) deletes.push(clientId);
  return {puts, deletes};
}

export function mergeServerSchedule(store, views) {
  const entries = scheduleEntries(store);
  const items = {...syncedItems(store)};
  const conflicts = [];
  let scheduleItems = [...(store.scheduleItems || [])];
  let applications = store.applications;
  const replaceEvents = (localId, change) => {
    applications = applications.map(application => application.id === localId ? {...application, events: change(application.events)} : application);
  };
  const seen = new Set();

  for (const view of views) {
    const id = view.clientId;
    seen.add(id);
    const known = items[id];
    const local = entries.get(id);
    const isEvent = view.applicationId != null;
    const incoming = isEvent ? eventFromView(view) : scheduleFromView(view);
    const body = isEvent ? eventBody(incoming, view.applicationId) : scheduleBody(incoming);
    const record = {version: view.version, synced: body};

    if (!known || !local) {
      if (known && !local && known.version === view.version) continue; // 브라우저에서 지웠다. 다음 push가 서버에서 지운다.
      if (known && !local) {conflicts.push(id); continue;}
      if (local) { // 서버 기록 없이 같은 id가 이미 브라우저에 있다. 브라우저 값을 올리게 둔다.
        items[id] = {version: view.version, synced: body};
        continue;
      }
      if (!isEvent) scheduleItems.push(incoming);
      else {
        const target = applications.find(application => syncable(application) && application.server.id === view.applicationId);
        if (!target) continue;
        replaceEvents(target.id, events => [...events, incoming]);
      }
      items[id] = record;
      continue;
    }
    if (known.version === view.version) continue;
    if (!same(known.synced, local.body)) {conflicts.push(id); continue;}
    if (local.applicationLocalId === null) scheduleItems = scheduleItems.map(item => item.id === id ? incoming : item);
    else replaceEvents(local.applicationLocalId, events => events.map(event => event.id === id ? incoming : event));
    items[id] = record;
  }

  for (const id of Object.keys(items)) {
    if (seen.has(id)) continue;
    const local = entries.get(id);
    delete items[id];
    if (!local || !same(syncedItems(store)[id].synced, local.body)) continue; // 고친 일정은 다시 만들게 둔다.
    if (local.applicationLocalId === null) scheduleItems = scheduleItems.filter(item => item.id !== id);
    else replaceEvents(local.applicationLocalId, events => events.filter(event => event.id !== id));
  }

  return {store: {...store, scheduleItems, applications, scheduleSync: {items}}, conflicts};
}
