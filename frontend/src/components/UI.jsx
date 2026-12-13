import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,CircleCheck,ExternalLink,ChevronLeft,ChevronRight,Maximize2,Minimize2,ArrowLeft} from 'lucide-react';
export function IconButton({label,children,className='',...props}){return <button type="button" className={'icon-button '+className} title={label} aria-label={label} {...props}>{children}</button>}
export function PanelGlyph({kind}){const Comp={left:ChevronLeft,right:ChevronRight,expand:Maximize2,shrink:Minimize2}[kind];return <Comp size={18} strokeWidth={1.5} className={kind==='left'||kind==='right'?'panel-chevron':''}/>}
export function BackLink({to, children, className=''}) {
 return <a className={('back-link ' + className).trim()} href={'#' + to}><ArrowLeft size={16} aria-hidden="true"/>{children}</a>;
}
export function ApplyLink({url,onMissing}){return url?<a className="button primary apply-link" href={url} target="_blank" rel="noopener noreferrer">지원하러 가기 <ExternalLink size={14}/></a>:onMissing?<button className="button" onClick={onMissing}>지원 링크 추가 <ExternalLink size={14}/></button>:null}
export function Modal({title,children,onClose,wide=false,className='',showClose=true}){const ref=useRef(null),close=useRef(onClose);useEffect(()=>{close.current=onClose},[onClose]);useEffect(()=>{const previous=document.activeElement;const node=ref.current;const old=document.body.style.overflow;document.body.style.overflow='hidden';(node.querySelector('input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')||node.querySelector('button:not(:disabled)')||node).focus();function key(e){if(e.key==='Escape'){
 if(e.target.closest('[data-dropdown]')?.querySelector('[aria-expanded="true"]'))return;
 e.preventDefault();close.current();
}if(e.key==='Tab'){const all=[...node.querySelectorAll('button:not(:disabled),input:not(:disabled),select,textarea,a[href],[tabindex="0"]')].filter(n=>n.tabIndex>=0&&n.offsetParent!==null);const first=all[0],last=all.at(-1);if(!first){e.preventDefault();return;}if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}}node.addEventListener('keydown',key);return()=>{document.body.style.overflow=old;node.removeEventListener('keydown',key);previous?.focus?.()};},[]);return createPortal(<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section ref={ref} tabIndex={-1} className={'modal '+(wide?'wide ':'')+className} role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><h2>{title}</h2>{showClose&&<IconButton label="닫기" onClick={onClose}><X size={18}/></IconButton>}</div>{children}</section></div>,document.body)}
export function Field({label,children,hint}){return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>}
export function Notice({children,type='info'}){return <p role={type==='error'?'alert':'status'} className={'notice '+type}>{children}</p>}
export function Toast({children,onClose}) {
  const dismiss = useRef(onClose);
  const [hovered,setHovered] = useState(false);
  const [focused,setFocused] = useState(false);
  useEffect(()=>{dismiss.current=onClose;},[onClose]);
  useEffect(()=>{
    if (hovered || focused) return;
    const timer = setTimeout(()=>dismiss.current(),7000);
    return ()=>clearTimeout(timer);
  },[hovered,focused]);

  return <div className="toast" role="status"
    onPointerMove={event=>{if(event.pointerType==='mouse') setHovered(true);}} onPointerLeave={()=>setHovered(false)}
    onFocus={()=>setFocused(true)} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) setFocused(false);}}>
    <CircleCheck size={19} aria-hidden="true"/>{children}
    <IconButton label="알림 닫기" onClick={onClose}><X size={16}/></IconButton>
  </div>;
}
export function Empty({title,children,action}){return <div className="empty"><h2>{title}</h2>{children&&<p>{children}</p>}{action}</div>}
export function useHashRoute(){const read=()=>{
  const raw = location.hash.slice(1) || '/';
  // MCP 공고 등록 결과의 주소도 기존 지원 건 상세 화면에서 연다.
  if (/^\/applications\/[1-9]\d*$/.test(raw)) return raw.replace('/applications/', '/application/');
  // 중첩된 인가 주소는 URLSearchParams가 한 번만 디코딩한다.
  return /^\/(connect|login|signup)\?/.test(raw) ? raw : decodeURI(raw);
};const[path,setPath]=useState(read);useEffect(()=>{const sync=()=>setPath(read());addEventListener('hashchange',sync);return()=>removeEventListener('hashchange',sync)},[]);return[path,(p)=>{location.hash=p;setPath(p)}];}
export async function copyText(text){if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return;}const node=document.createElement('textarea');node.value=text;node.style.position='fixed';node.style.opacity='0';document.body.appendChild(node);node.select();const ok=document.execCommand('copy');node.remove();if(!ok)throw Error('COPY_FAILED');}
export const dateLabel=(date,time='')=>{if(!date)return'날짜 미정';const d=new Date(date+'T12:00:00');return `${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')} (${['일','월','화','수','목','금','토'][d.getDay()]})${time?' '+time:''}`;};
export function RecordForm({title,onSubmit,onCancel,defaultName='',defaultDescription='',submitLabel='만들기',error='',pending=false}){const[name,setName]=useState(defaultName),[description,setDescription]=useState(defaultDescription);return <form onSubmit={e=>{e.preventDefault();if(!pending)onSubmit(name,description)}}><Field label="이름"><input autoFocus disabled={pending} value={name} maxLength={100} onChange={e=>setName(e.target.value)} placeholder={title}/></Field><Field label="설명"><textarea disabled={pending} value={description} maxLength={2000} onChange={e=>setDescription(e.target.value)} rows={3} placeholder="변경한 내용이나 이유"/></Field>{error&&<Notice type="error">{error}</Notice>}<div className="form-actions"><button type="button" className="button" disabled={pending} onClick={onCancel}>취소</button><button className="button primary" type="submit" disabled={pending}>{pending?'저장 중…':submitLabel}</button></div></form>}
