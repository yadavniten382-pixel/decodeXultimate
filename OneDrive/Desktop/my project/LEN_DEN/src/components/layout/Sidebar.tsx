import { NavLink } from 'react-router-dom'
import { getNavigation } from './navigation'
import { Brand } from '../Brand'
import { useAuth } from '../../hooks/useAuth'

type SidebarProps = {
  open: boolean
  onClose: () => void
  demoMode?: boolean
}

export function Sidebar({ open, onClose, demoMode = false }: SidebarProps) {
  const { user, profile } = useAuth()
  const basePath = demoMode ? '/demo' : ''
  const items = getNavigation(basePath).filter(({ to }) => !demoMode || !to.endsWith('/my-finances'))
  const groups = [...new Set(items.map((item) => item.group))]
  const displayName: string = demoMode
    ? 'Niten Yadav'
    : profile?.full_name ?? String(user?.user_metadata.full_name ?? user?.email ?? 'Your account')
  const initials = displayName.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')

  return (
    <>
      {open && <button aria-label="Close navigation" className="sidebar-backdrop" onClick={onClose} type="button" />}
      <aside className={`sidebar${open ? ' sidebar--open' : ''}`}>
        <div className="sidebar__brand">
          <Brand onClick={onClose} homeTo={demoMode ? '/demo' : '/dashboard'} />
          <span className={`demo-pill${demoMode ? '' : ' demo-pill--account'}`}>{demoMode ? 'DEMO' : 'ACCOUNT'}</span>
        </div>
        <nav aria-label="Main navigation" className="sidebar__nav">
          {groups.map((group) => (
            <div className="nav-group" key={group}>
              <p className="nav-group__label">{group}</p>
              {items.filter((item) => item.group === group).map(({ icon: Icon, label, to }) => (
                <NavLink
                  className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
                  end={to === basePath || to === `${basePath}/dashboard`}
                  key={to}
                  onClick={onClose}
                  to={to}
                >
                  <Icon aria-hidden="true" size={18} strokeWidth={1.8} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar__footer">
          <div aria-hidden="true" className="avatar avatar--small">{initials || 'U'}</div>
          <div>
            <p className="sidebar__profile-name">{displayName}</p>
            <p className="sidebar__profile-caption">{demoMode ? 'Sample data only' : 'Signed in'}</p>
          </div>
          <span aria-label={demoMode ? 'Demo profile' : 'Signed in'} className="profile-dot" />
        </div>
      </aside>
    </>
  )
}
