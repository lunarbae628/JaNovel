import React, {useState} from 'react';
import {FileText, GitCompareArrows, History, PenLine, Star} from 'lucide-react';

const versions = [
  {
    name:'축제 부스 운영',
    opening:'축제 부스에서 주문할 손님과 음식을 받을 손님이 한 줄에 섞여 기다렸습니다.',
    before:'저는 주문과 수령 창구를 나누자고 제안했습니다.',
    after:'저는 주문대 옆에 수령대를 따로 마련하고, 두 줄 앞에 안내판을 세웠습니다.',
    result:'줄을 나눈 뒤 대기 시간이 20분에서 5분으로 줄었습니다.',
  },
  {
    name:'동아리 신입 모집',
    opening:'신입생들은 동아리 활동을 해 보고 싶어도 가입부터 해야 해서 망설였습니다.',
    before:'그래서 동아리 홍보 방식을 바꿨습니다.',
    after:'저는 가입 전에 수업을 한 번 들어 볼 수 있도록 무료 체험 수업을 열었습니다.',
    result:'체험에 참여한 20명 중 15명이 새 회원이 됐습니다.',
  },
];

export function showVersions() {
  document.getElementById('versions').scrollIntoView({block:'start'});
}

export function SubmittedExample() {
  const {opening,before,result} = versions[0];
  return <article className="tour-document">
    <span><Star size={16} fill="currentColor"/>소담식품　·　제출본</span>
    <h4>사람들이 겪는 불편을 해결한 경험을 들려주세요.</h4>
    <p>{opening} {before} {result}</p>
    <button onClick={showVersions}><History size={15}/>자소서 버전 살펴보기</button>
  </article>;
}

function VersionMap({index,view,onSelect}) {
  return <div className="version-canvas">
    <div className="version-map" role="group" aria-label="한 문항의 두 가지 답변">
      <span className="version-root" aria-hidden="true"><FileText size={21}/></span>
      {versions.map(({name},i)=>{
        const selected = index===i;
        return <div className="version-lane" key={name} role="group" aria-label={name+' 작성 이력'} data-active={selected}>
          <svg className="version-path" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d="M10 100 C28 100 22 50 38 50 H46"/>
            <path d="M46 50H82" strokeDasharray="4 5"/>
          </svg>
          <button className="version-name" aria-pressed={selected} onClick={()=>onSelect(i,view)}>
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
  const [view,setView] = useState('compare');
  const story = versions[index];
  const comparing = view==='compare';
  return <section id="versions" aria-labelledby="versions-title">
    <div className="versions-intro">
      <h2 id="versions-title">자소서 버전 관리</h2>
      <p>같은 문항에 다른 경험을 쓰고 싶다면 <strong>버전</strong>을 나눠 보세요.<br/> <strong>스냅샷</strong>을 남기면 그때 쓴 글과 지금 쓰는 글을 비교할 수 있어요.</p>
    </div>
    <div className="version-demo">
      <VersionMap index={index} view={view} onSelect={(i,mode)=>{setIndex(i);setView(mode);}}/>
      <div className="version-reading">
        <header>
          <span>소담식품 · 마케팅 · 1번 문항</span>
          <button role="switch" aria-checked={comparing} onClick={()=>setView(comparing?'writing':'compare')}>
            <GitCompareArrows size={16} aria-hidden="true"/>비교하기<i aria-hidden="true"/>
          </button>
        </header>
        <h3>사람들이 겪는 불편을 해결한 경험을 들려주세요.</h3>
        <div aria-live="polite" aria-atomic="true">
          <div className="version-excerpt" key={story.name+view}>
            <span className="visually-hidden">{story.name} · {comparing?'변경 내용':view==='writing'?'작성 중':'스냅샷'}</span>
            <p>{story.opening}</p>
            {comparing ? <div><del>{story.before}</del><ins>{story.after}</ins></div>
              : <p>{view==='writing'?story.after:story.before}</p>}
            <p>{story.result}</p>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
