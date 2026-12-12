import React, {useEffect, useState} from 'react';
import {ArrowDownToLine, Check, Copy, Pause, Play, Send} from 'lucide-react';
import {importGuideSteps} from '../experience-import.js';
import {copyText, IconButton, Notice} from './UI.jsx';
import '../pages/context.css';

export default function ImportGuide() {
  const [paused, setPaused] = useState(false);
  const scenes = [
    ['JaNovel','조회 개선 경험을 정리해 줘',Copy],
    ['쓰던 AI','조회 개선 경험을 정리해 줘',Send],
    ['쓰던 AI','응답 시간 820ms → 140ms',Copy],
    ['내 경험','응답 시간 820ms → 140ms',Check],
  ];
  return <div className={'import-guide' + (paused ? ' paused' : '')}>
    <ol>{scenes.map(([name,text,Icon],index) => <li key={name + index} style={{'--scene':index}}>
      <div className="guide-art" aria-hidden="true"><div className="guide-window">
        <div className="guide-window-bar"><i/><i/><i/><b>{name}</b></div>
        <div className="guide-fragment"><span>{text}</span><Icon size={17}/></div>
        {index===1 && <small>응답 시간 820ms → 140ms</small>}
        {index===3 && <small><ArrowDownToLine size={12}/>프로젝트 · 조회 개선</small>}
      </div></div>
      <span className="guide-caption"><b>{index+1}/4</b>{importGuideSteps[index]}</span>
    </li>)}</ol>
    <IconButton className="guide-control" label={paused ? '안내 재생' : '안내 일시정지'} onClick={() => setPaused(!paused)}>
      {paused ? <Play size={15}/> : <Pause size={15}/>}
    </IconButton>
  </div>;
}

export function ConnectionGuide({onPaste}) {
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/.well-known/oauth-protected-resource/mcp', {
          signal:AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error();
        const {resource} = await response.json();
        const url = new URL(resource);
        if (url.protocol !== 'https:' || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password) {
          setMessage('외부 AI 연결에는 공개 HTTPS 주소가 필요해요. 지금은 답변을 붙여넣어 주세요.');
          return;
        }
        setAddress(url.href);
      } catch {
        if (!controller.signal.aborted) setMessage('서버 주소를 불러오지 못했어요. 잠시 후 다시 열어 주세요.');
      }
    }
    load();
    return () => controller.abort();
  }, []);
  async function copy() {
    try {
      await copyText(address);
      setCopied(true);
      setMessage('');
    } catch {
      setMessage('서버 주소를 선택해 직접 복사해 주세요.');
    }
  }
  return <section className="mcp-guide">
    <h3>내 AI 연결하기</h3>
    <div className="mcp-address">
      <input readOnly aria-label="MCP 서버 주소" value={address} onFocus={event => event.target.select()}
        placeholder={message ? '공개 주소 없음' : '주소 확인 중…'}/>
      <button className="button" disabled={!address} onClick={copy}>
        {copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? '복사했어요' : '서버 주소 복사'}
      </button>
    </div>
    {message && <Notice>{message}</Notice>}
    <details name="mcp-guide">
      <summary>Claude 연결 방법</summary>
      <ol>
        <li>Customize → Connectors에서 + Add → Add custom connector를 선택하세요.</li>
        <li>서버 주소를 붙여넣고 이름을 확인하세요. 인증은 OAuth, 등록은 Automatic registration (DCR)을 고르세요.</li>
        <li>Add를 누르고 JaNovel에서 경험 가져오기를 허용하세요.</li>
      </ol>
    </details>
    <details name="mcp-guide">
      <summary>ChatGPT 연결 방법</summary>
      <ol>
        <li>Plugins에서 + 버튼을 누르고 Add custom MCP server를 선택하세요.</li>
        <li>이름과 설명을 적고 서버 주소를 붙여넣은 뒤 OAuth를 선택하세요.</li>
        <li>안내를 확인하고 Create as a plugin으로 추가하세요. 설치한 뒤 대화에서 선택하고 JaNovel에서 경험 가져오기를 허용하세요.</li>
      </ol>
    </details>
    <p>연결한 AI에 경험을 JaNovel로 보내 달라고 한 뒤 내 경험에서 받은 항목을 확인하세요.</p>
    <button className="button" onClick={onPaste}>답변 붙여넣기</button>
  </section>;
}
