import React, {useEffect, useRef, useState} from 'react';
import {ArrowUp, BriefcaseBusiness, CalendarDays, Check, ChevronRight, Columns3, FileText, GripVertical, Hand, Inbox, List, MessagesSquare, Pause, Play, Plus, RotateCcw, Star} from 'lucide-react';
import CompanyInitial from '../components/CompanyInitial.jsx';
import StatusChip from '../components/StatusChip.jsx';
import chatGPT from '../assets/openai.svg';
import claude from '../assets/claude-color.svg';
import './landing-demos.css';

const stepHeight = .32;

// 한 장면이 화면에 전부 들어올 때만 짧게 고정한다. 휠과 터치 스크롤은 가로채지 않는다.
function useScrollTrack({track, last, reduce, manual, visible, setStep}) {
  const [stride, setStride] = useState(0);
  useEffect(() => {
    if (!track) return;
    if (reduce) {
      setStride(0);
      return;
    }
    const section = track.current;
    const panel = section.firstElementChild;
    function recheck() {
      if (section.getBoundingClientRect().top >= 0) measure();
    }
    function measure() {
      // 지나가던 구간에 고정 여백을 더하거나 빼면 다음 내용이 한 화면씩 튄다.
      // 데스크톱에서는 구간 시작점으로 돌아온 뒤에 새 높이를 적용한다.
      if (innerWidth > 800 && section.getBoundingClientRect().top < 0) {
        window.addEventListener('scroll', recheck, {passive:true});
        return;
      }
      window.removeEventListener('scroll', recheck);
      const space = innerHeight - panel.offsetHeight;
      const distance = innerWidth > 800 && space >= 32 ? stepHeight * innerHeight : 0;
      setStride(distance);
      section.style.setProperty('--pin-top', distance ? space / 2 + 'px' : '');
      section.style.setProperty('--travel', distance ? (last + .35) * distance + 'px' : '');
    }
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', recheck);
      window.removeEventListener('resize', measure);
      section.style.removeProperty('--pin-top');
      section.style.removeProperty('--travel');
    };
  }, [track, last, reduce]);

  useEffect(() => {
    if (!stride || reduce) return;
    const section = track.current;
    const panel = section.firstElementChild;
    const distance = () => panel.offsetTop - parseFloat(getComputedStyle(section).paddingTop);
    // 직접 고른 순간의 위치를 유지하고 남은 스크롤 여백은 바로 걷어낸다.
    if (manual) {
      section.style.setProperty('--stop', Math.max(0,distance()) + 'px');
      return () => section.style.removeProperty('--stop');
    }
    if (!visible) return;
    let frame = 0;
    function advance() {
      frame = 0;
      const next = Math.floor(distance() / stride + .25);
      setStep(Math.min(last, Math.max(0, next)));
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(advance);
    }
    window.addEventListener('scroll', schedule, {passive:true});
    advance();
    return () => {
      window.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, [track, last, stride, manual, visible, reduce, setStep]);
  return stride > 0 && !reduce;
}

// 자동 재생은 화면에 보일 때만 진행한다. 직접 선택하면 스크롤보다 해당 장면을 우선한다.
export function useScene(last, delay, {timedSteps = last, firstScreen = false, reducedStep = last, track} = {}) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(firstScreen);
  const [paused, setPaused] = useState(false);
  const [manual, setManual] = useState(false);
  const [reduce, setReduce] = useState(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true);
  // 직접 고른 장면이 없으면 지금 선택한 작업의 길이에 맞춰 결과를 표시한다.
  const [currentStep, setStep] = useState(reduce ? null : 0);
  const step = currentStep ?? reducedStep;
  const done = step >= last;
  const pinned = useScrollTrack({track, last, reduce, manual, visible, setStep});
  const scrolling = pinned && !manual;
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {if (motion.matches) setStep(null); setReduce(motion.matches);};
    motion.addEventListener('change', onMotion);
    const threshold = firstScreen ? 0 : Math.min(.4, innerHeight * .4 / ref.current.offsetHeight);
    let started = firstScreen;
    let inView = firstScreen;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= threshold) started = true;
      inView = started && entry.isIntersecting;
      update();
    }, {threshold:[0,threshold]});
    observer.observe(ref.current);
    document.addEventListener('visibilitychange',update);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange',update);
    };
  }, [firstScreen]);
  const running = visible && !reduce && !paused && !scrolling && step < timedSteps;
  useEffect(() => {
    if (!running || !delay) return;
    const timer = setInterval(() => setStep(value => (value ?? reducedStep) + 1), delay);
    return () => clearInterval(timer);
  }, [running,delay,reducedStep]);
  function seek(index) {setStep(index); setPaused(true); setManual(true);}
  function replay() {setStep(reduce ? null : 0); setPaused(false); setManual(true);}
  function finish() {setStep(last); setPaused(false);}
  const canPlay = paused || scrolling || !visible;
  function togglePlayback() {
    if (!visible) ref.current.scrollIntoView({block:'center'});
    setManual(true);
    setPaused(!canPlay);
  }
  const label = done ? '다시 재생' : canPlay ? '재생' : '일시정지';
  const Icon = done ? RotateCcw : canPlay ? Play : Pause;
  const control = !reduce && <button type="button" className="scene-control" aria-label={label}
    title={label} onClick={done ? replay : togglePlayback}><Icon size={16}/></button>;
  return {ref,step,control,replay,finish,seek,visible,paused:!visible || paused || reduce};
}

const services = {ChatGPT:chatGPT, Claude:claude};
const interviewQuestion = '대기 시간이 20분에서 5분으로 줄었다고 했는데, 어떻게 측정했나요?';
// 연결 화면의 개별 권한과 달리 한 장면에서 제출본 조회와 질문 추가를 함께 보여 준다.
const scenarios = [
  {
    label:'경험 가져오기', destination:'받은 경험', icon:Inbox, title:'축제 대기 시간 단축', detail:'주문·수령 줄 분리  ·  20분에서 5분으로',
    list:'저장할 경험', rows:['동아리 신입 모집','봉사 일정 조율'],
    start:'줄을 둘로 나눠서 대기 시간을 15분이나 줄였네요.',
    request:'그 축제 부스 경험을 JaNovel로 보내 줘.', reply:'JaNovel에 축제 부스 경험을 보냈어요.',
  },
  {
    label:'공고 등록', destination:'지원 현황', icon:BriefcaseBusiness, title:'소담식품 · 마케팅', detail:'금요일 마감 · 자소서 2문항',
    list:'지원할 공고', rows:['봄날여행 · 인사','한결유통 · 영업 관리'],
    start:'소담식품 마케팅 공고는 금요일 마감이고 자소서 문항은 2개예요.',
    request:'이 공고를 JaNovel에 등록해 줘.', reply:'지원 목록에 공고를 등록했어요.',
  },
  {
    label:'일정 추가', destination:'일정', icon:CalendarDays, title:'소담식품 면접', detail:'금요일 오후 2시',
    start:'금요일 오후에는 일정이 없어요.',
    request:'금요일 오후 2시에 소담식품 면접 추가해 줘.', reply:'JaNovel에 면접 일정을 추가했어요.',
  },
  {
    label:'자소서 작성', destination:'자소서 작성', icon:FileText, title:'새 버전 · 축제 부스 운영', detail:'스냅샷 1개 · 주문과 수령을 나눈 경험',
    source:'사람들이 겪는 불편을 해결한 경험을 들려주세요.',
    start:'동아리 모집 대신 축제 부스에서 대기 줄을 나눈 경험으로 써 봤어요.',
    request:'이 글을 새 버전으로 저장하고 스냅샷도 남겨 줘.', reply:'원래 버전은 두고 새 버전에 스냅샷을 남겼어요.',
  },
  {
    label:'제출본 변경', destination:'제출본', icon:Star, title:'제출본 수정', detail:'평균 대기 시간이 20분에서 5분으로 줄었습니다.',
    source:'기존 제출본에는 “평균 대기 시간이 크게 줄었습니다.”라고 적혀 있어요.',
    start:'소담식품 1번의 마지막 문장을 “평균 대기 시간이 20분에서 5분으로 줄었습니다.”로 바꿀까요?',
    request:'응, 실제로 낸 글에 맞춰 제출본을 고쳐 줘.', reply:'JaNovel에 보관한 제출본만 바꿨어요.',
  },
  {
    label:'면접 준비', destination:'면접 준비', icon:MessagesSquare, title:'예상 질문 추가', detail:interviewQuestion,
    source:'제출본 “평균 대기 시간이 20분에서 5분으로 줄었습니다.”',
    start:'소담식품 제출본에서 뽑은 질문이에요. “'+interviewQuestion+'”',
    request:'이 질문을 소담식품 면접 준비에 추가해 줘.', reply:'기존 질문과 답변은 그대로 두고 새 질문을 추가했어요.',
  },
];

function Destination({task,arrived}) {
  const {icon:Icon, title, detail, source, rows} = task;
  const result = <div className="arrival" data-arrived={arrived}>
    <span><b>{title}</b><small>{detail}</small></span><Check size={17}/>
  </div>;
  return <div className="destination" role="group" aria-label="JaNovel 등록 예시" aria-live="polite">
    <header><strong>JaNovel.</strong><ChevronRight size={15}/><Icon size={16}/>{task.destination}</header>
    {source ? <div className="arrival-essay">
      <strong>소담식품 · 1번 문항</strong><p>{source}</p>{result}
    </div> : rows ? <div className="arrival-list">
      <p>{task.list} <b>{rows.length + (arrived ? 1 : 0)}</b></p>
      {result}
      {rows.map(row=><div key={row}><Icon size={16}/>{row}</div>)}
    </div> : <>
      <div className="week">{['월','화','수','목','금','토','일'].map((day,i)=>
        <span key={day}>{day}<b className={day==='금'?'friday':''}>{10+i}</b></span>)}</div>
      <div className="agenda"><time>13:00</time><time>14:00</time><time>15:00</time>{result}</div>
    </>}
  </div>;
}

export function ChatTransfer({waiting}) {
  const [service, setService] = useState('ChatGPT');
  const [task, setTask] = useState(scenarios[0]);
  const {start, request, reply} = task;
  const takeoff = request.length + 8;
  const scene = useScene(takeoff + 1, waiting ? 0 : 72, {timedSteps:takeoff, firstScreen:true});
  const sent = scene.step >= request.length + 3;
  const flying = scene.step === takeoff;
  const arrived = scene.step > takeoff;
  return <div ref={scene.ref} className="transfer" data-paused={scene.paused}>
    <div className="transfer-bar">
      <div role="group" aria-label="연결 예시 선택">{scenarios.map(item=>
        <button key={item.label} aria-pressed={item===task} onClick={()=>{setTask(item);scene.replay();}}>{item.label}</button>)}</div>
      {scene.control}
    </div>
    <div className="transfer-panels">
      <div className="provider-chat" data-sent={sent} data-service={service} role="group" aria-label="외부 AI 대화 예시">
        <header role="group" aria-label="대화할 AI 선택">{Object.entries(services).map(([name,icon])=>
          <button key={name} aria-pressed={name===service} onClick={()=>{setService(name);scene.replay();}}>
            <img src={icon} alt=""/>{name}</button>)}<small>MCP 연결 예시</small></header>
        <div className="chat-scenes" key={task.label+service}>
          <div className="chat-line"><img src={services[service]} alt=""/>{start}</div>
          {sent && <p className="outgoing">{request}</p>}
          {sent && <div className="chat-line"><img src={services[service]} alt=""/>
            {arrived ? reply : <span className="waiting"><i/><i/><i/></span>}</div>}
        </div>
        <div className="composer" aria-hidden="true">
          <Plus size={18}/>{sent ? <span>{service}에 메시지 보내기</span>
            : <b>{request.slice(0,scene.step+4)}<i/></b>}
          <span className="send" data-sent={sent}><ArrowUp size={18}/></span>
        </div>
      </div>
      <div className="air-route" aria-hidden="true">
        <svg viewBox="0 0 112 62" fill="none">
          <path d="M2 34Q56 -2 110 34" stroke="#91afe7" strokeLinecap="round" strokeWidth="1.8" strokeDasharray="1 5"/>
          {flying ? <g className="delivery" onAnimationEnd={scene.finish}>
            <path d="M-21 -14 24 0 -10 1Z" fill="#83aeff"/>
            <path d="M-10 1 24 0 -12 12Z" fill="#173b96"/>
            <path d="M-12 12 -6 4 24 0Z" fill="#a4c8ff"/>
            <path d="M-6 4 24 0 1 17Z" fill="#3667dd"/>
          </g> : <path d="m107 26 3 8-9 1" stroke="#7297d7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>}
        </svg>
      </div>
      <Destination task={task} arrived={arrived}/>
    </div>
  </div>;
}

const notes = [
  ['봉사 일정 조율','활동'],
  ['동아리 신입 모집','동아리'],
  ['축제 대기 시간 단축','행사'],
];

export function ExperienceTransfer() {
  const {ref,step,control,paused} = useScene(16, 340);
  const saved = step>=11;
  return <div ref={ref} className="file-scene" data-paused={paused}>
    <div className="file-stage" role="img" aria-label="경험을 가져와 문항에 연결하는 예시" aria-description="받은 경험 3개 중 2개를 내 경험에 저장하고, 축제 대기 시간 단축을 소담식품 자소서 1번 문항에 선택해요.">
      <div className="folder-back"/>
      {notes.map(([title,label],i)=>{
        const selected = i>0 && step>=5+i*2;
        return <div className={'file-note note-'+i} key={title} data-in={step>i} data-selected={selected} data-saved={saved}>
          <i>{selected && <Check size={14}/>}</i><strong>{title}</strong><small>{label}</small>
        </div>;
      })}
      <div className="folder-front" data-saved={saved}><b>내 경험</b>{saved && <span>2개 저장</span>}</div>
      <div className="question-sheet" data-show={step>=13}>
        <small><FileText size={15}/>소담식품 · 1번 문항</small>
        <strong>불편을 해결한 경험을<br/>들려주세요.</strong>
        <div data-show={step>=15}><Check size={16}/>축제 대기 시간 단축</div>
      </div>
    </div>
    {control}
  </div>;
}

const stages = [['관심','gray'],['작성 중','ochre'],['서류 제출','blue']];
const jobs = [
  ['소담식품','마케팅','마감 D-2'],
  ['봄날여행','인사','마감 D-5'],
  ['한결유통','영업 관리','수시채용'],
  ['다정문구','상품 기획','상시채용'],
];

export function BoardTour() {
  const [list,setList] = useState(false);
  // 카드가 실제로 도착할 때만 열과 건수를 바꾼다. 일시정지 중에는 타이머가 앞서가지 않는다.
  const {ref,step,control,paused,finish} = useScene(1);
  const moved = step===1;
  const lanes = moved ? [[3],[1],[0,2]] : [[3],[0,1],[2]];
  return <div className="board-tour" ref={ref} data-paused={paused}>
    <div className="tour-title">
      <h2>지원 현황</h2>
      <div role="group" aria-label="지원 현황 예시 보기">
        <button aria-pressed={list} onClick={()=>{finish();setList(true);}}><List size={15}/>목록</button>
        <button aria-pressed={!list} onClick={()=>setList(false)}><Columns3 size={15}/>보드</button>
      </div>
      {!list && control}
    </div>
    {list ? <div className="tour-list">{jobs.map(([company,role,schedule],i)=>{
      const [label,color] = stages[lanes.findIndex(lane=>lane.includes(i))];
      return <div key={company}><CompanyInitial company={company}/><strong>{company}</strong>
        <span>{role}</span><span className="tour-date">{schedule}</span><StatusChip color={color}>{label}</StatusChip></div>;
    })}</div> : <div className="tour-board" data-moved={moved}>
      {lanes.map((lane,index)=><div className="tour-lane" key={index}>
        <header><StatusChip color={stages[index][1]}>{stages[index][0]}</StatusChip>{lane.length}개</header>
        {lane.map(id=>{
          const [company,role,schedule] = jobs[id];
          return <div className="tour-job" key={company} data-moving={id===0}
            onAnimationEnd={id===0 && !moved ? event=>{
              if (event.target===event.currentTarget) finish();
            } : undefined}>
            <CompanyInitial company={company}/><strong>{company}</strong>{id===0 && moved ? <Check className="tour-confirmed" size={16}/> : <GripVertical size={14}/>}
            <span>{role}</span><small><CalendarDays size={13}/>{schedule}</small>
            {id===0 && !moved && <Hand className="tour-hand" size={25} aria-hidden="true"/>}
          </div>;
        })}
      </div>)}
    </div>}
    <div className="visually-hidden" aria-live="polite">
      {moved && '소담식품 상태를 작성 중에서 서류 제출로 변경했어요.'}
    </div>
  </div>;
}
