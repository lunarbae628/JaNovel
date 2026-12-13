export const posting = {
  company:'소담식품', role:'마케팅',
  sections:[{title:'주요 업무', body:'신제품 체험 행사를 기획하고 고객 설문 결과를 정리합니다.'}],
  questions:[
    {prompt:'고객의 불편 사항을 찾아 해결한 경험을 들려주세요.', limit:500},
    {prompt:'참여자 모집 과정에서 새로운 방법을 시도한 경험을 적어 주세요.', limit:600},
  ],
};

export const samples = [
  {category:'experience', title:'축제 대기 시간 단축', organization:'대학 축제', period:'2026.05',
    situation:'축제 부스에서 주문할 손님과 음식을 받을 손님이 한 줄에 섞여 기다렸습니다.',
    task:'주문을 마친 손님들이 겪는 불편을 줄이기로 했습니다.',
    action:'주문대 옆에 수령대를 따로 마련하고 두 줄 앞에 안내판을 세웠습니다.',
    result:'평균 대기 시간이 20분에서 5분으로 줄었습니다.'},
  {category:'experience', title:'동아리 신입 모집', organization:'사진 동아리', period:'2026.03',
    situation:'신입생들은 동아리 활동을 해 보고 싶어도 가입부터 해야 해서 망설였습니다.',
    action:'가입 전에 수업을 한 번 들어 볼 수 있도록 무료 체험 수업을 열었습니다.',
    result:'체험에 참여한 20명 중 15명이 새 회원이 됐습니다.'},
  {category:'project', title:'봉사 일정 조율', organization:'도서관', period:'2025.09 – 12',
    action:'봉사자마다 가능한 요일을 한 표에 모았습니다.',result:'빈 시간대에 일할 사람을 미리 정할 수 있었습니다.'},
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
