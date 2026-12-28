import React, {useEffect, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Activity, ArrowUpRight, ChevronRight, CircleDollarSign, Clock3, Mail, RefreshCw, Users, UserRoundCheck, Zap} from 'lucide-react';
import {dashboardKey, improvementPath} from '../improvement-requests.js';
import {averageCost, cost, errorRate, membersBy} from '../admin-report.js';
import {serverRequest} from '../server-api.js';
import {ServerState} from '../components/ServerState.jsx';
import ImprovementInbox from './ImprovementInbox.jsx';
import AdminMembers from './AdminMembers.jsx';
import './admin.css';

const usagePath = '/admin/ai-usage';
const membersPath = '/admin/members';
const tabs = [['/admin','대시보드'],[usagePath,'AI 사용량'],[membersPath,'회원 관리'],[improvementPath,'개선 요청']];
const features = {chat:'문항 대화',draft:'자소서 초안',experience:'경험 정리',posting:'공고 추출',interview:'면접 예상 질문',answerflow:'면접 답변 흐름',insight:'공고 인사이트',planner:'경험 배치'};
const number = value => value == null ? '—' : value.toLocaleString('ko-KR');
const shortDate = date => date.slice(5).replace('-', '/');
const koreaDate = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const dateTime = new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul', month:'numeric', day:'numeric',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const unpriced = row => row.unpriced ? '미산정 ' + number(row.unpriced) + '건' : '';

export default function Admin({path, query, navigate, setDenied}) {
  const days = query.get('days') === '30' ? 30 : 7;
  const unread = query.get('unread') === 'true';
  return <div className="career-content admin-page">
    <h1>운영자 페이지</h1>
    <nav className="admin-tabs" aria-label="운영자 메뉴">
      {tabs.map(([url,label]) => <a key={url} href={url + (days === 30 && (url === '/admin' || url === usagePath) ? '?days=30' : '')}
        aria-current={path === url ? 'page' : undefined}>{label}</a>)}
    </nav>
    {path === membersPath ? <AdminMembers setDenied={setDenied}/> :
      path === improvementPath ? <ImprovementInbox key={String(unread)} unread={unread} setDenied={setDenied}
      setUnread={unread => navigate(improvementPath + (unread ? '?unread=true' : ''), {replace:true})}/> :
      <Report key={path} usage={path === usagePath} days={days} setDenied={setDenied}
        setDays={value => navigate(path + '?days=' + value, {replace:true})}/>}
  </div>;
}

function Report({usage, days, setDays, setDenied}) {
  const [field, setField] = useState('calls');
  const [rank, setRank] = useState('callRank');
  const [day, setDay] = useState(koreaDate);
  const send = serverRequest();
  const path = usage ? usagePath : '/admin/dashboard';
  const query = useQuery({
    // 의견 접수 시 대시보드의 최근 의견과 미열람 건수도 함께 갱신한다.
    queryKey:usage ? ['admin-usage', days, day] : [...dashboardKey, days, day],
    gcTime:0,
    queryFn:async ({signal}) => (await send('GET', '/api' + path + '?days=' + days, undefined, undefined, {signal})).body,
  });
  useEffect(() => {
    // 자정 전에 시작한 조회가 자정 뒤 끝나면 즉시 새 날짜로 조회한다.
    const midnight = Date.parse(day + 'T00:00:00+09:00') + 86_400_000;
    const timer = setTimeout(() => setDay(koreaDate()), midnight - Date.now());
    return () => clearTimeout(timer);
  }, [day, query.dataUpdatedAt]);
  const forbidden = [401,403].includes(query.error?.status);
  useEffect(() => {if (forbidden) setDenied(true);}, [forbidden, setDenied]);
  if (forbidden) return null;
  const data = query.data;
  const end = usage ? data?.end : data?.daily.at(-1).date;
  const current = end === koreaDate();
  return <>
    <div className="admin-toolbar">
      <span>{end && <>{current ? dateTime.format(query.dataUpdatedAt) : shortDate(end)} 기준 · KST</>}</span>
      <div className="admin-switch" role="group" aria-label="조회 기간">
        {[7,30].map(value => <button key={value} aria-pressed={days === value}
          onClick={() => setDays(value)}>{value}일</button>)}
      </div>
      <button className="icon-button" aria-label="새로고침" title="새로고침" disabled={query.isFetching}
        onClick={() => query.refetch()}><RefreshCw size={16}/></button>
    </div>
    <ServerState query={query} onRetry={() => query.refetch()} refreshLabel={usage ? 'AI 사용량' : '대시보드'}>
      {data && (usage ? <Usage data={data} rank={rank} setRank={setRank}/> :
        <Dashboard data={data} current={current} days={days} field={field} setField={setField}/>)}
    </ServerState>
  </>;
}

function Metric({icon:Icon, title, value, unit, detail, href}) {
  const Tag = href ? 'a' : 'div';
  return <Tag className="admin-metric" href={href}>
    <span><Icon size={16} aria-hidden="true"/>{title}{href && <ArrowUpRight size={14} aria-hidden="true"/>}</span>
    <strong>{value}</strong>{unit && <em>{unit}</em>}
    <small>{detail}</small>
  </Tag>;
}

function Dashboard({data, current, days, field, setField}) {
  const {daily, members, month, recent, unread} = data;
  const today = daily.at(-1);
  const dateLabel = current ? '오늘' : shortDate(today.date);
  const monthLabel = current ? '이번 달' : Number(today.date.slice(5,7)) + '월';
  const delta = today.calls - daily.at(-2).calls;
  return <>
    <div className="career-sheet admin-metrics">
      <Metric icon={Users} title="전체 회원" value={number(members)} unit="명" detail={dateLabel + ' 가입 ' + number(today.signups) + '명'}/>
      <Metric icon={UserRoundCheck} title="AI 이용 회원" value={number(today.users)} unit="명" detail={dateLabel + ' · 중복 제외'}/>
      <Metric icon={Zap} title={dateLabel + ' AI 호출'} value={number(today.calls)} unit="회"
        detail={'전일 대비 ' + (delta > 0 ? '+' : '') + number(delta) + '회'}/>
      <Metric icon={CircleDollarSign} title={dateLabel + ' 예상 비용'} value={cost(today, true)}
        detail={monthLabel + ' ' + cost(month, true)}/>
      <Metric icon={Activity} title={dateLabel + ' AI 오류율'} value={errorRate(today)}
        detail={'실패 ' + number(today.failed) + ' · 시간 초과 ' + number(today.timeouts)}/>
      <Metric icon={Mail} title="안 읽은 의견" value={number(unread)} unit="건" detail="개선 요청 보기" href={improvementPath + '?unread=true'}/>
    </div>
    {month.unpriced > 0 && <p className="admin-note">{monthLabel} 비용을 계산하지 못한 호출 {number(month.unpriced)}건은 합계에서 제외했어요.</p>}
    <div className="admin-charts">
      <Trend daily={daily} field={field} setField={setField}/>
      <Share rows={data.features} days={days}/>
    </div>
    <section className="career-sheet admin-panel">
      <header><h2>최근 개선 요청</h2><a href={improvementPath}>전체 보기 <ChevronRight size={15}/></a></header>
      {recent.length ? <ul className="admin-recent">{recent.map(item => <li key={item.id}>
        <span className={item.readAt ? '' : 'unread'}>{item.readAt ? '읽음' : '안 읽음'}</span>
        <span>{item.content}</span>
        <time dateTime={item.createdAt}>{dateTime.format(new Date(item.createdAt))}</time>
      </li>)}</ul> : <p className="admin-empty">받은 의견이 없어요.</p>}
    </section>
  </>;
}

const trends = {calls:'AI 호출',costMicrousd:'예상 비용',signups:'신규 가입'};
function Trend({daily, field, setField}) {
  const [hover, setHover] = useState(null);
  const money = field === 'costMicrousd';
  const values = daily.map(day => money && !day.calls ? 0 : day[field]);
  const step = Math.max(1, Math.max(...values) / 4);
  const scale = 10 ** Math.floor(Math.log10(step));
  const tick = [1, 2, 5, 10].find(n => n * scale >= step) * scale;
  const left = i => 100 * i / (daily.length - 1);
  const top = value => 100 - 25 * value / tick;
  const format = value => money ? cost({calls:1,costMicrousd:value}) : number(value) + (field === 'calls' ? '회' : '명');
  const selected = daily[hover] ? hover : daily.length - 1;
  const point = daily[selected];
  const points = values.map((value,i) => value == null ? '' : left(i) + ',' + top(value));
  return <section className="career-sheet admin-panel admin-trend">
    <header><h2>일별 추이</h2>
      <div className="admin-switch" role="group" aria-label="추이 지표">
        {Object.entries(trends).map(([key,label]) =>
          <button key={key} aria-pressed={field === key} onClick={() => setField(key)}>{label}</button>)}
      </div>
    </header>
    <div className="admin-point">{shortDate(point.date)} <b>{format(values[selected])}</b>
      {money && unpriced(point)}</div>
    <div className="admin-chart">
      <div className="admin-axis" aria-hidden="true">{[4,3,2,1,0].map(n =>
        <span key={n}>{money ? format(n * tick) : number(n * tick)}</span>)}</div>
      <div className="admin-plot" onPointerLeave={e => {if (e.pointerType === 'mouse') setHover(null);}}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="usage-fill" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".17"/><stop offset="1" stopColor="currentColor" stopOpacity=".01"/>
          </linearGradient></defs>
          {[0,25,50,75,100].map(y => <line key={y} x2="100" y1={y} y2={y} stroke="var(--line)" vectorEffect="non-scaling-stroke"/>)}
          {points.every(Boolean) && <polygon points={'0,100 ' + points.join(' ') + ' 100,100'} fill="url(#usage-fill)"/>}
          {points.map((p,i) => p && points[i-1] && <polyline key={i} points={points[i-1] + ' ' + p}
            stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
        </svg>
        {daily.map((day,i) => <div key={day.date} style={{left:left(i)+'%'}}
          className={selected === i ? 'active' : ''}>
          {values[i] != null && <i style={{top:top(values[i])+'%'}}/>}
          {(daily.length === 7 || i % 5 === 0 || i === daily.length-1) && <span className={(daily.length === 7 ? i % 2 : i % 10) && i !== daily.length-1 ? 'minor' : ''}>{shortDate(day.date)}</span>}
        </div>)}
        <input type="range" min="0" max={daily.length-1} value={selected} aria-label={trends[field] + ' 날짜'}
          aria-valuetext={point.date + ' ' + format(values[selected])}
          onPointerMove={e => {
            const rect = e.currentTarget.parentElement.getBoundingClientRect();
            setHover(Math.round(Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width))*(daily.length-1)));
          }} onChange={e => setHover(Number(e.target.value))} onBlur={() => setHover(null)}/>
      </div>
    </div>
  </section>;
}

const palette = ['#3867d6','#23ad9a','#9172d8','#e9a448','#77afea','#188087'];
function Share({rows, days}) {
  const total = rows.reduce((sum,row) => sum + row.calls, 0);
  let angle = 0;
  const stops = rows.map((row,i) => {
    const start = angle;
    angle += row.calls / total * 360;
    return palette[i % palette.length] + ' ' + start + 'deg ' + angle + 'deg';
  });
  return <section className="career-sheet admin-panel admin-share">
    <header><h2>기능별 호출 비율</h2>
      <a href={usagePath + '?days=' + days}>상세 보기 <ChevronRight size={15}/></a></header>
    {total ? <div>
      <div className="admin-ring" style={{background:'conic-gradient(' + stops.join(',') + ')'}}>
        <div><strong>{number(total)}</strong><small>최근 {days}일</small></div>
      </div>
      <ul>{rows.map(({name,calls},i) => <li key={name}>
        <i style={{background:palette[i % palette.length]}}/>{features[name] ?? name}
        <b>{Number((calls / total * 100).toFixed(1))}%</b>
      </li>)}</ul>
    </div> : <p className="admin-empty">이 기간에 기록된 호출이 없어요.</p>}
  </section>;
}

function Usage({data, rank, setRank}) {
  const {total, ranking} = data;
  const members = membersBy(ranking, rank);
  if (!total.calls) return <p className="career-sheet admin-empty">이 기간에 기록된 호출이 없어요.</p>;
  return <>
    <div className="career-sheet admin-metrics usage">
      <Metric icon={Zap} title="AI 호출" value={number(total.calls)} unit="회"
        detail={shortDate(data.start) + ' – ' + shortDate(data.end)}/>
      <Metric icon={CircleDollarSign} title="예상 비용" value={cost(total, true)} detail={'회당 ' + averageCost(total) + (total.unpriced ? ' · ' + unpriced(total) : '')}/>
      <Metric icon={Clock3} title="평균 응답 시간" value={number(total.averageMs)} unit="ms"
        detail={'P95 ' + number(total.p95Ms) + 'ms'}/>
      <Metric icon={Activity} title="AI 오류율" value={errorRate(total)}
        detail={'실패 ' + number(total.failed) + ' · 시간 초과 ' + number(total.timeouts) + ' · 미완료 ' + number(total.incomplete)}/>
    </div>
    <div className="admin-tokens"><strong>토큰 사용량</strong>
      {[['입력',total.inputTokens],['출력',total.outputTokens],['캐시 읽기',total.cachedTokens],['캐시 쓰기',total.cacheWriteTokens]]
        .map(([label,value]) => <span key={label}>{label} <b>{number(value)}</b></span>)}
    </div>
    <UsageTable title="기능별 사용량" rows={data.features} label="기능"/>
    <UsageTable title="모델별 사용량" rows={data.models} label="모델"/>
    <section className="career-sheet admin-panel">
      <header><h2>회원별 사용량</h2>
        <div className="admin-switch" role="group" aria-label="상위 10명 정렬">
          {[['callRank','호출순'],['costRank','비용순']].map(([key,label]) =>
            <button key={key} aria-pressed={rank === key} onClick={() => setRank(key)}>{label}</button>)}
        </div>
      </header>
      {members.length ? <div className="admin-scroll">
        <table aria-label="회원별 사용량">
          <thead><tr><th>순위</th><th>회원 번호</th><th>호출 수</th><th>예상 비용</th><th>미산정</th></tr></thead>
          <tbody>{members.map(row => <tr key={row.userId}>
            <td>{row[rank]}</td><th scope="row">#{row.userId}</th><td>{number(row.calls)}</td>
            <td>{cost(row)}</td><td>{number(row.unpriced)}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="admin-empty">순위에 표시할 회원이 없어요.</p>}
    </section>
    <p className="admin-note">저장된 호출 기준 예상 비용이에요. {total.unpriced > 0 && unpriced(total) + '은 합계와 평균에서 제외했어요. '}
      캐시 토큰은 입력에 포함돼요. 탈퇴 회원은 순위에서 제외해요.</p>
  </>;
}

function UsageTable({title, rows, label}) {
  return <section className="career-sheet admin-panel">
    <header><h2>{title}</h2></header>
    <div className="admin-scroll">
      <table aria-label={title}>
        <thead><tr><th>{label}</th><th>호출 수</th><th>예상 비용</th><th>회당 비용</th><th>미산정</th>
          <th>평균 (ms)</th><th>P95 (ms)</th><th>실패</th><th>시간 초과</th><th>미완료</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.name}>
          <th scope="row">{label === '기능' ? features[row.name] ?? row.name : row.name}</th>
          <td>{number(row.calls)}</td><td>{cost(row)}</td><td>{averageCost(row)}</td><td>{number(row.unpriced)}</td>
          <td>{number(row.averageMs)}</td><td>{number(row.p95Ms)}</td>
          <td>{number(row.failed)}</td><td>{number(row.timeouts)}</td><td>{number(row.incomplete)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
