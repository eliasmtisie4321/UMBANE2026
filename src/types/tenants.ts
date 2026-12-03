/** The tenant list (migration 20261203000025, list_tenants). */

export type TenantPortal = 'linked' | 'invited' | 'invite_expired' | 'none'

export const TENANT_PORTAL_LABEL: Record<TenantPortal, string> = {
  linked: 'Portal account',
  invited: 'Invited',
  invite_expired: 'Invitation expired',
  none: 'No portal account',
}

export const TENANT_PORTAL_TONE: Record<TenantPortal, 'success' | 'warning' | 'neutral'> = {
  linked: 'success',
  invited: 'warning',
  invite_expired: 'warning',
  none: 'neutral',
}

export interface TenantRow {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive'
  portal: TenantPortal
  propertyId: string | null
  propertyName: string | null
  meterId: string | null
  serialNumber: string | null
  stsMeterNumber: string | null
  startsOn: string | null
  pastHomes: number
}

export interface TenantList {
  total: number
  withPortal: number
  withoutHome: number
  rows: TenantRow[]
}
