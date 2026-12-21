import React, {useLayoutEffect, useRef, useState} from 'react';
import {ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, CircleUserRound, Copy, ExternalLink,
  Globe, HelpCircle, Link2, LogOut, Monitor, MousePointer2, Package, Plus, Search, Settings, ShieldCheck, X} from 'lucide-react';
import {installUrl} from '../mcp-guide.js';
import {defaultScopes, workScopes} from '../mcp-api.js';

const permissions = Object.keys(workScopes);
const checked = defaultScopes(permissions);

export function DeviceSwitch({desktop=false, onDevice}) {
  return <div className="guide-device" role="group" aria-label="사용 환경">
    <button type="button" aria-pressed={!desktop} onClick={()=>onDevice(false)}><Globe/>웹</button>
    <button type="button" aria-pressed={desktop} onClick={()=>onDevice(true)}><Monitor/>데스크톱 앱</button>
  </div>;
}

function stepsFor(name, desktop, manual) {
  const permission = ['permission','허용할 작업 고르기',
    '앱 이름과 돌아갈 주소를 확인하고 계속 쓸 작업과 새 작업을 모두 골라 ‘연결’을 누르세요.'];
  if (name==='Claude') return [
    ...(desktop || manual ? [
      ['connector','사용자 지정 커넥터 추가','Plugins에서 + Add → Add custom connector를 선택하세요. Customize 메뉴가 보이면 Connectors로 들어가세요.'],
      ['url','서버 주소 붙여넣기','JaNovel 서버 주소를 경로 끝의 /mcp까지 붙여넣고 Continue를 누르세요.'],
    ] : [
      ['url','자동 입력된 주소 확인하기','링크로 입력된 주소가 아래 주소와 같은지 확인하고 Continue를 누르세요. 로그인 후 창이 사라졌다면 다시 열어 주세요.'],
    ]),
    ['registration','인증 방식 선택하기','이름은 JaNovel, 로그인 방식은 OAuth로 설정하세요. Automatic registration (DCR)을 선택하고 Add를 누르세요. Connect가 보이면 눌러 주세요.'],
    permission,
  ];
  return [
    ...(desktop ? [
      ['profile','내 프로필에서 설정 열기','ChatGPT 왼쪽 아래의 프로필을 누른 뒤 메뉴에서 ‘설정’을 선택하세요.'],
      ['settings','통합에서 플러그인 찾기','설정 왼쪽 목록을 내려 ‘통합’ 아래의 ‘플러그인’을 선택하세요.'],
    ] : []),
    ['plugins','사용자 지정 MCP 서버 추가하기',`플러그인 오른쪽 위의 ‘${desktop?'추가':'+'}’를 누르고 ‘사용자 지정 MCP 서버 추가’를 선택하세요.`],
    ['server','JaNovel 주소 입력하기','이름은 JaNovel로 적고 ‘서버 URL’에 아래 주소를 붙여넣으세요. 인증은 OAuth를 선택하세요.'],
    ['risk','위험 안내 확인하기','주소와 위험 안내를 확인한 뒤 신뢰할 수 있으면 동의하고 ‘플러그인으로 생성’을 누르세요. 검색된 도구와 권한을 살펴보고 설치하세요.'],
    permission,
  ];
}

function Highlight({children}) {
  return <div className="guide-highlight">{children}<MousePointer2 className="guide-pointer" size={21}/></div>;
}

// 설명용 화면에는 실제 계정 정보나 동작하는 외부 앱 컨트롤을 넣지 않는다.
function Screen({id, name, address, domain, desktop}) {
  switch (id) {
    case 'profile': return <div className="mock-menu">
      <strong><CircleUserRound/>내 계정</strong>
      <span><CircleUserRound/>프로필</span>
      <Highlight><Settings/>설정</Highlight>
      <span><HelpCircle/>도움말</span><span><LogOut/>로그아웃</span>
    </div>;
    case 'settings': return <div className="mock-menu">
      <span className="mock-field"><Search/>검색</span>
      <span>개인 맞춤 설정</span><small>통합</small>
      <Highlight><Package/>플러그인</Highlight><span>비밀번호</span>
    </div>;
    case 'plugins': return <>
      <div className="mock-toolbar">플러그인 <b>{desktop?<>추가 <ChevronDown/></>:<Plus/>}</b></div>
      <div className="mock-menu mock-popup">
        <span><Package/>플러그인 만들기</span><span><Plus/>마켓플레이스 추가</span>
        <span>플러그인 압축 파일 업로드</span><Highlight><Link2/>사용자 지정 MCP 서버 추가</Highlight>
        <span>스킬 녹화하기</span>
      </div>
    </>;
    case 'server': return <>
      <strong>사용자 지정 MCP 서버 추가 <X/></strong>
      <small>이름</small><div className="mock-field">JaNovel</div>
      <small>서버 URL</small><Highlight>{address}</Highlight>
      <small>인증</small><div className="mock-field">OAuth<ChevronDown/></div>
    </>;
    case 'risk': return <>
      <strong>사용자 지정 MCP 서버 추가 <X/></strong>
      <div className="mock-field">OAuth</div>
      <div className="mock-warning">사용자 지정 MCP 서버에는 위험이 따릅니다.</div>
      <span><Check/>이해했으며 계속 진행하겠습니다</span>
      <Highlight>플러그인으로 생성</Highlight>
    </>;
    case 'connector': return <>
      <div className="mock-toolbar">Plugins <b><Plus/>Add</b></div>
      <div className="mock-menu mock-popup"><Highlight><Link2/>Add custom connector</Highlight></div>
    </>;
    case 'url': return <>
      <strong>Add custom connector<X/></strong>
      <small>Remote MCP server URL</small>
      <Highlight>{address}</Highlight><b className="mock-submit">Continue</b>
    </>;
    case 'registration': return <>
      <strong>Add custom connector<X/></strong>
      <small>Name</small><div className="mock-field">JaNovel</div>
      <small>Sign-in method</small><div className="mock-field">OAuth<ChevronDown/></div>
      <Highlight>Automatic registration (DCR)</Highlight><b className="mock-submit">Add</b>
    </>;
    case 'permission': return <>
      <strong><ShieldCheck/>{name}에 JaNovel 연결</strong>
      <span>돌아갈 주소 <strong>{domain}</strong></span>
      <small>허용할 작업</small>
      <div className="permission-options">{permissions.map(scope=>
        <span key={scope}>{checked.includes(scope)?<Check/>:<i/>}{workScopes[scope][0]}</span>
      )}</div>
      <Highlight>연결</Highlight>
    </>;
  }
}

export default function ConnectionSetup({name, provider, address, desktop, onDevice, heading, back, paste,
  onFinish, onOpenWeb, copyState, onCopy, preview=false, connected=false}) {
  const next = useRef(null);
  const canvas = useRef(null);
  const [index,setIndex] = useState(0);
  const [manual,setManual] = useState(false);
  const url = !preview && installUrl(name,address);
  const steps = stepsFor(name,desktop,manual || (!url && !preview));
  const [id,title,help] = steps[index];
  const last = index===steps.length-1;
  const claude = name==='Claude';
  useLayoutEffect(()=>{
    const modal = canvas.current.closest('.modal');
    if (modal && canvas.current.getBoundingClientRect().top<modal.getBoundingClientRect().top) modal.scrollTop=0;
  }, [id,desktop]);
  function switchDevice(value) {
    if (value===desktop) return;
    setIndex(0);
    setManual(false);
    onDevice(value);
  }

  return <div className="box intro connection-setup">
    <aside ref={canvas} className="setup-canvas" aria-label="연결 방법 예시">
      <div className="setup-caption"><img src={provider.icon} alt=""/>{name} · {desktop?'데스크톱 앱':'웹'}<small>화면 예시</small></div>
      <div className={'setup-window scene-'+id} role="img" aria-label={name+' 설정 예시 · '+title} key={id}>
        <Screen id={id} name={name} domain={provider.domain} desktop={desktop} address={url || preview ? address : '공개 MCP 서버 주소'}/>
      </div>
    </aside>
    <section className="instructions">
      <div className="guide-tools">{back}
        {url && <a href={url} target="_blank" rel="noopener noreferrer" onClick={()=>{
          switchDevice(false);
          if (manual) {setManual(false);setIndex(0);}
          onOpenWeb();
        }}>{desktop?'웹에서 열기':claude?'추가 화면 열기':'주소 복사하고 열기'}<ExternalLink size={14}/></a>}
      </div>
      <h1 ref={heading} tabIndex={-1}>{name}에 JaNovel 추가</h1>
      <DeviceSwitch desktop={desktop} onDevice={switchDevice}/>
      <div className="setup-step" aria-live="polite" aria-atomic="true">
        <div className="setup-progress"><span>{index+1} / {steps.length}</span>
          {steps.map(([key],i)=><i key={key} className={i<=index?'filled':''}/>)}
        </div>
        <h2>{title}</h2>
        <p>{help}</p>
      </div>
      {preview ? <p className="setup-note">연습용 예시예요. 실제 계정에는 연결되지 않아요.</p>
        : !url ? <p className="setup-note warning" role="status">{address?'Claude 연결에는 기본 HTTPS 포트(443)가 필요해요.':'연결에 필요한 공개 HTTPS 주소를 확인할 수 없어요.'}</p>
        : <>
          <div className="address">
            <input readOnly aria-label="MCP 서버 주소" value={address} onFocus={event=>event.target.select()}/>
            <button type="button" className="copy-btn" onClick={onCopy}>
              {copyState==='copied'?<Check/>:<Copy/>}서버 주소 복사
            </button>
          </div>
          {copyState && <p className={'setup-note'+(copyState==='copied'?'':' warning')} role="status">
            {copyState==='copied'?'서버 주소를 복사했어요.':copyState==='autoFailed'?'자동 복사를 못 했어요. 주소를 직접 복사하세요.':'주소를 직접 선택해 복사하세요.'}
          </p>}
          {claude && !desktop && !manual && index===0 && <div className="setup-fallback">
            자동 입력이 안 되나요? <button type="button" onClick={()=>{next.current.focus();setManual(true);}}>직접 입력하기</button>
          </div>}
          {id==='plugins' && <p className="setup-note">메뉴가 없다면 {desktop?'웹에서 열어 보거나 ':''}계정과 조직의 플러그인 생성 권한을 확인하세요.</p>}
          {last && <p className="setup-note">이 예시를 넘겨도 실제 연결은 진행되지 않아요.</p>}
        </>}
      <div className="setup-nav">
        {connected && !index ? <button type="button" className="button" onClick={onFinish}>요청 예시 보기</button>
        : <button type="button" className="button" disabled={!index} onClick={()=>{
          if (index===1) next.current.focus();
          setIndex(index-1);
        }}><ChevronLeft size={15}/>이전 단계</button>}
        {last ? <button type="button" className="button primary" onClick={onFinish}>
          {preview?'허용할 작업 고르기':connected?'요청 예시 보기':'첫 요청 준비하기'}<ArrowRight size={15}/></button>
          : <button type="button" ref={next} className="button primary" onClick={()=>setIndex(index+1)}>다음 단계<ChevronRight size={15}/></button>}
      </div>
      {paste}
    </section>
  </div>;
}
