import React,{lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Ellipsis,ExternalLink,Files,CloudCheck,BriefcaseBusiness,Merge as MergeIcon,Camera,Columns2,Copy,Plus,ArrowLeft,Trash2,History,MessagesSquare,FileText,Download,Mic,Info,Star,Undo2,Redo2,Loader2,Pencil,Lightbulb,LayoutGrid} from 'lucide-react';
import {DocumentPanel, DocumentTabs} from '../components/InterviewResume.jsx';
import CompanyInitial from '../components/CompanyInitial.jsx';
import {AccountButton} from '../components/CareerLayout.jsx';
import {ImprovementButton} from '../components/ImprovementRequest.jsx';
import QuestionForm from '../components/QuestionForm.jsx';
import {BackLink,IconButton,PanelGlyph,Modal,RecordForm,Field,Notice,Empty,copyText} from '../components/UI.jsx';
import Dropdown from '../components/Dropdown.jsx';
import PanelResizer from '../components/PanelResizer.jsx';
import WritingTour from '../components/WritingTour.jsx';
import {MIN_CHAT_WIDTH, MAX_CHAT_WIDTH} from '../preferences.js';
import OptionHistory from '../components/OptionHistory.jsx';
import VersionGraph from '../components/VersionGraph.jsx';
import {optionView,comparisonSearch,comparisonReference} from '../option-route.js';
import {newVersionName,editOptionSnapshot,optionSources,sourceName} from '../writing-options.js';
import AIChat from '../components/AIChat.jsx';
import AIReview from '../components/AIReview.jsx';
import ExperiencePlanner from '../components/ExperiencePlanner.jsx';
import {experiencePlanApi,shouldStartPlan,planWithWriting,saveExperiencePlan,planBusy,sameIds} from '../experience-plan.js';
import {useExperiences} from '../use-experiences.js';
import useWritingChat from '../components/use-writing-chat.js';
import PostingInsight from '../components/PostingInsight.jsx';
import ClearChatButton from '../components/ClearChatButton.jsx';
import {draftReplyAction,draftRequestBranch} from '../ai-review.js';
import {LoadingScreen,ServerState} from '../components/ServerState.jsx';
import {serverRequest} from '../server-api.js';
import {submissionOptions,submitWritingAnswer,useWriting,writingHistoryOptions} from '../use-writing.js';
import {submissionChange,submissionHistoryFor,versionIdOf,writingApi,writingQuestion} from '../writing-query.js';
import {InlineComparison,MergeDraft,ChangeCards} from '../components/Diff.jsx';
import {createMergeState,chooseAllRegions,choiceOf,editMergeText,followRanges,isIntact,toggleCard,draftHighlights} from '../merge-state.js';
import {differingRanges} from '../comparison.js';
import {clickedRoute} from '../navigation.js';
import {createHistory,recordText,undoText,redoText} from '../text-history.js';
import {editQuestionsPath,resolveRecord,updateDraft,activateBranch,errorMessage,safeUrl,parseKey,defaultRecordKey,recordKey} from '../model.js';
import {canDeleteSnapshot,deleteSnapshot,deleteBranch} from '../history-actions.js';

const EssayPdf = lazy(() => import('../components/EssayPdf.jsx'));
const loadInlineDiffEditor=()=>import('../components/InlineDiffEditor.jsx');
const InlineDiffEditor=lazy(loadInlineDiffEditor);
const ContextImport = lazy(() => import('../components/ContextImport.jsx'));
const DraftStarter = lazy(() => import('../components/ExperienceSelectionPreview.jsx'));
const PlannedExperiences = lazy(() => import('../components/ExperienceSelectionPreview.jsx').then(module => ({default:module.PlannedExperiences})));
const ExperienceDraftDialog = lazy(() => import('../components/ExperienceSelectionPreview.jsx').then(module => ({default:module.ExperienceDraftDialog})));
const compactViews = [
 ['writing', '본문', FileText, 'writing-panel'],
 ['history', '버전', History, 'history-panel'],
 ['chat', 'AI 채팅', MessagesSquare, 'chat-panel'],
 ['insight', '인사이트', Lightbulb, 'chat-panel'],
];

export function RecordSelect({question, value, onChange, label = '비교할 버전', field = false, exclude, disabled}) {
 const options = question.branches.map(branch => ({
  label: branch.name,
  options: [
   {value: 'draft:' + branch.id, label: branch.name + ' · ' + (branch.draft.closed || !branch.draft.dirty ? '마지막 본문' : '작성 중')},
   ...question.snapshots.filter(item => item.branchId === branch.id).map(item => ({
    value: 'snapshot:' + item.id, label: branch.name + ' · ' + item.title,
   })),
  ].filter(option=>option.value!==exclude),
 })).filter(group=>group.options.length);
 return <Dropdown className="record-select" label={label} value={value} options={options} onChange={onChange} field={field} disabled={disabled}/>;
}

export function SubmissionDocuments({application, currentQuestion, initialKey, initialSection, onClose}) {
 const [section,setSection]=useState(initialSection || (application.questions.length ? 'essay' : 'resume'));
 const [visited,setVisited]=useState([section]);
 const [saving,setSaving]=useState(false);
 const [exporting,setExporting]=useState(null);
 function select(key) {
  setSection(key);
  if(!visited.includes(key))setVisited([...visited,key]);
 }
 const edits=useRef({});
 function finishSection() {
  delete edits.current[section];
  const next=visited.find(key=>key!==section&&edits.current[key]);
  if(!next)return onClose();
  setVisited(visited.filter(key=>key!==section));
  setSection(next);
 }
 function closeDocuments() {
  if(saving)return;
  if(visited.some(key=>edits.current[key])&&!window.confirm('저장하지 않은 서류 내용이 있어요. 변경 사항을 버리고 닫을까요?'))return;
  onClose();
 }
 return <>
  <Modal title="제출 서류" className={'documents-modal'+(exporting?' exporting':'')} onClose={closeDocuments}>
   <DocumentTabs section={section} onSelect={select} disabled={saving} application={application}/>
   {visited.map(key=><div className="document-panel" key={key} hidden={key!==section}>
    {key==='essay'?<QuestionSubmissions application={application} currentQuestion={currentQuestion} edits={edits}
     initialKey={initialKey} saving={saving} setSaving={setSaving} onClose={closeDocuments} onExport={setExporting}/>:
     <DocumentPanel applicationId={application.id} kind={key} edits={edits} pending={saving} setPending={setSaving}
      onClose={finishSection}/>}
   </div>)}
  </Modal>
  {exporting&&<Suspense fallback={null}><EssayPdf application={exporting}
   currentQuestionId={currentQuestion?.id} onClose={()=>setExporting(null)}/></Suspense>}
 </>;
}

function QuestionSubmissions({application, currentQuestion, initialKey, edits, saving, setSaving, onClose, onExport}) {
 const client=useQueryClient();
 const api=useMemo(()=>writingApi(serverRequest()),[]);
 const list=useQuery(submissionOptions(api,application.id));
 if(!list.data)return <>
  {list.isError?<><Notice type="error">서버 제출본을 불러오지 못했어요.</Notice>
   <button type="button" className="button" onClick={()=>list.refetch()}>다시 불러오기</button>
  </>:<Notice>서버 제출본을 불러오는 중이에요.</Notice>}
 </>;
 const submissions=new Map(list.data.map(item=>[item.questionId,item]));
 const view={...application,questions:application.questions.map(question=>({...question,
  submissionHistory:submissionHistoryFor(question,submissions.get(question.id))}))};
 const submit=(question,change,expected)=>submitWritingAnswer(api,client,question.id,application,change,expected);
 return <QuestionSubmissionDialog application={view} api={api} currentQuestion={currentQuestion}
  initialKey={initialKey} submit={submit} edits={edits} saving={saving} setSaving={setSaving} onClose={onClose} onExport={()=>onExport(view)}/>;
}

function SubmissionConflict({latest}) {
 return <>
  <Notice type="error">{latest?'다른 곳에서 먼저 저장했어요. 최신 제출본을 확인해 주세요.':'다른 곳에서 제출본을 해제했어요. 버전을 선택해 다시 지정할 수 있어요.'}</Notice>
  {latest&&<p className="essay-submission-preview">{latest.body}</p>}
 </>;
}

function QuestionSubmissionDialog({application, api, currentQuestion, initialKey, submit, edits, saving, setSaving, onExport, onClose}) {
 const [editing,setEditing]=useState(null);
 const request=useRef(false);
 const form=useRef(null);
 const closeButton=useRef(null);
 const editingId=editing?.questionId;
 const editingMode=editing?.mode;
 useEffect(()=>{edits.current.essay=!!editingId;},[edits,editingId]);
 const confirming=editing?.confirming;
 const hasSubmissions=application.questions.some(question=>question.submissionHistory?.length);
 const openQuestion=editingId===currentQuestion?.id&&currentQuestion?.branches?currentQuestion:null;
 const history=useQuery(writingHistoryOptions(api,editingMode==='choose'&&!openQuestion?editingId:null));

 useEffect(()=>{
  if(editingId){
   const selector=confirming?'[data-cancel-replacement]':editingMode==='write'?'textarea':'.dropdown-trigger';
   form.current?.querySelector(selector)?.focus();
  }
 },[editingId,editingMode,confirming,history.isPending]);

 function stopEditing() {
  setEditing(null);
  closeButton.current?.focus();
 }

 function start(question, recent) {
  setEditing({
   questionId:question.id, mode:recent?'write':'choose', error:'', confirming:false,
   expectedUpdatedAt:recent?.createdAt??'none',
   key:question.id===currentQuestion?.id?initialKey:null,
   text:recent?.text||'',
  });
 }

 async function save(event,question,preview) {
  event.preventDefault();
  if(request.current||(editing.mode==='choose'&&!preview?.text.trim()))return;
  if(preview&&editing.expectedUpdatedAt!=='none'&&!editing.confirming){
   setEditing({...editing,confirming:true,preview});
   return;
  }
  request.current=true;
  setSaving(true);
  setEditing({...editing,error:''});
  try {
   const result=await submit(question,submissionChange(preview,editing.text),editing.expectedUpdatedAt);
   if(result.conflict){
    setEditing({...editing,preview,conflict:result,expectedUpdatedAt:result.submission?.updatedAt??'none',confirming:false,error:''});
   }else stopEditing();
  } catch(problem){setEditing({...editing,error:recordSaveError(problem)});}
  finally{request.current=false;setSaving(false);}
 }

 if(!application.questions.length)return <div className="document-empty">
  <p>이 공고에 등록한 자소서 문항이 없어요.</p>
  <a className="text-button" href={editQuestionsPath(application.id)} target="_blank" rel="noreferrer">
   공고에서 문항 추가 <ExternalLink size={13}/>
  </a>
 </div>;
 return <>
  <div className="essay-submission-list">
   {application.questions.map((question,index)=>{
    const recent=question.submissionHistory?.at(-1);
    const active=editingId===question.id;
    const writing=active&&editingMode==='write';
    const source=active&&!writing?(openQuestion||(history.data&&writingQuestion(history.data,{question}))):null;
    let preview=null,key=editing?.key;
    if(source){
     key=editing.preview?recordKey(editing.preview):key??defaultRecordKey(source,source.activeBranchId);
     try{preview=editing.preview??resolveRecord(source,key);}catch{}
    }
    const sameVersion=preview&&recent?.source.kind===preview.kind&&recent.source.id===preview.id&&recent.text===preview.text;
    const updateEditing=patch=>setEditing({...editing,confirming:false,preview:null,error:'',...patch});
    return <section className="essay-submission-section" key={question.id}>
     <div className="essay-submission-heading">
      <h3><small>Q{index+1}</small> {recent?.prompt||question.prompt}</h3>
      {!active&&<button type="button" className="button small" disabled={!!editing} onClick={()=>start(question,recent)}>
       {recent?'제출본 수정':'제출본 지정'}
      </button>}
     </div>
     {active?<form ref={form} onSubmit={event=>save(event,question,preview)}>
      {writing?<Field label={'Q'+(index+1)+' 제출본 본문'}>
       <textarea value={editing.text} rows={7} disabled={saving} onChange={event=>updateEditing({text:event.target.value})}/>
      </Field>:source?<>
       <RecordSelect question={source} label="제출할 버전" value={key} field disabled={saving||confirming}
        onChange={key=>updateEditing({key})}/>
       <p className="essay-submission-preview">{preview?.text||'본문이 있는 버전을 선택해 주세요.'}</p>
      </>:history.isError?<>
       <Notice type="error">이 문항의 버전을 불러오지 못했어요.</Notice>
       <button type="button" className="button" onClick={()=>history.refetch()}>다시 불러오기</button>
      </>:<Notice>버전을 불러오는 중이에요.</Notice>}
      {editing.conflict&&<SubmissionConflict latest={editing.conflict.submission}/>}
      {confirming&&<Notice>이 문항의 현재 제출본을 선택한 버전의 본문으로 교체할까요?</Notice>}
      {editing.error&&<Notice type="error">{editing.error}</Notice>}
      <div className="form-actions">
       {(recent||editing.text||writing)&&!confirming&&<button type="button" className="text-button" disabled={saving} onClick={()=>updateEditing({mode:writing?'choose':'write'})}>
        {writing?'버전 선택':'본문 수정'}
       </button>}
       {confirming
        ? <button type="button" className="button" data-cancel-replacement disabled={saving} onClick={()=>updateEditing({})}>교체 취소</button>
        : <button type="button" className="button" disabled={saving} onClick={stopEditing}>취소</button>}
       <button key={String(confirming)} className="button primary"
        disabled={saving||(writing?(!editing.text.trim()||editing.text===recent?.text||editing.expectedUpdatedAt==='none'):(!preview?.text.trim()||sameVersion))}>
        {saving?'저장 중…':writing?(editing.conflict?'내 글로 교체':'수정 저장'):confirming?'제출본 교체':'제출본으로 지정'}
       </button>
      </div>
     </form>:recent?<>
      <div className="essay-submission-meta">{recent.text.length.toLocaleString()}{recent.limit == null ? '' : ' / ' + recent.limit.toLocaleString()}자</div>
      <p className="essay-submission-preview essay-submission-current">{recent.text}</p>
     </>:<p className="essay-submission-empty">지정된 제출본이 없어요.</p>}
    </section>;
   })}
  </div>
  <div className="form-actions essay-submission-controls">
   <button type="button" className="button" ref={closeButton} disabled={saving} onClick={onClose}>닫기</button>
   <button type="button" className="button primary" disabled={!hasSubmissions||!!editing} onClick={onExport}>
    <Download size={15} aria-hidden="true"/>내보내기
   </button>
  </div>
 </>;
}

function DraftSyncNotice({status}){
 const [copyResult,setCopyResult]=useState('');
 if(!status)return null;
 if(status.phase==='conflict')return <div className="notice draft-sync-notice" role="alert">
  <p>다른 탭이나 기기에서 이 글을 먼저 저장했어요. 남길 글을 선택해 주세요.</p>
  <details><summary>서버에 저장된 글 보기</summary><p>{status.serverBody||'빈 글'}</p></details>
  <div className="draft-sync-actions">
   <button type="button" className="button" onClick={()=>status.choose('server')}>서버 글 불러오기</button>
   <button type="button" className="button primary" onClick={()=>status.choose('local')}>내 글 저장</button>
  </div>
 </div>;
 if(status.retry)return <div className="notice draft-sync-notice" role="alert">
  <p>서버에 저장하지 못했어요. {status.backedUp?'이 브라우저에 글이 남아 있어요.':'이 탭을 닫거나 새로고침하면 글이 사라질 수 있어요.'}</p>
  {!status.backedUp&&<button type="button" className="button" onClick={async()=>{
   try{await copyText(status.text);setCopyResult('복사했어요')}catch{setCopyResult('본문을 직접 선택해 복사해 주세요.')}
  }}>내 글 복사</button>}
  {copyResult&&<span role="status">{copyResult}</span>}
  <button type="button" className="button" onClick={status.retry}>다시 시도</button>
 </div>;
 const label={pending:'저장 대기 중',saving:'저장 중',saved:'저장됨'};
 return <p className="draft-sync-status" role="status">{status.phase==='saved'&&<CloudCheck size={14} aria-hidden="true"/>}{label[status.phase]}</p>;
}

function recordSaveError(problem){
 const code=problem.code||problem.message;
 if(code==='WRITING_HISTORY_UNAVAILABLE')return '서버 이력을 불러온 뒤 다시 시도해 주세요.';
 if(code==='SUBMISSION_REQUIRED')return '서버에 지정된 제출본이 없어요. 버전을 선택해 제출본을 먼저 지정해 주세요.';
 if(code==='DRAFT_SAVE_IN_PROGRESS')return '작성 중인 글을 저장하고 있어요. 저장이 끝나면 다시 시도해 주세요.';
 // 다른 곳에서 다른 버전을 먼저 지워 화면의 목록이 오래됐을 때 생긴다.
 if(code==='LAST_VERSION')return '서버에 남은 마지막 버전이라 지울 수 없어요. 새로고침하면 최신 목록을 볼 수 있어요.';
 // 브라우저에서 확인한 규칙 위반은 그 이유를, 서버 오류와 연결 실패는 저장 실패를 알린다.
 const known=errorMessage(new Error(code));
 if(known!==errorMessage(new Error('')))return known;
 return problem.body?.message||'서버에 저장하지 못했어요. 다시 시도해 주세요.';
}

// 작성 이력은 문항마다 다시 열고, 아직 저장하지 않은 새 탭은 같은 자소서 안에서 유지한다.
export default function Editor({questionKey,...props}){
 const[newQuestion,setNewQuestion]=useState(null);
 const {application,user,essayTemplate,questionSetVersion}=props;
 const client=useQueryClient();
 const enabled=!essayTemplate&&Number.isSafeInteger(application.id);
 const visited=useRef(false);
 const api=useMemo(()=>experiencePlanApi(serverRequest(),application.id),[application.id,user.accountId]);
 const queryKey=['experience-plan',user.accountId,application.id,questionSetVersion];
 const query=useQuery({enabled,queryKey,queryFn:({signal})=>api.get(signal)});
 const [saving,setSaving]=useState(false);
 async function save(base,rows){
  setSaving(true);
  try{return await saveExperiencePlan(client,queryKey,api,base,rows);}
  finally{setSaving(false);}
 }
 const experiencePlan={enabled,api,query,visited,save,saving,busy:planBusy(enabled,query,saving)};
 return <QuestionEditor key={questionKey} {...props} experiencePlan={experiencePlan} newQuestion={newQuestion} setNewQuestion={setNewQuestion}/>;
}

function QuestionEditor({serverQuestionId, sessions, onOpenVersion, ...props}){
 const accountId=props.user.accountId;
 const client=useQueryClient();
 const api=useMemo(()=>writingApi(serverRequest()),[accountId]);
 const writing=useWriting({questionId:serverQuestionId,question:props.question,accountId,sessions,onOpenVersion});
 if(serverQuestionId==null)return <Empty title="서버에 연결되지 않은 문항이에요"><BackLink to="/applications">지원 현황</BackLink></Empty>;
 if(writing.phase==='loading')return <LoadingScreen label="작성 이력을 불러오는 중이에요."/>;
 if(writing.phase==='load-error')return <div className="page"><ServerState query={writing.query} onRetry={writing.reload}/></div>;
 const submitAnswer=(record,expected)=>submitWritingAnswer(api,client,serverQuestionId,props.application,submissionChange(record),expected);
 return <EditorWorkspace {...props} serverQuestionId={serverQuestionId} question={writing.question} onSave={writing.save}
  onOpenVersion={onOpenVersion} submitAnswer={submitAnswer} draftSync={writing}/>;
}

function EditorWorkspace({application:a,question:q,navigate,onSave,onOpenEssayTemplate,onPreferences,preferences,query,
 essayTemplate,templateReturnPath,draftSync,serverQuestionId,onOpenVersion,submitAnswer,user,onOpenSettings,settingsOpen,
 questionSetVersion,onSaveQuestion,onReloadQuestions,newQuestion,setNewQuestion,experiencePlan}){
 const valid=key=>{try{resolveRecord(q,key);return true}catch{return false}};
 const view=optionView(q,query),initialBranch=view.branchId,initialKey=view.comparing?view.target:view.key,initialRecord=resolveRecord(q,initialKey);
 const[workingId,setWorkingId]=useState(initialBranch);
 const[selected,setSelected]=useState(initialKey);
 const[referenceKey,setReferenceKey]=useState(view.key);
 const[mode,setMode]=useState(view.comparing?'compare':initialRecord.kind==='snapshot'?'read':'write');
 const[target,setTarget]=useState(view.target),[aiReference,setAiReference]=useState(null);
 const[historyOpen,setLeftOpen]=useState(true),[chatOpen,setRightOpen]=useState(true),[overviewOpen,setOverviewOpen]=useState(false),[overviewWidth,setOverviewWidth]=useState(()=>Math.max(preferences.leftWidth||240,480));
 const openInsight=!essayTemplate&&query?.get('panel')==='insight';
 const[rightTab,setRightTab]=useState(openInsight?'insight':'chat'),[activePanel,setCompactView]=useState(openInsight?'insight':'writing'),[tourPanel,setTourPanel]=useState(null);
 const compactView=tourPanel||activePanel,rightOpen=chatOpen||tourPanel==='chat',leftOpen=historyOpen||tourPanel==='history';
 const[editing,setEditing]=useState(null);
 const[adding,setAdding]=useState(false);
 const insightTab=!essayTemplate&&!adding&&rightTab==='insight'&&tourPanel!=='chat';
 const questionForm=adding?newQuestion:editing;
 const[questionSaving,setQuestionSaving]=useState(false);
 const editTitle=useRef(null),addTab=useRef(null),promptField=useRef(null);
 function openNewQuestion(){
  if(adding){promptField.current?.focus();return;}
  if(!newQuestion)setNewQuestion({prompt:'',limit:'',version:questionSetVersion});
  setAdding(true);
 }
 function closeQuestion(savedId){
  if(adding){setNewQuestion(null);setAdding(false);}
  else setEditing(null);
  if(adding&&savedId!=null)navigate('/write/'+a.id+'/'+savedId);
  else requestAnimationFrame(()=> (adding?addTab:editTitle).current?.focus({preventScroll:true}));
 }
 const questionTabs=useRef(null);
 useLayoutEffect(()=>{
  const tabs=questionTabs.current;
  const reveal=()=>{
   const active=tabs.querySelector('[aria-current]');
   if(!active||!tabs.clientWidth)return;
   const width=tabs.clientWidth-tabs.lastElementChild.offsetWidth;
   tabs.scrollLeft=active.offsetLeft-(width-active.offsetWidth)/2;
  };
  const observer=new ResizeObserver(reveal);
  observer.observe(tabs);
  reveal();
  return ()=>observer.disconnect();
 },[q.id,a.questions.length,adding]);
 const[modal,setModal]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(''),[copied,setCopied]=useState(false);
 // 저장 실패 시 창 안에서 입력을 고치거나 그대로 다시 시도할 수 있다.
 const[formError,setFormError]=useState('');
 const[replacement,setReplacement]=useState(null);
 const[recordSaving,setRecordSaving]=useState(false);
 // 스냅샷 요청이 충돌하면 창을 닫고 안내를 보여 준다. 다시 열 때 쓰던 이름과 설명을 채운다.
 const[snapshotInput,setSnapshotInput]=useState(null);
 const snapshotRequest=useRef(null);
 const recordRequest=useRef(false),mounted=useRef(true);
 useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const closeForm=()=>{if(!recordRequest.current){setFormError('');setModal('');}};
 const[deletingBranch,setDeletingBranch]=useState(null),[renamingId,setRenamingId]=useState(null),[sourcePreview,setSourcePreview]=useState(null);
 const activeId=q.branches.some(b=>b.id===workingId)?workingId:view.branchId;
 useEffect(()=>{
  const opened=versionIdOf(initialBranch);
  if(opened==null)return;
  if(initialBranch===q.activeBranchId)onOpenVersion?.(serverQuestionId,opened);
  else onSave(current=>activateBranch(current,initialBranch));
 },[serverQuestionId]);
 const work=resolveRecord(q,'draft:'+activeId),activeBranch=q.branches.find(b=>b.id===activeId),sources=optionSources(q,activeId),renaming=q.branches.find(b=>b.id===renamingId);
 const record=resolveRecord(q,valid(selected)?selected:'draft:'+activeId);
 const right=resolveRecord(q,valid(target)?target:'draft:'+activeId),comparing=mode==='compare';
 useEffect(()=>{if(comparing)loadInlineDiffEditor().catch(()=>{});},[comparing]);
 const basisKey=recordKey(right);
 const otherKey=comparing&&(!valid(referenceKey)||referenceKey===basisKey)?comparisonReference(q,basisKey):referenceKey;
 const source=otherKey&&valid(otherKey)?resolveRecord(q,otherKey):record;
 const {query:planQuery,visited}=experiencePlan;
 const planRow=planQuery.data?.questions.find(row=>row.questionId===serverQuestionId);
 const chat=useWritingChat(serverQuestionId,mode==='read'?record:work,rightOpen&&!adding,planRow?.experienceIds);
 // 비교 상태: 왼쪽에서 고른 구절과 오른쪽 본문 안 위치. 비교 대상이 바뀌거나 본문이 밖에서 바뀌면 새로 시작한다.
 const compareScope=otherKey+'|'+basisKey;
 const[compareSession,setCompareSession]=useState(null),[compareTab,setCompareTab]=useState('all');
 const[compareView,setCompareView]=useState('changes');
 const[compareCaret,setCompareCaret]=useState(0),[snapshotCompareText,setSnapshotCompareText]=useState(null);
 const editingComparison=comparing&&compareView!=='changes';
 const editingDraft=editingComparison&&right.kind==='draft';
 const sideBySide=editingComparison&&compareView==='side-by-side';
 const confirmingComparisonSnapshot=modal==='compare-snapshot-edit';
 const comparison=useMemo(()=>{
  if(!editingDraft)return null;
  const kept=compareSession?.scope===compareScope&&compareSession.reference===source.text&&compareSession.state.text===right.text;
  return kept?compareSession.state:createMergeState(source.text,right.text,'right');
 },[editingDraft,compareSession,compareScope,source.text,right.text]);
 const qi=a.questions.findIndex(n=>n.id===q.id);
 const [windowWidth,setWindowWidth]=useState(()=>document.documentElement.clientWidth);
 useEffect(()=>{
  const resize=()=>setWindowWidth(document.documentElement.clientWidth);
  window.addEventListener('resize',resize);
  return ()=>window.removeEventListener('resize',resize);
 },[]);
 // 본문 420px과 왼쪽 조절선 6px을 남긴다. 창이 좁아져도 저장한 너비는 바꾸지 않는다.
 const panelSpace=windowWidth-420;
 const maxLeft=Math.max(200,Math.min(620,panelSpace-6-(rightOpen?MIN_CHAT_WIDTH:48)));
 const lw=Math.min(overviewOpen?overviewWidth:preferences.leftWidth||240,maxLeft);
 const maxChat=Math.max(MIN_CHAT_WIDTH,Math.min(MAX_CHAT_WIDTH,panelSpace-(leftOpen?lw+6:48)));
 const rw=Math.min(preferences.rightWidth||320,maxChat);
 const limit=q.limit;
 const backPath=essayTemplate && templateReturnPath ? templateReturnPath : '/applications';
 const backLabel=backPath==='/applications' ? '지원 현황' : '이전 자소서';
 const count=text=>text.length.toLocaleString()+(limit==null?'':' / '+limit.toLocaleString())+'자';
 function rememberWorkUrl(id,force=false){
  const params=new URLSearchParams(location.search),current=params.get('record');
  if(!force&&current&&parseKey(current).kind!=='draft')return;
  params.set('record','draft:'+id);if(force){params.delete('compare');params.delete('target');}
  history.replaceState(history.state,'',location.pathname+'?'+params.toString());
 }
 function rememberRecordUrl(key){const params=new URLSearchParams(location.search);params.set('record',key);params.delete('compare');params.delete('target');history.replaceState(history.state,'',location.pathname+'?'+params.toString());}
 function rememberComparison(reference,target){history.replaceState(history.state,'',location.pathname+'?'+comparisonSearch(location.search,reference,target));}
 function chooseBranch(id){
  const key=defaultRecordKey(q,id);setWorkingId(id);setTarget('draft:'+id);onSave(current=>activateBranch(current,id));setError('');
  rememberRecordUrl(key);setSelected(key);setReferenceKey(key);setMode(key.startsWith('snapshot:')?'read':'write');setAiReference(null);
 }
 function select(key){
  if(comparing){changeReference(key);return;}
  const next=resolveRecord(q,key);setError('');setAiReference(null);
  if(next.kind==='draft'){chooseBranch(next.id);return;}
  setSelected(key);setReferenceKey(key);setMode('read');rememberRecordUrl(key);
 }
 function selectOverview(key){if(comparing){changeReference(key);return;}const next=resolveRecord(q,key);setWorkingId(next.branchId);setTarget('draft:'+next.branchId);onSave(current=>activateBranch(current,next.branchId));setSelected(key);setReferenceKey(key);setMode(next.kind==='draft'?'write':'read');setAiReference(null);setError('');rememberRecordUrl(key);}
 function returnToWrite(){if(comparing)openRecord(right.branchId,recordKey(right));else chooseBranch(activeId);}
 function openCompare(){
  const basisKey=recordKey(mode==='write'?work:record),key=comparisonReference(q,basisKey);
  if(!key){setError('비교할 기록이 없어요. 스냅샷을 남기거나 AI 수정안을 추가해 주세요.');return;}
  setReferenceKey(key);setSelected(basisKey);setTarget(basisKey);setMode('compare');setCompareView('changes');setAiReference(null);setError('');rememberComparison(key,basisKey);
 }
 function editInlineComparison(offset){setCompareCaret(offset);setCompareView('inline-edit');}
 function changeReference(key){
  if(key===basisKey)return;
  rememberComparison(key,basisKey);setReferenceKey(key);setAiReference(null);setError('');
 }
 function openComparisonDraft(id){
  const key='draft:'+id,other=otherKey===key?comparisonReference(q,key):otherKey;
  if(!other){openRecord(id,key);return;}
  setWorkingId(id);setSelected(key);setTarget(key);setReferenceKey(other);rememberComparison(other,key);
  setSnapshotCompareText(null);setModal('');setError('');
 }
 function acceptEdit(next,id,originId){
  const existing=next.branches.find(b=>b.id===id);
  if(!existing){const origin=next.snapshots.find(s=>s.id===originId);const key='snapshot:'+origin.id;onSave(activateBranch(next,origin.branchId));setWorkingId(origin.branchId);setSelected(key);setReferenceKey(key);setTarget('draft:'+origin.branchId);setMode('read');setAiReference(null);rememberRecordUrl(key);}
  else{const key=defaultRecordKey(next,id);onSave(activateBranch(next,id));setWorkingId(id);setTarget('draft:'+id);if(!comparing){setSelected(key);setMode(key.startsWith('snapshot:')?'read':'write');if(key.startsWith('snapshot:'))setReferenceKey(key);rememberRecordUrl(key);}}
  setError('');
 }
 function writeDraft(text){const id=comparing?right.id:activeId,b=q.branches.find(b=>b.id===id);acceptEdit(updateDraft(q,id,text),id,b.autoFromId);}
 function updateComparison(next){setCompareSession({scope:compareScope,reference:source.text,state:next});if(next.text!==right.text)writeDraft(next.text);}
 const liveChanges=comparison?comparison.changes.filter(change=>isIntact(comparison,change.id)):[];
 const allApplied=!!liveChanges.length&&liveChanges.every(change=>choiceOf(comparison,change.id)==='left');
 const toggleSentence=ids=>updateComparison(toggleCard(comparison,ids));
 // 오른쪽 내 본문에서 참고본과 다른 곳과 방금 반영한 곳.
 // 오른쪽 내 본문에서 참고본과 다른 곳. 긴 본문도 입력이 밀리지 않게 입력을 멈췄을 때 다시 계산하고, 그 사이에는 이전 결과를 편집 위치에 맞춰 옮겨 보여 준다.
 // 반영한 구절이 없으면 같은 때 카드도 지금 본문 기준으로 다시 만든다.
 const[diffMarks,setDiffMarks]=useState({reference:null,text:null,ranges:[]});
 useEffect(()=>{
  if(!sideBySide)return;
  const ready=diffMarks.reference===source.text&&diffMarks.text!=null;
  const timer=setTimeout(()=>{
   setDiffMarks({reference:source.text,text:right.text,ranges:differingRanges(source.text,right.text)});
   if(comparison?.manual&&!Object.values(comparison.choices).includes('left'))setCompareSession({scope:compareScope,reference:source.text,state:createMergeState(source.text,right.text,'right')});
  },ready?250:0);
  return()=>clearTimeout(timer);
 },[sideBySide,source.text,right.text]);
 const draftMarks=useMemo(()=>!sideBySide||diffMarks.reference!==source.text||diffMarks.text==null?[]:followRanges(diffMarks.ranges,diffMarks.text,right.text),[sideBySide,diffMarks,source.text,right.text]);
 const applied=comparison?.last?.side==='left'?comparison.last:null;
 const applyAll=()=>updateComparison(chooseAllRegions(comparison,allApplied?'right':'left',{intact:true}));
 function editComparisonText(text,composing=false){
  if(editingDraft){updateComparison(editMergeText(comparison,text));return;}
  setSnapshotCompareText(text);
  if(!composing&&text!==right.text){setError('');setModal('compare-snapshot-edit');}
 }
 function dismissComparisonSnapshot(){
  if(recordRequest.current)return;
  setSnapshotCompareText(null);setModal('');setError('');
 }
 function editRecord(text,asNew=false){
  try{
   if(asNew){continueAsServerVersion(text);return;}
   const next=editOptionSnapshot(q,record.id,text);
   if(next!==q)acceptEdit(next,record.branchId,record.id);
  }catch(e){if(e.message==='DRAFT_CONFLICT'){setPending(text);setError('');setModal('conflict');}else setError(errorMessage(e));}
 }
 function continueComparisonSnapshot(){
  continueAsServerVersion(snapshotCompareText,openComparisonDraft);
 }
 // 서버와 연결된 문항은 고친 글을 이어 쓸 새 버전을 서버에 만들고, 그 글은 자동 저장으로 올린다. 실패하면 창을 남겨 고친 글을 잃지 않는다.
 function continueAsServerVersion(text,openVersion=id=>openRecord(id,'draft:'+id)){
  saveRecord(async()=>{
   // 자동 이름은 사용자가 바꿀 수 없으므로 다른 곳에서 먼저 같은 이름을 만들었으면 다음 번호로 다시 보낸다.
   const tried=[];let id;
   while(id==null){
    const name=newVersionName(q,'',activeBranch.name+' 다른 안',tried);
    try{id=await draftSync.createVersion(name,'');}
    catch(problem){if(problem.code!=='DUPLICATE_VERSION_NAME'||tried.length>=4)throw problem;tried.push(name);}
   }
   onSave(current=>current.branches.some(b=>b.id===id)?activateBranch(updateDraft(current,id,text),id):current);
   if(mounted.current)openVersion(id);
  },setError);
 }
 async function saveRecord(save,onError=setFormError){
  if(recordRequest.current)return;
  recordRequest.current=true;setRecordSaving(true);onError('');
  try{await save();}
  catch(problem){if(mounted.current)onError(recordSaveError(problem));}
  finally{recordRequest.current=false;if(mounted.current)setRecordSaving(false);}
 }
 function openRecord(id,key){
  rememberRecordUrl(key);setWorkingId(id);setSelected(key);setReferenceKey(key);setTarget('draft:'+id);
  setMode(key.startsWith('snapshot:')?'read':'write');setAiReference(null);setSnapshotCompareText(null);setError('');setModal('');
 }
 function addOption(name,description){
  return saveRecord(async()=>{
   const id=await draftSync.createVersion(newVersionName(q,name),description);
   if(mounted.current)openRecord(id,'draft:'+id);
  });
 }
 function renameOption(name,description){
  const id=renaming.id;
  return saveRecord(async()=>{
   await draftSync.renameVersion(id,name,description);
   if(mounted.current)setModal('');
  });
 }
 // 삭제 규칙은 화면에서 먼저 확인해 요청 전에 이유를 알린다.
 function removeRecord(remove){
  saveRecord(async()=>{
   const next=await remove();
   if(!next||!mounted.current)return;
   const bid=next.branches.some(b=>b.id===activeId)?activeId:next.activeBranchId;
   onSave(current=>current.branches.some(b=>b.id===bid)?activateBranch(current,bid):current);
   openRecord(bid,defaultRecordKey(next,bid));
  },message=>{if(message){setError(message);setModal('');}});
 }
 function addSnapshot(name,description){
  return saveRecord(async()=>{
   const input={branchId:activeId,name,description};
   const request={branchId:activeId,text:work.text,canOpen:mode==='write'&&!aiReference};
   snapshotRequest.current=request;
   setModal('');
   try{
    const id=await draftSync.saveSnapshot(request.branchId,request.text,name,description);
    if(!mounted.current)return;
    if(!id){setSnapshotInput(input);return;}
    setSnapshotInput(null);
    if(request.canOpen)openRecord(request.branchId,'snapshot:'+id);
   }catch(problem){
    if(mounted.current)setSnapshotInput(input);
    throw problem;
   }finally{
    snapshotRequest.current=null;
   }
  },setError);
 }
 function advancedMerge(){
  if(aiReference)return;
  const from=comparing?otherKey||basisKey:mode==='read'?selected:'draft:'+activeId;
  const other=q.branches.find(b=>b.id!==resolveRecord(q,from).branchId);
  const to=comparing?basisKey:other?defaultRecordKey(q,other.id):'draft:'+activeId;
  navigate(`/merge/${a.id}/${q.id}?left=${encodeURIComponent(from)}&right=${encodeURIComponent(to)}`);
 }
 // 검토를 열 때 실제로 비교하는 버전과 본문을 고정한다. 이전에 받은 AI 초안의 요청 본문과 다를 수 있다.
 function reviewCandidate(message){
  const id=draftRequestBranch(chat.query.data??[],message)??activeId;
  const branch=draftSync.currentQuestion()?.branches.find(item=>item.id===id);
  if(!branch){setError('이 제안을 요청한 버전을 찾을 수 없어요.');return;}
  if(message.action&&message.baseText!==branch.draft.text){setError('본문이 바뀌었어요. 최신 글을 다시 검토해 주세요.');return;}
  if(id!==activeId){setWorkingId(id);onSave(current=>activateBranch(current,id));}
  if(comparing||mode==='read'||id!==activeId){const key='draft:'+id;setSelected(key);setReferenceKey(key);setTarget(key);setMode('write');rememberWorkUrl(id,true);}
  setAiReference({message,branchId:id,draftText:branch.draft.text});setError('');
 }
 const snapshotTaken=activeBranch.snapshotIds.length&&!activeBranch.draft.dirty&&activeBranch.draft.baseIds.length===1;
 const canSnapshotDraft=!!work.text.trim()&&!snapshotTaken;
 // 다른 탭의 변경이 화면에 그려지기 전에도 저장에 쓰는 최신 이력으로 대조한다.
 function reviewTarget({manual,afterSnapshot=false}){
  const current=draftSync.currentQuestion();
  const branch=current?.branches.find(item=>item.id===aiReference.branchId);
  if(branch&&branch.id===activeId&&branch.draft.text===aiReference.draftText)return current;
  // 직접 고친 글은 복사할 수 있도록 유지하고, 스냅샷을 남기는 동안 글이 바뀌어도 선택을 보존한다.
  if(!manual&&(!afterSnapshot||!branch))setAiReference(null);
  setError(branch?'본문이 바뀌어 수정안을 적용하지 않았어요. 최신 글을 다시 검토해 주세요.'
   :'검토하던 버전이 삭제되어 수정안을 적용하지 않았어요.');
  return null;
 }
 function applyReview({text,snapshot:keep,manual}){
  if(recordRequest.current)return;
  const current=reviewTarget({manual});
  if(!current)return;
  const {branchId,draftText,message}=aiReference;
  function apply(question){
   historyKind.current='apply';
   acceptEdit(updateDraft(question,branchId,text),branchId);
   setAiReference(null);
  }
  if(keep){
   return saveRecord(async()=>{
    const id=await draftSync.saveSnapshot(branchId,draftText,message.kind==='draft'?'AI 초안 적용 전':'AI 수정안 적용 전','');
    if(!id||!mounted.current||reviewing.current!==aiReference)return;
    const latest=reviewTarget({manual,afterSnapshot:true});
    if(latest)apply(latest);
   },setError);
  }
  try{apply(current);}
  catch(e){setError(errorMessage(e));}
 }
 // 검토에서 하나라도 골랐으면 다른 수정안·문항·버전으로 옮기기 전에 버릴지 묻는다.
 const[reviewDirty,setReviewDirty]=useState(false),[pendingLeave,setPendingLeave]=useState(null);
 function guard(action){if(aiReference&&reviewDirty){setPendingLeave({run:action});return;}action();}
 function leaveEditor(event){
  if(!aiReference||!reviewDirty||!clickedRoute(event))return;
  event.preventDefault();
  guard(()=>navigate(backPath));
 }
 useEffect(()=>{
  if(!aiReference||!reviewDirty)return;
  const warn=event=>{event.preventDefault();event.returnValue=true;};
  window.addEventListener('beforeunload',warn);
  return ()=>window.removeEventListener('beforeunload',warn);
 },[aiReference,reviewDirty]);
 function openNewVersion(){guard(()=>{setError('');setModal('option')});}
 // 빈 문항에서 경험으로 받은 초안은 비교 없이 본문에 넣고, 넣기 전으로 되돌릴 수 있게 한다.
 const[manualWriting,setManualWriting]=useState(essayTemplate);
 const pendingSnapshot=snapshotRequest.current;
 if(pendingSnapshot&&(pendingSnapshot.branchId!==activeId||pendingSnapshot.text!==work.text
   ||mode!=='write'||aiReference||(modal&&modal!=='snapshot'))){
  pendingSnapshot.canOpen=false;
 }
 const reviewing=useRef(aiReference);reviewing.current=aiReference;
 // 본문이 있으면 받은 초안을 바로 넣지 않고 수정안처럼 본문 위에서 검토한다.
 const openDraft=useRef(null);
 openDraft.current=mode==='write'&&!aiReference?work:null;
 async function receiveDraft(request){
  const exchange=await request;
  if(!exchange||!mounted.current)return;
  setDraftDialog(false);
  const answer=exchange.assistant,action=draftReplyAction(answer,openDraft.current);
  if(action==='review'){reviewCandidate(answer);setCompactView('writing');return;}
  if(action!=='insert')return;
  const text=answer.candidate,id=openDraft.current.id;
  historyKind.current='apply';
  onSave(current=>{const b=current.branches.find(item=>item.id===id);return !b||b.draft.text.trim()?current:activateBranch(updateDraft(current,id,text),id);});
 }
 const makeDraft=ids=>receiveDraft(chat.requestDraft(ids));
 const retryDraft=()=>receiveDraft(chat.retry());
 // 작성 중 본문의 되돌리기·다시 실행. 타이핑, AI 수정안 적용, 초안 넣기를 모두 기록하고 버전을 바꾸면 새로 시작한다.
 const[textHistory,setTextHistory]=useState(()=>({id:activeId,history:createHistory(work.text)}));
 const historyKind=useRef('typing');
 useEffect(()=>{
  setTextHistory(current=>current.id!==activeId?{id:activeId,history:createHistory(work.text)}
   :{id:activeId,history:recordText(current.history,work.text,{at:Date.now(),kind:historyKind.current})});
  historyKind.current='typing';
 },[work.text,activeId]);
 const[draftDialog,setDraftDialog]=useState(false);
 const[importing,setImporting]=useState(false);
 const[planner,setPlanner]=useState(null);
 const historyReady=!planner&&!adding&&!settingsOpen&&!importing&&!draftDialog&&!tourPanel&&mode==='write'&&!comparing&&!aiReference&&textHistory.id===activeId;
 const canUndo=historyReady&&textHistory.history.past.length>0,canRedo=historyReady&&textHistory.history.future.length>0;
 function stepHistory(step){
  if(!(step<0?canUndo:canRedo))return;
  const next=(step<0?undoText:redoText)(textHistory.history);
  setTextHistory({id:activeId,history:next});writeDraft(next.present);
 }
 const historyKeys=useRef(null);
 historyKeys.current=event=>{
  if(!(event.metaKey||event.ctrlKey)||event.altKey)return false;
  const key=event.key.toLowerCase(),redo=(key==='z'&&event.shiftKey)||(key==='y'&&event.ctrlKey&&!event.metaKey);
  if(key!=='z'&&!redo)return false;
  // 포커스가 body로 빠져도 브라우저가 뒤쪽 본문을 직접 되돌리지 않게 한다.
  event.preventDefault();
  if(!editing||event.target.matches?.('.body-editor'))stepHistory(redo?1:-1);
  return true;
 };
 // 본문 칸 밖(버튼 등)에 초점이 있을 때도 ⌘Z가 본문을 되돌리게 한다. 다른 입력 칸과 창 안에서는 그 칸의 기본 동작을 둔다.
 useEffect(()=>{
  const listen=event=>{if(!event.target.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]'))historyKeys.current(event);};
  document.addEventListener('keydown',listen);return()=>document.removeEventListener('keydown',listen);
 },[]);
 const mod=typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl+';
 const drafting=chat.pending?.kind==='draft';
 const draftFailure=chat.failure?.request.kind==='draft'&&chat.failure.request.source==='draft:'+activeId?chat.failure:null;
 const showStarter=!experiencePlan.enabled&&!manualWriting&&!work.text.trim();
 const chatBusy=!!chat.pending||chat.clearing||chat.query.isPending||chat.query.isError;
 const pendingCandidates=chat.query.data?.some(message=>message.candidatesStatus==='pending');
 const showPlan=experiencePlan.enabled&&!!planRow&&mode==='write'&&!aiReference&&!questionForm;
 // 일회성 선택으로 요청한 초안은 선택 창을 닫으면 채팅에서 재시도한다.
 const draftErrorInEditor=mode==='write'&&draftFailure&&(draftDialog||showStarter||
  (showPlan&&sameIds(planRow.experienceIds,draftFailure.request.experienceIds)));
 const {query:contextQuery,importItems}=useExperiences({pickingExperience:!!planner||showPlan||importing||(mode==='write'&&showStarter)||draftDialog||pendingCandidates});
 // 첫 조회가 늦어도 이미 쓰기 시작했거나 다른 작업을 연 화면을 가리지 않는다.
 useEffect(()=>{
  if(!experiencePlan.enabled||visited.current)return;
  if(openInsight||mode!=='write'||work.text.trim()||draftSync.recovery||draftDialog||importing||questionForm||
    modal||sourcePreview||settingsOpen||tourPanel||aiReference||drafting||draftFailure||planQuery.isError){
   visited.current=true;return;
  }
  if(!planQuery.isFetchedAfterMount||planQuery.isFetching)return;
  visited.current=true;
  if(shouldStartPlan(a,planQuery.data)&&!document.querySelector('dialog[open],[role="dialog"]')){
   setPlanner({base:planQuery.data,first:true});
  }
 });
 async function openPlanner(){
  if(planner||drafting||experiencePlan.busy)return;
  visited.current=true;
  let base=planQuery.data;
  if(planQuery.isError||!base){
   const result=await planQuery.refetch();
   if(!mounted.current)return;
   if(result.isError){setError('경험 배치를 불러오지 못했어요. 다시 시도해 주세요.');return;}
   if(document.querySelector('dialog[open],[role="dialog"]'))return;
   base=result.data;
  }
  setPlanner({base:planWithWriting(base,serverQuestionId,work.text),first:false});
 }
 function closePlanner(saved){
  setPlanner(null);
  if(!saved)void planQuery.refetch();
 }
 async function copyBody(){try{await copyText(mode==='write'?work.text:comparing?source.text:record.text);setCopied(true);setTimeout(()=>setCopied(false),1500)}catch{setError('복사하지 못했어요. 브라우저 권한을 확인해 주세요.')}}
 const shown=mode==='write'?work:comparing?right:record;
 const comparisonInput={text:snapshotCompareText??right.text,label:right.kind==='snapshot'?'스냅샷 본문':'작성 중 본문',
  onChange:editComparisonText,onCompositionEnd:editingDraft?undefined:editComparisonText};
 const comparisonNote=comparing&&!sideBySide
  ?source.text===right.text?'달라진 내용이 없어요.':source.text.replace(/\s/g,'')===right.text.replace(/\s/g,'')?'공백이나 줄바꿈만 달라요.':''
  :'';
 const comparisonPreview=<InlineComparison key={compareScope} before={source.text} after={right.text} plain={!!comparisonNote} onEdit={editInlineComparison}/>;
 const submission=q.submissionHistory?.at(-1);
 const isCurrentSubmission=submission?.source.kind===shown.kind&&submission.source.id===shown.id&&submission.text===shown.text;

 function designateShown(confirmed) {
  if(!confirmed&&(isCurrentSubmission||!shown.text.trim()))return;
  const choice=confirmed??{record:shown,expectedUpdatedAt:submission?.createdAt??'none'};
  if(submission&&!confirmed){
   setReplacement(choice);
   setFormError('');
   setModal('replace-submission');
   return;
  }
  return saveRecord(async()=>{
   const result=await submitAnswer(choice.record,choice.expectedUpdatedAt);
   if(!mounted.current)return;
   if(result.conflict){
    setReplacement({...choice,conflict:result,expectedUpdatedAt:result.submission?.updatedAt??'none'});
    setFormError('');
    setModal('replace-submission');
   }else{setError('');setModal('');}
  },confirmed?setFormError:setError);
 }
 const deletable=shown.kind==='snapshot'&&canDeleteSnapshot(q,shown.id);
 const branchToDelete=q.branches.find(b=>b.id===deletingBranch);
 function removeSnapshot(){
  const id=shown.id;
  try{deleteSnapshot(q,id);}catch(e){setError(errorMessage(e));setModal('');return;}
  removeRecord(()=>draftSync.deleteSnapshot(id));
 }
 function removeBranch(){
  const id=deletingBranch;
  try{deleteBranch(q,id);}catch(e){setError(errorMessage(e));setModal('');return;}
  removeRecord(()=>draftSync.deleteVersion(id));
 }
 // 채팅에서 초안을 요청할 때는 배치한 경험을 기본으로 고른 뒤 직접 조정할 수 있다.
 const draftAction=mode==='write'&&!showStarter&&<button type="button" className="text-button chat-draft-action" disabled={chatBusy||experiencePlan.busy}
  onClick={()=>{if(experiencePlan.enabled||work.text.trim())setDraftDialog(true);else{setManualWriting(false);setCompactView('writing');}}}>
  {drafting?<><Loader2 size={13} className="draft-starter-spin" aria-hidden="true"/>초안을 쓰고 있어요</>:'경험으로 초안 받기'}</button>;
 const bodyInput=useRef(null);
 function showPassage(quote){
  setAiReference(null);
  setCompactView('writing');
  requestAnimationFrame(()=>{
   const input=bodyInput.current;
   if(!input||input.value!==work.text)return;
   const start=input.value.indexOf(quote);
   if(start<0)return;
   input.focus();
   input.setSelectionRange(start,start+quote.length);
   // textarea는 선택한 구절의 좌표를 제공하지 않아 같은 너비에서 줄바꿈을 측정한다.
   const measure=input.cloneNode(false);
   Object.assign(measure.style,{position:'fixed',visibility:'hidden',width:input.clientWidth+'px',height:'0',minHeight:'0'});
   measure.value=input.value.slice(0,start)+'\u200b';
   input.before(measure);
   const top=measure.scrollHeight-parseFloat(getComputedStyle(input).lineHeight);
   measure.remove();
   input.scrollTop=top-input.clientHeight/3;
  });
 }
 const chatPanel=<AIChat key={q.id} question={q} chat={chat} draftId={activeId} draftText={work.text} reviewingId={aiReference?.message.id}
  canReview={mode==='write'&&!questionForm&&!recordSaving&&!!work.text.trim()} onPassage={quote=>guard(()=>showPassage(quote))}
  draftAction={draftAction} draftInChat={!draftErrorInEditor} contextQuery={contextQuery} onRetryDraft={retryDraft}
  onReview={message=>guard(()=>{reviewCandidate(message);setCompactView('writing')})}/>;
 const actions=[
  {value:'version',label:'새 버전',icon:Plus,run:openNewVersion},
  ...(!aiReference?[{value:'merge',label:'합쳐서 새 버전 만들기',icon:MergeIcon,run:advancedMerge}]:[]),
  ...(!essayTemplate?[
   {value:'template',label:'내 공통 자소서',icon:Files,run:()=>guard(onOpenEssayTemplate)},
   {value:'submission',label:'제출 서류',icon:FileText,run:()=>setModal('submission')},
   {value:'practice',label:'면접 연습',icon:Mic,run:()=>guard(()=>navigate('/interviews/'+a.id+'?tab=practice'))},
   {value:'posting',label:'공고 정보',icon:BriefcaseBusiness,run:()=>guard(()=>navigate('/application/'+a.id))},
   ...(!safeUrl(a.url)?[{value:'url',label:'지원 링크 추가',icon:ExternalLink,run:()=>guard(()=>navigate('/application/'+a.id+'?edit=basics'))}]:[]),
  ]:[]),
 ];
 const sync=draftSync.forBranch(activeId);
 const inlineSync=sync?.phase==='conflict'||sync?.retry||comparing||(aiReference&&sync?.phase!=='saved')||questionForm;
 const identity=essayTemplate?<div className="essay-company"><Files size={17}/>내 공통 자소서</div>:
  <div className="essay-company">
   <CompanyInitial company={a.company}/>
   <div className="essay-position"><strong title={a.company}>{a.company}</strong><span title={a.role}>{a.role}</span></div>
   {safeUrl(a.url)&&<a href={safeUrl(a.url)} target="_blank" rel="noopener noreferrer" aria-label="지원하러 가기" title="지원하러 가기">
    <ExternalLink size={15}/>
   </a>}
  </div>;
 return <div className="editor-page">
  <nav className="editor-view-switch" aria-label="작성 화면 보기">
   <a className="editor-mobile-back" href={backPath} onClick={leaveEditor} aria-label={backLabel}><ArrowLeft size={16} aria-hidden="true"/></a>
   {compactViews.filter(([view])=>view!=='insight'||!essayTemplate).map(([view,label,Icon,panel])=><button type="button" key={view} disabled={adding&&(view==='chat'||view==='insight')} aria-pressed={compactView===view} aria-controls={panel} onClick={()=>{
    setCompactView(view);
    if(view==='history')setLeftOpen(true);
    if(view==='chat'||view==='insight'){setRightOpen(true);setRightTab(view)}
   }}><Icon size={16} strokeWidth={1.7}/>{label}</button>)}
  </nav>
  <div className={'editor-layout '+(!leftOpen?'left-closed ':'')+(!rightOpen?'right-closed':'')} data-compact-view={compactView} style={{'--left-width':lw+'px','--right-width':rw+'px'}}>
   <aside className="history-panel" id="history-panel">
    <div className="panel-toolbar option-panel-toolbar">
     <BackLink className="editor-applications-link" to={backPath} onClick={leaveEditor}><span className={leftOpen?undefined:'visually-hidden'}>{backLabel}</span></BackLink>
     <div><IconButton disabled={adding} label={overviewOpen?'버전별 기록 보기':'전체 버전 그래프'} aria-pressed={overviewOpen} onClick={()=>{setOverviewOpen(!overviewOpen);setLeftOpen(true)}}><PanelGlyph kind={overviewOpen?'shrink':'expand'}/></IconButton><IconButton label={leftOpen?'왼쪽 패널 접기':'왼쪽 패널 펼치기'} onClick={()=>setLeftOpen(!leftOpen)}><PanelGlyph kind={leftOpen?'left':'right'}/></IconButton></div>
    </div>
    {leftOpen&&identity}
    {leftOpen&&!adding&&overviewOpen&&<div style={{display:tourPanel==='history'?'none':'contents'}}>
     <VersionGraph question={q} selected={selected} onSelect={key=>guard(()=>{selectOverview(key);setCompactView('writing')})} onPreview={setSourcePreview} expanded/>
    </div>}
    {leftOpen&&!adding&&(!overviewOpen||tourPanel==='history')&&<OptionHistory question={q} activeId={activeId} selected={selected} onChoose={id=>guard(()=>{if(comparing)changeReference(defaultRecordKey(q,id));else chooseBranch(id);setCompactView('writing')})} onSelect={key=>guard(()=>{select(key);setCompactView('writing')})} onAdd={openNewVersion} onRename={id=>{setRenamingId(id);setModal('rename-option')}}/>}
    <footer className="career-account"><ImprovementButton/><AccountButton user={user} onOpenSettings={onOpenSettings}/></footer>
   </aside>
   {leftOpen&&<PanelResizer side="left" value={lw} min={200} max={maxLeft} controls="history-panel" onChange={v=>overviewOpen?setOverviewWidth(v):onPreferences({...preferences,leftWidth:v})}/>}

   <main className="writing-panel" id="writing-panel">
    <div className="editor-toolbar">
     <nav ref={questionTabs} className="question-tabs" aria-label="자소서 문항">
      {a.questions.map((n,i)=><button key={n.id} title={n.prompt} disabled={questionSaving||!!editing}
       aria-current={!adding&&n.id===q.id?'page':undefined} onClick={()=>guard(()=>{
        setAdding(false);
        if(n.id!==q.id)navigate('/write/'+a.id+'/'+n.id);
       })}>Q{i+1}</button>)}
      {newQuestion&&<button type="button" className="new-question-tab" disabled={questionSaving||!!editing}
       title={newQuestion.prompt||'새 문항'} aria-current={adding?'page':undefined}
       onClick={()=>guard(openNewQuestion)}>Q{a.questions.length+1}</button>}
      <IconButton ref={addTab} label="문항 추가" disabled={!!questionForm||a.questions.length>=30}
       title={a.questions.length>=30?'문항은 30개까지 추가할 수 있어요':'문항 추가'}
       onClick={()=>guard(openNewQuestion)}><Plus size={16}/></IconButton>
     </nav>
     {!questionForm&&<div className="editor-actions">
      {experiencePlan.enabled&&<button type="button" className="text-button plan-launch" title="경험 배치" aria-label="경험 배치"
       disabled={experiencePlan.busy||drafting} onClick={openPlanner}><LayoutGrid size={16}/><span>경험 배치</span></button>}
      <WritingTour onPanel={setTourPanel} mode={mode} hasSnapshots={activeBranch.snapshotIds.length>0} hasOtherVersion={q.branches.length>1}
       snapshotBasis={comparing&&right.kind==='snapshot'} latestMessageId={chat.query.data?.at(-1)?.id}/>
      {(comparing||(mode==='read'&&selected!==defaultRecordKey(q,activeId)))&&
       <button className="text-button return-writing" onClick={returnToWrite}><ArrowLeft size={15}/>{comparing?'비교 닫기':'작성으로'}</button>}
      {!comparing&&!aiReference&&<button className="text-button compare-action" title="비교하기" aria-label="비교하기"
       onClick={openCompare}><Columns2 size={16}/><span>비교</span></button>}
      <button className="button small primary snapshot-action" aria-label="스냅샷 남기기"
       disabled={recordSaving||!!aiReference||mode==='read'||(comparing&&right.kind!=='draft')||!activeBranch.draft.dirty||!work.text.trim()}
       onClick={()=>{setError('');setFormError('');setModal('snapshot')}}><Camera size={15}/>{recordSaving?'저장 중…':'스냅샷'}</button>
      <Dropdown label="작성 메뉴" className="writing-menu" actionIcon={<Ellipsis size={19}/>} options={actions}
       onChange={key=>actions.find(action=>action.value===key).run()}
       renderLabel={({icon:Icon},text)=><><Icon size={16} aria-hidden="true"/>{text}</>}/>
     </div>}
    </div>
    <div className={'writing-content'+(!adding&&(comparing||aiReference)?' is-comparing':'')}>
     {questionForm?<QuestionForm field={promptField} value={questionForm} onChange={adding?setNewQuestion:setEditing}
       onSave={onSaveQuestion} onReload={onReloadQuestions} onClose={closeQuestion} saving={questionSaving}
       setSaving={setQuestionSaving}/>:<div className="question-heading">
      <h1 aria-label={q.prompt}><button ref={editTitle} className="question-title" type="button" aria-label="문항 수정"
       title="문항 수정" onClick={()=>setEditing({id:serverQuestionId,prompt:q.prompt,limit:q.limit??'',version:questionSetVersion})}>{q.prompt}<Pencil size={16} aria-hidden="true"/></button></h1>
      {!comparing&&!aiReference&&<div className="essay-context">
       <div className="writing-meta">
        <span className="writing-count" data-over={limit!=null&&shown.text.length>limit}>
         {limit!=null&&<progress aria-hidden="true" max={limit} value={shown.text.length}/>}
         {count(shown.text)}
        </span>
        {!draftSync.recovery&&!inlineSync&&<DraftSyncNotice status={sync}/>}
       </div>
       <div className="record-tools">
        {mode==='write'&&<>
         <IconButton label={'되돌리기 ('+mod+'Z)'} disabled={!canUndo} onClick={()=>stepHistory(-1)}><Undo2 size={16}/></IconButton>
         <IconButton label={'다시 실행 ('+(mod==='⌘'?'⇧⌘Z':'Ctrl+Y')+')'} disabled={!canRedo} onClick={()=>stepHistory(1)}><Redo2 size={16}/></IconButton></>}
        {mode==='read'&&<IconButton label="스냅샷 정보" onClick={()=>setModal('snapshot-details')}><Info size={16}/></IconButton>}
        <IconButton label="본문 복사" onClick={copyBody}><Copy size={16}/></IconButton>
        {!essayTemplate&&<IconButton className="submission-star" label={isCurrentSubmission?'현재 제출본':'제출본 지정'}
         disabled={!shown.text.trim()||recordSaving} aria-disabled={isCurrentSubmission||undefined}
         data-designated={isCurrentSubmission} onClick={()=>designateShown()}>
         <Star size={17} fill={isCurrentSubmission?'currentColor':'none'}/>
        </IconButton>}
        {shown.kind==='snapshot'&&<IconButton label={deletable?'스냅샷 삭제':'스냅샷 삭제 · 뒤에 이어진 기록이나 분기를 먼저 삭제하세요'} disabled={!deletable} onClick={()=>setModal('delete-snapshot')}><Trash2 size={15}/></IconButton>}
       </div>
      </div>}
     </div>}
     {!adding&&<>{draftSync.recovery?<div className="notice draft-sync-notice" role="alert">
      <details><summary>저장 안 된 글이 있어요.</summary><p>{draftSync.recovery.body||'빈 글'}</p></details>
      <div className="draft-sync-actions">
       <button type="button" className="button" onClick={draftSync.discardRecovery}>버리기</button>
       <button type="button" className="button primary" onClick={()=>{
        const id=draftSync.recover();if(id)openRecord(id,'draft:'+id);
       }}>복구</button>
      </div>
     </div>:inlineSync&&<DraftSyncNotice status={sync}/>}{error&&<Notice type="error">{error}</Notice>}
     {aiReference?<AIReview key={aiReference.message.id} message={aiReference.message} draftText={aiReference.draftText} limit={limit} canSnapshot={canSnapshotDraft}
      onApply={applyReview} applying={recordSaving} onCancel={()=>guard(()=>setAiReference(null))} onDirtyChange={setReviewDirty}/>:<>
     {comparing&&<div className="comparison-toolbar">
      <div className="comparison-records">
       <div>
        <span className="comparison-record-label">비교 대상</span>
        <div className="record-heading"><RecordSelect question={q} value={otherKey} onChange={changeReference} label="비교 대상" exclude={basisKey}/>
         <small>{source.text.length.toLocaleString()}자</small><IconButton label="참고 본문 복사" onClick={copyBody}><Copy size={14}/></IconButton></div>
        {copied&&<small className="copy-notice" role="status">복사했어요</small>}
       </div>
       <div>
        <span className="comparison-record-label">비교 기준</span>
        <div className="record-heading comparison-basis"><strong>{activeBranch.name} · {right.kind==='snapshot'?right.title:'작성 중'}</strong><small>{count(right.text)}</small></div>
       </div>
      </div>
      <div className="comparison-controls">
       {sideBySide&&editingDraft?<p className="comparison-hint">달라진 문장을 누르면 작성 중인 글에 반영되고, 다시 누르면 취소돼요.</p>:
        !editingComparison&&comparisonNote?<p className="comparison-hint" role="status">{comparisonNote}</p>:
        <div className="comparison-legend">{editingComparison?<span>편집 중</span>:<><del>삭제</del><ins>추가</ins><span>본문을 눌러 수정</span></>}</div>}
       <div className="comparison-actions">
        {editingComparison&&<button type="button" className="text-button" onClick={()=>setCompareView('changes')}>변경 내용 보기</button>}
        {!sideBySide&&<button type="button" className="text-button" onClick={()=>setCompareView('side-by-side')}>나란히 보기</button>}
       </div>
      </div>
     </div>}
     {showPlan&&<Suspense fallback={null}><PlannedExperiences row={planRow} contextQuery={contextQuery}
      onOpen={openPlanner} onDraft={makeDraft} busy={chatBusy||experiencePlan.busy} drafting={drafting} failure={draftFailure} onRetry={retryDraft}/></Suspense>}
     {!comparing&&sources.length>0&&<div className="option-sources"><span>참고한 버전</span>{sources.map((item,i)=><button key={i} onClick={()=>setSourcePreview(item)}>{item.optionName} · {sourceName(item)}</button>)}</div>}
     {comparing&&!sideBySide?(editingComparison?<Suspense fallback={comparisonPreview}>
      <section className="inline-comparison" aria-label="변경 내용 편집">
       <InlineDiffEditor before={source.text} text={comparisonInput.text} label={comparisonInput.label} onChange={editComparisonText} startAt={compareCaret} recordKey={basisKey}/>
      </section>
     </Suspense>:comparisonPreview):
     <div className={'body-columns '+(sideBySide?'comparing':'')}>
      <section className="body-column">
       {!comparing&&copied&&<small className="copy-notice" role="status">복사했어요</small>}
       {sideBySide?(editingDraft?<>
        <div className="compare-tabs"><div role="tablist" aria-label="참고본 보기">{[['all','전체'],['part','부분']].map(([key,name])=><button key={key} type="button" role="tab" aria-selected={compareTab===key} onClick={()=>setCompareTab(key)}>{name}</button>)}</div><button type="button" className="text-button" disabled={!liveChanges.length} onClick={applyAll}>{allApplied?'일괄 취소':'일괄 반영'}</button></div>
        {compareTab==='all'?<div className="document-body version-text left">{source.text}</div>:<ChangeCards state={comparison} onToggle={toggleSentence}/>}
       </>:<div className="document-body version-text left">{source.text}</div>):mode==='write'&&showStarter?<Suspense fallback={null}><DraftStarter open={draftDialog} setOpen={setDraftDialog} importing={importing} onImport={()=>setImporting(true)} contextQuery={contextQuery} application={a} question={q} busy={chatBusy} drafting={drafting}
        failure={draftFailure} onRetry={retryDraft} onDraft={makeDraft} onWrite={()=>setManualWriting(true)}/></Suspense>:<>
        {/* 스냅샷을 고치면 작성 중 본문으로 넘어간다. 같은 입력 칸을 그대로 써야 초점과 커서가 유지된다. */}
        <textarea ref={bodyInput} className="body-editor" aria-label="자소서 본문" value={mode==='write'?work.text:record.text} spellCheck={false}
         onChange={e=>mode==='write'?writeDraft(e.target.value):editRecord(e.target.value)} onKeyDown={mode==='write'?e=>historyKeys.current(e):undefined}
         placeholder={mode==='write'?'본문을 작성하세요.':undefined}/></>}
      </section>
      {sideBySide&&<section className="body-column"><MergeDraft {...comparisonInput} className="compare-draft" highlights={draftHighlights(draftMarks,applied)} flash={applied}/></section>}

     </div>}</>}</>}
    </div>
    <footer className="writing-foot">{identity}</footer>
   </main>
   {rightOpen&&<PanelResizer side="right" value={rw} min={MIN_CHAT_WIDTH} max={maxChat} controls="chat-panel" onChange={v=>onPreferences({...preferences,rightWidth:v})}/>}
   <aside className="chat-panel" id="chat-panel">
    <div className="panel-toolbar"><IconButton label={rightOpen?'AI 채팅 접기':'AI 채팅 펼치기'}
     onClick={()=>setRightOpen(!rightOpen)}><PanelGlyph kind={rightOpen?'right':'left'}/></IconButton>
     {rightOpen&&(essayTemplate?<strong>AI 채팅</strong>:<div className="panel-tabs" role="tablist" aria-label="오른쪽 패널">
      {[['chat','AI 채팅'],['insight','인사이트']].map(([tab,label])=><button type="button" role="tab" key={tab} id={'panel-tab-'+tab} aria-selected={(tab==='insight')===insightTab}
       aria-controls={tab==='chat'?'chat-tab-panel':'insight-tab-panel'} disabled={adding&&tab==='insight'} onClick={()=>{setRightTab(tab);if(activePanel==='chat'||activePanel==='insight')setCompactView(tab)}}>{label}</button>)}
     </div>)}
     {rightOpen&&!insightTab&&<><small>Q{adding?a.questions.length+1:qi+1}</small>{!adding&&<ClearChatButton clear={chat.clear} disabled={chatBusy||!chat.query.data?.length}/>}</>}
    </div>
    <div className="editor-chat-content" id="chat-tab-panel" role="tabpanel" aria-labelledby="panel-tab-chat" hidden={!rightOpen||adding||insightTab}>{chatPanel}</div>
    {!essayTemplate&&!adding&&<div id="insight-tab-panel" role="tabpanel" aria-labelledby="panel-tab-insight" className="editor-insight-content" hidden={!rightOpen||!insightTab}>
     <PostingInsight applicationId={a.id} active={rightOpen&&insightTab} preferMine={openInsight} onOpenSettings={()=>onOpenSettings('guide')}/>
    </div>}
    {rightOpen&&adding&&<p className="chat-empty muted">문항을 추가하면 대화를 시작할 수 있어요.</p>}
   </aside>
  </div>
  {modal==='submission'&&<SubmissionDocuments application={a} currentQuestion={q}
   initialKey={mode==='write'?'draft:'+activeId:comparing?basisKey:recordKey(record)}
   onClose={()=>setModal('')}/>}
  {planner&&!importing&&<ExperiencePlanner {...planner} application={a} api={experiencePlan.api} query={planQuery} contextQuery={contextQuery}
   onImport={()=>setImporting(true)} onSave={experiencePlan.save} saving={experiencePlan.saving} onClose={closePlanner}/>}
  {importing&&<Suspense fallback={null}><ContextImport existing={contextQuery.data??[]} importItems={importItems}
   onClose={()=>setImporting(false)} onSaved={()=>setImporting(false)}/></Suspense>}
  {draftDialog&&!showStarter&&<Suspense fallback={null}><ExperienceDraftDialog row={planRow} importing={importing} onImport={()=>setImporting(true)} contextQuery={contextQuery} application={a} question={q}
   busy={chatBusy} drafting={drafting} failure={draftFailure} onRetry={retryDraft} onDraft={makeDraft} onClose={()=>setDraftDialog(false)}/></Suspense>}
  {pendingLeave&&<Modal title="검토 중인 내용을 버릴까요?" onClose={()=>setPendingLeave(null)}>
   <p>본문에 적용하지 않은 선택과 직접 고친 내용이 사라져요.</p>
   <div className="form-actions">
    <button type="button" className="button" onClick={()=>setPendingLeave(null)}>계속 검토</button>
    <button type="button" className="button primary" onClick={()=>{const {run}=pendingLeave;setPendingLeave(null);setReviewDirty(false);setAiReference(null);run();}}>버리고 이동</button>
   </div>
  </Modal>}
  {modal==='replace-submission'&&<Modal title="제출본 교체" onClose={closeForm}>
   {replacement.conflict?<><SubmissionConflict latest={replacement.conflict.submission}/>
    <p>선택한 본문</p><p className="essay-submission-preview">{replacement.record.text}</p>
   </>:<p>이 문항의 현재 제출본을 지금 보고 있는 본문으로 교체할까요?</p>}
   {formError&&<Notice type="error">{formError}</Notice>}
   <div className="form-actions">
    <button type="button" className="button" disabled={recordSaving} onClick={closeForm}>취소</button>
    <button type="button" className="button primary" disabled={recordSaving} onClick={()=>designateShown(replacement)}>{recordSaving?'저장 중…':replacement.expectedUpdatedAt==='none'?'제출본 지정':'제출본 교체'}</button>
   </div>
  </Modal>}
  {modal==='snapshot-details'&&<Modal title="스냅샷 정보" onClose={()=>setModal('')}>
   <dl className="snapshot-details">
    <dt>버전</dt><dd>{q.branches.find(b=>b.id===record.branchId)?.name}</dd>
    <dt>이름</dt><dd>{record.title}</dd>
    {record.description&&<><dt>설명</dt><dd>{record.description}</dd></>}
   </dl>
  </Modal>}
  {modal==='snapshot'&&<Modal title="스냅샷" onClose={closeForm}><p className="snapshot-context">{activeBranch.name} · 작성 중인 글 {work.text.length.toLocaleString()}자</p><RecordForm title="스냅샷 이름" submitLabel="스냅샷 만들기" error={formError}
   defaultName={snapshotInput?.branchId===activeId?snapshotInput.name:''} defaultDescription={snapshotInput?.branchId===activeId?snapshotInput.description:''} pending={recordSaving} onCancel={closeForm} onSubmit={addSnapshot}/></Modal>}
  {modal==='option'&&<Modal title="새 버전" onClose={closeForm}><RecordForm title="예: 데이터 정합성 경험" error={formError} pending={recordSaving} onCancel={closeForm} onSubmit={addOption}/></Modal>}
  {modal==='rename-option'&&renaming&&<Modal title="버전 수정" onClose={closeForm}><RecordForm title="버전 이름" defaultName={renaming.name} defaultDescription={renaming.description} submitLabel="수정" error={formError} pending={recordSaving} onCancel={closeForm} onSubmit={renameOption}/><button className="text-button option-delete" disabled={q.branches.length===1||recordSaving} onClick={()=>{setDeletingBranch(renaming.id);setModal('delete-branch')}}>버전 삭제</button></Modal>}

  {sourcePreview&&<Modal title={sourcePreview.optionName+' · '+sourceName(sourcePreview)} onClose={()=>setSourcePreview(null)}><small className="muted">조합할 때 참고한 본문</small><p className="document-body source-preview">{sourcePreview.text}</p></Modal>}

  {modal==='conflict'&&<Modal title="작성 중인 글이 있어요" onClose={()=>{if(!recordRequest.current)setModal('')}}><p>작성 중인 글을 이어 쓰거나, 방금 수정한 내용을 새 버전으로 남길 수 있어요.</p>{error&&<Notice type="error">{error}</Notice>}
<div className="form-actions"><button className="button" disabled={recordSaving} onClick={()=>{setModal('');setError('');chooseBranch(record.branchId)}}>작성 중인 글 열기</button><button className="button primary" disabled={recordSaving} onClick={()=>editRecord(pending,true)}>{recordSaving?'저장 중…':'새 버전으로 이어 쓰기'}</button></div></Modal>}
  {confirmingComparisonSnapshot&&<Modal
   title={activeBranch.draft.dirty?'작성 중인 글이 있어요':'스냅샷에서 이어 쓰기'}
   onClose={dismissComparisonSnapshot}>
   <p>{activeBranch.draft.dirty?'작성 중인 글을 이어 쓰거나, 방금 수정한 내용을 새 버전으로 남길 수 있어요.':
    '수정한 글을 새 버전에서 이어 쓸 수 있어요.'}</p>
   {error&&<Notice type="error">{error}</Notice>}
   <div className="form-actions">
    {activeBranch.draft.dirty?<button type="button" className="button" disabled={recordSaving} onClick={()=>openComparisonDraft(right.branchId)}>작성 중인 글 열기</button>:
     <button type="button" className="button" disabled={recordSaving} onClick={dismissComparisonSnapshot}>취소</button>}
    <button type="button" className="button primary" disabled={recordSaving} onClick={continueComparisonSnapshot}>
     {recordSaving?'저장 중…':'새 버전으로 이어 쓰기'}
    </button>
   </div>
  </Modal>}
  {modal==='delete-snapshot'&&<Modal title="스냅샷 삭제" onClose={()=>{if(!recordRequest.current)setModal('')}}><p>{shown.title}</p><Notice>이 스냅샷을 삭제합니다. 작성 중인 글은 남으며 삭제한 스냅샷은 복구할 수 없습니다.</Notice><div className="form-actions"><button className="button" disabled={recordSaving} onClick={()=>setModal('')}>취소</button><button className="button danger" disabled={recordSaving} onClick={removeSnapshot}>{recordSaving?'삭제 중…':'스냅샷 삭제'}</button></div></Modal>}
  {modal==='delete-branch'&&branchToDelete&&<Modal title="버전 삭제" onClose={()=>{if(!recordRequest.current)setModal('rename-option')}}><p><strong>{branchToDelete.name}</strong> 버전의 스냅샷 {branchToDelete.snapshotIds.length}개와 {branchToDelete.draft.closed?'보관된 마지막 본문':'작성 중인 글'}을 삭제합니다.</p><Notice>복구할 수 없습니다. 다른 버전의 본문과 제출본은 유지됩니다. 합칠 때 보관한 참고 본문도 남습니다.</Notice><div className="form-actions"><button className="button" disabled={recordSaving} onClick={()=>setModal('rename-option')}>취소</button><button className="button danger" disabled={recordSaving} onClick={removeBranch}>{recordSaving?'삭제 중…':'버전 삭제'}</button></div></Modal>}
 </div>;
}
