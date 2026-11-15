import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  ChartNoAxesCombined,
  LayoutDashboard,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'

export type NavItem = {
  label: string
  to: string
  icon: LucideIcon
  group: string
}

export const navigation: NavItem[] = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, group: 'Overview' },
  { label: 'My Finances', to: '/my-finances', icon: ChartNoAxesCombined, group: 'Overview' },
  { label: 'People', to: '/people', icon: Users, group: 'Your network' },
  { label: 'Money lent', to: '/money-lent', icon: ArrowUpRight, group: 'Your network' },
  { label: 'Money borrowed', to: '/money-borrowed', icon: ArrowDownLeft, group: 'Your network' },
  { label: 'Transactions', to: '/transactions', icon: ArrowLeftRight, group: 'Activity' },
  { label: 'Reminders', to: '/reminders', icon: Bell, group: 'Activity' },
  { label: 'Settings', to: '/settings', icon: Settings, group: 'Preferences' },
]

export function getNavigation(basePath = '') {
  return navigation.map((item) => ({
    ...item,
    to: `${basePath}${item.to}`,
  }))
}
