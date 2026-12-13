import React, {useRef, useState} from 'react';
import {dateLabel, Toast} from '../src/components/UI.jsx';
import {undatedDeadlineLabel} from '../src/schedule.js';
import Posting from '../src/pages/Posting.jsx';

export default function PostingPreview({first}) {
  const pending = useRef(null);
  const [result,setResult] = useState(null);
  const [closed,setClosed] = useState(false);
  const [writing,setWriting] = useState(false);
  const [notice,setNotice] = useState(false);
  return <main className="posting-preview">
    <a className="land-logo" href="#/">JaNovel.</a>
    <p>오프라인 미리보기 · 전송과 저장 없이 예시 공고를 불러와요.</p>
    {closed ? <button className="button primary" onClick={()=>setClosed(false)}>공고 추가</button>
      : !result ? <Posting first={first} onClose={()=>setClosed(true)} register={async input=>{pending.current={...input,id:1};return {created:pending.current};}}
      onRegistered={created=>{setResult(created);setNotice(true);}}
      navigate={()=>{setResult(pending.current);setWriting(true);}}
    /> : <article className="posting-welcome">
      <header><div><h2>{result.company}</h2><p>{result.role} · {undatedDeadlineLabel({serverDeadline:result.deadline}) || dateLabel(result.deadline?.date,result.deadline?.time)}</p></div></header>
      <div className="posting-source-card">
        {result.questions.map((q,i)=><label className="field" key={i}>
          <span>{q.prompt}</span>
          {writing && <textarea rows={6} placeholder="작성 중" defaultValue={q.draftBody}/>}
        </label>)}
        <button className="button" onClick={()=>{setWriting(false);setResult(null);setNotice(false);}}>다른 공고 추가</button>
      </div>
    </article>}
    {first && !result && <a className="text-button" href="#/posting">공고 추가 창 보기</a>}
    {notice && <Toast onClose={()=>setNotice(false)}><span>{result.company} 공고를 미리보기에 등록했어요.</span></Toast>}
  </main>;
}
