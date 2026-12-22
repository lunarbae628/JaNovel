export const insightKey = id => ['insight', id];

export function insightApi(send) {
  const path = id => '/api/applications/' + id + '/insight';
  return {
    async get(id, signal) { return (await send('GET', path(id), undefined, undefined, {signal})).body; },
    async request(id, strategy = false) { return (await send('POST', path(id) + (strategy ? '?strategy=true' : ''))).body; },
    removeMine: (id, version) => send('DELETE', path(id) + '/mine', undefined, version),
  };
}

// 서버가 준 상태를 패널 모드와 동작 가능 여부로 바꾼다. 분석 중에도 이전 결과가 있으면 계속 보여 준다.
export function insightPanel(view) {
  const {state, result, refreshable, inputChanged} = view?.janovel ?? {state:'none'};
  const analyzing = state === 'queued' || state === 'running';
  const polling = analyzing || ['queued','running'].includes(view?.janovel?.strategy?.state);
  const mode = state === 'locked' ? 'locked' : result ? 'done' : polling ? 'working' : state === 'failed' ? 'failed' : 'empty';
  return {
    mode, polling, analyzing,
    canRequest: state === 'none' || (state === 'failed' && !result),
    canRefresh: !!refreshable && !polling && !!result,
    notice: state === 'failed' && result ? '다시 분석하지 못했어요. 이전 결과를 보여 줘요.' : inputChanged ? '공고 내용이 바뀌었어요' : null,
  };
}

const str = value => typeof value === 'string' ? value : '';
const ids = value => Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
// Point({point, sourceIds})와 일반 문자열(caveats)을 모두 {text, sourceIds}로 만든다.
const point = item => typeof item === 'string' ? {text:item, sourceIds:[]} : {text:str(item?.point), sourceIds:ids(item?.sourceIds)};
const points = list => (Array.isArray(list) ? list : []).map(point).filter(item => item.text);

// 표시 순서대로 빈 항목을 뺀 구역을 만든다. 출처 목록은 result.sources를 따로 그린다.
export function insightSections(result) {
  if (!result) return [];
  const sections = [
    {key:'essayAngles', title:'자소서에서 증명할 것', items:(Array.isArray(result.essayAngles) ? result.essayAngles : []).filter(item => str(item?.competency))
      .map(item => ({text:item.competency, detail:str(item.howToProve), sourceIds:[]}))},
    {key:'summary', title:'요약', items:str(result.summary) ? [{text:result.summary, sourceIds:[]}] : []},
    {key:'hiringSignals', title:'회사가 보는 기준', items:(Array.isArray(result.hiringSignals) ? result.hiringSignals : []).filter(item => str(item?.signal))
      .map(item => ({text:item.signal, detail:str(item.reading), quote:str(item.postingQuote), sourceIds:ids(item.sourceIds)}))},
    {key:'roleReality', title:'실제로 하는 일', items:points(result.roleReality)},
    {key:'company', title:'회사·현직자 이야기', items:[
      ...points(result.company?.overview ? [result.company.overview] : []),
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
