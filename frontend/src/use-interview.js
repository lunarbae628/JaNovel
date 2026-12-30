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
    function sendPending() {
      timers.current.forEach((_,key)=>save(key,{keepalive:true}).catch(()=>{}));
    }
    function hidden() {
      if(document.visibilityState==='hidden')sendPending();
    }
    function warn(event) {
      if(!sessions.unsaved())return;
      sendPending();
      event.preventDefault();
      event.returnValue=true;
    }
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',sendPending);
    window.addEventListener('beforeunload',warn);
    return ()=>{
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',sendPending);
      window.removeEventListener('beforeunload',warn);
    };
  },[sessions,unsaved]);
  useEffect(()=>()=>{
    active.current=false;
    timers.current.forEach(clearTimeout);
    sessions.dispose();
  },[sessions]);
  function cancelTimer(key) {
    clearTimeout(timers.current.get(key));
    timers.current.delete(key);
  }
  async function save(key,options) {
    cancelTimer(key);
    const current=sessions.get(key);
    if(!current)throw new Error('면접 준비를 불러온 뒤 다시 시도해 주세요.');
    saving.current.add(key); render(value=>value+1);
    try {await current.flush(options); errors.current.delete(key);}
    catch(cause){errors.current.set(key,cause);throw cause;}
    finally {saving.current.delete(key);if(active.current)render(value=>value+1);}
  }
  return {
    query, reloadCount, error:errors.current.get(id), saving:saving.current.has(id), editor, value:editor?.value(),
    change(action) {
      if(!editor)return;
      editor.change(action);
      cancelTimer(id);
      timers.current.set(id,setTimeout(()=>save(id).catch(()=>{}),700));
    },
    flush:options=>save(id,options),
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
    useServer(view) {
      cancelTimer(id);
      editor.reset(view);
      errors.current.delete(id);
      setReloadCount(value=>value+1);
    },
  };
}
