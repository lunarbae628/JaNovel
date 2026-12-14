import React, {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {Columns2, Sparkles} from 'lucide-react';
import ExperienceCandidates from './ExperienceCandidates.jsx';
import ChatComposer, {ReplyModel} from './ChatComposer.jsx';
import {changeSummary, draftRequestBranch} from '../ai-review.js';

// 요약을 계산하는 최근 수정안 수. 본문을 고칠 때마다 다시 비교하므로 오래된 수정안은 버튼만 둔다.
const SUMMARY_LIMIT = 3;

function CandidateCard({message, draftText, summarize, reviewing, onReview}) {
  const summary = useMemo(() => summarize ? changeSummary(message.candidate, draftText) : null,
    [summarize, message.candidate, draftText]);
  const same = summary?.count === 0;
  // 요청한 뒤 본문이 바뀌었으면, 이 수정안으로 검토할 때 그 사이 바뀐 내용도 되돌리는 변경으로 보인다.
  const stale = !reviewing && !same && message.baseText != null && message.baseText !== draftText;
  return <div className={'chat-candidate' + (stale ? ' stale' : '')}>
    <div className="chat-candidate-heading">
      <Sparkles size={14} aria-hidden="true"/><strong>{message.kind === 'draft' ? 'AI 초안' : 'AI 수정안'}</strong>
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

export default function AIChat({question, chat, contextQuery, draftId, draftText, reviewingId, onReview, onRetryDraft, draftAction, draftInChat = false}) {
  const [input, setInput] = useState('');
  const scrollTarget = useRef(null);
  const {query, pending, failure} = chat;
  const messages = query.data ?? [];
  const messageCount = useRef(messages.length);
  const deferredDraft = useDeferredValue(draftText);
  const summarized = new Set(messages.filter(message => message.candidate).slice(-SUMMARY_LIMIT).map(message => message.id));

  useEffect(() => {
    if (pending || failure || messageCount.current !== messages.length) scrollTarget.current?.scrollIntoView({block:'nearest'});
    messageCount.current = messages.length;
  }, [pending, failure, messages.length]);

  async function send(inputAtSend, request) {
    const answer = await request;
    if (answer) setInput(current => current.trim() === inputAtSend.trim() ? '' : current);
  }
  const chatFailure = failure?.request.kind === 'chat' || (draftInChat && failure?.request.kind === 'draft') ? failure : null;
  const blocked = query.isPending || query.isError || Boolean(pending);

  return <>
    <div className="chat-messages">
      {query.isPending && <p role="status" className="muted">대화를 불러오는 중이에요.</p>}
      {query.isError && <div className="chat-failure" role="alert"><p>대화를 불러오지 못했어요.</p>
        <button type="button" className="text-button" onClick={() => query.refetch()}>다시 시도</button></div>}
      <div role="log" aria-label="이 문항의 대화" aria-live="polite">
        {messages.length ? messages.map(message => {
          const origin = draftRequestBranch(messages, message);
          const originDraft = origin && origin !== draftId ? question.branches.find(branch => branch.id === origin)?.draft : null;
          return <div className={'chat-message ' + message.role} key={message.id}>
            <ReplyModel message={message}/>
            {message.text && <p>{message.text}</p>}
            {!!message.usedExperiences?.length && <details className="chat-used"><summary>사용한 경험 {message.usedExperiences.length}개</summary>
              <ul>{message.usedExperiences.map(item => <li key={item.id}>{item.title}</li>)}</ul></details>}
            {message.candidate && <CandidateCard message={message} draftText={originDraft?.text ?? deferredDraft}
              summarize={summarized.has(message.id)} reviewing={reviewingId === message.id} onReview={onReview}/>}
            <ExperienceCandidates message={message} experienceQuery={contextQuery} onResolve={chat.resolveCandidates}/>
          </div>;
        }) : !blocked && !chatFailure && <p className="muted chat-empty">이 문항에 대해 질문하거나 수정을 요청해 보세요.</p>}
      </div>
      {pending && <div className="chat-message user"><p>{pending.text}</p></div>}
      {pending && <p role="status" className="chat-pending"><Sparkles size={15} aria-hidden="true"/>
        {pending.kind === 'draft' ? '초안을 작성하고 있어요.' : '답변을 작성하고 있어요.'}</p>}
      {chatFailure && <div role="alert" className="chat-failure">
        <p>{chatFailure.message}</p><button type="button" className="text-button" disabled={blocked}
          onClick={() => chatFailure.request.kind === 'draft' ? onRetryDraft() : send(failure.request.text, chat.retry())}>다시 시도</button>
      </div>}
      <div ref={scrollTarget}/>
    </div>
    <ChatComposer label="AI에게 보낼 메시지" placeholder="본문에 대해 질문하거나 수정을 요청하세요."
      model={chat.model} onModelChange={chat.setModel}
      value={input} onChange={setInput} disabled={blocked} action={draftAction} onSend={() => send(input, chat.requestChat(input))}/>
  </>;
}
