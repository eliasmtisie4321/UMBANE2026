import { NAV_ITEMS } from '@/layouts/navItems'
import type { UserRole } from '@/types/auth'

/**
 * Frontend mirror of docs/PERMISSIONS.md, used only to decide which links and pages to show.
 * The database (Row Level Security) is the real enforcement; never rely on this for security.
 */
// Supply groups and tariffs (/electricity) and the tenant list (/tenants) are for managers and
// administrators.
const STAFF_BLOCKED = [
  '/tenants',
  '/reports',
  '/automations',
  '/settings',
  '/team',
  '/marketing',
  '/electricity',
]
const CLIENT_ALLOWED = [
  '/',
  '/properties',
  '/electricity-meters',
  '/electricity/buy',
  '/electricity/purchases',
  '/electricity/usage',
  '/sales-orders',
  '/invoices',
  '/support-tickets',
  '/notifications',
  '/account',
]

const matches = (prefix: string, path: string) =>
  prefix === '/' ? path === '/' : path === prefix || path.startsWith(`${prefix}/`)

// Adding and editing employees is for administrators.
const isEmployeeEdit = (path: string) =>
  path === '/team/new' || /^\/team\/[^/]+\/edit\/?$/.test(path)
// The audit log, data-privacy tools and integrations are for administrators only.
const ADMIN_ONLY = ['/settings/audit', '/settings/privacy', '/settings/integrations']
// Creating and changing tasks is for managers; staff work the tasks assigned to them.
const isTaskEdit = (path: string) => /^\/tasks\/(new|[^/]+\/edit)\/?$/.test(path)

export function canAccess(role: UserRole, path: string): boolean {
  if (role === 'administrator') return true
  if (role === 'manager') return !isEmployeeEdit(path) && !ADMIN_ONLY.some((p) => matches(p, path))
  if (role === 'staff') return !STAFF_BLOCKED.some((p) => matches(p, path)) && !isTaskEdit(path)
  // The support portal: clients open tickets for themselves.
  if (path === '/support-tickets/new') return true
  // Otherwise clients may view their own records but never open a create or edit page.
  if (/\/(new|edit)(\/|$)/.test(path)) return false
  // Maintenance notes and technician names are internal.
  if (matches('/electricity-meters/maintenance', path)) return false
  return CLIENT_ALLOWED.some((p) => matches(p, path))
}

const CLIENT_NAV_LABELS: Record<string, string> = {
  '/': 'Home',
  '/properties': 'My Properties',
  '/electricity-meters': 'Electricity',
  '/electricity/purchases': 'My Tokens',
  '/sales-orders': 'Purchases & Orders',
  '/support-tickets': 'Complaints & Support',
}

const STAFF_NAV_LABELS: Record<string, string> = {
  '/': 'My Work',
  '/tasks': 'My Tasks',
}

export const navFor = (role: UserRole) =>
  NAV_ITEMS.filter((item) => canAccess(role, item.to)).map((item) => ({
    ...item,
    label:
      role === 'client'
        ? (CLIENT_NAV_LABELS[item.to] ?? item.label)
        : role === 'staff'
          ? (STAFF_NAV_LABELS[item.to] ?? item.label)
          : item.label,
  }))
