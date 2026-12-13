// 오프라인 빌드에서만 공고 화면의 요청에 예시로 응답한다.
const example = {
  company:'소담식품',role:'마케팅',deadlineKind:'fixed',deadline:'2027-01-31',deadlineTime:'18:00',
  sections:[{title:'주요 업무',body:'신제품 체험 행사를 기획하고 고객 설문 결과를 정리합니다.'},
    {title:'지원 요건',body:'전공 제한 없음'}],
  stages:['서류 전형','실무 면접','최종 면접'],
  questions:[{prompt:'사람들이 겪는 불편을 해결한 경험을 들려주세요.',limit:500}],
};

export async function authorizedFetch(path,{signal}={}) {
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
export const auth = {bindFetch:()=>authorizedFetch};
