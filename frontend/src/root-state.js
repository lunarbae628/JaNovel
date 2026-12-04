export function rootView({loading, user, error}) {
  if (loading) return 'loading';
  if (error) return 'unreachable';
  return user ? 'app' : 'login';
}
