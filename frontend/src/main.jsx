import React, {lazy, Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClientProvider} from '@tanstack/react-query';
import Auth from './pages/Auth.jsx';
import Schedule from './pages/Schedule.jsx';
import {interviewFor} from './interview.js';
import {Applications, Detail} from './pages/Applications.jsx';
import Posting from './pages/Posting.jsx';
import Editor from './pages/Editor.jsx';
import Merge from './pages/Merge.jsx';
import Submissions from './pages/Submissions.jsx';
import {CareerLayout} from './components/CareerLayout.jsx';
import EssayTemplateQuestions from './components/EssayTemplateQuestions.jsx';
import {
  createEssayTemplateQuestion, ESSAY_TEMPLATE_ID, essayTemplateItems, essayTemplateOwner,
  getEssayTemplateQuestions, requestEssayTemplate,
} from './essay-template.js';
import {BackLink, Modal, Notice, Empty, useHashRoute} from './components/UI.jsx';
import {forgetPreviewKeys, loadStore, saveStore, storeFromOtherTab, workspaceKey} from './storage.js';
import {keepNewerServer} from './server-sync.js';
import {useInterview} from './use-interview.js';
import {emptyInterview} from './interview.js';
import {appendPracticeRecord} from './interview-query.js';
import {useSchedule} from './use-schedule.js';
import {ServerState} from './components/ServerState.jsx';
import {serverErrorMessage} from './server-errors.js';
import {keepNewerInterviewServer} from './interview-sync.js';
import {serverRequest} from './server-api.js';
import {auth} from './auth.js';
import {rootView} from './root-state.js';
import {createQueryClient} from './query-client.js';
import {useServerSync} from './use-server-sync.js';
import {addComparisonSample,addMonolabComparisonSample} from './comparison-sample.js';
import {MONOLAB_COMPARISON_SAMPLE} from './monolab-comparison-sample.js';
import {updateQuestion} from './model.js';
import {usePreviewState} from './community-preview.js';
import {initialSocial} from './social-preview.js';
import './styles.css';
import './career.css';
import './workspace.css';

const Interviews = lazy(() => import('./pages/Interviews.jsx').then(module => ({default: module.Interviews})));
const InterviewDetail = lazy(() => import('./pages/Interviews.jsx').then(module => ({default: module.InterviewDetail})));
const InterviewPractice = lazy(() => import('./pages/InterviewPractice.jsx').then(module => ({default: module.InterviewPractice})));
const Community = lazy(() => import('./pages/Community.jsx'));
const Inbox = lazy(() => import('./pages/Inbox.jsx'));
const Social = lazy(() => import('./pages/Social.jsx'));

const pageTitles = {
  applications: '지원 현황', schedule: '일정', interviews: '면접 준비', community: '커뮤니티', friends: '친구',
  posting: '공고 등록', write: '작성', merge: '병합', submissions: '제출본', 'essay-template': '내 공통 자소서',
  application: '공고 정보',
};
const authPaths = ['/login', '/signup', '/signup-details', '/reset'];

class ErrorBoundary extends React.Component {
  state = {error: false};
  static getDerivedStateFromError() { return {error: true}; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page">
      <h1>화면을 표시하지 못했어요.</h1>
      <p>작성한 기록은 브라우저에 보관돼 있어요.</p>
      <a className="button" href="#/applications" onClick={() => location.reload()}>지원 현황으로 이동</a>
    </div>;
  }
}

function App({user, workspace}) {
  const [initial] = useState(() => loadStore(workspace, {userName: user?.name}));
  const [sample] = useState(() => {
    if (!import.meta.env.DEV) return null;
    const name = new URLSearchParams(location.search).get('sample');
    if (name === MONOLAB_COMPARISON_SAMPLE) return addMonolabComparisonSample(initial);
    return name === 'comparison' ? addComparisonSample(initial) : null;
  });
  const [socialPreview, setSocialPreview] = usePreviewState('social', initialSocial);
  const [workspaceStore, setStore] = useState(sample ? sample.store : initial);
  const schedules = useSchedule(workspaceStore);

  const [storageError, setStorageError] = useState('');
  const serverSync = useServerSync({store:workspaceStore, setStore, enabled: Boolean(user), workspace});
  const store = {...schedules.store, applications:schedules.store.applications.map(item => ({...item,
    interview:serverSync.interviewViews[item.server?.id] || emptyInterview(),
  }))};
  const [templateQuestionsOpen, setTemplateQuestionsOpen] = useState(false);
  const [templateLoadFailed, setTemplateLoadFailed] = useState(false);
  const [templateRetry, setTemplateRetry] = useState(0);
  const [templateReturnPath, setTemplateReturnPath] = useState('');
  const templateSync = useRef(new Map());
  const [inboxOpen, setInboxOpen] = useState(false);
  const [practiceSession, setPracticeSession] = useState(null);
  const [route, navigate] = useHashRoute();
  useEffect(() => {
    if (!sample) return;
    history.replaceState(null, '', location.pathname + location.hash);
    navigate('/write/' + sample.applicationId + '/' + sample.questionId);
  }, [sample]);
  const [originalPath, originalSearch] = route.split('?');
  const legacySocialRoute = originalPath === '/chat' || originalPath === '/inbox';
  const pageRoute = legacySocialRoute ? '/friends' +
    (originalPath === '/chat' && originalSearch ? '?' + originalSearch : '') : route;
  const [path, search] = pageRoute.split('?');
  const [, kind, aid, qid] = path.split('/');
  const query = new URLSearchParams(search);
  const templateRoute = kind === 'essay-template' || (aid === ESSAY_TEMPLATE_ID && ['write', 'merge'].includes(kind));
  const templateOwner = essayTemplateOwner(store.profile);
  const openedVersion = useRef(Promise.resolve());
  const rememberVersion = useCallback((questionId, versionId) => {
    if (!user) return;
    const send = serverRequest();
    // 문항을 빠르게 바꿔도 이전 요청이 뒤늦게 끝나 마지막 문항을 바꾸지 않게 한다.
    openedVersion.current = openedVersion.current.then(() => send('PUT', '/api/questions/' + questionId + '/active-version',
      {versionId}, undefined, {keepalive: true})).catch(() => {});
  }, [user]);
  const templateQuestions = getEssayTemplateQuestions(store);
  const templatePayload = templateQuestions && JSON.stringify(essayTemplateItems(templateQuestions));
  const interviewApplicationId = kind === 'interviews' ? aid || query.get('application') : null;
  const baseApplication = templateRoute ? (templateQuestions && {
    id:ESSAY_TEMPLATE_ID, company:'내 공통 자소서', role:'', questions:templateQuestions, submissions:[],
  }) : store.applications.find(item => item.id === (interviewApplicationId || aid));
  const preparation = useInterview(baseApplication, kind === 'interviews' && Boolean(interviewApplicationId));
  const application = preparation.value ? {...baseApplication, interview:preparation.value} : baseApplication;
  const question = application?.questions.find(item => item.id === qid) || application?.questions[0];
  const careerPage = !kind || ['applications', 'schedule', 'interviews', 'community', 'friends'].includes(kind);

  useEffect(() => {
    if (!user || !templateRoute || templateQuestions !== undefined) return;
    const request = new AbortController();
    setTemplateLoadFailed(false);
    requestEssayTemplate({signal:request.signal}).then(items => {
      if (request.signal.aborted) return;
      const questions = items.map(createEssayTemplateQuestion);
      const sync = templateSync.current.get(templateOwner) ?? {};
      sync.saved = JSON.stringify(essayTemplateItems(questions));
      templateSync.current.set(templateOwner, sync);
      setStore(previous => getEssayTemplateQuestions(previous, {email:templateOwner}) !== undefined ? previous : ({
        ...previous, essayTemplates:{...previous.essayTemplates, [templateOwner]:questions},
      }));
    }).catch(() => {
      if (!request.signal.aborted) setTemplateLoadFailed(true);
    });
    return () => request.abort();
  }, [user, templateRoute, templateOwner, templateQuestions, templateRetry]);

  useEffect(() => {
    if (!user || templatePayload === undefined) return;
    const send = auth.bindFetch();
    const sync = templateSync.current.get(templateOwner);
    if (!sync) {
      // 로그인 직후 읽은 브라우저 복사본은 편집 결과가 아니므로 서버에 보내지 않는다.
      templateSync.current.set(templateOwner, {saved: templatePayload});
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      sync.pending = (sync.pending ?? Promise.resolve()).then(async () => {
        if (cancelled || sync.saved === templatePayload) return;
        try {
          await requestEssayTemplate({items:JSON.parse(templatePayload)}, send);
          sync.saved = templatePayload;
        } catch {
          // The browser retains the writing workspace and can use it for imports.
        }
      });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [user, templateOwner, templatePayload]);

  // 다른 탭이 저장하면 그 작업공간으로 바꾼다. 각 탭이 자기 화면의 오래된 작업공간 전체를 다시 쓰면 다른 탭의 글이 지워진다.
  const received = useRef(null);
  useEffect(() => {
    const receive = event => {
      const incoming = storeFromOtherTab(event, workspace);
      if (!incoming) return;
      setStore(current => {
        const next = keepNewerInterviewServer(current, keepNewerServer(current, incoming));
        // 받은 그대로면 다시 쓰지 않고, 이 탭의 서버 번호를 더했으면 다른 탭도 받도록 다시 쓴다.
        received.current = next === incoming ? next : null;
        return next;
      });
    };
    window.addEventListener('storage', receive);
    return () => window.removeEventListener('storage', receive);
  }, [workspace]);

  useEffect(() => {
    if (workspaceStore === received.current) return;
    try {
      saveStore(workspace, workspaceStore);
      setStorageError('');
    } catch {
      setStorageError('브라우저에 저장하지 못했어요. 화면의 입력은 유지하고 있어요.');
    }
  }, [workspaceStore, workspace]);

  useEffect(() => {
    document.title = 'JaNovel · ' + (templateRoute ? '내 공통 자소서'
      : kind === 'community' && aid === 'write' ? '글쓰기' : pageTitles[kind] || '지원 기록');
  }, [kind, aid, templateRoute]);

  useEffect(() => {
    if (kind !== 'interviews' || qid !== 'practice') setPracticeSession(null);
  }, [kind, aid, qid]);

  // 작성 화면을 열면 최근 작성한 지원 건과 그 지원 건에서 마지막으로 연 문항을 기억한다.
  useEffect(() => {
    if (kind !== 'write' || !application || templateRoute) return;
    setStore(previous => {
      const recent = previous.preferences?.recentApplications ?? [];
      const current = previous.applications.find(item => item.id === aid);
      const remembers = !qid || !current?.questions.some(question => question.id === qid) || current.lastQuestionId === qid;
      if (recent[0] === aid && remembers) return previous;
      return {
        ...previous,
        applications: remembers ? previous.applications
          : previous.applications.map(item => item.id === aid ? {...item, lastQuestionId: qid} : item),
        preferences: {...previous.preferences, recentApplications: [aid, ...recent.filter(id => id !== aid)].slice(0, 2)},
      };
    });
  }, [kind, aid, qid, Boolean(application), templateRoute]);

  useEffect(() => {
    if (!legacySocialRoute) return;
    if (originalPath === '/inbox') setInboxOpen(true);
    history.replaceState(history.state, '', '#' + pageRoute);
    navigate(pageRoute);
  }, [legacySocialRoute, originalPath, pageRoute, navigate]);

  const openEssayTemplate = () => {
    setTemplateReturnPath(location.hash.slice(1));
    navigate('/essay-template');
  };
  const changeApplication = (id, update) => setStore(previous => ({
    ...previous,
    applications: previous.applications.map(item => {
      if (item.id !== id) return item;
      const next = update(item);
      return {...next, events:item.events, interview:item.interview};
    }),
  }));
  const saveApplication = next => changeApplication(next.id, () => next);
  const changeTemplateQuestions = update => setStore(previous => ({
    ...previous, essayTemplates:{...previous.essayTemplates,
      [templateOwner]:update(getEssayTemplateQuestions(previous, {email:templateOwner}) ?? [])},
  }));
  const saveQuestion = (next, questionId = question.id) => {
    if (templateRoute) {
      changeTemplateQuestions(questions => questions.map(item => item.id === questionId
        ? (typeof next === 'function' ? next(item) : next) : item));
    } else {
      setStore(previous => updateQuestion(previous, aid, questionId, next));
    }
  };

  const updateInterview = (id, action) => { if (id === baseApplication?.id) preparation.change(action); };
  const interviewRecord = application && kind === 'interviews' && (qid || query.get('record')) && interviewFor(application).records.find(item => item.id === (qid || query.get('record')));
  const practice = kind === 'interviews' && qid === 'practice' && application;
  const materialMode = query.get('mode') === 'materials';
  const matchingSession = practiceSession && practiceSession.applicationId === aid &&
    practiceSession.mode === (materialMode ? 'materials' : 'expected')
    ? practiceSession : null;
  const expiredPractice = practice && materialMode && !matchingSession;
  let content;
  if (practice && !expiredPractice) {
    content = <InterviewPractice key={aid + '/' + (materialMode ? 'materials' : 'expected')} application={application}
      session={matchingSession} navigate={navigate} onChange={action => updateInterview(baseApplication.id, action)}
      beforeRecord={preparation.flush} saveRecord={async record => {preparation.change(current => appendPracticeRecord(current,record)); await preparation.flush();}}/>;
  } else if (careerPage) {
    const section = '/' + (kind || 'applications');
    content = <CareerLayout section={section} store={store} user={user}
      inboxOpen={inboxOpen} onOpenInbox={() => setInboxOpen(true)}
      unreadCount={socialPreview.inbox.filter(item => !item.read).length}>
      {section === '/applications' ? <Applications store={store} navigate={navigate} onApplicationChange={changeApplication} schedules={schedules}/> : section === '/schedule' ?
        <Schedule key={search} store={store} initialDate={query.get('date')} navigate={navigate}
          onApplicationChange={changeApplication} schedules={schedules}/> : section === '/community' ?
        <Community query={query} writing={aid === 'write'} navigate={navigate}/> :
        kind === 'friends' ?
        <Social key={pageRoute} query={query} preview={socialPreview} setPreview={setSocialPreview}/> :
        application ? <InterviewDetail key={baseApplication.id} application={application} navigate={navigate} profile={store.profile} onSaveQuestion={saveQuestion}
          preparation={preparation} sync={preparation.editor ? {flush:preparation.flush, saved:preparation.editor.saved} : null}
          query={expiredPractice ? new URLSearchParams('tab=practice&mode=materials&expired') : query}
          record={interviewRecord} onChange={action => updateInterview(baseApplication.id, action)} storageError={storageError}
          onPracticeStart={async session => {
            await preparation.flush();
            setPracticeSession({...session, applicationId: aid});
            navigate('/interviews/' + aid + '/practice' + (session.mode === 'materials' ? '?mode=materials' : ''));
          }}/> :
        <Interviews store={store} navigate={navigate} query={query} onOpen={serverSync.pullInterviews}
          onApplicationChange={changeApplication} schedules={schedules} onInterviewChange={updateInterview}/>}
    </CareerLayout>;
  } else if (templateRoute && !question) {
    content = <main className="page essay-template-page">
      <BackLink className="page-back" to={templateReturnPath || '/applications'}>
        {templateReturnPath ? '이전 자소서' : '지원 현황'}
      </BackLink>
      <h1>내 공통 자소서</h1>
      {templateQuestions !== undefined
        ? <button type="button" className="button primary" onClick={() => setTemplateQuestionsOpen(true)}>문항 추가</button>
        : templateLoadFailed ? <>
          <Notice type="error">공통 자소서를 불러오지 못했어요.</Notice>
          <button type="button" className="button" onClick={() => setTemplateRetry(value => value + 1)}>다시 불러오기</button>
        </> : <Notice>공통 자소서를 불러오는 중이에요.</Notice>}
    </main>;
  } else if (kind === 'posting' && (!aid || application)) {
    content = <Posting key={aid || 'new'} existing={application} profile={store.profile} navigate={navigate}
      templateQuestions={templateQuestions} onSave={saveApplication}
      onAdd={item => setStore(previous => ({...previous, applications: [item, ...previous.applications]}))}/>;
  } else if (application) {
    if (kind === 'application' || (!question && (kind === 'write' || kind === 'merge'))) {
      content = <Detail schedules={schedules} key={aid} application={application} navigate={navigate} onSave={saveApplication}
        onDelete={id => setStore(previous => {
          const removed = previous.applications.find(item => item.id === id);
          return {...previous, applications: previous.applications.filter(item => item.id !== id),
            ...(removed?.server ? {serverDeletes: [...(previous.serverDeletes || []), removed.server.id]} : {})};
        })}
        profile={store.profile} onSaveQuestion={saveQuestion}/>;
    } else if (kind === 'submissions') {
      content = <Submissions key={aid} application={application} onSave={saveApplication}/>;
    } else if (question && (kind === 'write' || kind === 'essay-template')) {
      content = <Editor key={application.id + question.id + search} application={application} question={question} query={query} profile={store.profile}
        serverQuestionId={templateRoute || application.example ? null : application.server?.questions[question.id]}
        navigate={navigate} onSave={saveQuestion} onOpenVersion={rememberVersion} onOpenEssayTemplate={openEssayTemplate} preferences={store.preferences || {}}
        essayTemplate={templateRoute} onEditTemplateQuestions={() => setTemplateQuestionsOpen(true)} templateReturnPath={templateReturnPath}
        onPreferences={preferences => setStore(previous => ({...previous, preferences: {...previous.preferences, ...preferences}}))}/>;
    } else if (question && kind === 'merge') {
      content = <Merge key={aid + question.id + search} application={application} question={question} query={query}
        serverQuestionId={templateRoute || application.example ? null : application.server?.questions[question.id]}
        profile={store.profile} essayTemplate={templateRoute} navigate={navigate} onSave={saveQuestion}/>;
    }
  }

  // 예: "A, B 지원 건이", "A 지원 건과 일정이", "일정과 B 면접 준비가"
  const companiesOf = ids => store.applications.filter(item => ids.includes(item.id)).map(item => item.company).join(', ');
  const conflictNames = [serverSync.conflicts.length > 0 && (companiesOf(serverSync.conflicts) + ' 지원 건').trim(),
    serverSync.interviewConflicts.length > 0 && (companiesOf(serverSync.interviewConflicts) + ' 면접 준비').trim()].filter(Boolean);
  const hasFinalConsonant = name => (name.charCodeAt(name.length - 1) - 0xAC00) % 28 > 0;
  const conflictSubject = conflictNames.map((name, index) => name +
    (index < conflictNames.length - 1 ? (hasFinalConsonant(name) ? '과 ' : '와 ') : (hasFinalConsonant(name) ? '이' : '가'))).join('');

  if (kind === 'interviews' && interviewApplicationId && application?.server?.id != null && preparation.query.isPending) content = <ServerState query={preparation.query}/>;
  if (kind === 'interviews' && interviewApplicationId && preparation.query.isError) content = <ServerState query={preparation.query} onRetry={preparation.reload}/>;
  if (kind === 'interviews' && interviewApplicationId && application?.server?.id == null) content = <Notice>지원 건을 서버에 연결하고 있어요.</Notice>;
  return <>
    {preparation.error && <div className="storage-banner" role="alert">{serverErrorMessage(preparation.error)}
      <button onClick={() => preparation.error.status === 409 ? preparation.reload() : preparation.flush().catch(()=>{})}>
        {preparation.error.status === 409 ? '다시 불러오기' : '다시 시도'}</button></div>}
    {schedules.error && <div className="storage-banner" role="alert">{serverErrorMessage(schedules.error)}
      <button onClick={schedules.reload}>{schedules.error.status === 409 ? '다시 불러오기' : '다시 시도'}</button></div>}
    {storageError && <div className="storage-banner" role="alert">
      {storageError}
    </div>}
    {conflictNames.length > 0 && <div className="storage-banner" role="alert">
      {conflictSubject} 다른 곳에서 먼저 바뀌어 서버 저장을 멈췄어요.
      <button onClick={serverSync.reloadConflicts}>최신 내용 불러오기</button>
    </div>}
    {serverSync.phase === 'offline' && <div className="storage-banner" role="status">
      서버에 연결하지 못해 이 브라우저에만 저장하고 있어요.
      <button onClick={serverSync.retry}>다시 시도</button>
    </div>}
    {serverSync.error && <div className="storage-banner" role="alert">서버에 저장하지 못했어요. {serverSync.error}</div>}
    <Suspense fallback={<div className="page" role="status">불러오는 중</div>}>{(careerPage || kind === 'application') ? <ServerState query={schedules.query} onRetry={schedules.reload}>{content}</ServerState> : content || <Empty title="페이지를 찾을 수 없어요"
      action={<button className="button" onClick={() => navigate('/applications')}>지원 현황</button>}/>}</Suspense>
    {inboxOpen && <Suspense fallback={null}>
      <Inbox preview={socialPreview} setPreview={setSocialPreview} onClose={() => setInboxOpen(false)}/>
    </Suspense>}
    {templateRoute && templateQuestionsOpen && <Modal title="공통 자소서 문항" wide onClose={() => setTemplateQuestionsOpen(false)}>
      <EssayTemplateQuestions key={templateOwner} questions={templateQuestions ?? []} onClose={() => setTemplateQuestionsOpen(false)}
        onSave={questions => { changeTemplateQuestions(() => questions); setTemplateQuestionsOpen(false); }}/>
    </Modal>}
  </>;
}

function AppWorkspace({user, workspace}) {
  const [queryClient] = useState(createQueryClient);
  useEffect(() => () => queryClient.clear(), [queryClient]);

  return <QueryClientProvider client={queryClient}>
    <App user={user} workspace={workspace}/>
  </QueryClientProvider>;
}

function Root() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [route, navigate] = useHashRoute();
  const [path, search] = route.split('?');
  const authPage = authPaths.includes(path);
  const query = new URLSearchParams(authPage ? search : '');

  useEffect(() => {
    if (!user || !authPage) return;
    const currentPath = decodeURI(location.hash.slice(1).split('?')[0]);
    if (authPaths.includes(currentPath)) location.hash = '/applications';
  }, [user, authPage]);

  useEffect(() => {
    let active = true;
    let current = auth.user();
    const unsubscribe = auth.subscribe((next, reason) => {
      if (reason === 'expired' && current) location.hash = '/login?expired=1';
      else if (reason === 'logout' || current && next && current.accountId !== next.accountId) location.hash = '/applications';
      current = next;
      setUser(next);
    });
    forgetPreviewKeys();
    auth.refresh().then(account => {
      if (!active) return;
      if (account) {
        const target = auth.takeReturnPath();
        if (target) location.hash = target;
      }
      setUser(account);
    }).catch(error => {
      if (active) setError(error);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [attempt]);

  const view = rootView({loading, user, error});
  if (view === 'loading' || (view === 'app' && authPage)) {
    return <div className="page" role="status">불러오는 중</div>;
  }
  if (view === 'unreachable') {
    return <main className="page">
      <Notice type="error">서버에 연결하지 못했어요</Notice>
      <button type="button" className="button" onClick={() => {
        setError(null);
        setLoading(true);
        setAttempt(value => value + 1);
      }}>다시 시도</button>
    </main>;
  }
  if (view === 'login') {
    return <Auth key={route} query={query} returnPath={authPage ? query.get('return') : route} navigate={navigate}/>;
  }
  const workspace = workspaceKey(user.accountId);
  return <AppWorkspace key={workspace} user={user} workspace={workspace}/>;
}

createRoot(document.getElementById('root')).render(<ErrorBoundary><Root/></ErrorBoundary>);
