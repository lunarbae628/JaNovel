// 브라우저 예시 작업공간(seedStore)을 서버의 로컬 개발 계정 예시 JSON으로 뽑는 한 번 쓰는 스크립트.
// 실행: node frontend/scripts/export-dev-seed.mjs > backend/src/main/resources/dev-seed/sample-workspace.json
// 서버가 담지 않는 브라우저 전용 칸(분기 색, example 표시, 결과 이름 등)은 버린다.
import {seedStore} from '../src/seed.js';
import {serverFields} from '../src/server-sync.js';
import {interviewFor} from '../src/interview.js';

const fail = message => { throw new Error(message); };

// 버전마다 스냅샷을 남긴 순서대로 "작성 중인 글 저장 → 스냅샷 남기기"를 되풀이하고, 남기지 않은 글이 있으면 마지막에 저장한다.
function writingOf(question) {
  const snapshots = new Map(question.snapshots.map(snapshot => [snapshot.id, snapshot]));
  const versions = [...question.branches].sort((a, b) => a.order - b.order).map(branch => {
    if (branch.fromIds.length || branch.sources) fail('스냅샷에서 갈라지거나 합친 버전은 아직 옮기지 않는다: ' + branch.name);
    const steps = [];
    let text = '';
    for (const id of branch.snapshotIds) {
      const snapshot = snapshots.get(id);
      if (snapshot.parentIds.length > 1) fail('부모가 둘인 스냅샷은 아직 옮기지 않는다: ' + snapshot.title);
      steps.push({draft: snapshot.text}, {snapshot: {title: snapshot.title, description: snapshot.description || null}});
      text = snapshot.text;
    }
    if (branch.draft.text !== text) steps.push({draft: branch.draft.text});
    return {name: branch.name, description: branch.description || null, steps};
  });
  const open = question.branches.find(branch => branch.id === question.activeBranchId) || question.branches[0];
  return {versions, open: open.name};
}

const hasWriting = question => question.snapshots.length > 0 || question.branches.length > 1
  || question.branches.some(branch => branch.draft.text);

const applications = seedStore().applications.map(application => {
  const fields = serverFields(application);
  const interview = interviewFor(application);
  return {
    company: fields.company,
    role: fields.role,
    deadline: fields.deadline && {kind: fields.deadline.kind, date: fields.deadline.date, time: fields.deadline.time},
    sections: fields.sections,
    stages: fields.stages,
    status: fields.status,
    questions: application.questions.map(question => ({
      prompt: question.prompt,
      limit: question.limit ?? null,
      ...(hasWriting(question) ? {writing: writingOf(question)} : {}),
    })),
    events: application.events.map(({title, type, date, time, note}) => ({title, type, date, time: time || null, note})),
    ...(interview.questions.length || interview.records.length
      ? {interview: {source: interview.source, questions: interview.questions, records: interview.records}} : {}),
  };
});

process.stdout.write(JSON.stringify({applications}, null, 2) + '\n');
