import React, {useEffect, useRef, useState} from 'react';
import {MessagesSquare, X} from 'lucide-react';
import {useChat} from '../use-chat.js';
import {IconButton} from './UI.jsx';
import ChatComposer, {ChatPending, ReplyModel} from './ChatComposer.jsx';
import ClearChatButton from './ClearChatButton.jsx';
import ExperienceCandidates from './ExperienceCandidates.jsx';
import {ServerState} from './ServerState.jsx';

export default function ExperienceChat({experienceQuery, onClose}) {
  const chat = useChat('experience');
  const [input, setInput] = useState('');
  const scroller = useRef(null);
  const heading = useRef(null);
  const messages = chat.query.data ?? [];
  useEffect(() => {heading.current?.focus({preventScroll:true});}, []);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [messages.length, chat.pending, chat.failure]);

  async function send(retrying = false) {
    const text = retrying ? chat.failure.request.text : input.trim();
    if (!text || chat.pending) return;
    const response = retrying ? await chat.retry() : await chat.send({text});
    if (response) setInput(current => current.trim() === text ? '' : current);
  }

  return <section className="experience-chat" id="experience-chat" aria-labelledby="experience-chat-title">
    <header>
      <MessagesSquare size={18} aria-hidden="true"/>
      <h2 ref={heading} tabIndex={-1} id="experience-chat-title">AI와 정리하기</h2>
      <ClearChatButton clear={chat.clear} disabled={!!chat.pending || !messages.length}/>
      <IconButton label="정리 대화 닫기" onClick={onClose}><X size={18}/></IconButton>
    </header>
    <div className="chat-messages" ref={scroller}>
      <ServerState query={chat.query} onRetry={() => chat.query.refetch()}/>
      {chat.query.data && !messages.length && !chat.pending &&
        <p className="chat-empty">경험을 편하게 말해 주세요. 빠진 내용은 AI가 물어볼게요.</p>}
      <div role="log" aria-label="경험 정리 대화" aria-live="polite">
        {messages.map(message => <div className={'chat-message '+message.role} key={message.id}>
          <ReplyModel message={message}/>
          <p>{message.text}</p>
          <ExperienceCandidates message={message} experienceQuery={experienceQuery} onResolve={chat.resolveCandidates}/>
        </div>)}
      </div>
      {chat.pending && <><div className="chat-message user"><p>{chat.pending.text}</p></div><ChatPending/></>}
      {chat.failure && <div role="alert" className="chat-failure"><p>{chat.failure.message}</p>
        <button type="button" className="text-button" onClick={() => send(true)}>다시 시도</button></div>}
    </div>
    <ChatComposer value={input} onChange={setInput} onSend={() => send()} disabled={!!chat.pending || !chat.query.data}
      model={chat.model} onModelChange={chat.setModel} responder={chat.responder} onResponderChange={chat.setResponder}
      placeholder="어떤 경험을 정리할까요?" label="AI에게 보낼 메시지"/>
  </section>;
}
