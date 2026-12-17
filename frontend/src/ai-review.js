import {compareRows,revisionRows,withParagraphSpacing} from './comparison.js';
import {createMergeState,choiceOf,chooseMergeRegion,chooseAllRegions,editMergeText,followRanges,isIntact,changeCards,toggleCard} from './merge-state.js';

export function draftRequestBranch(messages,message){
 if(message.role!=='assistant')return null;
 let source=message.source;
 if(!source&&message.kind==='draft'){
  const request=messages[messages.findIndex(item=>item.id===message.id)-1];
  if(request?.role==='user'&&request.kind==='draft')source=request.source;
 }
 return typeof source==='string'&&source.startsWith('draft:')?source.slice(6):null;
}

export function draftReplyAction(answer, openDraft) {
 if (!answer?.candidate || !openDraft || answer.source !== 'draft:' + openDraft.id) return null;
 return openDraft.text.trim() ? 'review' : 'insert';
}

// 다른 구절을 고쳤어도 원문을 한 곳에서만 찾을 수 있으면 계속 검토한다.
export function passageStatus({quote,suggestion},original,current){
 const source=original.indexOf(quote),start=current.indexOf(quote);
 if(source<0)return '이전 본문 기준';
 if(source!==original.lastIndexOf(quote)||start!==current.lastIndexOf(quote))return '같은 구절이 여러 곳에 있어요.';
 if(suggestion&&current!==original&&current.includes(suggestion)){
  if(current===original.replace(quote,()=>suggestion))return '반영됨';
  if(start<0){
   // 앞뒤 구절을 고쳐도 처음 인용한 위치에서만 축약·교체 여부를 본다.
   const [range]=followRanges([{start:source,end:source+quote.length}],original,current);
   if(current.slice(range.start,range.end).trim()===suggestion.trim())return '반영됨';
  }else{
   // 제안이 인용문을 포함하면 원래부터 있던 표현인지도 확인한다.
   const offset=suggestion.indexOf(quote);
   if(offset>=0&&start>=offset&&current.startsWith(suggestion,start-offset)
     &&!(source>=offset&&original.startsWith(suggestion,source-offset)))return '반영됨';
  }
 }
 return start<0?'이전 본문 기준':'';
}

// AI 수정안을 작성 중 본문 위에서 한 곳씩 반영하거나 그대로 두는 검토 상태.
// merge는 작성 중 본문을 그대로 두고 시작한 비교 상태(left: AI 수정안, right: 작성 중 본문)이고,
// rejected는 그대로 두기로 한 변경이다. 반영한 변경은 merge에서 left를 고른 변경이다.
export function createReview(candidate,draft,point){
 if(!point){
  const rows=withParagraphSpacing(revisionRows(compareRows(candidate,draft),{pairRewrites:true}),candidate,draft);
  return {merge:createMergeState(candidate,draft,'right',rows),rejected:{}};
 }
 // 피드백에서 이미 한 곳으로 확인한 인용문은 삭제와 삽입으로 쪼개지 않는다.
 const start=draft.indexOf(point.quote),end=start+point.quote.length;
 const change={id:0,left:point.suggestion,right:point.quote,whole:false};
 const pieces=[{type:'equal',text:draft.slice(0,start)},change,{type:'equal',text:draft.slice(end)}];
 const rows=[{key:0,status:'modified',left:{start:0},right:{start:0},pieces}];
 return {merge:{rows,changes:[change],ranges:[{id:0,start,end}],choices:{},keep:'right',text:draft,seq:0},rejected:{}};
}

const without=(map,id)=>{const next={...map};delete next[id];return next;};
const flip=(merge,id)=>chooseMergeRegion(merge,id,'left');

// 직접 수정한 부분은 AI 제안을 다시 고르거나 일괄 취소해도 덮어쓰지 않는다.
export function editReview(review,text){
 if(text===review.merge.text)return review;
 return {...review,merge:editMergeText(review.merge,text,{protectEdges:true})};
}

export function changeStatus(review,id){
 if(review.merge.manual&&!isIntact(review.merge,id))return 'edited';
 if(choiceOf(review.merge,id)==='left')return 'accepted';
 return review.rejected[id]?'rejected':'pending';
}

// decision: accept(반영), reject(그대로), undo(검토 전으로)
export function decideChange(review,id,decision){
 const status=changeStatus(review,id);
 if(status==='edited')return review;
 if(decision==='accept')return status==='accepted'?review:{merge:flip(review.merge,id),rejected:without(review.rejected,id)};
 if(decision==='reject')return {merge:status==='accepted'?flip(review.merge,id):review.merge,rejected:{...review.rejected,[id]:true}};
 if(status==='accepted')return {...review,merge:flip(review.merge,id)};
 return {...review,rejected:without(review.rejected,id)};
}

// 직접 편집한 문장은 카드 목록에서 빠지므로 일괄 선택도 남은 카드에만 적용한다.
function chooseSuggestions(merge,side){
 if(!merge.manual)return chooseAllRegions(merge,side);
 let next=merge;
 for(const {ids} of reviewCards({merge})){
  for(const id of ids)if(choiceOf(next,id)!==side)next=chooseMergeRegion(next,id,side);
 }
 return next;
}

export function acceptAllChanges(review,candidate){
 const merge=chooseSuggestions(review.merge,'left');
 // 개별 구절을 이으면서 생긴 공백 대신 전체 제안의 원래 간격을 쓴다. 직접 쓴 글은 보존한다.
 if(!merge.manual && candidate!=null && merge.text!==candidate){
  const ranges=followRanges(merge.ranges,merge.text,candidate);
  return {merge:{...merge,text:candidate,ranges},rejected:{}};
 }
 return {merge,rejected:{}};
}
export function revertAllChanges(review){return {merge:chooseSuggestions(review.merge,'right'),rejected:{}};}

export const reviewCards=review=>changeCards(review.merge,{showSpaces:true});
// 문장 카드 하나의 변경을 모두 반영하고, 이미 모두 반영했으면 모두 되돌린다.
export function toggleSentence(review,ids){
 const rejected={...review.rejected};for(const id of ids)delete rejected[id];
 return {merge:toggleCard(review.merge,ids),rejected};
}

export function reviewCounts(review){
 const statuses=review.merge.changes.map(change=>changeStatus(review,change.id));
 const count=status=>statuses.filter(value=>value===status).length;
 return {total:statuses.length,accepted:count('accepted'),pending:count('pending'),edited:count('edited')};
}

// 본문에 나오는 순서대로 본 변경 목록.
const order=review=>[...review.merge.ranges].sort((a,b)=>a.start-b.start||a.id-b.id).map(range=>range.id);
export function stepChange(review,id,step){
 const ids=order(review);if(!ids.length)return null;
 const at=ids.indexOf(id);
 return at<0?ids[0]:ids[(at+step+ids.length)%ids.length];
}
// id 다음의 검토 전 변경. 끝에서 처음으로 돌아가며, 남은 변경이 없으면 null이다.
export function nextPendingChange(review,id){
 const ids=order(review),at=ids.indexOf(id);
 for(let k=1;k<=ids.length;k++){const next=ids[(at+k+ids.length)%ids.length];if(changeStatus(review,next)==='pending')return next;}
 return null;
}

// 결과 본문을 그대로인 글과 변경으로 나눈다. text를 이으면 결과 본문이 되고,
// 변경 조각에는 지금 글(current)과 제안 글(proposed)을 함께 담아 검토 전 변경을 나란히 보여 줄 수 있게 한다.
export function reviewSegments(review){
 const {merge}=review,ranges=[...merge.ranges].sort((a,b)=>a.start-b.start||a.id-b.id),out=[];let at=0;
 for(const range of ranges){
  if(range.start>at)out.push({start:at,text:merge.text.slice(at,range.start)});
  const change=merge.changes[range.id];
  out.push({start:range.start,id:range.id,status:changeStatus(review,range.id),text:merge.text.slice(Math.max(at,range.start),range.end),
   current:change.right,proposed:change.left,whole:change.whole});
  at=Math.max(at,range.end);
 }
 if(at<merge.text.length)out.push({start:at,text:merge.text.slice(at)});
 return out;
}

// 채팅의 수정안 카드에 보이는 요약. 작성 중 본문과 달라진 곳의 수와 글자 수 차이다.
export function changeSummary(candidate,draft){
 return {count:candidate===draft?0:createReview(candidate,draft).merge.changes.length,delta:candidate.length-draft.length};
}
