import React, {useEffect, useMemo, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {BriefcaseBusiness, ContactRound, ExternalLink, FileText, FileUp, TextCursorInput} from 'lucide-react';
import {Modal, Notice} from './UI.jsx';
import {readMaterialFile} from '../interview-material-file.js';
import {interviewApi} from '../interview-query.js';
import {serverRequest} from '../server-api.js';
import './submission-documents.css';

export const resumeKey = id => ['interview-resume', id ?? 'default'];

export function DocumentTabs({application, section, onSelect, disabled}) {
  return <div className="document-tabs" role="group" aria-label="서류 종류">
    {[['essay','자소서',FileText],['resume','이력서',ContactRound],['portfolio','포트폴리오',BriefcaseBusiness]]
      .map(([key,label,Icon]) => <button key={key} type="button" disabled={disabled} aria-pressed={section===key}
        onClick={() => onSelect(key)}><Icon size={16}/>{label}</button>)}
    <small>{application.company}</small>
  </div>;
}

export function ResumeManager() {
  const [open,setOpen] = useState(false);
  const [pending,setPending] = useState(false);
  return <>
    <button type="button" className="button" onClick={() => setOpen(true)}><FileText size={16}/>기본 이력서</button>
    {open && <Modal title="기본 이력서" className="documents-modal" onClose={() => {if (!pending) setOpen(false);}}>
      <DocumentPanel pending={pending} setPending={setPending} onClose={() => setOpen(false)}/>
    </Modal>}
  </>;
}

export function ResumeSource({resume, onEdit}) {
  if (resume.isPending) return <Notice>이력서를 불러오는 중이에요.</Notice>;
  if (resume.isError) return <Notice type="error">이력서를 불러오지 못했어요. <button type="button" className="text-button" onClick={() => resume.refetch()}>다시 시도</button></Notice>;
  return <section>
    <h3>{resume.data.body ? '제출 이력서' : '저장한 이력서가 없어요.'}</h3>
    {!resume.data.body && <button type="button" className="text-button" onClick={onEdit}>이력서 추가하기</button>}
    <p>{resume.data.body}</p>
  </section>;
}

export function DocumentPanel({applicationId,kind,...props}) {
  const api = useMemo(() => interviewApi(serverRequest()), []);
  const portfolio = kind === 'portfolio';
  const key = portfolio ? ['portfolio', applicationId] : resumeKey(applicationId);
  const doc = useQuery({queryKey:key, refetchOnMount:'always', retry:false,
    queryFn:({signal}) => portfolio ? api.portfolio(applicationId,signal) : api.resume(applicationId,signal)});
  if (!doc.isFetchedAfterMount) return <Notice>서류를 불러오는 중이에요.</Notice>;
  if (!doc.data) return <Notice type="error">서류를 불러오지 못했어요. <button type="button" className="text-button"
    onClick={() => doc.refetch()}>다시 시도</button></Notice>;
  return <DocumentForm {...props} applicationId={applicationId} portfolio={portfolio} api={api} doc={doc} queryKey={key}/>;
}

function DocumentForm({applicationId, portfolio, doc, queryKey, api, pending, setPending, onClose, edits}) {
  const cache = useQueryClient();
  const account = applicationId == null;
  const label = portfolio ? '포트폴리오' : '이력서';
  const basic = useQuery({queryKey:resumeKey(), queryFn:({signal}) => api.resume(null,signal), enabled:!account && !portfolio, retry:false});
  const [initial] = useState(doc.data);
  const [body,setBody] = useState(initial.body || '');
  const [file,setFile] = useState(null);
  const [copy,setCopy] = useState(null);
  const [manual,setManual] = useState(false);
  const [confirm,setConfirm] = useState(false);
  const [error,setError] = useState('');
  const [changed,setChanged] = useState(false);
  const stored = !!(initial.body || initial.fileName);
  const showBody = portfolio ? !!body || !!file : manual || file || copy || stored;
  const original = copy || initial;
  const fileName = file?.name || (!manual && original.fileName);
  const canSave = portfolio ? !!file
    : body.trim() && (file || copy || body.trim() !== initial.body);

  const dirty = !!file || !!copy || body !== (initial.body || '');
  useEffect(() => {
    if (edits) edits.current[portfolio ? 'portfolio' : 'resume'] = dirty;
  }, [edits,portfolio,dirty]);

  async function read(event) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    setPending(true);
    setError('');
    try {
      if (!/\.pdf$/i.test(selected.name)) throw new Error('PDF 파일을 선택해 주세요.');
      if (selected.size > 10 * 1024 * 1024) throw new Error('10MB 이하의 파일을 선택해 주세요.');
      try {
        const text = (await readMaterialFile(selected))
          .replace(/[\x00-\x09\x0b\x0c\x0e-\x1f ]+/g, ' ').replace(/ +\n/g, '\n').trim();
        setBody(text);
        if (!text && !portfolio) setError('글자를 읽지 못했어요. 아래에 본문을 붙여 넣어 주세요.');
      } catch (e) {
        if (!portfolio) throw e;
        setBody('');
      }
      setFile(selected);
      setCopy(null);
      setManual(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setPending(false);
    }
  }

  async function openOriginal() {
    // 팝업 차단을 피하려면 서명 주소를 다시 받기 전에 창을 열어야 한다.
    const tab = window.open('', '_blank');
    if (!tab) return setError('팝업을 허용한 뒤 다시 열어 주세요.');
    tab.opener = null;
    setPending(true);
    setError('');
    try {
      const {data} = await (copy ? basic : doc).refetch({throwOnError:true});
      if (data.version !== original.version || !data.fileUrl) {
        tab.close();
        setError('서류가 바뀌었어요. 최신 서류를 확인한 뒤 다시 열어 주세요.');
        return;
      }
      tab.location.replace(data.fileUrl);
    } catch {
      tab.close();
      setError('원본을 열지 못했어요. 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  }

  async function save() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      let saved;
      if (portfolio) {
        saved = confirm ? await api.deletePortfolio(applicationId,initial.version)
          : await api.savePortfolio(applicationId,file,initial.version,body.trim());
      } else {
        saved = await api.saveResume(applicationId,confirm ? '' : body,initial.version,confirm ? {} : {file,defaultVersion:copy?.version});
      }
      await cache.cancelQueries({queryKey});
      cache.setQueryData(queryKey, saved);
      onClose();
    } catch (e) {
      if (e.status === 409) {
        setChanged(true);
        void doc.refetch();
        if (!account && !portfolio) void basic.refetch();
        setError('다른 곳에서 서류가 바뀌었어요. 필요한 내용을 복사한 뒤 창을 다시 열어 주세요.');
      } else setError(e.status === 400 ? (portfolio ? '포트폴리오 PDF를 확인해 주세요.' : '파일과 본문을 확인해 주세요.') : '저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  }

  return <div className="document-form">
    <div className="document-file">
      <FileUp size={24} strokeWidth={1.7}/>
      <div>
        <strong>{fileName || (pending ? '처리 중…' : label + ' PDF')}</strong>
        {fileName && !file && original.fileUrl ?
          <button type="button" className="text-button" disabled={pending} onClick={openOriginal}>원본 보기 <ExternalLink size={12}/></button> :
          <small>{file ? (file.size/1024/1024).toFixed(2)+' MB' : portfolio ? '최대 10MB' : '최대 10MB · 60쪽'}</small>}
      </div>
      <label className="button small">{fileName ? '파일 변경' : 'PDF 선택'}
        <input type="file" aria-label={label + ' PDF 선택'} accept=".pdf" disabled={pending || confirm} onChange={read}/>
      </label>
    </div>
    {!portfolio && <>
      <div className="document-alternatives">
        {!account && basic.data?.body && <button type="button" disabled={pending || confirm}
          aria-pressed={!!copy} onClick={() => {
            setFile(null); setCopy(basic.data); setBody(basic.data.body); setManual(false); setError('');
          }}><FileText size={15}/>기본 이력서 사용</button>}
        {!showBody && <button type="button" disabled={pending} onClick={() => setManual(true)}>
          <TextCursorInput size={15}/>본문 붙여넣기</button>}
      </div>
      {!account && basic.isError && <Notice>기본 이력서를 불러오지 못했어요. <button type="button" className="text-button" onClick={() => basic.refetch()}>다시 시도</button></Notice>}
    </>}
    {showBody && <>
      <textarea aria-label={label + ' 본문'} rows={7} maxLength={40000} value={body} disabled={pending}
        readOnly={confirm || !!copy || (!file && (portfolio || !!initial.fileUrl))}
        onChange={event => setBody(event.target.value)} placeholder={portfolio ? '본문이 없으면 PDF 원본만 저장돼요.' : '이력서 본문을 붙여 넣어 주세요.'}/>
      <div className="document-caption"><small>{copy || (!file && original.fileName) ? '질문 생성에는 본문만 사용해요.' :
        'AI에 보낼 본문에서 연락처를 지워 주세요.'}</small><small>{body.length.toLocaleString('ko-KR')} / 40,000자</small></div>
    </>}
    {portfolio && fileName && !body.trim() && <Notice>{file ? '본문이 없으면 원본만 저장하고 질문 생성에는 쓰지 않아요.' :
      '질문에 반영하려면 글자를 선택할 수 있는 PDF를 다시 등록해 주세요.'}</Notice>}
    {confirm && <p role="alert">{account ? '기본 이력서를 삭제할까요? 공고에 제출한 이력서는 남아요.' :
      portfolio ? '이 공고의 포트폴리오를 삭제할까요?' : '이 공고의 이력서를 삭제할까요? 추가한 질문은 남아요.'}</p>}
    {error && <Notice type="error">{error}</Notice>}
    {(portfolio ? stored || file : showBody) && <div className="form-actions">
      {stored && !confirm && <button className="text-button" type="button" onClick={() => setConfirm(true)} disabled={pending || changed}>{label} 삭제</button>}
      <button type="button" className="button" disabled={pending} onClick={() => confirm ? setConfirm(false) : onClose()}>취소</button>
      <button type="button" className={confirm ? 'button danger' : 'button primary'} disabled={pending || changed || (!confirm && !canSave)}
        onClick={save}>{confirm ? '삭제' : label + ' 저장'}</button>
    </div>}
  </div>;
}
