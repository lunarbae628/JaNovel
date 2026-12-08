import React from 'react';
import {Send} from 'lucide-react';

export default function ChatComposer({value, onChange, onSend, disabled, placeholder, label, action}) {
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
    <div className="chat-submit">{action}<button type="submit" className="button primary" disabled={disabled || !value.trim()}>
      <Send size={14} aria-hidden="true"/>보내기
    </button></div>
  </form>;
}
