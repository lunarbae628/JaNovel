export const contextCategories = [
  ['experience','경험'], ['project','프로젝트'], ['education','학력'], ['skill','기술'],
  ['certificate','자격증'], ['award','수상'], ['style','문체 선호'], ['goal','희망 직무'],
];
export const contextFields = [
  ['title','제목',200], ['organization','기관',200], ['period','기간',100],
  ['role','역할',200], ['content','내용',4000], ['result','결과',1000],
];
export const contextKey = ['context-items'];

export function contextBody(item) {
  return {category:item.category, ...Object.fromEntries(contextFields.map(([key]) => [key,item[key] ?? '']))};
}

export function contextApi(send) {
  const base = '/api/context-items';
  const path = id => base + '/' + encodeURIComponent(id);
  return {
    list: async options => (await send('GET', base, undefined, undefined, options)).body,
    save: async (item, version) => (await send('PUT', path(item.clientId), {...contextBody(item), source:item.source}, version)).body,
    remove: (clientId, version) => send('DELETE', path(clientId), undefined, version),
    importItems: async (source, items) => (await send('POST', base + '/import', {
      source, items:items.map(item => ({clientId:item.clientId, ...contextBody(item)})),
    })).body,
  };
}

export function groupContext(items) {
  return contextCategories.map(([category, label]) => ({category, label,
    items:items.filter(item => item.category === category),
  })).filter(group => group.items.length);
}

export function experienceItems(items) {
  return items.filter(item => !['style','goal'].includes(item.category));
}

export function asExperience(item) {
  const text = contextFields.slice(1).filter(([key]) => item[key])
    .map(([key,label]) => label + ': ' + item[key]).join('\n');
  return {id:item.clientId, title:item.title, text, result:item.result || ''};
}

export function filterContext(items, category, search) {
  const term = search.trim().toLowerCase();
  return items.filter(item => (!category || item.category === category) &&
    (!term || contextFields.some(([key]) => item[key]?.toLowerCase().includes(term))));
}
