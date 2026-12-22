import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowRight, BookOpen, BriefcaseBusiness, Camera, Check, ChevronRight, Circle, CircleCheck, Download, FilePenLine, Folder, Inbox, NotebookText, RotateCcw, ShieldCheck, Undo2} from 'lucide-react';
import janovelAI from '../src/assets/janovel-ai.svg';
import '../src/loading.css';
import '../src/styles.css';
import '../src/career.css';
import '../src/workspace.css';
import '../src/pages/context.css';
import '../src/components/experience-selection-preview.css';
import {asExperience, experienceFields, groupExperiences} from '../src/experiences.js';
import {relatedExperiences} from '../src/experience-recommend.js';
import {acceptItems, exampleDraft, nextStep, posting} from './flow.js';
import ImportFlow from './ImportFlow.jsx';
import '../src/components/import-tutorial.css';
import {useRoute} from '../src/navigation.js';
import {AccountPage} from '../src/pages/Auth.jsx';
import PostingPreview from './PostingPreview.jsx';
import InterviewPreview from './InterviewPreview.jsx';
import Landing from '../src/pages/Landing.jsx';
import '../src/product.css';
import './preview.css';

function Home({saved, drafts, open, start, pending}) {
  const count=drafts.filter(d=>d.text.trim()).length;
  const steps=[
    ['공고 등록',true],['경험 가져오기',saved.length>0],
    ['자소서 작성',count>0],['스냅샷 남기기',drafts.some(d=>d.snapshots.length)],
  ];
  return <>
    <div className="row"><h1>지원 현황</h1><div className="row"><a className="button" href="#/interviews" target="_blank" rel="noopener noreferrer">면접 준비</a><a className="button" href="#/posting" target="_blank" rel="noopener noreferrer">공고 추가</a></div></div>
    <section className="welcome box">
      <div><div className="kicker"><BookOpen/>JaNovel 시작하기</div>
        <h2>{steps.every(([,done])=>done)?'첫 작성 기록을 남겼어요.':!saved.length?'첫 자소서에 쓸 경험을 준비하세요.':!count?'가져온 경험으로 자소서를 써 보세요.':'지금 쓴 글을 스냅샷으로 남겨 보세요.'}</h2>
        <button className="button primary" onClick={()=>saved.length?open('write'):start()}>
          {saved.length?'이어서 쓰기':pending?'받은 경험 확인':'경험 가져오기'}<ArrowRight size={16}/></button></div>
      <ol>{steps.map(([label,done])=><li key={label} className={done?'done':''}>
        {done?<CircleCheck size={18}/>:<Circle size={18}/>} {label}</li>)}</ol>
    </section>
    <section className="job box"><div className="company"><span>소</span><div><h2>{posting.company}</h2>{posting.role}</div></div>
      <div><b>작성한 문항 {count} / 2</b><div className="progress">{drafts.map((d,i)=><i key={i} className={d.text.trim()?'done':''}/>)}</div></div>
      <button className="text-button" onClick={()=>open('write')}>자소서 열기<ChevronRight size={16}/></button>
    </section>
  </>;
}

function Library({saved,open,start,pending,provider}) {
  return <>
    <div className="row library-title"><h1>내 경험</h1>
      {provider&&<span className="kicker connected"><CircleCheck/>{provider} 연결됨</span>}</div>
    {pending>0&&saved.length>0&&<button className="experience-inbox" onClick={start}><Inbox size={17}/>받은 경험 {pending}개<span>확인하기</span></button>}
    {saved.length?<>
      <div className="row library-actions"><p>총 {saved.length}개 항목</p>
        <div className="row">{!pending&&<button className="button" onClick={start}><Download size={15}/>가져오기</button>}
          <button className="button primary" onClick={()=>open('write')}>자소서로 돌아가기<ArrowRight size={15}/></button></div></div>
      <div className="context-collections overview">{groupExperiences(saved).map(group=>
        <section className={'context-collection category-'+group.category} key={group.category}>
          <header><span className="context-symbol"><Folder size={19}/></span><h2>{group.label}</h2><span>{group.items.length}개</span></header>
          {group.items.map(item=><details className="library-item" key={item.clientId}>
            <summary><strong>{item.title}</strong><p>{item.result||item.content||item.action}</p></summary>
            {experienceFields(item.category).slice(1).filter(([key])=>item[key]).map(([key,label])=>
              <p key={key}><b>{label}</b>　{item[key]}</p>)}</details>)}
        </section>)}</div></>:<div className="welcome box"><div>
        <h2>{pending?'받은 경험 '+pending+'개를 확인해 주세요.':'쓰던 AI와 나눈 대화를 자소서 소재로.'}</h2>
        <button className="button primary" onClick={start}>{pending?'저장할 경험 고르기':'경험 가져오기'}<ArrowRight size={16}/></button>
      </div></div>}
  </>;
}

function Writer({question,select,draft,update,saved,start,pending,recent}) {
  const q=posting.questions[question];
  const recommended=relatedExperiences(saved.map(asExperience),posting,q);
  const sorted=[...new Set([...recommended.map(r=>r.experience.id),...saved.map(item=>item.clientId)])];
  const [ids,setIds]=useState(()=>[sorted.find(id=>recent.includes(id))||sorted[0]].filter(Boolean));
  const [manual,setManual]=useState(false);
  const [viewing,setViewing]=useState(null);
  const editing=manual||draft.text.length>0;
  const body=viewing===null?draft.text:draft.snapshots[viewing];
  return <>
    <div className="row library-title"><div><div className="kicker">{posting.company} · {posting.role}</div><h1>자소서 작성</h1></div>
      {(saved.length>0||editing)&&<button className="button" onClick={start}><Download size={16}/>{pending?'받은 경험 '+pending+'개':'경험 가져오기'}</button>}</div>
    <section className="box writer">
      <nav aria-label="자소서 문항">{posting.questions.map((row,i)=>
        <button key={i} aria-pressed={question===i} onClick={()=>select(i)}>Q{i+1}</button>)}</nav>
      {recent.length>0&&<div role="status" className="saved"><CircleCheck size={16}/>내 경험에 {recent.length}개를 저장했어요.</div>}
      <div className="row question"><h2>{q.prompt}</h2><span>{Array.from(body).length} / {q.limit}자</span></div>
      {!editing&&viewing===null?<div className="draft-starter">
        {saved.length?<><h3>어떤 경험으로 쓸까요?</h3>
          <div className="draft-starter-grid">{sorted.map(id=>{
            const item=saved.find(s=>s.clientId===id);
            const selected=ids.includes(id);
            const match=recommended.find(r=>r.experience.id===id);
            return <button key={id} className="draft-starter-card" aria-pressed={selected}
              onClick={()=>setIds(selected?ids.filter(k=>k!==id):[...ids,id])}>
              <span className="experience-check">{selected&&<Check size={13}/>}</span>
              <strong>{item.title}</strong><span className="draft-starter-summary">{item.result||item.content||item.action}</span>
              {!!match?.reasons.length&&<span className="experience-reasons">일치 {match.reasons.map(r=><i key={r}>{r}</i>)}</span>}
            </button>;
          })}</div></>:<h3>이 문항에 쓸 경험을 가져와 볼까요?</h3>}
        <div className="row"><button className="text-button" onClick={()=>setManual(true)}>직접 쓰기</button>
          {saved.length?<button className="button primary" disabled={!ids.length}
            onClick={()=>update({text:exampleDraft(saved,ids),used:ids})}><img src={janovelAI+'#inverse'} width="18" height="18" alt=""/>경험 {ids.length}개로 초안 만들기</button>
          :<button className="button primary" onClick={start}>{pending?'받은 경험 '+pending+'개':'경험 가져오기'}<ArrowRight size={15}/></button>}</div>
      </div>:<>
        {viewing!==null?<div className="row note"><b>스냅샷 {viewing+1}</b><button onClick={()=>setViewing(null)}>작성 중인 글로 돌아가기</button></div>
          :draft.used.length>0?<div className="row note"><span><img src={janovelAI} width="16" height="16" alt=""/>초안 예시 · {saved.filter(s=>draft.used.includes(s.clientId)).map(s=>s.title).join(', ')}</span>
            {body===exampleDraft(saved,draft.used)&&<button onClick={()=>{setManual(false);update({text:'',used:[]});}}><Undo2 size={15}/>되돌리기</button>}</div>:null}
        <textarea className="essay" aria-label="자소서 본문" placeholder="이곳에 직접 작성해 보세요." readOnly={viewing!==null}
          value={body} onChange={e=>{setManual(true);update({text:e.target.value});}}/>
        <div className="row records"><div>{!draft.text&&manual&&<button className="text-button" onClick={()=>setManual(false)}>경험 고르기</button>}
          {draft.snapshots.map((s,i)=><button className="snap" key={i} onClick={()=>setViewing(i)}>스냅샷 {i+1}</button>)}</div>
          <button className="button primary" disabled={viewing!==null||!body.trim()||body===draft.snapshots.at(-1)}
            onClick={()=>update({snapshots:[...draft.snapshots,body]})}><Camera size={16}/>스냅샷 남기기</button></div>
      </>}
    </section>
  </>;
}

const pages=[['home','지원 현황',BriefcaseBusiness],['library','내 경험',NotebookText],['write','자소서 작성',FilePenLine]];
function App(){
  const [view,setView]=useState('home');
  const [stage,setStage]=useState('choose');
  const [provider,setProvider]=useState(null);
  const [inbox,setInbox]=useState([]);
  const [saved,setSaved]=useState([]);
  const [question,setQuestion]=useState(0);
  const [recent,setRecent]=useState([]);
  function select(i){setQuestion(i);setRecent([]);}
  const [drafts,setDrafts]=useState(()=>posting.questions.map(()=>({text:'',used:[],snapshots:[]})));
  function open(page,ids=[]){
    setRecent(ids);
    setStage('');
    setView(page);
    window.scrollTo(0,0);
  }
  function start(){setStage(nextStep(inbox,provider));}
  function save(items,ids,paste){
    const result=acceptItems(items,ids,saved);
    setSaved(result.saved);
    if(!paste)setInbox(result.inbox);
    open('write',ids);
  }
  function update(change){
    if(recent.length)setRecent([]);
    setDrafts(drafts.map((item,i)=>i===question?{...item,...change}:item));
  }
  const common={saved,pending:inbox.length,start,open};
  return <div className="career-layout demo">
    <aside className="career-sidebar">
      <div className="career-brand"><button className="career-wordmark" onClick={()=>open('home')}>JaNovel.</button></div>
      <nav>{pages.map(([id,label,Icon])=><button key={id} aria-current={!stage&&view===id?'page':undefined}
        onClick={()=>open(id)}><Icon size={18}/>{label}{id==='library'&&!!inbox.length&&<b>{inbox.length}</b>}</button>)}</nav>
      <div className="career-account"><button onClick={()=>{location.hash="/";}}><RotateCcw size={16}/>처음부터 보기</button></div>
    </aside>
    <main className="career-main">
      <div className="preview-caption"><ShieldCheck size={15}/>오프라인 미리보기<span>실제 연결과 저장은 하지 않아요.</span></div>
      {stage?<ImportFlow initial={stage} provider={provider} setProvider={setProvider} saved={saved} inbox={inbox} setInbox={setInbox}
        question={question} onSave={save} onClose={()=>open(view==='home'&&inbox.length?'library':view)}/>:
        <div className="career-content">
          {view==='home'?<Home {...common} drafts={drafts}/>:view==='library'?<Library {...common} provider={provider?.name}/>:
            <Writer key={question} {...common} question={question} select={select} recent={recent} draft={drafts[question]} update={update}/>}
        </div>}
    </main>
  </div>;
}
function Preview() {
  const [route,navigate] = useRoute();
  React.useEffect(() => {window.scrollTo(0,0);}, [route]);
  if (route === '/posting' || (!location.hash && document.body.hasAttribute('data-posting'))) return <PostingPreview key={route} first={route!=='/posting'}/>;
  if (route.startsWith('/interviews') || /^\/(application|write)\//.test(route) || (!location.hash && document.body.hasAttribute('data-interview'))) {
    return <InterviewPreview route={route} navigate={navigate}/>;
  }
  if (route === '/demo') return <App/>;
  if (route === '/login' || route === '/signup') {
    const signup = route === '/signup';
    return <AccountPage signup={signup} switchPath={signup?'#/login':'#/signup'}>
      <button className="oauth-google" onClick={()=>navigate('/demo')}>예시 계정으로 둘러보기<ArrowRight size={17}/></button>
      <p className="notice">오프라인 미리보기에서는 계정을 만들지 않아요.</p>
    </AccountPage>;
  }
  return <Landing/>;
}
createRoot(document.getElementById('root')).render(<Preview/>);
