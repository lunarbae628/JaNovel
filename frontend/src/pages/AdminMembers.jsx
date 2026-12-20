import React, {useState} from 'react';
import {useMutation} from '@tanstack/react-query';
import {ChevronRight, RefreshCw, Search, UserRoundSearch} from 'lucide-react';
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
  const send = serverRequest();
  const onError = error => {if ([401,403].includes(error.status)) setDenied(true);};
  const search = useMutation({
    gcTime:0, onError,
    mutationFn:async query => (await send('POST','/api/admin/members/search',{query})).body,
  });
  const detail = useMutation({
    gcTime:0, onError,
    mutationFn:async id => (await send('GET',path(id))).body,
  });
  function submit(event) {
    event.preventDefault();
    if (!text.trim() || search.isPending || saving) return;
    detail.reset();
    search.mutate(text.trim());
  }
  return <div className={'admin-members' + (detail.isIdle ? ' searching' : '')}>
    <section className="career-sheet admin-panel member-search">
      <header><h2>회원 검색</h2></header>
      <form onSubmit={submit}>
        <label><Search size={17} aria-hidden="true"/>
          <input type="search" aria-label="회원 검색" placeholder="이름, 이메일, 회원 번호" autoComplete="off"
            maxLength={254} disabled={saving} value={text} onChange={e => setText(e.target.value)}/></label>
        <button className="career-button primary" disabled={!text.trim() || search.isPending || saving}>검색</button>
      </form>
      {search.isError && <Notice type="error">{serverErrorMessage(search.error)}</Notice>}
      {search.isPending && <p className="admin-empty" role="status">검색 중…</p>}
      {search.isIdle && <div className="admin-empty"><UserRoundSearch size={30} aria-hidden="true"/>
        <p>회원을 검색해 AI 사용량을 확인하고 한도를 조정하세요.</p></div>}
      {search.data?.length === 0 && <p className="admin-empty" role="status">일치하는 회원이 없어요.</p>}
      {search.data?.length > 0 && <ul>{search.data.map(member => <li key={member.id}>
        <button aria-pressed={detail.variables === member.id} disabled={saving}
          onClick={() => {if (detail.data?.member.id !== member.id) detail.mutate(member.id);}}>
          <span><strong>{member.name}</strong> #{member.id}<small>{member.email}</small></span>
          <ChevronRight size={17} aria-hidden="true"/>
        </button>
      </li>)}</ul>}
      {search.data?.length === 20 && <p className="admin-note">최대 20명까지 표시해요. 검색어를 더 구체적으로 입력해 주세요.</p>}
    </section>
    {detail.isPending && <p className="admin-empty" role="status">회원 정보를 불러오는 중…</p>}
    {detail.isError && <div><Notice type="error">{serverErrorMessage(detail.error)}</Notice>
      <button className="career-button" onClick={() => detail.mutate(detail.variables)}>다시 시도</button></div>}
    {detail.data && <QuotaEditor key={detail.data.member.id} initial={detail.data} onError={onError}
      saving={saving} setSaving={setSaving} reload={() => detail.mutate(detail.variables)}/>}
  </div>;
}

function QuotaEditor({initial,reload,onError,saving,setSaving}) {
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
