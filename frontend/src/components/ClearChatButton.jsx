import React, {useState} from 'react';
import {Trash2} from 'lucide-react';
import {IconButton, Modal, Notice} from './UI.jsx';
import {serverErrorMessage} from '../server-errors.js';

export default function ClearChatButton({clear, disabled}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {await clear(); setOpen(false);}
    catch (cause) {setError(serverErrorMessage(cause));}
    finally {setBusy(false);}
  }
  return <span className="clear-chat">
    <IconButton label="대화 지우기" disabled={Boolean(disabled)} onClick={() => {setError(''); setOpen(true);}}>
      <Trash2 size={15} aria-hidden="true"/>
    </IconButton>
    {open && <Modal title="대화를 지울까요?" onClose={() => {if (!busy) setOpen(false);}} showClose={!busy}>
      <p>이 대화를 모두 지워요. 내 경험에 저장한 항목은 남아요.</p>
      {error && <Notice type="error">{error}</Notice>}
      <div className="form-actions">
        <button type="button" className="button" disabled={busy} onClick={() => setOpen(false)}>취소</button>
        <button type="button" className="button primary" disabled={busy} onClick={remove}>{busy ? '지우는 중…' : '대화 지우기'}</button>
      </div>
    </Modal>}
  </span>;
}
