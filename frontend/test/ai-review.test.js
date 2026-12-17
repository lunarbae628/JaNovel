import test from 'node:test';
import assert from 'node:assert/strict';
import {passageStatus,createReview,editReview,changeStatus,decideChange,acceptAllChanges,revertAllChanges,toggleSentence,reviewCounts,stepChange,nextPendingChange,reviewSegments,changeSummary,reviewCards,draftRequestBranch} from '../src/ai-review.js';

const draft='결제는 신뢰가 중요한 영역입니다. 그래서 결제 플랫폼에서 일하고 싶습니다.\n입사 후에는 장애 대응을 배우고 싶습니다.';
const candidate='결제는 신뢰가 중요한 영역입니다. 결제 플랫폼에서 이 책임을 함께 지고 싶습니다.\n입사 후 1년 안에 장애 대응을 익히겠습니다.';
const idOf=(review,word)=>{const change=review.merge.changes.find(c=>c.left.includes(word)||c.right.includes(word));assert.ok(change,'"'+word+'"가 든 변경이 없음');return change.id;};

test('피드백 한 건의 문장 교체는 삽입과 삭제로 나뉘지 않고 인용한 자리에서만 바뀐다',()=>{
 const point={quote:'중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다.',suggestion:'주문 처리 방식을 바꿔 축제 부스의 대기 시간을 4분의 1로 줄였습니다.'};
 const original=point.quote+' 대학 축제에서 협업을 배웠습니다.\n\n다음 문단입니다.';
 const proposed=point.suggestion+' 대학 축제에서 협업을 배웠습니다.\n\n다음 문단입니다.';
 const review=createReview(proposed,original,point);
 assert.equal(reviewCounts(review).total,1);
 const [change]=reviewSegments(review);
 assert.equal(change.current,point.quote);
 assert.equal(change.proposed,point.suggestion);
 assert.equal(decideChange(review,0,'accept').merge.text,proposed);
 assert.equal(toggleSentence(review,reviewCards(review)[0].ids).merge.text,proposed);
 assert.equal(revertAllChanges(acceptAllChanges(review)).merge.text,original);
});

test('각 AI 초안은 바로 앞의 요청에 저장된 작성 버전을 사용한다',()=>{
 const first={id:'answer-a',role:'assistant',kind:'draft'},second={id:'answer-b',role:'assistant',kind:'draft'};
 const messages=[
  {id:'ask-a',role:'user',kind:'draft',source:'draft:version-a'},first,
  {id:'ask-b',role:'user',kind:'draft',source:'draft:version-b'},second,
 ];
 assert.equal(draftRequestBranch(messages,first),'version-a');
 assert.equal(draftRequestBranch(messages,second),'version-b');
 assert.equal(draftRequestBranch([first],first),null);
});

test('일반 채팅으로 받은 한 문장 수정안도 요청한 작성 버전에서 비교한다',()=>{
 const answer={id:'a',role:'assistant',kind:'chat',source:'draft:version-a',candidate:'수정한 글'};
 assert.equal(draftRequestBranch([answer],answer),'version-a');
 assert.equal(draftRequestBranch([],{...answer,source:'snapshot:record'}),null);
});

test('AI 수정안 검토는 작성 중 본문 그대로 시작하고 모든 변경이 검토 전이다',()=>{
 const review=createReview(candidate,draft);
 assert.equal(review.merge.text,draft);
 assert.ok(review.merge.changes.length>=2);
 assert.ok(review.merge.changes.every(change=>changeStatus(review,change.id)==='pending'));
 assert.deepEqual(reviewCounts(review),{total:review.merge.changes.length,accepted:0,pending:review.merge.changes.length,edited:0});
});

test('변경을 반영하면 본문에 수정안 문구가 들어가고 되돌리면 원래 본문으로 돌아간다',()=>{
 let review=createReview(candidate,draft);const id=idOf(review,'책임');
 review=decideChange(review,id,'accept');
 assert.equal(changeStatus(review,id),'accepted');
 assert.match(review.merge.text,/이 책임을 함께 지고/);
 review=decideChange(review,id,'undo');
 assert.equal(changeStatus(review,id),'pending');
 assert.equal(review.merge.text,draft);
});

test('그대로 두기로 한 변경은 본문을 바꾸지 않고, 반영했던 변경을 그대로 두면 원래 문구로 돌아간다',()=>{
 let review=createReview(candidate,draft);const id=idOf(review,'책임');
 review=decideChange(review,id,'reject');
 assert.equal(changeStatus(review,id),'rejected');
 assert.equal(review.merge.text,draft);
 review=decideChange(review,id,'accept');
 assert.equal(changeStatus(review,id),'accepted');
 review=decideChange(review,id,'reject');
 assert.equal(changeStatus(review,id),'rejected');
 assert.equal(review.merge.text,draft);
 review=decideChange(review,id,'undo');
 assert.equal(changeStatus(review,id),'pending');
});

test('모두 반영하면 수정안과 같은 본문이 되고 모두 되돌리면 작성 중 본문으로 돌아간다',()=>{
 let review=decideChange(createReview(candidate,draft),0,'reject');
 review=acceptAllChanges(review);
 assert.equal(review.merge.text,candidate);
 assert.equal(reviewCounts(review).accepted,review.merge.changes.length);
 review=revertAllChanges(review);
 assert.equal(review.merge.text,draft);
 assert.equal(reviewCounts(review).pending,review.merge.changes.length);
});

test('부분 수정 카드를 누르면 그 문장의 변경을 함께 반영하고 다시 누르면 되돌린다',()=>{
 let review=createReview(candidate,draft);
 const card=reviewCards(review).find(item=>item.reference.some(part=>part.text.includes('익히겠습니다')));
 assert.ok(card);
 review=toggleSentence(review,card.ids);
 assert.ok(card.ids.every(id=>changeStatus(review,id)==='accepted'));
 assert.match(review.merge.text,/1년 안에 장애 대응을 익히겠습니다/);
 review=toggleSentence(review,card.ids);
 assert.equal(review.merge.text,draft);
});

test('다음 검토할 변경은 처리한 변경을 건너뛰고 끝에서 처음으로 돌아간다',()=>{
 let review=createReview(candidate,draft);
 const order=review.merge.ranges.map(range=>range.id);
 assert.equal(stepChange(review,order.at(-1),1),order[0]);
 assert.equal(stepChange(review,order[0],-1),order.at(-1));
 review=decideChange(review,order[1],'accept');
 assert.equal(nextPendingChange(review,order[0]),order[2]??order[0]);
 for(const id of order)review=decideChange(review,id,'reject');
 assert.equal(nextPendingChange(review,order[0]),null);
});

test('본문 조각은 검토 전 변경에 지금 글과 제안 글을 함께 담고 반영한 변경은 본문 그대로 보여 준다',()=>{
 let review=createReview(candidate,draft);const id=idOf(review,'책임');
 const pending=reviewSegments(review).find(part=>part.id===id);
 assert.equal(pending.status,'pending');
 assert.match(pending.current,/일하고/);
 assert.match(pending.proposed,/책임/);
 assert.equal(reviewSegments(review).map(part=>part.text).join(''),draft);
 review=decideChange(review,id,'accept');
 assert.equal(reviewSegments(review).map(part=>part.text).join(''),review.merge.text);
});

test('수정안 요약은 작성 중 본문과 달라진 곳의 수와 글자 수 차이를 알려 준다',()=>{
 const summary=changeSummary(candidate,draft);
 assert.equal(summary.count,createReview(candidate,draft).merge.changes.length);
 assert.equal(summary.delta,candidate.length-draft.length);
 assert.deepEqual(changeSummary(draft,draft),{count:0,delta:0});
});

test('늦게 도착한 초안은 요청한 버전을 열고 있을 때만 반영하거나 검토한다', async () => {
 const {draftReplyAction} = await import('../src/ai-review.js');
 const answer = {role:'assistant',kind:'draft',source:'draft:a',candidate:'AI 초안'};
 assert.equal(draftReplyAction(answer,{id:'a',text:''}),'insert');
 assert.equal(draftReplyAction(answer,{id:'a',text:'먼저 작성한 본문'}),'review');
 assert.equal(draftReplyAction(answer,{id:'b',text:''}),null);
 assert.equal(draftReplyAction(answer,null),null);
 assert.equal(draftReplyAction({...answer,candidate:''},{id:'a',text:''}),null);
});

test('직접 수정한 구절은 AI 제안을 고르거나 모두 취소해도 덮어쓰지 않는다',()=>{
 const review=createReview('시작입니다.\n\n마지막입니다.','처음입니다.\n\n끝입니다.');
 const revised=editReview(decideChange(review,0,'accept'),'직접 고친 첫 문장입니다.\n\n끝입니다.');
 assert.equal(changeStatus(revised,0),'edited');
 assert.equal(decideChange(revised,0,'undo').merge.text,revised.merge.text);
 assert.equal(acceptAllChanges(revised).merge.text,'직접 고친 첫 문장입니다.\n\n마지막입니다.');
 assert.equal(revertAllChanges(acceptAllChanges(revised)).merge.text,revised.merge.text);
 assert.equal(reviewSegments(revised).map(item=>item.text).join(''),revised.merge.text);
});

test('AI 제안 전체를 편집할 때 긴 문장 교체 뒤의 띄어쓰기가 중복되지 않고 직접 쓴 부분은 유지된다',()=>{
 const before='중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다. 대학 축제에서 협업을 배웠습니다.';
 const after='주문 처리 방식을 바꿔 축제 부스의 대기 시간을 4분의 1로 줄였습니다. 대학 축제에서 협업을 배웠습니다.';
 const review=createReview(after,before);
 const accepted=acceptAllChanges(review,after);
 assert.equal(accepted.merge.text,after);
 assert.equal(revertAllChanges(accepted).merge.text,before);
 const manual=editReview(accepted,after+' 새로 작성한 문장입니다.');
 assert.equal(acceptAllChanges(manual,after).merge.text,manual.merge.text);
});

test('같은 문단 안에서 교체된 문장과 뒤에 고친 어절은 따로 선택하고 취소한다',()=>{
 const first='중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다.';
 const proposal='주문 처리 방식을 바꿔 축제 부스의 대기 시간을 4분의 1로 줄였습니다.';
 const rest=' 대학 축제에서 주문 처리 시스템을 만들며 협업의 중요성을 배웠습니다.';
 const before=first+rest,after=proposal+rest.replace('대학','학교');
 const review=createReview(after,before);
 assert.equal(reviewCounts(review).total,2);
 const picked=decideChange(review,0,'accept');
 assert.equal(picked.merge.text,proposal+rest);
 assert.equal(decideChange(picked,1,'accept').merge.text,after);
 assert.equal(decideChange(picked,0,'undo').merge.text,before);
 assert.equal(reviewCards(review).length,2);
});

test('AI가 한 문단 전체를 교체하면 한 번에 선택하고 원문을 중복하지 않는다',()=>{
 const before='중학교 때부터 개발을 좋아해 다양한 프로젝트에 참여했습니다.';
 const after='주문 처리 방식을 바꿔 축제 부스의 대기 시간을 4분의 1로 줄였습니다.';
 const review=createReview(after,before);
 assert.equal(reviewCounts(review).total,1);
 assert.equal(changeSummary(after,before).count,1);
 assert.equal(reviewCards(review).length,1);
 const picked=decideChange(review,0,'accept');
 assert.equal(picked.merge.text,after);
 assert.equal(decideChange(picked,0,'undo').merge.text,before);
});

test('부분 수정에서 전체 해제해도 직접 편집해서 선택 목록에서 빠진 문장은 바뀌지 않는다',()=>{
 const before='대학 축제에서 주문 시스템을 개발했습니다. 점심시간에 주문이 몰렸습니다.';
 const after='학교 축제에서 주문 시스템을 만들었습니다. 점심 무렵 주문이 몰렸습니다.';
 const revised=editReview(acceptAllChanges(createReview(after,before),after),after.replace('학교','교내'));
 assert.equal(reviewCards(revised).length,1);
 assert.equal(revertAllChanges(revised).merge.text,'교내 축제에서 주문 시스템을 만들었습니다. 점심시간에 주문이 몰렸습니다.');
});

test('두 문장에서 어절만 고친 AI 제안도 문장 카드가 따로 생긴다',()=>{
 const before='대학 축제에서 주문 시스템을 개발했습니다. 점심시간에 주문이 몰렸습니다.';
 const after=before.replace('대학','학교').replace('점심시간에','점심 무렵');
 const review=createReview(after,before),cards=reviewCards(review);
 assert.equal(cards.length,2);
 assert.equal(toggleSentence(review,cards[1].ids).merge.text,before.replace('점심시간에','점심 무렵'));
});

test('공백만 추가·삭제·축소하는 선택을 되돌려도 표시 문구가 본문에 들어가지 않는다',()=>{
 for(const [before,after] of [['첫 글  ','첫 글'],['첫 글','첫 글  '],['첫  문장','첫 문장'],['첫  글  ','첫 글']]){
  const accepted=acceptAllChanges(createReview(after,before),after);
  const cards=reviewCards(accepted);
  assert.equal(cards.length,1);
  assert.equal(cards[0].applied,true);
  assert.ok(cards[0].current.some(part=>part.changed&&part.text.startsWith('공백 ')));
  const reset=toggleSentence(accepted,cards[0].ids);
  assert.equal(reset.merge.text,before);
  assert.equal(toggleSentence(reset,cards[0].ids).merge.text,after);
 }
});

test('직접 고친 구절의 공백 수를 전체 해제로 덮어쓰지 않는다',()=>{
 const after='첫 문장. 다음 내용.';
 const accepted=acceptAllChanges(createReview(after,'첫  문장. 다음 글.'),after);
 const edited=editReview(accepted,'첫   문장. 다음 내용.');
 assert.equal(changeStatus(edited,0),'edited');
 assert.equal(revertAllChanges(edited).merge.text,'첫   문장. 다음 글.');
});

test('인용한 위치 앞뒤가 달라져도 축약한 문장을 찾고 다른 위치에 나온 제안은 제외한다',()=>{
 const point={quote:'직접 문제를 해결했습니다.',suggestion:'문제를 해결했습니다.'};
 const original='긴 글 원문입니다. 직접 문제를 해결했습니다. 이전 글입니다.';
 assert.equal(passageStatus(point,original,'새 제안입니다. 문제를 해결했습니다. 새 글입니다.'),'반영됨');
 assert.equal(passageStatus(point,original,'긴 글 원문입니다. 다른 내용입니다. 이전 글입니다. 문제를 해결했습니다.'),'이전 본문 기준');
 assert.equal(passageStatus(point,original,original),'');
});

test('원문에 이미 포함된 확장 표현은 무관한 편집만으로 반영됨이 되지 않는다',()=>{
 const point={quote:'문제를 해결했습니다.',suggestion:'직접 문제를 해결했습니다.'};
 const original='직접 문제를 해결했습니다. 성과가 있었습니다.';
 assert.equal(passageStatus(point,original,'직접 문제를 해결했습니다. 새 성과가 있었습니다.'),'');
 assert.equal(passageStatus(point,'문제를 해결했습니다. 성과가 있었습니다.',original),'반영됨');
});

test('AI 구절 앞뒤에 이어 쓴 숫자를 원문과 섞지 않고 다른 문장의 제안만 해제한다',()=>{
 for(const [from,to,typed] of [['20분','5분','15분'],['20','5','50'],['20','5','15']]){
  const body='대기 시간은 '+from+' 정도입니다. 주문을 받았습니다.';
  const candidate=body.replace(from,to).replace('주문을','예약을');
  const edited=editReview(acceptAllChanges(createReview(candidate,body),candidate),candidate.replace(to,typed));
  const reset=revertAllChanges(edited);
  assert.equal(reset.merge.text,body.replace(from,typed));
  assert.equal(reviewCards(reset).length,1);
  assert.equal(acceptAllChanges(reset,candidate).merge.text,edited.merge.text);
 }
});

test('문단 사이와 글 양 끝의 줄바꿈도 선택하고 개별·일괄 해제하면 원문과 같아진다',()=>{
 for(const [before,after] of [['첫 글\n다음 글','첫 글\n\n다음 글'],['첫 글\n\n다음 글','첫 글\n다음 글'],
  ['첫 글\n다음 글','첫 문장\n\n다음 문장'],['첫 글','\n첫 글\n'],['\n첫 글\n\n','첫 글']]){
  const original=createReview(after,before);
  assert.equal(original.merge.text,before);
  assert.ok(changeSummary(after,before).count>0);
  const cards=reviewCards(original);
  assert.ok(cards.some(c=>[...c.current,...c.reference].some(p=>p.text.includes('줄바꿈'))));
  const chosen=cards.reduce((r,card)=>toggleSentence(r,card.ids),original);
  assert.equal(chosen.merge.text,after);
  assert.equal(revertAllChanges(acceptAllChanges(original,after)).merge.text,before);
  assert.equal(cards.reduce((r,card)=>toggleSentence(r,card.ids),chosen).merge.text,before);
 }
});
