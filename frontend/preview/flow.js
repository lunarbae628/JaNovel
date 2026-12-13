export const posting = {
  company:'모노랩', role:'백엔드 엔지니어',
  sections:[{title:'주요 업무', body:'백엔드 API 개발, 성능 최적화 및 팀 간 협업'}],
  questions:[
    {prompt:'서비스 응답 시간을 개선한 경험과 결과를 설명해 주세요.', limit:700},
    {prompt:'코드 리뷰 과정에서 동료와 협업한 경험을 적어 주세요.', limit:600},
  ],
};

export const samples = [
  {category:'project', title:'상품 검색 속도 개선', organization:'모노마켓', period:'2026.03 – 05',
    situation:'상품이 늘면서 검색 요청이 느려졌습니다.', task:'검색 API의 응답 시간을 줄이는 일을 맡았습니다.',
    action:'실행 계획을 살펴보고 자주 쓰는 검색 조건에 복합 인덱스를 적용했습니다.',
    result:'같은 조건에서 검색 응답 시간이 820ms에서 140ms로 줄었습니다.'},
  {category:'experience', title:'팀 코드 리뷰 방식 개선', organization:'개발 동아리', period:'2025.09 – 12',
    situation:'팀원마다 코드 리뷰 기준이 달라 같은 수정 요청이 반복됐습니다.',
    action:'동료들과 협업해 자주 나오는 의견을 정리하고 공통 체크리스트를 만들었습니다.',
    result:'리뷰 전에 각자 확인할 항목을 공유해 반복되는 수정 요청을 줄였습니다.'},
  {category:'skill', title:'Java · Spring Boot', content:'Spring Boot로 상품 검색 API와 통합 테스트를 작성했습니다.'},
];

export function nextStep(inbox, provider) {
  if (inbox.length) return 'review';
  return provider ? 'request' : 'choose';
}

export function acceptItems(inbox, ids, saved) {
  const selected = new Set(ids);
  return {
    saved:[...saved, ...inbox.filter(item => selected.has(item.clientId))],
    inbox:inbox.filter(item => !selected.has(item.clientId)),
  };
}

export function exampleDraft(items, ids) {
  return items.filter(item => ids.includes(item.clientId)).map(item =>
    [item.situation, item.task, item.action, item.result, item.content].filter(Boolean).join(' ') || item.title
  ).join('\n\n');
}
