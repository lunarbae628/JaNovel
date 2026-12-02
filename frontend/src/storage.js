import {seedStore} from './seed.js';
import {validateStore} from './model.js';
export const STORE_KEY='janovel.frontend.v1';
// 저장 데이터를 읽지 못하면 예시 데이터로 새로 시작한다. 직접 등록한 지원 건과 자소서는 서버에서 다시 받는다.
export function loadStore(){try{const raw=localStorage.getItem(STORE_KEY);return raw?validateStore(JSON.parse(raw)):seedStore();}catch{return seedStore();}}
export function saveStore(data){localStorage.setItem(STORE_KEY,JSON.stringify(data));}
// 다른 탭이 저장한 작업공간을 읽는다. 다른 키, 지운 값, 깨진 값이면 null이다.
export function storeFromOtherTab(event){
 if(event.key!==STORE_KEY||event.newValue==null)return null;
 try{return validateStore(JSON.parse(event.newValue));}catch{return null;}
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
