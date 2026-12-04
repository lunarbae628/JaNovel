export function serverErrorKind(error) {
  switch (error?.status) {
    case undefined:
    case null:
      return 'offline';
    case 409:
      return 'conflict';
    case 400:
    case 413:
    case 415:
      return 'invalid';
    case 404:
      return 'notFound';
    case 401:
    case 403:
      return 'auth';
    default:
      return 'server';
  }
}

export function serverErrorMessage(error) {
  switch (serverErrorKind(error)) {
    case 'invalid':
      return error.message && error.message !== 'SERVER_ERROR' ? error.message : '입력 내용을 확인해 주세요.';
    case 'conflict':
      return '다른 곳에서 바뀌었어요.';
    case 'notFound':
      return '요청한 내용을 찾을 수 없어요.';
    case 'auth':
      return error.status === 403 ? '접근 권한이 없어요.' : '다시 로그인해 주세요.';
    default:
      return '서버에 연결하지 못했어요. 다시 시도해 주세요.';
  }
}
