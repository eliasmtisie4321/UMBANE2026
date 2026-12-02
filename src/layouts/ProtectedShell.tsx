import { Suspense, useEffect } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { canAccess, navFor } from '@/auth/permissions'
import { portalFor, portalNoAccess, toPortalPath } from '@/auth/portals'
import { useAuth } from '@/auth/useAuth'
import { FullPageSpinner } from '@/components/FullPageSpinner'
import { Spinner } from '@/components/ui/Spinner'
import { useResource } from '@/hooks/useResource'
import { useNotificationAlerts } from '@/hooks/useNotificationAlerts'
import { flushNotificationEmails, getUnreadCount } from '@/services/notifications'
import { ROLE_LABEL, type Profile } from '@/types/auth'
import ForbiddenScreen from '@/screens/ForbiddenScreen'
import { AppLayout } from './AppLayout'

/**
 * The administrator portal: wraps every CRM route. Redirects to /login when there is no valid
 * session, sends employees and tenants to the same page in their own portal (src/auth/portals.ts),
 * and shows a "no access" page when the role may not open the current path.
 */
export function ProtectedShell() {
  const { status, profile } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <FullPageSpinner />
  if (status !== 'authenticated' || !profile) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  const portal = portalFor(profile.role)
  if (portal !== 'admin') {
    const target = toPortalPath(portal, location.pathname) ?? portalNoAccess(portal)
    // Keep the page's state (e.g. a "saved" notice) and query across the hop into the portal.
    return <Navigate to={target + location.search + location.hash} replace state={location.state} />
  }
  return <SignedInShell profile={profile} />
}

function SignedInShell({ profile }: { profile: Profile }) {
  const { signOut } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  useNotificationAlerts(profile.id)
  // Checked again on every page change, so the count follows what the person has read.
  const unread = useResource(() => getUnreadCount(), `unread-${location.pathname}`)
  // Sends queued notification emails within minutes while anyone is signed in (at most once a
  // minute; see flushNotificationEmails).
  useEffect(() => {
    void flushNotificationEmails()
  }, [location.pathname])

  return (
    <AppLayout
      currentPath={location.pathname}
      navItems={navFor(profile.role)}
      onNavigate={(to) => navigate(to)}
      onSignOut={() => void signOut()}
      userName={profile.full_name || profile.email || undefined}
      roleLabel={ROLE_LABEL[profile.role]}
      role={profile.role}
      unread={unread.data ?? 0}
    >
      {canAccess(profile.role, location.pathname) ? (
        // Each screen is its own download (src/App.tsx), so a page shows this while it arrives.
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      ) : (
        <ForbiddenScreen />
      )}
    </AppLayout>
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
