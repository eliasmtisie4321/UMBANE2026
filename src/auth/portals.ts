import type { UserRole } from '@/types/auth'

/**
 * Umbane has three portals, each with its own address, sign-in page, dashboard and menu:
 *
 * - Administrator portal (administrators and managers): the main CRM at the site root.
 * - Employee portal (staff): everything under /employee.
 * - Tenant portal (clients): everything under /tenant.
 *
 * No new roles: the existing four roles decide the portal. The portals reuse the CRM's screens;
 * each portal address maps onto the CRM page that does the work (PORTAL_PAGES), so a screen is
 * written once and every permission check (canAccess, and Row Level Security in the database)
 * applies unchanged. Which portal a person may use is decided here; what they may see is still
 * decided by the database.
 */
export type Portal = 'admin' | 'employee' | 'tenant'

export const portalFor = (role: UserRole): Portal =>
  role === 'staff' ? 'employee' : role === 'client' ? 'tenant' : 'admin'

export const PORTAL_BASE: Record<Portal, string> = {
  admin: '',
  employee: '/employee',
  tenant: '/tenant',
}
export const PORTAL_HOME: Record<Portal, string> = {
  admin: '/',
  employee: '/employee/dashboard',
  tenant: '/tenant/dashboard',
}
export const PORTAL_LOGIN: Record<Portal, string> = {
  admin: '/login',
  employee: '/employee/login',
  tenant: '/tenant/login',
}
export const PORTAL_NAME: Record<Portal, string> = {
  admin: 'Administrator Portal',
  employee: 'Employee Portal',
  tenant: 'Tenant Portal',
}

/** The page inside a portal that shows "you do not have access", for addresses it cannot open. */
export const portalNoAccess = (portal: Exclude<Portal, 'admin'>) =>
  `${PORTAL_BASE[portal]}/no-access`

/**
 * Portal address → the CRM page behind it. Listed most specific first; a portal address and
 * everything below it (an id, /edit) map onto the CRM address and everything below it.
 * Pages marked `null` belong to a later phase and show a "not yet available" notice.
 */
export const PORTAL_PAGES: Record<Exclude<Portal, 'admin'>, [string, string | null][]> = {
  employee: [
    ['/employee/dashboard', '/'],
    ['/employee/tasks', '/tasks'],
    ['/employee/readings', '/electricity-meters/readings/new'],
    ['/employee/maintenance', '/electricity-meters/maintenance'],
    ['/employee/meters', '/electricity-meters'],
    ['/employee/customers', '/customers'],
    ['/employee/properties', '/properties'],
    ['/employee/support', '/support-tickets'],
    ['/employee/calendar', '/calendar'],
    // Areas staff already worked in before the portals existed; kept so no one loses access.
    ['/employee/leads', '/leads'],
    ['/employee/orders', '/sales-orders'],
    ['/employee/invoices', '/invoices'],
    ['/employee/inventory', '/inventory'],
    ['/employee/communications', '/communications'],
    ['/employee/notifications', '/notifications'],
    ['/employee/profile', '/account/security'],
  ],
  tenant: [
    ['/tenant/dashboard', '/'],
    ['/tenant/properties', '/properties'],
    ['/tenant/electricity', '/electricity-meters'],
    ['/tenant/consumption', '/electricity/usage'],
    ['/tenant/buy-electricity', '/electricity/buy'],
    ['/tenant/tokens', '/electricity/purchases'],
    ['/tenant/transactions', '/sales-orders'],
    ['/tenant/invoices', '/invoices'],
    ['/tenant/support', '/support-tickets'],
    ['/tenant/notifications', '/notifications'],
    ['/tenant/profile', '/account/security'],
  ],
}

const under = (prefix: string, path: string) =>
  prefix === '/' ? path === '/' : path === prefix || path.startsWith(`${prefix}/`)

const swapPrefix = (path: string, from: string, to: string) => {
  const rest = path.slice(from.length)
  if (to === '/') return rest || '/'
  return to + rest
}

/** Which portal an address belongs to. */
export const portalOfPath = (path: string): Portal =>
  under('/employee', path) ? 'employee' : under('/tenant', path) ? 'tenant' : 'admin'

/**
 * The CRM page behind a portal address: a string, `null` for a page from a later phase, or
 * `undefined` when the portal has no such page.
 */
export function toCrmPath(path: string): string | null | undefined {
  const portal = portalOfPath(path)
  if (portal === 'admin') return path
  for (const [portalPrefix, crm] of PORTAL_PAGES[portal]) {
    if (!under(portalPrefix, path)) continue
    if (crm === null) return null
    return swapPrefix(path, portalPrefix, crm)
  }
  return undefined
}

/**
 * The portal address for a CRM page, for a person whose portal is not the administrator portal.
 * Returns undefined when their portal has no such page.
 */
export function toPortalPath(
  portal: Exclude<Portal, 'admin'>,
  crmPath: string,
): string | undefined {
  // Most specific CRM page first, so /electricity-meters/maintenance is not taken for a meter id.
  const pages = PORTAL_PAGES[portal]
    .filter((p): p is [string, string] => p[1] !== null)
    .sort((a, b) => b[1].length - a[1].length)
  for (const [portalPrefix, crm] of pages) {
    if (!under(crm, crmPath)) continue
    // A page below the dashboard ("/" + anything) is not part of the dashboard.
    if (crm === '/' && crmPath !== '/') continue
    return crm === '/' ? portalPrefix : portalPrefix + crmPath.slice(crm.length)
  }
  return undefined
}

/**
 * Where someone should land after signing in: the page they asked for when it belongs to their
 * portal, otherwise their portal's dashboard.
 */
export function landingFor(role: UserRole, requested?: string | null): string {
  const portal = portalFor(role)
  if (!requested) return PORTAL_HOME[portal]
  const requestedPortal = portalOfPath(requested)
  if (requestedPortal === portal) {
    if (
      portal !== 'admin' &&
      (requested === PORTAL_BASE[portal] || requested === `${PORTAL_BASE[portal]}/`)
    ) {
      return PORTAL_HOME[portal]
    }
    return requested
  }
  // A CRM link opened by an employee or tenant: take them to the same page in their own portal.
  if (requestedPortal === 'admin' && portal !== 'admin') {
    return toPortalPath(portal, requested) ?? PORTAL_HOME[portal]
  }
  return PORTAL_HOME[portal]
}
