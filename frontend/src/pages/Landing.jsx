import React, {useState} from 'react';
import {ArrowRight, BriefcaseBusiness, ChevronDown, CircleCheck, FileText, Laptop, MessagesSquare, NotebookText} from 'lucide-react';
import {BoardTour, ChatTransfer, ExperienceTransfer} from './LandingDemos.jsx';
import LandingFlight, {canFly} from './LandingFlight.jsx';
import LandingSchedule from './LandingSchedule.jsx';
import LandingVersions, {LandingAI, showVersions, SubmittedExample} from './LandingVersions.jsx';
import LandingInterview, {showInterview} from './LandingInterview.jsx';
import './landing.css';

const topics = [
  [BriefcaseBusiness, '지원 현황', '카드를 옮겨 지원 상태를 바꾸세요. 목록에서도 바로 확인할 수 있어요.'],
  [NotebookText, '내 경험', '한 번 정리한 경험은 다른 회사 자소서에도 꺼내 쓸 수 있어요.'],
  [FileText, '자소서 작성', '실제로 낸 답변을 제출본으로 남기세요. 이후에 글을 고쳐도 제출본은 그대로예요. PDF로도 저장할 수 있어요.'],
  [MessagesSquare, '면접 준비', '제출본과 공고를 보며 예상 질문을 정리하고, 질문마다 녹음한 답변을 다시 들어보세요.'],
];
const experiences = [
  ['축제 대기 시간 단축', '주문하는 줄과 음식을 받는 줄을 나눠 대기 시간을 20분에서 5분으로 줄였어요.'],
  ['동아리 신입 모집', '처음 온 사람도 참여할 수 있는 체험 수업을 열어 새 회원 15명을 모았어요.'],
];
const faq = [
  ['ChatGPT나 Claude를 꼭 연결해야 하나요?', '아니요. JaNovel AI는 별도 계정 연결이나 개인 API 키 없이 쓸 수 있어요. 직접 경험을 적거나 다른 AI와 나눈 대화에서 답변을 복사해 붙여 넣어도 돼요.'],
  ['내 AI를 연결하면 어디까지 맡길 수 있나요?', '경험을 보내고 공고와 일정을 등록하거나, 자소서를 새 버전으로 저장하고 면접 질문과 답변을 고칠 수 있어요. 제출본으로 예상 질문을 만들어 저장하려면 연결할 때 ‘제출본 조회’와 ‘면접 질문·답변’을 함께 선택하세요. ‘제출본 변경’을 허용하면 JaNovel에 보관한 제출본도 고칠 수 있어요. 앱별 권한은 개인 설정의 ‘연결된 AI’에서 확인하세요.'],
  ['AI가 고친 문장을 모두 반영해야 하나요?', 'JaNovel AI에서는 원래 글과 수정안을 비교하고 원하는 부분만 반영하거나 되돌릴 수 있어요. ‘피드백 받기’를 누르면 구절마다 잘 쓴 점과 고칠 이유를 짚어 줘요. 확인 질문에 답한 뒤 수정안을 다시 볼 수도 있어요.'],
  ['AI를 쓰면 어떤 요금제가 적용되나요?', 'ChatGPT나 Claude에서 요청한 작업에는 해당 서비스의 요금제와 한도가 적용돼요. JaNovel AI는 경험 정리, 초안 작성, 문항별 대화에 각각 하루 한도가 있어요.'],
  ['AI와 나눈 대화가 전부 저장되나요?', 'JaNovel은 ChatGPT나 Claude의 대화 목록을 읽지 않아요. 연결한 AI에 전달한 글은 해당 서비스에 남을 수 있어요. 외부 AI가 보낸 경험은 받은 경험에 모이고, 직접 고른 항목만 내 경험으로 옮겨요. JaNovel AI와 나눈 대화는 내 계정에 저장돼요.'],
  ['회사마다 비슷한 문항을 처음부터 다시 써야 하나요?', '내 공통 자소서에 자주 쓰는 문항과 답변을 모아 두세요. 문항이 없는 공고를 등록할 때 복사하면 원래 글은 그대로 두고 회사별로 다듬을 수 있어요.'],
  ['면접 연습에 어떤 자료를 쓸 수 있나요?', '저장한 예상 질문이나 자소서 제출본으로 연습할 수 있어요. 이력서와 포트폴리오를 붙여 넣거나 텍스트를 읽을 수 있는 PDF, TXT, MD 파일을 추가해도 돼요. 내 답변을 듣고 AI가 꼬리 질문과 피드백을 주는 기능은 준비 중이에요.'],
];

function Sample({page}) {
  if (page===1) return <div className="tour-experience">{experiences.map(([title,summary])=><article key={title}>
    <h4><CircleCheck size={19}/>{title}</h4><p>{summary}</p>
  </article>)}</div>;
  if (page===2) return <SubmittedExample/>;
  return <article className="tour-document"><span><MessagesSquare size={16}/> 소담식품　·　예상 질문</span>
    <h4>줄을 두 개로 나누면 더 빨라질 거라고 어떻게 알았나요?</h4>
    <p>음식이 다 나왔는데도 앞사람이 메뉴를 고를 때까지 기다리는 손님들이 보였어요. 수령 창구를 따로 두면 그분들이 먼저 음식을 받아 갈 수 있겠다고 생각했습니다.</p>
    <div className="tour-keywords">
      <strong>AI로 답변 흐름 정리</strong>
      대기 줄 관찰 <ArrowRight size={14} aria-hidden="true"/> 수령 창구 분리 <ArrowRight size={14} aria-hidden="true"/> 대기 시간 단축
    </div>
    <button className="tour-interview-link" onClick={showInterview}>AI 모의면접 미리보기<ArrowRight size={16}/></button>
  </article>;
}

export default function Landing() {
  const [page,setPage] = useState(0);
  const [flying,setFlying] = useState(canFly);
  const tour = () => document.getElementById('tour').scrollIntoView({block:'start'});
  return <div className="landing">
    <header className="land-nav">
      <a className="land-logo" href="/" onClick={()=>window.scrollTo(0,0)}>JaNovel.</a>
      <nav>
        <button onClick={()=>document.getElementById('janovel-ai').scrollIntoView({block:'center'})}>JaNovel AI</button>
        <button onClick={()=>document.getElementById('posting-schedule').scrollIntoView({block:'center'})}>공고·일정 관리</button>
        <button onClick={showVersions}>자소서 버전 관리</button>
        <button onClick={showInterview}>AI 모의면접</button>
        <button onClick={tour}>기능 둘러보기</button>
        <button onClick={()=>document.getElementById('faq').scrollIntoView()}>자주 묻는 질문</button>
      </nav>
      <a href="/login">로그인</a><a className="land-cta" href="/signup">회원가입</a>
    </header>
    <main>
      <section className="land-hero">
        <LandingFlight flying={flying} setFlying={setFlying}/>
        <h1>평소 쓰는 AI와 함께<br/><em>자소서부터 면접까지</em></h1>
        <p>ChatGPT·Claude 또는 JaNovel AI와<br className="small-break"/> 내 경험을 담은 자소서를 써 보세요.</p>
        <div><a className="land-cta" href="/signup">지금 시작하기<ArrowRight size={18}/></a>
          <button onClick={showVersions}>자소서 비교해 보기<ChevronDown size={17}/></button></div>
      </section>
      <section className="land-connection" aria-label="내 AI와 JaNovel 연결">
        <ChatTransfer waiting={flying}/>
      </section>
      <section className="land-writing">
        <div><span className="ai-label">내 AI 연결 <small>MCP</small></span>
          <h2>한 번 정리한 경험을<br/>여러 회사 자소서에</h2>
          <p>ChatGPT와 Claude에 맡길 일은 앱마다 직접 고르세요. 대화에서 찾은 경험을 한 번 저장해 두면 다른 회사에 지원할 때도 꺼내 쓸 수 있어요.</p></div>
        <ExperienceTransfer/>
      </section>
      <LandingAI/>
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
