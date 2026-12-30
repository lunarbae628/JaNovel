import React from 'react';
import {useMutation, useQuery} from '@tanstack/react-query';
import {BriefcaseBusiness, ExternalLink, MessagesSquare, Newspaper} from 'lucide-react';
import {safeUrl} from '../model.js';
import writingHamster from '../assets/writing-hamster.svg';
import wheelHamster from '../assets/wheel-hamster.svg';

const focus = {
  '직무':'이 회사의 과제를 어떻게 풀고, 어떤 지표로 성과를 확인할 건가요?',
  '인성':'팀원과 의견이 달랐을 때, 상대의 말을 듣고 무엇을 바꿨나요?',
  '임원':'입사하면 이 회사의 고객을 위해 어떤 일부터 하고 싶나요?',
  '직무·인성':'어떤 근거로 해결책을 골랐고, 팀의 동의는 어떻게 얻었나요?',
};
const groups = [['company','사업과 최근 소식',Newspaper],['role','직무에서 풀어야 할 과제',BriefcaseBusiness],['review','면접 후기',MessagesSquare]];

export default function InterviewInsights({api, applicationId, interviewType}) {
  const report = useQuery({
    queryKey:['interview-research',applicationId],
    queryFn:({signal}) => api.researchView(applicationId,signal),
    refetchInterval:query => query.state.data?.status === 'running' ? 2000 : false,
    retry:false,
  });
  const research = useMutation({
    mutationFn:() => api.research(applicationId,crypto.randomUUID(),new AbortController().signal),
    onSettled:() => report.refetch(),
  });
  const {status,findings=[]} = report.data || {};
  const busy = !report.isError && (status === 'running' || research.isPending);
  return <>
    <header className="interview-focus" role={busy ? 'status' : undefined}>
      <div>
        <h3>{interviewType ? interviewType + ' 면접 준비' : '이번 면접 준비'}</h3>
        <p>{busy ? '회사 소식과 면접 후기를 살펴보고 있어요.' :
          focus[interviewType] || '이 직무와 가장 가까운 경험에서 본인이 맡은 역할은 무엇이었나요?'}</p>
      </div>
      {busy ? <picture>
        <source media="(prefers-reduced-motion:reduce)" srcSet={wheelHamster+'#still'}/>
        <img src={wheelHamster} width="108" height="80" alt=""/>
      </picture> : <img src={writingHamster+'#still'} width="108" height="80" alt=""/>}
    </header>
    {report.isError ? <section><p>조사 결과를 불러오지 못했어요.</p>
      <button type="button" className="text-button" onClick={() => report.refetch()}>다시 불러오기</button></section>
    : busy ? null
    : report.isPending ? <section><p role="status">자료를 불러오는 중이에요.</p></section>
    : status !== 'ready' ? <section>
      <p>{status === 'failed' || research.isError ? '조사를 마치지 못했어요.' : '회사명과 직무로 공개 자료와 면접 후기를 찾아요.'}</p>
      <button type="button" className="text-button" onClick={() => research.mutate()}>면접 자료 조사하기</button>
    </section> : !findings.length ? <section><p>출처를 확인할 수 있는 공개 자료가 없어요.</p></section>
    : groups.map(([type,title,Icon]) => {
      const items = findings.filter(item => item.type === type);
      if (!items.length) return null;
      return <section className="interview-findings" key={type}>
        <h3><Icon size={17} aria-hidden="true"/>{title}</h3>
        {items.map(({point,url,title},index) => <div key={index}>
          <p>{point}</p>
          {safeUrl(url) && <a href={url} target="_blank" rel="noopener noreferrer">
            {title || '출처 보기'} <ExternalLink size={12} aria-hidden="true"/>
          </a>}
        </div>)}
        {type === 'review' && <small>지원자 개인의 후기예요. 실제 질문은 달라질 수 있어요.</small>}
      </section>;
    })}
  </>;
}
