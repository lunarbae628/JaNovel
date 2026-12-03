import React, {useEffect, useRef, useState} from 'react';
import {Pause, Play} from 'lucide-react';
import {Modal, Notice} from './UI.jsx';
import {timecode} from '../interview.js';
import {deleteAttachment, getAttachment, putAttachment} from '../storage.js';
import {recordingErrorMessage, saveRecording} from '../recording-api.js';

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

// server가 없으면 녹음을 브라우저(IndexedDB)에 둔다. 있으면 서버에 올리고 서명 주소로 재생한다.
// 서버에 올리지 못한 녹음은 브라우저에 남겨 두었다가 다시 열 때 보이고 다시 시도한다.
export default function AnswerRecording({storageKey, server = null, onClose}) {
  const [saved, setSaved] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [url, setUrl] = useState('');
  const [length, setLength] = useState(null);
  const [kept, setKept] = useState(false);
  const recorder = useRef(null);
  const stream = useRef(null);
  const audio = useRef(null);
  const startTime = useRef(0);
  const active = useRef(false);
  const pending = useRef(null);
  const serverRef = useRef(server);
  serverRef.current = server;
  // 서명 주소는 재생 직전에 새로 받을 수 있다. 바꾼 주소는 audio에 바로 넣고 화면 상태에는 두지 않는다.
  // React가 src를 다시 쓰면 재생 중인 녹음을 처음부터 다시 불러오기 때문이다.
  const expiresAt = useRef(null);
  const serverMode = Boolean(server);

  async function loadServer() {
    const local = await getAttachment(storageKey).catch(() => null);
    if (!active.current) return;
    if (local) {
      pending.current = local;
      setKept(true);
      setSaved(local);
      setPhase('failed');
      return;
    }
    const link = await serverRef.current.api.link();
    if (!active.current) return;
    setSaved(link);
    setPhase('idle');
  }

  useEffect(() => {
    active.current = true;
    (serverRef.current ? loadServer() : getAttachment(storageKey).then(value => {
      if (!active.current) return;
      setSaved(value || null);
      setPhase('idle');
    })).catch(() => {
      if (!active.current) return;
      setError('저장된 녹음을 불러오지 못했어요.');
      setPhase('unavailable');
    });
    return () => {
      active.current = false;
      if (recorder.current?.state === 'recording') {
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      stopTracks(stream.current);
    };
  }, [storageKey]);

  useEffect(() => {
    setLength(null);
    if (!saved) {
      setUrl('');
      return;
    }
    if (!saved.blob) {
      setUrl(saved.url);
      expiresAt.current = saved.expiresAt;
      return;
    }
    const next = URL.createObjectURL(saved.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [saved]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - startTime.current) / 1000)), 200);
    return () => clearInterval(timer);
  }, [phase]);

  async function persist(value) {
    pending.current = value;
    setPhase('saving');
    setError('');
    try {
      if (serverMode) await saveRecording({server: serverRef.current, blob: value.blob, duration: value.duration, storageKey});
      else await putAttachment(storageKey, value);
      if (!active.current) return;
      pending.current = null;
      setKept(false);
      setSaved(value);
      setPosition(0);
      setPhase('idle');
    } catch (problem) {
      if (!active.current) return;
      setPhase('failed');
      if (!serverMode) {
        setError('녹음은 유지하고 있어요. 다시 시도해 주세요.');
        return;
      }
      // 올리지 못한 녹음을 들어 볼 수 있게 보인다.
      setKept(problem.kept);
      setSaved(value);
      setPosition(0);
      setError(recordingErrorMessage(problem));
    }
  }

  async function begin() {
    audio.current?.pause();
    setError('');
    setConfirmation('');
    setPhase('requesting');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw Error('unavailable');
      const input = await navigator.mediaDevices.getUserMedia({audio: true});
      if (!active.current) {
        stopTracks(input);
        return;
      }

      stream.current = input;
      const media = new MediaRecorder(input);
      recorder.current = media;
      const chunks = [];
      media.ondataavailable = event => {if (event.data.size) chunks.push(event.data);};
      media.onstop = () => {
        stopTracks(input);
        if (!active.current) return;
        const blob = new Blob(chunks, {type: media.mimeType});
        if (blob.size) {
          void persist({blob, duration: Math.max(1, Math.round((Date.now() - startTime.current) / 1000))});
        } else {
          setPhase('idle');
          setError('마이크에서 소리를 받지 못했어요.');
        }
      };
      media.onerror = () => {
        media.onstop = null;
        stopTracks(input);
        setPhase('idle');
        setError('녹음이 중단됐어요. 마이크를 확인해 주세요.');
      };
      startTime.current = Date.now();
      setElapsed(0);
      media.start();
      setPhase('recording');
    } catch (problem) {
      stopTracks(stream.current);
      if (!active.current) return;
      setPhase('idle');
      setError(problem.name === 'NotAllowedError' ? '브라우저에서 마이크 권한을 허용해 주세요.' :
        problem.name === 'NotFoundError' ? '연결된 마이크를 찾을 수 없어요.' : '마이크를 사용할 수 없어요.');
    }
  }

  function cancelCapture() {
    if (recorder.current?.state === 'recording') {
      recorder.current.onstop = null;
      recorder.current.stop();
    }
    stopTracks(stream.current);
    pending.current = null;
    onClose();
  }
  function close() {
    if (confirmation) setConfirmation('');
    else if (phase === 'recording' || (phase === 'failed' && !kept)) setConfirmation('cancel');
    else if (phase !== 'saving') onClose();
  }
  async function remove() {
    setPhase('saving');
    setConfirmation('');
    try {
      if (serverMode) await serverRef.current.api.remove();
      else await deleteAttachment(storageKey);
      if (!active.current) return;
      setSaved(null);
      setPosition(0);
    } catch {
      if (!active.current) return;
      setError('녹음을 삭제하지 못했어요. 다시 시도해 주세요.');
    } finally {
      if (active.current) setPhase('idle');
    }
  }
  // 브라우저에 남겨 둔, 서버에 올리지 못한 녹음을 버리고 서버에 있는 녹음으로 돌아간다.
  async function discard() {
    setConfirmation('');
    setPhase('loading');
    setError('');
    try {
      await deleteAttachment(storageKey);
    } catch {
      if (!active.current) return;
      setError('녹음을 삭제하지 못했어요. 다시 시도해 주세요.');
      setPhase('failed');
      return;
    }
    pending.current = null;
    setKept(false);
    setSaved(null);
    setPosition(0);
    try {
      await loadServer();
    } catch {
      if (!active.current) return;
      setError('저장된 녹음을 불러오지 못했어요.');
      setPhase('unavailable');
    }
  }
  async function toggle() {
    const element = audio.current;
    try {
      if (!element.paused) {
        element.pause();
        return;
      }
      if (!saved.blob && Date.parse(expiresAt.current) <= Date.now() + 5_000) {
        const fresh = await serverRef.current.api.link();
        if (!active.current) return;
        if (!fresh) {
          setSaved(null);
          throw new Error('RECORDING_NOT_FOUND');
        }
        const at = element.currentTime;
        element.src = fresh.url;
        element.currentTime = at;
        expiresAt.current = fresh.expiresAt;
      }
      await element.play();
    } catch {
      if (active.current) setError('녹음을 재생하지 못했어요.');
    }
  }
  const confirmTitles = {replace: '다시 녹음할까요?', delete: '녹음을 삭제할까요?', discard: '녹음을 삭제할까요?', cancel: '녹음을 취소할까요?'};
  const shownDuration = saved?.duration ?? length;
  const showPlayer = saved && (phase === 'idle' || (serverMode && phase === 'failed'));

  return <Modal title={confirmTitles[confirmation] || (phase === 'failed' ? '녹음을 저장하지 못했어요' : '답변 녹음')}
    className="recording-modal" showClose={false} onClose={close}>
    {confirmation ? <>
      <p className="recording-copy">{{
        replace: '새 녹음이 저장되면 기존 녹음을 교체합니다.',
        delete: '저장된 답변 녹음을 삭제합니다.',
        discard: '서버에 올리지 못한 녹음을 삭제합니다.',
        cancel: '지금 녹음은 저장하지 않아요.',
      }[confirmation]}</p>
      <div className="form-actions">
        <button className="button" onClick={() => setConfirmation('')}>돌아가기</button>
        <button className="button primary" onClick={{replace: begin, delete: remove, discard, cancel: cancelCapture}[confirmation]}>
          {{replace: '녹음 시작', delete: '삭제', discard: '삭제', cancel: '녹음 취소'}[confirmation]}
        </button>
      </div>
    </> : <>
      {url && <audio ref={audio} src={url} preload="metadata" onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={event => setPosition(Math.floor(event.currentTarget.currentTime))}
        onDurationChange={event => setLength(Number.isFinite(event.currentTarget.duration) ? Math.round(event.currentTarget.duration) : null)}/>}
      {error && <Notice type="error">{error}</Notice>}
      {phase === 'recording' ? <div className="recording-readout live"><i/>{timecode(elapsed)}</div> :
        showPlayer ? <div className="recording-player">
          {phase === 'idle' && <span className="recording-saved">저장됨</span>}
          <button className="button" onClick={toggle}>{playing ? <Pause size={15}/> : <Play size={15}/>} {playing ? '일시정지' : '재생'}</button>
          <span>{timecode(position)}{shownDuration != null && ' / ' + timecode(shownDuration)}</span>
        </div> :
        <div className="recording-readout">{phase === 'idle' ? '00:00' : {
          loading: '불러오는 중', requesting: '마이크 연결 중', saving: '저장 중',
        }[phase]}</div>}
      <div className="form-actions">
        {phase === 'recording' ? <>
          <button className="button" onClick={close}>취소</button>
          <button className="button primary" onClick={() => {if (recorder.current?.state === 'recording') {setPhase('saving'); recorder.current.stop();}}}>녹음 끝내기</button>
        </> : phase === 'failed' ? <>
          <button className="button" onClick={close}>닫기</button>
          {kept && <button className="button" onClick={() => {audio.current?.pause(); setConfirmation('discard');}}>삭제</button>}
          <button className="button primary" onClick={() => {audio.current?.pause(); persist(pending.current);}}>다시 시도</button>
        </> : <>
          {phase === 'idle' && saved && <>
            <button className="button" onClick={() => {audio.current?.pause(); setConfirmation('replace');}}>다시 녹음</button>
            <button className="button" onClick={() => {audio.current?.pause(); setConfirmation('delete');}}>삭제</button>
          </>}
          <button className="button" disabled={phase === 'saving'} onClick={close}>닫기</button>
          {phase === 'idle' && !saved && <button className="button primary" onClick={begin}>녹음 시작</button>}
        </>}
      </div>
    </>}
  </Modal>;
}
