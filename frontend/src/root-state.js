export function rootView({loading, user, error, path}) {
  if (loading) return 'loading';
  if (!user && path === '/') return 'landing';
  if (!user && (path === '/signup' || path === '/login')) return 'login';
  if (error) return 'unreachable';
  return user ? 'app' : 'login';
}
