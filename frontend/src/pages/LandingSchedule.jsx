import React, {useState} from 'react';
import {Check, Image, Link2} from 'lucide-react';
import {useScene} from './LandingDemos.jsx';
import LandingCalendar from './LandingCalendar.jsx';
import './landing-schedule.css';

const postings = [
  {label:'링크', icon:Link2, source:'sodam.example/jobs/42', company:'소담식품', role:'마케팅',
    day:20, time:'18:00', question:'사람들이 겪는 불편을 해결한 경험을 들려주세요.', limit:500},
  {label:'이미지', icon:Image, source:'다정문구_신입채용.png', company:'다정문구', role:'상품 기획',
    day:18, time:'17:00', question:'자주 쓰는 물건을 어떻게 개선하고 싶나요?', limit:700},
];

function PosterArt({stationery}) {
  return <svg className="poster-art" viewBox="0 0 180 150" aria-hidden="true">
    {stationery ? <g transform="rotate(19 90 80)">
      <rect x="34" y="25" width="108" height="149" rx="8" fill="#183fba"/>
      <path stroke="#729afa" strokeWidth="3" d="M49 25v144"/>
      <rect x="62" y="47" width="62" height="34" rx="2" fill="#fffdfa"/>
      <path d="M70 58h44m-44 11h35" stroke="#c5d4eb" strokeWidth="3"/>
      <path d="M120 30h18v126h-18z" fill="#ffac43"/>
      <path d="M120 30l9-24 9 24" fill="#ffe3bc"/><path d="M126 14l3-8 3 8" fill="#183158"/>
      <path d="M132 30h6v126h-6z" fill="#fc7739"/>
    </g> : <>
      <circle cx="121" cy="99" r="62" fill="#ff7b28"/>
      <path d="M111 46Q76 47 64 5q43-2 47 41" fill="#126746"/>
      <path d="M113 44Q134 5 168 21q-14 35-55 23" fill="#4d9c53"/>
      <path d="M113 48l-2-21" stroke="#125c48" strokeWidth="5" strokeLinecap="round"/>
      <circle cx="67" cy="128" r="60" fill="#ffac34"/>
      <circle cx="67" cy="128" r="53" fill="#fff6d6"/>
      {Array.from({length:9},(_,i)=><path key={i} transform={'rotate('+i*40+' 67 128)'}
        d="M65 119 54 87Q53 84 57 82A47 47 0 0 1 77 82Q81 84 80 87L69 119Q67 124 65 119" fill="#ff9128"/>)}
    </>}
  </svg>;
}

function PostingTour({posting,choose}) {
  const {ref,step,paused,finish,replay,control} = useScene(1);
  const deadline = '3월 '+posting.day+'일 '+posting.time;
  const image = posting===postings[1];
  return <section ref={ref} id="posting-schedule" className="posting-tour" aria-label="공고 자동 추출">
    <div className="posting-pitch">
      <h2>공고를 일일이<br/>옮겨 적지 마세요</h2>
      <p>링크를 붙여 넣거나 이미지를 올리면 직무와 마감일, 자소서 문항과 글자 수 제한까지 찾아서 채워 드려요.</p>
      <div className="plan-options" role="group" aria-label="공고 추출 예시 선택">
        {postings.map(item=><button key={item.label} aria-pressed={posting===item}
          onClick={()=>{choose(item);replay();}}><item.icon size={17} aria-hidden="true"/>{item.label}</button>)}
        {control}
      </div>
    </div>
    <div key={posting.label} className="posting-scene" data-running={!step} data-paused={paused}>
      <div className="source-page" aria-hidden="true">
        <div className="source-url"><posting.icon size={15}/>{posting.source}</div>
        <div className="source-poster" data-image={image}>
          <PosterArt stationery={image}/>
          <b>{posting.company}</b>
          <strong><mark>{posting.role}</mark><br/>신입 채용</strong>
        </div>
        <div className="source-text">
          <b>지원 마감</b><mark>{deadline}</mark>
          <b>자기소개서</b><mark>{posting.question} ({posting.limit}자)</mark>
        </div>
        {!step && <div className="scan-beam"/>}
      </div>
      <div className="extracted-sheet" role="group" aria-label="추출한 공고"
        onAnimationEnd={event=>{if (event.target===event.currentTarget) finish();}}>
        <strong>JaNovel.</strong>
        <div><Check/>{posting.company} · {posting.role}</div>
        <div><Check/>{deadline} 마감</div>
        <div><Check/><span>{posting.question} <small>{posting.limit}자</small></span></div>
      </div>
    </div>
  </section>;
}

export default function LandingSchedule() {
  const [posting,choose] = useState(postings[0]);
  return <>
    <PostingTour posting={posting} choose={choose}/>
    <LandingCalendar posting={posting}/>
  </>;
}
