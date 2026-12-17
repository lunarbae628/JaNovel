import React, {createContext, useContext, useRef, useState} from 'react';
import {ChevronRight, Send} from 'lucide-react';
import {useQueryClient} from '@tanstack/react-query';
import {improvementApi, improvementKey, submission} from '../improvement-requests.js';
import {serverRequest} from '../server-api.js';
import {serverErrorMessage} from '../server-errors.js';
import {Modal, Notice} from './UI.jsx';
import './improvement-request.css';

const OpenRequest = createContext(null);

export function ImprovementButton({compact = false}) {
  const open = useContext(OpenRequest);
  if (!open) return null;
  return <button type="button" className={'improvement-button' + (compact ? ' compact' : '')}
    title="의견 보내기" aria-label="의견 보내기" aria-haspopup="dialog" onClick={() => open(true)}>
    <i className="feedback-plane" aria-hidden="true"/>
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
      <i className="feedback-plane" aria-hidden="true"/>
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
