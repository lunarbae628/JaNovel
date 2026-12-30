import {createSaveQueue} from './save-queue.js';
import {todayKey} from './schedule.js';

export const interviewKey = id => ['interview',id];
const questionBody = ({id,prompt,answer,answerFlow,roundId}) => ({id,prompt,answer,...(answerFlow && {answerFlow}),...(roundId && {roundId})});
const recordBody = ({id,createdAt,duration,mode,note,questions}) => ({id,createdAt,duration,mode,note,
  questions:questions.map(({id,prompt}) => ({id,prompt}))});
export function interviewBody({source,questions,records}) {
  return {source,questions:questions.map(questionBody),records:records.map(recordBody)};
}

const maxBytes = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const jsonBytes = value => encoder.encode(JSON.stringify(value)).length;
// 입력할 때마다 전체 면접을 직렬화하지 않고 바뀐 질문과 기록만 다시 센다.
const sizes = new WeakMap();
function itemBytes(items, body) {
  let total = Math.max(0,items.length-1); // 배열 안의 쉼표
  for (const item of items) {
    if (!sizes.has(item)) sizes.set(item,jsonBytes(body(item)));
    total += sizes.get(item);
  }
  return total;
}
export function interviewRemainingBytes({source,questions,records}) {
  return maxBytes - jsonBytes({source,questions:[],records:[]}) - itemBytes(questions,questionBody) - itemBytes(records,recordBody);
}
export function interviewSizeMessage(remaining) {
  return '면접 준비 저장 용량 2 MiB를 '+(-remaining).toLocaleString('ko-KR')+'바이트 초과했어요. 답변이나 연습 메모를 줄여 주세요.';
}
function checkSize(view) {
  const remaining=interviewRemainingBytes(view);
  if (remaining<0) throw Object.assign(new Error(interviewSizeMessage(remaining)),{status:413,code:'INTERVIEW_TOO_LARGE'});
}

export function interviewApi(send) {
  const path = id => '/api/applications/' + id + '/interview';
  const researchView = async (id,signal) =>
    (await send('GET',path(id)+'/research',undefined,undefined,{signal})).body;
  const resumePath = id => id == null ? '/api/resume' : path(id)+'/resume';
  return {
    async list() {return (await send('GET','/api/interviews')).body;},
    async get(id) {return (await send('GET',path(id))).body;},
    async portfolio(id,signal) {
      return (await send('GET','/api/applications/'+id+'/portfolio',undefined,undefined,{signal})).body;
    },
    async savePortfolio(id,file,version,body) {
      const data = new FormData();
      data.append('file',file);
      data.append('body',body);
      return (await send('PUT','/api/applications/'+id+'/portfolio',data,version)).body;
    },
    async deletePortfolio(id,version) {
      return (await send('DELETE','/api/applications/'+id+'/portfolio',undefined,version)).body;
    },
    async resume(id,signal) {
      return (await send('GET',resumePath(id),undefined,undefined,{signal})).body;
    },
    async saveResume(id,body,version,{file,defaultVersion}={}) {
      let data=defaultVersion ? {defaultVersion} : {body};
      if (file) {
        data=new FormData();
        data.append('file',file);
        data.append('body',body);
      }
      return (await send('PUT',resumePath(id),data,version)).body;
    },
    researchView,
    async research(id,requestId,signal) {
      const report = (await send('POST',path(id)+'/research?requestId='+requestId,undefined,undefined,{signal,timeoutMs:100_000})).body;
      if (!report.running) return report;
      // 면접 등록 때 이미 시작한 조사는 질문 생성을 취소해도 계속된다.
      while (true) {
        signal.throwIfAborted();
        const current = await researchView(id,signal);
        if (current.status !== 'running') return {count:current.findings.length, failed:current.status !== 'ready'};
        await new Promise(resolve => setTimeout(resolve,2000));
      }
    },
    async cancelSuggestions(id,requestId) {
      await send('DELETE',path(id)+'/suggestions/'+requestId,undefined,undefined,{keepalive:true});
    },
    async suggestQuestions(id,selection,signal) {
      return (await send('POST',path(id)+'/suggestions',selection,undefined,{signal,timeoutMs:100_000})).body.questions;
    },
    async suggestFlow(id,answer,signal) {
      return (await send('POST',path(id)+'/answer-flow',{answer},undefined,{signal,timeoutMs:50_000})).body.answerFlow;
    },
    async save(id,body,version,options) {
      if (!Number.isInteger(id)) throw new Error('지원 건을 서버에 저장한 뒤 다시 시도해 주세요.');
      checkSize(body);
      return (await send('PUT',path(id),interviewBody(body),version,options)).body;
    },
  };
}
export function appendPracticeRecord(view, record) {
  const next={...view,records:[record,...view.records.filter(item=>item.id!==record.id)]};
  if (next.records.length>1000) throw new Error('연습 기록은 1,000개까지 저장할 수 있어요.');
  checkSize(next);
  return next;
}

// 편집 중인 값과 조회 캐시를 분리한다. 재조회는 저장 중인 글의 기준 버전을 바꾸지 않는다.
export function createInterviewEditor(api, id, initial, {onChange=()=>{},onSaved=()=>{}}={}) {
  let draft=initial, saved=initial, revision=0, savedRevision=0, queuedRevision=-1, disposed=false, generation=0;
  const flowsOf=questions=>new Map(questions.map(q=>[q.id,q.answerFlow]));
  let confirmedFlows=flowsOf(initial.questions);
  const queue=createSaveQueue(async entry => {
    if (disposed) throw new Error('편집이 종료됐어요.');
    const epoch=generation;
    const options=entry.options;
    entry.options=undefined; // 실패 후 같은 항목을 다시 보낼 때는 인증 갱신을 허용한다.
    const result=await api.save(id,entry.body,saved.version,options);
    if (!disposed && epoch===generation) {
      // 구버전도 본문과 버전은 저장한다. 응답에서 빠진 키워드는 대기 중인 삭제와 구분한다.
      saved=result;
      const rounds=new Map(result.questions.map(q=>[q.id,q.roundId]));
      if (entry.body.questions.some(q=>q.roundId && rounds.get(q.id)!==q.roundId)) {
        throw Object.assign(new Error('서버에서 면접 회차를 저장하지 못했어요. 서버 업데이트 후 다시 시도해 주세요.'),
          {code:'INTERVIEW_ROUND_UNSUPPORTED'});
      }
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
  function flush(options) {
    if (revision!==savedRevision && revision!==queuedRevision) {
      queuedRevision=revision;
      return queue.push({body:interviewBody(draft),revision,options});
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
    get(id) {return editors.get(id);},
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
export function interviewRounds(application) {
  let number = 0;
  return application.events.filter(event => event.type === '면접').map(event => {
    const explicit = event.title?.match(/^(\d{1,3})\s*차/);
    number = explicit ? Number(explicit[1]) : number + 1;
    let title = explicit ? event.title : number + '차 ' + (event.title || '면접');
    if (event.interviewType && !title.includes(event.interviewType)) {
      title = /^\d+\s*차\s*면접$/.test(title)
        ? number + '차 ' + event.interviewType + ' 면접' : title + ' · ' + event.interviewType;
    }
    return {...event, number, title};
  });
}

export function plannedInterviews(application, today = todayKey()) {
  const events = interviewRounds(application);
  const dated = events.filter(event => event.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const active = [...dated.filter(event => (event.endDate || event.date) >= today), ...events.filter(event => !event.date).reverse()];
  return active.length ? active : dated.slice(-1);
}

export function interviewPreparationList(summaries, today = todayKey()) {
  return summaries.map(summary => ({...summary, events: plannedInterviews(summary.application, today)}))
    .filter(({events, questionCount}) => events.length || questionCount > 0);
}

export const interviewAddressState = application => application ? 'ready' : 'notFound';
