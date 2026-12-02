import React, {useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import googleLogo from '../assets/google-g.png';
import {auth} from '../auth.js';
import {Notice} from '../components/UI.jsx';
import './auth.css';

export default function Auth({query, navigate}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const returnPath = query.get('return') || '/applications';
  const message = error || (query.get('error') === 'oauth' ? 'Google 로그인에 실패했어요.'
    : query.get('expired') === '1' ? '다시 로그인해 주세요.' : '');

  async function devLogin() {
    setPending(true);
    setError('');
    try {
      await auth.devLogin();
      auth.takeReturnPath();
      navigate('/applications');
    } catch {
      setError('개발 계정으로 로그인하지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  return <div className="auth-page">
    <aside className="auth-brand">
      <a className="auth-wordmark" href="#/applications">JaNovel.</a>
      <div className="auth-story">
        <p>나의 지원 기록</p>
        <h1>고쳐 쓴 과정까지,<br/>나의 이야기로.</h1>
        <p className="auth-description">자소서의 다음 버전을 이어가세요.</p>
      </div>
    </aside>
    <main className="auth-side">
      <div className="auth-form">
        <a className="auth-back" href="#/applications"><ArrowLeft size={14} aria-hidden="true"/>둘러보기</a>
        <h2>로그인</h2>
        {message && <Notice type="error">{message}</Notice>}
        <button type="button" className="oauth-google" disabled={pending}
          onClick={() => auth.startGoogleLogin(returnPath)}>
          <img src={googleLogo} alt="" width="20" height="20"/>Google로 계속하기
        </button>
        {import.meta.env.DEV && <button type="button" className="button auth-dev" disabled={pending} onClick={devLogin}>
          {pending ? '로그인 중…' : '개발 계정으로 로그인'}
        </button>}
      </div>
    </main>
  </div>;
}
