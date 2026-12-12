export const applicationsKey = ['applications'];
export const applicationKey = id => ['application', id];
export const statusesKey = ['application-statuses'];

export const statusGroups = [
  {value: 'not_started', label: '시작 전'},
  {value: 'in_progress', label: '진행 중'},
  {value: 'done', label: '종료'},
];

export function routeId(text) {
  if (typeof text !== 'string' || !/^[1-9]\d*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

export function applicationsApi(send) {
  const base = '/api/applications';
  const path = id => base + '/' + id;
  const statuses = '/api/application-statuses';
  const statusPath = id => statuses + '/' + id;
  const questions = id => path(id) + '/questions';
  const body = async (...args) => (await send(...args)).body;
  return {
    list: () => body('GET', base),
    detail: (id, {signal} = {}) => body('GET', path(id), undefined, undefined, {signal}),
    statuses: () => body('GET', statuses),
    addStatus: input => body('POST', statuses, input),
    updateStatus: (id, input) => body('PATCH', statusPath(id), input),
    orderStatuses: ids => body('PUT', statuses + '/order', {ids}),
    deleteStatus: (id, moveTo) => body('DELETE', statusPath(id) +
      (moveTo == null ? '' : '?' + new URLSearchParams({moveTo}))),
    setStatus: (id, statusId, version) => send('PUT', path(id) + '/status', {statusId}, version),
    register: input => body('POST', base, input),
    update: (id, input, version) => send('PUT', path(id), input, version),
    sections: (id, sections, version) => send('PUT', path(id) + '/sections', {sections}, version),
    stages: (id, stages, version) => send('PUT', path(id) + '/stages', {stages}, version),
    remove: (id, version) => send('DELETE', path(id), undefined, version),
    addQuestion: (id, input, version) => send('POST', questions(id), input, version),
    updateQuestion: (id, questionId, input, version) => send('PUT', questions(id) + '/' + questionId, input, version),
    deleteQuestion: (id, questionId, version) => send('DELETE', questions(id) + '/' + questionId, undefined, version),
    orderQuestions: (id, ids, version) => send('PUT', questions(id) + '/order', {ids}, version),
    uploadImage: (id, file) => {
      const form = new FormData();
      form.append('image', file);
      return body('PUT', path(id) + '/image', form);
    },
    imageLink: id => body('GET', path(id) + '/image'),
    deleteImage: id => body('DELETE', path(id) + '/image'),
  };
}

export function applicationStatusView({statusId}, statuses) {
  const selected = statuses.find(item => item.id === statusId);
  return {
    statusId,
    status: selected?.name ?? '상태 없음',
    statusColor: selected?.color ?? 'gray',
    statusGroup: selected?.group ?? 'not_started',
  };
}

export function statusMenu(statuses) {
  const groups = statusGroups.map(({value, label}) => ({
    label,
    options: statuses.filter(item => item.group === value)
      .map(({id, name, color}) => ({value: String(id), label: name, color})),
  })).filter(group => group.options.length);
  return [...groups, {value: 'edit-statuses', label: '상태 편집'}];
}

export function statusRefetchKeys({moveTo} = {}) {
  const keys = [statusesKey, applicationsKey];
  if (moveTo != null) keys.push(['application']);
  return keys;
}

export async function refreshStatusQueries(client, chains, change, save) {
  const affected = [];
  if (change?.moveTo != null) {
    for (const [id, chain] of chains) {
      const key = applicationKey(id);
      const before = client.getQueryData(key);
      if (before?.statusId === change.id && before.version === chain.version()) {
        affected.push({key, chain, version: before.version});
      }
    }
  }

  await save();
  await Promise.all(statusRefetchKeys(change).map(queryKey => client.invalidateQueries({queryKey})));
  await Promise.all(affected.map(async ({key, chain, version}) => {
    await client.refetchQueries({queryKey: key, exact: true, type: 'inactive'});
    const after = client.getQueryData(key);
    // 이 탭의 상태 이동으로 오른 버전만 이어받는다.
    if (after?.statusId === change.moveTo && after.version === version + 1) {
      chain.advance(version, after.version);
    }
  }));
}

export function applicationView(data, statuses) {
  const {id, company, role, lastQuestionId, version, questionSetVersion} = data;
  const serverDeadline = data.deadline ?? null;
  const fixed = serverDeadline?.kind === 'fixed' ? serverDeadline : null;
  const {title = null, note = null, color = null} = fixed ?? {};
  const deadlineDetails = title !== null || note !== null || color !== null
    ? {title: title?.trim() ? title : '지원 마감', note: note ?? '', color: color ?? 'default'} : undefined;
  return {
    id, company, role, ...applicationStatusView(data, statuses),
    stages: data.stages.map(stage => stage.name), stageIds: data.stages.map(stage => stage.id),
    deadline: fixed?.date ?? '', deadlineTime: fixed?.time?.slice(0, 5) ?? '', serverDeadline,
    ...(deadlineDetails && {deadlineDetails}),
    url: data.sourceUrl ?? '', sourceText: data.sourceText ?? '',
    sections: data.sections ?? [], questions: data.questions ?? [],
    questionCount: data.questionCount ?? data.questions?.length ?? 0,
    lastQuestionId, hasImage: data.hasImage ?? false, version, questionSetVersion,
  };
}

export function basicsBody(view, {deadlineChanged = false} = {}) {
  let deadline = view.serverDeadline ?? null;
  const kind = view.deadlineKind ?? (view.deadline ? 'fixed' : deadline?.kind);
  if (deadlineChanged && kind === 'fixed') {
    deadline = view.deadline ? {
      kind: 'fixed', date: view.deadline, time: view.deadlineTime || null,
      title: view.deadlineDetails?.title ?? null, note: view.deadlineDetails?.note ?? null,
      color: view.deadlineDetails?.color ?? null,
    } : null;
  } else if (deadlineChanged && kind && kind !== deadline?.kind) {
    deadline = kind === 'unknown' ? null : {kind};
  }
  return {
    company: view.company.trim(), role: view.role.trim(), deadline,
    sourceUrl: view.url || null, sourceText: view.sourceText || null,
  };
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function postingRequests(detail, values) {
  const requests = [];
  const next = {...detail, ...values};
  const deadlineChanged = (values.deadlineKind !== undefined && values.deadlineKind !== (detail.serverDeadline?.kind ?? 'unknown'))
    || next.deadline !== detail.deadline || next.deadlineTime !== detail.deadlineTime
    || !same(next.deadlineDetails, detail.deadlineDetails);
  const basic = basicsBody(next, {deadlineChanged});
  if (!same(basic, basicsBody(detail))) requests.push({kind: 'update', body: basic, version: detail.version});

  const sectionBody = sections => sections.map(({title, body}) => ({title, body}));
  const sections = sectionBody(next.sections);
  if (!same(sectionBody(detail.sections), sections)) requests.push({kind: 'sections', sections});

  const previousStages = detail.stageIds.map((id, index) => ({id, name: detail.stages[index]}));
  const stages = values.stages ?? previousStages;
  if (!same(previousStages, stages)) requests.push({kind: 'stages', stages});

  const previous = new Map(detail.questions.map(question => [question.id, question]));
  const kept = new Set(next.questions.map(question => question.id));
  const naturalOrder = detail.questions.filter(question => kept.has(question.id)).map(question => question.id);
  for (const question of detail.questions) {
    if (!kept.has(question.id)) requests.push({kind: 'deleteQuestion', questionId: question.id});
  }

  const edits = [];
  const order = next.questions.map(({id, prompt, limit}, row) => {
    const input = {prompt, limit: limit ?? null};
    const original = previous.get(id);
    if (!original) {
      const marker = {row};
      requests.push({kind: 'addQuestion', row, input});
      naturalOrder.push(marker);
      return marker;
    }
    if (input.prompt !== original.prompt || input.limit !== (original.limit ?? null)) {
      edits.push({kind: 'updateQuestion', questionId: id, input});
    }
    return id;
  });
  requests.push(...edits);
  if (!same(naturalOrder, order)) requests.push({kind: 'orderQuestions', ids: order});

  return requests;
}

export function checkApplicationVersion(actual, expected) {
  if (actual !== expected) {
    throw Object.assign(new Error('다른 곳에서 먼저 바뀐 지원 건이에요.'), {status:409, code:'APPLICATION_CONFLICT'});
  }
}

export async function savePostingRequests(api, id, requests, {application, questions, onAdded, onStages}) {
  const added = new Map();
  for (const request of requests) {
    switch (request.kind) {
      case 'update':
        await application.run(version => {
          checkApplicationVersion(request.version, version);
          return api.update(id, request.body, version);
        }, request.version);
        break;
      case 'sections':
        await application.run(version => api.sections(id, request.sections, version));
        break;
      case 'stages': {
        const {body} = await application.run(version => api.stages(id, request.stages, version));
        onStages?.(body);
        break;
      }
      case 'deleteQuestion':
        await questions.run(version => api.deleteQuestion(id, request.questionId, version));
        break;
      case 'addQuestion': {
        const {body} = await questions.run(version => api.addQuestion(id, request.input, version));
        added.set(request.row, body.id);
        onAdded?.(request.row, body.id);
        break;
      }
      case 'updateQuestion':
        await questions.run(version => api.updateQuestion(id, request.questionId, request.input, version));
        break;
      case 'orderQuestions': {
        const ids = request.ids.map(item => typeof item === 'number' ? item : added.get(item.row));
        await questions.run(version => api.orderQuestions(id, ids, version));
        break;
      }
    }
  }
}

export function createVersionChain(version) {
  let tail = Promise.resolve();
  let conflict;
  let generation = 0;

  function run(request, displayedVersion) {
    const epoch = generation;
    const pending = tail.then(async () => {
      if (epoch !== generation) throw new DOMException('저장 기준이 바뀌었어요.', 'AbortError');
      if (conflict) throw conflict;
      try {
        const requestVersion = displayedVersion == null ? version : Math.max(version, displayedVersion);
        const result = await request(requestVersion);
        if (epoch === generation) version = result.version;
        return result;
      } catch (error) {
        if (epoch === generation && error.status === 409) conflict = error;
        throw error;
      }
    });
    tail = pending.catch(() => {});
    return pending;
  }

  return {
    run,
    version: () => version,
    advance(previousVersion, nextVersion) {
      if (!conflict && version === previousVersion) version = nextVersion;
    },
    reset(nextVersion) {
      generation++;
      conflict = undefined;
      version = nextVersion;
    },
  };
}
