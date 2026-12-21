import {useQuery} from '@tanstack/react-query';
import {apiOrigin} from '../auth.js';
import {connectionsKey, mcpApi} from '../mcp-api.js';
import React, {useEffect, useRef, useState} from 'react';
import {ArrowDownToLine, ArrowLeft, Bot, Check, CircleHelp, ClipboardPaste, Copy, Inbox, Pause, Play, Plus, Send} from 'lucide-react';
import {importGuideSteps} from '../experience-import.js';
import {copyText, IconButton, Notice} from './UI.jsx';
import {ConnectionBenefits, GuideIntro, ProviderChoices, providers, TaskExamples, Tutorial} from './ImportTutorial.jsx';
import ConnectionSetup from './ConnectionSetup.jsx';
import {ScopeGuide} from './ScopeGuide.jsx';
import {canRequest, mcpAddress, requestPrompt, tasks} from '../mcp-guide.js';
import '../pages/context.css';
import './import-tutorial.css';

export default function ImportGuide() {
  const [paused, setPaused] = useState(false);
  const scenes = [
    ['JaNovel','축제 부스 경험을 정리해 줘',Copy],
    ['쓰던 AI','축제 부스 경험을 정리해 줘',Send],
    ['쓰던 AI','대기 시간 20분 → 5분',Copy],
    ['내 경험','대기 시간 20분 → 5분',Check],
  ];
  return <div className={'import-guide' + (paused ? ' paused' : '')}>
    <ol>{scenes.map(([name,text,Icon],index) => <li key={name + index} style={{'--scene':index}}>
      <div className="guide-art" aria-hidden="true"><div className="guide-window">
        <div className="guide-window-bar"><i/><i/><i/><b>{name}</b></div>
        <div className="guide-fragment"><span>{text}</span><Icon size={17}/></div>
        {index===1 && <small>대기 시간 20분 → 5분</small>}
        {index===3 && <small><ArrowDownToLine size={12}/>경험 · 축제 부스 운영</small>}
      </div></div>
      <span className="guide-caption"><b>{index+1}/4</b>{importGuideSteps[index]}</span>
    </li>)}</ol>
    <IconButton className="guide-control" label={paused ? '안내 재생' : '안내 일시정지'} onClick={() => setPaused(!paused)}>
      {paused ? <Play size={15}/> : <Pause size={15}/>}
    </IconButton>
  </div>;
}

function CopyButton({text, label}) {
  const [copied,setCopied] = useState(false);
  const [error,setError] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {await copyText(text); setCopied(true); setError(false);}
    catch {setError(true);}
  }
  return <>
    <button type="button" className="copy-btn" onClick={copy} aria-live="polite">
      {copied ? <Check/> : <Copy/>}{copied ? '복사했어요' : label}
    </button>
    {error && <Notice type="error">직접 선택해 복사하세요.</Notice>}
  </>;
}

function useServerAddress() {
  const [address,setAddress] = useState();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(apiOrigin + '/.well-known/oauth-protected-resource/mcp', {
          signal:AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        const url = response.ok && mcpAddress((await response.json()).resource);
        if (!controller.signal.aborted) setAddress(url || null);
      } catch {
        if (!controller.signal.aborted) setAddress(null);
      }
    }
    load();
    return () => controller.abort();
  }, []);
  return address;
}

export function LiveConnectionGuide(props) {
  const [api] = useState(() => mcpApi());
  const connections = useQuery({queryKey:connectionsKey, queryFn:({signal})=>api.fetchConnections(signal),
    refetchOnWindowFocus:'always'});
  return <ConnectionGuide {...props} connections={connections.data} loading={connections.isPending}/>;
}

export function ConnectionGuide({onPaste, onClose, inbox, onReview, connections=[], loading, setupFirst=false}) {
  const [name,setName] = useState('');
  const [stage,go] = useState('choose');
  const [requestBack,setRequestBack] = useState('choose');
  const [selected,setSelected] = useState(tasks[0]);
  const [clientId,setClientId] = useState(null);
  // 앱 이름은 표시용으로만 묶고, 권한은 선택한 클라이언트 단위로 유지한다.
  const byApp = new Map();
  for (const row of connections) {
    const allowed = tasks.filter(item=>canRequest(row.scopes,item.scope));
    if (!allowed.length) continue;
    if (!byApp.has(row.name)) byApp.set(row.name,[]);
    byApp.get(row.name).push({...row,allowed});
  }
  const matches = byApp.get(name) || [];
  const connected = matches.find(row=>row.clientId===clientId);
  const task = connected && !connected.allowed.includes(selected) ? connected.allowed[0] : selected;
  const prompt = requestPrompt(task,connected?.scopeSets);
  const [status,setStatus] = useState('');
  const [copyState,setCopyState] = useState('');
  const address = useServerAddress();
  const heading = useRef(null);
  const [desktop,setDesktop] = useState(false);
  const copyId = useRef(0);
  const pending = inbox?.query.data?.length;
  const available = Object.keys(providers).filter(provider=>!byApp.has(provider));
  let scene = stage;
  if (stage==='choose' || (stage==='add' && !available.length)) {
    if (pending) scene = 'received';
    else if (loading) scene = 'checking';
    else if (byApp.size) scene = 'linked';
  }
  useEffect(() => {
    heading.current?.focus({preventScroll:true});
    heading.current?.closest('.modal')?.scrollTo(0,0);
  },[scene]);
  function resetCopy() {
    copyId.current++;
    setCopyState('');
  }
  async function copyAddress(automatic=false) {
    resetCopy();
    const id = copyId.current;
    try {
      await copyText(address);
      if (id===copyId.current) setCopyState('copied');
    } catch {
      if (id===copyId.current) setCopyState(automatic?'autoFailed':'failed');
    }
  }
  function changeDevice(value) {
    resetCopy();
    setDesktop(value);
  }
  function start(provider,web=!desktop) {
    setClientId(null);
    setSelected(tasks[0]);
    setStatus('');
    setName(provider);
    if (provider==='ChatGPT' && web && address) copyAddress(true);
    else resetCopy();
    go('connect');
  }
  function requestFrom(provider,origin) {
    const rows = byApp.get(provider) || [];
    setName(provider);
    setRequestBack(origin);
    setClientId(rows.length===1 ? rows[0].clientId : null);
    setSelected(tasks[0]);
    setStatus('');
    go(rows.length>1?'select':'request');
  }
  async function check() {
    setStatus('');
    const result = await inbox.query.refetch();
    if (result.isError) setStatus('받은 경험을 확인하지 못했어요. 다시 시도해 주세요.');
    else if (result.data.length) onReview(result.data);
    else setStatus('아직 도착한 경험이 없어요. AI 대화에서 전송을 마친 뒤 다시 확인하세요.');
  }
  const back = target => <button className="back" onClick={() => {setClientId(null);go(target);}}><ArrowLeft size={15}/>이전</button>;
  const review = <button className="button primary" disabled={inbox?.query.isFetching} onClick={() => pending ? onReview(inbox.query.data) : check()}>
    <Inbox size={16}/>{pending ? '받은 경험 '+pending+'개 보기' : inbox?.query.isFetching ? '확인 중…' : '받은 경험 확인'}
  </button>;
  const paste = onPaste && <button className="paste-link" onClick={onPaste}><ClipboardPaste size={16}/>연결 없이 답변 붙여넣기</button>;
  const alternatives = <div className="guide-alternatives">
    {paste}<button className="defer" onClick={onClose}>나중에</button>
  </div>;
  const experience = task.scope==='experiences.import';
  const refetch = inbox?.query.refetch;
  useEffect(()=>{
    if (!refetch || stage!=='request' || !experience || pending) return;
    const refresh = () => void refetch();
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[stage,experience,refetch,pending]);
  // 연결을 해제하면 권한이 없는 요청 예시가 그려지기 전에 선택 화면으로 돌아간다.
  if ((clientId && !connected) || (stage==='select' && !matches.length)) {
    setClientId(null);
    go('choose');
  }
  if (stage==='request' && !clientId && matches.length) {
    if (matches.length===1) setClientId(matches[0].clientId);
    else go('select');
  }
  const choices = <ProviderChoices names={available} desktop={desktop} onDevice={setDesktop} address={address} loading={address===undefined} onChoose={start}/>;
  if (scene==='checking') return <div className="instructions linked-chooser">
    <h1 ref={heading} tabIndex={-1}>내 AI 연결</h1>
    <div className="checking" role="status">연결한 AI 확인 중…</div>
    {alternatives}
  </div>;
  if (scene==='add') return <div className="instructions linked-chooser">
    {back('choose')}
    <h1 ref={heading} tabIndex={-1}>내 AI 연결</h1>
    {choices}
  </div>;
  if (scene==='help') return <div className="instructions linked-chooser connection-overview">
    <div className="overview-title">
      <h1 ref={heading} tabIndex={-1}>내 AI로 할 수 있는 일</h1>
      <IconButton label="이전" onClick={()=>go('choose')}><ArrowLeft size={20} aria-hidden="true"/></IconButton>
    </div>
    <ConnectionBenefits/>
  </div>;
  if (scene==='linked') {
    const apps = setupFirst ? Object.keys(providers) : [...byApp.keys()];
    const waiting = setupFirst && address===undefined;
    return <div className="instructions linked-chooser linked-providers">
      <h1 ref={heading} tabIndex={-1}>{setupFirst?'어떤 AI를 연결할까요?':'어떤 AI에 부탁할까요?'}</h1>
      <IconButton label="AI 연결 도움말" className="connection-help" onClick={()=>go('help')}>
        <CircleHelp size={19} aria-hidden="true"/>
      </IconButton>
      <div className="provider-list" role="group" aria-label={setupFirst?'연결할 AI':'연결한 AI'}>
        {apps.map(app=>{
          const icon = providers[app]?.icon;
          const rows = byApp.get(app);
          const label = setupFirst ? app+' 연결 안내' : rows.length>1 ? app+' 연결 선택'
            : app+'로 '+rows[0].allowed.map(item=>item.label).join(' · ');
          return <button key={app} className="linked-app" data-provider={app} aria-label={label} disabled={waiting}
            onClick={()=>setupFirst ? start(app,false) : requestFrom(app,'choose')}>
            {icon ? <img src={icon} alt=""/> : <Bot size={32} aria-hidden="true"/>}
            <span>{app}</span>
          </button>;
        })}
      </div>
      {waiting && <p role="status">서버 주소 확인 중…</p>}
      {!setupFirst && available.length>0 && <button className="add-provider" onClick={()=>go('add')}>
        <Plus size={16}/>{available.join(' · ')} 연결하기
      </button>}
      {onPaste && alternatives}
    </div>;
  }
  if (scene==='select') return <div className="instructions linked-chooser">
    {back(requestBack)}
    <h1 tabIndex={-1} ref={heading}>{name} 연결 선택</h1>
    <div className="provider-list" role="group" aria-label="연결 선택">
      {matches.map(row=><button key={row.clientId} className="provider" onClick={()=>{
        setClientId(row.clientId);
        setSelected(row.allowed[0]);
        setStatus('');
        go('request');
      }}>
        <span>{new Date(row.connectedAt).toLocaleString('ko-KR')} 연결
          <small>{row.allowed.map(item=>item.label).join(' · ')}</small>
        </span>
      </button>)}
    </div>
  </div>;
  const request = stage==='request' && <>
    {back(matches.length>1?'select':requestBack)}
    <h1 tabIndex={-1} ref={heading}>{connected?.name || name || '내 AI'}에 보낼 {clientId ? '요청' : '첫 요청'}</h1>
    <p>{connected?'아래 요청을 복사해 ':'허용한 작업을 골라 '}{task.scope==='postings.add'?'공고 링크와 함께':'AI 대화에'} 보내세요.</p>
    <TaskExamples task={task} prompt={prompt} scopes={connected?.scopes} foldPrompt={clientId && experience}
      onChange={item=>{setSelected(item);setStatus('');}}>
      <CopyButton text={prompt} label="요청 문구 복사"/>
    </TaskExamples>
    {connected && <ScopeGuide showMissing name={connected.name} scopes={connected.scopes} scopeSets={connected.scopeSets}/>}
    {experience && inbox ? <>
      {pending ? <p role="status"><Check size={16}/> 경험이 도착했어요.</p> : status && <Notice>{status}</Notice>}
      {review}
    </> : <>
      <p>처리 결과는 JaNovel의 <b>{task.destination}</b>에서 확인하세요.</p>
      <button className="button primary" onClick={onClose}>{inbox?'닫기':'설정으로 돌아가기'}</button>
    </>}
  </>;
  if (clientId && request) return <div className="instructions linked-chooser">{request}</div>;
  if (scene==='connect') return <ConnectionSetup name={name} provider={providers[name]} address={address}
    desktop={desktop} onDevice={changeDevice} onOpenWeb={()=>start(name,true)} heading={heading} back={back(!setupFirst && byApp.size?'add':'choose')}
    paste={paste} connected={matches.length>0} onFinish={()=>requestFrom(name,'connect')}
    copyState={copyState} onCopy={()=>copyAddress()}/>;
  return <Tutorial key={scene} stage={scene} name={name} task={task}>
      {stage==='choose' && (pending ? <>
        <h1 ref={heading} tabIndex={-1}>경험이 도착했어요</h1>
        <p>저장할 경험을 골라 자소서에 활용하세요.</p>
        {review}
        {alternatives}
      </> : <GuideIntro heading={heading}>
        {choices}
        {alternatives}
      </GuideIntro>)}
      {request}
  </Tutorial>;
}
