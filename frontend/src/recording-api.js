import {isQuestionSynced} from './interview-sync.js';
import {deleteAttachment, putAttachment} from './storage.js';

const QUESTION_NOT_SYNCED = '질문을 먼저 저장하지 못했어요.';
const UPLOAD_FAILED = '녹음을 올리지 못했어요. 다시 시도해 주세요.';

// 서버에 있는 면접 질문 하나의 답변 녹음을 다룬다. 재생은 서버가 주는 5분짜리 서명 주소로 한다.
export function recordingApi(send, serverApplicationId, questionId) {
  const path = '/api/applications/' + serverApplicationId + '/interview/questions/' + encodeURIComponent(questionId) + '/recording';
  return {
    async upload(blob) {
      const form = new FormData();
      form.append('audio', blob, 'recording');
      await send('PUT', path, form);
    },
    // 녹음이 없거나 질문이 아직 서버에 없으면 null이다.
    async link() {
      try {
        const {body} = await send('GET', path);
        return {url: body.url, expiresAt: body.expiresAt};
      } catch (error) {
        if (error.status === 404 && ['RECORDING_NOT_FOUND', 'INTERVIEW_QUESTION_NOT_FOUND'].includes(error.code)) return null;
        throw error;
      }
    },
    async remove() {
      await send('DELETE', path);
    },
  };
}

// 녹음은 서버에 있는 질문에만 올릴 수 있다. 질문이 아직 없으면 면접 준비를 한 번 보낸 뒤 최신 지원 건으로 다시 확인한다.
// application은 값이 아니라 최신 지원 건을 돌려주는 함수다. 보낸 결과는 그 뒤에야 보이기 때문이다.
export async function ensureQuestionSynced({application, questionId, syncNow, flush, saved}) {
  if (flush) {
    await flush();
    if (saved()?.questions.some(question => question.id === questionId)) return;
    throw Object.assign(new Error(QUESTION_NOT_SYNCED), {code:'QUESTION_NOT_SYNCED'});
  }
  const synced = () => {
    const current = application();
    return Boolean(current) && isQuestionSynced(current, questionId);
  };
  if (synced()) return;
  await syncNow();
  if (synced()) return;
  throw Object.assign(new Error(QUESTION_NOT_SYNCED), {code: 'QUESTION_NOT_SYNCED'});
}

const browserAttachments = {put: putAttachment, delete: deleteAttachment};

// 녹음을 서버에 올린다. 실패하면 브라우저에 남겨 다시 시도할 수 있게 하고(error.kept), 성공하면 남겨 둔 녹음을 지운다.
export async function saveRecording({server, blob, duration, storageKey, attachments = browserAttachments}) {
  try {
    await server.ensureQuestionSynced();
    await server.api.upload(blob);
  } catch (error) {
    try {
      await attachments.put(storageKey, {blob, duration});
      error.kept = true;
    } catch {
      error.kept = false;
    }
    throw error;
  }
  // 올렸으니 브라우저에 남은 녹음은 없어도 된다. 못 지우면 다음에 열 때 다시 올리게 될 뿐이다.
  await attachments.delete(storageKey).catch(() => {});
}

// 크기·형식처럼 다시 시도해도 안 되는 이유는 서버 문구를 그대로 보인다.
export function recordingErrorMessage(error) {
  if (error?.code === 'QUESTION_NOT_SYNCED') return error.message;
  if (error?.status >= 400 && error.status < 500 && error.status !== 401 && error.body?.message) return error.body.message;
  return UPLOAD_FAILED;
}
