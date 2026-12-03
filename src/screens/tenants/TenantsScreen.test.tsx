import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as tenants from '@/services/tenants'
import type { TenantList } from '@/types/tenants'
import { err, ok } from '@/utils/result'

vi.mock('@/services/tenants')
const listTenants = vi.mocked(tenants.listTenants)

const list: TenantList = {
  total: 3,
  withPortal: 1,
  withoutHome: 2,
  rows: [
    {
      id: 'c1',
      name: 'Cleo Client',
      email: 'client1@umbane.test',
      phone: '+27820000001',
      status: 'active',
      portal: 'linked',
      propertyId: null,
      propertyName: null,
      meterId: null,
      serialNumber: null,
      stsMeterNumber: null,
      startsOn: null,
      pastHomes: 1,
    },
    {
      id: 'c2',
      name: 'Thabo Mokoena',
      email: 'thabo@example.test',
      phone: null,
      status: 'active',
      portal: 'invited',
      propertyId: 'd2',
      propertyName: 'Karoo Office',
      meterId: 'e2',
      serialNumber: 'MTR-0002',
      stsMeterNumber: '01234567890',
      startsOn: '2026-11-03',
      pastHomes: 0,
    },
    {
      id: 'c3',
      name: 'Nomsa Dlamini',
      email: null,
      phone: null,
      status: 'inactive',
      portal: 'none',
      propertyId: null,
      propertyName: null,
      meterId: null,
      serialNumber: null,
      stsMeterNumber: null,
      startsOn: null,
      pastHomes: 0,
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  listTenants.mockResolvedValue(ok(list))
})

describe('Tenant management', () => {
  it('lists every tenant with their home, meter, move-in date and portal account', async () => {
    renderAt(<App />, signedInAs('manager'), '/tenants')
    expect(await screen.findByRole('heading', { name: 'Tenants' })).toBeInTheDocument()
    expect(
      screen.getByText('3 tenants · 1 with a portal account · 2 without a current home'),
    ).toBeInTheDocument()
    const table = screen.getByRole('table', { name: 'Tenants' })
    const thabo = within(table).getByRole('link', { name: 'Thabo Mokoena' }).closest('tr')!
    expect(within(thabo).getByRole('link', { name: 'Karoo Office' })).toHaveAttribute(
      'href',
      '/properties/d2',
    )
    expect(within(thabo).getByRole('link', { name: 'Meter 01234567890' })).toHaveAttribute(
      'href',
      '/electricity-meters/e2',
    )
    expect(within(thabo).getByText('Invited')).toBeInTheDocument()
    expect(within(table).getByText('No current home (moved out)')).toBeInTheDocument()
    expect(within(table).getByRole('link', { name: 'Cleo Client' })).toHaveAttribute(
      'href',
      '/customers/c1',
    )
  })

  it('searches and filters', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/tenants')
    await screen.findByRole('table', { name: 'Tenants' })
    await user.selectOptions(screen.getByLabelText('Portal account'), 'none')
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Nomsa Dlamini' })).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Portal account'), '')
    await user.selectOptions(screen.getByLabelText('Home'), 'housed')
    expect(screen.getAllByRole('row')).toHaveLength(2)
    await user.type(screen.getByLabelText('Search tenants'), 'karoo')
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith('karoo'))
  })

  it('lets administrators add a tenant from here', async () => {
    renderAt(<App />, signedInAs('administrator'), '/tenants')
    expect(await screen.findByRole('link', { name: 'Add Tenant' })).toHaveAttribute(
      'href',
      '/customers/new?tenant=1',
    )
  })

  it('explains what makes a customer a tenant when there are none', async () => {
    listTenants.mockResolvedValue(ok({ total: 0, withPortal: 0, withoutHome: 0, rows: [] }))
    renderAt(<App />, signedInAs('manager'), '/tenants')
    expect(await screen.findByText(/No tenants yet/)).toBeInTheDocument()
  })

  it('shows an error when the list cannot load', async () => {
    listTenants.mockResolvedValue(err({ code: 'network', message: 'Cannot reach the server.' }))
    renderAt(<App />, signedInAs('manager'), '/tenants')
    expect(await screen.findByText(/Cannot reach the server/)).toBeInTheDocument()
  })

  it('keeps staff out', () => {
    renderAt(<App />, signedInAs('staff'), '/tenants')
    expect(screen.queryByRole('heading', { name: 'Tenants' })).not.toBeInTheDocument()
    expect(listTenants).not.toHaveBeenCalled()
  })
})
