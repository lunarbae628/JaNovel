import React, {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClientProvider, useQuery, useQueryClient} from '@tanstack/react-query';
import Landing from './pages/Landing.jsx';
import Auth from './pages/Auth.jsx';
import Schedule from './pages/Schedule.jsx';
import {interviewFor} from './interview.js';
import {Applications, Detail} from './pages/Applications.jsx';
import Experiences from './pages/Experiences.jsx';
import {Interviews, InterviewDetail, InterviewRoundRecovery} from './pages/Interviews.jsx';
import Editor from './pages/Editor.jsx';
import Merge from './pages/Merge.jsx';
import {CareerLayout} from './components/CareerLayout.jsx';
import {ImprovementProvider} from './components/ImprovementRequest.jsx';
import {improvementPath} from './improvement-requests.js';
import SettingsDialog from './components/SettingsDialog.jsx';
import EssayTemplateQuestions from './components/EssayTemplateQuestions.jsx';
import {ESSAY_TEMPLATE_ID, essayTemplateApi, templateApplication, templateKey} from './essay-template.js';
import {readRoute, useRoute} from './navigation.js';
import {BackLink, Notice, Empty} from './components/UI.jsx';
import {forgetLegacyStorage} from './storage.js';
import InterviewConflict from './components/InterviewConflict.jsx';
import {useInterview} from './use-interview.js';
import {emptyInterview} from './interview.js';
import {appendPracticeRecord} from './interview-query.js';
import {useExperienceInbox} from './use-experience-inbox.js';
import {useExperiences} from './use-experiences.js';
import {shouldShowExperienceIntro} from './experience-import.js';
import {useSchedule} from './use-schedule.js';
import {scheduleStore} from './schedule-query.js';
import {applicationKey, applicationsApi, applicationsKey, routeId} from './applications-query.js';
import {useApplication, useApplications} from './use-applications.js';
import {LoadingScreen, ServerState} from './components/ServerState.jsx';
import {serverErrorMessage} from './server-errors.js';
import {serverRequest} from './server-api.js';
import {auth} from './auth.js';
import {rootView} from './root-state.js';
import {readPreferences, writePreferences} from './preferences.js';
import {createQueryClient} from './query-client.js';
import {createWritingSessions} from './writing-query.js';
import {usePreviewState} from './community-preview.js';
import {initialSocial} from './social-preview.js';
import './styles.css';
import './career.css';
import './workspace.css';
import './product.css';
import './essay.css';

const DeviceApprove = lazy(() => import('./pages/DeviceApprove.jsx'));
const McpConnect = lazy(() => import('./pages/McpConnect.jsx'));
const ContextImport = lazy(() => import('./components/ContextImport.jsx'));
const InterviewPractice = lazy(() => import('./pages/InterviewPractice.jsx').then(module => ({default: module.InterviewPractice})));
const Community = import.meta.env.DEV ? lazy(() => import('./pages/Community.jsx')) : null;
const Inbox = lazy(() => import('./pages/Inbox.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const Social = import.meta.env.DEV ? lazy(() => import('./pages/Social.jsx')) : null;

const pageTitles = {
  experiences: '내 경험', applications: '지원 현황', schedule: '일정', interviews: '면접 준비', community: '커뮤니티', friends: '친구',
  posting: '공고 등록', write: '작성', merge: '병합', 'essay-template': '내 공통 자소서',
  application: '공고 정보', admin: '운영자 페이지',
};
const authPaths = ['/login', '/signup', '/signup-details', '/reset'];

class ErrorBoundary extends React.Component {
  state = {error: false};
  static getDerivedStateFromError() { return {error: true}; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page">
      <h1>화면을 표시하지 못했어요.</h1>
      <a className="button" href="/applications">지원 현황으로 이동</a>
    </div>;
  }
}

function App({user, route, navigate}) {
  const [socialPreview, setSocialPreview] = usePreviewState('social', import.meta.env.DEV ? initialSocial : {inbox:[]});
  const [writingSessions] = useState(createWritingSessions);
  useEffect(() => () => writingSessions.dispose(), [writingSessions]);
  const [preferencesStorage] = useState(() => {
    try { return globalThis.localStorage; } catch { return undefined; }
  });
  const [preferences, setPreferences] = useState(() => readPreferences(preferencesStorage, user.accountId));
  useEffect(() => {
    writePreferences(preferencesStorage, user.accountId, preferences);
  }, [preferencesStorage, user.accountId, preferences]);
  const [applicationChains] = useState(() => new Map());
  const listing = useApplications(applicationChains);
  const schedules = useSchedule(listing.applications);
  const scheduleView = {...schedules.view, preferences};
  const [templateReturnPath, setTemplateReturnPath] = useState('');
  const [dashboard, setDashboard] = useState({layout: 'list', group: '', filter: '', search: '', sort: 'next'});
  const [inboxOpen, setInboxOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [practiceSession, setPracticeSession] = useState(null);
  const [originalPath, originalSearch] = route.split('?');
  const legacyExperienceRoute = originalPath === '/context';
  const hiddenSocial = import.meta.env.PROD && /^\/(community|friends|chat|inbox)(\/|$)/.test(originalPath);
  const legacySocialRoute = hiddenSocial || originalPath === '/chat' || originalPath === '/inbox';
  const legacyPosting = originalPath === '/applications' ? new URLSearchParams(originalSearch).get('posting') : null;
  const postingRoute = legacyPosting !== null ? '/application/' + encodeURIComponent(legacyPosting)
    : /^\/posting\/[^/]+$/.test(originalPath) ? originalPath.replace('/posting/', '/application/') + '?edit=basics' : null;
  const pageRoute = postingRoute ?? (legacyExperienceRoute ? '/experiences' + (originalSearch ? '?' + originalSearch : '')
    : hiddenSocial ? '/applications'
    : legacySocialRoute ? '/friends' + (originalPath === '/chat' && originalSearch ? '?' + originalSearch : '') : route);
  const [path, search] = pageRoute.split('?');
  const [, kind, aid, qid] = path.split('/');
  const query = new URLSearchParams(search);
  const introPage = !kind || kind === 'applications' || kind === 'experiences';
  const experiences = useExperiences({section:kind, introClosed:!introPage || Boolean(preferences.contextIntroClosed)});
  const experienceInbox = useExperienceInbox(kind === 'experiences');
  const importing = kind === 'experiences' && query.get('import') === '1';
  const organizing = kind === 'experiences' && query.get('chat') === '1';
  const reviewingInbox = kind==='experiences' && (experienceInbox.query.isPending || experienceInbox.query.isError || experienceInbox.query.data?.length);
  const [introOpen,setIntroOpen] = useState(false);
  const [importedCount,setImportedCount] = useState(0);
  useEffect(() => {if (kind !== 'experiences' || importing || organizing) setImportedCount(0);}, [kind,importing,organizing]);
  const offerImport = introPage && !reviewingInbox && !importing && !organizing && shouldShowExperienceIntro({
    items:experiences.query.data, isPending:experiences.query.isPending, isError:experiences.query.isError,
  }, preferences);
  // 안내 중 새 경험이 도착해도 사용자가 검토를 마칠 때까지 창을 유지한다.
  useEffect(() => {
    if (offerImport) setIntroOpen(true);
    if (!introPage || importing || organizing) setIntroOpen(false);
    if (importing) setPreferences(previous => previous.contextIntroClosed ? previous : {...previous,contextIntroClosed:true});
  }, [offerImport, introPage, importing, organizing]);
  const closeIntro = () => {
    setIntroOpen(false);
    setPreferences(previous => ({...previous,contextIntroClosed:true}));
  };
  const templateRoute = kind === 'essay-template' || (aid === ESSAY_TEMPLATE_ID && ['write', 'merge'].includes(kind));
  const queryClient = useQueryClient();
  const templateApi = useMemo(() => essayTemplateApi(serverRequest()), [user.id]);
  const templateQuery = useQuery({
    queryKey: templateKey,
    queryFn: ({signal}) => templateApi.get({signal}),
    enabled: templateRoute,
    // 첫 문항을 입력하는 동안 다른 탭의 추가로 입력 화면이 교체되지 않게 한다.
    refetchOnWindowFocus: query => query.state.data?.questions.length !== 0,
  });
  const templateView = templateQuery.data;
  const interviewRoute = kind === 'interviews' && (aid || query.get('application'));
  const detailRoute = !templateRoute && (Boolean(interviewRoute) ||
    (Boolean(aid) && ['application', 'posting', 'write', 'merge'].includes(kind)));
  const id = detailRoute ? routeId(interviewRoute || aid) : null;
  const detail = useApplication(id, listing.statuses, applicationChains);
  const openedVersion = useRef(Promise.resolve());
  const rememberVersion = useCallback((questionId, versionId) => {
    const send = serverRequest();
    // 마지막으로 선택한 문항의 요청이 뒤에 도착하도록 직렬화한다.
    openedVersion.current = openedVersion.current.then(async () => {
      await send('PUT', '/api/questions/' + questionId + '/active-version', {versionId}, undefined, {keepalive: true});
      if (templateRoute) {
        queryClient.setQueryData(templateKey, view => view?.questions.some(question => question.id === questionId)
          ? {...view, lastQuestionId: questionId} : view);
      } else if (id != null) {
        queryClient.setQueryData(applicationKey(id), view => view && {...view, lastQuestionId: questionId});
      }
    }).catch(() => {});
  }, [user.id, id, templateRoute, queryClient]);
  const template = templateRoute && templateView ? templateApplication(templateView) : null;
  const baseApplication = templateRoute ? template : detail.application && scheduleStore({applications: [detail.application]}, schedules.query.data ?? []).applications[0];
  const preparation = useInterview(baseApplication, Boolean(interviewRoute));
  // 면접 창을 교체하면 입력 중인 키워드와 녹음이 사라진다. 접근 거부·삭제는 그대로 차단한다.
  const failedRefreshes = interviewRoute ? [detail.query, preparation.query, schedules.query, listing.query].filter(q => {
    const status = q.error?.status;
    return q.isRefetchError && (status == null || status >= 500 || status === 408 || status === 429);
  }) : [];
  const pageQuery = q => failedRefreshes.includes(q) ? {...q, isError:false} : q;
  const application = baseApplication && {...baseApplication, interview: preparation.value ?? emptyInterview()};
  const questionId = templateRoute ? qid : routeId(qid);
  const explicitQuestion = Boolean(qid) && ['write', 'merge', 'essay-template'].includes(kind);
  const question = explicitQuestion ? application?.questions.find(item => item.id === questionId)
    : application?.questions.find(item => item.id === application.lastQuestionId) ?? application?.questions[0];
  // MCP 저장 링크는 문항이 없어도 같은 지원 건의 회사 정보에서 열 수 있다.
  const openInterviewInsight = kind === 'write' && !templateRoute && !explicitQuestion &&
    query.get('panel') === 'insight' && application?.questions.length === 0;
  useEffect(() => {
    if (openInterviewInsight) navigate('/interviews/' + id + '?panel=insight', {replace:true});
  }, [openInterviewInsight, id, navigate]);
  const serverQuestionId = templateRoute ? question?.serverId : question?.id;
  const postingEntry = kind === 'posting' && !aid;
  const admin = ['/admin', '/admin/ai-usage', '/admin/members', improvementPath].includes(path);
  // 운영자 화면을 나간 뒤 도착한 읽음 응답도 같은 계정의 메뉴와 화면에 반영한다.
  const [adminDenied, setAdminDenied] = useState(false);
  useEffect(() => {
    if (!adminDenied) return;
    // 403 이후 재부여된 권한은 갱신 전후의 역할이 모두 ADMIN일 수 있다.
    return auth.subscribe(account => {
      if (account?.accountId === user.accountId && account.role === 'ADMIN') setAdminDenied(false);
    }, {includeRefresh:true});
  }, [adminDenied, user.accountId]);
  const canAdmin = user.role === 'ADMIN' && !adminDenied;
  const careerPage = admin || postingEntry || !kind || ['applications', 'schedule', 'interviews', 'experiences', 'community', 'friends'].includes(kind);
  const careerSection = postingEntry ? '/applications' : '/' + (kind || 'applications');
  useEffect(() => {
    document.title = 'JaNovel · ' + (templateRoute ? '내 공통 자소서'
      : kind === 'community' && aid === 'write' ? '글쓰기' : pageTitles[kind] || '지원 기록');
  }, [kind, aid, templateRoute]);

  useEffect(() => {
    if (kind !== 'interviews' || qid !== 'practice') setPracticeSession(null);
  }, [kind, aid, qid]);

  useEffect(() => {
    if (kind !== 'write' || !application || templateRoute) return;
    setPreferences(previous => {
      const recent = previous.recentApplications ?? [];
      if (recent[0] === id) return previous;
      return {...previous, recentApplications: [id, ...recent.filter(item => item !== id)].slice(0, 2)};
    });
  }, [kind, id, Boolean(application), templateRoute]);

  useEffect(() => {
    if (!legacySocialRoute && !postingRoute && !legacyExperienceRoute) return;
    if (originalPath === '/inbox') setInboxOpen(true);
    navigate(pageRoute, {replace:true});
  }, [legacySocialRoute, legacyExperienceRoute, postingRoute, originalPath, pageRoute, navigate]);

  const openEssayTemplate = () => {
    setTemplateReturnPath(readRoute());
    navigate('/essay-template');
  };
  const changeApplication = (id, change, options) => detail.saveFor(id).basics(change, options);
  const changeStatus = (applicationId, statusId, version) => detail.saveFor(applicationId).status(statusId, version);
  const reloadTemplate = async () => {
    const result = await templateQuery.refetch({throwOnError: true});
    return result.data;
  };
  async function saveQuestion(questionId, input, version) {
    const api = templateRoute ? templateApi : applicationsApi(serverRequest());
    const adding = questionId == null;
    const result = templateRoute
      ? await (adding ? api.add(input, version) : api.update(questionId, input, version))
      : await (adding ? api.addQuestion(id, input, version) : api.updateQuestion(id, questionId, input, version));
    const key = templateRoute ? templateKey : applicationKey(id);
    const versionField = templateRoute ? 'version' : 'questionSetVersion';
    await queryClient.cancelQueries({queryKey:key});
    queryClient.setQueryData(key, current => {
      if (!current || current[versionField] > result.version) return current;
      const saved = result.body;
      const questions = adding && !current.questions.some(item => item.id === saved.id)
        ? [...current.questions, saved]
        : current.questions.map(item => item.id === saved.id ? {...item, ...saved} : item);
      return {...current, [versionField]:result.version, questions};
    });
    if (!templateRoute) void queryClient.invalidateQueries({queryKey:applicationsKey});
    return result.body.id;
  }
  const updateInterview = (id, action) => { if (id === baseApplication?.id) preparation.change(action); };
  const interviewRecord = application && kind === 'interviews' && (qid || query.get('record')) && interviewFor(application).records.find(item => item.id === (qid || query.get('record')));
  const practice = kind === 'interviews' && qid === 'practice' && application && !preparation.query.isPending && !pageQuery(preparation.query).isError;
  const materialMode = query.get('mode') === 'materials';
  const matchingSession = practiceSession && practiceSession.applicationId === aid &&
    practiceSession.mode === (materialMode ? 'materials' : 'expected') && (practiceSession.roundId ?? null) === query.get('round')
    ? practiceSession : null;
  const expiredPractice = practice && materialMode && !matchingSession;
  let content;
  if (practice && !expiredPractice) {
    content = <InterviewPractice key={aid + '/' + search} application={application} query={query}
      session={matchingSession} navigate={navigate} onChange={action => updateInterview(baseApplication.id, action)}
      beforeRecord={preparation.flush} saveRecord={async record => {preparation.change(current => appendPracticeRecord(current,record)); await preparation.flush();}}/>;
  } else if (admin) {
    content = canAdmin ? <Admin path={path} query={query} navigate={navigate} setDenied={setAdminDenied}/> : <Empty title="접근 권한이 없어요."
      action={<a className="button" href="/applications">지원 현황</a>}/>;
  } else if (careerPage) {
    content = <>
      {careerSection === '/experiences' ? <Experiences experiences={experiences} inbox={experienceInbox}
        importedCount={importedCount} onDismiss={() => setImportedCount(0)} hasApplications={listing.applications.length>0} importing={importing} organizing={organizing} navigate={navigate}/> : careerSection === '/applications' ? <Applications profile={user} register={detail.register} postingEntry={postingEntry} setBoardPreferences={setPreferences} dashboard={dashboard} setDashboard={setDashboard} onRemove={(id, version) => detail.saveFor(id).remove(version, preparation.discard)} view={scheduleView} navigate={navigate} onApplicationChange={changeApplication} schedules={schedules}
        applicationChains={applicationChains} statuses={listing.statuses} statusEditor={listing.statusEditor} onStatusChange={changeStatus} reloadApplication={detail.reload}/> : careerSection === '/schedule' ?
        <Schedule key={search} view={scheduleView} setPreferences={setPreferences} initialDate={query.get('date')} navigate={navigate}
          onApplicationChange={changeApplication} schedules={schedules} reloadApplication={detail.reload}/> : careerSection === '/community' ?
        <Community query={query} writing={aid === 'write'} navigate={navigate}/> :
        kind === 'friends' ?
        <Social key={pageRoute} query={query} preview={socialPreview} setPreview={setSocialPreview}/> :
        application ? <InterviewDetail key={baseApplication.id} application={application} navigate={navigate}
          onOpenSettings={() => setSettingsOpen('guide')}
          preparation={preparation} sync={preparation.editor ? {flush:preparation.flush, saved:preparation.editor.saved} : null}
          query={expiredPractice ? new URLSearchParams({...Object.fromEntries(query),tab:'practice',expired:''}) : query}
          record={interviewRecord} onChange={action => updateInterview(baseApplication.id, action)}
          onPracticeStart={async session => {
            await preparation.flush();
            setPracticeSession({...session, applicationId: aid});
            const params = new URLSearchParams();
            if (session.mode === 'materials') params.set('mode','materials');
            if (session.roundId != null) params.set('round',session.roundId);
            navigate('/interviews/' + aid + '/practice' + (params.size ? '?' + params : ''));
          }}/> :
        <Interviews view={scheduleView} navigate={navigate} query={query}
          schedules={schedules} onInterviewChange={updateInterview}/>}
    </>;
  } else if (application && explicitQuestion && !question) {
    content = <Empty title="문항을 찾을 수 없어요" action={<div className="form-actions">
      {application.questions.map(item => <a key={item.id} className="button"
        href={'/write/' + application.id + '/' + item.id}>{item.prompt}</a>)}
      {!application.questions.length && <a className="button" href={templateRoute ? '/essay-template' : '/application/' + id}>문항 관리</a>}
    </div>}>삭제된 문항이거나 잘못된 주소예요.</Empty>;
  } else if (templateRoute && (templateQuery.isPending || templateQuery.isError || !question)) {
    content = <main className="page essay-template-page">
      <BackLink className="page-back" to={templateReturnPath || '/applications'}>
        {templateReturnPath ? '이전 자소서' : '지원 현황'}
      </BackLink>
      <header className="template-intro">
        <h1>내 공통 자소서</h1>
        <p>자주 쓰는 문항과 답변을 저장해 두면 새 공고에서 불러올 수 있어요.</p>
      </header>
      <ServerState query={templateQuery} onRetry={templateQuery.refetch}>
        {templateView && <EssayTemplateQuestions view={templateView} api={templateApi} reload={reloadTemplate}/>}
      </ServerState>
    </main>;
  } else if (application && !openInterviewInsight) {
    if (kind === 'application' || (!question && (kind === 'write' || kind === 'merge'))) {
      content = <Detail schedules={schedules} key={id} application={application} query={query} navigate={navigate}
        save={detail.save} reloadApplication={detail.reload} imageLink={detail.imageLink}
        savePosting={detail.savePosting} reloadPosting={detail.reloadPosting}/>;
    } else if (question && (kind === 'write' || kind === 'essay-template')) {
      content = <Editor key={application.id} questionKey={question.id + '/' + search} application={application} question={question} query={query}
        serverQuestionId={serverQuestionId}
        navigate={navigate} sessions={writingSessions} onOpenVersion={rememberVersion} onOpenEssayTemplate={openEssayTemplate} preferences={preferences}
        essayTemplate={templateRoute} templateReturnPath={templateReturnPath}
        user={user} onOpenSettings={section => setSettingsOpen(section === 'guide' ? 'guide' : true)} settingsOpen={!!settingsOpen}
        questionSetVersion={templateRoute ? templateView.version : application.questionSetVersion}
        onSaveQuestion={saveQuestion} onReloadQuestions={templateRoute ? reloadTemplate : () => detail.reloadPosting(id)}
        onPreferences={change => setPreferences(previous => ({...previous, ...change}))}/>;
    } else if (question && kind === 'merge') {
      content = <Merge key={aid + '/' + question.id + search} application={application} question={question} query={query}
        serverQuestionId={serverQuestionId}
        accountId={user.accountId} sessions={writingSessions} navigate={navigate}/>;
    }
  }

  const needsSchedule = postingEntry || ['applications', 'schedule', 'interviews', 'application'].includes(kind) || !kind;
  const posting = kind === 'application' || careerSection === '/applications';
  if (detailRoute && id == null) {
    content = <Empty title="지원 기록을 찾을 수 없어요" action={<a className="button" href="/applications">지원 현황</a>}/>;
  } else if (detailRoute && posting) {
    content = <ServerState key={id} query={detail.query} onRetry={detail.query.refetch} refreshLabel="공고 상세">{content}</ServerState>;
  } else if (detailRoute && (detail.query.isPending || pageQuery(detail.query).isError)) {
    content = <ServerState query={detail.query} onRetry={detail.query.refetch}/>;
  } else if (interviewRoute && (preparation.query.isPending || pageQuery(preparation.query).isError)) {
    content = <ServerState query={preparation.query} onRetry={preparation.query.refetch}/>;
  }
  if (needsSchedule) content = <ServerState query={pageQuery(schedules.query)} onRetry={posting ? schedules.query.refetch : schedules.reload} refreshLabel={posting && "일정"}>{content}</ServerState>;
  if (needsSchedule || detailRoute) content = <ServerState query={pageQuery(listing.query)} onRetry={listing.reload} refreshLabel={posting && "지원 목록"}>{content}</ServerState>;
  // 메뉴를 계속 쓸 수 있도록 전환 중인 본문만 로딩 표시로 교체한다.
  content = <Suspense fallback={<LoadingScreen/>}>{content || <Empty title="페이지를 찾을 수 없어요"
    action={<button className="button" onClick={() => navigate('/applications')}>지원 현황</button>}/>}</Suspense>;
  const workspacePage = (careerPage && !(practice && !expiredPractice)) ||
    ['application', 'posting'].includes(kind) || (kind === 'essay-template' && !question) ||
    (['write', 'merge'].includes(kind) && application && !question);
  if (workspacePage) {
    const section = careerPage ? careerSection : kind === 'essay-template' ? '/essay-template' : '/applications';
    content = <CareerLayout section={section} view={scheduleView} user={user} canAdmin={canAdmin}
      route={pageRoute} pageHasMain={!careerPage} onToggleSidebar={() => setPreferences(previous => ({
        ...previous, sidebarCollapsed: !previous.sidebarCollapsed,
      }))}
      inboxOpen={inboxOpen} onOpenInbox={() => setInboxOpen(true)} onOpenSettings={() => setSettingsOpen(true)}
      unreadCount={socialPreview.inbox.filter(item => !item.read).length}>
      {content}
    </CareerLayout>;
  }
  const problem = detail.problem;
  const statusUnavailable = problem?.error.code === 'STATUS_NOT_FOUND';
  const shouldReload = problem?.error.status === 409 || statusUnavailable;
  return <>
    {failedRefreshes.length > 0 && <div className="storage-banner" role="alert">최신 정보를 불러오지 못했어요.
      <button onClick={() => failedRefreshes.forEach(q => q === listing.query ? listing.reload() : q.refetch())}>다시 시도</button></div>}
    {preparation.editor && !detail.query.isError && !preparation.query.isError && preparation.error &&
      preparation.error.code !== 'INTERVIEW_TOO_LARGE' && (preparation.error.status === 409 ?
      <InterviewConflict key={id} preparation={preparation}/> : preparation.error.code === 'INVALID_INTERVIEW_ROUND' ?
      <InterviewRoundRecovery key={id} application={application} preparation={preparation} schedules={schedules} navigate={navigate}/> :
      <div className="storage-banner" role="alert">{['ANSWER_FLOW_UNSUPPORTED','INTERVIEW_ROUND_UNSUPPORTED'].includes(preparation.error.code) ? preparation.error.message : serverErrorMessage(preparation.error)}
        <button onClick={() => preparation.flush().catch(()=>{})}>다시 시도</button></div>)}
    {schedules.error && <div className="storage-banner" role="alert">{schedules.errorMessage}
      <button onClick={schedules.reload}>다시 불러오기</button></div>}
    {problem && problem.kind !== 'remove' && <div className="storage-banner" role="alert">
      {problem.error.status === 409 ? '다른 곳에서 바뀌었어요' : serverErrorMessage(problem.error)}
      <button onClick={() => {
        if (shouldReload) {
          void detail.reload(problem.id);
          if (statusUnavailable) void listing.reload();
        } else void problem.attempt().catch(() => {});
      }}>{shouldReload ? '다시 불러오기' : '다시 시도'}</button>
    </div>}
    {content}
    {settingsOpen && <SettingsDialog user={user} initialSection={settingsOpen === 'guide' ? 'guide' : 'account'} onClose={() => setSettingsOpen(false)}/>}
    {!settingsOpen && introOpen && introPage && !importing && !organizing && <Suspense fallback={null}><ContextImport existing={experiences.query.data} importItems={experiences.importItems}
      onClose={closeIntro} onSaved={({created}) => {closeIntro(); setImportedCount(created); navigate('/experiences');}}/></Suspense>}
    {inboxOpen && <Suspense fallback={null}>
      <Inbox preview={socialPreview} setPreview={setSocialPreview} onClose={() => setInboxOpen(false)}/>
    </Suspense>}
  </>;
}

function AppWorkspace({user, route, navigate}) {
  const [queryClient] = useState(createQueryClient);
  useEffect(() => () => queryClient.clear(), [queryClient]);

  return <QueryClientProvider client={queryClient}>
    <ImprovementProvider><App user={user} route={route} navigate={navigate}/></ImprovementProvider>
  </QueryClientProvider>;
}

function Root() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [route, navigate] = useRoute();
  const [path, search] = route.split('?');
  const authPage = authPaths.includes(path);
  const connecting = path === '/connect' || path === '/device';
  const query = new URLSearchParams(authPage ? search : '');

  useEffect(() => {
    if (!user || !authPage) return;
    if (authPaths.includes(location.pathname)) navigate('/applications', {replace:true});
  }, [user, authPage, navigate]);

  useEffect(() => {
    let active = true;
    let timer;
    const startedAt = performance.now();
    function finishLoading() {
      // index.html이 먼저 보인 시간도 센다. 첫 응답이 화면 표시보다 빠르면 타이머가 끝날 때 다시 확인한다.
      const firstPaint = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? startedAt;
      const remaining = Math.ceil(firstPaint + 300 - performance.now());
      if (attempt || remaining <= 0 || (!current && location.pathname === '/')) setLoading(false);
      else timer = setTimeout(finishLoading, remaining);
    }

    let current = auth.user();
    const unsubscribe = auth.subscribe((next, reason) => {
      if (reason === 'expired' && current) navigate('/login?expired=1', {replace:true});
      else if (reason === 'logout' || current && next && current.accountId !== next.accountId) navigate('/applications', {replace:true});
      current = next;
      setUser(next);
    });
    forgetLegacyStorage();
    auth.refresh().then(account => {
      if (!active) return;
      if (account) {
        const target = auth.takeReturnPath(readRoute());
        if (target) navigate(target, {replace:true});
      }
      setUser(account);
    }).catch(error => {
      if (active) setError(error);
    }).finally(() => {
      if (active) finishLoading();
    });
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [attempt, navigate]);

  const view = rootView({loading, user, error, path});
  useEffect(() => {
    if (view === 'landing' || view === 'login') {
      document.title = 'JaNovel · ' + (view === 'landing' ? '경험부터 자소서까지' : path === '/signup' ? '회원가입' : '로그인');
      window.scrollTo(0,0);
    }
  }, [view, path]);
  useEffect(() => {
    if (view === 'login' && connecting) {
      navigate(auth.loginForConnection(route), {replace:true});
    }
  }, [view, connecting, route, navigate]);
  if (view === 'loading' || (view === 'app' && authPage) || (view === 'login' && connecting)) {
    return <LoadingScreen initial={loading && !attempt} folded={path==='/'}/>;
  }
  if (view === 'landing') return <Landing/>;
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
    const target = authPage ? query.get('return') ?? auth.connectionReturnPath() : route;
    return <Auth key={route} signup={path === '/signup'} query={query} offline={Boolean(error)} returnPath={target} navigate={navigate}/>;
  }
  if (connecting) {
    const Approval = path === '/device' ? DeviceApprove : McpConnect;
    return <Suspense fallback={<LoadingScreen/>}>
      <Approval key={user.accountId + route} route={route} user={user}/>
    </Suspense>;
  }
  return <AppWorkspace key={user.accountId} user={user} route={route} navigate={navigate}/>;
}

const root = createRoot(document.getElementById('root'));
const start = () => root.render(<ErrorBoundary><Root/></ErrorBoundary>);

// 배포 빌드는 첫 화면과 앱의 스타일을 한 파일로 받는다.
// Chrome은 HTTP 500 응답에도 규칙이 없는 CSSStyleSheet를 만들 수 있다.
const stylesheet = import.meta.env.PROD && document.querySelector('link[rel="stylesheet"][href^="/assets/"]');
if (stylesheet && !stylesheet.sheet?.cssRules.length) {
  window.addEventListener('load', () => {
    if (stylesheet.sheet?.cssRules.length) return start();
    stylesheet.onload = start;
    stylesheet.onerror = () => root.render(<main>
      <p role="alert">화면을 불러오지 못했어요.</p>
      <button type="button" onClick={() => location.reload()}>다시 시도</button>
    </main>);
    stylesheet.href += '?retry=1';
  }, {once:true});
} else {
  start();
}
