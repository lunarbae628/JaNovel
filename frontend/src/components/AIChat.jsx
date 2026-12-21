import React, {useDeferredValue, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ArrowDown, BookOpenCheck, Columns2, Feather, FolderPlus, SpellCheck} from 'lucide-react';
import WritingFeedback from './WritingFeedback.jsx';
import './writing-chat.css';
import ExperienceCandidates from './ExperienceCandidates.jsx';
import ChatComposer, {ChatPending, ReplyModel} from './ChatComposer.jsx';
import {changeSummary, draftRequestBranch} from '../ai-review.js';

// 요약을 계산하는 최근 수정안 수. 본문을 고칠 때마다 다시 비교하므로 오래된 수정안은 버튼만 둔다.
const SUMMARY_LIMIT = 3;
const replyTitles = {feedback:'문항 피드백', proofread:'맞춤법 검사', answer:'답변 반영', extract:'경험 추출'};

function CandidateCard({message, draftText, summarize, reviewing, onReview}) {
  const summary = useMemo(() => summarize ? changeSummary(message.candidate, draftText) : null,
    [summarize, message.candidate, draftText]);
  const same = summary?.count === 0;
  // 요청한 뒤 본문이 바뀌었으면, 이 수정안으로 검토할 때 그 사이 바뀐 내용도 되돌리는 변경으로 보인다.
  const stale = !reviewing && !same && message.baseText != null && message.baseText !== draftText;
  return <div className={'chat-candidate' + (stale ? ' stale' : '')} aria-current={reviewing||undefined}>
    <div className="chat-candidate-heading">
      <strong>{message.kind === 'draft' ? 'AI 초안' : 'AI 수정안'}</strong>
      {stale && <small className="chat-candidate-preview" title="요청한 뒤 본문이 바뀌었어요. 검토하면 그 사이 바뀐 내용도 되돌리는 변경으로 보여요.">이전 본문 기준</small>}
      {summary && <span>{same ? '지금 본문과 같아요' : '변경 ' + summary.count + '곳'
        + (summary.delta ? ' · ' + (summary.delta > 0 ? '+' : '') + summary.delta.toLocaleString() + '자' : '')}</span>}
    </div>
    {reviewing
      ? <span className="chat-candidate-reviewing">본문에서 검토 중</span>
      : <button type="button" className="button small chat-candidate-button" aria-controls="writing-panel"
        disabled={same} onClick={() => onReview(message)}>
        <Columns2 size={14} aria-hidden="true"/>본문에서 검토
      </button>}
  </div>;
}

export default function AIChat({question, chat, contextQuery, draftId, draftText, reviewingId, onReview, canReview, onPassage, onRetryDraft, draftAction, draftInChat = false}) {
  const [input, setInput] = useState('');
  const [showJump, setShowJump] = useState(false);
  const scroller = useRef(null);
  const following = useRef(true);
  const lastMessage = useRef(null);
  const {query, pending, failure, failedMessages = []} = chat;
  const messages = query.data ?? [];
  const latest = messages.at(-1);
  const retryAnswer = useRef(null);
  const deferredDraft = useDeferredValue(draftText);
  const summarized = new Set(messages.filter(message => message.candidate).slice(-SUMMARY_LIMIT).map(message => message.id));

  function showLatest() {
    const box = scroller.current;
    if (!pending && !failure && lastMessage.current) {
      box.scrollTop += lastMessage.current.getBoundingClientRect().top - box.getBoundingClientRect().top - 14;
    } else box.scrollTop = box.scrollHeight;
    setShowJump(false);
  }
  useLayoutEffect(() => {
    if (pending) following.current = pending.action!=='answer';
    const box = scroller.current;
    function update() {
      if (following.current) showLatest();
      else setShowJump(box.scrollHeight - box.scrollTop - box.clientHeight > 40);
    }
    if (box.clientHeight) {
      update();
      return;
    }
    // 접힌 패널이나 모바일 본문 탭에서는 높이를 잴 수 있을 때까지 기다린다.
    const observer = new ResizeObserver(()=>{
      if (!box.clientHeight) return;
      observer.disconnect();
      update();
    });
    observer.observe(box);
    return ()=>observer.disconnect();
  }, [pending, failure, latest?.id]);

  function send() {
    if (chat.requestChat(input)) setInput('');
  }
  const chatFailure = failure?.request.kind === 'chat' || (draftInChat && failure?.request.kind === 'draft') ? failure : null;
  const tooLong = chatFailure?.request.kind === 'draft' && chatFailure.code === 'CHAT_EXPERIENCE_TOO_LONG';
  // 재시도에도 처음 답변을 보낸 항목의 성공 처리를 쓴다.
  async function sendAnswer(request, onSuccess) {
    const result = await request;
    retryAnswer.current = result ? null : onSuccess;
    if (result) onSuccess?.();
  }
  function retry() {
    const {kind, action} = chatFailure.request;
    if (kind === 'draft') return onRetryDraft();
    if (action === 'answer') return sendAnswer(chat.retry(), retryAnswer.current);
    return chat.retry();
  }
  const blocked = query.isPending || query.isError || Boolean(pending) || chat.clearing;
  const source = 'draft:'+draftId;
  const again = messages.some(message=>message.source===source&&message.feedback);
  const empty = !blocked && !messages.length && !failure && !failedMessages.length;
  const outgoing = pending ?? chatFailure?.request;

  return <>
    <div className="chat-messages" ref={scroller} onScroll={({currentTarget:box})=>{
      if (!box.clientHeight) return;
      following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      if (following.current) setShowJump(false);
    }}>
      {empty && <div className="writing-chat-empty">
        <span><Feather size={26} strokeWidth={1.6} aria-hidden="true"/></span>
        <strong>{draftText?.trim()?'어디부터 다듬을까요?':'어떤 이야기를 담을까요?'}</strong>
        <p>{draftText?.trim()?'피드백을 받거나 고치고 싶은 부분을 알려 주세요.':'문항에 어울리는 경험이나 글의 방향을 물어보세요.'}</p>
      </div>}
      {query.isPending && <p role="status" className="muted">대화를 불러오는 중이에요.</p>}
      {query.isError && <div className="chat-failure" role="alert"><p>대화를 불러오지 못했어요.</p>
        <button type="button" className="text-button" onClick={() => query.refetch()}>다시 시도</button></div>}
      <div role="log" aria-label="이 문항의 대화" aria-live="polite">
        {messages.map((message,index) => {
          const origin = draftRequestBranch(messages, message);
          const originDraft = origin && origin !== draftId ? question.branches.find(branch => branch.id === origin)?.draft : null;
          const current = message.source===source && message.baseText===draftText;
          return <div ref={index===messages.length-1?lastMessage:null} className={'chat-message ' + message.role} key={message.id}>
            {message.role==='assistant' && <div className="writing-reply-heading">
              <strong>{message.kind==='draft'?'초안 작성':replyTitles[message.action] ?? 'AI 답변'}</strong>
              {message.feedback && <span>{message.feedback.points.length}개</span>}
              <ReplyModel message={message} showModelId={false}/>
            </div>}
            {message.text && <p>{message.text}</p>}
            {!!message.usedExperiences?.length && <details className="chat-used"><summary>사용한 경험 {message.usedExperiences.length}개</summary>
              <ul>{message.usedExperiences.map(item => <li key={item.id}>{item.title}</li>)}</ul></details>}
            {message.feedback && <WritingFeedback message={message} draftText={draftText} sameVersion={message.source===source}
              canReview={canReview} reviewingId={reviewingId} busy={blocked}
              onPassage={onPassage} onReview={onReview} onAnswer={(point, answer, done) => sendAnswer(chat.answerFeedback(point, answer), done)}/>}
            {message.candidate && message.action && !current && <small>이전 본문 기준</small>}
            {message.candidate && (!message.action || current) && <CandidateCard message={message} draftText={originDraft?.text ?? deferredDraft}
              summarize={summarized.has(message.id)} reviewing={reviewingId === message.id} onReview={onReview}/>}
            <ExperienceCandidates message={message} experienceQuery={contextQuery} onResolve={chat.resolveCandidates}/>
          </div>;
        })}
      </div>
      {failedMessages.map(({request, message}) => !messages.some(item=>item.clientId===request.clientId) &&
        <React.Fragment key={request.clientId}>
          <div className="chat-message user"><p>{request.text}</p></div>
          <div className="chat-failure"><p>{message}</p>
            <button type="button" className="text-button" disabled={blocked}
              onClick={()=>chat.retryMessage(request.clientId)}>다시 시도</button>
          </div>
        </React.Fragment>)}
      {outgoing && !messages.some(item=>item.clientId===outgoing.clientId) &&
        <div className="chat-message user"><p>{outgoing.text}</p></div>}
      {pending && <ChatPending kind={pending.kind} action={pending.action}/>}
      {chatFailure && <div role="alert" className="chat-failure">
        <p>{chatFailure.message}{tooLong && ' 경험을 줄여 다시 시도해 주세요.'}</p>
        {!tooLong && <button type="button" className="text-button" disabled={blocked} onClick={retry}>다시 시도</button>}
      </div>}
    </div>
    {showJump && <button type="button" className="chat-jump" onClick={showLatest}>
      <ArrowDown size={14}/>{pending?'답변 작성 중':failure?'전송 오류 보기':'새 답변 보기'}
    </button>}
    {canReview && !reviewingId && <div className="writing-chat-actions">
      <button type="button" disabled={blocked} onClick={()=>chat.requestFeedback(again)}>
        <BookOpenCheck size={15} aria-hidden="true"/>{again?'다시 피드백 받기':'피드백 받기'}
      </button>
      <button type="button" disabled={blocked} onClick={()=>chat.proofread()}>
        <SpellCheck size={16} aria-hidden="true"/>맞춤법 검사
      </button>
      <button type="button" disabled={blocked} onClick={()=>chat.extractExperiences()}>
        <FolderPlus size={16} aria-hidden="true"/>경험 추출
      </button>
    </div>}
    <ChatComposer writing label="AI에게 보낼 메시지" placeholder="이 문항에 대해 물어보세요"
      model={chat.model} onModelChange={chat.setModel} responder={chat.responder} onResponderChange={chat.setResponder}
      value={input} onChange={setInput} disabled={blocked} action={draftAction} onSend={send}/>
  </>;
}
