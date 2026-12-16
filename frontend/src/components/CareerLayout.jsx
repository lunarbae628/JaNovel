import React, {useEffect, useRef, useState} from 'react';
import {Bell, BriefcaseBusiness, CalendarDays, Inbox, Menu, MessagesSquare, NotebookText, PanelLeftClose, PanelLeftOpen, Settings, UserRound, UsersRound, X} from 'lucide-react';
import {ImprovementButton} from './ImprovementRequest.jsx';
import {improvementPath} from '../improvement-requests.js';

const links = [
  ['/applications', '지원 현황', BriefcaseBusiness],
  ['/schedule', '일정', CalendarDays],
  ['/interviews', '면접 준비', MessagesSquare],
  ['/experiences', '내 경험', NotebookText],
  ...(import.meta.env.DEV ? [
    ['/community', '커뮤니티', UsersRound],
    ['/friends', '친구', UserRound],
  ] : []),
];

export function recentApplications({preferences, applications}) {
  return preferences.recentApplications
    .map(id => applications.find(application => application.id === id))
    .filter(application => application?.questionCount);
}

export function AccountButton({user, onOpenSettings}) {
  return <button type="button" className="career-account-settings" title="계정 설정"
    aria-label={user.name ? user.name + ' 계정 설정' : '계정 설정'} aria-haspopup="dialog"
    onClick={onOpenSettings}>
    <b className="account-initial" aria-hidden="true">{Array.from(user.name || '계정')[0]}</b>
    <span>{user.name || '계정'}</span><Settings size={16} strokeWidth={1.6} aria-hidden="true"/>
  </button>;
}

export function CareerLayout({section, view, user, route, pageHasMain, onToggleSidebar, unreadCount, inboxOpen, onOpenInbox, onOpenSettings, children}) {
  const recent = recentApplications(view);
  const menuLinks = user.role === 'ADMIN' ? [...links, [improvementPath, '개선 요청', Inbox]] : links;
  const collapsed = view.preferences.sidebarCollapsed;
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [route]);
  const mobileButton = useRef(null);
  const Content = pageHasMain ? 'div' : 'main';
  const sidebarLabel = collapsed ? '사이드바 펼치기' : '사이드바 접기';

  return <div className={'career-layout' + (collapsed ? ' is-collapsed' : '')}>
    <aside className="career-sidebar" onKeyDown={event => {
      if (menuOpen && event.key === 'Escape') {
        setMenuOpen(false);
        mobileButton.current?.focus();
      }
    }}>
      <div className="career-brand">
        <a className="career-wordmark" href="/applications" aria-label="JaNovel 지원 현황" onClick={() => setMenuOpen(false)}>JaNovel.</a>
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
          {menuLinks.map(([path, label, Icon]) => <a key={path} href={path} aria-label={label} title={label} onClick={() => setMenuOpen(false)}
            aria-current={section === path ? 'page' : undefined}>
            <Icon size={18} strokeWidth={1.5}/><span>{label}</span>
          </a>)}
        </nav>
        {recent.length > 0 && <section className="career-recent" aria-label="최근 작성">
          <h2>최근 작성</h2>
          {recent.map(application => <a key={application.id} href={'/write/' + application.id} title={application.company + ' · ' + application.role} aria-label={application.company + ' · ' + application.role}>
            <b className="recent-initial" aria-hidden="true">{application.company.slice(0, 1)}</b>
            <strong>{application.company}</strong><span>{application.role}</span>
          </a>)}
        </section>}
        <footer className="career-account">
          <ImprovementButton/>
          <button className="career-inbox-link" type="button" onClick={onOpenInbox} title="수신함" aria-haspopup="dialog" aria-expanded={inboxOpen}
            aria-label={unreadCount ? '수신함 · 읽지 않은 알림 ' + unreadCount + '개' : '수신함'}>
            <Bell size={18} strokeWidth={1.5} aria-hidden="true"/><span>수신함</span>
            {unreadCount > 0 && <small aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</small>}
          </button>
          <AccountButton user={user} onOpenSettings={onOpenSettings}/>
        </footer>
      </div>
    </aside>
    <Content className="career-main">{children}</Content>
  </div>;
}
