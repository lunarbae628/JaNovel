import React, {useEffect, useState} from 'react';
import {deviceApi, deviceRequest, normalizeUserCode} from '../device-api.js';
import {serverRequest} from '../server-api.js';
import {Notice} from '../components/UI.jsx';
import './mcp.css';

const failure = error => error.status === 404 ? '코드가 올바르지 않거나 만료됐어요. 터미널에서 새 코드를 받아 주세요.'
  : error.status === 429 ? '잠시 후 다시 시도해 주세요.' : '연결 요청을 확인하지 못했어요. 다시 시도해 주세요.';

export default function DeviceApprove({route, user}) {
  const [api] = useState(() => deviceApi(serverRequest()));
  const [code, setCode] = useState(() => deviceRequest(route)?.userCode);
  const [approval, setApproval] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    document.title = 'JaNovel · 기기 연결';
    if (!code) return;
    const controller = new AbortController();
    api.fetchApproval(code, controller.signal).then(setApproval).catch(error => {
      if (controller.signal.aborted) return;
      setCode(null);
      setError(failure(error));
    });
    return () => controller.abort();
  }, [api, code]);

  function check(event) {
    event.preventDefault();
    const value = normalizeUserCode(new FormData(event.currentTarget).get('code'));
    setError(value ? '' : '영문 여덟 자를 입력해 주세요.');
    setCode(value);
  }

  async function approve() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await api.approve(code);
      setDone(true);
    } catch (error) {
      setError(failure(error));
      if (error.status === 404) {
        setApproval(null);
        setCode(null);
      }
    } finally {
      setPending(false);
    }
  }

  return <main className="mcp-connect device-approve">
    <header><span className="auth-wordmark">JaNovel.</span><span>{user.email}</span></header>
    {done ? <>
      <h1>기기를 연결했어요</h1>
      <p>터미널에서 <code>node connect codex</code>를 실행한 뒤 채팅에서 ‘내 PC의 Codex’를 선택하세요.</p>
      <div className="form-actions"><a className="button primary" href="/applications">지원 현황으로</a></div>
    </> : !code ? <form onSubmit={check}>
      <h1>기기 코드 입력</h1>
      <p>내 PC의 터미널에 표시된 코드를 입력하세요.</p>
      <input className="device-code" aria-label="기기 코드" name="code" placeholder="XXXX-XXXX"
        autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={32} required/>
      {error && <Notice type="error">{error}</Notice>}
      <div className="form-actions"><button className="button primary">코드 확인</button></div>
    </form> : !approval ? <Notice>기기 코드를 확인하고 있어요.</Notice> : <>
      <h1>내 PC의 {approval.name} 연결</h1>
      <p>직접 요청했고 터미널의 코드와 일치할 때만 승인하세요.</p>
      <strong className="device-code">{code}</strong>
      <p>‘내 PC의 Codex’를 선택하면 대화와 작업에 필요한 공고, 작성 중인 글, 경험 등이 이 PC로 전송되고 개인 Codex 사용량이 차감돼요.</p>
      <small>이미 연결된 Codex가 있으면 이전 연결이 끊겨요.</small>
      {error && <Notice type="error">{error}</Notice>}
      <div className="form-actions">
        <button className="button" disabled={pending} onClick={()=>location.replace('/applications')}>취소</button>
        <button className="button primary" disabled={pending} onClick={approve}>{pending?'승인 중…':'승인'}</button>
      </div>
    </>}
  </main>;
}
