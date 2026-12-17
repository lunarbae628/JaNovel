import React,{useEffect,useLayoutEffect,useRef} from 'react';
import {Annotation,EditorState,StateEffect,StateField,Transaction} from '@codemirror/state';
import {Decoration,EditorView,WidgetType,keymap} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,isolateHistory} from '@codemirror/commands';
import {comparisonAnnotations} from '../comparison.js';

class PreviousText extends WidgetType {
 constructor(text,kind,breakBefore){
  super();
  this.text=text;
  this.kind=kind;
  this.breakBefore=breakBefore;
 }
 eq(other){return this.text===other.text&&this.kind===other.kind&&this.breakBefore===other.breakBefore;}
 get lineBreaks(){return this.kind==='stacked'?this.text.split('\n').length+Number(this.breakBefore):0;}
 toDOM(view){
  const document=view.dom.ownerDocument;
  const node=document.createElement('span');
  node.className='diff-editor-previous '+this.kind;
  if(this.kind==='space'){
   node.textContent=this.text;
   return node;
  }
  const deleted=document.createElement('del');
  deleted.textContent=this.text;
  if(this.breakBefore)node.append(document.createElement('br'));
  node.append(deleted);
  if(this.kind==='stacked')node.append(document.createElement('br'));
  return node;
 }
}

const addedText=Decoration.mark({tagName:'ins',inclusive:true});
const setAnnotations=StateEffect.define();
const externalEdit=Annotation.define();
const annotationField=StateField.define({
 create:()=>Decoration.none,
 update(annotations,transaction){
  const effect=transaction.effects.find(item=>item.is(setAnnotations));
  return effect?effect.value:annotations.map(transaction.changes);
 },
 provide:field=>EditorView.decorations.from(field),
});

function decorations({before,showSpaces,split},after){
 const ranges=[];
 for(const {start,end,previous,kind,label} of comparisonAnnotations(before,after,{showSpaces})){
  // 나란히에서는 원문이 옆에 있으므로 대체 표현이 없는 삭제만 오른쪽에 남긴다.
  if(label||(previous&&(!split||start===end))){
   const breakBefore=kind==='stacked'&&start>0&&after[start-1]!=='\n';
   ranges.push(Decoration.widget({widget:new PreviousText(label??previous,kind,breakBefore),side:-1}).range(start));
  }
  if(start<end)ranges.push(addedText.range(start,end));
 }
 return Decoration.set(ranges,true);
}

const normalize=text=>text.replace(/\r\n?/g,'\n');

export default function InlineDiffEditor({before,text,label,startAt,activeView,scrollMargins,recordKey,onChange,showSpaces=false}){
 const host=useRef(null),editor=useRef(null),composing=useRef(false);
 const current=useRef(null);
 current.current={before:normalize(before),text:normalize(text),label,onChange,start:normalize(text.slice(0,startAt)).length,
  showSpaces,split:activeView==='split'};

 useLayoutEffect(()=>{
  const initial=current.current;
  let frame,lastReported=initial.text,reportedDuringComposition=false;
  const report=(view,inComposition=false)=>{
   const next=view.state.doc.toString();
   if(next===lastReported&&(!reportedDuringComposition||inComposition))return;
   lastReported=next;
   reportedDuringComposition=inComposition;
   current.current.onChange(next,inComposition);
  };
  const view=new EditorView({
   parent:host.current,
   state:EditorState.create({doc:initial.text,selection:{anchor:initial.start},extensions:[
    EditorView.lineWrapping,history(),keymap.of([...defaultKeymap,...historyKeymap]),
    scrollMargins?EditorView.scrollMargins.of(scrollMargins):[],
    EditorView.contentAttributes.of({role:'textbox','aria-multiline':'true','aria-label':initial.label,spellcheck:'false'}),
    annotationField.init(()=>decorations(initial,initial.text)),
    EditorView.updateListener.of(update=>{
     if(!update.docChanged)return;
     if(update.transactions.some(transaction=>transaction.annotation(externalEdit))){
      lastReported=update.state.doc.toString();reportedDuringComposition=false;
     }else report(update.view,composing.current);
    }),
    EditorView.domEventObservers({
     compositionstart(){cancelAnimationFrame(frame);composing.current=true;},
     compositionend(event,view){
      composing.current=false;
      // 조합 중에 멈췄던 비교는 확정 전후의 글이 같아도 다시 계산한다.
      frame=requestAnimationFrame(()=>{
       report(view);
       view.dispatch({effects:setAnnotations.of(decorations(current.current,view.state.doc.toString()))});
      });
     },
    }),
   ]}),
  });
  editor.current=view;
  if(activeView===undefined)view.focus();
  return ()=>{cancelAnimationFrame(frame);composing.current=false;view.destroy();editor.current=null;};
 },[]);

 useLayoutEffect(()=>{
  const view=editor.current,{text}=current.current;
  view.contentDOM.setAttribute('aria-label',label);
  const old=view.state.doc.toString();
  if(composing.current||old===text)return;
  const {anchor,head}=view.state.selection.main;
  // 편집 중 다른 제안을 고르면 그 구간만 교체해 앞서 직접 입력한 부분의 실행 취소를 보존한다.
  let from=0,to=old.length,end=text.length;
  while(from<to&&from<end&&old[from]===text[from])from++;
  while(to>from&&end>from&&old[to-1]===text[end-1]){to--;end--;}
  view.dispatch({changes:{from,to,insert:text.slice(from,end)},
   selection:{anchor:Math.min(anchor,text.length),head:Math.min(head,text.length)},
   effects:setAnnotations.of(decorations(current.current,text)),
   annotations:[externalEdit.of(true),Transaction.addToHistory.of(false)]});
 },[text,label]);

 useLayoutEffect(()=>{
  if(!activeView||composing.current)return;
  const view=editor.current;
  view.focus();
  view.dispatch({effects:setAnnotations.of(decorations(current.current,view.state.doc.toString())),scrollIntoView:true});
 },[activeView]);

 useLayoutEffect(()=>{
  editor.current.dispatch({annotations:isolateHistory.of('full')});
 },[recordKey]);

 useEffect(()=>{
  const timer=setTimeout(()=>{
   const view=editor.current;
   if(!composing.current)view.dispatch({effects:setAnnotations.of(decorations(current.current,view.state.doc.toString()))});
  },150);
  return ()=>clearTimeout(timer);
 },[before,text]);

 return <div ref={host} className="inline-diff-editor"/>;
}
