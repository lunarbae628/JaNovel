import React, {useEffect, useId, useRef} from 'react';
import {Check} from 'lucide-react';
import job from '../assets/interview-job.webp';
import culture from '../assets/interview-culture.webp';
import executive from '../assets/interview-executive.webp';
import combined from '../assets/interview-combined.webp';
import './interview-type.css';

const types = [
  ['직무', '직무 역량과 경험', job],
  ['인성', '소통과 협업', culture],
  ['임원', '지원 동기와 포부', executive],
  ['직무·인성', '두 유형을 함께', combined],
];

export default function InterviewTypeField({value, onChange, illustrated = false}) {
  const host = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!illustrated) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let dispose;
    const start = async () => {
      dispose?.();
      dispose = undefined;
      if (reduce.matches) return;
      try {
        const {mountInterviewers} = await import('./interview-characters.js');
        if (host.current && !reduce.matches && !dispose) dispose = mountInterviewers(host.current);
      } catch {
        // 3D를 불러올 수 없는 환경에서도 같은 캐릭터의 정지 그림으로 선택한다.
      }
    };
    start();
    reduce.addEventListener('change',start);
    return () => { reduce.removeEventListener('change',start); dispose?.(); };
  }, [illustrated]);
  return <fieldset className="interview-type">
    <legend>면접 유형{illustrated && <b aria-hidden="true"> *</b>}</legend>
    <div ref={host} className={illustrated ? 'interview-choices' : 'interview-segments'}>
      {types.map(([type,summary,image],index) =>
        <label key={type}>
          <input type="radio" name="interviewType" value={type} checked={value === type} required={illustrated}
            aria-describedby={illustrated ? id+index : undefined} onChange={() => onChange(type)}/>
          {illustrated ? <span className="interview-choice">
            <img alt="" src={image} width="100" height="100"/>
            <strong>{type} 면접</strong>
            <small id={id+index} aria-hidden="true">{summary}</small>
            {value === type && <Check size={21} strokeWidth={3} aria-hidden="true"/>}
          </span> : <span>{type}</span>}
        </label>)}
    </div>
  </fieldset>;
}
