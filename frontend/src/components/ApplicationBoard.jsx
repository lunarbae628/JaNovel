import CompanyInitial from './CompanyInitial.jsx';
import React, {useMemo, useRef, useState} from 'react';
import {DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, pointerWithin, useDroppable,
  useSensor, useSensors} from '@dnd-kit/core';
import {SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {CalendarDays, Ellipsis, GripVertical, Pencil} from 'lucide-react';
import {IconButton} from './UI.jsx';
import NextSchedule from './NextSchedule.jsx';
import StatusChip from './StatusChip.jsx';
import StatusPicker from './StatusPicker.jsx';

const laneGap = 8;
const sortMotion = {duration: 220, easing: 'cubic-bezier(0.25, 0.65, 0.35, 1)'};
const slide = CSS.Transition.toString({...sortMotion, property: 'transform'});

const announcements = {
  onDragStart: () => '지원 카드를 이동합니다.',
  onDragOver: ({over}) => over?.data.current.application?.company || over?.data.current.name,
  onDragEnd: () => '드래그를 마쳤습니다.',
  onDragCancel: () => '이동을 취소했습니다.',
};

function CardSummary({application, overlay}) {
  return <>
    <CompanyInitial company={application.company}/><strong>{application.company}</strong>{overlay && <GripVertical className="board-grip" size={15} aria-hidden="true"/>}
    <span>{application.role}</span>
  </>;
}

function CardSchedule({application}) {
  return <>
    <span className="board-schedule-label"><CalendarDays size={14} aria-hidden="true"/>다음 일정</span>
    <NextSchedule application={application}/>
  </>;
}

function BoardCard({application, options, onEdit, onSave, onRemove, openSchedule, onEditPosting, pending, shift, slotEdge, lifted}) {
  const drag = useSortable({id: application.id, data: {application, statusId: application.statusId}, disabled: pending, transition: sortMotion});
  return <article ref={drag.setNodeRef} className="application-board-card" aria-busy={pending} data-lifted={lifted || undefined}
    style={{transform: shift ? `translate3d(0, ${shift}px, 0)` : CSS.Transform.toString(drag.transform),
      transition: drag.transition ?? slide}}>
    <a href={'/application/' + application.id} draggable={false} {...drag.listeners} className="board-card-link"
      title="공고 상세 보기 · 다른 칸으로 끌어 상태 변경">
      <CardSummary application={application}/>
    </a>
    <IconButton className="posting-edit-button" disabled={pending} label={application.company + ' 공고 수정'}
      aria-haspopup="dialog" onClick={() => onEditPosting(application)}><Pencil size={14}/></IconButton>
    <IconButton className="board-card-handle" ref={drag.setActivatorNodeRef} disabled={pending}
      label={application.company + ' 카드 이동'} {...drag.attributes} {...drag.listeners}><GripVertical size={15} aria-hidden="true"/></IconButton>
    <button className="board-card-schedule" type="button" aria-label={application.company + ' 일정 수정'} disabled={pending}
      onClick={() => openSchedule(application)}><CardSchedule application={application}/></button>
    <div className="board-card-actions">
      <StatusPicker application={application} options={options} onEdit={onEdit} disabled={pending}
      label={application.company + ' 더보기 · 상태 변경 및 삭제'} className="board-card-menu"
      actionIcon={<Ellipsis size={18} aria-hidden="true"/>} onRemove={onRemove}
      onSave={(statusId, version) => onSave(application.id, statusId, version)}/>
    </div>
    {slotEdge && <span className="board-insertion-slot" data-edge={slotEdge} aria-hidden="true">여기에 놓기</span>}
  </article>;
}

function BoardLane({status, items, children, emptyTarget, extraSpace = 0}) {
  const {setNodeRef} = useDroppable({id: 'status-' + status.id, data: {...status, statusId: status.id}});
  const sortableIds = useMemo(() => items.map(item => item.id), [items]);
  return <section className="application-lane" aria-label={status.name} ref={setNodeRef} style={{paddingBlockEnd: extraSpace || undefined}}>
    <header><h2><StatusChip color={status.color}>{status.name}</StatusChip></h2><span>{items.length}개</span></header>
    {items.length ? <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext> : <p className="board-empty-slot" data-drop-ready={emptyTarget}>{emptyTarget ? '여기에 놓기' : '지원 건 없음'}</p>}
  </section>;
}

// 열 선택은 포인터를 따르고, 같은 열의 정렬은 움직이는 카드의 중심을 따른다.
function boardCollision(args) {
  if (!args.pointerCoordinates) return closestCenter({
    ...args, droppableContainers: args.droppableContainers.filter(container => container.data.current.application),
  });
  const [lane] = pointerWithin({
    ...args, droppableContainers: args.droppableContainers.filter(container => !container.data.current.application),
  });
  if (!lane) return [];
  const cards = args.droppableContainers.filter(container => container.data.current.application
    && 'status-' + container.data.current.statusId === lane.id);
  if (!cards.length) return [lane];
  if (lane.id === 'status-' + args.active.data.current.statusId) {
    return closestCenter({...args, droppableContainers: cards});
  }
  const {x, y} = args.pointerCoordinates;
  return closestCenter({...args, droppableContainers: cards,
    collisionRect: {top:y, bottom:y, left:x, right:x, width:0, height:0}});
}

function boardKeyboardCoordinates(event, args) {
  if (event.code !== 'ArrowDown' && event.code !== 'ArrowUp') return sortableKeyboardCoordinates(event, args);
  const {active, over, droppableRects} = args.context;
  const {items} = over?.data.current.sortable ?? active?.data.current.sortable ?? {};
  if (!items) return;
  event.preventDefault();
  const position = items.indexOf(over?.id ?? active.id) + (event.code === 'ArrowDown' ? 1 : -1);
  const rectangle = droppableRects.get(items[position]);
  if (rectangle) return {x: rectangle.left, y: rectangle.top};
}

export default function ApplicationBoard({rows, statuses, statusOptions, onEdit, onStatusChange, onRemove, openSchedule, onEditPosting, onReorder}) {
  const sensors = useSensors(useSensor(MouseSensor, {activationConstraint: {distance: 5}}),
    useSensor(TouchSensor, {activationConstraint: {delay: 180, tolerance: 8}}),
    useSensor(KeyboardSensor, {coordinateGetter: boardKeyboardCoordinates, scrollBehavior: 'auto'}));
  const origin = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [cardHeight, setCardHeight] = useState(0);
  const [target, setTarget] = useState(null);
  const [animateDrop, setAnimateDrop] = useState(true);
  const [pendingIds, setPendingIds] = useState(() => new Set());
  // Hover changes only the preview. Keep the real sortable IDs stable so cards keep their transition.
  const laneItems = useMemo(() => new Map(statuses.map(status => [
    status.id, rows.filter(application => application.statusId === status.id),
  ])), [rows, statuses]);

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
    setCardHeight(0);
    setTarget(null);
  }

  function dropTarget(active, over) {
    if (!over || over.id === active.id) return null;

    const {statusId, application, sortable} = over.data.current;
    const source = active.data.current;
    if (statusId === source.statusId && !sortable) return null;
    const rect = active.rect.current.translated;
    const after = statusId === source.statusId
      ? source.sortable.index < sortable.index
      : !application || Boolean(rect && rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2);
    return {cardId: application?.id, statusId, after};
  }

  function preview({active, over}) {
    const height = active.rect.current.initial?.height;
    if (height && height !== cardHeight) setCardHeight(height);
    const next = dropTarget(active, over);
    setTarget(previous => previous?.cardId === next?.cardId && previous?.statusId === next?.statusId
      && previous?.after === next?.after ? previous : next);
  }

  async function drop({active, over}) {
    const application = origin.current;
    const destination = dropTarget(active, over);
    const sameLane = destination?.statusId === application?.statusId;
    setAnimateDrop(!destination || sameLane);
    stop();
    if (!application || !destination) return;

    const {statusId, cardId, after} = destination;
    if (sameLane) {
      onReorder(application.id, cardId, after);
      return;
    }

    const lastCard = laneItems.get(statusId)?.at(-1);
    try {
      await save(application.id, statusId, application.version);
      onReorder(application.id, cardId ?? lastCard?.id, after);
    } catch {
      // 목록과 같은 저장 안내를 사용한다.
    }
  }

  return <DndContext sensors={sensors} collisionDetection={boardCollision} autoScroll={{threshold: {x: 0.2, y: 0.09}, acceleration: 5}}
    onDragMove={preview} onDragOver={preview}
    onDragCancel={stop} onDragEnd={drop}
    accessibility={{announcements, screenReaderInstructions: {draggable: '스페이스로 잡고 방향키로 옮긴 뒤 스페이스로 놓습니다. Escape로 취소합니다.'}}}
    onDragStart={({active}) => {setAnimateDrop(true); origin.current = active.data.current.application; setDragging(origin.current);}}>
    <div className="application-board" role="region" aria-label="상태별 지원 보드" tabIndex={0}
      style={{'--board-lane-gap': laneGap + 'px', '--board-slot-height': cardHeight ? cardHeight + 'px' : undefined}}>
      {statuses.map(status => {
        const items = laneItems.get(status.id);
        const originIndex = items.findIndex(item => item.id === dragging?.id);
        const targeted = target?.statusId === status.id;
        const crossLane = target && target.statusId !== dragging?.statusId;
        const targetIndex = targeted ? items.findIndex(item => item.id === target.cardId) : -1;
        const insertionIndex = targetIndex < 0 ? items.length : targetIndex + Number(target.after);
        const distance = cardHeight ? cardHeight + laneGap : 0;

        return <BoardLane key={status.id} status={status} items={items} emptyTarget={targeted && !items.length}
          extraSpace={targeted && crossLane && items.length ? distance : 0}>
          {items.map((application, index) => {
            const moving = application.id === dragging?.id;
            const shift = crossLane && originIndex >= 0 && index > originIndex ? -distance
              : crossLane && targeted && index >= insertionIndex ? distance : 0;
            const slotEdge = crossLane
              ? targeted && index === targetIndex ? target.after ? 'after' : 'before' : null
              : moving ? 'inside' : null;
            return <BoardCard key={application.id} application={application} options={statusOptions}
              onEdit={onEdit} onSave={save} onRemove={onRemove} openSchedule={openSchedule} onEditPosting={onEditPosting} pending={pendingIds.has(application.id)}
              shift={shift} lifted={moving} slotEdge={slotEdge}/>;
          })}
        </BoardLane>;
      })}
    </div>
    <DragOverlay dropAnimation={animateDrop && !matchMedia('(prefers-reduced-motion: reduce)').matches ? sortMotion : null}>{dragging && <div aria-hidden="true" className="application-board-card board-preview">
      <div className="board-card-link"><CardSummary application={dragging} overlay/></div>
      <span className="board-card-schedule"><CardSchedule application={dragging}/></span>
      <div className="board-card-actions"><Ellipsis size={18}/></div>
    </div>}</DragOverlay>
  </DndContext>;
}
