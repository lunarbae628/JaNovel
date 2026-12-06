import React, {useRef, useState} from 'react';
import {DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable,
  useSensor, useSensors} from '@dnd-kit/core';
import {CalendarDays, GripVertical} from 'lucide-react';
import {dateLabel} from './UI.jsx';
import StatusChip from './StatusChip.jsx';
import StatusPicker from './StatusPicker.jsx';

const announcements = {
  onDragStart: () => '지원 카드를 이동합니다.',
  onDragOver: ({over}) => over ? over.data.current.name : undefined,
  onDragEnd: () => '드래그를 마쳤습니다.',
  onDragCancel: () => '이동을 취소했습니다.',
};

function CardSummary({application}) {
  return <>
    <strong>{application.company}</strong><GripVertical className="board-grip" size={15} aria-hidden="true"/>
    <span>{application.role}</span>
    <small><CalendarDays size={14} aria-hidden="true"/>{application.deadline ? '마감 ' + dateLabel(application.deadline) : '마감 미정'}</small>
  </>;
}

function BoardCard({application, options, onEdit, onSave, pending}) {
  const drag = useDraggable({id: application.id, data: {application}, disabled: pending});
  return <article ref={drag.setNodeRef} className="application-board-card" aria-busy={pending} data-dragging={drag.isDragging}>
    <a href={'#/application/' + application.id} draggable={false} {...drag.listeners} className="board-card-link"
      title="공고 상세 보기 · 다른 칸으로 끌어 상태 변경">
      <CardSummary application={application}/>
    </a>
    <StatusPicker application={application} options={options} onEdit={onEdit} disabled={pending}
      label={application.company + ' 상태 수정'} className="dashboard-status-field"
      onSave={(statusId, version) => onSave(application.id, statusId, version)}/>
  </article>;
}

function BoardLane({status, items, children}) {
  const {setNodeRef, isOver} = useDroppable({id: 'status-' + status.id, data: status});
  return <section className="application-lane" aria-label={status.name} ref={setNodeRef} data-over={isOver}>
    <header><h2><StatusChip color={status.color}>{status.name}</StatusChip></h2><span>{items.length}</span></header>
    {items.length ? children : <p>지원 건 없음</p>}
  </section>;
}

export default function ApplicationBoard({rows, statuses, statusOptions, onEdit, onStatusChange}) {
  const sensors = useSensors(useSensor(MouseSensor, {activationConstraint: {distance: 6}}),
    useSensor(TouchSensor, {activationConstraint: {delay: 220, tolerance: 6}}));
  const origin = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [pendingIds, setPendingIds] = useState(() => new Set());

  async function save(id, statusId, version) {
    setPendingIds(previous => new Set([...previous, id]));
    try {
      await onStatusChange(id, statusId, version);
    } finally {
      setPendingIds(previous => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    }
  }

  function stop() {
    origin.current = null;
    setDragging(null);
  }

  function drop({over}) {
    const application = origin.current;
    stop();
    if (!application || !over || over.data.current.id === application.statusId) return;
    // 끌기 시작할 때 본 버전으로 저장한다. 실패와 재시도는 목록과 같은 저장 안내에서 처리한다.
    void save(application.id, over.data.current.id, application.version).catch(() => {});
  }

  return <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragCancel={stop} onDragEnd={drop}
    accessibility={{announcements, screenReaderInstructions: {draggable: '카드의 상태 선택 메뉴로도 이동할 수 있습니다.'}}}
    onDragStart={({active}) => {origin.current = active.data.current.application; setDragging(origin.current);}}>
    <div className="application-board" role="region" aria-label="상태별 지원 보드" tabIndex={0}>
      {statuses.map(status => {
        const items = rows.filter(application => application.statusId === status.id);
        return <BoardLane key={status.id} status={status} items={items}>
          {items.map(application => <BoardCard key={application.id} application={application} options={statusOptions}
            onEdit={onEdit} onSave={save} pending={pendingIds.has(application.id)}/>)}
        </BoardLane>;
      })}
    </div>
    <DragOverlay dropAnimation={null}>{dragging && <div aria-hidden="true" className="application-board-card board-preview">
      <div className="board-card-link"><CardSummary application={dragging}/></div>
    </div>}</DragOverlay>
  </DndContext>;
}
