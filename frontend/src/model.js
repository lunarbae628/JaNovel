const previousColors=['#2563EB','#D97706','#7C3AED','#0D9488','#DB2777','#6A7F16','#0891B2','#9A3412'];
export const colors=['#274690','#39816F','#A4753E','#8869A4','#63758C','#657D55','#4B7E97','#9B5E77'];
export function branchColor(b){if(b.id?.startsWith('server-version-'))return b.color;if(!previousColors.includes(b.color)&&!colors.includes(b.color))return b.color;return colors[b.order]||`hsl(${Math.round(b.order*137.508)%360} 30% 44%)`;}

export const uid=(prefix='id')=>prefix+'-'+crypto.randomUUID();
export const editQuestionsPath = id => '/application/' + id + '?edit=questions';
// 지원 건을 열면 마지막으로 쓰던 문항으로 간다. 그 문항이 지워졌거나 기록이 없으면 첫 문항이다.
// 문항 안에서는 그 문항의 현재 버전(activeBranchId)으로 열린다.
export function writingPath(application) {
 const question = application.questions.find(q => q.id === application.lastQuestionId) || application.questions[0];
 return question ? '/write/' + application.id + '/' + question.id : editQuestionsPath(application.id);
}
const now=()=>new Date().toISOString();
const clone=value=>structuredClone(value);
const fail=message=>{throw new Error(message)};
const branch=(q,id)=>q.branches.find(b=>b.id===id)||fail('BRANCH_NOT_FOUND');
const commit=(q,id)=>q.snapshots.find(s=>s.id===id)||fail('SNAPSHOT_NOT_FOUND');
export const recordKey=r=>r.kind+':'+r.id;
// 화면에 보일 기록 이름. 스냅샷은 v번호 대신 스냅샷 이름을, 초안은 '마지막 본문'·'작성 중'을 쓴다.
export const recordName=r=>r.kind==='snapshot'?r.title:r.label;
// 제출본 출처 이름. 예전에 저장한 이름은 `v3 · 스냅샷 3`처럼 v번호가 앞에 있어 보여 줄 때 떼어 낸다.
export const answerLabel=label=>String(label||'').replace(/^v\d+ · /,'');
export function parseKey(key){if(typeof key==='object')return key;const cut=key.indexOf(':');return cut<0?{kind:'snapshot',id:key}:{kind:key.slice(0,cut),id:key.slice(cut+1)};}
export function resolveRecord(q,key){const r=parseKey(key);if(r.kind==='draft'){const b=branch(q,r.id);return {...b.draft,id:b.id,kind:'draft',branchId:b.id,label:b.draft.closed||!b.draft.dirty?'마지막 본문':'작성 중',title:b.name,parentIds:b.draft.baseIds};}const s=commit(q,r.id);return {...s,kind:'snapshot'};}
export const normalizeQuestionLimit=limit=>limit==null||limit===''?null:Number(limit);
export function createQuestion(prompt='새 문항',limit=null){const id=uid('branch');return{id:uid('question'),prompt,limit:normalizeQuestionLimit(limit),snapshots:[],branches:[{id,name:'기본',color:colors[0],order:0,createdAt:now(),snapshotIds:[],fromIds:[],draft:{text:'',baseIds:[],dirty:false,closed:true,updatedAt:now()}}],messages:[]};}
export function updateDraft(question,branchId,text){
 const q=clone(question),b=branch(q,branchId),base=b.draft.baseIds.length===1?q.snapshots.find(s=>s.id===b.draft.baseIds[0]):null;
 const dirty=text!==(base?.text||'')||(b.snapshotIds.length>0&&b.snapshotIds.at(-1)!==base?.id);
 b.draft={...b.draft,text,closed:!dirty,dirty,updatedAt:now()};
 if(!dirty&&b.autoFromId&&!b.snapshotIds.length){const origin=commit(q,b.autoFromId);q.branches=q.branches.filter(n=>n.id!==b.id);if(q.activeBranchId===b.id)q.activeBranchId=origin.branchId;}
 return q;
}
export function snapshot(question,branchId,title='',description=''){const q=clone(question),b=branch(q,branchId);if(!b.draft.text.trim())fail('EMPTY_TEXT');if(b.snapshotIds.length&&!b.draft.dirty&&b.draft.baseIds.length===1)fail('NO_CHANGES');const order=Math.max(-1,...q.snapshots.map(s=>s.order))+1;const s={id:uid('snapshot'),branchId,label:'v'+(order+1),title:title.trim()||'스냅샷 '+(order+1),description:description.trim(),text:b.draft.text,parentIds:[...new Set(b.draft.baseIds)],createdAt:now(),order};q.snapshots.push(s);b.snapshotIds.push(s.id);b.draft={text:s.text,baseIds:[s.id],dirty:false,closed:true,updatedAt:now()};delete b.autoFromId;return q;}
// 사용자가 입력한 버전 이름은 바꾸지 않는다. 같은 문항의 다른 버전과 같으면 거절해 입력 창에서 알린다. 서버도 같은 규칙이다.
export function requireFreeName(q,name,exceptId=null){const title=name.trim();if(q.branches.some(b=>b.id!==exceptId&&b.name===title))fail('DUPLICATE_VERSION_NAME');return title;}
// 이름을 비워 프로그램이 정하는 기본 이름은 겹치면 ' 2', ' 3'을 붙인다.
// 이모지처럼 두 단위로 된 글자를 반으로 자르지 않고 UTF-16 길이 max 안으로 줄인다. 서버는 이름 길이를 이 단위로 센다.
function clip(text,max){let out='';for(const ch of text){if(out.length+ch.length>max)break;out+=ch;}return out;}
export function uniqueBranchName(q,name,taken=[]){const base=clip(name.trim()||'새 분기',90);let title=base,n=2;while(q.branches.some(b=>b.name===title)||taken.includes(title))title=base+' '+n++;return title;}
export function branchFrom(question,snapshotId,name='',description=''){const q=clone(question),s=commit(q,snapshotId),order=Math.max(-1,...q.branches.map(b=>b.order))+1;q.branches.push({id:uid('branch'),name:uniqueBranchName(q,name||s.title+'에서 시작'),description,color:colors[order%colors.length],order,createdAt:now(),snapshotIds:[],fromIds:[s.id],draft:{text:s.text,baseIds:[s.id],dirty:false,closed:true,updatedAt:now()}});return q;}
export function editSnapshot(question,snapshotId,text,{forceBranch=false}={}){const source=commit(question,snapshotId);if(source.text===text)return{question,branchId:source.branchId,changed:false};const b=branch(question,source.branchId),latest=b.snapshotIds.at(-1)===snapshotId;if(latest&&!forceBranch){if(b.draft.dirty&&b.draft.text!==text)fail('DRAFT_CONFLICT');return{question:updateDraft(question,b.id,text),branchId:b.id,changed:true};}let q=branchFrom(question,snapshotId);const created=q.branches.at(-1);created.autoFromId=source.id;q=updateDraft(q,created.id,text);return{question:q,branchId:created.id,changed:true};}
function capture(question,key){const r=parseKey(key);if(r.kind==='snapshot')return{question,id:commit(question,r.id).id};const b=branch(question,r.id);if(!b.draft.dirty&&b.draft.baseIds.length===1&&b.snapshotIds.at(-1)===b.draft.baseIds[0])return{question,id:b.draft.baseIds[0]};const q=snapshot(question,b.id,'병합 전 초안');return{question:q,id:q.snapshots.at(-1).id};}
export function mergeDraft(question,{leftId,rightId,text,name='병합안',description='',mode='new',branchId,overwrite=false}){if(!text.trim())fail('EMPTY_TEXT');let q=clone(question);if(mode==='existing'){const b=branch(q,branchId);if(b.draft.dirty&&!overwrite)fail('DRAFT_CONFLICT');}const a=capture(q,leftId);q=a.question;const b=capture(q,rightId);q=b.question;const fromId=resolveRecord(q,rightId).branchId;if(mode!=='existing'||fromId!==branchId){const from=branch(q,fromId);if(from.draft.dirty&&from.draft.text.trim())q=snapshot(q,fromId,'병합 후 원본 초안');branch(q,fromId).draft.closed=true;}const parents=[...new Set([a.id,b.id])];let target;if(mode==='existing')target=branch(q,branchId);else{const order=Math.max(-1,...q.branches.map(b=>b.order))+1;target={id:uid('branch'),name:uniqueBranchName(q,name),description,order,color:colors[order%colors.length],createdAt:now(),snapshotIds:[],fromIds:parents,draft:{}};q.branches.push(target);}target.draft={text,baseIds:parents,dirty:true,updatedAt:now()};q.activeBranchId=target.id;q=snapshot(q,target.id,name,description);return{question:q,branchId:target.id,snapshotId:q.snapshots.at(-1).id};}
export function designatedSubmissionAnswers(application) {
 return application.questions.flatMap((question, index) => {
  const answer = question.submissionHistory?.at(-1);
  return answer ? [{...answer, number: index + 1}] : [];
 });
}
export function applicationSubmissionsPath(applicationId) {
 return '/application/' + applicationId + '?submissions=open';
}

export function submissionsOpen(query) {
 return query.get('submissions') === 'open';
}

export function graphRecords(q){const rows=q.snapshots.map(s=>({...s,kind:'snapshot',key:'snapshot:'+s.id}));for(const b of q.branches)rows.push({...b.draft,id:b.id,key:'draft:'+b.id,kind:'draft',branchId:b.id,label:b.draft.closed||!b.draft.dirty?'마지막 본문':'작성 중',title:b.name,parentIds:b.draft.baseIds,createdAt:b.draft.updatedAt,order:1e6+b.order});const byId=new Map(rows.filter(n=>n.kind==='snapshot').map(n=>[n.id,n]));for(const r of rows)for(const p of r.parentIds)if(!byId.has(p))fail('INVALID_GRAPH');const done=new Set(),out=[];while(out.length<rows.length){const ready=rows.filter(n=>!done.has(n.key)&&n.parentIds.every(id=>done.has('snapshot:'+id))).sort((a,b)=>a.order-b.order);if(!ready.length)fail('INVALID_GRAPH');for(const r of ready){out.push(r);done.add(r.key);}}return out;}
export function postingSections(application){
 if(application.sections!==undefined)return application.sections;
 return [
  {id:'legacy-duties',title:'주요 업무',body:application.duties||''},
  {id:'legacy-requirements',title:'지원 요건',body:application.requirements||''},
 ].filter(section=>section.body.trim());
}

const postingHeadings = [
 [/^(주요업무|담당업무|업무내용|직무내용)$/, '주요 업무'],
 [/^(자격요건|지원요건|지원자격|필수요건)$/, '지원 요건'],
 [/^우대(사항|요건)$/, '우대 사항'],
 [/^복리후생$/, '복리후생'],
 [/^근무(조건|형태|장소|지역)$/, null],
 [/^(지원방법|접수기간|제출서류)$/, null],
];

export function importPostingText(text){
 const result={company:'',role:'',duties:'',requirements:'',deadline:'',stages:[],questions:[],sections:[]};
 let group='',section=null,question=null;

 for(const raw of text.split('\n')){
  const line=raw.trim();
  if(!line)continue;

  const heading=line.match(/^#{1,6}\s+(.+)$/)?.[1]||line.match(/^\[([^\]]+)\]$/)?.[1];
  const divider=(heading||line).search(/[:：]/);
  const title=divider<0?(heading||line):(heading||line).slice(0,divider).trim();
  const body=divider<0?'':(heading||line).slice(divider+1).trim();
  const key=title.replace(/\s/g,'');

  if(divider>=0&&/^(회사명|기업명|회사|직무|모집직무)$/.test(key)){
   result[/^(회사명|기업명|회사)$/.test(key)?'company':'role']=body;
   continue;
  }
  const deadlineHeading=/^(지원마감일?|마감일?|접수마감일?|접수기간)$/.test(key);
  if(deadlineHeading||group==='deadline'||(group==='section'&&section.title.replace(/\s/g,'')==='접수기간')){
   const date=[...(deadlineHeading?body:line).matchAll(/(20\d{2})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})/g)].at(-1);
   if(date){
    const [,year,month,day]=date;
    const iso=[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
    const parsed=new Date(iso);
    if(!Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===iso)result.deadline=iso;
   }
   if(deadlineHeading&&key!=='접수기간'){group=body?'':'deadline';section=null;continue;}
  }

  if(/^(자기소개서|자소서문항|자기소개서문항|채용절차|전형절차)$/.test(key)){
   group=/절차$/.test(key)?'stages':'questions';
   question=null;
   section=null;
   if(group==='stages'&&body)result.stages.push(...body.split(/\s*(?:→|>|›)\s*/).filter(Boolean));
   continue;
  }

  const standard=postingHeadings.find(([pattern])=>pattern.test(key));
  if(title&&title.length<=100&&(standard||heading||(divider>=0&&!body))){
   section={title:standard?.[1]||title,body};
   result.sections.push(section);
   group='section';
   continue;
  }

  if(group==='section'){
   section.body+=(section.body?'\n':'')+line;
  }else if(group==='stages'){
   result.stages.push(...line.split(/\s*(?:→|>|›)\s*/).filter(Boolean));
  }else if(group==='questions'){
   const prefix=line.match(/^(?:Q?\d+[.)\s]+|문항\s*\d+[.)\s]*)/i);
   if(prefix){
    const limit=Number(line.match(/([\d,]+)\s*자/)?.[1]?.replaceAll(',',''));
    question={prompt:line.slice(prefix[0].length).replace(/\s*\([^)]*\d[\d,]*\s*자[^)]*\)/,'').trim(),
     limit:limit>0&&limit<=100000?limit:null};
    result.questions.push(question);
   }else if(question){
    question.prompt+=' '+line;
   }
  }
 }

 result.sections=result.sections.filter(item=>item.body);
 result.duties=result.sections.filter(item=>item.title==='주요 업무').map(item=>item.body).join('\n');
 result.requirements=result.sections.filter(item=>item.title==='지원 요건').map(item=>item.body).join('\n');
 return result;
}
export function safeUrl(value){try{const u=new URL(value);return['http:','https:'].includes(u.protocol)?u.href:''}catch{return ''}}
export function errorMessage(error){return({DUPLICATE_VERSION_NAME:'같은 이름의 버전이 있어요. 다른 이름을 입력해 주세요.',SNAPSHOT_IN_USE:'이 기록 뒤에 이어진 기록이나 분기가 있어요. 끝 기록부터 삭제해 주세요.',LAST_BRANCH:'마지막 버전은 삭제할 수 없어요.',DRAFT_CONFLICT:'이미 작성 중인 글이 있어요.',EMPTY_TEXT:'본문을 입력해 주세요.',NO_CHANGES:'이전 스냅샷과 달라진 내용이 없어요.',SELECTION_REQUIRED:'문항별 버전을 선택해 주세요.',INVALID_BACKUP:'지원하는 백업 형식이 아니거나 기록 연결이 손상됐어요.',INVALID_GRAPH:'기록 연결을 확인할 수 없어요.',BRANCH_NOT_FOUND:'분기를 찾을 수 없어요.',SNAPSHOT_NOT_FOUND:'기록을 찾을 수 없어요.'})[error.message]||'처리하지 못했어요. 입력한 내용을 확인해 주세요.';}
export function activateBranch(question,branchId){branch(question,branchId);return {...question,activeBranchId:branchId};}
export function visibleGraphRecords(question){return graphRecords(question).filter(r=>r.kind!=='draft'||(r.dirty&&!r.closed));}
export function defaultRecordKey(question,branchId){const b=branch(question,branchId);if((b.draft.dirty&&!b.draft.closed)||!b.snapshotIds.length)return 'draft:'+b.id;const id=b.snapshotIds.at(-1)||b.draft.baseIds[0];return id?'snapshot:'+id:'draft:'+b.id;}
