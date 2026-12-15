import React, {useId, useState} from 'react';
import {ArrowUpRight, Check, ChevronDown, CircleCheck, CircleHelp, PencilLine} from 'lucide-react';

const kinds = {
  ask: [CircleHelp, '사실 확인'],
  improve: [PencilLine, '수정 제안'],
  keep: [CircleCheck, '좋은 점'],
};

// 다른 구절을 고쳤어도 원문을 한 곳에서만 찾을 수 있으면 계속 검토한다.
function passageStatus(point, original, current) {
  const {quote, suggestion} = point;
  const start = current.indexOf(quote);
  if (suggestion && (start < 0 || suggestion.includes(quote)) &&
      current.includes(suggestion) && !original.includes(suggestion)) return '반영됨';
  if (start < 0) return '이전 본문 기준';
  if (start !== current.lastIndexOf(quote) || original.indexOf(quote) !== original.lastIndexOf(quote)) {
    return '같은 구절이 여러 곳에 있어요.';
  }
  return '';
}

const emptyReply = {answer:'', editing:false};

function Point({point, status, available, busy, reviewing, onPassage, onReview, onAnswer}) {
  const [Icon, label] = kinds[point.type];
  const [reply, setReply] = useState(emptyReply);
  const {answer, editing} = reply;
  const [kept, setKept] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const active = available && !status;
  function submit(event) {
    event.preventDefault();
    if (!answer.trim() || busy || !active) return;
    onAnswer(point, answer, () => setReply(current => current.answer === answer ? emptyReply : current));
  }
  if (kept) return <button type="button" className="point-kept" onClick={()=>setKept(false)}>
    <Check size={14}/>{point.title} · 그대로 두기 취소</button>;
  return <section className={'feedback-point '+point.type}>
    <h4>
      <button type="button" disabled={!active} aria-label={label+' · '+point.title+' · 본문에서 보기'}
        title={active?'본문에서 보기':undefined} onClick={()=>onPassage(point.quote)}>
        <Icon size={17} aria-hidden="true"/><span>{point.title}</span>
        {active && <ArrowUpRight size={15} aria-hidden="true"/>}
      </button>
    </h4>
    <p className="point-main">{point.question || point.suggestion || point.reason}</p>
    {active && editing && <form id={detailsId+'-answer'} onSubmit={submit}>
      <textarea autoFocus aria-label="피드백 질문에 답변" rows={3} value={answer} disabled={busy}
        maxLength={Math.max(0,4000-point.question.length-Math.min(300,point.quote.length)-15)} onChange={e=>setReply({...reply, answer:e.target.value})}/>
    </form>}
    <div className="point-actions">
      {status && <small>{status}</small>}
      {active && point.type!=='keep' && (reviewing
        ? <small>본문에서 검토 중</small>
        : editing ? <>
          <button className="point-primary" form={detailsId+'-answer'} type="submit" disabled={!answer.trim()||busy}>답변 보내기</button>
          <button type="button" disabled={busy} onClick={()=>setReply({...reply, editing:false})}>취소</button>
        </> : <>
          {point.question
            ? <button type="button" className="point-primary" disabled={busy} onClick={()=>setReply({...reply, editing:true})}>답변하기</button>
            : <button type="button" className="point-primary" onClick={onReview}>수정안 보기</button>}
          <button type="button" onClick={()=>setKept(true)}>그대로 두기</button>
        </>)}
      <button className="point-expand" type="button" aria-expanded={expanded} aria-controls={detailsId}
        onClick={()=>setExpanded(!expanded)}>
        {point.type==='keep'?'원문 보기':'원문과 이유'}<ChevronDown size={14} aria-hidden="true"/>
      </button>
    </div>
    <div className="point-details" id={detailsId} hidden={!expanded}>
      <button type="button" className="point-quote" disabled={!active}
        onClick={()=>onPassage(point.quote)}>{point.quote}</button>
      {point.type!=='keep' && <p>{point.reason}</p>}
    </div>
  </section>;
}

export default function WritingFeedback({message, draftText, sameVersion, canReview, reviewingId, busy, onPassage, onReview, onAnswer}) {
  const {checks, points} = message.feedback;
  return <div className="writing-feedback">
    {!sameVersion && <small>다른 버전의 피드백</small>}
    {checks.length>0 && <details className="feedback-checks" open>
      <summary>이전 {checks.length}개 중 {checks.filter(check=>check.resolved).length}개 개선<ChevronDown size={14}/></summary>
      {checks.map((check,i)=><div key={i} data-resolved={check.resolved}>
        <span>{check.resolved?'개선':'보완'}</span>{check.title}
      </div>)}
    </details>}
    {points.map((point,i)=>{
      const id = 'feedback:'+message.id+':'+i;
      const status = sameVersion ? passageStatus(point,message.baseText,draftText) : '';
      function review() {
        const candidate = draftText.replace(point.quote, ()=>point.suggestion);
        onReview({...message, id, baseText:draftText, candidate});
      }
      return <Point key={id} point={point} available={sameVersion&&canReview} status={status}
        busy={busy} reviewing={reviewingId===id} onPassage={onPassage} onReview={review} onAnswer={onAnswer}/>;
    })}
  </div>;
}
