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
      if (known && !local && view.version <= known.version) continue; // 브라우저에서 지웠다. 다음 push가 서버에서 지운다.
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
    // 같은 버전이거나 이 브라우저가 이미 더 새 버전을 받았다(다른 탭이 그사이 저장함). 오래된 응답으로 덮지 않는다.
    if (view.version <= known.version) continue;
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

// 서버와 맞춘 기록 하나를 바꾼다. record가 없으면 뺀다.
export function setScheduleRecord(store, clientId, record) {
  const items = {...syncedItems(store)};
  if (record) items[clientId] = record;
  else delete items[clientId];
  return {...store, scheduleSync: {items}};
}

const schedulePath = clientId => '/api/schedule-items/' + encodeURIComponent(clientId);

// 바뀐 일정을 보낸다. 지원 건을 다 보낸 뒤에 불러야 같은 회차에 서버 번호를 받은 지원 건의 일정도 올라간다.
// 하나씩 끝날 때마다 onRecord(clientId, record|null)로 알려 중간에 끊겨도 그때까지 맞춘 기록이 남는다.
// 409는 onConflict로 알린다. 404(지원 건이 서버에서 지워짐)와 다른 4xx는 failed에 적어 내용이 바뀔 때까지 다시 보내지 않는다.
// 연결 실패와 5xx는 던진다. 돌려주는 값은 화면에 보일 저장 실패 문구다.
export async function pushSchedule(store, send, {conflicts = new Set(), failed = new Map(), onRecord, onConflict}) {
  const {puts, deletes} = schedulePushes(store, conflicts);
  for (const clientId of deletes) {
    try { await send('DELETE', schedulePath(clientId)); } catch (error) { if (error.status !== 404) throw error; }
    onRecord(clientId, null);
  }
  let error = '';
  for (const {clientId, body, version} of puts) {
    const key = JSON.stringify(body);
    const known = failed.get(clientId);
    if (known?.key === key) { error ||= known.message; continue; }
    try {
      const result = await send('PUT', schedulePath(clientId), body, version);
      failed.delete(clientId);
      onRecord(clientId, {version: result.version ?? result.body.version, synced: body});
    } catch (cause) {
      if (cause.status === 409) { onConflict(clientId); continue; }
      if (!cause.status || cause.status >= 500) throw cause;
      const message = cause.status === 404 ? '' : '일정 ' + body.title + ': ' + cause.message;
      failed.set(clientId, {key, message});
      error ||= message;
    }
  }
  return error;
}

// 충돌한 일정(ids)을 서버 값으로 바꾼다. 서버에 없으면 브라우저에서도 지우고,
// 지원 건이 이 브라우저에 없어 둘 곳이 없으면 기록만 뺀다. 다음 목록 받기가 다시 정한다.
export function takeServerSchedule(store, views, ids) {
  const entries = scheduleEntries(store);
  const byId = new Map(views.map(view => [view.clientId, view]));
  let next = store;
  for (const id of ids) {
    const local = entries.get(id);
    const view = byId.get(id);
    const isEvent = view?.applicationId != null;
    const target = isEvent ? next.applications.find(application => syncable(application) && application.server.id === view.applicationId) : null;
    const incoming = view && (isEvent ? eventFromView(view) : scheduleFromView(view));
    const keep = view && (!isEvent || target);
    // 지금 자리에서 빼고, 서버 값이 있으면 그 자리(같은 지원 건이면 원래 순서)에 둔다.
    let scheduleItems = next.scheduleItems || [];
    let applications = next.applications;
    if (local && local.applicationLocalId === null) {
      scheduleItems = keep && !isEvent ? scheduleItems.map(item => item.id === id ? incoming : item) : scheduleItems.filter(item => item.id !== id);
    } else if (local) {
      applications = applications.map(application => application.id !== local.applicationLocalId ? application : {...application,
        events: keep && target?.id === application.id ? application.events.map(event => event.id === id ? incoming : event)
          : application.events.filter(event => event.id !== id)});
    }
    if (keep && !isEvent && !scheduleItems.some(item => item.id === id)) scheduleItems = [...scheduleItems, incoming];
    if (keep && isEvent) {
      applications = applications.map(application => application.id === target.id && !application.events.some(event => event.id === id)
        ? {...application, events: [...application.events, incoming]} : application);
    }
    next = setScheduleRecord({...next, scheduleItems, applications}, id,
      keep ? {version: view.version, synced: isEvent ? eventBody(incoming, view.applicationId) : scheduleBody(incoming)} : null);
  }
  return next;
}

// 다른 탭의 작업공간을 받을 때 이 탭이 이미 받은 더 새 일정 버전은 유지한다. 잃으면 옛 버전으로 보내 충돌로 멈춘다.
// 받은 쪽에 없는 기록은 되살리지 않는다. 지워서 뺀 기록을 되살리면 탭끼리 지우기를 되풀이한다.
export function keepNewerScheduleSync(current, incoming) {
  const mine = syncedItems(current);
  const theirs = syncedItems(incoming);
  const newer = Object.keys(mine).filter(id => theirs[id] && theirs[id].version < mine[id].version);
  if (!newer.length) return incoming;
  const items = {...theirs};
  for (const id of newer) items[id] = mine[id];
  return {...incoming, scheduleSync: {items}};
}
