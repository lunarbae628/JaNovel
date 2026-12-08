import React, {useState} from 'react';
import {ArrowDownToLine, Check, Copy, Pause, Play, Send} from 'lucide-react';
import {importGuideSteps} from '../experience-import.js';
import {IconButton} from './UI.jsx';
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
