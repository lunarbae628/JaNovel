
const QUESTION_NOT_SYNCED = '질문을 먼저 저장하지 못했어요.';
const UPLOAD_FAILED = '녹음을 올리지 못했어요. 다시 시도해 주세요.';

// 서버에 있는 면접 질문 하나의 답변 녹음을 다룬다. 재생은 서버가 주는 5분짜리 서명 주소로 한다.
export function recordingApi(send, serverApplicationId, questionId) {
  const path = '/api/applications/' + serverApplicationId + '/interview/questions/' + encodeURIComponent(questionId) + '/recording';
  return {
    async upload(blob, version) {
      const form = new FormData();
      form.append('audio', blob, 'recording');
      return (await send('PUT', path, form, version)).version;
    },
    // 녹음이 없거나 질문이 아직 서버에 없으면 null이다.
    async link() {
      try {
        const {body} = await send('GET', path);
        return body;
      } catch (error) {
        if (error.status === 404 && ['RECORDING_NOT_FOUND', 'INTERVIEW_QUESTION_NOT_FOUND'].includes(error.code)) return null;
        throw error;
      }
    },
    async remove(version) {
      await send('DELETE', path, undefined, version);
    },
  };
}

// 녹음은 서버에 있는 질문에만 올릴 수 있다. 질문이 아직 없으면 면접 준비를 한 번 보낸 뒤 최신 지원 건으로 다시 확인한다.
// application은 값이 아니라 최신 지원 건을 돌려주는 함수다. 보낸 결과는 그 뒤에야 보이기 때문이다.
export async function ensureQuestionSynced({questionId, flush, saved}) {
  await flush();
  if(saved()?.questions.some(question=>question.id===questionId))return;
  throw Object.assign(new Error(QUESTION_NOT_SYNCED),{code:'QUESTION_NOT_SYNCED'});
}

// 실패한 파일은 호출한 화면이 메모리에 유지하고 같은 Blob으로 재시도한다.
export async function saveRecording({server, blob, version}) {
  await server.ensureQuestionSynced();
  return server.api.upload(blob, version);
}

// 크기·형식처럼 다시 시도해도 안 되는 이유는 서버 문구를 그대로 보인다.
export function recordingErrorMessage(error) {
  if (error?.code === 'QUESTION_NOT_SYNCED') return error.message;
  if (error?.status >= 400 && error.status < 500 && error.status !== 401 && error.body?.message) return error.body.message;
  return UPLOAD_FAILED;
}
