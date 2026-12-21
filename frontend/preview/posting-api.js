// 오프라인 빌드에서만 공고와 면접 화면의 요청에 예시로 응답한다.
const example = {
  company:'소담식품',role:'마케팅',deadlineKind:'fixed',deadline:'2027-01-31',deadlineTime:'18:00',
  sections:[{title:'주요 업무',body:'신제품 체험 행사를 기획하고 고객 설문 결과를 정리합니다.'},
    {title:'지원 요건',body:'전공 제한 없음'}],
  stages:['서류 전형','실무 면접','최종 면접'],
  questions:[{prompt:'사람들이 겪는 불편을 해결한 경험을 들려주세요.',limit:500}],
};

export const submitted = {
  questionId:1, position:1, prompt:example.questions[0].prompt,
  body:'축제 부스에서 주문할 손님과 음식을 받을 손님이 한 줄에 섞여 기다렸습니다. 주문대 옆에 수령대를 따로 마련하고 두 줄 앞에 안내판을 세웠습니다. 평균 대기 시간이 20분에서 5분으로 줄었습니다.',
};
const recordings = new Map();
export function clearRecordings() {
  for (const url of recordings.values()) URL.revokeObjectURL(url);
  recordings.clear();
}

export async function authorizedFetch(path,{signal,method='GET',body}={}) {
  if (path==='/api/applications/1/submissions') return Response.json([submitted]);
  if (path.endsWith('/submissions')) return Response.json([]);
  if (path==='/api/questions/1/writing') return Response.json({versions:[{id:1,draft:{body:submitted.body}}]});
  if (path.endsWith('/recording')) {
    const url = recordings.get(path);
    if (method==='GET') return url ? Response.json({url}) : Response.json({error:'RECORDING_NOT_FOUND'},{status:404});
    if (url) URL.revokeObjectURL(url);
    if (method==='PUT') recordings.set(path,URL.createObjectURL(body.get('audio')));
    else recordings.delete(path);
    return new Response(null,{status:204});
  }
  if (path==='/api/postings/import' || path==='/api/postings/import-image') {
    await new Promise(resolve=>setTimeout(resolve,1100));
    signal?.throwIfAborted();
    if (path.endsWith('image')) {
      return Response.json({status:'COMPLETED',result:{...example,deadlineKind:'always_open',deadline:'',deadlineTime:''}});
    }
    return Response.json(example);
  }
  if (path==='/api/me/essay-template') return Response.json({questions:[{prompt:'협업을 통해 목표를 달성한 경험을 적어 주세요.',limit:700}]});
  return new Response(null,{status:204});
}
export const apiOrigin = '';
export const auth = {bindFetch:()=>authorizedFetch};
