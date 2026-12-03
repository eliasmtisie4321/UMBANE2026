import {
  Activity,
  Bell,
  Building2,
  CalendarDays,
  ClipboardList,
  FileText,
  Gauge,
  KeyRound,
  LayoutDashboard,
  MessagesSquare,
  Package,
  ShoppingBag,
  UserSearch,
  MessageSquareWarning,
  NotebookPen,
  Receipt,
  ShoppingCart,
  UserRound,
  Users,
  Wrench,
} from 'lucide-react'
import { canAccess } from '@/auth/permissions'
import { toCrmPath, type Portal } from '@/auth/portals'
import type { UserRole } from '@/types/auth'
import type { NavItem } from './navItems'

/** Each portal's own menu. Nothing here is shared with the administrator portal's menu. */
const PORTAL_NAV: Record<Exclude<Portal, 'admin'>, NavItem[]> = {
  employee: [
    { to: '/employee/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/employee/tasks', label: 'My Tasks', icon: ClipboardList },
    { to: '/employee/meters', label: 'Meters', icon: Gauge },
    { to: '/employee/readings', label: 'Submit Reading', icon: NotebookPen },
    { to: '/employee/maintenance', label: 'Maintenance', icon: Wrench },
    { to: '/employee/customers', label: 'Customers', icon: Users },
    { to: '/employee/support', label: 'Complaints', icon: MessageSquareWarning },
    { to: '/employee/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/employee/leads', label: 'Leads', icon: UserSearch },
    { to: '/employee/orders', label: 'Sales & Orders', icon: ShoppingBag },
    { to: '/employee/invoices', label: 'Invoices', icon: Receipt },
    { to: '/employee/inventory', label: 'Inventory', icon: Package },
    { to: '/employee/communications', label: 'Communications', icon: MessagesSquare },
    { to: '/employee/notifications', label: 'Notifications', icon: Bell },
    { to: '/employee/profile', label: 'Profile', icon: UserRound },
  ],
  tenant: [
    { to: '/tenant/dashboard', label: 'Home', icon: LayoutDashboard },
    { to: '/tenant/properties', label: 'My Property', icon: Building2 },
    { to: '/tenant/electricity', label: 'Electricity', icon: Gauge },
    { to: '/tenant/consumption', label: 'Electricity Usage', icon: Activity },
    { to: '/tenant/buy-electricity', label: 'Buy Electricity', icon: ShoppingCart },
    { to: '/tenant/tokens', label: 'My Tokens', icon: KeyRound },
    { to: '/tenant/transactions', label: 'Purchases', icon: Receipt },
    { to: '/tenant/invoices', label: 'Invoices', icon: FileText },
    { to: '/tenant/support', label: 'Report a Problem', icon: MessageSquareWarning },
    { to: '/tenant/notifications', label: 'Notifications', icon: Bell },
    { to: '/tenant/profile', label: 'Profile', icon: UserRound },
  ],
}

/** The portal's menu, without any page the person's role may not open. */
export function portalNav(portal: Exclude<Portal, 'admin'>, role: UserRole): NavItem[] {
  return PORTAL_NAV[portal].filter((item) => {
    const crm = toCrmPath(item.to)
    return crm === null || (crm !== undefined && canAccess(role, crm))
  })
}
