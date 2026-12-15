import {useEffect, useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {serverRequest} from './server-api.js';
import {createInterviewEditor, createInterviewSessions, interviewApi, interviewKey} from './interview-query.js';

export function useInterview(application, enabled) {
  const id=application?.id;
  const client=useQueryClient();
  const api=useMemo(()=>interviewApi(serverRequest()),[]);
  const query=useQuery({queryKey:interviewKey(id),queryFn:()=>api.get(id),enabled:enabled && id!=null});
  const [,render]=useState(0);
  const [reloadCount,setReloadCount]=useState(0);
  const sessions=useMemo(createInterviewSessions,[]);
  const timers=useRef(new Map()), errors=useRef(new Map()), saving=useRef(new Set()), active=useRef(true);
  const editor=enabled && query.data ? sessions.open(id,()=>createInterviewEditor(api,id,query.data,{
    onChange:()=>{if(active.current)render(value=>value+1);},
    onSaved:view=>{client.setQueryData(interviewKey(id),view);client.invalidateQueries({queryKey:['interviews']});},
  })) : null;
  useEffect(()=>{if(query.data)editor?.receive(query.data);},[query.data,editor]);
  const unsaved=sessions.unsaved();
  useEffect(()=>{
    if(!unsaved)return;
    function warn(event) {
      event.preventDefault();
      event.returnValue=true;
    }
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[unsaved]);
  useEffect(()=>()=>{
    active.current=false;
    timers.current.forEach(clearTimeout);
    sessions.dispose();
  },[sessions]);
  async function flush() {
    clearTimeout(timers.current.get(id));
    if(!editor)throw new Error('면접 준비를 불러온 뒤 다시 시도해 주세요.');
    saving.current.add(id); render(value=>value+1);
    try {await editor.flush(); errors.current.delete(id);}
    catch(cause){errors.current.set(id,cause);throw cause;}
    finally {saving.current.delete(id);if(active.current)render(value=>value+1);}
  }
  return {
    query, reloadCount, error:errors.current.get(id), saving:saving.current.has(id), editor, value:editor?.value(),
    change(action) {
      if(!editor)return;
      editor.change(action); clearTimeout(timers.current.get(id));
      timers.current.set(id,setTimeout(()=>flush().catch(()=>{}),700));
    },
    flush,
    discard(applicationId) {
      clearTimeout(timers.current.get(applicationId));
      timers.current.delete(applicationId);
      errors.current.delete(applicationId);
      saving.current.delete(applicationId);
      sessions.remove(applicationId);
      client.removeQueries({queryKey:interviewKey(applicationId),exact:true});
      if(active.current)render(value=>value+1);
    },
    recordingChanged(questionId,hasRecording) {
      editor?.recordingChanged(questionId,hasRecording);
      client.setQueryData(interviewKey(id),editor?.saved());
    },
    async reload() {
      clearTimeout(timers.current.get(id));
      const result=await query.refetch();
      if(!result.isError){editor?.reset(result.data);errors.current.delete(id);setReloadCount(value=>value+1);render(value=>value+1);}
    },
  };
}
