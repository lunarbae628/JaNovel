import {graphRecords} from '../../src/model.js';

// 작성 이력 화면이 쓰는 문항 모양(버전·스냅샷·부모 연결)이 서로 맞는지 확인한다. 맞지 않으면 INVALID_QUESTION을 던진다.
export function checkQuestion(q) {
  const check = value => { if (!value) throw new Error('INVALID_QUESTION'); };
  const str = value => typeof value === 'string';
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const list = value => Array.isArray(value);
  const limit = value => value === null || (Number.isInteger(value) && value > 0 && value <= 100000);
  const unique = items => new Set(items).size === items.length;
  const refs = (value, ids) => list(value) && unique(value) && value.every(id => str(id) && ids.has(id));

  check(object(q) && str(q.id) && q.id && str(q.prompt) && limit(q.limit) && list(q.branches) && q.branches.length > 0
    && list(q.snapshots) && list(q.messages));
  check(unique(q.snapshots.map(s => s?.id)) && unique(q.branches.map(b => b?.id)) && unique(q.messages.map(m => m?.id)));
  const snapshots = new Set(q.snapshots.map(s => s.id));
  const branches = new Set(q.branches.map(b => b.id));
  if (q.activeBranchId !== undefined) check(str(q.activeBranchId) && branches.has(q.activeBranchId));
  for (const s of q.snapshots) {
    check(object(s) && str(s.id) && s.id && str(s.text) && str(s.title) && str(s.description) && str(s.label)
      && Number.isFinite(s.order) && branches.has(s.branchId) && refs(s.parentIds, snapshots));
  }
  const owned = [];
  for (const b of q.branches) {
    check(object(b) && str(b.id) && b.id && str(b.name) && /^#[0-9a-f]{6}$/i.test(b.color) && Number.isFinite(b.order)
      && object(b.draft) && str(b.draft.text) && typeof b.draft.dirty === 'boolean' && refs(b.snapshotIds, snapshots)
      && refs(b.fromIds, snapshots) && refs(b.draft.baseIds, snapshots));
    if (b.draft.closed !== undefined) check(typeof b.draft.closed === 'boolean');
    if (b.autoFromId !== undefined) check(str(b.autoFromId) && snapshots.has(b.autoFromId) && b.snapshotIds.length === 0);
    if (b.sources !== undefined) {
      check(list(b.sources) && b.sources.every(s => object(s)
        && ['optionId', 'optionName', 'recordKey', 'label', 'title', 'text'].every(k => str(s[k]))));
    }
    check(b.snapshotIds.every(id => q.snapshots.find(s => s.id === id).branchId === b.id));
    owned.push(...b.snapshotIds);
  }
  check(owned.length === q.snapshots.length && unique(owned));
  for (const m of q.messages) {
    check(object(m) && str(m.id) && ['user', 'assistant'].includes(m.role) && str(m.text)
      && (m.candidate === undefined || str(m.candidate)));
  }
  try { graphRecords(q); } catch { throw new Error('INVALID_QUESTION'); }
  return q;
}
