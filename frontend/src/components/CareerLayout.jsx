import React, {useEffect, useRef, useState} from 'react';
import {Bell, BriefcaseBusiness, CalendarDays, ChevronsUpDown, MessagesSquare, NotebookText, Menu, PanelLeftClose, PanelLeftOpen, UserRound, UsersRound, X} from 'lucide-react';
import {auth} from '../auth.js';
import SettingsDialog from './SettingsDialog.jsx';


const links = [
  ['/applications', '지원 현황', BriefcaseBusiness],
  ['/schedule', '일정', CalendarDays],
  ['/interviews', '면접 준비', MessagesSquare],
  ['/experiences', '내 경험', NotebookText],
  ['/community', '커뮤니티', UsersRound],
  ['/friends', '친구', UserRound],
];

export function recentApplications({preferences, applications}) {
  return preferences.recentApplications
    .map(id => applications.find(application => application.id === id))
    .filter(application => application?.questionCount);
}

export function CareerLayout({section, view, user, route, pageHasMain, onToggleSidebar, unreadCount, inboxOpen, onOpenInbox, children}) {
  const recent = recentApplications(view);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const collapsed = view.preferences.sidebarCollapsed;
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [route]);
  const mobileButton = useRef(null);
  const Content = pageHasMain ? 'div' : 'main';
  const sidebarLabel = collapsed ? '사이드바 펼치기' : '사이드바 접기';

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
  return <div className={'career-layout' + (collapsed ? ' is-collapsed' : '')}>
    <aside className="career-sidebar" onKeyDown={event => {
      if (menuOpen && event.key === 'Escape') {
        setMenuOpen(false);
        mobileButton.current?.focus();
      }
    }}>
      <div className="career-brand">
        <a className="career-wordmark" href="#/applications" aria-label="JaNovel 지원 현황" onClick={() => setMenuOpen(false)}>JaNovel.</a>
        <button type="button" className="sidebar-toggle" aria-label={sidebarLabel} title={sidebarLabel}
          aria-expanded={!collapsed} aria-controls="career-menu" onClick={onToggleSidebar}>
          {collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}
        </button>
        <button ref={mobileButton} type="button" className="mobile-menu-toggle" aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'}
          aria-expanded={menuOpen} aria-controls="career-menu" onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X size={20}/> : <Menu size={20}/>}
        </button>
      </div>
      <div id="career-menu" className={'career-menu' + (menuOpen ? ' is-open' : '')}>
        <nav aria-label="전역 메뉴">
          {links.map(([path, label, Icon]) => <a key={path} href={'#' + path} aria-label={label} title={label} onClick={() => setMenuOpen(false)}
            aria-current={section === path ? 'page' : undefined}>
            <Icon size={18} strokeWidth={1.5}/><span>{label}</span>
          </a>)}
        </nav>
        {recent.length > 0 && <section className="career-recent" aria-label="최근 작성">
          <h2>최근 작성</h2>
          {recent.map(application => <a key={application.id} href={'#/write/' + application.id} title={application.company + ' · ' + application.role} aria-label={application.company + ' · ' + application.role}>
            <b className="recent-initial" aria-hidden="true">{application.company.slice(0, 1)}</b>
            <strong>{application.company}</strong><span>{application.role}</span>
          </a>)}
        </section>}
        <footer className="career-account">
          <button className="career-inbox-link" type="button" onClick={onOpenInbox} title="수신함" aria-haspopup="dialog" aria-expanded={inboxOpen}
            aria-label={unreadCount ? '수신함 · 읽지 않은 알림 ' + unreadCount + '개' : '수신함'}>
            <Bell size={18} strokeWidth={1.5} aria-hidden="true"/><span>수신함</span>
            {unreadCount > 0 && <small aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</small>}
          </button>
          {user ? <details className="career-account-menu">
            <summary title={user.name || '계정'} aria-label={user.name || '계정'}><b className="account-initial" aria-hidden="true">{Array.from(user.name || '계정')[0]}</b>
              <span>{user.name || '계정'}</span><ChevronsUpDown size={15} aria-hidden="true"/></summary>
            <div className="career-account-actions">
              <button type="button" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>설정</button>
              <button type="button" disabled={signingOut} onClick={logout}>로그아웃</button>
              {logoutError && <p role="alert">{logoutError}</p>}
            </div>
          </details> : <a href={'#/login?return=' + encodeURIComponent(section)}>로그인</a>}
        </footer>
      </div>
    </aside>
    <Content className="career-main">{children}</Content>
    {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)}/>}
  </div>;
}
