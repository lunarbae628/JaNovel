export const improvementPath = '/admin/improvement-requests';
export const improvementKey = ['improvements'];
export const dashboardKey = [...improvementKey, 'dashboard'];

export async function refreshImprovements(client) {
  // 변경 전에 시작한 첫 조회도 이전 결과를 덮어쓰지 않게 다시 요청한다.
  await client.cancelQueries({queryKey:improvementKey});
  await client.invalidateQueries({queryKey:improvementKey});
}

export function submission(value, previous) {
  const content = value.trim();
  if (!content || value.length > 1000) return null;
  return previous?.content === content ? previous : {requestId:crypto.randomUUID(), content};
}

export function improvementApi(send) {
  const inbox = '/api' + improvementPath;
  return {
    submit: input => send('POST', '/api/improvement-requests', input),
    async list(unread, before, signal) {
      const params = new URLSearchParams({unread});
      if (before) params.set('before', before);
      return (await send('GET', inbox + '?' + params, undefined, undefined, {signal})).body;
    },
    read: id => send('PUT', inbox + '/' + id + '/read'),
  };
}

export function inboxItems(pages, unread, open) {
  const items = pages.flatMap(page => page.items).filter(item => !unread || !item.readAt || item.id === open?.id);
  if (open && !items.some(item => item.id === open.id)) {
    const next = items.findIndex(item => item.id < open.id);
    items.splice(next < 0 ? items.length : next, 0, open);
  }
  return items;
}

export function markRead(data, id, readAt = new Date().toISOString()) {
  if (!data?.pages.some(page => page.items.some(item => item.id === id && !item.readAt))) return data;
  return {...data, pages:data.pages.map(page => ({
    ...page, unread:Math.max(0, page.unread - 1),
    items:page.items.map(item => item.id === id ? {...item, readAt} : item),
  }))};
}
