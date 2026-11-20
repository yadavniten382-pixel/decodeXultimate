import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'

type PublicRouteProps = {
  allowAuthenticated?: boolean
}

export function PublicRoute({ allowAuthenticated = false }: PublicRouteProps) {
  const { authState } = useAuth()

  if (authState === 'loading') {
    return <main aria-label="Loading account" className="auth-loading"><span className="spinner" /> Checking your session…</main>
  }
  if (
    (authState === 'online-authenticated' || authState === 'offline-authenticated')
    && !allowAuthenticated
  ) {
    return <Navigate replace to="/dashboard" />
  }
  return <Outlet />
}
