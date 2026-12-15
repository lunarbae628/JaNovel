// 서버를 원본으로 바꾸기 전 브라우저에 남긴 계정 데이터를 지운다. 옛 작업공간과 첨부 이미지는 옮기지 않는다.
// 화면 설정(janovel.preferences.)과 작성 중인 글 복구용 사본(janovel.writing-draft.)은 남긴다.
const legacyPrefixes = ['janovel.frontend.v1', 'janovel.essay-template.access.'];

export function forgetLegacyStorage(storage, databases) {
  try {
    storage ??= globalThis.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (legacyPrefixes.some(prefix => key?.startsWith(prefix))) storage.removeItem(key);
    }
  } catch {
    // 저장소 사용이 제한된 환경에서도 로그인 상태는 확인할 수 있다.
  }
  try {
    databases ??= globalThis.indexedDB;
    databases?.deleteDatabase('janovel-attachments');
  } catch {
    // 지우지 못해도 앱은 이 저장소를 읽지 않는다.
  }
}
