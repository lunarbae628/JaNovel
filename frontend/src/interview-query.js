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
    async suggestFlow(id,answer,signal) {
      return (await send('POST',path(id)+'/answer-flow',{answer},undefined,{signal,timeoutMs:35000})).body.answerFlow;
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
  const flowsOf=questions=>new Map(questions.map(q=>[q.id,q.answerFlow]));
  let confirmedFlows=flowsOf(initial.questions);
  const queue=createSaveQueue(async entry => {
    if (disposed) throw new Error('편집이 종료됐어요.');
    const epoch=generation;
    const result=await api.save(id,entry.body,saved.version);
    if (!disposed && epoch===generation) {
      // 구버전도 본문과 버전은 저장한다. 응답에서 빠진 키워드는 대기 중인 삭제와 구분한다.
      saved=result;
      const returned=flowsOf(result.questions);
      if (entry.body.questions.some(q=>q.answerFlow && !Array.isArray(returned.get(q.id)) &&
          JSON.stringify(q.answerFlow)!==JSON.stringify(confirmedFlows.get(q.id) ?? []))) {
        throw Object.assign(new Error('서버에서 답변 흐름을 저장하지 못했어요. 서버 업데이트 후 다시 시도해 주세요.'),
          {code:'ANSWER_FLOW_UNSUPPORTED'});
      }
      confirmedFlows=flowsOf(entry.body.questions);
      savedRevision=entry.revision;
      if (revision===entry.revision) {draft=result; onChange(draft);}
      onSaved(result);
    }
    return result;
  });
  function flush() {
    if (revision!==savedRevision && revision!==queuedRevision) {
      queuedRevision=revision;
      return queue.push({body:interviewBody(draft),revision});
    }
    return queue.flush();
  }
  return {
    value:()=>draft, saved:()=>saved,
    unsaved:()=>revision!==savedRevision,
    change(action) {
      draft=action(draft); revision++; onChange(draft);
      if (queue.pending()) flush().catch(()=>{});
    },
    flush,
    receive(view) {
      if (revision!==savedRevision || queue.pending() || view.version < saved.version) return;
      draft=saved=view; confirmedFlows=flowsOf(view.questions); queue.reset(); onChange(draft);
    },
    reset(view) {
      generation++;
      queue.reset(); draft=saved=view; confirmedFlows=flowsOf(view.questions);
      revision=savedRevision=0; queuedRevision=-1; onChange(draft);
    },
    recordingChanged(questionId,hasRecording) {
      const patch=view=>({...view,questions:view.questions.map(question=>question.id===questionId ? {...question,hasRecording} : question)});
      draft=patch(draft);saved=patch(saved);onChange(draft);
    },
    dispose() {disposed=true;queue.reset();},
  };
}

export function createInterviewSessions() {
  const editors=new Map();
  return {
    open(id,create) {if(!editors.has(id))editors.set(id,create());return editors.get(id);},
    remove(id) {editors.get(id)?.dispose();editors.delete(id);},
    unsaved() {return [...editors.values()].some(editor=>editor.unsaved());},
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
