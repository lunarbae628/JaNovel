import React, {createContext, useContext, useRef, useState} from 'react';
import {ChevronRight, Send} from 'lucide-react';
import {useQueryClient} from '@tanstack/react-query';
import {improvementApi, improvementKey, submission} from '../improvement-requests.js';
import {serverRequest} from '../server-api.js';
import {serverErrorMessage} from '../server-errors.js';
import {Modal, Notice} from './UI.jsx';
import './improvement-request.css';

const OpenRequest = createContext(null);

function MailHamster({happy = false}) {
  return <svg className="mail-hamster" aria-hidden="true" viewBox="16 -3 144 130" fill="white"
    stroke="#30313b" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
    <g className="mail-hamster-head">
      <path d="M53 98C19 98 25 62 46 39C36 25 51 15 60 27Q84 12 115 25C126 11 141 26 131 37C152 59 158 95 128 97Z"/>
      <g transform="rotate(-12 73 20)" fill="#303c60">
        <path d="M50 31C28 19 52 8 72 8C96 7 116 17 98 27L96 31Q72 28 50 31Z"/>
        <path d="M73 8Q74 4 70 2"/>
      </g>
      {happy ? <path d="M66 65Q71 57 76 65M101 65Q106 57 111 65" fill="none"/> :
        <g className="mail-hamster-eyes" fill="#30313b" stroke="none">
          <circle cx="71" cy="64" r="3.5"/><circle cx="106" cy="64" r="3.5"/>
        </g>}
      <path d="M84 69q3 4 5 0 2 4 5 0" fill="none" strokeWidth="2.7"/>
      <path d="m58 73 7 -1m47-1 7 1" stroke="#ffb3aa" strokeWidth="5"/>
    </g>
    <g transform="translate(13 7)">
      <rect x="31" y="77" width="88" height="38" rx="6" fill="#92b8ff"/>
      <path d="m32 111 32-22h22l31 22" stroke="#334875" strokeWidth="2.6" fill="none"/>
      <path d="M32 80Q32 77 37 77h76q5 0 5 3L79 100q-4 2-8 0Z" fill="#c3dbff" strokeWidth="2.7"/>
      <path d="M75 95c-5-8-16 0 0 10 16-10 5-18 0-10Z" fill="#ff968e" strokeWidth="2.2"/>
      <path d="M33 78c7-10 23-5 20 5-2 9-21 8-20-5ZM117 78c-7-10-23-5-20 5 2 9 21 8 20-5Z"/>
    </g>
    {happy && <path d="M136 26C115 13 129 1 136 11 143 1 157 13 136 26Z" fill="#ff908d" stroke="none"/>}
  </svg>;
}

export function ImprovementButton({compact = false}) {
  const open = useContext(OpenRequest);
  if (!open) return null;
  return <button type="button" className={'improvement-button' + (compact ? ' compact' : '')}
    title="의견 보내기" aria-label="의견 보내기" aria-haspopup="dialog" onClick={() => open(true)}>
    <MailHamster/>
    {!compact && <><span>의견 보내기</span><ChevronRight size={15} aria-hidden="true"/></>}
  </button>;
}

export function ImprovementProvider({children}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const previous = useRef(null);
  const busy = phase === 'sending';
  const sent = phase === 'sent';

  async function submit(event) {
    event.preventDefault();
    const input = submission(text, previous.current);
    if (!input || busy) return;
    previous.current = input;
    setPhase('sending');
    setError('');
    try {
      await improvementApi(serverRequest()).submit(input);
      previous.current = null;
      setText('');
      setPhase('sent');
      // 접수 전에 시작한 첫 조회도 새 의견을 빠뜨리지 않게 다시 요청한다.
      void client.cancelQueries({queryKey:improvementKey})
        .then(() => client.invalidateQueries({queryKey:improvementKey}));
    } catch (problem) {
      setPhase('idle');
      setError(problem.status === 429 ? '잠시 후 다시 보내 주세요.' : serverErrorMessage(problem));
    }
  }

  function close() {
    setOpen(false);
    if (sent) setPhase('idle');
  }

  return <OpenRequest.Provider value={setOpen}>
    {children}
    {open && <Modal title="의견 보내기" className="improvement-dialog" onClose={close}>
      <MailHamster happy={sent}/>
      {sent ? <div className="improvement-sent">
        <h3 role="status">잘 전달했어요!</h3>
        <p>의견을 남겨 주셔서 감사해요.</p>
        <button className="button primary" type="button" autoFocus onClick={close}>확인</button>
      </div> : <form onSubmit={submit}>
        <h3><label htmlFor="improvement-content">어떤 점이 바뀌면 좋을까요?</label></h3>
        <p>불편했던 점이나 필요한 기능을 알려 주세요.</p>
        <div className="improvement-content">
          <textarea id="improvement-content" maxLength={1000} value={text} readOnly={busy}
            placeholder="예) 마감 하루 전에 알림을 받고 싶어요." aria-describedby="improvement-privacy"
            onChange={event => {setText(event.target.value); setError('');}}/>
          <small>{text.length.toLocaleString('ko-KR')} / 1,000</small>
        </div>
        {error && <Notice type="error">{error}</Notice>}
        <footer>
          <span id="improvement-privacy">개인정보는 적지 마세요.</span>
          <button type="submit" className="button primary" disabled={!text.trim()} aria-disabled={busy || !text.trim()}>
            <Send size={16} aria-hidden="true"/>{busy ? '보내는 중…' : '보내기'}
          </button>
        </footer>
      </form>}
    </Modal>}
  </OpenRequest.Provider>;
}
