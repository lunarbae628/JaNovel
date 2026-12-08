export const settingsKey = ['settings'];

export function settingsApi(send) {
  const path = '/api/me/settings';
  return {
    get:async options => (await send('GET', path, undefined, undefined, options)).body,
    save:async ({targetRole, writingStyle, version}) =>
      (await send('PUT', path, {targetRole, writingStyle}, version)).body,
  };
}
