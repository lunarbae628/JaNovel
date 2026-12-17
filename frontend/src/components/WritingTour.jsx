import React, {useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight, Check, CircleHelp, X} from 'lucide-react';
import './writing-tour.css';

function stepsFor(page) {
  const steps = [];
  function add(selector, title, text, scope=page) {
    const target = scope.querySelector(selector);
    if (target) steps.push({target, title, text, panel:target.closest('#chat-panel') ? 'chat' : 'writing'});
  }
  if (page.querySelector('.ai-review')) {
    add('.review-views button:first-child', '바뀐 표현 비교하기',
      '변경 비교에서 바로 고칠 수 있어요. 나란히를 열면 원문과 수정안을 함께 볼 수 있어요.');
    add('.review-views button:last-child', '원하는 문장만 고르기',
      '부분 수정에서 제안 카드를 누르면 그 문장만 바뀌어요. 다시 누르면 선택이 풀려요.');
    add('.review-apply > button', '확인한 글 적용하기',
      '‘본문에 적용’을 눌러야 작성 중인 글이 바뀌어요. 그전까지는 원래 글이 그대로 남아요.');
  } else {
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
  return steps;
}

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function position(target, spot, bubble) {
  const rect = target.getBoundingClientRect();
  const {clientWidth:w, clientHeight:h} = document.documentElement;
  const left = Math.max(3, rect.left - 5), right = Math.min(w - 3, rect.right + 5);
  const top = Math.max(3, rect.top - 5), bottom = Math.min(h - 3, rect.bottom + 5);
  Object.assign(spot.style, {left:left+'px', top:top+'px', width:right-left+'px', height:bottom-top+'px'});
  const width = bubble.offsetWidth, height = bubble.offsetHeight;
  // 휴대폰을 가로로 돌리면 위아래보다 옆에 여유가 생긴다.
  const lateral = Math.max(top,h-bottom)<height+26 && Math.max(left,w-right)>=width+28;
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

export default function WritingTour({onPanel}) {
  const [tour, setTour] = useState(null);
  const launch = useRef(null), dialog = useRef(null), spot = useRef(null), bubble = useRef(null);
  const scroll = useRef([]);
  const step = tour?.steps[tour.index];
  const last = tour && tour.index === tour.steps.length-1;

  function start() {
    const page = launch.current.closest('.editor-page');
    scroll.current = [document.scrollingElement, ...page.querySelectorAll('.chat-messages, .writing-content')]
      .map(node=>[node, node.scrollTop]);
    move(stepsFor(page), 0);
  }
  function move(steps, index) {
    onPanel(steps[index].panel);
    setTour({steps, index});
  }
  function close() {
    setTour(null);
    onPanel(null);
    requestAnimationFrame(()=>{
      if (!launch.current) return;
      for (const [node, top] of scroll.current) node.scrollTop = top;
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

  useLayoutEffect(()=>{
    if (!step) return;
    const {target} = step;
    const update = ()=>{
      if (!target.getClientRects().length) return close();
      position(target, spot.current, bubble.current);
    };
    target.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
    update();
    const resize = new ResizeObserver(update);
    resize.observe(target);
    resize.observe(bubble.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return ()=>{
      resize.disconnect();
      window.removeEventListener('resize', update);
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
          <span>작성 가이드</span><span className="tour-count">{tour.index+1} / {tour.steps.length}</span>
          <button type="button" className="icon-button" aria-label="안내 닫기" onClick={close}><X size={17}/></button>
        </header>
        <div aria-live="polite" aria-atomic="true">
          <h2>{step.title}</h2>
          <p id="tour-text">{step.text}</p>
        </div>
        <footer>
          {!last && <button type="button" className="text-button tour-skip" onClick={close}>건너뛰기</button>}
          {tour.index>0 && <button type="button" className="text-button" onClick={()=>move(tour.steps, tour.index-1)}>이전</button>}
          <button type="button" className="button primary small tour-next" onClick={()=>last ? close() : move(tour.steps, tour.index+1)}>
            {last ? <>완료<Check size={15}/></> : <>다음<ArrowRight size={15}/></>}
          </button>
        </footer>
      </section>
    </dialog>, document.body)}
  </>;
}
