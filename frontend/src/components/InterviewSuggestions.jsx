import React, {useEffect, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {BriefcaseBusiness, Check, ChevronRight, Clock3, ContactRound, CornerDownRight, ExternalLink, FileText, Pause, Play, Plus} from 'lucide-react';
import {Notice} from './UI.jsx';
import {timecode} from '../interview.js';
import janovelAI from '../assets/janovel-ai.svg';
import reader from '../assets/interview-reader.webp';
import './interview-suggestions.css';

const sources = {posting:'채용 공고', essay:'제출 자소서', resume:'이력서', portfolio:'포트폴리오', insight:'공고 인사이트',
  strategy:'내 지원 전략', company:'회사 자료', role:'직무 과제', review:'면접 후기'};
const wave = Array.from({length:38}, (_, i) =>
  <i key={i} style={{height:4 + 18 * (1 + Math.sin(i * .55)), animationDelay:-i * .14 + 's'}}/>);

function Reader({busy}) {
  const host = useRef(null);
  const [paused, setPaused] = useState(false);
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let dispose, generation = 0;
    async function start() {
      const current = ++generation;
      dispose?.();
      setAnimated(false);
      if (reduce.matches || paused) return;
      try {
        const {mountReader} = await import('./interview-reader.js');
        if (current !== generation) return;
        dispose = mountReader(host.current);
        setAnimated(Boolean(dispose));
      } catch {
        // 3D를 지원하지 않거나 모듈을 불러오지 못해도 정지 그림과 질문 기능은 유지한다.
      }
    }
    start();
    reduce.addEventListener('change', start);
    return () => { generation++; dispose?.(); reduce.removeEventListener('change', start); };
  }, [paused]);
  return <div className="reader-art" data-paused={paused}>
    <div className="reader-wave" aria-hidden="true">{wave}</div>
    <div className="reader-stage" aria-hidden="true" ref={host} data-busy={busy}>
      {!animated && <img src={reader} alt=""/>}
    </div>
    {(animated || paused) && <button type="button" aria-label={paused ? '캐릭터 동작 재생' : '캐릭터 동작 멈춤'} onClick={() => setPaused(!paused)}>
      {paused ? <Play size={14}/> : <Pause size={14}/>}
    </button>}
  </div>;
}

function Elapsed({started}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [started]);
  return <span className="suggestion-time" role="timer"><Clock3 size={16}/>{timecode(seconds)} 경과</span>;
}

function Review({items, limit, onAdd, onSource, onBack, notice, changed}) {
  const [checked, setChecked] = useState([]);
  const [error, setError] = useState('');
  const chosen = items.filter((_, i) => checked.includes(i)).map(item => item.prompt);
  const full = chosen.length >= limit;
  const all = chosen.length === items.length;
  return <section className="suggestion-review">
    <header>
      <div>
        <h2>{items.length ? <>예상 질문 <span>{items.length}</span></> : '이번 회차에 이미 있는 질문이에요'}</h2>
        {items.length > 0 && <p>출제 가능성과 중요도를 고려해 연습 우선순위를 정했어요.</p>}
        {notice && <p>{notice}</p>}
        {changed.length > 0 && <p role="status">질문을 만든 뒤 {changed.map(key => sources[key]).join(' · ')} 내용이 바뀌었어요. 새 내용을 반영하려면 돌아가서 다시 만들어 주세요.</p>}
      </div>
      {items.length > 0 && <button type="button" className="text-button" disabled={!chosen.length && !limit}
        onClick={() => setChecked(all || full ? [] : items.map((_,i) => i).slice(0,limit))}>
        {all || full ? '선택 해제' : limit < items.length ? '앞 ' + limit + '개 선택' : '전체 선택'}</button>}
    </header>
    {items.map(({prompt, intent, quote, source, followUp, url, title}, i) => {
      const selected = checked.includes(i);
      return <article className="suggestion-item" key={prompt}>
        <label>
          <input type="checkbox" aria-label={prompt} checked={selected} disabled={full && !selected}
            onChange={() => setChecked(selected ? checked.filter(n => n !== i) : [...checked, i])}/>
          <span className="suggestion-check"><Check size={13} strokeWidth={3}/></span>
          <span className="suggestion-prompt">
            <strong>{prompt}</strong>
            {followUp && <span className="suggestion-follow"><CornerDownRight size={15}/><span><b>꼬리 질문</b> {followUp}</span></span>}
          </span>
        </label>
        <div className="suggestion-rationale">
          <p>{intent}</p>
          {changed.includes(source) ? <small>이전 {sources[source]} “{quote}”</small> :
          url ? <a href={url} target="_blank" rel="noreferrer" title={title}>
            <b>{sources[source]} 요약</b><span>{quote} <ExternalLink size={13}/></span>
          </a> : <button type="button" onClick={() => onSource(['essay','resume','portfolio'].includes(source) ? source : 'company')}>
            <b>{sources[source]}</b><span>“{quote}” <ChevronRight size={13}/></span></button>}
        </div>
      </article>;
    })}
    {error && <Notice type="error">{error}</Notice>}
    <div className="suggestion-actions">
      <button type="button" className="career-button" onClick={onBack}>돌아가기</button>
      {items.length > 0 && <button type="button" className="career-button primary" disabled={!chosen.length || chosen.length > limit}
        onClick={() => setError(onAdd(chosen) || '')}>{chosen.length ? '질문 ' + chosen.length + '개 추가' : '선택한 질문 추가'}</button>}
    </div>
  </section>;
}

function DocumentChoice({label, icon:Icon, query, description, checked, onChange, onAdd, addLabel}) {
  const content = <>
    <Icon size={20} strokeWidth={1.7} aria-hidden="true"/>
    <span><strong>{label}</strong><small>{query.isPending ? '확인 중…' : query.isError ? '다시 불러오기' : description || addLabel}</small></span>
  </>;
  if (!query.isSuccess || !description) return <button type="button" disabled={query.isPending}
    className="suggestion-document" onClick={() => query.isError ? query.refetch() : onAdd()}>
    {content}{!query.isPending && (query.isError || query.data?.fileName ? <ChevronRight size={17}/> : <Plus size={17}/>)}
  </button>;
  return <label className="suggestion-document">
    <input type="checkbox" aria-label={label} checked={checked} onChange={e => onChange(e.target.checked)}/>
    {content}<span className="suggestion-check"><Check size={13} strokeWidth={3}/></span>
  </label>;
}

export default function InterviewSuggestions({applicationId, round, limit, api, submissions, count, resume,
  onResume, onEssay, onPortfolio, onAdd, onSource, congratulation}) {
  const active = useRef(null);
  const client = useQueryClient();
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const portfolio = useQuery({queryKey:['portfolio',applicationId], retry:false,
    queryFn:({signal}) => api.portfolio(applicationId,signal)});
  const [essaySelected,setEssaySelected] = useState(true);
  const [resumeSelected,setResumeSelected] = useState(true);
  const [portfolioVersion,setPortfolioVersion] = useState(null);
  const includeEssay = count > 0 && essaySelected;
  const includeResume = resume.isSuccess && !!resume.data.body && resumeSelected;
  const includePortfolio = portfolio.isSuccess && !!portfolio.data.body && portfolio.data.version === portfolioVersion;
  const selected = [includeEssay && '제출 자소서', includeResume && '이력서', includePortfolio && '포트폴리오'].filter(Boolean);
  const rows = submissions.data || [];
  const limited = rows.length > 30 || rows.some(row => row.body?.length > 12000);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const stop = () => active.current?.abort();
    window.addEventListener('pagehide',stop);
    return () => {window.removeEventListener('pagehide',stop); stop();};
  }, []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setRequest(null);
  }

  const interviewType = round?.interviewType;
  const generation = request || result;
  const typeChanged = generation && generation.interviewType !== interviewType;
  useEffect(() => {
    if (!typeChanged) return;
    cancel();
    setResult(null);
    setError('면접 유형이 바뀌었어요. 새 유형으로 질문을 다시 만들어 주세요.');
  }, [typeChanged]);

  async function generate() {
    if (active.current || !limit || !submissions.isSuccess) return;
    const controller = new AbortController();
    active.current = controller;
    const requestId = crypto.randomUUID();
    controller.signal.addEventListener('abort', () => {
      void api.cancelSuggestions(applicationId,requestId).catch(() => {});
    }, {once:true});
    setNotice('');
    setError('');
    const documents = ['공고와 직무', ...selected].join(' · ');
    const started = performance.now();
    const selection = {
      requestId, ...(round?.id && {roundId:round.id}), useSubmissions:includeEssay,
      ...(includeEssay && {submissionVersions:Object.fromEntries(rows.slice(0,30).map(row => [row.questionId,row.updatedAt]))}),
      ...(includeResume && {resumeVersion:resume.data.version}),
      ...(includePortfolio && {portfolioVersion}),
    };
    setRequest({started, interviewType, researching:true});
    try {
      try {
        const report = await api.research(applicationId,requestId,controller.signal);
        if (!controller.signal.aborted && report.count === 0) setNotice(report.failed
          ? '웹 조사를 완료하지 못해 준비된 자료로 질문을 만들었어요.'
          : '공개 자료를 찾지 못해 준비된 자료로 질문을 만들었어요.');
      } catch (e) {
        if (controller.signal.aborted || ![429,502,503,504].includes(e.status)) throw e;
        setNotice(e.status === 429 ? '웹 조사 요청 한도에 도달해 준비된 자료로 질문을 만들었어요.'
          : '웹 조사를 완료하지 못해 준비된 자료로 질문을 만들었어요.');
      } finally {
        void client.invalidateQueries({queryKey:['interview-research',applicationId]});
      }
      if (controller.signal.aborted) return;
      setRequest({started, interviewType, documents, researching:false});
      const items = await api.suggestQuestions(applicationId,selection,controller.signal);
      if (!controller.signal.aborted) setResult({items, selection, interviewType});
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e.name === 'TimeoutError') controller.abort();
      if (e.status === 409) {
        void submissions.refetch();
        void resume.refetch();
        void portfolio.refetch();
      }
      setError(e.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' :
        e.status === 409 ? '자료가 바뀌었어요. 다시 확인하고 질문을 만들어 주세요.' :
        e.code === 'INVALID_INTERVIEW_ROUND' ? '면접 일정이 바뀌었어요. 회차를 다시 선택해 주세요.' :
        e.status === 504 || e.name === 'TimeoutError' ? '응답이 오래 걸려 중단됐어요. 다시 시도해 주세요.' :
        '예상 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRequest(null);
      }
    }
  }

  if (result && !typeChanged) {
    const {items, selection} = result;
    const changed = [];
    const versions = selection.submissionVersions;
    if (versions && (Object.keys(versions).length !== Math.min(rows.length,30) ||
        rows.slice(0,30).some(row => versions[row.questionId] !== row.updatedAt))) changed.push('essay');
    if (selection.resumeVersion != null && selection.resumeVersion !== resume.data?.version) changed.push('resume');
    if (selection.portfolioVersion != null && selection.portfolioVersion !== portfolio.data?.version) changed.push('portfolio');
    return <div className="interview-suggestions"><Review items={items} limit={limit} onAdd={onAdd}
      onSource={onSource} notice={notice} changed={changed} onBack={() => setResult(null)}/></div>;
  }
  const disabled = limit <= 0 || resume.isPending || portfolio.isPending || !submissions.isSuccess;
  return <section className="interview-suggestions">
    <div className="suggestion-stage">
      <div>
        {congratulation && <p>{congratulation}</p>}
        <h2 role="status">{request?.researching ? '회사와 면접 후기를 살펴보고 있어요' : request ? '예상 질문을 만들고 있어요' : 'AI 예상 질문 만들기'}</h2>
        {request ? <>
          <p>{request.researching ? '회사명과 직무로 공개 자료를 찾아요. 개인 서류는 검색에 쓰지 않아요.' : request.documents}</p>
          <Elapsed started={request.started}/>
        </> : submissions.isPending ? <p role="status">제출본을 확인하고 있어요.</p>
          : submissions.isError ? <><p>제출본을 불러오지 못했어요.</p><button type="button" onClick={() => submissions.refetch()}>다시 불러오기</button></>
          : <>
            <p>공고와 직무{selected.length > 0 ? ', 선택한 서류를' : '를'} 바탕으로 {round?.title || '면접'}에서 나올 질문을 찾아드려요.</p>
            <button type="button" disabled={disabled} onClick={generate}>
              <img src={janovelAI} alt=""/>{count ? '예상 질문 만들기' : '자소서 없이 예상 질문 만들기'}
            </button>
          </>}
      </div>
      <Reader busy={Boolean(request)}/>
    </div>
    {request ? <div className="suggestion-progress">
      <ol className="suggestion-steps" aria-label="예상 질문 진행 상황">
        <li aria-current={request.researching ? 'step' : undefined}><span>{request.researching ? 1 : <Check size={14} aria-label="완료"/>}</span>회사·후기 조사</li>
        <li aria-current={!request.researching ? 'step' : undefined}><span>2</span>질문 생성</li>
        <li><span>3</span>질문 선택</li>
      </ol>
      <div className="suggestion-track" aria-hidden="true"/>
      <button type="button" className="text-button" onClick={cancel}>생성 취소</button>
    </div> : <div className="suggestion-materials">
      <div className="suggestion-doc-heading">
        <h3>질문에 반영할 서류</h3>
        <button type="button" className="text-button" onClick={onEssay}>서류 관리<ChevronRight size={15}/></button>
      </div>
      <div className="suggestion-documents" role="group" aria-label="질문에 반영할 서류">
        <DocumentChoice label="자소서" icon={FileText} query={submissions} description={count ? '제출본 ' + count + '개 문항' : ''}
          checked={includeEssay} onChange={setEssaySelected} onAdd={onEssay} addLabel="제출본 설정하기"/>
        <DocumentChoice label="이력서" icon={ContactRound} query={resume}
          description={resume.data?.body && (resume.data.fileName || '저장한 본문')}
          checked={includeResume} onChange={setResumeSelected} onAdd={onResume} addLabel="이력서 추가하기"/>
        <DocumentChoice label="포트폴리오" icon={BriefcaseBusiness} query={portfolio}
          description={portfolio.data?.body && portfolio.data.fileName} checked={includePortfolio}
          onChange={checked => setPortfolioVersion(checked ? portfolio.data.version : null)} onAdd={onPortfolio}
          addLabel={portfolio.data?.fileName ? '원본만 저장됨' : 'PDF 추가하기'}/>
      </div>
      {limited && includeEssay && <Notice>제출본은 앞 30개 문항에서 각각 12,000자까지 반영해요.</Notice>}
      {error && <Notice type="error">{error}</Notice>}
    </div>}
  </section>;
}
