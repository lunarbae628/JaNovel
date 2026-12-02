import React, {useState} from 'react';
import {Bell, BriefcaseBusiness, CalendarDays, MessagesSquare, UserRound, UsersRound} from 'lucide-react';
import {auth} from '../auth.js';
import {writingPath} from '../model.js';

const links = [
  ['/applications', '지원 현황', BriefcaseBusiness],
  ['/schedule', '일정', CalendarDays],
  ['/interviews', '면접 준비', MessagesSquare],
  ['/community', '커뮤니티', UsersRound],
  ['/friends', '친구', UserRound],
];

export function recentApplications(store) {
  const recent = (store.preferences?.recentApplications ?? [])
    .map(id => store.applications.find(application => application.id === id))
    .filter(application => application?.questions.length);
  return recent.length ? recent : store.applications.filter(application => application.example &&
    application.questions.some(question => question.branches.some(branch => branch.draft.text))).slice(0, 2);
}

export function CareerLayout({section, store, user, unreadCount, inboxOpen, onOpenInbox, children}) {
  const recent = recentApplications(store);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  async function logout() {
    setSigningOut(true);
    setLogoutError('');
    try {
      await auth.logout();
    } catch (error) {
      setLogoutError(error.message);
    } finally {
      setSigningOut(false);
    }
  }
  return <div className="career-layout">
    <aside className="career-sidebar">
      <div className="career-brand">
        <a className="career-wordmark" href="#/applications">JaNovel.</a>
      </div>
      <nav aria-label="전역 메뉴">
        {links.map(([path, label, Icon]) => <a key={path} href={'#' + path}
          aria-current={section === path ? 'page' : undefined}>
          <Icon size={18} strokeWidth={1.5}/><span>{label}</span>
        </a>)}
      </nav>
      {section !== '/applications' && recent.length > 0 && <section className="career-recent" aria-label="최근 작성">
        <h2>최근 작성</h2>
        {recent.map(application => <a key={application.id} href={'#' + writingPath(application)}>
          <strong>{application.company}</strong><span>{application.role}</span>
        </a>)}
      </section>}
      <footer className="career-account">
        <button className="career-inbox-link" type="button" onClick={onOpenInbox} aria-haspopup="dialog" aria-expanded={inboxOpen}
          aria-label={unreadCount ? '수신함 · 읽지 않은 알림 ' + unreadCount + '개' : '수신함'}>
          <Bell size={18} strokeWidth={1.5} aria-hidden="true"/><span>수신함</span>
          {unreadCount > 0 && <small aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</small>}
        </button>
        {user ? <details className="career-account-menu">
          <summary><span>{user.name || '계정'}</span></summary>
          <div className="career-account-actions">
            <button type="button" disabled={signingOut} onClick={logout}>로그아웃</button>
            {logoutError && <p role="alert">{logoutError}</p>}
          </div>
        </details> : <a href={'#/login?return=' + encodeURIComponent(section)}>로그인</a>}
      </footer>
    </aside>
    <main className="career-main">{children}</main>
  </div>;
}
