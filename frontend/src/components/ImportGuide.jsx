import React, {useEffect, useRef, useState} from 'react';
import {ArrowDownToLine, ArrowLeft, ArrowRight, Check, ClipboardPaste, Copy, ExternalLink, Inbox, Pause, Play, Send} from 'lucide-react';
import {importGuideSteps} from '../experience-import.js';
import {copyText, IconButton, Notice} from './UI.jsx';
import {GuideIntro, ProviderChoices, SetupSteps, TaskExamples, Tutorial} from './ImportTutorial.jsx';
import {installUrl, mcpAddress, tasks} from '../mcp-guide.js';
import '../pages/context.css';
import './import-tutorial.css';

export default function ImportGuide() {
  const [paused, setPaused] = useState(false);
  const scenes = [
    ['JaNovel','조회 개선 경험을 정리해 줘',Copy],
    ['쓰던 AI','조회 개선 경험을 정리해 줘',Send],
    ['쓰던 AI','응답 시간 820ms → 140ms',Copy],
    ['내 경험','응답 시간 820ms → 140ms',Check],
  ];
  return <div className={'import-guide' + (paused ? ' paused' : '')}>
    <ol>{scenes.map(([name,text,Icon],index) => <li key={name + index} style={{'--scene':index}}>
      <div className="guide-art" aria-hidden="true"><div className="guide-window">
        <div className="guide-window-bar"><i/><i/><i/><b>{name}</b></div>
        <div className="guide-fragment"><span>{text}</span><Icon size={17}/></div>
        {index===1 && <small>응답 시간 820ms → 140ms</small>}
        {index===3 && <small><ArrowDownToLine size={12}/>프로젝트 · 조회 개선</small>}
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
        const response = await fetch('/.well-known/oauth-protected-resource/mcp', {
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

export function ConnectionGuide({onPaste, onClose, inbox, onReview}) {
  const [name,setName] = useState('');
  const [stage,go] = useState('choose');
  const [task,setTask] = useState(() => inbox ? tasks.find(item=>item.scope==='experiences.import') : tasks[0]);
  const [status,setStatus] = useState('');
  const [copyState,setCopyState] = useState('');
  const address = useServerAddress();
  const heading = useRef(null);
  const url = installUrl(name,address);
  const pending = inbox?.query.data?.length;
  useEffect(() => {
    heading.current?.focus({preventScroll:true});
    heading.current?.closest('.modal')?.scrollTo(0,0);
  },[stage]);
  function start(provider) {
    setName(provider);
    setCopyState('');
    if (provider==='ChatGPT' && address) {
      copyText(address).then(()=>setCopyState('copied'),()=>setCopyState('failed'));
    }
    go('connect');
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
  const experience = task.scope==='experiences.import';
  return <Tutorial key={stage} stage={stage} name={name} address={address} task={task}>
    {(frame,selectFrame) => <>
      {stage==='choose' && <GuideIntro heading={heading}>
        {!!pending && review}
        <ProviderChoices address={address} loading={address===undefined} onChoose={start}/>
        <button className="paste-link" onClick={()=>{setName('');go('request');}}>이미 연결했어요 · 요청 예시 보기</button>
        {paste}
        <button className="defer" onClick={onClose}>나중에</button>
      </GuideIntro>}
      {stage==='connect' && <>
        <div className="guide-tools">{back('choose')}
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
        <button className="button primary" onClick={() => go('request')}>작업별 요청 예시 보기<ArrowRight size={16}/></button>
        {paste}
      </>}
      {stage==='request' && <>
        {back(name?'connect':'choose')}
        <h1 tabIndex={-1} ref={heading}>내 AI에 이렇게 부탁하세요</h1>
        <p>연결할 때 허용한 작업을 골라 {experience?'경험을 이야기한 대화에':task.scope==='postings.add'?'공고 링크와 함께':'AI 대화에'} 보내세요.</p>
        <TaskExamples task={task} onChange={setTask}>
          <CopyButton text={task.prompt} label="요청 문구 복사"/>
        </TaskExamples>
        {experience && inbox ? <>
          {status && !pending && <Notice>{status}</Notice>}
          {review}
          {paste}
        </> : <>
          <p>처리 결과는 JaNovel의 <b>{task.destination}</b>에서 확인하세요.</p>
          <button className="button primary" onClick={onClose}>{inbox?'닫기':'설정으로 돌아가기'}</button>
        </>}
      </>}
    </>}
  </Tutorial>;
}
