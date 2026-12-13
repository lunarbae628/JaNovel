import React, {useEffect, useRef, useState} from 'react';
import {ArrowUp, BriefcaseBusiness, CalendarDays, Check, ChevronRight, Columns3, FileText, GripVertical, Hand, Inbox, List, Pause, Play, Plus, RotateCcw} from 'lucide-react';
import CompanyInitial from '../components/CompanyInitial.jsx';
import StatusChip from '../components/StatusChip.jsx';
import {tasks} from '../mcp-guide.js';
import chatGPT from '../assets/openai.svg';
import claude from '../assets/claude-color.svg';
import './landing-demos.css';

// 화면에 보이는 동안만 진행한다. 다시 재생하기 전에는 마지막 장면을 유지한다.
function useScene(last, delay, timedSteps = last) {
  const ref = useRef(null);
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reduce, setReduce] = useState(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true);
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => setReduce(motion.matches);
    motion.addEventListener('change', onMotion);
    const threshold = Math.min(.8, window.innerHeight * .75 / ref.current.offsetHeight);
    // 처음에는 장면이 충분히 보일 때 시작하고, 재생 중에는 화면을 완전히 벗어날 때만 멈춘다.
    let started = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= threshold) started = true;
      setVisible(started && entry.isIntersecting);
    }, {threshold:[0,threshold]});
    observer.observe(ref.current);
    return () => {observer.disconnect(); motion.removeEventListener('change', onMotion);};
  }, []);
  const done = step >= last;
  const running = visible && !reduce && !paused && step < timedSteps;
  useEffect(() => {
    if (!running || !delay) return;
    const timer = setInterval(() => setStep(value => value + 1), delay);
    return () => clearInterval(timer);
  }, [running,delay]);
  function replay() {setStep(0); setPaused(false);}
  function finish() {setStep(last); setPaused(false);}
  const label = done ? '다시 재생' : paused ? '재생' : '일시정지';
  const Icon = done ? RotateCcw : paused ? Play : Pause;
  const control = !reduce && <button type="button" className="scene-control" aria-label={label}
    title={label} onClick={done ? replay : () => setPaused(!paused)}><Icon size={16}/></button>;
  return {ref,step:reduce?last:step,control,replay,finish,paused:!visible || paused};
}

const services = {ChatGPT:chatGPT, Claude:claude};
const scenarios = {
  'schedule.add': {
    icon:CalendarDays, title:'소담식품 면접', start:'금요일 오후에는 일정이 없어요.',
    request:'금요일 오후 2시에 소담식품 면접 추가해 줘.', reply:'JaNovel에 면접 일정을 추가했어요.',
  },
  'postings.add': {
    icon:BriefcaseBusiness, title:'소담식품 · 마케팅', start:'소담식품 마케팅 공고는 금요일 마감이고 자소서 문항은 2개예요.',
    request:'맞아. 이대로 JaNovel에 등록해 줘.', reply:'지원 목록에 공고를 등록했어요.',
  },
  'experiences.import': {
    icon:Inbox, title:'축제 대기 시간 단축', detail:'20분에서 5분으로 단축', start:'줄을 둘로 나눠서 대기 시간을 15분이나 줄였네요.',
    request:'그 축제 부스 경험을 JaNovel로 보내 줘.', reply:'축제 부스에서 일한 경험을 보냈어요.',
  },
};

function Destination({task,arrived}) {
  const {icon:Icon, title, detail = task.detail} = scenarios[task.scope];
  const schedule = task.scope==='schedule.add';
  const job = task.scope==='postings.add';
  const result = <div className="arrival" data-arrived={arrived}>
    <span><b>{title}</b><small>{detail}</small></span><Check size={17}/>
  </div>;
  return <div className="destination" role="group" aria-label="JaNovel 등록 예시">
    <header><strong>JaNovel.</strong><ChevronRight size={15}/><Icon size={16}/>{task.destination}</header>
    {schedule ? <>
      <div className="week">{['월','화','수','목','금','토','일'].map((day,i)=>
        <span key={day}>{day}<b className={day==='금'?'friday':''}>{10+i}</b></span>)}</div>
      <div className="agenda"><time>13:00</time><time>14:00</time><time>15:00</time>{result}</div>
    </> : <div className="arrival-list">
      <p>{job?'지원할 공고':'저장할 경험'} <b>{arrived ? 3 : 2}</b></p>
      {result}
      <div><Icon size={16}/>{job?'봄날여행 · 인사':'동아리 신입 모집'}</div>
      <div><Icon size={16}/>{job?'한결유통 · 영업 관리':'봉사 일정 조율'}</div>
    </div>}
  </div>;
}

export function ChatTransfer() {
  const [service, setService] = useState('ChatGPT');
  const [task, setTask] = useState(tasks[0]);
  const {start, request, reply} = scenarios[task.scope];
  const takeoff = request.length + 8;
  const scene = useScene(takeoff + 1, 86, takeoff);
  const sent = scene.step >= request.length + 3;
  const flying = scene.step === takeoff;
  const arrived = scene.step > takeoff;
  return <div ref={scene.ref} className="transfer" data-paused={scene.paused}>
    <div className="transfer-bar">
      <div role="group" aria-label="연결 예시 선택">{tasks.map(item=>
        <button key={item.scope} aria-pressed={item===task} onClick={()=>{setTask(item);scene.replay();}}>{item.label}</button>)}</div>
      {scene.control}
    </div>
    <div className="transfer-panels">
      <div className="provider-chat" data-service={service} role="group" aria-label="외부 AI 대화 예시">
        <header role="group" aria-label="대화할 AI 선택">{Object.entries(services).map(([name,icon])=>
          <button key={name} aria-pressed={name===service} onClick={()=>{setService(name);scene.replay();}}>
            <img src={icon} alt=""/>{name}</button>)}</header>
        <div className="chat-scenes" key={task.scope+service}>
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
