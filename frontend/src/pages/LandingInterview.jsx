import React, {useRef, useState} from 'react';
import {AudioLines, FileText, MessageSquareText, Mic, UserRound, UsersRound} from 'lucide-react';
import InterviewOrb from '../components/InterviewOrb.jsx';
import {useScene} from './LandingDemos.jsx';
import './landing-interview.css';

const solo = [
  ['첫 질문', 'AI 면접관', '대기 시간이 20분에서 5분으로 줄었다고 했는데, 어떻게 측정했나요?'],
  ['내 답변', '나', '주문 시간과 음식을 건넨 시간을 영수증에 적어서 비교했습니다.'],
  ['꼬리 질문', 'AI 면접관', '그렇다면 주문하기 전에 줄을 서서 기다린 시간은 어떻게 확인했나요?'],
  ['피드백', '답변 피드백', '영수증으로 측정한 건 주문 후 대기 시간이에요. 20분과 5분이 각각 언제부터 잰 시간인지 밝혀 주세요.'],
];
const group = [
  ['공통 질문', 'AI 면접관', '줄을 두 개로 나누자는 제안에 팀원들은 어떻게 반응했나요?'],
  ['내 답변', '나', '동선이 더 복잡해질 수 있다는 의견이 있어서 한 시간만 시범 운영해 봤습니다.'],
  ['꼬리 질문', '지우', '한 시간 뒤에 팀원들의 생각을 바꾼 건 뭐였나요?'],
  ['복기', '내 발언 시간 1분 12초 · 다시 연습할 질문', '한 시간 뒤에 팀원들의 생각을 바꾼 건 뭐였나요?'],
];

export function showInterview() {
  document.getElementById('interview-tour').scrollIntoView({block:'start'});
}

function VoiceVisual({step,speaking,paused}) {
  if (step===3) return <div className="wait-timeline" role="img" aria-label="영수증으로 측정한 구간은 주문부터 수령까지">
    <span>줄 서기</span><span>주문</span><span>수령</span>
  </div>;
  if (step===1) return <div className="answer-wave" aria-hidden="true" data-paused={paused}>
    {Array.from({length:48},(_,i)=><i key={i} style={{
      height:8+Math.abs(Math.sin(i*.34)*Math.cos(i*1.26))*76+'%',animationDelay:-i*.13+'s',
    }}/>)}
  </div>;
  return <div className="question-voice">
    <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({length:12},(_,i)=><path key={i}
        d={`M0 50 C95 ${i*6} 108 ${103-i*9} 204 50 S382 ${i*8} 404 50 C492 ${100-i*9} 505 ${i*7} 600 50`}/>)}
    </svg>
    <InterviewOrb speaking={speaking}/>
  </div>;
}

function Rehearsal({together,scene}) {
  const turns = together ? group : solo;
  const {ref,step,control,seek,paused} = scene;
  const [,speaker,line] = turns[step];
  const speaking = speaker==='AI 면접관' && !paused;
  const Icon = step===3 ? MessageSquareText : speaker==='AI 면접관' ? AudioLines : Mic;
  return <div ref={ref} className="rehearsal">
    <div className="rehearsal-source">
      <FileText size={16} aria-hidden="true"/>소담식품 · 제출본
      <span>“평균 대기 시간이 20분에서 5분으로 줄었습니다.”</span>
    </div>
    <div className="rehearsal-voices" data-together={together}>
      {together ? [['AI 면접관','AI 면접관'],['지우','면접관'],['나','지원자']].map(([name,role])=>
        <div key={name} data-active={name===speaker}>
          {name==='AI 면접관' ? <InterviewOrb speaking={speaking}/> : <b>{name}</b>}
          <span>{role}</span>
        </div>) : <VoiceVisual step={step} speaking={speaking} paused={paused}/>}
    </div>
    <div className="rehearsal-turn" aria-live={paused?'polite':'off'} aria-atomic="true">
      <div key={step}>
        <span><Icon size={16} aria-hidden="true"/>{speaker}</span>
        <p>{line}</p>
      </div>
    </div>
    <div className="rehearsal-controls" role="group" aria-label="면접 장면 선택">
      {turns.map(([label],i)=><button key={label} aria-pressed={i===step} onClick={()=>seek(i)}>{label}</button>)}
      {control}
    </div>
  </div>;
}

export default function LandingInterview() {
  const [together,setTogether] = useState(false);
  const track = useRef(null);
  const scene = useScene(solo.length-1, 5400, {reducedStep:0,track});
  function changeMode(next) {
    if (next === together) return;
    setTogether(next);
    scene.seek(0);
  }
  return <section id="interview-tour" ref={track} className="landing-story" aria-label="AI 모의면접 미리보기">
    <div className="interview-showcase">
      <div className="interview-pitch">
        <div>AI 음성 모의면접 <small>준비 중</small></div>
        <h2>자소서에 쓴 한 문장,<br/>면접에선 어떻게 <br/>답할까요?</h2>
        <p>{together ? '친구를 초대해 면접관과 지원자를 나눠 맡으세요. 빈자리는 AI가 채우고, 끝나면 내 답변과 발언 시간을 돌아볼 수 있어요.'
          : '제출한 자소서를 읽은 AI가 내 답변을 듣고 꼬리 질문을 던져요. 연습이 끝나면 질문마다 피드백을 받아보세요.'}</p>
        <div className="rehearsal-mode" role="group" aria-label="면접 방식">
          <button aria-pressed={!together} onClick={()=>changeMode(false)}><UserRound size={16}/>혼자 연습</button>
          <button aria-pressed={together} onClick={()=>changeMode(true)}><UsersRound size={17}/>친구와 연습</button>
        </div>
      </div>
      <Rehearsal together={together} scene={scene}/>
    </div>
  </section>;
}
