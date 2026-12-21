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

function examples() {
  const today=todayKey();
  const entries=[
    ['소담식품','마케팅','신제품 체험 행사를 기획하고 고객 설문 결과를 정리합니다.',questions],
    ['파인랩스','서버 개발자','서비스 API를 개발하고 운영 중인 시스템의 병목을 찾습니다.',[]],
    ['노을테크','Backend Engineer','결제와 정산 시스템을 개발하고 거래 데이터의 정합성을 검증합니다.',[
      {id:'payment',prompt:'결제 요청이 두 번 들어오면 어떻게 처리하겠어요?',answer:'같은 주문의 결제 요청인지 먼저 확인합니다.'},
      {id:'settlement',prompt:'정산 금액이 맞지 않을 때 무엇부터 확인하나요?',answer:''},
    ]],
    ['아침금융','플랫폼 엔지니어','금융 서비스의 배포와 모니터링을 자동화합니다.',[
      {id:'ops',prompt:'장애를 처음 발견한 순간부터 복구까지 설명해 주세요.',answer:''},
    ]],
    ['클라우드웨이브','백엔드 개발자','기업 고객의 사용량을 집계하고 청구 API를 개발합니다.',[]],
    ['모두의지도','서버 개발자','지도 검색 서비스의 응답 시간을 개선합니다.',[
      {id:'map',prompt:'검색 속도를 개선한 효과를 어떻게 측정했나요?',answer:''},
    ]],
  ];
  return entries.map(([company,role,body,items],i)=>({
    id:i+1, company, role, sections:[{id:1,title:'주요 업무',body}],
    questions:i===0?[{id:1,prompt:submitted.prompt}]:[],
    events:[{id:'meeting-'+i,type:'면접',title:'1차 실무 면접',date:i<4?addDays(today,i+3):'',time:i<4?'14:00':''},
      ...(company==='노을테크'?[{id:'second',type:'면접',title:'2차 인성 면접',date:addDays(today,10),time:'10:00'}]:[])],
    interview:{questions:items,source:'',records:i===0?
      [startPracticeRecord('last',items.slice(0,2),165,new Date().toISOString(),'expected')]:[]},
  }));
}

function summary(applications) {
  return applications.map(({id,interview})=>({applicationId:id,questionCount:interview.questions.length,records:interview.records}));
}

export default function InterviewPreview({route,navigate}) {
  const [applications,update]=useState(examples);
  const [client] = useState(()=>{
    const cache = new QueryClient({defaultOptions:{queries:{staleTime:Infinity}}});
    cache.setQueryData(['interviews'],summary(applications));
    return cache;
  });
  const [session,setSession] = useState(null);
  const [path,search] = route.split('?');
  const query = new URLSearchParams(search);
  const id=Number(path.split('/')[2]);
  const application=applications.find(item=>item.id===id);
  const interview=application?.interview;
  const root='/interviews/'+id;
  const edit=(target,action)=>update(rows=>rows.map(row=>row.id===target?action(row):row));
  const changeInterview=(target,action)=>edit(target,row=>({...row,interview:action(row.interview)}));
  const change=action=>changeInterview(id,action);
  const flush = async ()=>{};
  useEffect(()=>()=>{client.clear();clearRecordings();},[client]);
  useEffect(()=>{
    client.setQueryData(['interviews'],summary(applications));
  },[client,applications]);
  if (application && path===root+'/practice') return <InterviewPractice application={application} query={query} session={session} navigate={navigate}
    saveRecord={async record=>change(current=>appendPracticeRecord(current,record))}/>;
  return <QueryClientProvider client={client}>
    <div className="career-layout demo">
      <aside className="career-sidebar">
        <div className="career-brand"><a className="career-wordmark" href="#/">JaNovel.</a></div>
        <nav><a href="#/interviews" aria-current="page">면접 준비</a><a href="#/demo">경험 가져오기</a><a href="#/posting">공고 추가</a></nav>
      </aside>
      <main className="career-main">
        <div className="preview-caption"><ShieldCheck size={15}/>오프라인 미리보기<span>답변과 녹음은 이 화면을 떠나면 사라져요.</span></div>
        {application && path.startsWith('/interviews/') ? <InterviewDetail key={id} offline application={application} query={query} navigate={navigate}
          onChange={change} record={interview.records.find(row=>path===root+'/'+row.id)}
          sync={{flush,saved:()=>interview}} preparation={{flush,recordingChanged:(id,hasRecording)=>
            change(current=>patchInterviewQuestion(current,id,{hasRecording}))}}
          onPracticeStart={next=>{setSession(next);navigate(root+'/practice?round='+encodeURIComponent(next.roundId ?? ''));}}/> :
          application && (path.startsWith('/application/') || path.startsWith('/write/')) ?
            <article className="career-content tour-document"><a href={'#'+root}>면접 준비로 돌아가기</a>
              <h4>{application.company} · {application.role}</h4>
              {path.startsWith('/write/') ? <><strong>{submitted.prompt}</strong><p>{submitted.body}</p></> : <p>{application.sections[0].body}</p>}
            </article> :
            <Interviews query={query} navigate={navigate} view={{applications}}
              schedules={{save:async (event,target)=>edit(target.id,row=>({...row,events:[...row.events,event]}))}}
              onInterviewChange={changeInterview}/>}
      </main>
    </div>
  </QueryClientProvider>;
}
