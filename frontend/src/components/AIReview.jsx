import React, {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Check, ChevronLeft, Columns2, Eye, ListChecks, Rows2, X} from 'lucide-react';
import {IconButton} from './UI.jsx';
import {createReview, editReview, acceptAllChanges, revertAllChanges, toggleSentence, reviewSegments, reviewCards} from '../ai-review.js';
import './ai-review.css';

const InlineDiffEditor = lazy(()=>import('./InlineDiffEditor.jsx'));
const views = [['inline', '변경 비교', Rows2], ['split', '나란히', Columns2], ['cards', '부분 수정', ListChecks]];
const plain = parts => parts.map(part => part.text).join('');
function SentenceCards({cards, active, onToggle, disabled}) {
  if (!cards.length) return <p className="review-empty">더 선택할 문장이 없어요.</p>;
  return <div className="review-cards">{cards.map(card => {
    const mark = (parts, kind) => parts.map((part, index) => part.changed
      ? <mark key={index} className={kind}>{part.text}</mark> : <React.Fragment key={index}>{part.text}</React.Fragment>);
    return <button key={card.key} type="button" aria-pressed={card.applied} disabled={disabled}
      className={'review-card' + (card.applied ? ' applied' : '') + (card.ids.includes(active) ? ' active' : '')}
      title={card.applied ? '선택 취소' : '이 문장 선택'} onClick={() => onToggle(card.ids)}>
      <span className="review-card-state">{card.applied ? <><Check size={14}/>선택함</> : '이 문장 선택'}</span>
      <span className="review-card-current">{card.current.length ? mark(card.current, 'old') : <em>새로 넣는 문장</em>}</span>
      <span className="review-card-proposed">{plain(card.reference) ? mark(card.reference, 'new') : <em>이 문장 빼기</em>}</span>
    </button>;
  })}</div>;
}

// 두 비교 보기에서 하나의 편집기를 유지한다. 문장 단위 선택은 부분 수정에서만 한다.
export default function AIReview({message, draftText, limit, canSnapshot, applying, onApply, onCancel, onDirtyChange}) {
  const [view, setView] = useState('inline');
  const [text, setText] = useState(message.candidate);
  const [original] = useState(() => createReview(message.candidate,draftText,message.point));
  const [full] = useState(() => acceptAllChanges(original,message.candidate));
  const [selection, setSelection] = useState(null);
  const [active, setActive] = useState(null);
  const [preview, setPreview] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const primaryDoc = useRef(null), confirmBox = useRef(null), applyButton = useRef(null), actionBar = useRef(null);
  const partial = view==='cards', split = view==='split';
  const base = selection ?? full;
  const manual = !!base.merge.manual || text!==base.merge.text;
  // 카드를 처음 고르기 전에는 부분 수정에서만 기존 글을 보여 준다. 직접 쓴 구절은 남긴다.
  const review = !partial ? null : selection ? editReview(selection,text)
    : manual ? revertAllChanges(editReview(full,text)) : original;
  const result = review?.merge.text ?? text;
  const cards = partial ? reviewCards(review) : [];
  const allSelected = cards.length>0 && cards.every(card=>card.applied);
  const changed = result!==draftText;
  const title = message.kind==='draft' ? 'AI 초안 검토' : 'AI 수정안 검토';
  const firstChange = base.merge.ranges[0];
  const scrollMargins = () => ({top:(actionBar.current?.offsetHeight??0)+24,bottom:20});

  useEffect(() => { onDirtyChange?.(text!==message.candidate); }, [text, message.candidate]);
  useEffect(() => () => onDirtyChange?.(false), []);

  function choose(next, id=null) {
    setSelection(next);
    setText(next.merge.text);
    setActive(id);
    setConfirming(false);
  }
  function apply(snapshot) {
    if (manual) setConfirming(false);
    onApply({text:result,snapshot,manual});
  }

  useLayoutEffect(() => {
    if (preview) {
      primaryDoc.current.querySelector('.review-doc')?.scrollIntoView({block:'nearest'});
      return;
    }
    if (!partial || active==null) return;
    const anchor = primaryDoc.current.querySelector('[data-result-anchor]');
    if (anchor) {
      const box = anchor.parentElement;
      const rect = anchor.getBoundingClientRect();
      const top = rect.top - box.getBoundingClientRect().top;
      if (top<0 || top+rect.height>box.clientHeight) {
        box.scrollTop += top - Math.max(0,(box.clientHeight-rect.height)/2);
      }
    }
    primaryDoc.current.querySelector('.review-card.active')?.scrollIntoView({block:'nearest'});
  }, [active, partial, preview]);

  useEffect(() => {
    if (!confirming) return;
    confirmBox.current?.querySelector('button')?.focus();
    const close = event => { if (!event.target.closest('.review-apply')) setConfirming(false); };
    const escape = event => {
      if (event.key==='Escape') { setConfirming(false); applyButton.current?.focus(); }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [confirming]);

  const delta = result.length - draftText.length;
  const actions = <div ref={actionBar} className="review-footer">
    <span className={'review-size'+(limit!=null && result.length>limit?' over-limit':'')}>
      {result.length.toLocaleString()}{limit==null?'':' / '+limit.toLocaleString()}자
      {!!delta && <small>{delta>0?'+':''}{delta.toLocaleString()}자</small>}
    </span>
    <button type="button" className="button small" disabled={applying} onClick={()=>setPreview(!preview)}>
      {preview?<><ChevronLeft size={15}/>검토로 돌아가기</>:<><Eye size={15}/>결과 미리보기</>}</button>
    <div className="review-apply">
      <button ref={applyButton} type="button" className="button small primary" disabled={!changed||!result.trim()||applying}
        aria-expanded={canSnapshot ? confirming : undefined} onClick={()=>canSnapshot?setConfirming(!confirming):apply(false)}>
        본문에 적용</button>
      {confirming && <div ref={confirmBox} className="review-confirm" role="dialog" aria-label="본문에 적용">
        <p>적용 전 글을 스냅샷으로 남길까요?</p>
        <div>
          <button type="button" className="button small" disabled={applying} onClick={()=>apply(false)}>아니요, 바로 적용</button>
          <button type="button" className="button small primary" disabled={applying} onClick={()=>apply(true)}>{applying?'저장 중…':'네, 남기고 적용'}</button>
        </div>
      </div>}
    </div>
  </div>;

  return <section className="ai-review" aria-label={title}>
    <div className="review-bar">
      <div className="review-title">
        <strong>{preview?'결과 미리보기':title}</strong>
        {!preview && partial && cards.length>0 && <span className="review-progress" aria-live="polite">
          {cards.filter(card=>card.applied).length} / {cards.length}문장 선택
        </span>}
        {!preview && partial && cards.length>1 && <button type="button" className="review-all" disabled={applying}
          onClick={()=>choose(allSelected ? revertAllChanges(review) : acceptAllChanges(review,message.candidate))}>
          {allSelected?'전체 해제':'모두 선택'}</button>}
        <IconButton label="검토 닫기" disabled={applying} onClick={onCancel}><X size={17}/></IconButton>
      </div>
      {!preview && <div className="review-views" role="group" aria-label="검토 보기">{views.map(([key, name, Icon])=>
        <button key={key} type="button" aria-pressed={view===key} disabled={applying} onClick={()=>{setView(key);setConfirming(false);}}>
          <Icon size={15} aria-hidden="true"/>{name}</button>)}</div>}
    </div>
    {actions}
    <div className="review-body" ref={primaryDoc}>
      {preview && <section className="review-doc" aria-label="적용할 글">{result}</section>}
      <div className={split?'review-columns review-split':'review-document'} hidden={preview||partial}>
        <section className="review-context" aria-label="원문" hidden={!split}>
          <h3>원문</h3>
          <div className="review-doc">{draftText}</div>
        </section>
        <section className="inline-comparison" aria-label="수정안" inert={applying||confirming}>
          {split ? <h3>{message.kind==='draft'?'AI 초안':'AI 수정안'}</h3> : <div className="comparison-legend">
            <del>삭제</del><ins>추가</ins>
          </div>}
          <Suspense fallback={<p role="status">편집기를 불러오는 중이에요.</p>}>
            <InlineDiffEditor before={draftText} text={text} label="적용할 글 수정" recordKey={message.id} showSpaces
              startAt={message.point?firstChange?.end:firstChange?.start??0} activeView={preview||partial?null:view}
              scrollMargins={scrollMargins} onChange={setText}/>
          </Suspense>
        </section>
      </div>
      {partial && !preview && <div className="review-columns review-partial">
        <section className="review-context" aria-label="선택 결과">
          <h3>{changed?'선택 결과':'기존 글'}</h3>
          <div className="review-doc">{reviewSegments(review).map((part,index)=>
            <span key={index} data-result-anchor={part.id===active||undefined}>{part.text}</span>)}</div>
        </section>
        <section aria-label="바뀌는 문장">
          <h3>바뀌는 문장</h3>
          <SentenceCards cards={cards} active={active} disabled={applying} onToggle={ids=>choose(toggleSentence(review,ids),ids[0])}/>
        </section>
      </div>}
    </div>
  </section>;
}
