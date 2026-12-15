import React, {useEffect, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, Check, CircleCheck, ClipboardPaste, Copy, Loader2, Send, ShieldCheck} from 'lucide-react';
import {copyText, Notice} from '../src/components/UI.jsx';
import {PreviewItems} from '../src/components/ImportPreview.jsx';
import {importPrompt, isDuplicate, parseImport} from '../src/experience-import.js';
import {GuideIntro, ProviderChoices, SetupSteps, TaskExamples, Tutorial, providers} from '../src/components/ImportTutorial.jsx';
import {requestPrompt, tasks} from '../src/mcp-guide.js';
import {defaultScopes, workScopes} from '../src/mcp-api.js';
const address='https://janovel.example/mcp';
import {samples} from './flow.js';

const example=JSON.stringify({items:samples},null,2);

function CopyButton({value,label}) {
  const [feedback,setFeedback]=useState('');
  useEffect(()=>{
    if(!feedback)return;
    const timer=setTimeout(()=>setFeedback(''),2200);
    return ()=>clearTimeout(timer);
  },[feedback]);
  async function copy(){
    try{await copyText(value);setFeedback('복사했어요');}
    catch{setFeedback('직접 선택해 주세요');}
  }
  return <button className="copy-btn" onClick={copy} aria-live="polite">{feedback==='복사했어요'?<Check/>:<Copy/>}{feedback||label}</button>;
}

function Review({items, saved, paste, onSave, onClose, onBack, question}) {
  const [ids,setIds]=useState(()=>items.filter(item=>!isDuplicate(item,saved)).map(item=>item.clientId));
  return <div className="review box import-preview">
    <h1>{paste?'답변 미리보기':'받은 경험'}</h1>
    <p className="import-hint">{paste?'저장할 경험을 선택하세요.':'선택하지 않은 항목은 받은 경험에 남아요.'}</p>
    <PreviewItems items={items} existing={saved} selected={ids} setSelected={setIds}/>
    <footer className="row">
      <button className="text-button" onClick={paste?onBack:onClose}>{paste?'이전':'나중에'}</button>
      <button className="button primary" disabled={!ids.length} onClick={()=>onSave(items,ids,paste)}>
        {ids.length}개 저장하고 {question+1}번 문항으로<ArrowRight size={16}/></button>
    </footer>
  </div>;
}

export default function ImportFlow({initial,provider,setProvider,saved,inbox,setInbox,onSave,onClose,question}) {
  const [stage,go]=useState(initial);
  const [name,setName]=useState(provider?.name);
  const [permitted,permit]=useState(provider?.scopes ?? defaultScopes(Object.keys(workScopes)));
  const [scope,setScope]=useState(permitted[0]);
  const task=tasks.find(item=>item.scope===scope);
  const prompt=requestPrompt(task,[permitted]);
  const [result,showResult]=useState(false);
  const [text,setText]=useState('');
  const [parsed,setParsed]=useState(null);
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const heading=useRef(null);
  const info=providers[name];
  useEffect(()=>{
    window.scrollTo(0,0);
    heading.current?.focus({preventScroll:true});
  },[stage]);
  useEffect(()=>{
    if(!sending)return;
    const timer=setTimeout(()=>{
      setInbox(samples.map((item,i)=>({...item,clientId:crypto.randomUUID(),id:i+1})));
      setSending(false);
      go('review');
    },750);
    return ()=>clearTimeout(timer);
  },[sending,setInbox]);
  function preview(){
    const data=parseImport(text);
    if(!data.items.length){setError('읽을 수 있는 경험이 없어요. 요청 문구로 받은 답변 전체를 넣어 주세요.');return;}
    setParsed(data.items);
    go('review');
  }
  const back=target=><button className="back" onClick={()=>go(target)}><ArrowLeft size={15}/>이전</button>;
  const pasteLink=<button className="paste-link" onClick={()=>go('paste')}><ClipboardPaste size={16}/>연결 없이 답변 붙여넣기</button>;
  return <div className="flow-body import-tutorial" ref={heading} tabIndex={-1} onKeyDown={e=>{if(e.key==='Escape')onClose();}}>
    {stage==='review'?<Review items={parsed||inbox} saved={saved} paste={!!parsed} onSave={onSave}
      question={question} onClose={onClose} onBack={()=>go('paste')}/>:
    stage==='paste'?<div className="box paste">
      {back('choose')}
      <h1>AI 답변 붙여넣기</h1>
      <p>요청 문구를 쓰던 AI에 보내고 답변을 여기에 붙여넣으세요.</p>
      <div className="copy-block"><CopyButton value={importPrompt} label="요청 문구 복사"/>
        <details><summary>요청 내용 보기</summary><p>{importPrompt}</p></details></div>
      <div className="row"><label htmlFor="answer">AI 답변</label><button className="text-button" onClick={()=>{setText(example);setError('');}}>예시 답변 넣기</button></div>
      <textarea id="answer" rows={7} placeholder="AI의 답변 전체를 붙여넣어 주세요." value={text} onChange={e=>{setText(e.target.value);setError('');}}/>
      {error&&<Notice type="error">{error}</Notice>}
      <footer className="row"><button className="text-button" onClick={onClose}>취소</button>
        <button className="button primary" disabled={!text.trim()} onClick={preview}>미리보기<ArrowRight size={16}/></button></footer>
    </div>:
    <Tutorial task={task} address={address} key={stage} stage={stage} name={name}>
      {(frame,selectFrame)=><>
        {stage==='choose'&&<GuideIntro>
          <ProviderChoices preview onChoose={service=>{
            setName(service);
            const known=service===provider?.name;
            const scopes=known?provider.scopes:defaultScopes(Object.keys(workScopes));
            permit(scopes);setScope(scopes[0]);showResult(false);
            go(known?'request':'connect');
          }}/>
          <div className="guide-alternatives">{pasteLink}<button className="defer" onClick={onClose}>나중에</button></div>
        </GuideIntro>}
        {stage==='connect'&&<>
          {back('choose')}
          <h1>{name}에 JaNovel 추가</h1>
          <p>{name==='Claude'?'이름과 주소가 입력된 추가 화면을 열어요.':'주소를 복사하고 플러그인 설정을 열어요.'} 지금은 예시로 진행해요.</p>
          <SetupSteps name={name} frame={frame} selectFrame={selectFrame}/>
          <button className="button primary" onClick={()=>go('consent')}>허용할 작업 고르기<ArrowRight size={16}/></button>
          {pasteLink}
        </>}
        {stage==='consent'&&<>
          {back('connect')}
          <h1>{name}에 JaNovel 연결</h1>
          <p>돌아갈 주소　<b>{info.domain}</b></p>
          <div className="scope-list">{Object.entries(workScopes).map(([id,[title,description]])=>
            <label className="permission" key={id}><input type="checkbox" checked={permitted.includes(id)}
              onChange={e=>permit(e.target.checked ? [...permitted,id] : permitted.filter(item=>item!==id))}/>
              <span><b>{title}</b>{description}</span></label>)}</div>
          <div className="security"><ShieldCheck size={18}/>선택한 작업에 필요한 자료를 AI가 읽고 변경할 수 있어요.</div>
          <button className="button primary" disabled={!permitted.length} onClick={()=>{
            setProvider({name,scopes:permitted});setScope(permitted[0]);go('request');
          }}>연결하기</button>
          <button className="defer" onClick={onClose}>취소</button>
        </>}
        {stage==='request'&&<>
          <div className="kicker connected"><CircleCheck/>{name} 연결 예시</div>
          <h1>{name}에 보낼 첫 요청</h1>
          <p>허용한 작업을 골라 예시를 보내 보세요.</p>
          <TaskExamples task={task} prompt={prompt} scopes={permitted} disabled={sending}
            onChange={item=>{setScope(item.scope);showResult(false);}}>
            <CopyButton value={prompt} label="요청 문구 복사"/>
          </TaskExamples>
          {result && <Notice>예시 · {task.destination} · {task.title}<br/>{task.detail}</Notice>}
          <button className="button primary" disabled={sending}
            onClick={()=>scope==='experiences.import'?setSending(true):showResult(true)}>
            {sending?<><Loader2 className="spin"/>경험을 받고 있어요</>:<>예시 보내기<Send size={16}/></>}</button>
          <button className="defer" disabled={sending} onClick={()=>go('choose')}>다른 AI 또는 답변 붙여넣기</button>
          <button className="defer" disabled={sending} onClick={onClose}>닫기</button>
        </>}
      </>}
    </Tutorial>}
  </div>;
}
