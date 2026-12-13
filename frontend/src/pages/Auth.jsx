import React, {useState} from 'react';
import googleLogo from '../assets/google-g.png';
import {auth} from '../auth.js';
import {Notice} from '../components/UI.jsx';
import './auth.css';

export default function Auth({query, returnPath, navigate, signup, offline}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const target = /^\/(?![/\\])/.test(returnPath ?? '') ? returnPath : '/applications';
  const switchPath = (signup ? '#/login' : '#/signup') + (returnPath && target !== '/applications' ? '?return=' + encodeURIComponent(target) : '');
  const message = offline ? '서버에 연결할 수 없어요. 잠시 후 새로고침해 주세요.'
    : error || (query.get('error') === 'oauth' ? 'Google 로그인에 실패했어요.'
    : query.get('expired') === '1' ? '다시 로그인해 주세요.' : '');

  async function devLogin() {
    setPending(true);
    setError('');
    try {
      await auth.devLogin();
      auth.takeReturnPath();
      navigate(target);
    } catch {
      setError('개발 계정으로 로그인하지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  return <AccountPage signup={signup} switchPath={switchPath}>
    {message && <Notice type="error">{message}</Notice>}
    <button type="button" className="oauth-google" disabled={pending || offline}
      onClick={() => auth.startGoogleLogin(target)}>
      <img src={googleLogo} alt="" width="20" height="20"/>Google로 계속하기
    </button>
    {import.meta.env.DEV && <button type="button" className="button auth-dev" disabled={pending || offline} onClick={devLogin}>
      {pending ? '로그인 중…' : '개발 계정으로 로그인'}
    </button>}
  </AccountPage>;
}

export function AccountPage({signup, switchPath, children}) {
  return <div className="auth-page">
    <aside className="auth-brand">
      <a className="auth-wordmark" href="#/">JaNovel.</a>
      <div className="auth-story">
        <p>{signup?'첫 문장을 쓰기 전에':'다시, 나의 이야기로'}</p>
        <h2>{signup?<>작은 경험도<br/>좋은 글의 시작이에요.</>:<>고쳐 쓴 과정까지,<br/>나의 이야기로.</>}</h2>
      </div>
    </aside>
    <main className="auth-side">
      <div className="auth-form">
        <h1>{signup?'회원가입':'로그인'}</h1>
        <p>{signup?'Google 계정으로 나만의 지원 기록을 시작하세요.':'쓰던 자소서와 지원 기록을 이어서 확인하세요.'}</p>
        {children}
        <div className="auth-switch">{signup?'이미 계정이 있나요?':'처음 오셨나요?'} <a href={switchPath}>{signup?'로그인':'회원가입'}</a></div>
      </div>
    </main>
  </div>;
}
