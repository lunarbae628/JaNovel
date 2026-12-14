import React from 'react';
import {Send} from 'lucide-react';

const models = new Map([
  ['gpt-6-luna', 'Luna'], ['gpt-6.1-terra', 'Terra'], ['gpt-6.2-sol', 'Sol'], ['gpt-6.3-astra', 'Astra'],
]);

export function ReplyModel({message}) {
  if (message.responder === 'preview') return <small className="chat-candidate-preview">예시</small>;
  if (!message.model) return null;
  return <small className="chat-reply-model" title={message.model}>{models.get(message.model) ?? message.model}</small>;
}

export default function ChatComposer({value, onChange, onSend, disabled, placeholder, label, action, model, onModelChange}) {
  return <form className="chat-compose" onSubmit={event => {
    event.preventDefault();
    if (!disabled && value.trim()) onSend();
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
      <select className="chat-model" aria-label="AI 모델" value={model} disabled={disabled}
        onChange={event => onModelChange(event.target.value)}>
        <option value="">기본 모델</option>
        {Array.from(models, ([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select>
      <button type="submit" className="button primary" aria-label="보내기" title="보내기" disabled={disabled || !value.trim()}>
        <Send size={14} aria-hidden="true"/><span>보내기</span>
      </button>
    </div>
  </form>;
}
