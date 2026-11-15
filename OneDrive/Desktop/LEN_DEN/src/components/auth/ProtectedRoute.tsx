import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { LocalDataGate } from './LocalDataGate'

export function ProtectedRoute() {
  const { authState, localSecurityState } = useAuth()
  const location = useLocation()

  if (authState === 'loading') {
    return <main aria-label="Loading account" className="auth-loading"><span className="spinner" /> Checking your session…</main>
  }
  if (authState === 'signed-out') {
    return <Navigate replace state={{ from: location }} to="/login" />
  }
  if (localSecurityState === 'loading') {
    return <main aria-label="Loading local security" className="auth-loading"><span className="spinner" /> Checking local data protection…</main>
  }
  if (localSecurityState === 'locked') return <LocalDataGate />
  return <Outlet />
}
