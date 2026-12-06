export const dashboardGroups = [
  {id: '', label: '전체'}, {id: 'start', label: '시작 전'},
  {id: 'active', label: '진행 중'}, {id: 'closed', label: '종료'},
];

export function applicationGroup(application) {
  if (application.serverStatus === 'interested') return 'start';
  if (application.serverStatus === 'closed') return 'closed';
  return 'active';
}

export function dashboardStages(applications, outcomes) {
  const statuses = {start: new Set(['관심']), active: new Set(['작성 중']), closed: new Set(outcomes.map(item => item.name))};
  for (const application of applications) {
    for (const stage of application.stages) statuses.active.add(stage);
    statuses[applicationGroup(application)].add(application.status);
  }
  return {start: [...statuses.start], active: [...statuses.active], closed: [...statuses.closed]};
}

export function dashboardRows(applications, {today, group, status, search = '', sort}) {
  const query = search.trim().toLocaleLowerCase('ko');
  const rows = applications.filter(application =>
    (!group || applicationGroup(application) === group) && (!status || application.status === status) &&
    (application.company + ' ' + application.role).toLocaleLowerCase('ko').includes(query));
  if (sort === 'company') return rows.sort((a, b) => a.company.localeCompare(b.company, 'ko'));
  if (sort === 'newest') return rows.sort((a, b) => b.id - a.id);
  const priority = date => !date ? 2 : date < today ? 1 : 0;
  return rows.sort((a, b) => priority(a.deadline) - priority(b.deadline) ||
    (a.deadline < today ? b.deadline.localeCompare(a.deadline) : a.deadline.localeCompare(b.deadline)) ||
    a.deadlineTime?.localeCompare(b.deadlineTime) || b.id - a.id);
}
