import React,{useEffect,useRef,useState} from 'react';
import {BackLink,Field,Notice,Modal} from '../components/UI.jsx';
import {RecordSelect} from './Editor.jsx';
import {createMergeState,chooseMergeRegion,chooseAllRegions,editMergeText,mergeHighlights} from '../merge-state.js';
import {VersionText,MergeDraft} from '../components/Diff.jsx';
import {resolveRecord,errorMessage} from '../model.js';
import {combineWritingOptions,newVersionName} from '../writing-options.js';
import {serverRequest} from '../server-api.js';
import {writingKey} from '../use-writing-sync.js';
import {receiveVersion,snapshotKey} from '../writing-sync.js';

export default function Merge({application:a,question:q,query,navigate,onSave,essayTemplate,serverQuestionId,profile}){
 const limit=essayTemplate ? q.templateLimit : q.limit;
 const first='draft:'+q.branches[0].id;
 const valid=key=>{try{resolveRecord(q,key);return key}catch{return first}};
 const[left,setLeft]=useState(valid(query.get('left')||first));
 const[right,setRight]=useState(valid(query.get('right')||('draft:'+(q.branches[1]?.id||q.branches[0].id))));
 const l=resolveRecord(q,left),r=resolveRecord(q,right);
 const[session,setSession]=useState(()=>createMergeState(l.text,r.text));
 const[name,setName]=useState('합친 버전'),[description,setDescription]=useState(''),[nameError,setNameError]=useState('');
 const[error,setError]=useState(''),[confirm,setConfirm]=useState(false),[pending,setPending]=useState(null),[saving,setSaving]=useState(false);
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 function changeSource(side,key){
  if((side==='left'?left:right)===key)return;
  if(session.manual||Object.values(session.choices).some(Boolean)){setPending({side,key});return;}
  resetSource(side,key);
 }
 function resetSource(side,key){
  const nextLeft=side==='left'?key:left,nextRight=side==='right'?key:right;
  setLeft(nextLeft);setRight(nextRight);setSession(createMergeState(resolveRecord(q,nextLeft).text,resolveRecord(q,nextRight).text));setPending(null);setError('');
 }
 // 서버와 연결된 문항은 조합 결과를 서버에 만든다. 브라우저에만 버전이 생기지 않게 한다.
 async function finishOnServer(){
  // 서버 이력을 받은 적이 없으면 만든 버전을 화면에 넣을 수 없으므로 작성 화면에서 이력을 먼저 불러오게 한다.
  if(q.writingServer?.key!==writingKey(profile,serverQuestionId)){setError('서버 이력을 불러온 뒤 다시 시도해 주세요.');setConfirm(false);return;}
  let versionName;
  try{versionName=newVersionName(q,name,'합친 버전');}catch(e){setNameError(errorMessage(e));return;}
  setSaving(true);
  try{
   const {body}=await serverRequest(profile)('POST','/api/questions/'+serverQuestionId+'/combinations',{body:session.text,name:versionName,description});
   const first=body?.snapshots?.[0];
   if(!Number.isSafeInteger(body?.id)||!Number.isSafeInteger(first?.id))throw new Error('INVALID_VERSION');
   onSave(current=>receiveVersion(current,writingKey(profile,serverQuestionId),body));
   // 저장을 기다리는 사이 화면을 떠났으면 결과만 반영하고 원래 문항으로 돌려보내지 않는다.
   if(mounted.current)navigate(`/write/${a.id}/${q.id}?record=${encodeURIComponent('snapshot:'+snapshotKey(first.id))}`);
  }catch(e){
   if(!mounted.current)return;
   if(e.code==='DUPLICATE_VERSION_NAME'){setNameError(errorMessage(new Error(e.code)));return;}
   setError(e.body?.message||'서버에 저장하지 못했어요. 다시 시도해 주세요.');setConfirm(false);
  }finally{if(mounted.current)setSaving(false);}
 }
 function finish(){
  if(saving)return;
  if(serverQuestionId!=null){finishOnServer();return;}
  try{
   const result=combineWritingOptions(q,{leftId:left,rightId:right,text:session.text,name,description});
   onSave(result.question);navigate(`/write/${a.id}/${q.id}?record=${encodeURIComponent('snapshot:'+result.snapshotId)}`);
  }catch(e){if(e.message==='DUPLICATE_VERSION_NAME'){setNameError(errorMessage(e));return;}setError(errorMessage(e));setConfirm(false);}
 }
 const choose=side=>id=>setSession(current=>chooseMergeRegion(current,id,side));
 const chooseAll=side=>setSession(current=>chooseAllRegions(current,side));
 return <>
  <main className="merge-page">
   <BackLink className="page-back" to={`/write/${a.id}/${q.id}?record=${encodeURIComponent(left)}`}>작성 화면</BackLink>
   <div className="merge-title-row">
    <div><p className="merge-context">{a.company} · 버전 합치기</p><div className="question-heading"><h1>{q.prompt}</h1></div></div>
    <div className="merge-title-actions">
     <small>달라진 부분을 누르면 결과에 반영, 다시 누르면 취소</small>
     <div className="merge-all"><button className="text-button" onClick={()=>chooseAll('left')}>왼쪽 전체</button><button className="text-button" onClick={()=>chooseAll('right')}>오른쪽 전체</button></div>
     <button className="button primary" onClick={()=>setConfirm(true)} disabled={!session.text.trim()}>합쳐서 새 버전 만들기</button>
    </div>
   </div>
   {error&&<Notice type="error">{error}</Notice>}
   <div className="merge-columns">
    <section aria-label="왼쪽 본문"><div className="record-heading"><RecordSelect question={q} value={left} onChange={key=>changeSource('left',key)} label="기준 버전"/><small>{l.text.length.toLocaleString()}자</small></div><div className="merge-pane-body"><VersionText state={session} side="left" onChoose={choose('left')}/></div></section>
    <section className="merge-result" aria-label="새 버전 본문"><div className="record-heading"><strong>결과</strong><small className={limit!=null&&session.text.length>limit?'over-limit':''}>{session.text.length.toLocaleString()}{limit==null?'':' / '+limit.toLocaleString()}자</small></div><MergeDraft label="결과 본문" text={session.text} onChange={text=>setSession(current=>editMergeText(current,text))} highlights={mergeHighlights(session)} flash={session.last} placeholder="좌우에서 남길 부분을 누르세요."/></section>
    <section aria-label="오른쪽 본문"><div className="record-heading"><RecordSelect question={q} value={right} onChange={key=>changeSource('right',key)} label="함께 참고할 기록"/><small>{r.text.length.toLocaleString()}자</small></div><div className="merge-pane-body"><VersionText state={session} side="right" onChoose={choose('right')}/></div></section>
   </div>
  </main>
  {confirm&&<Modal title="합쳐서 새 버전 만들기" onClose={()=>{if(!saving)setConfirm(false)}}><form onSubmit={e=>{e.preventDefault();finish()}}><Field label="버전 이름"><input aria-label="새 버전 이름" disabled={saving} value={name} onChange={e=>{setName(e.target.value);setNameError('');}} maxLength={100}/></Field>{nameError&&<Notice type="error">{nameError}</Notice>}<Field label="설명 · 선택"><textarea aria-label="버전 설명" disabled={saving} value={description} onChange={e=>setDescription(e.target.value)} maxLength={2000} rows={3}/></Field><Notice>원본 두 본문은 그대로 두고 새 버전과 첫 스냅샷을 만듭니다.</Notice><div className="form-actions"><button className="button" type="button" disabled={saving} onClick={()=>setConfirm(false)}>취소</button><button className="button primary" type="submit" disabled={saving}>{saving?'저장 중…':'새 버전 만들기'}</button></div></form></Modal>}
  {pending&&<Modal title="비교할 버전 변경" onClose={()=>setPending(null)}><p>선택한 구절과 직접 수정한 결과를 초기화하고 새 버전을 비교합니다.</p><div className="form-actions"><button className="button" onClick={()=>setPending(null)}>계속 편집</button><button className="button primary" onClick={()=>resetSource(pending.side,pending.key)}>버전 변경</button></div></Modal>}
 </>;
}
