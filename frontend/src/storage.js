import {emptyStore, seedStore} from './seed.js';
import {validateStore} from './model.js';

export const STORE_KEY = 'janovel.frontend.v1';
export const workspaceKey = accountId => accountId == null ? STORE_KEY : STORE_KEY + '.account.' + accountId;

function readStore(raw, key) {
  if (raw == null) return null;
  const store = validateStore(JSON.parse(raw));
  if (key === STORE_KEY && store.applications.some(application => application.server)) return null;
  return store;
}

export function loadStore(key, {userName = '', storage} = {}) {
  let saved;
  try {
    saved = readStore((storage ?? globalThis.localStorage).getItem(key), key);
  } catch {
    // 손상됐거나 읽을 수 없는 저장소는 새 작업공간으로 시작한다.
  }
  if (key === STORE_KEY) return saved ?? seedStore();
  return saved ? {...saved, profile: {...saved.profile, name: userName}} : emptyStore(userName);
}

export function saveStore(key, data, storage = globalThis.localStorage) {
  storage.setItem(key, JSON.stringify(data));
}

export function storeFromOtherTab(event, key = STORE_KEY) {
  if (event.key !== key) return null;
  try {
    return readStore(event.newValue, key);
  } catch {
    return null;
  }
}

export function forgetPreviewKeys(storage) {
  try {
    const browserStorage = storage ?? globalThis.localStorage;
    for (let index = browserStorage.length - 1; index >= 0; index--) {
      const key = browserStorage.key(index);
      if (key?.startsWith('janovel.essay-template.access.')) browserStorage.removeItem(key);
    }
  } catch {
    // 저장소 사용이 제한된 환경에서도 로그인 상태는 확인할 수 있다.
  }
}

function database(){return new Promise((resolve,reject)=>{const request=indexedDB.open('janovel-attachments',1);request.onupgradeneeded=()=>request.result.createObjectStore('files');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
export async function putAttachment(id,file){const db=await database();try{await new Promise((resolve,reject)=>{const tx=db.transaction('files','readwrite');tx.objectStore('files').put(file,id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
export async function getAttachment(id){const db=await database();try{return await new Promise((resolve,reject)=>{const req=db.transaction('files').objectStore('files').get(id);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}finally{db.close();}}

export async function deleteAttachment(id) {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('files', 'readwrite');
      transaction.objectStore('files').delete(id);
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}
