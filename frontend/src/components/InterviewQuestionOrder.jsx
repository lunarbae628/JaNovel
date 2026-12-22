import React, {useState} from 'react';
import {closestCenter, DndContext, PointerSensor, useSensor, useSensors} from '@dnd-kit/core';
import {arrayMove, SortableContext, useSortable, verticalListSortingStrategy} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {ChevronDown, ChevronUp, GripVertical} from 'lucide-react';
import {IconButton, Modal, Notice} from './UI.jsx';

function OrderRow({item, index, count, move}) {
  const drag = useSortable({id:item.id});
  const label = '질문 ' + (index + 1);
  function step(button, offset) {
    const row = button.closest('li');
    move(index, index + offset);
    requestAnimationFrame(() => {
      row.scrollIntoView({block:'nearest'});
      const next = button.disabled ? row.querySelector('button:enabled') : button;
      next.focus({preventScroll:true});
    });
  }
  return <li ref={drag.setNodeRef} data-dragging={drag.isDragging || undefined}
    style={{transform:CSS.Translate.toString(drag.transform), transition:drag.transition}}>
    <span className="interview-grip" aria-hidden="true" {...drag.listeners}><GripVertical size={18}/></span>
    <span className="interview-number">{index + 1}</span>
    <span className="interview-order-prompt">{item.prompt}</span>
    <IconButton label={label + ' 위로 이동'} disabled={!index} onClick={event => step(event.currentTarget, -1)}><ChevronUp size={18}/></IconButton>
    <IconButton label={label + ' 아래로 이동'} disabled={index === count - 1} onClick={event => step(event.currentTarget, 1)}><ChevronDown size={18}/></IconButton>
  </li>;
}

export default function InterviewQuestionOrder({questions, onApply, onClose}) {
  const [initial] = useState(questions);
  const [items, setItems] = useState(initial);
  const sensors = useSensors(useSensor(PointerSensor, {activationConstraint:{distance:5}}));
  const stale = initial.length !== questions.length || initial.some((item, index) =>
    item.id !== questions[index].id || item.prompt !== questions[index].prompt);
  const changed = items.some((item, index) => item.id !== initial[index].id);
  function move(from, to) {
    setItems(arrayMove(items, from, to));
  }
  function drop({active, over}) {
    if (!over || active.id === over.id) return;
    move(items.findIndex(item => item.id === active.id), items.findIndex(item => item.id === over.id));
  }
  return <Modal title="예상 질문 순서 변경" className="interview-modal interview-order" onClose={onClose}>
    {stale ? <Notice type="error">질문 목록이 바뀌었어요. 창을 닫고 다시 열어 주세요.</Notice> : <>
      <p>왼쪽 손잡이를 끌거나 위아래 버튼으로 질문을 옮기세요.</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
        <SortableContext items={items} strategy={verticalListSortingStrategy}>
          <ol aria-label="질문 순서">
            {items.map((item, index) => <OrderRow key={item.id} item={item} index={index} count={items.length} move={move}/>)}
          </ol>
        </SortableContext>
      </DndContext>
    </>}
    <div className="form-actions">
      <button className="button" onClick={onClose}>취소</button>
      <button className="button primary" disabled={stale || !changed} onClick={() => onApply(items.map(item => item.id))}>적용</button>
    </div>
  </Modal>;
}
