import React, {useEffect, useState} from 'react';
import {BriefcaseBusiness, CalendarDays, Check, ChevronRight, ExternalLink, FileCheck, FilePenLine, FileText, Inbox, Lightbulb, MessagesSquare, Pause, Play, RotateCcw, ShieldCheck} from 'lucide-react';
import {DeviceSwitch} from './ConnectionSetup.jsx';
import {workScopes} from '../mcp-api.js';
import {canRequest, installUrl, tasks} from '../mcp-guide.js';
import openai from '../assets/openai.svg';
import claude from '../assets/claude-color.svg';

export const providers = {
  Claude:{icon:claude, domain:'claude.ai'},
  ChatGPT:{icon:openai, domain:'chatgpt.com'},
};

const benefits = {
  'postings.add':[BriefcaseBusiness,'공고 링크로 마감일과 문항을 등록해요.'],
  'insights.write':[Lightbulb,'회사·직무 조사 결과를 공고에 저장해요.'],
  'experiences.import':[Inbox,'대화에서 자소서에 쓸 경험을 골라요.'],
  'writing.manage':[FilePenLine,'글을 고쳐 새 버전과 스냅샷을 남겨요.'],
  'submissions.read':[FileText,'제출한 자소서를 문항별로 읽어요.'],
  'submissions.change':[FileCheck,'실제로 낸 글에 맞춰 제출본을 고쳐요.'],
  'schedule.add':[CalendarDays,'빈 시간을 확인하고 면접 일정을 잡아요.'],
  'interview.questions':[MessagesSquare,'예상 질문을 추가하고 답변을 다듬어요.'],
};

export function ConnectionBenefits() {
  return <>
    <blockquote>“자소서 제출본을 보고 JaNovel에 예상 면접 질문 10개를 추가해 줘.”</blockquote>
    <ul className="connection-benefits">
      {Object.entries(benefits).map(([scope,[Icon,description]])=>
        <li key={scope}>
          <Icon size={19} aria-hidden="true"/>
          <div><strong>{workScopes[scope][0]}</strong>{description}</div>
        </li>)}
    </ul>
    <div className="permission-note">
      <ShieldCheck size={17} aria-hidden="true"/>
      <span>AI마다 허용한 작업만 쓸 수 있어요. 권한은 다시 연결할 때 추가하세요.</span>
    </div>
  </>;
}

export function ProviderChoices({address, onChoose, preview, loading, desktop, onDevice, names=Object.keys(providers)}) {
  return <>
    <DeviceSwitch desktop={desktop} onDevice={onDevice}/>
    <div className="provider-list">{names.map(name => {
    const info = providers[name];
    const url = !preview && !desktop && installUrl(name,address);
    const note = desktop ? name+' 앱에서 직접 추가하는 방법을 봐요' : name==='Claude' ? '이름과 주소가 입력된 추가 화면을 열어요' : '주소를 복사하고 플러그인 설정을 열어요';
    const content = <>
      <img src={info.icon} alt=""/>
      <span>{name} {(url || preview) && !desktop ? '연결하기' : '연결 안내'}
        <small>{loading?'주소 확인 중…':url || preview || desktop ? note : '연결 방법 보기'}</small>
      </span>
      {url ? <ExternalLink size={16}/> : <ChevronRight size={17}/>}
    </>;
    return url ? <a className="provider" key={name} href={url} target="_blank" rel="noopener noreferrer"
      onClick={()=>onChoose(name)}>{content}</a>
      : <button className="provider" key={name} disabled={loading} onClick={()=>onChoose(name)}>{content}</button>;
  })}</div></>;
}

export function GuideIntro({heading, children}) {
  return <>
    <div className="kicker">내 AI 연결</div>
    <h1 tabIndex={-1} ref={heading}>어떤 AI를 쓰고 있나요?</h1>
    <p>공고 등록부터 자소서 작성, 면접 준비까지 대화로 부탁하세요. 허용할 작업은 직접 고를 수 있어요.</p>
    {children}
  </>;
}

export function TaskExamples({task, prompt=task.prompt, onChange, children, scopes, disabled}) {
  const foldPrompt = task.scope === 'experiences.import';
  const [expanded,setExpanded] = useState(false);
  return <>
    <div className="task-options" role="group" aria-label="요청할 작업">
      {tasks.filter(item=>!scopes || canRequest(scopes,item.scope)).map(item=>
        <button key={item.scope} disabled={disabled} aria-pressed={item===task} onClick={()=>onChange(item)}>{item.label}</button>)}
    </div>
    <div className="request" key={task.scope}>
      <p className={foldPrompt && !expanded ? 'folded' : undefined}>{prompt}</p>
      {foldPrompt ? <div className="request-tools">
        <button className="toggle-prompt" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          {expanded?'접기':'전체 보기'}
        </button>
        {children}
      </div> : children}
    </div>
  </>;
}

function Story({task}) {
  const [Icon] = benefits[task.scope];
  return <div className="paper" key={task.scope}>
    <div className="paper-head"><Icon/>{task.label}<small>예시</small></div>
    <p className="bubble">{task.example}</p>
    <div className="paper-destination"><Check size={16}/>{task.title}</div>
  </div>;
}

export function Tutorial({stage, name, children, task}) {
  const [frame,setFrame]=useState(0);
  const [paused,setPaused]=useState(()=>globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true);
  const animated=stage==='choose';
  const steps=tasks.map(item=>[item.label,item.description]);
  const end=frame===steps.length-1;
  useEffect(()=>{
    if (!animated || paused || end) return;
    const timer=setTimeout(()=>setFrame(frame+1),3500);
    return ()=>clearTimeout(timer);
  },[animated,paused,frame,end]);
  function selectFrame(i) {setFrame(i);setPaused(true);}
  const sample = stage==='request' ? task : tasks[frame];
  const consent = stage==='consent';
  return <div className="box intro">
    <aside className="story" aria-label="내 AI 활용 예시">
      <div className="story-label">내 AI로 취업 준비하기</div>
      <div className="stack">
        {consent ?
          <div className="paper permission-art">
            <div className="bridge"><span><img src={providers[name].icon} alt={name}/></span>
              <i/><ShieldCheck size={24}/><i/><span>J.</span></div>
            <div className="picked"><ShieldCheck/>내가 허용한 작업만<Check/></div>
          </div> : <Story task={sample}/>}
      </div>
      <div className="story-caption">
        <h2>{consent?'권한을 확인하세요':sample.destination}</h2>
        <p>{consent?'설정에서 언제든 연결을 끊을 수 있어요.':sample.description}</p>
      </div>
      {animated && <div className="movie-controls">
        {steps.map(([label],i)=><button key={label} aria-label={label} aria-pressed={i===frame} onClick={()=>selectFrame(i)}><i/></button>)}
        <button className="play" aria-label={end?'처음부터 재생':paused?'재생':'일시정지'}
          onClick={()=>{if (end) setFrame(0); setPaused(end?false:!paused);}}>
          {end?<RotateCcw size={15}/>:paused?<Play size={14}/>:<Pause size={14}/>}
        </button>
      </div>}
    </aside>
    <section className="instructions">{children}</section>
  </div>;
}
