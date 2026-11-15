import { useState } from 'react'
import { Menu, Plus, RefreshCw, Wifi, WifiOff, X } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { Brand } from '../Brand'
import { Button } from '../ui/Button'
import { Sidebar } from './Sidebar'
import { getNavigation } from './navigation'
import { AddTransactionModal } from '../transactions/AddTransactionModal'
import { useAuth } from '../../hooks/useAuth'
import { useOfflineStatus } from '../../hooks/useOfflineStatus'
import { usePendingLocalChanges } from '../../hooks/usePendingLocalChanges'
import { SyncStatusControl } from './SyncStatusControl'
import { DueDateNotificationCenter } from '../notifications/DueDateNotificationCenter'

const pageTitles: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/my-finances': 'My Finances',
  '/people': 'People',
  '/money-lent': 'Money lent',
  '/money-borrowed': 'Money borrowed',
  '/transactions': 'Transactions',
  '/reminders': 'Reminders',
  '/settings': 'Settings',
}

const mobileItems = ['/dashboard', '/people', '/transactions']

type AppLayoutProps = {
  demoMode?: boolean
}

export function AppLayout({ demoMode = false }: AppLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [transactionOpen, setTransactionOpen] = useState(false)
  const location = useLocation()
  const { profile, user } = useAuth()
  const connectionStatus = useOfflineStatus()
  const { pendingCount, error: pendingError } = usePendingLocalChanges(demoMode ? undefined : user?.id)
  const basePath = demoMode ? '/demo' : ''
  const pagePath = demoMode ? location.pathname.replace(/^\/demo(?=\/|$)/, '') || '/dashboard' : location.pathname
  const title = pagePath.startsWith('/people/') ? 'Person profile' : pageTitles[pagePath] ?? 'Dashboard'
  const items = getNavigation(basePath).filter(({ to }) => !demoMode || !to.endsWith('/my-finances'))
  const mobileMoreItems = items.filter(({ to }) => !mobileItems.some((path) => to === `${basePath}${path}`))
  const moreItemActive = mobileMoreItems.some(({ to }) => location.pathname === to || location.pathname.startsWith(`${to}/`))

  return (
    <div className="app-shell">
      <Sidebar demoMode={demoMode} onClose={() => setSidebarOpen(false)} open={sidebarOpen} />
      <div className="app-main">
        <header className="topbar">
          <button
            aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
            className="icon-button topbar__menu"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            type="button"
          >
            {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="topbar__brand"><Brand compact homeTo={demoMode ? '/demo' : '/dashboard'} /></div>
          <div className="topbar__breadcrumb">
            <span>Workspace</span>
            <span aria-hidden="true">/</span>
            <strong>{title}</strong>
          </div>
          <div className="topbar__actions">
            {demoMode ? (
              <span className="topbar__demo"><span /> Demo data</span>
            ) : (
              <>
                <DueDateNotificationCenter />
                <span className="topbar__demo">{profile?.full_name ?? 'Personal account'}</span>
                <SyncStatusControl userId={user?.id} />
                <span aria-live="polite" className={`connection-status connection-status--${connectionStatus}`} role="status">
                  {connectionStatus === 'offline' ? <WifiOff aria-hidden="true" size={14} /> : connectionStatus === 'reconnecting' ? <RefreshCw aria-hidden="true" size={13} /> : <Wifi aria-hidden="true" size={14} />}
                  {connectionStatus === 'reconnecting' ? 'Reconnecting' : connectionStatus === 'offline' ? 'Offline' : 'Online'}
                </span>
              </>
            )}
            {demoMode && (
              <Button onClick={() => setTransactionOpen(true)} size="sm">
                <Plus aria-hidden="true" size={17} />
                <span>Add transaction</span>
              </Button>
            )}
          </div>
        </header>
        {!demoMode && (connectionStatus !== 'online' || (pendingCount ?? 0) > 0 || pendingError) && (
          <div aria-live="polite" className={`offline-banner offline-banner--${connectionStatus}`} role="status">
            {connectionStatus === 'offline' ? <WifiOff size={16} /> : <Wifi size={16} />}
            <span>{pendingError
              ? `Could not check local pending changes: ${pendingError}`
              : connectionStatus === 'offline'
                ? `You are currently offline. Changes will be stored on this device and synchronized automatically when you reconnect.${pendingCount ? ` ${pendingCount} unsynchronized change${pendingCount === 1 ? '' : 's'} remain on this device.` : ''}`
                : connectionStatus === 'reconnecting'
                  ? `Connection changed. Checking access to your account…${pendingCount ? ` ${pendingCount} local change${pendingCount === 1 ? '' : 's'} remain unsynchronized.` : ''}`
                  : `Changes are synchronizing automatically.${pendingCount ? ` ${pendingCount} change${pendingCount === 1 ? '' : 's'} remain in the queue.` : ''}`}</span>
          </div>
        )}
        <main className="page-content">
          <Outlet context={{ demoMode, openAddTransaction: () => setTransactionOpen(true) }} />
          <footer className="app-attribution">Powered by <strong>Niten Yadav</strong></footer>
        </main>
      </div>

      <nav aria-label="Mobile navigation" className="mobile-nav">
        {mobileItems.map((to) => {
          const item = items.find((entry) => entry.to === `${basePath}${to}`)
          if (!item) return null
          const Icon = item.icon
          return (
            <NavLink
              aria-label={item.label}
              className={({ isActive }) => `mobile-nav__item${isActive ? ' mobile-nav__item--active' : ''}`}
              end={to === '/dashboard'}
              key={to}
              to={item.to}
            >
              <Icon size={20} strokeWidth={1.9} />
              <span>{item.label === 'Transactions' ? 'Activity' : item.label}</span>
            </NavLink>
          )
        })}
        <button
          aria-expanded={moreOpen}
          aria-label="More navigation options"
          className={`mobile-nav__item${moreOpen || moreItemActive ? ' mobile-nav__item--active' : ''}`}
          onClick={() => setMoreOpen(!moreOpen)}
          type="button"
        >
          <Menu size={20} strokeWidth={1.9} />
          <span>More</span>
        </button>
      </nav>
      {moreOpen && (
        <>
          <button aria-label="Close more menu" className="mobile-more-backdrop" onClick={() => setMoreOpen(false)} type="button" />
          <div className="mobile-more-menu">
            {mobileMoreItems.map(({ icon: Icon, label, to }) => (
              <NavLink className="mobile-more-menu__link" key={to} onClick={() => setMoreOpen(false)} to={to}>
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </div>
        </>
      )}
      {transactionOpen && <AddTransactionModal onClose={() => setTransactionOpen(false)} />}
    </div>
  )
}
