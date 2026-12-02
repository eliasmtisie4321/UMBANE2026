import { screen } from '@testing-library/react'
import { useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App from '@/App'
import { makeAuth, renderAt, signedInAs } from '@/auth/authTestUtils'

function Where() {
  const { pathname } = useLocation()
  return <output data-testid="where">{pathname}</output>
}

const open = (auth: Parameters<typeof renderAt>[1], route: string) =>
  renderAt(
    <>
      <App />
      <Where />
    </>,
    auth,
    route,
  )

const where = () => screen.getByTestId('where').textContent

describe('separate portals', () => {
  it('gives employees and tenants their own sign-in pages', () => {
    open(makeAuth(), '/employee/login')
    expect(screen.getByRole('heading', { name: 'Employee Sign In' })).toBeInTheDocument()
  })

  it('sends signed-out visitors to the sign-in page of the portal they tried', () => {
    open(makeAuth(), '/tenant/electricity')
    expect(where()).toBe('/tenant/login')
    expect(screen.getByRole('heading', { name: 'Tenant Sign In' })).toBeInTheDocument()
  })

  it('links each sign-in page to the other portals', () => {
    open(makeAuth(), '/login')
    expect(screen.getByRole('link', { name: 'Employee Portal sign-in' })).toHaveAttribute(
      'href',
      '/employee/login',
    )
    expect(screen.getByRole('link', { name: 'Tenant Portal sign-in' })).toHaveAttribute(
      'href',
      '/tenant/login',
    )
  })

  it('never shows staff the administrator dashboard', () => {
    open(signedInAs('staff'), '/')
    expect(where()).toBe('/employee/dashboard')
    expect(screen.getByRole('link', { name: 'My Tasks' })).toBeInTheDocument()
  })

  it('never shows tenants the administrator dashboard', () => {
    open(signedInAs('client'), '/')
    expect(where()).toBe('/tenant/dashboard')
    expect(screen.getByRole('link', { name: 'Buy Electricity' })).toBeInTheDocument()
  })

  it('keeps an employee in their portal when they follow a CRM link', () => {
    open(signedInAs('staff'), '/tasks')
    expect(where()).toBe('/employee/tasks')
  })

  it('shows no access, inside the portal, for areas outside it', () => {
    open(signedInAs('staff'), '/settings')
    expect(where()).toBe('/employee/no-access')
    expect(screen.getByRole('heading', { name: /do not have access/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()
  })

  it('keeps tenants out of the employee portal', () => {
    open(signedInAs('client'), '/employee/tasks')
    expect(where()).toBe('/tenant/dashboard')
  })

  it('keeps employees out of the tenant portal', () => {
    open(signedInAs('staff'), '/tenant/electricity')
    expect(where()).toBe('/employee/meters')
  })

  it('sends administrators back to the CRM', () => {
    open(signedInAs('administrator'), '/employee/tasks')
    expect(where()).toBe('/tasks')
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument()
  })

  it('does not let a tenant open internal pages by typing their portal address', () => {
    open(signedInAs('client'), '/tenant/electricity/maintenance')
    expect(screen.getByRole('heading', { name: /do not have access/i })).toBeInTheDocument()
  })

  it('opens Buy Electricity for tenants', async () => {
    open(signedInAs('client'), '/tenant/buy-electricity')
    expect(await screen.findByRole('heading', { name: 'Buy Electricity' })).toBeInTheDocument()
  })

  it('keeps staff out of prepaid transactions', () => {
    open(signedInAs('staff'), '/electricity/purchases')
    expect(screen.queryByRole('heading', { name: 'Prepaid Transactions' })).not.toBeInTheDocument()
  })

  it('shows each portal only its own menu', () => {
    open(signedInAs('client'), '/tenant/dashboard')
    const links = screen.getAllByRole('link').map((l) => l.textContent)
    expect(links).toEqual(expect.arrayContaining(['Home', 'Electricity', 'Report a Problem']))
    expect(links).not.toContain('My Tasks')
    expect(links).not.toContain('Customers')
    expect(links).not.toContain('Settings')
  })

  it('says unknown portal addresses do not exist', () => {
    open(signedInAs('staff'), '/employee/nothing-here')
    expect(screen.getByRole('heading', { name: /not found/i })).toBeInTheDocument()
  })
})
