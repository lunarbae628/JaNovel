export const insightKey = id => ['insight', id];

export function insightApi(send) {
  const path = id => '/api/applications/' + id + '/insight';
  return {
    async get(id, signal) { return (await send('GET', path(id), undefined, undefined, {signal})).body; },
    async request(id) { return (await send('POST', path(id))).body; },
    removeMine: id => send('DELETE', path(id) + '/mine'),
  };
}

// 서버가 준 상태를 패널 모드와 동작 가능 여부로 바꾼다. 분석 중에도 이전 결과가 있으면 계속 보여 준다.
export function insightPanel(view) {
  const {state, result, refreshable, inputChanged} = view?.janovel ?? {state:'none'};
  const polling = state === 'queued' || state === 'running';
  const mode = state === 'locked' ? 'locked' : result ? 'done' : polling ? 'working' : state === 'failed' ? 'failed' : state === 'done' ? 'done' : 'empty';
  return {
    mode, polling,
    canRequest: state === 'none' || (state === 'failed' && !result),
    canRefresh: !!refreshable && !polling && !!result,
    notice: inputChanged ? '공고 내용이 바뀌었어요' : null,
  };
}

const points = list => (list ?? []).filter(item => item?.point).map(item => ({text:item.point, sourceIds:item.sourceIds ?? []}));

// 표시 순서대로 빈 항목을 뺀 구역을 만든다. 출처 목록은 result.sources를 따로 그린다.
export function insightSections(result) {
  if (!result) return [];
  const sections = [
    {key:'essayAngles', title:'자소서에서 증명할 것', items:(result.essayAngles ?? []).filter(item => item?.competency)
      .map(item => ({text:item.competency, detail:item.howToProve, sourceIds:[]}))},
    {key:'summary', title:'요약', items:result.summary ? [{text:result.summary, sourceIds:[]}] : []},
    {key:'hiringSignals', title:'회사가 보는 기준', items:(result.hiringSignals ?? []).filter(item => item?.signal)
      .map(item => ({text:item.signal, detail:item.reading, quote:item.postingQuote, sourceIds:item.sourceIds ?? []}))},
    {key:'roleReality', title:'실제로 하는 일', items:points(result.roleReality)},
    {key:'company', title:'회사·현직자 이야기', items:[
      ...(result.company?.overview ? [{text:result.company.overview, sourceIds:[]}] : []),
      ...points(result.company?.recent), ...points(result.voices)]},
    {key:'caveats', title:'확인이 필요한 것', items:points(result.caveats)},
  ];
  return sections.filter(section => section.items.length);
}

export function safeHref(url) {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.href : null;
  } catch { return null; }
}
