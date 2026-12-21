export function shouldStartPlan(application, plan) {
  return Number.isSafeInteger(application.id) && !!application.company?.trim() && !!application.role?.trim() &&
    plan?.questionSetVersion === application.questionSetVersion && !plan.started && plan.questions.length > 0 &&
    plan.questions.every(row => !row.hasWriting && !row.experienceIds.length);
}

function requestBody({version, questionSetVersion}, rows) {
  return {version, questionSetVersion, questions:rows.map(({questionId, experienceIds, recommendation}) => ({
    questionId, experienceIds, recommendationId:recommendation?.id ?? null,
  }))};
}

export function experiencePlanApi(send, applicationId) {
  const path = '/api/applications/' + applicationId + '/experience-plan';
  return {
    get: async signal => (await send('GET', path, undefined, undefined, {signal})).body,
    save: async (plan, rows = plan.questions) => (await send('PUT', path, requestBody(plan, rows))).body,
    recommend: async (plan, rows, signal) => (await send('POST', path + '/recommendations',
      requestBody(plan, rows), undefined, {signal, timeoutMs:80_000})).body.recommendations,
  };
}

export function draftExperiences(row, experiences) {
  const byId = new Map(experiences.map(item => [item.clientId, item]));
  return row.experienceIds.map(id => byId.get(id)).filter(Boolean);
}

export function createPlanHistory(rows) {
  return {rows, past:[], future:[], edits:rows.map(() => 0)};
}

export const sameIds = (a, b) => a.length === b.length && a.every((id, index) => b[index] === id);

export function planChanged({rows, past}) {
  return !!past.length && rows.some(({experienceIds, recommendation}, q) => {
    const original = past[0][q];
    return original.recommendation?.id !== recommendation?.id || !sameIds(original.experienceIds, experienceIds);
  });
}

// 고른 뒤 다시 빼거나 되돌린 문항도 늦게 도착한 추천에서 제외한다.
export function eligibleRecommendations(history, requested, recommendations, experiences, auto = false) {
  const available = new Set(experiences.map(item => item.clientId));
  for (const row of history.rows) for (const id of row.experienceIds) available.delete(id);
  return history.rows.flatMap((row, q) => {
    if (row.hasWriting || row.experienceIds.length || history.edits[q] !== (auto ? 0 : requested.edits[q])) return [];
    const suggestion = recommendations.find(item => item.questionId === row.questionId);
    return suggestion && available.delete(suggestion.experienceId) ? [suggestion] : [];
  });
}

function withSuggestions(rows, recommendations) {
  return rows.map(row => {
    const recommendation = recommendations.find(item => item.questionId === row.questionId);
    return recommendation ? {...row, experienceIds:[recommendation.experienceId], recommendation} : row;
  });
}

function select(row, experienceIds) {
  if (sameIds(row.experienceIds, experienceIds)) return row;
  const recommendation = experienceIds.includes(row.recommendation?.experienceId) ? row.recommendation : null;
  return {...row, experienceIds, recommendation};
}

export function editPlan(history, action) {
  const {rows, past, future, edits} = history;
  function update(next, before = [...past, rows], after = []) {
    if (next.every((row, q) => row === rows[q])) return history;
    return {rows:next, past:before, future:after, edits:edits.map((n, q) => next[q] === rows[q] ? n : n + 1)};
  }
  switch (action.type) {
    case 'auto': {
      // 처음 추천한 배치는 편집 이력의 출발점이다. 추천을 기다리며 직접 고른 것만 되돌린다.
      const fill = snapshot => withSuggestions(snapshot, action.recommendations);
      return {...history, rows:fill(rows), past:past.map(fill), future:future.map(fill)};
    }
    case 'accept':
      return update(withSuggestions(rows, action.recommendations));
    case 'select':
      return update(rows.map((row, q) => select(row, action.ids[q])));
    case 'move': {
      const {from, to, id} = action;
      if (rows[to].experienceIds.includes(id)) return history;
      return update(rows.map((row, q) => {
        if (q === to) return select(row, [...row.experienceIds, id]);
        if (q === from) return select(row, row.experienceIds.filter(item => item !== id));
        return row;
      }));
    }
    case 'undo':
      return past.length ? update(past.at(-1), past.slice(0, -1), [rows, ...future]) : history;
    case 'redo':
      return future.length ? update(future[0], [...past, rows], future.slice(1)) : history;
  }
}

export function stalePlan(base, latest) {
  return !!latest && (base.version !== latest.version || base.questionSetVersion !== latest.questionSetVersion);
}

export function changedQuestions(base, latest) {
  const changed = latest.questions.flatMap((row, index) => {
    const original = base.questions[index];
    if (original?.questionId === row.questionId && original.prompt === row.prompt && original.charLimit === row.charLimit &&
        original.recommendation?.id === row.recommendation?.id && sameIds(original.experienceIds, row.experienceIds)) return [];
    return [{...row, index, deleted:false}];
  });
  const removed = base.questions.flatMap((row, index) => latest.questions.some(other => other.questionId === row.questionId)
    ? [] : [{...row, index, deleted:true}]);
  return [...changed, ...removed];
}

export function planWithWriting(plan, questionId, text) {
  if (!text.trim()) return plan;
  return {...plan, questions:plan.questions.map(row => row.questionId === questionId ? {...row, hasWriting:true} : row)};
}

export async function saveExperiencePlan(client, queryKey, api, base, rows) {
  const saved = await api.save(base, rows);
  // 문항을 옮긴 뒤에도 같은 계정·지원 건의 조회만 갱신한다. 로그아웃으로 지운 캐시는 만들지 않는다.
  const current = client.getQueryData(queryKey);
  if (current && current.version < saved.version && current.questionSetVersion === saved.questionSetVersion) {
    void client.cancelQueries({queryKey, exact:true});
    client.setQueryData(queryKey, saved);
  }
  return saved;
}

export function planBusy(enabled, query, saving) {
  return enabled && !!(saving || query.isPending || query.isFetching);
}

export function draftExperienceIds(row, failure) {
  return failure?.request.experienceIds ?? row?.experienceIds ?? [];
}
