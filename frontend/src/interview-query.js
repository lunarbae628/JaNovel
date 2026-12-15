import {createSaveQueue} from './save-queue.js';
import {todayKey} from './schedule.js';

export const interviewKey = id => ['interview',id];
export function interviewBody(view) {
  return {source:view.source, questions:view.questions.map(({id,prompt,answer,answerFlow}) =>
    ({id,prompt,answer,...(answerFlow && {answerFlow})})),
    records:view.records.map(({id,createdAt,duration,mode,note,questions}) => ({id,createdAt,duration,mode,note,
      questions:questions.map(({id,prompt}) => ({id,prompt}))}))};
}
export function interviewApi(send) {
  const path = id => '/api/applications/' + id + '/interview';
  return {
    async list() {return (await send('GET','/api/interviews')).body;},
    async get(id) {return (await send('GET',path(id))).body;},
    async suggestFlow(id,answer) {
      return (await send('POST',path(id)+'/answer-flow',{answer},undefined,{timeoutMs:35000})).body.answerFlow;
    },
    async save(id,body,version) {
      if (!Number.isInteger(id)) throw new Error('지원 건을 서버에 저장한 뒤 다시 시도해 주세요.');
      return (await send('PUT',path(id),interviewBody(body),version)).body;
    },
  };
}
export function appendPracticeRecord(view, record) {
  return {...view,records:[record,...view.records.filter(item=>item.id!==record.id)]};
}

// 편집 중인 값과 조회 캐시를 분리한다. 재조회는 저장 중인 글의 기준 버전을 바꾸지 않는다.
export function createInterviewEditor(api, id, initial, {onChange=()=>{},onSaved=()=>{}}={}) {
  let draft=initial, saved=initial, revision=0, savedRevision=0, queuedRevision=-1, disposed=false, generation=0;
  const queue=createSaveQueue(async (entry,version) => {
    if (disposed) throw new Error('편집이 종료됐어요.');
    const epoch=generation;
    const result=await api.save(id,entry.body,version);
    if (!disposed && epoch===generation) {
      saved=result; savedRevision=entry.revision;
      if (revision===entry.revision) {draft=result; onChange(draft);}
      onSaved(result);
    }
    return result;
  },{version:initial.version});
  function flush() {
    if (revision!==savedRevision && revision!==queuedRevision) {
      queuedRevision=revision;
      return queue.push({body:interviewBody(draft),revision});
    }
    return queue.flush();
  }
  return {
    value:()=>draft, saved:()=>saved,
    change(action) {
      draft=action(draft); revision++; onChange(draft);
      if (queue.pending()) flush().catch(()=>{});
    },
    flush,
    receive(view) {
      if (revision!==savedRevision || queue.pending() || view.version < saved.version) return;
      draft=saved=view; queue.reset(view.version); onChange(draft);
    },
    reset(view) {
      generation++;
      queue.reset(view.version); draft=saved=view; revision=savedRevision=0; queuedRevision=-1; onChange(draft);
    },
    recordingChanged(questionId,hasRecording) {
      const patch=view=>({...view,questions:view.questions.map(question=>question.id===questionId ? {...question,hasRecording} : question)});
      draft=patch(draft);saved=patch(saved);onChange(draft);
    },
    dispose() {disposed=true;},
  };
}

export function createInterviewSessions() {
  const editors=new Map();
  return {
    open(id,create) {if(!editors.has(id))editors.set(id,create());return editors.get(id);},
    dispose() {editors.forEach(editor=>editor.dispose());editors.clear();},
  };
}

export function leaveInterview(flush, navigate, path) {
  flush().catch(() => {});
  navigate(path);
}

export const interviewListOptions = api => ({queryKey:['interviews'],queryFn:()=>api.list()});
export const interviewList = (applications, rows) => applications.map(application => ({application,
  ...(rows.find(row => row.applicationId===application.id) || {questionCount:0,records:[]}),
}));
export function plannedInterviews(application, today = todayKey()) {
  const events = application.events.filter(event => event.type === '면접');
  const dated = events.filter(event => event.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const active = [...dated.filter(event => (event.endDate || event.date) >= today), ...events.filter(event => !event.date)];
  return active.length ? active : dated.slice(-1);
}

export function interviewPreparationList(summaries, today = todayKey()) {
  return summaries.map(summary => ({...summary, events: plannedInterviews(summary.application, today)}))
    .filter(({events, questionCount}) => events.length || questionCount > 0);
}

export const interviewAddressState = application => application ? 'ready' : 'notFound';
