import React, {useRef, useState} from 'react';
import {useScene} from './LandingDemos.jsx';
import {Check, FileText, GitCompareArrows, History, PenLine, Sparkles, Star, Undo2} from 'lucide-react';

const versions = [
  {
    name:'축제 부스 운영',
    opening:'축제 부스에서 주문할 손님과 음식을 받을 손님이 한 줄에 섞여 기다렸습니다.',
    action:'주문대 옆에 수령대를 따로 마련하고 두 줄 앞에 안내판을 세웠습니다.',
    prefix:'평균 대기 시간이 ', before:'크게', after:'20분에서 5분으로', suffix:' 줄었습니다.',
  },
  {
    name:'동아리 신입 모집',
    opening:'신입생들은 동아리 활동을 해 보고 싶어도 가입부터 해야 해서 망설였습니다.',
    action:'가입 전에 수업을 한 번 들어 볼 수 있도록 무료 체험 수업을 열었습니다.',
    prefix:'체험에 참여한 ', before:'대다수가', after:'20명 중 15명이', suffix:' 새 회원이 됐습니다.',
  },
];

export function showVersions() {
  document.getElementById('versions').scrollIntoView({block:'start'});
}

export function SubmittedExample() {
  const {opening,action,prefix,after,suffix} = versions[0];
  return <article className="tour-document">
    <span><Star size={16} fill="currentColor"/>소담식품　·　제출본</span>
    <h4>사람들이 겪는 불편을 해결한 경험을 들려주세요.</h4>
    <p>{opening} {action} {prefix}{after}{suffix}</p>
  </article>;
}

const edits = [
  {label:'내가 한 일', before:'동선을 개선했습니다.', after:versions[0].action},
  {label:'결과', before:'크게', after:versions[0].after},
];

export function LandingAI() {
  const [applied,setApplied] = useState([false,false]);
  const {opening,prefix,suffix} = versions[0];
  const phrase = i => <mark data-applied={applied[i]}>{applied[i] ? edits[i].after : edits[i].before}</mark>;
  return <section id="janovel-ai" aria-labelledby="ai-title">
    <div className="versions-intro">
      <div><span className="ai-label">JaNovel AI <small>OpenAI API 기반</small></span>
        <h2 id="ai-title">내 경험으로 초안을 쓰고<br/>한 문장씩 다듬으세요</h2></div>
      <p>외부 AI 계정을 연결하지 않아도 돼요. JaNovel AI가 공고와 문항, 고른 경험과 선호하는 문체에 맞춰 초안을 써 드려요. 첨삭은 필요한 부분만 반영하세요.</p>
    </div>
    <div className="ai-demo">
      <article aria-label="자소서 본문 예시">
        <header><FileText size={18} aria-hidden="true"/>소담식품 · 마케팅 <small>1번 문항 · 500자 이내</small></header>
        <h3>사람들이 겪는 불편을 해결한 경험을 들려주세요.</h3>
        <p aria-live="polite" aria-atomic="true">{opening} {phrase(0)} {prefix}{phrase(1)}{suffix}</p>
      </article>
      <div className="ai-edits" role="group" aria-label="AI 첨삭 예시">
        <header><Sparkles size={18} aria-hidden="true"/>JaNovel AI <small>첨삭 예시</small></header>
        {edits.map(({label,after},i)=><div key={label} data-applied={applied[i]}>
          <strong>{label}</strong>
          <button aria-label={label+' '+(applied[i]?'되돌리기':'반영하기')}
            onClick={()=>setApplied(applied.map((value,index)=>index===i ? !value : value))}>
            {applied[i] ? <><Undo2 size={15} aria-hidden="true"/>되돌리기</> : <><Check size={16} aria-hidden="true"/>반영하기</>}
          </button>
          <p>{i===0 ? after : prefix+after+suffix}</p>
        </div>)}
      </div>
    </div>
  </section>;
}

function VersionMap({index,view,onSelect}) {
  return <div className="version-canvas">
    <div className="version-map" role="group" aria-label="한 문항의 두 가지 답변">
      <span className="version-root" aria-hidden="true"><FileText size={21}/></span>
      {versions.map(({name},i)=>{
        const selected = index===i;
        return <div className="version-lane" key={name} role="group" aria-label={name+' 작성 이력'} data-active={selected} data-compare={selected && view==='compare'}>
          <svg className="version-path" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d="M10 100 C28 100 22 50 38 50 H46"/>
            <path d="M46 50H82" strokeDasharray="4 5"/>
          </svg>
          <button className="version-name" aria-pressed={selected} onClick={()=>onSelect(i)}>
            <small>버전 {i+1}</small>{name}
          </button>
          {[[History,'스냅샷','snapshot'],[PenLine,'작성 중','writing']].map(([Icon,label,mode])=>
            <button className="version-record" key={mode} aria-pressed={selected && (view==='compare' || view===mode)}
              onClick={()=>onSelect(i,mode)}>
              <span><Icon size={18} aria-hidden="true"/></span>{label}</button>)}
        </div>;
      })}
    </div>
  </div>;
}

export default function LandingVersions() {
  const [index,setIndex] = useState(0);
  const track = useRef(null);
  const {ref,step,seek,visible} = useScene(2, 1850, {track});
  const [lastRecord,setLastRecord] = useState('writing');
  const comparing = step===2;
  const record = comparing ? lastRecord : step===0 ? 'snapshot' : 'writing';
  const story = versions[index];
  const view = comparing ? 'compare' : record;
  return <section id="versions" className="landing-story" ref={track} aria-labelledby="versions-title">
    <div className="versions-panel">
      <div className="versions-intro">
        <div><span>자소서 버전 관리</span>
          <h2 id="versions-title">같은 문항도 다른 경험으로<br/>다시 써 보세요</h2></div>
        <p>두 글은 각각의 <strong>버전</strong>에 남아요. <strong>스냅샷</strong>을 남기면 그때 쓴 글과 작성 중인 글을 비교할 수 있어요.</p>
      </div>
      <div className="version-demo" ref={ref} data-visible={visible}>
        <VersionMap index={index} view={view} onSelect={(i,mode)=>{
          setIndex(i);
          seek(mode ? (mode==='snapshot' ? 0 : 1) : step);
        }}/>
        <div className="version-reading" data-version={index}>
          <header>
            <span>{story.name}</span>
            <button role="switch" aria-checked={comparing} onClick={()=>{
              setLastRecord(record);
              seek(comparing ? (record==='snapshot' ? 0 : 1) : 2);
            }}>
              <GitCompareArrows size={16} aria-hidden="true"/>수정 전후 보기<i aria-hidden="true"/>
            </button>
          </header>
          <h3>사람들이 겪는 불편을 해결한 경험을 들려주세요.</h3>
          <div aria-live="polite" aria-atomic="true">
            <div className="version-excerpt" key={story.name+view}>
              <span className="visually-hidden">{story.name} · {comparing?'변경 내용':view==='writing'?'작성 중':'스냅샷'}</span>
              <p>{story.opening} {story.action}</p>
              {comparing ? <div className="version-changes">
                <p><small>스냅샷</small><span>{story.prefix}<del>{story.before}</del>{story.suffix}</span></p>
                <p><small>작성 중</small><span>{story.prefix}<ins>{story.after}</ins>{story.suffix}</span></p>
              </div> : <p>{story.prefix}{story[record==='writing'?'after':'before']}{story.suffix}</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
