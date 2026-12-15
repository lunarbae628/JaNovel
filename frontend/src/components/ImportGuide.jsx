import {useQuery} from '@tanstack/react-query';
import {apiOrigin} from '../auth.js';
import {connectionsKey, mcpApi} from '../mcp-api.js';
import React, {useEffect, useRef, useState} from 'react';
import {ArrowDownToLine, ArrowLeft, ArrowRight, Bot, Check, ChevronRight, ClipboardPaste, Copy, ExternalLink, Inbox, Pause, Play, Plus, Send} from 'lucide-react';
import {importGuideSteps} from '../experience-import.js';
import {copyText, IconButton, Notice} from './UI.jsx';
import {GuideIntro, ProviderChoices, providers, SetupSteps, TaskExamples, Tutorial} from './ImportTutorial.jsx';
import {ScopeGuide} from './ScopeGuide.jsx';
import {installUrl, mcpAddress, requestPrompt, tasks} from '../mcp-guide.js';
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

export function ConnectionGuide({onPaste, onClose, inbox, onReview, connections=[], loading}) {
  const [name,setName] = useState('');
  const [stage,go] = useState('choose');
  const [selected,setSelected] = useState(tasks[0]);
  const [clientId,setClientId] = useState(null);
  const connected = clientId ? connections.find(row=>row.clientId===clientId)
    : name && connections.find(row=>row.name===name);
  const task = connected && !connected.scopes.includes(selected.scope)
    ? tasks.find(item=>connected.scopes.includes(item.scope)) || selected : selected;
  const prompt = requestPrompt(task,connected?.scopeSets);
  const [status,setStatus] = useState('');
  const [copyState,setCopyState] = useState('');
  const address = useServerAddress();
  const heading = useRef(null);
  const url = installUrl(name,address);
  const pending = inbox?.query.data?.length;
  const linked = connections.map(row=>({...row, allowed:tasks.filter(item=>row.scopes.includes(item.scope))}))
    .filter(row=>row.allowed.length);
  let scene = stage;
  if (stage==='choose') {
    if (pending) scene = 'received';
    else if (loading) scene = 'checking';
    else if (linked.length) scene = 'linked';
  }
  useEffect(() => {
    heading.current?.focus({preventScroll:true});
    heading.current?.closest('.modal')?.scrollTo(0,0);
  },[scene]);
  function start(provider) {
    setClientId(null);
    setSelected(tasks[0]);
    setStatus('');
    setName(provider);
    setCopyState('');
    if (provider==='ChatGPT' && address) {
      copyText(address).then(()=>setCopyState('copied'),()=>setCopyState('failed'));
    }
    go('connect');
  }
  function requestWith(row,first) {
    setClientId(row.clientId);
    setName('');
    setSelected(first);
    setStatus('');
    go('request');
  }
  async function check() {
    setStatus('');
    const result = await inbox.query.refetch();
    if (result.isError) setStatus('받은 경험을 확인하지 못했어요. 다시 시도해 주세요.');
    else if (result.data.length) onReview(result.data);
    else setStatus('아직 도착한 경험이 없어요. AI 대화에서 전송을 마친 뒤 다시 확인하세요.');
  }
  const back = target => <button className="back" onClick={() => go(target)}><ArrowLeft size={15}/>이전</button>;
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
  if (clientId && !connected) {
    setClientId(null);
    go('choose');
  }
  const choices = <ProviderChoices address={address} loading={address===undefined} onChoose={start}/>;
  if (scene==='checking') return <div className="instructions linked-chooser">
    <h1 ref={heading} tabIndex={-1}>내 AI 연결</h1>
    <div className="checking" role="status">연결한 AI 확인 중…</div>
    {alternatives}
  </div>;
  if (scene==='add') return <div className="instructions linked-chooser">
    {back('choose')}
    <h1 ref={heading} tabIndex={-1}>다른 AI 연결하기</h1>
    {choices}
  </div>;
  if (scene==='linked') return <div className="instructions linked-chooser">
    <h1 ref={heading} tabIndex={-1}>어떤 AI에 부탁할까요?</h1>
    <div className="provider-list" role="group" aria-label="연결한 AI">
      {linked.map(row=>{
        const icon = providers[row.name]?.icon;
        const labels = row.allowed.map(item=>item.label).join(' · ');
        return <button key={row.clientId} className="provider" aria-label={row.name+'로 '+labels}
          onClick={()=>requestWith(row,row.allowed[0])}>
          {icon ? <img src={icon} alt=""/> : <Bot size={24}/>}
          <span>{row.name}<small>{labels}</small></span>
          <ChevronRight size={18}/>
        </button>;
      })}
    </div>
    <button className="add-provider" onClick={()=>go('add')}><Plus size={16}/>다른 AI 연결하기</button>
    {alternatives}
  </div>;
  const request = stage==='request' && <>
    {back(name?'connect':'choose')}
    <h1 tabIndex={-1} ref={heading}>{connected?.name || name || '내 AI'}에 보낼 {clientId ? '요청' : '첫 요청'}</h1>
    <p>{connected?'아래 요청을 복사해 ':'허용한 작업을 골라 '}{experience?'경험을 이야기한 대화에':task.scope==='postings.add'?'공고 링크와 함께':'AI 대화에'} 보내세요.</p>
    <TaskExamples task={task} prompt={prompt} scopes={connected?.scopes} foldPrompt={clientId && experience}
      onChange={item=>{setSelected(item);setStatus('');}}>
      <CopyButton text={prompt} label="요청 문구 복사"/>
    </TaskExamples>
    {connected && <ScopeGuide name={connected.name} scopes={connected.scopes} scopeSets={connected.scopeSets}/>}
    {experience && inbox ? <>
      {pending ? <p role="status"><Check size={16}/> 경험이 도착했어요.</p> : status && <Notice>{status}</Notice>}
      {review}
    </> : <>
      <p>처리 결과는 JaNovel의 <b>{task.destination}</b>에서 확인하세요.</p>
      <button className="button primary" onClick={onClose}>{inbox?'닫기':'설정으로 돌아가기'}</button>
    </>}
  </>;
  if (clientId && request) return <div className="instructions linked-chooser">{request}</div>;
  return <Tutorial key={scene} stage={scene} name={name} address={address} task={task}>
    {(frame,selectFrame) => <>
      {stage==='choose' && (pending ? <>
        <h1 ref={heading} tabIndex={-1}>경험이 도착했어요</h1>
        <p>저장할 경험을 골라 자소서에 활용하세요.</p>
        {review}
        {alternatives}
      </> : <GuideIntro heading={heading}>
        {choices}
        {alternatives}
      </GuideIntro>)}
      {stage==='connect' && <>
        <div className="guide-tools">{back(linked.length?'add':'choose')}
          {url && <a href={url} target="_blank" rel="noopener noreferrer" onClick={()=>start(name)}>
            {name==='Claude'?'추가 화면 다시 열기':'주소 복사하고 다시 열기'}<ExternalLink size={14}/></a>}</div>
        <h1 tabIndex={-1} ref={heading}>{name}에 JaNovel 추가</h1>
        {!url ? <Notice>{address?'Claude는 기본 HTTPS 포트(443)에서만 연결할 수 있어요.':'연결에 필요한 공개 HTTPS 주소를 확인할 수 없어요.'}</Notice>
          : name==='Claude' ? <p>로그인 후 추가 화면이 보이지 않으면 다시 열어 주세요.</p>
          : copyState==='failed' ? <Notice type="error">자동 복사를 못 했어요. 아래 주소를 직접 복사해 주세요.</Notice>
          : <p aria-live="polite">{copyState==='copied' && '주소를 복사했어요. '}추가 메뉴가 안 보이면 요금제와 조직 권한을 확인하세요.</p>}
        <SetupSteps name={name} frame={frame} selectFrame={selectFrame}/>
        {url && <details className="manual-setup" open={name==='ChatGPT' && copyState==='failed'}>
          <summary>{name==='Claude'?'주소가 자동으로 입력되지 않았나요?':'서버 주소 직접 복사'}</summary>
          {name==='Claude' && <p>Customize → Connectors에서 Add를 누르고 사용자 지정 웹 커넥터를 추가하세요. 이름은 JaNovel로 적어 주세요.</p>}
          <div className="address">
            <input readOnly aria-label="MCP 서버 주소" value={address} onFocus={event => event.target.select()}/>
            <CopyButton text={address} label="서버 주소 복사"/>
          </div>
        </details>}
        <button className="button primary" onClick={() => go('request')}>첫 요청 준비하기<ArrowRight size={16}/></button>
        {paste}
      </>}
      {request}
    </>}
  </Tutorial>;
}
