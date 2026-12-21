import React, {useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight, Check, CircleHelp, X} from 'lucide-react';
import './writing-tour.css';

function stepsFor(page, {mode, hasSnapshots, hasOtherVersion, snapshotBasis}) {
  const steps = [];
  let aiStart = 0;
  function add(selector, title, text, scope=page) {
    const target = scope.querySelector(selector);
    if (target) steps.push({selector, target, title, text, panel:target.closest('#chat-panel') ? 'chat' : 'writing'});
  }
  // 접힌 패널은 단계를 이동한 뒤에야 목록이 생긴다.
  function history(selector, title, text) {
    steps.push({selector, title, text, panel:'history'});
  }
  if (page.querySelector('.ai-review')) {
    add('.review-views button:first-child', '바뀐 표현 비교하기',
      '변경 비교에서 바로 고칠 수 있어요. 나란히를 열면 원문과 수정안을 함께 볼 수 있어요.');
    add('.review-views button:last-child', '원하는 문장만 고르기',
      '부분 수정에서 제안 카드를 누르면 그 문장만 바뀌어요. 다시 누르면 선택이 풀려요.');
    add('.review-apply > button', '확인한 글 적용하기',
      '‘본문에 적용’을 눌러야 작성 중인 글이 바뀌어요. 그전까지는 원래 글이 그대로 남아요.');
  } else if (mode==='compare') {
    add('.comparison-basis', '비교 기준 확인하기', snapshotBasis
      ? '열어 둔 스냅샷이에요. 본문을 고치면 원본을 남겨 두고 새 버전에서 이어 쓸 수 있어요.'
      : '지금 작성 중인 글이에요. 이 글을 고치거나 다른 글의 문장을 가져오면 자동으로 저장돼요.');
    add('.comparison-toolbar .dropdown-trigger', '비교할 글 고르기',
      '다른 버전이나 이전 스냅샷을 고르세요. 비교 대상을 바꿔도 기준이 되는 글은 그대로예요.');
    if (page.querySelector('.compare-tabs')) {
      add('.compare-tabs [role=tablist]', '문장만 골라 되돌리기',
        '‘부분’에서 가져올 문장을 누르면 작성 중인 글에 반영돼요. 한 번 더 누르면 취소돼요.');
      add('.compare-tabs > button', '이전 글 한꺼번에 반영하기',
        '‘일괄 반영’으로 비교 대상의 문장들을 가져오고 ‘일괄 취소’로 되돌릴 수 있어요. 지금 글도 보관하려면 먼저 스냅샷을 남겨 두세요.');
    } else if (page.querySelector('.body-columns.comparing')) {
      add('.comparison-actions button', '변경 내용 다시 보기',
        '두 글을 나란히 읽다가 ‘변경 내용 보기’를 누르면 지운 부분과 추가한 부분을 한 글에서 볼 수 있어요.');
    } else {
      add('.comparison-actions button:last-child', '나란히 보기', snapshotBasis
        ? '두 글을 나란히 읽을 수 있어요. 이전 문장을 가져오려면 작성 중인 글을 열고 비교를 시작하세요.'
        : '이전 글에서 가져올 문장이 있으면 ‘나란히 보기’를 누르세요. ‘부분’에서 문장을 고르거나 ‘일괄 반영’으로 한꺼번에 가져올 수 있어요.');
    }
  } else {
    history('.option-choice[aria-current=true]', '버전 바꿔 보기',
      '한 문항에 여러 답변을 따로 쓸 수 있어요. 버전 이름을 누르면 그 버전의 글과 수정 기록이 열려요.');
    history('.option-add', '새 버전 만들기',
      '다른 경험으로도 답해 보고 싶을 때 눌러 보세요. 지금 글은 그대로 두고 빈 글에서 시작해요.');
    add(mode==='read' ? '.snapshot-action' : '.snapshot-action:enabled', '스냅샷 남기기', mode==='read'
      ? '지금 보는 글은 이미 남긴 스냅샷이에요. 본문을 고치면 이 버튼으로 새 스냅샷을 남길 수 있어요.'
      : '작성 중인 글은 자동으로 저장돼요. 크게 고치기 전에 이 버튼을 누르면 지금 글을 따로 남겨 둘 수 있어요.');
    const snapshot = mode==='read' ? '.option-record[aria-current=true]' : '.option-record:has(strong)';
    history(hasSnapshots ? snapshot : '.option-history-heading', '이전 글에서 이어 쓰기', hasSnapshots
      ? '스냅샷을 열어 고쳐도 원본은 남아요. 작성 중인 글이 있다면 ‘새 버전으로 이어 쓰기’를 선택하세요.'
      : '글을 쓰고 상단에서 스냅샷을 남기면 여기에 쌓여요. 그 뒤에 글을 고치면 이전 글과 비교할 수 있어요.');
    if (hasSnapshots || hasOtherVersion) add('.compare-action', '수정 전후 비교하기',
      '지금 보는 글을 다른 버전이나 스냅샷과 비교해요. 비교 화면에서 ‘사용법’을 누르면 이전 문장을 가져오는 방법도 볼 수 있어요.');
    if (mode==='read') return {steps,aiStart};
    aiStart = steps.length;
    add('.plan-launch', '문항별 경험 배치',
      '모든 문항을 보며 경험을 옮길 수 있어요. ‘AI 추천’을 누르면 추천 이유가 보여요.');
    add('.draft-starter-actions', '경험으로 초안 만들기',
      '이 문항에 쓸 경험을 고른 뒤 초안 만들기를 누르세요. 직접 쓰기로 시작해도 돼요.');
    add('.draft-starter .context-actions', '문항에 쓸 경험 준비하기',
      '경험을 가져오면 그 내용을 바탕으로 초안을 만들 수 있어요. 직접 쓰기로 시작해도 돼요.');
    if (!page.querySelector('.writing-chat-actions')) {
      add('.chat-draft-action', '경험으로 초안 만들기', '이 문항에 담고 싶은 경험을 골라 초안을 만들 수 있어요.');
    }
    add('.writing-chat-actions button:first-child', '지금 쓴 글 점검하기',
      '문항에 잘 답했는지, 내가 맡은 역할이 분명한지 구절별로 피드백을 받을 수 있어요.');
    const latest = [...page.querySelectorAll('.writing-feedback:has(h4 button:enabled)')].at(-1);
    if (latest) add('.feedback-point h4 button:enabled', '피드백을 받은 구절 찾기',
      '제목을 누르면 본문에서 해당 구절이 선택돼요. 수정안이 있으면 바뀐 표현도 비교할 수 있어요.', latest);
    add('#chat-panel .chat-compose', 'AI에게 질문하기',
      '“제가 맡은 역할이 더 잘 드러나게 고쳐 줘”처럼 원하는 방향을 구체적으로 적어 보세요.');
  }
  return {steps,aiStart};
}

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function position(target, spot, bubble) {
  const rect = target.getBoundingClientRect();
  const {clientWidth:w, clientHeight:h} = document.documentElement;
  const left = Math.max(0, rect.left - 5), right = Math.min(w, rect.right + 5);
  const top = Math.max(0, rect.top - 5), bottom = Math.min(h, rect.bottom + 5);
  Object.assign(spot.style, {left:left+'px', top:top+'px', width:right-left+'px', height:bottom-top+'px'});
  const width = bubble.offsetWidth, height = bubble.offsetHeight;
  // 휴대폰을 가로로 돌리면 위아래보다 옆에 여유가 생긴다.
  const lateral = (target.closest('#history-panel') && w-right>=width+28) ||
    (Math.max(top,h-bottom)<height+26 && Math.max(left,w-right)>=width+28);
  const before = lateral ? left>w-right : top>h-bottom;
  const center = lateral ? (top+bottom)/2 : (left+right)/2;
  const x = lateral ? (before ? left-16-width : right+16) : center-width/2;
  const y = lateral ? center-height/2 : (before ? top-16-height : bottom+16);
  const posX = clamp(x, 12, w-width-12), posY = clamp(y, 10, h-height-10);
  bubble.dataset.side = lateral ? (before?'left':'right') : (before?'above':'below');
  bubble.style.left = posX+'px';
  bubble.style.top = posY+'px';
  bubble.style.setProperty('--tip', clamp(center-(lateral?posY:posX), 23, (lateral?height:width)-23)+'px');
}

export default function WritingTour({onPanel, mode, hasSnapshots, hasOtherVersion, snapshotBasis, latestMessageId}) {
  const [tour, setTour] = useState(null);
  const launch = useRef(null), dialog = useRef(null), spot = useRef(null), bubble = useRef(null);
  const scroll = useRef(null);
  const step = tour?.steps[tour.index];
  const last = tour && tour.index === tour.steps.length-1;

  function currentSteps() {
    return stepsFor(launch.current.closest('.editor-page'), {mode,hasSnapshots,hasOtherVersion,snapshotBasis});
  }
  function start() {
    const page = launch.current.closest('.editor-page');
    const panels = page.querySelectorAll('.chat-messages, .writing-content, .option-list, .option-history');
    scroll.current = {latestMessageId, offsets:[document.scrollingElement,...panels].map(node=>[node,node.scrollTop])};
    move(currentSteps(), 0);
  }
  function move({steps,aiStart}, index) {
    onPanel(steps[index].panel);
    setTour({steps, aiStart, index});
  }
  function close() {
    setTour(null);
    onPanel(null);
    requestAnimationFrame(()=>{
      if (!launch.current) return;
      for (const [node,top] of scroll.current.offsets) {
        if (node.matches('.chat-messages') && scroll.current.latestMessageId!==latestMessageId) continue;
        node.scrollTop = top;
      }
      launch.current.focus({preventScroll:true});
    });
  }
  function cycleFocus(event) {
    if (event.key !== 'Tab') return;
    const buttons = dialog.current.querySelectorAll('button');
    const first = buttons[0], last = buttons[buttons.length-1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  useLayoutEffect(()=>{
    if (!tour) return;
    const modal = dialog.current;
    modal.showModal();
    modal.querySelector('.tour-next').focus({preventScroll:true});
    return ()=>modal.close();
  }, [!!tour]);

  // 경험 목록이나 AI 응답이 도착하면 같은 단계의 버튼이 교체되거나 사라질 수 있다.
  useLayoutEffect(()=>{
    if (!step) return;
    const next = currentSteps();
    if (next.steps.length===tour.steps.length && next.steps.every((item,i)=>{
      const before = tour.steps[i];
      return item.selector===before.selector && item.target===before.target && item.text===before.text;
    })) return;
    // 초안이 도착하면 앞서 본 경험 배치로 돌아가지 않고 피드백 도구로 이어 간다.
    const index = next.steps.findIndex(item=>item.selector===step.selector ||
      (step.selector==='.chat-draft-action' && item.selector==='.writing-chat-actions button:first-child'));
    move(next, index>=0 ? index : next.aiStart);
  });

  useLayoutEffect(()=>{
    if (!step) return;
    const target = step.target || launch.current.closest('.editor-page').querySelector(step.selector);
    if (!target) return close();
    // 첫 단계로 돌아오면 초점을 갖고 있던 ‘이전’ 버튼이 사라진다.
    if (!dialog.current.contains(document.activeElement)) dialog.current.querySelector('.tour-next').focus({preventScroll:true});
    const update = ()=>{
      if (!target.getClientRects().length) return close();
      position(target, spot.current, bubble.current);
    };
    const reveal = ()=>{
      const footer = target.closest('#writing-panel')?.querySelector('.writing-foot');
      const covered = footer?.offsetHeight && target.getBoundingClientRect().bottom+5>footer.getBoundingClientRect().top;
      target.scrollIntoView({block:covered?'center':'nearest', inline:'nearest', behavior:'instant'});
      update();
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(target);
    resize.observe(bubble.current);
    window.addEventListener('resize', reveal);
    window.addEventListener('scroll', update, true);
    return ()=>{
      resize.disconnect();
      window.removeEventListener('resize', reveal);
      window.removeEventListener('scroll', update, true);
    };
  }, [step]);

  return <>
    <button ref={launch} type="button" className="writing-tour-launch" aria-label="사용법 보기" title="사용법 보기"
      onClick={start}>
      <CircleHelp size={17} aria-hidden="true"/><span>사용법</span>
    </button>
    {tour && createPortal(<dialog ref={dialog} className="writing-tour" role="dialog" aria-label="자소서 작성 안내"
      aria-describedby="tour-text" onKeyDown={cycleFocus} onCancel={event=>{event.preventDefault();close();}}>
      <div ref={spot} className="tour-spotlight" aria-hidden="true"/>
      <section ref={bubble} className="tour-bubble">
        <header>
          {tour.aiStart>0 && tour.aiStart<tour.steps.length ?
            <div className="tour-topics" role="group" aria-label="안내 주제">
              <button type="button" aria-pressed={tour.index<tour.aiStart} onClick={()=>move(tour,0)}>버전·스냅샷</button>
              <button type="button" aria-pressed={tour.index>=tour.aiStart} onClick={()=>move(tour,tour.aiStart)}>AI 작성</button>
            </div> : <span>{mode==='compare'?'비교 가이드':mode==='read'?'버전·스냅샷':'수정안 가이드'}</span>}
          <span className="tour-count">{tour.index+1} / {tour.steps.length}</span>
          <button type="button" className="icon-button" aria-label="안내 닫기" onClick={close}><X size={17}/></button>
        </header>
        <div aria-live="polite" aria-atomic="true">
          <h2>{step.title}</h2>
          <p id="tour-text">{step.text}</p>
        </div>
        <footer>
          {!last && <button type="button" className="text-button tour-skip" onClick={close}>건너뛰기</button>}
          {tour.index>0 && <button type="button" className="text-button" onClick={()=>move(tour, tour.index-1)}>이전</button>}
          <button type="button" className="button primary small tour-next" onClick={()=>last ? close() : move(tour, tour.index+1)}>
            {last ? <>완료<Check size={15}/></> : <>다음<ArrowRight size={15}/></>}
          </button>
        </footer>
      </section>
    </dialog>, document.body)}
  </>;
}
