export function dashboardStages(statuses, group, status) {
  return statuses.filter(item => (!group || item.group === group) && (!status || String(item.id) === status));
}

export function dashboardRows(applications, {today, group, status, search = '', sort}) {
  const query = search.trim().toLocaleLowerCase('ko');
  const rows = applications.filter(application =>
    (!group || application.statusGroup === group) && (!status || String(application.statusId) === status) &&
    (application.company + ' ' + application.role).toLocaleLowerCase('ko').includes(query));
  if (sort === 'company') return rows.sort((a, b) => a.company.localeCompare(b.company, 'ko'));
  if (sort === 'newest') return rows.sort((a, b) => b.id - a.id);
  const priority = date => !date ? 2 : date < today ? 1 : 0;
  return rows.sort((a, b) => priority(a.deadline) - priority(b.deadline) ||
    (a.deadline < today ? b.deadline.localeCompare(a.deadline) : a.deadline.localeCompare(b.deadline)) ||
    a.deadlineTime?.localeCompare(b.deadlineTime) || b.id - a.id);
}

export function applyBoardOrder(rows, order) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length));
}

export function placeBoardCard(rows, id, targetId, after) {
  const order = rows.map(row => row.id).filter(rowId => rowId !== id);
  const target = order.indexOf(targetId);
  order.splice(target < 0 ? order.length : target + Number(after), 0, id);
  return order;
}
