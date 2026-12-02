import { Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { canAccess } from '@/auth/permissions'
import {
  PORTAL_HOME,
  PORTAL_LOGIN,
  PORTAL_NAME,
  portalFor,
  portalNoAccess,
  portalOfPath,
  toCrmPath,
  toPortalPath,
  type Portal,
} from '@/auth/portals'
import { useAuth } from '@/auth/useAuth'
import { FullPageSpinner } from '@/components/FullPageSpinner'
import { Card } from '@/components/ui'
import { Spinner } from '@/components/ui/Spinner'
import { useNotificationAlerts } from '@/hooks/useNotificationAlerts'
import { useResource } from '@/hooks/useResource'
import ForbiddenScreen from '@/screens/ForbiddenScreen'
import NotFoundScreen from '@/screens/NotFoundScreen'
import { flushNotificationEmails, getUnreadCount } from '@/services/notifications'
import { ROLE_LABEL, type Profile } from '@/types/auth'
import { AppLayout } from './AppLayout'
import { portalNav } from './portalNav'

type PortalId = Exclude<Portal, 'admin'>

interface PortalShellProps {
  portal: PortalId
}

/**
 * Layout of the employee and tenant portals (src/App.tsx registers the CRM's pages under each
 * portal's addresses). Each has its own sign-in page, dashboard and menu, and only
 * the person whose role belongs to the portal may use it: anyone else is sent to their own portal.
 * The pages themselves are the CRM's, so the same permission checks apply, and the database's Row
 * Level Security still decides which records anyone can read.
 */
export function PortalShell({ portal }: PortalShellProps) {
  const { status, profile } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <FullPageSpinner />
  if (status !== 'authenticated' || !profile) {
    return (
      <Navigate
        to={PORTAL_LOGIN[portal]}
        replace
        state={{ from: location.pathname + location.search }}
      />
    )
  }
  const own = portalFor(profile.role)
  if (own !== portal) {
    // Someone in the wrong portal goes to the same page in their own portal, or its dashboard.
    const crm = toCrmPath(location.pathname)
    const target =
      own === 'admin' ? (crm ?? '/') : ((crm && toPortalPath(own, crm)) ?? PORTAL_HOME[own])
    return <Navigate to={target + location.search} replace state={location.state} />
  }
  return <SignedInPortal portal={portal} profile={profile} />
}

function SignedInPortal({ portal, profile }: PortalShellProps & { profile: Profile }) {
  const { signOut } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  useNotificationAlerts(profile.id)
  const unread = useResource(() => getUnreadCount(), `unread-${location.pathname}`)
  useEffect(() => {
    void flushNotificationEmails()
  }, [location.pathname])

  const path = location.pathname.replace(/\/+$/, '') || '/'
  if (path === `/${portal}`) return <Navigate to={PORTAL_HOME[portal]} replace />

  // Links inside the CRM's screens point at CRM addresses; keep people inside their portal.
  const go = (to: string) => {
    const [pathname, query = ''] = to.split('?')
    const inPortal =
      portalOfPath(pathname) === 'admin'
        ? (toPortalPath(portal, pathname) ?? portalNoAccess(portal))
        : pathname
    navigate(query ? `${inPortal}?${query}` : inPortal)
  }

  let body: ReactNode
  const crm = toCrmPath(path)
  if (path === portalNoAccess(portal)) body = <ForbiddenScreen />
  else if (crm === undefined) body = <NotFoundScreen />
  else if (crm === null) body = <NotYetAvailable />
  else if (!canAccess(profile.role, crm)) body = <ForbiddenScreen />
  else {
    body = (
      <Suspense fallback={<PageLoading />}>
        <Outlet />
      </Suspense>
    )
  }

  return (
    <AppLayout
      currentPath={location.pathname}
      navItems={portalNav(portal, profile.role)}
      onNavigate={go}
      onSignOut={() => void signOut()}
      userName={profile.full_name || profile.email || undefined}
      roleLabel={ROLE_LABEL[profile.role]}
      role={profile.role}
      portalBadge={portal === 'employee' ? 'Employee' : 'Tenant'}
      unread={unread.data ?? 0}
    >
      <p className="sr-only">{PORTAL_NAME[portal]}</p>
      {body}
    </AppLayout>
  )
}

/** Pages that belong to a later phase (buying electricity, tokens). Says so plainly. */
function NotYetAvailable() {
  return (
    <Card className="mx-auto mt-8 max-w-lg text-center">
      <h1 className="mb-2 text-headline-md font-semibold">Not available yet</h1>
      <p className="text-on-surface-variant">
        Buying electricity and viewing tokens will open here once Umbane is connected to a certified
        vending provider. Until then, please buy electricity through your usual vendor.
      </p>
    </Card>
  )
}

function PageLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-on-surface-variant">
      <Spinner size={20} label="Loading page" />
      <span aria-hidden="true">Loading…</span>
    </div>
  )
}
