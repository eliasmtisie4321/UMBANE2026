import { describe, expect, it } from 'vitest'
import { landingFor, portalFor, portalOfPath, toCrmPath, toPortalPath } from './portals'

describe('which portal a role uses', () => {
  it('keeps the four existing roles: administrators and managers run the CRM', () => {
    expect(portalFor('administrator')).toBe('admin')
    expect(portalFor('manager')).toBe('admin')
    expect(portalFor('staff')).toBe('employee')
    expect(portalFor('client')).toBe('tenant')
  })

  it('tells portals apart by address', () => {
    expect(portalOfPath('/employee/tasks')).toBe('employee')
    expect(portalOfPath('/tenant')).toBe('tenant')
    expect(portalOfPath('/tenants')).toBe('admin')
    expect(portalOfPath('/customers')).toBe('admin')
  })
})

describe('portal addresses and CRM pages', () => {
  it('maps portal pages, and pages below them, onto the CRM', () => {
    expect(toCrmPath('/employee/dashboard')).toBe('/')
    expect(toCrmPath('/employee/tasks/t1')).toBe('/tasks/t1')
    expect(toCrmPath('/employee/readings')).toBe('/electricity-meters/readings/new')
    expect(toCrmPath('/employee/maintenance')).toBe('/electricity-meters/maintenance')
    expect(toCrmPath('/tenant/electricity/m1')).toBe('/electricity-meters/m1')
    expect(toCrmPath('/tenant/profile')).toBe('/account/security')
  })

  it('maps the buying pages, and knows nothing of other addresses', () => {
    expect(toCrmPath('/tenant/buy-electricity')).toBe('/electricity/buy')
    expect(toCrmPath('/tenant/tokens')).toBe('/electricity/purchases')
    expect(toCrmPath('/tenant/consumption')).toBe('/electricity/usage')
    expect(toCrmPath('/tenant/settings')).toBeUndefined()
    expect(toCrmPath('/employee/reports')).toBeUndefined()
  })

  it('finds a CRM page in a portal, the most specific match first', () => {
    expect(toPortalPath('employee', '/')).toBe('/employee/dashboard')
    expect(toPortalPath('employee', '/tasks/t1/edit')).toBe('/employee/tasks/t1/edit')
    expect(toPortalPath('employee', '/electricity-meters/maintenance')).toBe(
      '/employee/maintenance',
    )
    expect(toPortalPath('employee', '/electricity-meters/m1')).toBe('/employee/meters/m1')
    expect(toPortalPath('tenant', '/support-tickets/new')).toBe('/tenant/support/new')
    expect(toPortalPath('tenant', '/sales-orders/o1')).toBe('/tenant/transactions/o1')
  })

  it('has no page for CRM areas outside the portal', () => {
    expect(toPortalPath('employee', '/settings')).toBeUndefined()
    expect(toPortalPath('employee', '/reports')).toBeUndefined()
    expect(toPortalPath('tenant', '/customers')).toBeUndefined()
    expect(toPortalPath('tenant', '/tasks')).toBeUndefined()
  })

  it('round-trips every portal page', () => {
    for (const path of ['/employee/tasks/t1', '/employee/meters/m1', '/tenant/support/s1']) {
      const portal = portalOfPath(path) as 'employee' | 'tenant'
      expect(toPortalPath(portal, toCrmPath(path)!)).toBe(path)
    }
  })
})

describe('where people land after signing in', () => {
  it('sends each role to its own dashboard by default', () => {
    expect(landingFor('administrator')).toBe('/')
    expect(landingFor('manager')).toBe('/')
    expect(landingFor('staff')).toBe('/employee/dashboard')
    expect(landingFor('client')).toBe('/tenant/dashboard')
  })

  it('returns people to the page they asked for in their own portal', () => {
    expect(landingFor('staff', '/employee/tasks/t1')).toBe('/employee/tasks/t1')
    expect(landingFor('client', '/tenant/support')).toBe('/tenant/support')
    expect(landingFor('manager', '/customers/c1')).toBe('/customers/c1')
  })

  it('never lands anyone in another portal', () => {
    expect(landingFor('client', '/employee/tasks')).toBe('/tenant/dashboard')
    expect(landingFor('staff', '/tenant/dashboard')).toBe('/employee/dashboard')
    expect(landingFor('administrator', '/employee/dashboard')).toBe('/')
    expect(landingFor('staff', '/')).toBe('/employee/dashboard')
    expect(landingFor('staff', '/settings')).toBe('/employee/dashboard')
  })

  it('opens a CRM link at the same page in the person’s portal', () => {
    expect(landingFor('staff', '/tasks/t1')).toBe('/employee/tasks/t1')
    expect(landingFor('client', '/support-tickets/s1')).toBe('/tenant/support/s1')
  })
})
