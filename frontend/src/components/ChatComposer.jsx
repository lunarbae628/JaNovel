import React from 'react';
import {ArrowUp, Send} from 'lucide-react';

const models = import.meta.env.DEV ? new Map([
  ['gpt-6-luna', 'Luna'], ['gpt-6.1-terra', 'Terra'], ['gpt-6.2-sol', 'Sol'], ['gpt-6.3-astra', 'Astra'],
]) : null;

export function ReplyModel({message, showModelId = true}) {
  if (message.responder === 'preview') return <small className="chat-candidate-preview">예시</small>;
  if (!models || !message.model) return null;
  return <small className="chat-reply-model" title={showModelId ? message.model : undefined}>{models.get(message.model) ?? message.model}</small>;
}

export default function ChatComposer({value, onChange, onSend, disabled, placeholder, label, action, model, onModelChange, writing = false}) {
  return <form className="chat-compose" onSubmit={event => {
    event.preventDefault();
    if (disabled || !value.trim()) return;
    if (writing) event.currentTarget.querySelector('textarea').focus({preventScroll:true});
    onSend();
  }}>
    <textarea aria-label={label} rows={3} value={value} maxLength={4_000} placeholder={placeholder}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          event.currentTarget.form.requestSubmit();
        }
      }}/>
    <div className="chat-submit">
      {action}
      {models && <select className="chat-model" aria-label="AI 모델" value={model} disabled={disabled}
        onChange={event => onModelChange(event.target.value)}>
        <option value="">기본 모델</option>
        {Array.from(models, ([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select>}
      <button type="submit" className="button primary" aria-label="보내기" title="보내기" disabled={disabled || !value.trim()}>
        {writing ? <ArrowUp size={18} strokeWidth={2.25} aria-hidden="true"/> : <Send size={14} aria-hidden="true"/>}<span>보내기</span>
      </button>
    </div>
  </form>;
}
