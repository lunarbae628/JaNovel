import React, {createContext, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {GripVertical, Plus, Check, X, Search, Undo2, Redo2, ChevronRight, ChevronDown, Layers} from 'lucide-react';
import {DndContext, useDndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin,
  useDroppable, useDraggable, useSensor, useSensors} from '@dnd-kit/core';
import {experienceFields, filterExperiences, groupExperiences} from '../experiences.js';
import {createPlanHistory, editPlan, eligibleRecommendations, planChanged, stalePlan, changedQuestions} from '../experience-plan.js';
import {useHistoryWarning} from '../navigation.js';
import {serverErrorMessage} from '../server-errors.js';
import './experience-planner.css';

const PlanContext = createContext(null);
const ActiveExperience = createContext(null);
const fmt = q => 'Q' + (q + 1);
const toggle = (ids, id) => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
const placements = (plan, id) => plan.flatMap((ids, q) => ids.includes(id) ? [q] : []);
const narrow = '(max-width:790px)';

function Dialog({children, title, close, kind}) {
  const modal = useRef(null);
  const confirm = kind === 'confirm';
  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog.showModal();
    if (confirm) dialog.querySelector('.primary').focus();
    return () => dialog.close();
  }, [confirm]);
  return <dialog ref={modal} role={confirm ? 'alertdialog' : 'dialog'} className={kind} aria-label={title}
    onCancel={e => {e.preventDefault(); e.stopPropagation(); close();}}
    onClick={e => {if (e.target === modal.current) close();}}>
    <div className="inside">
      <div className="modal-head">
        <h2 autoFocus={!confirm} tabIndex={-1}>{title}</h2>
        {!confirm && <button aria-label="닫기" className="icon" onClick={close}><X size={20}/></button>}
      </div>
      {children}
    </div>
  </dialog>;
}

function Chip({id, q, edit, remove, explain}) {
  const {byId, plan} = useContext(PlanContext);
  const linked = useContext(ActiveExperience) === id;
  const other = placements(plan, id).filter(n => n !== q);
  const item = byId.get(id);
  const name = item?.title ?? '삭제된 경험';
  const drag = useDraggable({id:q + '-' + id, data:{id, from:q, name}, disabled:!item});
  return <span className="chip" data-ai={!!explain || undefined} data-link={linked || undefined}
    data-exp={id} data-moving={drag.isDragging || undefined}>
    <button ref={drag.setNodeRef} {...drag.listeners} onClick={edit} disabled={!item}
      aria-label={name + ' 배치 변경'} aria-description={other.length ? other.map(fmt).join(', ') + '에도 배치' : undefined}>
      <GripVertical className="grip" size={14}/><span>{name}</span>
      {other.length > 0 && <small className="overlap" title={other.map(fmt).join(', ') + '에도 배치'}>
        {other.length > 2 ? other.length + '곳' : other.map(fmt).join(' · ')}
      </small>}
    </button>
    {explain && item && <button className="proof" onClick={explain} aria-label={fmt(q) + ' ' + name + ' AI 추천 근거'}>
      <span className="origin">AI 추천</span></button>}
    <button onClick={remove} className="remove" aria-label={fmt(q) + '에서 ' + name + ' 빼기'}><X size={14}/></button>
  </span>;
}

function Experience({item, used, onClick, selected, browse}) {
  const {clientId:id, organization, title} = item;
  const linked = useContext(ActiveExperience) === id;
  const canDrag = selected == null && !browse;
  const drag = useDraggable({id:(canDrag ? 'library-' : 'picker-') + id, data:{id, from:-1, name:title}, disabled:!canDrag});
  return <button className="item" ref={drag.setNodeRef} {...drag.listeners}
    data-exp={id} data-link={linked || undefined} data-moving={drag.isDragging || undefined}
    onClick={onClick} aria-pressed={selected} aria-description={organization} title={organization}>
    {selected != null ? <span className="check">{selected && <Check size={14}/>}</span> : canDrag && <GripVertical className="grip" size={16}/>}
    <span className="item-txt">{title}</span>
    {used.length > 0 && <span className="used">{used.length > 2 ? used.length + '곳' : used.map(fmt).join(' · ')}</span>}
    {browse && <ChevronRight size={16}/>}
  </button>;
}

function Library({open, q, picks, pick, browse, finish}) {
  const {plan, items} = useContext(PlanContext);
  const heading = useRef(null);
  useLayoutEffect(() => {heading.current?.focus({preventScroll:true});}, [q]);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [unused, setUnused] = useState(false);
  const list = filterExperiences(items, filter, query).filter(({clientId:id}) =>
    !unused || !placements(plan, id).length || picks?.includes(id));
  return <section className={'library' + ((pick || browse) && !finish ? ' picker' : '')} aria-label="내 경험">
    <div className="lib-tools">
      <div className="lib-title">
        {!pick && !browse && <h2>내 경험</h2>}
        {finish && <><h2 ref={heading} tabIndex={-1}>{fmt(q)} 경험 선택</h2><button className="finish" onClick={finish}>완료</button></>}
        <label className="unused"><input type="checkbox" checked={unused} onChange={e => setUnused(e.target.checked)}/>미배치만</label>
      </div>
      <div className="tools">
        <label className="search"><Search size={16}/>
          <input type="search" aria-label="경험 검색" placeholder="검색" value={query} onChange={e => setQuery(e.target.value)}/>
        </label>
        <label className="filter">
          <select aria-label="경험 분류" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">전체</option>
            {groupExperiences(items).map(group => <option key={group.category} value={group.category}>{group.label}</option>)}
          </select><ChevronDown size={15}/>
        </label>
      </div>
    </div>
    <div className="list">
      {!list.length && <p className="none">검색 결과 없음<button className="link"
        onClick={() => {setUnused(false); setFilter(''); setQuery('');}}>초기화</button></p>}
      {groupExperiences(list).map(group => <div className="group" key={group.category}>
        <h3>{group.label}</h3>
        {group.items.map(item => <Experience item={item} key={item.clientId}
          used={placements(plan, item.clientId).filter(n => n !== q)} browse={browse} selected={picks?.includes(item.clientId)}
          onClick={() => pick ? pick(toggle(picks, item.clientId)) : open(item.clientId)}/>)}
      </div>)}
    </div>
  </section>;
}

function Lift({moving, plan}) {
  const {over} = useDndContext();
  const q = over?.data.current?.q;
  const target = moving.touch && q != null && q !== moving.from;
  return <div aria-hidden className="lift">
    {target ? <strong>{fmt(q)} {plan[q].includes(moving.id) ? '이미 배치됨' : moving.from < 0 ? '추가' : '이동'}</strong> : <GripVertical size={14}/>}
    <span>{moving.name}</span>
  </div>;
}

function Question({q, edit, pick, remove, picking, explain}) {
  const {rows, plan} = useContext(PlanContext);
  const {prompt, charLimit, recommendation} = rows[q];
  const more = useRef(null);
  const {setNodeRef, isOver, active} = useDroppable({id:'question-' + q, data:{q}});
  const over = isOver && active && active.data.current.from !== q;
  const blocked = over && plan[q].includes(active.data.current.id);
  return <article data-q={q} data-picking={picking || undefined} ref={setNodeRef} className={over ? (blocked ? 'blocked' : 'target') : ''}>
    <div className="question"><b className="number">{fmt(q)}</b><h3>{prompt}</h3>
      {charLimit != null && <span className="limit">{charLimit.toLocaleString('ko-KR')}자</span>}
    </div>
    <div className="assigned">
      {plan[q].map(id => <Chip id={id} key={id} q={q} explain={recommendation?.experienceId === id ? () => explain(q) : null}
        edit={() => edit(id)} remove={() => {
          more.current?.focus({preventScroll:true});
          remove(id);
        }}/>)}
      {over ? <span className="plan-destination" aria-hidden="true"><span className="slot">
        {blocked ? '이미 배치됨' : active.data.current.from < 0 ? '추가' : '이동'}
      </span></span> : <button ref={more} aria-label={fmt(q) + (picking ? ' 선택 완료' : ' 경험 추가')} title={picking ? '선택 완료' : '경험 추가'}
        className={'more' + (!plan[q].length ? ' vacant' : '')} onClick={() => pick(q)}>
        {picking ? <Check size={16}/> : <Plus size={16}/>}</button>}
    </div>
  </article>;
}

function PickQuestions({item, apply, close}) {
  const {plan, rows} = useContext(PlanContext);
  const id = item.clientId;
  const [chosen, choose] = useState(() => placements(plan, id));
  const detail = experienceFields(item.category).slice(3).filter(([key]) => item[key]).map(([key, label]) =>
    key === 'content' ? item[key] : label + ' · ' + item[key]).join('\n');
  return <Dialog title={item.title} close={close} kind="selection">
    <div className="scroll">
      <p className="sub">{[item.organization, item.period, groupExperiences([item])[0]?.label].filter(Boolean).join(' · ')}</p>
      <p className="summary">{detail}</p>
      {rows.map(({questionId, prompt}, q) => <button key={questionId} className="choice"
        aria-pressed={chosen.includes(q)} onClick={() => choose(toggle(chosen, q))}>
        <span className="check">{chosen.includes(q) && <Check size={14}/>}</span><b>{fmt(q)}</b><span>{prompt}</span>
      </button>)}
    </div>
    <div className="modal-foot">
      <button className="primary" onClick={() => apply(plan.map((ids, q) => chosen.includes(q) === ids.includes(id) ? ids : toggle(ids, id)))}>적용</button>
    </div>
  </Dialog>;
}

function PickExperiences({q, apply, close}) {
  const {plan, rows} = useContext(PlanContext);
  const [picks, pick] = useState(plan[q]);
  return <Dialog title={fmt(q) + ' 경험 선택'} close={close} kind="choose">
    <p className="pick-prompt">{rows[q].prompt}</p>
    <Library q={q} picks={picks} pick={pick}/>
    <div className="modal-foot">
      <button className="primary" onClick={() => apply(plan.map((ids, n) => n === q ? picks : ids))}>적용</button>
    </div>
  </Dialog>;
}

export function RecommendationDialog({rows, byId, savedRows, latestRows = savedRows, conflict, suggestions, focus, close, apply}) {
  const adding = !!suggestions;
  const entries = rows.flatMap(({questionId, recommendation}, q) => {
    const match = adding ? suggestions.find(item => item.questionId === questionId) : recommendation;
    if (!match || !byId.has(match.experienceId)) return [];
    // 다른 탭에서 같은 추천을 저장했을 때도 최신 조회의 열람 범위를 따른다.
    const latest = latestRows.find(row => row.questionId === questionId)?.recommendation;
    if (latest?.id === match.id) return [{...latest, q}];
    if (conflict || savedRows[q].recommendation?.id === match.id) return [{...match, reason:'', insight:'', q}];
    return [{...match, q}];
  });
  const [enabled, setEnabled] = useState(() => entries.map(item => item.q));
  const chosen = entries.filter(item => enabled.includes(item.q));
  const current = focus ?? entries[0]?.q;
  return <Dialog title={adding ? '빈 문항 추천' : '추천 근거'} close={close} kind="recommend">
    <div className="scroll">{entries.map(({id, q, experienceId, reason, postingQuote, insight, experienceQuote}) =>
      <section className="proposal" key={id}>
        {adding && <button className="pick-suggestion" aria-label={fmt(q) + ' 추천 선택'} aria-pressed={enabled.includes(q)}
          onClick={() => setEnabled(toggle(enabled, q))}>
          <span className="check">{enabled.includes(q) && <Check size={14}/>}</span>
        </button>}
        <details open={q === current} name="experience-proof">
          <summary><b className="number">{fmt(q)}</b>{byId.get(experienceId).title}<ChevronDown size={16}/></summary>
          <div className="evidence">
            <p className="for-question">
              {!adding && savedRows[q].recommendation?.id === id ? '추천 당시 근거' : rows[q].prompt}
            </p>
            {reason && <p>{reason}</p>}
            {(postingQuote || insight || experienceQuote) && <dl>
              {postingQuote && <div><dt>공고</dt><dd>“{postingQuote}”</dd></div>}
              {insight && <div><dt>공고 인사이트</dt><dd>{insight}</dd></div>}
              {experienceQuote && <div><dt>내 경험</dt><dd>{experienceQuote}</dd></div>}
            </dl>}
          </div>
        </details>
      </section>
    )}</div>
    {adding && <div className="modal-foot">
      <button className="primary" disabled={!chosen.length} onClick={() => apply(chosen)}>
        {chosen.length > 0 ? chosen.length + '개 ' : ''}추가</button>
    </div>}
  </Dialog>;
}

const announce = {
  onDragStart:({active}) => active.data.current.name + ' 선택',
  onDragOver:({over}) => over ? fmt(over.data.current.q) + '에 놓기' : '문항 밖',
  onDragCancel:() => '배치를 취소했어요.',
  onDragEnd:() => undefined,
};

function followPointer({transform, activatorEvent, activeNodeRect, overlayNodeRect, windowRect}) {
  if (!activatorEvent || !activeNodeRect) return transform;
  const pos = activatorEvent.touches?.[0] ?? activatorEvent;
  const width = overlayNodeRect?.width ?? 150;
  const x = Math.min(Math.max(12, transform.x + pos.clientX + 10), windowRect.width - width - 12);
  const y = Math.max(10, transform.y + pos.clientY - (activatorEvent.touches ? 62 : 45));
  return {...transform, x:x - activeNodeRect.left, y:y - activeNodeRect.top};
}

function NoExperiences({query, onImport, onWrite}) {
  return <section className="no-experiences">
    {query.isPending ? <p>경험을 불러오는 중이에요.</p> : query.isError
      ? <><p role="alert">{serverErrorMessage(query.error)}</p><button className="secondary" onClick={() => query.refetch()}>다시 불러오기</button></>
      : <><p>자소서에 쓸 경험을 가져와 볼까요?</p><button className="primary" onClick={onImport}>경험 가져오기</button></>}
    <button className="secondary" onClick={onWrite}>직접 쓰기</button>
  </section>;
}

function PlanChanges({base, latest, byId}) {
  const changed = changedQuestions(base, latest);
  return <div className="planner-notice" role="alert">
    <p>다른 곳에서 배치나 문항을 바꿨어요. 이 창을 닫고 다시 열면 최신 배치를 볼 수 있어요.</p>
    {!!changed.length && <details>
      <summary>바뀐 문항 확인</summary>
      {changed.map(row => <p key={row.questionId}>
        <b>{row.deleted ? '삭제' : fmt(row.index)}</b> {row.prompt}
        {row.charLimit != null && ' (' + row.charLimit.toLocaleString('ko-KR') + '자)'}
        {!row.deleted && <span>{row.experienceIds.map(id => (byId.get(id)?.title ?? '삭제된 경험') +
          (id === row.recommendation?.experienceId ? ' (AI 추천)' : '')).join(' · ') || '배치 없음'}</span>}
      </p>)}
    </details>}
  </div>;
}

export default function ExperiencePlanner({application, base, first, api, query, contextQuery, saving, onImport, onSave, onClose}) {
  const [history, dispatch] = useReducer(editPlan, base.questions, createPlanHistory);
  const dirty = planChanged(history);
  useHistoryWarning(dirty, '저장하지 않은 경험 배치를 버리고 이동할까요?');
  const {rows} = history;
  const plan = rows.map(row => row.experienceIds);
  const items = contextQuery.data ?? [];
  const byId = useMemo(() => new Map(items.map(item => [item.clientId, item])), [items]);
  const conflict = stalePlan(base, query.data);
  const missing = contextQuery.isSuccess && plan.some(ids => ids.some(id => !byId.has(id)));
  const empty = !items.length && !missing;
  const fillable = rows.some(row => !row.experienceIds.length && !row.hasWriting);
  const untouched = rows.some((row, q) => !row.experienceIds.length && !row.hasWriting && !history.edits[q]);
  const firstMatch = rows.findIndex(row => row.recommendation && byId.has(row.recommendation.experienceId));
  const [modal, show] = useState(null);
  const [moving, lift] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [selecting, select] = useState(null);
  const [message, tell] = useState('');
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState(null);
  const [pending, setPending] = useState(false);
  const [response, setResponse] = useState(null);
  const requesting = useRef(null), attempted = useRef(false), submitting = useRef(false);
  const board = useRef(null), panel = useRef(null), landing = useRef(null);
  const sensors = useSensors(useSensor(MouseSensor, {activationConstraint:{distance:5}}),
    useSensor(TouchSensor, {activationConstraint:{delay:180, tolerance:8}}));

  useLayoutEffect(() => {
    const el = panel.current;
    el.showModal();
    const media = matchMedia(narrow);
    const resize = () => select(null);
    media.addEventListener('change', resize);
    return () => {
      media.removeEventListener('change', resize);
      requesting.current?.abort();
      el.close();
    };
  }, []);

  async function requestSuggestions(auto) {
    if (requesting.current || submitting.current) return;
    const controller = new AbortController();
    requesting.current = controller;
    setPending(true);
    setNotice('');
    try {
      const recommendations = await api.recommend(base, rows, controller.signal);
      if (!controller.signal.aborted) setResponse({auto, requested:history, recommendations});
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 409) {
        query.refetch();
        contextQuery.refetch();
        setNotice('추천에 쓴 정보가 바뀌었어요. 직접 배치하거나 다시 시도해 주세요.');
      } else if (error.code === 'EXPERIENCE_PLAN_TOO_LONG') setNotice('추천할 자료가 많아요. 경험을 직접 골라 주세요.');
      else setNotice(error.status === 429 ? '잠시 후 다시 추천받거나 직접 골라 주세요.'
        : '추천을 받지 못했어요. 직접 배치하거나 다시 시도해 주세요.');
    } finally {
      if (requesting.current === controller) {
        requesting.current = null;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    if (!first || conflict || attempted.current || !contextQuery.isSuccess || contextQuery.isFetching || empty || !untouched) return;
    attempted.current = true;
    requestSuggestions(true);
  }, [first, conflict, contextQuery.isSuccess, contextQuery.isFetching, empty, untouched]);

  // 선택 창이나 드래그가 끝나면 직접 편집한 문항과 다른 문항에 배치한 경험을 제외한다.
  useEffect(() => {
    if (!response || modal || moving || saving) return;
    const suggestions = eligibleRecommendations(history, response.requested, response.recommendations, items, response.auto);
    setResponse(null);
    if (!suggestions.length) setNotice('빈 문항에 추천할 경험을 찾지 못했어요.');
    else if (response.auto) dispatch({type:'auto', recommendations:suggestions});
    else show({type:'ai', suggestions});
  }, [response, history, items, modal, moving, saving]);

  const close = () => {setHighlight(null); show(null);};
  const edit = id => show({type:'question', id});
  const explain = focus => show({type:'ai', focus});
  const undo = () => dispatch({type:'undo'});
  const redo = () => dispatch({type:'redo'});

  async function save(skip) {
    if (submitting.current || conflict) return;
    submitting.current = true;
    requesting.current?.abort();
    setResponse(null);
    close();
    try {
      const saved = await onSave(base, skip ? undefined : rows);
      if (panel.current) onClose(saved);
    } catch (error) {
      if (!panel.current) return;
      setFailure(error);
      if (error.status === 409 || error.status === 404) {
        query.refetch();
        contextQuery.refetch();
      }
    } finally {
      submitting.current = false;
    }
  }

  function exit() {
    if (first && !failure && !conflict) save(true);
    else onClose();
  }

  function cancel() {
    if (submitting.current) return;
    if (dirty) show({type:'leave'});
    else exit();
  }

  function change(ids) {
    close();
    dispatch({type:'select', ids});
    tell(ids.filter(row => row.length).length + '개 문항에 경험을 배치했어요.');
  }

  function finish() {
    const button = board.current?.querySelector('[data-picking] .more');
    select(null);
    button?.focus({preventScroll:true});
  }

  function pick(q) {
    if (matchMedia(narrow).matches) show({type:'experience', q});
    else if (selecting === q) finish();
    else select(q);
  }

  function keys(event) {
    if (modal || saving) return;
    if (moving) {
      if (event.key === 'Escape' || event.key === 'Tab') event.preventDefault();
      return;
    }
    if (event.target.matches('input,select,textarea')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? redo() : undo();
    }
  }

  function highlightItem(event) {
    setHighlight(event.target.closest('[data-exp]')?.dataset.exp ?? null);
  }

  function collision(args) {
    const point = args.pointerCoordinates;
    if (!point || !board.current?.contains(document.elementFromPoint(point.x, point.y))) return [];
    return pointerWithin(args);
  }

  function drop({over, active}) {
    lift(null);
    if (!over) return;
    const {id, from, name} = active.data.current, q = over.data.current.q;
    if (from === q) return;
    if (plan[q].includes(id)) {tell('이미 ' + fmt(q) + '에 배치한 경험이에요.'); return;}
    const rect = panel.current.querySelector('.lift')?.getBoundingClientRect();
    if (rect) landing.current = {id, q, rect};
    dispatch({type:'move', from, to:q, id});
    tell(fmt(q) + '에 ' + name + (from < 0 ? ' 추가 완료' : ' 이동 완료'));
  }

  useLayoutEffect(() => {
    if (!landing.current) return;
    const {id, q, rect} = landing.current;
    landing.current = null;
    const chip = board.current?.querySelector('[data-q="' + q + '"] [data-exp="' + CSS.escape(id) + '"]');
    if (!chip) return;
    chip.scrollIntoView({block:'nearest'});
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const end = chip.getBoundingClientRect();
    chip.animate([{transform:'translate(' + (rect.left-end.left) + 'px,' + (rect.top-end.top) + 'px)', background:'#fff', boxShadow:'0 5px 12px #12286a1f'},
      {transform:'translate(0,0)', background:'#f2f6ff', boxShadow:'none'}], {duration:185, easing:'cubic-bezier(.25,.65,.35,1)'});
  }, [rows]);

  const warning = missing ? '삭제된 경험을 배치에서 빼 주세요.'
    : failure?.status === 409 ? '선택한 경험이나 추천이 바뀌었어요. 배치를 확인한 뒤 다시 시도해 주세요.'
    : failure ? serverErrorMessage(failure) : notice;
  return createPortal(<dialog className="experience-planner" role="dialog" ref={panel} aria-labelledby="planner-title"
    data-dragging={!!moving} data-touch={moving?.touch || undefined} onKeyDown={keys}
    onCancel={e => {e.preventDefault(); if (!moving && !modal) selecting != null ? finish() : cancel();}}>
    <PlanContext.Provider value={{rows, plan, items, byId}}>
      <div className="layout" inert={saving}>
        <header className="heading">
          <div className="identity"><h1 id="planner-title" tabIndex="-1" autoFocus>경험 배치</h1>
            <span>{[application.company, application.role].filter(Boolean).join(' · ')}</span>
          </div>
          {!empty && (pending || fillable || firstMatch >= 0) &&
            <button className="suggest" disabled={pending || conflict || missing} onClick={() => fillable ? requestSuggestions(false) : explain(firstMatch)}>
              {pending ? '추천 중…' : fillable ? '빈 문항 추천' : '추천 근거'}
            </button>}
          <button className="icon close" aria-label="배치 창 닫기" onClick={cancel}><X size={18}/></button>
        </header>
        {empty ? <NoExperiences query={contextQuery} onImport={onImport} onWrite={cancel}/> :
          <DndContext sensors={sensors} collisionDetection={collision} autoScroll={{threshold:{x:0, y:.09}, acceleration:5}}
            accessibility={{announcements:announce}} onDragStart={({active, activatorEvent}) => {
              select(null);
              setHighlight(null);
              lift({...active.data.current, touch:!!activatorEvent.touches});
            }} onDragEnd={drop} onDragCancel={() => lift(null)}>
            <ActiveExperience.Provider value={modal || moving ? null : highlight}>
              <div className="workspace" onPointerOver={e => {if (e.pointerType === 'mouse' && !moving) highlightItem(e);}}
                onPointerLeave={() => setHighlight(null)} onFocus={highlightItem} onBlur={() => setHighlight(null)}>
                <Library open={edit} q={selecting} picks={plan[selecting]} finish={selecting != null ? finish : null}
                  pick={selecting != null ? ids => change(plan.map((prev, q) => q === selecting ? ids : prev)) : null}/>
                <section className="board" ref={board} aria-label="자소서 문항">
                  {rows.map((row, q) => <Question key={row.questionId} explain={explain} q={q} edit={edit} pick={pick} picking={selecting === q}
                    remove={id => change(plan.map((ids, n) => n === q ? toggle(ids, id) : ids))}/>)}
                </section>
              </div>
            </ActiveExperience.Provider>
            <DragOverlay modifiers={[followPointer]} style={{pointerEvents:'none', width:'max-content', height:'auto'}} dropAnimation={null}>
              {moving && <Lift moving={moving} plan={plan}/>}
            </DragOverlay>
          </DndContext>}
        <div>
          {conflict ? <PlanChanges base={base} latest={query.data} byId={byId}/> : warning && <p className="planner-notice" role="alert">{warning}</p>}
          {!empty && <footer>
            <button className="mobile-lib link" onClick={() => show({type:'browse'})}><Layers size={16}/>내 경험</button>
            <div className="history">
              <button className="icon" aria-label="되돌리기" title="되돌리기" disabled={!history.past.length} onClick={undo}><Undo2 size={17}/></button>
              <button className="icon" aria-label="다시 실행" title="다시 실행" disabled={!history.future.length} onClick={redo}><Redo2 size={17}/></button>
            </div>
            <button className="secondary cancel" onClick={cancel}>{first && !failure && !conflict ? '건너뛰기' : '취소'}</button>
            <button className="primary save" disabled={saving || missing || conflict} onClick={() => save(false)}>
              {saving ? '저장 중…' : first ? '작성 시작' : '저장'}</button>
          </footer>}
        </div>
      </div>
      <div className="sr" role="status">{saving ? '저장 중' : message}</div>
      {modal?.type === 'browse' && <Dialog title="내 경험" close={close} kind="choose browse">
        <Library browse open={id => show({type:'question', id, back:true})}/>
      </Dialog>}
      {modal?.type === 'question' && byId.has(modal.id) && <PickQuestions item={byId.get(modal.id)} apply={change}
        close={modal.back ? () => show({type:'browse'}) : close}/>}
      {modal?.type === 'experience' && <PickExperiences q={modal.q} apply={change} close={close}/>}
      {modal?.type === 'ai' && <RecommendationDialog rows={rows} byId={byId} savedRows={base.questions}
        latestRows={query.data?.questions} conflict={conflict} suggestions={modal.suggestions} focus={modal.focus}
        apply={recommendations => {dispatch({type:'accept', recommendations}); close();}} close={close}/>}
      {modal?.type === 'leave' && <Dialog close={close} title="저장하지 않고 나갈까요?" kind="confirm">
        <div className="modal-foot"><button className="secondary" onClick={exit}>나가기</button>
          <button className="primary" onClick={close}>계속 편집</button></div>
      </Dialog>}
    </PlanContext.Provider>
  </dialog>, document.body);
}
