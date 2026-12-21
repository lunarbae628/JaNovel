import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useMutation, useQuery} from '@tanstack/react-query';
import {ChevronLeft, ChevronRight, RefreshCw, Search} from 'lucide-react';
import {remainingQuota} from '../admin-report.js';
import {serverRequest} from '../server-api.js';
import {serverErrorMessage} from '../server-errors.js';
import {Notice} from '../components/UI.jsx';

const fields = {
  dailyDrafts:'오늘 AI 초안', dailyChats:'오늘 문항 대화', dailyExperiences:'오늘 경험 정리',
  daily:'오늘 전체', monthlyDrafts:'이번 달 AI 초안', monthly:'이번 달 전체',
};
const count = value => value == null ? '무제한' : value.toLocaleString('ko-KR') + '회';
const path = id => '/api/admin/members/' + id + '/quota';
const expiry = new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'});

export default function AdminMembers({setDenied}) {
  const [text,setText] = useState('');
  const [saving,setSaving] = useState(false);
  const [dirty,setDirty] = useState(false);
  const [pages,setPages] = useState([null]);
  const selectedRow = useRef(null);
  const before = pages.at(-1);
  const send = serverRequest();
  const onError = error => {if ([401,403].includes(error.status)) setDenied(true);};
  const search = useMutation({
    gcTime:0, onError,
    mutationFn:async query => (await send('POST','/api/admin/members/search',{query})).body,
  });
  const list = useQuery({
    queryKey:['admin-members',before], gcTime:0, enabled:search.isIdle,
    refetchOnWindowFocus:!saving, refetchOnReconnect:!saving,
    queryFn:async ({signal}) => (await send('GET','/api/admin/members' + (before ? '?before=' + before : ''),
      undefined,undefined,{signal})).body,
  });
  const detail = useMutation({
    gcTime:0, onError,
    mutationFn:async ({id}) => (await send('GET',path(id))).body,
  });
  const forbidden = [401,403].includes(list.error?.status);
  useEffect(() => {if (forbidden) setDenied(true);}, [forbidden,setDenied]);
  const selected = detail.variables;
  // 새 가입으로 선택한 회원이 밀리면 선택 당시의 목록과 다음 조회 기준을 함께 유지한다.
  const keepPage = selected?.page && !list.data?.items.some(member => member.id === selected.id);
  const page = keepPage ? selected.page : list.data;
  const results = search.isIdle ? list : search;
  const members = search.isIdle ? page?.items : search.data;
  const next = page?.nextBefore;
  useLayoutEffect(() => {
    // 편집 중인 화면은 움직이지 않고 목록 안에서만 선택한 행을 보이게 한다.
    const row = selectedRow.current;
    if (!row) return;
    const list = row.closest('ul');
    const bounds = list.getBoundingClientRect();
    const {top,bottom} = row.getBoundingClientRect();
    if (top < bounds.top) list.scrollTop += top - bounds.top;
    else if (bottom > bounds.bottom) list.scrollTop += bottom - bounds.bottom;
  }, [selected?.id,members]);
  if (forbidden) return null;
  function canLeave() {
    return !saving && (!dirty || window.confirm('저장하지 않은 요금제와 한도 변경을 버리고 이동할까요?'));
  }
  function move(cursors) {
    if (!canLeave()) return;
    if (!search.isIdle) {
      setText('');
      search.reset();
    }
    detail.reset();
    setPages(cursors);
  }
  function select(member) {
    if (detail.data?.member.id === member.id || !canLeave()) return;
    detail.mutate({id:member.id,page:search.isIdle ? page : null});
  }
  function submit(event) {
    event.preventDefault();
    if (!text.trim() || search.isPending || !canLeave()) return;
    detail.reset();
    search.mutate(text.trim());
  }
  return <div className={'admin-members' + (detail.isIdle ? ' searching' : '')}>
    <section className="career-sheet admin-panel member-search">
      <header>
        <h2>{search.isIdle ? '회원 목록' : '검색 결과'}</h2>
        {search.isIdle ? list.data && <span>전체 {list.data.total.toLocaleString('ko-KR')}명</span> :
          <button className="text-button" disabled={saving || search.isPending} onClick={() => move([null])}>전체 목록</button>}
        {keepPage && <button className="text-button" disabled={saving} onClick={() => move([null])}>새 목록 보기</button>}
      </header>
      <form onSubmit={submit}>
        <label><Search size={17} aria-hidden="true"/>
          <input type="search" aria-label="회원 검색" placeholder="이름, 이메일, 회원 번호" autoComplete="off"
            maxLength={254} disabled={saving} value={text} onChange={e => setText(e.target.value)}/></label>
        <button className="career-button primary" disabled={!text.trim() || search.isPending || saving}>검색</button>
      </form>
      {results.isError && <Notice type="error">{serverErrorMessage(results.error)} {search.isIdle &&
        <button className="text-button" disabled={saving} onClick={() => list.refetch()}>다시 시도</button>}</Notice>}
      {results.isPending && <p className="admin-empty" role="status">{search.isIdle ? '회원 목록을 불러오는 중…' : '검색 중…'}</p>}
      {members?.length === 0 && <p className="admin-empty" role="status">
        {search.isIdle ? '표시할 회원이 없어요.' : '일치하는 회원이 없어요.'}</p>}
      {members?.length > 0 && <ul aria-label="회원 목록">{members.map(member => <li key={member.id}>
        <button ref={selected?.id === member.id ? selectedRow : null}
          aria-pressed={selected?.id === member.id} disabled={saving} onClick={() => select(member)}>
          <span><span><strong>{member.name}</strong> #{member.id}</span><small>{member.email}</small></span>
          <ChevronRight size={17} aria-hidden="true"/>
        </button>
      </li>)}</ul>}
      {search.isIdle && (before || next) && <nav aria-label="회원 목록 페이지" className="member-pages">
        <button disabled={!before || saving} onClick={() => move(pages.slice(0,-1))}>
          <ChevronLeft size={16} aria-hidden="true"/>이전</button>
        <span aria-live="polite">{pages.length}페이지</span>
        <button disabled={!next || saving} onClick={() => move([...pages,next])}>
          다음<ChevronRight size={16} aria-hidden="true"/></button>
      </nav>}
      {search.data?.length === 20 && <p className="admin-note">최대 20명까지 표시해요. 검색어를 더 구체적으로 입력해 주세요.</p>}
    </section>
    {detail.isPending && <p className="admin-empty" role="status">회원 정보를 불러오는 중…</p>}
    {detail.isError && <div><Notice type="error">{serverErrorMessage(detail.error)}</Notice>
      <button className="career-button" onClick={() => detail.mutate(detail.variables)}>다시 시도</button></div>}
    {detail.data && <QuotaEditor key={detail.data.member.id} initial={detail.data} onError={onError}
      saving={saving} setSaving={setSaving} onDirtyChange={setDirty} reload={() => detail.mutate(detail.variables)}/>}
  </div>;
}

function QuotaEditor({initial,reload,onError,saving,setSaving,onDirtyChange}) {
  const [data,setData] = useState(initial);
  const [plan,setPlan] = useState(data.plan);
  const [inputs,setInputs] = useState(data.overrides);
  // 직접 입력한 음수를 무제한 옵션(-1)으로 해석하지 않는다.
  const invalid = Object.values(inputs).some(value => typeof value === 'string' &&
    (!/^\d+$/.test(value) || Number(value) > 2147483647));
  const overrides = Object.fromEntries(Object.entries(inputs).map(([key,value]) =>
    [key,value === null ? null : Number(value)]));
  const send = serverRequest();
  const save = useMutation({
    gcTime:0, onError,
    onSettled:() => setSaving(false),
    mutationFn:async () => (await send('PUT',path(data.member.id),{plan,overrides},data.version)).body,
    onSuccess:next => {
      setData(next);
      setPlan(next.plan);
      setInputs(next.overrides);
    },
  });
  const defaults = data.plans.find(item => item.name === plan).limits;
  const changed = invalid || plan !== data.plan || Object.keys(fields).some(key => overrides[key] !== data.overrides[key]);
  useLayoutEffect(() => {
    onDirtyChange(changed);
    return () => onDirtyChange(false);
  }, [changed,onDirtyChange]);
  const conflict = [404,409].includes(save.error?.status);
  const disabled = !changed || invalid || saving || conflict;
  function edit(next) {
    if (!conflict) save.reset();
    setInputs(next);
  }
  function submit(event) {
    event.preventDefault();
    if (disabled) return;
    setSaving(true);
    save.mutate();
  }
  return <form className="career-sheet admin-panel quota-editor" onSubmit={submit}>
    <header>
      <div><h2>{data.member.name} <small>#{data.member.id}</small></h2><span>{data.member.email}</span></div>
      <button type="button" className="icon-button" title="다시 조회" aria-label="다시 조회" onClick={reload}
        disabled={changed || saving}><RefreshCw size={16}/></button>
    </header>
    <div className="quota-plan">
      <label>요금제<select value={plan} disabled={saving} aria-label="요금제"
        onChange={e => {setPlan(e.target.value); if (!conflict) save.reset();}}>
        {data.plans.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select></label>
      {data.endsAt && <span>{expiry.format(new Date(data.endsAt))}까지</span>}
      <span>{data.day} 기준 · KST</span>
    </div>
    <div className="admin-scroll">
      <table aria-label="AI 사용량과 한도">
        <thead><tr><th>항목</th><th>사용</th><th>현재 한도</th><th>남은 횟수</th><th>개인 설정</th></tr></thead>
        <tbody>{Object.entries(fields).map(([key,label]) => {
          const value = inputs[key];
          const mode = value == null ? 'plan' : value === -1 ? 'unlimited' : 'custom';
          const update = next => edit({...inputs,[key]:next});
          return <tr key={key}>
            <th scope="row">{label}</th><td>{count(data.usage[key])}</td><td>{count(data.effective[key])}</td>
            <td><strong>{count(remainingQuota(data,key))}</strong></td>
            <td><div className="quota-setting">
              <select aria-label={label+' 설정'} value={mode} disabled={saving}
                onChange={e => update(e.target.value === 'plan' ? null : e.target.value === 'unlimited' ? -1 : '')}>
                <option value="plan">기본 · {count(defaults[key])}</option>
                <option value="custom">직접 입력</option>
                <option value="unlimited">무제한</option>
              </select>
              {mode === 'custom' && <input type="number" aria-label={label+' 횟수'} min="0" max="2147483647"
                required step="1" inputMode="numeric" disabled={saving} placeholder="횟수" value={value}
                onChange={e => update(e.target.value)}/>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="admin-note">사용량에는 진행 중인 요청도 포함돼요. 남은 횟수는 이벤트와 일·월 한도를 함께 반영해요.</p>
    {invalid ? <p className="admin-note">횟수는 0부터 2,147,483,647까지 정수로 입력해 주세요.</p> :
      changed && <p className="admin-note">저장하면 이 회원에게만 적용돼요. 이미 쓴 횟수는 유지돼요.</p>}
    {save.isError && <Notice type="error">{serverErrorMessage(save.error)} {conflict &&
      <button type="button" className="text-button" onClick={reload}>다시 불러오기</button>}</Notice>}
    <footer>
      <button type="button" className="text-button" disabled={saving || Object.values(overrides).every(v => v == null)}
        onClick={() => edit(Object.fromEntries(Object.keys(fields).map(key => [key,null])))}>개인 설정 해제</button>
      {save.isSuccess && <span role="status">저장했어요.</span>}
      {changed && <button type="button" disabled={saving} className="career-button"
        onClick={() => {setPlan(data.plan); edit(data.overrides);}}>취소</button>}
      <button disabled={disabled} className="career-button primary">{saving ? '저장 중…' : '변경 저장'}</button>
    </footer>
  </form>;
}
