import {isDateKey} from './schedule.js';

export const MIN_CHAT_WIDTH = 260;
export const MAX_CHAT_WIDTH = 900;

const preferencesKey = accountId => 'janovel.preferences.' + accountId;

function normalize(value) {
  const left = value?.leftWidth;
  const right = value?.rightWidth;
  const ids = Array.isArray(value?.recentApplications) ? value.recentApplications : [];
  const order = Array.isArray(value?.boardOrder) ? [...new Set(value.boardOrder.filter(id => Number.isSafeInteger(id) && id > 0))] : [];
  const dayOrder = Object.fromEntries(Object.entries(value?.scheduleDayOrder ?? {})
    .filter(([day, keys]) => isDateKey(day) && Array.isArray(keys))
    .map(([day, keys]) => [day, [...new Set(keys.filter(key => typeof key === 'string' && key))]])
    .filter(([, keys]) => keys.length > 1));
  return {
    ...(Object.keys(dayOrder).length > 0 && {scheduleDayOrder: dayOrder}),
    ...(order.length > 0 && {boardOrder: order, boardManual: value.boardManual === true}),
    ...(value?.contextIntroClosed === true && {contextIntroClosed:true}),
    sidebarCollapsed: value?.sidebarCollapsed === true,
    leftWidth: Number.isFinite(left) && left >= 200 && left <= 620 ? left : 240,
    rightWidth: Number.isFinite(right) && right >= MIN_CHAT_WIDTH && right <= MAX_CHAT_WIDTH ? right : 320,
    recentApplications: [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 2),
  };
}

export function readPreferences(storage, accountId) {
  try {
    return normalize(JSON.parse(storage.getItem(preferencesKey(accountId))));
  } catch {
    return normalize(null);
  }
}

export function writePreferences(storage, accountId, value) {
  try {
    storage.setItem(preferencesKey(accountId), JSON.stringify(normalize(value)));
  } catch {
    // 저장 공간을 쓸 수 없으면 현재 화면 설정은 메모리에 남긴다.
  }
}
