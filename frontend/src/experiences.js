export const experienceCategories = [
  ['experience','경험'], ['project','프로젝트'], ['education','학력'], ['skill','기술'],
  ['certificate','자격증'], ['award','수상'],
];

const sharedFields = [['title','제목',200], ['organization','기관',200], ['period','기간',100]];
const starFields = [['situation','상황',1000], ['task','역할·과제',1000], ['action','행동',3000], ['result','결과',1000]];
const contentFields = [['content','내용',4000]];

export function experienceFields(category) {
  const detailFields = category === 'experience' || category === 'project' ? starFields : contentFields;
  return [...sharedFields, ...detailFields];
}

export function changeExperienceCategory(item, category, confirmLoss) {
  const nextKeys = new Set(experienceFields(category).map(([key]) => key));
  const removed = experienceFields(item.category).filter(([key]) => !nextKeys.has(key));
  const filled = removed.filter(([key]) => item[key]?.trim()).map(([, label]) => label);
  if (filled.length && !confirmLoss(filled.join(', ') + ' 입력이 지워져요. 분류를 바꿀까요?')) return item;

  const next = {...item, category};
  for (const [key] of removed) delete next[key];
  return next;
}

export const experienceKey = ['experiences'];

function experienceBody(item) {
  return {category:item.category, ...Object.fromEntries(experienceFields(item.category).map(([key]) => [key,item[key] ?? '']))};
}

export function experienceApi(send) {
  const base = '/api/experiences';
  const path = id => base + '/' + encodeURIComponent(id);
  return {
    list: async options => (await send('GET', base, undefined, undefined, options)).body,
    save: async (item, version) => (await send('PUT', path(item.clientId), experienceBody(item), version)).body,
    remove: (clientId, version) => send('DELETE', path(clientId), undefined, version),
    importItems: async items => (await send('POST', base + '/import', {
      items:items.map(item => ({clientId:item.clientId, ...experienceBody(item)})),
    })).body,
  };
}

export function groupExperiences(items) {
  return experienceCategories.map(([category, label]) => ({category, label,
    items:items.filter(item => item.category === category),
  })).filter(group => group.items.length);
}

export function asExperience(item) {
  const text = experienceFields(item.category).slice(1).filter(([key]) => item[key])
    .map(([key,label]) => label + ': ' + item[key]).join('\n');
  return {id:item.clientId, title:item.title, text, result:item.result || ''};
}

export function filterExperiences(items, category, search) {
  const term = search.trim().toLowerCase();
  return items.filter(item => (!category || item.category === category) &&
    (!term || experienceFields(item.category).some(([key]) => item[key]?.toLowerCase().includes(term))));
}
