import React, {useEffect, useState} from 'react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {ShieldCheck} from 'lucide-react';
import {Interviews, InterviewDetail} from '../src/pages/Interviews.jsx';
import {InterviewPractice} from '../src/pages/InterviewPractice.jsx';
import {appendPracticeRecord} from '../src/interview-query.js';
import {patchInterviewQuestion, startPracticeRecord} from '../src/interview.js';
import {addDays, todayKey} from '../src/schedule.js';
import {clearRecordings, submitted} from './posting-api.js';

const questions = [
  {id:'a',prompt:'줄을 두 개로 나누면 더 빨라질 거라고 어떻게 알았나요?',
    answerFlow:['수령 지연','주문 줄 관찰','수령 창구 분리'],
    answer:'음식이 다 나왔는데도 앞사람이 메뉴를 고를 때까지 기다리는 손님들이 보였어요. 수령 창구를 따로 두면 그분들이 먼저 음식을 받아 갈 수 있겠다고 생각했습니다.'},
  {id:'b',prompt:'대기 시간은 어떤 방법으로 측정했나요?',answer:'같은 시간대에 줄을 선 순간부터 음식을 받기까지 걸린 시간을 쟀습니다.'},
  {id:'c',prompt:'현장에서 다른 팀원들의 동의는 어떻게 얻었나요?',answer:''},
  {id:'d',prompt:'이 경험을 소담식품의 고객 행사에 어떻게 적용할 수 있을까요?',answer:''},
];

function summary(interview) {
  return [{applicationId:1,questionCount:interview.questions.length,records:interview.records}];
}

export default function InterviewPreview({route,navigate}) {
  const [interview,change] = useState(()=>({
    questions,source:'',records:[startPracticeRecord('last',questions.slice(0,2),165,new Date().toISOString(),'expected')],
  }));
  const [client] = useState(()=>{
    const cache = new QueryClient({defaultOptions:{queries:{staleTime:Infinity}}});
    cache.setQueryData(['interviews'],summary(interview));
    return cache;
  });
  const [session,setSession] = useState(null);
  const [events,update] = useState(()=>[{id:'1',type:'면접',title:'실무 면접',date:addDays(todayKey(),3),time:'14:00'}]);
  const [path,search] = route.split('?');
  const query = new URLSearchParams(search);
  const application = {id:1,company:'소담식품',role:'마케팅',events,interview,questions:[{id:1,prompt:submitted.prompt}],
    sections:[{id:1,title:'주요 업무',body:'신제품 체험 행사를 기획하고 고객 설문 결과를 정리합니다.'}]};
  const flush = async ()=>{};
  useEffect(()=>()=>{client.clear();clearRecordings();},[client]);
  useEffect(()=>{
    client.setQueryData(['interviews'],summary(interview));
  },[client,interview]);
  if (path==='/interviews/1/practice') return <InterviewPractice application={application} session={session} navigate={navigate}
    saveRecord={async record=>change(current=>appendPracticeRecord(current,record))}/>;
  return <QueryClientProvider client={client}>
    <div className="career-layout demo">
      <aside className="career-sidebar">
        <div className="career-brand"><a className="career-wordmark" href="#/">JaNovel.</a></div>
        <nav><a href="#/interviews" aria-current="page">면접 준비</a><a href="#/demo">경험 가져오기</a><a href="#/posting">공고 추가</a></nav>
      </aside>
      <main className="career-main">
        <div className="preview-caption"><ShieldCheck size={15}/>오프라인 미리보기<span>답변과 녹음은 이 화면을 떠나면 사라져요.</span></div>
        {path.startsWith('/interviews/1') ? <InterviewDetail offline application={application} query={query} navigate={navigate}
          onChange={change} record={interview.records.find(row=>path==='/interviews/1/'+row.id)}
          sync={{flush,saved:()=>interview}} preparation={{flush,recordingChanged:(id,hasRecording)=>
            change(current=>patchInterviewQuestion(current,id,{hasRecording}))}}
          onPracticeStart={next=>{setSession(next);navigate('/interviews/1/practice');}}/> :
          path.startsWith('/application/') || path.startsWith('/write/') ?
            <article className="career-content tour-document"><a href="#/interviews/1">면접 준비로 돌아가기</a>
              <h4>{application.company} · {application.role}</h4>
              {path.startsWith('/write/') ? <><strong>{submitted.prompt}</strong><p>{submitted.body}</p></> : <p>{application.sections[0].body}</p>}
            </article> :
            <Interviews query={query} navigate={navigate} view={{applications:[application]}}
              schedules={{save:async event=>update(rows=>[...rows,event])}} onInterviewChange={(_,action)=>change(action)}/>}
      </main>
    </div>
  </QueryClientProvider>;
}
