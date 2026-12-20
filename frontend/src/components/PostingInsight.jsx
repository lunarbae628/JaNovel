import React,{useEffect,useMemo,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import Markdown from 'react-markdown';
import {Loader2,Trash2} from 'lucide-react';
import {serverRequest} from '../server-api.js';
import {insightApi,insightKey,insightPanel,insightSections,safeHref} from '../insight-api.js';
import './posting-insight.css';

const failure = error => [403,409,429].includes(error.status) && error.message !== 'SERVER_ERROR' ? error.message : '처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
const day = value => value ? new Date(value).toLocaleDateString('ko-KR', {month:'long', day:'numeric'}) : '';
const markdownLink = ({href, children}) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

function Cites({ids, sources}) {
  const marks = ids.map(id => sources.findIndex(source => source.id === id)).filter(index => index >= 0);
  return marks.map(index => {
    const href = safeHref(sources[index].url);
    return href ? <a key={index} className="insight-cite" href={href} target="_blank" rel="noopener noreferrer" title={sources[index].title}>{index + 1}</a>
      : <span key={index} className="insight-cite">{index + 1}</span>;
  });
}

function JaNovelResult({view, panel, onRefresh, refreshing}) {
  const {janovel} = view, result = janovel.result, sources = result.sources ?? [];
  return <>
    <p className="insight-meta">{[day(janovel.generatedAt), janovel.shared && '공유'].filter(Boolean).join(' · ')}</p>
    {panel.notice&&<p className="insight-notice">{panel.notice}</p>}
    {insightSections(result).map(section=><section key={section.key}>
      <h3>{section.title}</h3>
      <ul>{section.items.map((item,i)=><li key={i}>
        <span>{item.text}</span>{item.detail&&<span className="insight-detail"> — {item.detail}</span>}
        {item.quote&&<q className="insight-quote">{item.quote}</q>}
        <Cites ids={item.sourceIds} sources={sources}/>
      </li>)}</ul>
    </section>)}
    {sources.length>0&&<section>
      <h3>출처</h3>
      <ol className="insight-sources">{sources.map(source=>{
        const href=safeHref(source.url), label=[source.title,source.publisher].filter(Boolean).join(' · ');
        return <li key={source.id}>{href?<a href={href} target="_blank" rel="noopener noreferrer">{label}</a>:label}</li>;
      })}</ol>
    </section>}
    {(panel.canRefresh||panel.polling)&&<div className="insight-actions">
      {panel.polling?<span className="insight-working"><Loader2 size={13} className="insight-spin"/>분석 중이에요</span>
        :<button type="button" className="text-button" disabled={refreshing} onClick={onRefresh}>다시 분석</button>}
    </div>}
  </>;
}

function MineResult({mine, onRemove, removing}) {
  return <>
    <p className="insight-meta">{day(mine.updatedAt)}</p>
    <div className="insight-markdown"><Markdown disallowedElements={['img']} urlTransform={url=>safeHref(url)??''} components={{a:markdownLink}}>{mine.markdown}</Markdown></div>
    <div className="insight-actions">
      <button type="button" className="text-button danger" disabled={removing} onClick={onRemove}><Trash2 size={13}/>삭제</button>
    </div>
  </>;
}

export default function PostingInsight({applicationId, active, onOpenSettings, preferMine = false}) {
  const client = useQueryClient();
  const api = useMemo(() => insightApi(serverRequest()), []);
  const [source, setSource] = useState(preferMine ? 'mine' : 'janovel');
  const [opened, setOpened] = useState(false);
  if (active && !opened) setOpened(true);
  const queryKey = insightKey(applicationId);
  const query = useQuery({
    queryKey, enabled: opened,
    queryFn: ({signal}) => api.get(applicationId, signal),
    refetchInterval: q => insightPanel(q.state.data).polling ? 2500 : false,
  });
  // 요청 전에 시작한 조회가 늦게 도착해 진행 상태나 삭제한 분석을 되돌리지 않게 한다.
  const store = async update => {
    await client.cancelQueries({queryKey});
    client.setQueryData(queryKey, update);
  };
  const request = useMutation({
    mutationFn: () => api.request(applicationId),
    onSuccess: result => store(view => view ? {...view, janovel:result.janovel} : result),
    onError: error => { if ([403, 409].includes(error.status)) client.invalidateQueries({queryKey}); },
  });
  const removeMine = useMutation({
    mutationFn: version => api.removeMine(applicationId, version),
    onSuccess: async (_, version) => {
      await store(view => view?.mine?.version === version ? {...view, mine:null} : view);
      setSource('janovel');
    },
    onError: error => { if (error.status === 409) return client.invalidateQueries({queryKey}); },
  });
  // 삭제 충돌 안내는 다시 불러온 분석과 함께 보여 준다.
  useEffect(() => {
    if (request.error) request.reset();
    if (removeMine.error && removeMine.error.status !== 409) removeMine.reset();
  }, [query.dataUpdatedAt]);
  const view = query.data, panel = insightPanel(view);
  const showMine = view?.mine && source === 'mine';
  const error = request.error ?? removeMine.error;
  const start = () => { request.reset(); request.mutate(); };

  return <div className="posting-insight" hidden={!active}>
    {view?.mine&&<div className="insight-switch" role="group" aria-label="인사이트 종류">
      <button type="button" aria-pressed={!showMine} onClick={()=>setSource('janovel')}>JaNovel</button>
      <button type="button" aria-pressed={showMine} onClick={()=>setSource('mine')}>내 AI</button>
    </div>}
    <div className="insight-body">
      {query.isPending&&opened&&<p className="insight-state"><Loader2 size={14} className="insight-spin"/></p>}
      {query.isError&&<p className="insight-state">인사이트를 불러오지 못했어요. <button type="button" className="text-button" onClick={()=>query.refetch()}>다시 시도</button></p>}
      {view&&(showMine
        ?<MineResult mine={view.mine} removing={removeMine.isPending} onRemove={()=>removeMine.mutate(view.mine.version)}/>
        :<>
          {panel.mode==='locked'&&<p className="insight-state">구독하면 볼 수 있어요</p>}
          {panel.mode==='empty'&&<div className="insight-state"><button type="button" className="button primary small" disabled={request.isPending} onClick={start}>분석하기</button></div>}
          {panel.mode==='working'&&<p className="insight-state"><Loader2 size={14} className="insight-spin"/>분석 중이에요. 1~2분 걸려요.</p>}
          {panel.mode==='failed'&&<p className="insight-state">분석하지 못했어요. 다시 시도해 주세요. <button type="button" className="text-button" disabled={request.isPending} onClick={start}>다시 시도</button></p>}
          {panel.mode==='done'&&<JaNovelResult view={view} panel={panel} refreshing={request.isPending} onRefresh={start}/>}
          {!view.mine&&<p className="insight-mcp"><button type="button" className="text-button" onClick={onOpenSettings}>내 AI로 인사이트 만들기</button></p>}
        </>)}
      {error&&<p className="insight-notice" role="alert">{failure(error)}</p>}
    </div>
  </div>;
}
