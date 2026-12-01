import {createQuestion,updateDraft,snapshot} from './model.js';

export const MONOLAB_COMPARISON_SAMPLE='monolab-comparison';

const motivation='사용자가 남긴 기록은 필요할 때 다시 찾아보더라도 그 내용을 믿을 수 있어야 한다고 생각합니다. 문서의 저장과 변경 이력을 다루는 모노랩 백엔드 직무에 지원한 이유입니다. 팀 프로젝트를 하며 이전에 어떤 내용이 저장되었는지 묻는 사용자를 만났고, 그 질문에 답하려면 화면보다 먼저 데이터가 남는 흐름을 이해하는 데 시간을 써야 한다는 점을 배웠습니다.';

const investigation='오류가 발생한 뒤에는 서버 로그를 차례로 확인해 문제가 생긴 위치를 찾았습니다.';
const retryInvestigation='타임아웃 직후 같은 요청을 다시 보내자 파일은 두 개가 되고 목록에는 한 건만 나타났습니다.';
const experience=`대학 팀 프로젝트에서 문서 등록 API와 버전 목록을 맡았습니다. 파일을 남긴 뒤 목록에 표시할 정보를 저장하다 연결이 끊기는 경우가 있었습니다. ${investigation} 저장 요청마다 처리 상태를 남기고 다시 실행할 때 끝난 단계는 건너뛰게 했습니다. 파일은 있는데 목록에서 찾을 수 없는 경우도 검증에 포함했습니다.`;

const collaboration='처음에는 제가 재현한 문제를 팀원이 그대로 확인하기 어려웠습니다. 같은 입력을 보내도 작업 환경에 따라 결과가 달라졌기 때문입니다. 요청 순서와 응답 내용, 기대하는 상태를 이슈에 함께 적고, 코드 리뷰에서는 각자의 화면에서 그 절차를 따라 해 봤습니다. 이후 비슷한 문의가 들어오면 담당자가 자리를 비웠을 때도 다른 팀원이 확인을 이어 갈 수 있었습니다.';
const serviceDesign='복구 기능을 만든 뒤 기획 담당자와 오류 안내 문구를 다시 살폈습니다. 파일이 남아 자동으로 복구될 상황에서도 화면이 단순히 저장에 실패했다고만 안내하니, 사용자가 여러 번 버튼을 누를 수 있었습니다. 잠시 뒤 확인할 수 있는 경우와 다시 파일을 보내야 하는 경우를 나눠 표시했습니다. 서버에 저장된 상태를 사용자에게 어떻게 전달하는지도 개발 과정에서 같이 고민하게 됐습니다.';

const goal='입사 후에는 먼저 실제 문서가 생성되고 수정되는 과정을 따라가며 어떤 상황에서 사용자의 문의가 들어오는지 살펴보겠습니다. 변경 이력이나 저장 기능을 맡게 된다면 구현에 앞서 실패했을 때 어떤 기록을 남겨야 원인을 다시 확인할 수 있는지 팀과 정리하겠습니다. 작은 기능부터 구현 의도와 검증 결과를 코드 리뷰에서 설명할 수 있는 개발자가 되겠습니다.';

export function createMonolabComparisonQuestion(){
 const original=[motivation,experience,collaboration,goal].join('\n\n');
 const phrase=original.replace('흐름을 이해하는 데','흐름을 파악하는 데');
 const sentence=phrase.replace(investigation,retryInvestigation);
 const paragraph=sentence.replace(collaboration,serviceDesign);
 const records=[
  ['원문','지원 동기와 저장 실패를 다룬 경험, 입사 후 목표',original],
  ['표현 일부 변경','첫 문단에서 ‘이해하는’을 ‘파악하는’으로 바꿨어요.',phrase],
  ['문장 변경','둘째 문단에서 실패를 확인한 문장 한 개를 바꿨어요.',sentence],
  ['문단 변경','셋째 문단을 코드 리뷰 경험에서 오류 안내 개선 경험으로 바꿨어요.',paragraph],
 ];
 let question=createQuestion('지원 동기와 입사 후 목표를 작성해 주세요. (비교 연습)',1000);
 const branch=question.branches[0];
 branch.name='지원 동기 비교 연습';
 for(const [title,description,text] of records)question=snapshot(updateDraft(question,branch.id,text),branch.id,title,description);
 return {...question,activeBranchId:branch.id,sample:MONOLAB_COMPARISON_SAMPLE};
}
