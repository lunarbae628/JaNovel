import React from 'react';
import {ExperiencePreviewRow} from './ExperienceCandidates.jsx';
import {isDuplicate} from '../experience-import.js';
import {groupExperiences} from '../experiences.js';

export function PreviewItems({items, existing, selected, setSelected, busy, skipped = 0, idKey = 'clientId'}) {
  const all = selected.length === items.length;
  const selectAll = () => setSelected(items.map(item => item[idKey]));
  const clear = () => setSelected([]);
  return <>
    <div className="import-selection">
      <span aria-live="polite">전체 {items.length}개 중 <b>{selected.length}개 선택</b></span>
      <div>
        {!all && selected.length > 0 && <button type="button" disabled={busy} onClick={selectAll}>전체 선택</button>}
        <button type="button" disabled={busy} onClick={selected.length ? clear : selectAll}>
          {selected.length ? '선택 해제' : '전체 선택'}</button>
      </div>
    </div>
    {skipped > 0 && <p className="import-count">읽지 못한 항목 {skipped}개</p>}
    <div className="import-list">{groupExperiences(items).map(group =>
      <section key={group.category} aria-label={group.label+' '+group.items.length+'개'}>
        {group.items.map(item => <ExperiencePreviewRow key={item[idKey]} item={item}
          checked={selected.includes(item[idKey])} disabled={busy} duplicate={isDuplicate(item, existing)}
          onChange={checked => setSelected(current => checked ? [...current,item[idKey]] : current.filter(id => id!==item[idKey]))}/>)}
      </section>)}</div>
  </>;
}
