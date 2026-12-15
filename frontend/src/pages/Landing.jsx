import React, {useState} from 'react';
import {ArrowRight, BriefcaseBusiness, ChevronDown, CircleCheck, FileText, Laptop, MessagesSquare, NotebookText} from 'lucide-react';
import {BoardTour, ChatTransfer, ExperienceTransfer} from './LandingDemos.jsx';
import LandingSchedule from './LandingSchedule.jsx';
import LandingVersions, {showVersions, SubmittedExample} from './LandingVersions.jsx';
import LandingInterview, {showInterview} from './LandingInterview.jsx';
import './landing.css';

const topics = [
  [BriefcaseBusiness, '지원 현황', '카드를 옮겨 지원 상태를 바꾸세요. 목록에서도 바로 확인할 수 있어요.'],
  [NotebookText, '내 경험', '한 번 정리한 경험은 다른 회사 자소서에도 꺼내 쓸 수 있어요.'],
  [FileText, '자소서 작성', '실제로 낸 답변을 제출본으로 지정하면 면접 준비 화면에서도 볼 수 있어요.'],
  [MessagesSquare, '면접 준비', '제출한 글을 보며 예상 질문을 정리하고, 녹음한 답변을 다시 들어보세요.'],
];
const experiences = [
  ['축제 대기 시간 단축', '주문하는 줄과 음식을 받는 줄을 나눠 대기 시간을 20분에서 5분으로 줄였어요.'],
  ['동아리 신입 모집', '처음 온 사람도 참여할 수 있는 체험 수업을 열어 새 회원 15명을 모았어요.'],
];
const faq = [
  ['ChatGPT나 Claude를 연결하면 뭘 할 수 있나요?', '평소 쓰는 채팅창에서 “이번 주에 마감하는 공고 알려 줘”라고 물어보거나 공고와 일정을 추가할 수 있어요. 자소서에 쓸 경험도 대화 중에 JaNovel로 보낼 수 있어요.'],
  ['AI를 쓰면 어떤 요금제가 적용되나요?', 'ChatGPT나 Claude에 요청하는 작업은 연결한 서비스의 요금제와 사용 한도를 따라요. JaNovel에서 자소서 초안이나 첨삭을 요청할 때는 별도의 JaNovel AI를 사용해요.'],
  ['AI 모의면접은 어디까지 이용할 수 있나요?', '지금은 제출 자소서나 예상 질문으로 연습하고, 질문마다 답변을 녹음해 다시 들을 수 있어요. 음성 답변에 따른 꼬리 질문과 피드백, 친구와 함께하는 면접은 준비 중이에요.'],
  ['AI를 꼭 연결해야 하나요?', '직접 경험을 적거나 AI 대화에서 받은 답변을 붙여넣어도 돼요. 나중에 설정의 연결된 AI에서 시작할 수도 있어요.'],
  ['AI와 나눈 대화가 전부 저장되나요?', 'JaNovel은 대화 목록을 읽지 않아요. 외부 AI에 요청해 보낸 항목은 받은 경험에 남고, 직접 선택한 항목만 내 경험으로 옮겨요. 남은 항목은 직접 지울 수 있어요.'],
  ['같은 경험을 다른 회사 자소서에도 쓸 수 있나요?', '내 경험에 한 번 저장하면 여러 회사의 문항에서 다시 고를 수 있어요. 공통 자소서를 작성해 다른 회사 공고로 복사한 뒤 따로 고쳐 쓸 수도 있어요.'],
];

function Sample({page}) {
  if (page===1) return <div className="tour-experience">{experiences.map(([title,summary])=><article key={title}>
    <h4><CircleCheck size={19}/>{title}</h4><p>{summary}</p>
  </article>)}</div>;
  if (page===2) return <SubmittedExample/>;
  return <article className="tour-document"><span><MessagesSquare size={16}/> 소담식품　·　예상 질문</span>
    <h4>줄을 두 개로 나누면 더 빨라질 거라고 어떻게 알았나요?</h4>
    <p>음식이 다 나왔는데도 앞사람이 메뉴를 고를 때까지 기다리는 손님들이 보였어요. 수령 창구를 따로 두면 그분들이 먼저 음식을 받아 갈 수 있겠다고 생각했습니다.</p>
    <button className="tour-interview-link" onClick={showInterview}>AI 모의면접 미리보기<ArrowRight size={16}/></button>
  </article>;
}

export default function Landing() {
  const [page,setPage] = useState(0);
  const tour = () => document.getElementById('tour').scrollIntoView({block:'start'});
  return <div className="landing">
    <header className="land-nav">
      <a className="land-logo" href="/" onClick={()=>window.scrollTo(0,0)}>JaNovel.</a>
      <nav>
        <button onClick={tour}>기능 둘러보기</button>
        <button onClick={()=>document.getElementById('posting-schedule').scrollIntoView({block:'center'})}>공고·일정 관리</button>
        <button onClick={showVersions}>자소서 버전 관리</button>
        <button onClick={showInterview}>AI 모의면접</button>
        <button onClick={()=>document.getElementById('faq').scrollIntoView()}>자주 묻는 질문</button>
      </nav>
      <a href="/login">로그인</a><a className="land-cta" href="/signup">회원가입</a>
    </header>
    <main>
      <section className="land-hero">
        <h1>내가 쓰는 AI에서<br/><em>내 경험을 꺼내세요.</em></h1>
        <p>대화 속 경험으로 회사별 자소서를 쓰고,<br className="small-break"/> 제출한 글로 면접까지 준비하세요.</p>
        <div><a className="land-cta" href="/signup">지금 시작하기<ArrowRight size={18}/></a>
          <button onClick={showVersions}>자소서 비교해 보기<ChevronDown size={17}/></button></div>
      </section>
      <section className="land-connection" aria-label="내 AI와 JaNovel 연결">
        <ChatTransfer/>
      </section>
      <section className="land-writing">
        <div><h2>나를 잘 아는 AI가<br/>보내 준 경험</h2>
          <p>ChatGPT나 Claude가 보낸 경험 중 필요한 것만 저장하세요. 다른 회사에 지원할 때도 문항에 맞춰 꺼내 쓸 수 있어요.</p></div>
        <ExperienceTransfer/>
      </section>
      <LandingSchedule/>
      <LandingVersions/>
      <LandingInterview/>
      <section id="tour" className="product-tour" aria-label="JaNovel 기능 둘러보기">
        <h2 className="tour-heading">지원부터 면접까지, 회사별로 한눈에</h2>
        <div className="tour-frame">
          <div className="tour-nav"><strong>JaNovel.</strong>
            {topics.map(([Icon,label],i)=><button key={label} aria-pressed={i===page} onClick={()=>setPage(i)}><Icon size={17}/>{label}</button>)}
          </div>
          <div className="tour-content" key={page}>
            {page===0 ? <BoardTour/> : <>
              <div className="tour-title"><h2>{topics[page][1]}</h2></div>
              <Sample page={page}/>
            </>}
          </div>
        </div>
        <div className="tour-note" aria-live="polite">
          <p>{topics[page][2]}</p>
          <button onClick={()=>setPage((page+1)%topics.length)}>{topics[(page+1)%topics.length][1]} 보기<ArrowRight size={17}/></button>
        </div>
      </section>
      <section className="land-agent">
        <Laptop size={28} aria-hidden="true"/>
        <div><h2>Codex·Claude Code 기기 연결 <small>준비 중</small></h2>
          <p>자소서 초안과 첨삭을 JaNovel AI 대신 내 PC에서 쓰는 AI에 맡길 수 있도록 준비하고 있어요.</p>
        </div>
      </section>
      <section id="faq"><h2>자주 묻는 질문</h2>
        {faq.map(([q,a])=><details key={q}><summary>{q}<ChevronDown size={20}/></summary><p>{a}</p></details>)}
      </section>
      <section className="land-end"><h2>쓰던 AI와 취업 준비를 시작하세요.</h2>
        <a className="land-cta" href="/signup">JaNovel 시작하기<ArrowRight size={18}/></a></section>
    </main>
    <footer><strong>JaNovel.</strong><button onClick={()=>window.scrollTo(0,0)}>맨 위로 ↑</button></footer>
  </div>;
}
