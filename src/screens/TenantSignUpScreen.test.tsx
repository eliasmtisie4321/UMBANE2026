import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { makeAuth, renderAt, signedInAs } from '@/auth/authTestUtils'
import { err, ok } from '@/utils/result'

const signUpTenant = vi.hoisted(() => vi.fn())
vi.mock('@/services/tenantSignUp', async (orig) => ({
  ...(await orig<typeof import('@/services/tenantSignUp')>()),
  signUpTenant,
}))
const isMyAccountLinked = vi.hoisted(() => vi.fn())
vi.mock('@/services/customerPortal', async (orig) => ({
  ...(await orig<typeof import('@/services/customerPortal')>()),
  isMyAccountLinked,
}))

const type = (label: string, value: string) =>
  userEvent.type(screen.getByLabelText(new RegExp(label)), value)
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Create Account' }))

beforeEach(() => {
  signUpTenant.mockReset()
  signUpTenant.mockResolvedValue(ok(null))
  isMyAccountLinked.mockReset()
  isMyAccountLinked.mockResolvedValue(ok(true))
})

describe('Tenant sign-up', () => {
  it('is reachable from the tenant sign-in page', async () => {
    renderAt(<App />, makeAuth(), '/tenant/login')
    await userEvent.click(screen.getByRole('link', { name: 'Create Account' }))
    expect(
      await screen.findByRole('heading', { name: 'Create your tenant account' }),
    ).toBeInTheDocument()
  })

  it('keeps the request form for the other portals', () => {
    renderAt(<App />, makeAuth(), '/login')
    expect(screen.getByRole('link', { name: 'Create Account' })).toHaveAttribute(
      'href',
      '/create-account',
    )
  })

  it('checks the details before sending anything', async () => {
    renderAt(<App />, makeAuth(), '/tenant/sign-up')
    await type('Email address', 'nope')
    await type('Phone number', '123')
    await submit()
    expect(screen.getByText('Enter your full name.')).toBeInTheDocument()
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument()
    expect(screen.getByText(/Enter a South African number/)).toBeInTheDocument()
    expect(signUpTenant).not.toHaveBeenCalled()
  })

  it('signs up and asks the tenant to check their email', async () => {
    renderAt(<App />, makeAuth(), '/tenant/sign-up')
    await type('Full name', 'Thabo Mokoena')
    await type('Email address', 'thabo@example.test')
    await type('Phone number', '082 000 0002')
    await submit()
    expect(signUpTenant).toHaveBeenCalledWith({
      fullName: 'Thabo Mokoena',
      email: 'thabo@example.test',
      phone: '+27820000002',
    })
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
    expect(screen.getByText('thabo@example.test')).toBeInTheDocument()
  })

  it('shows the server’s answer next to the field it is about', async () => {
    signUpTenant.mockResolvedValue(
      err({ code: 'validation', field: 'email', message: 'Enter a valid email address.' }),
    )
    renderAt(<App />, makeAuth(), '/tenant/sign-up')
    await type('Full name', 'Thabo Mokoena')
    await type('Email address', 'thabo@example.test')
    await submit()
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
  })

  it('says when sign-ups are closed', async () => {
    signUpTenant.mockResolvedValue(
      err({
        code: 'forbidden',
        message: 'Sign-ups are closed. Ask your property manager to invite you.',
      }),
    )
    renderAt(<App />, makeAuth(), '/tenant/sign-up')
    await type('Full name', 'Thabo Mokoena')
    await type('Email address', 'thabo@example.test')
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-ups are closed')
  })

  it('tells a tenant whose account is not linked yet what happens next', async () => {
    isMyAccountLinked.mockResolvedValue(ok(false))
    renderAt(<App />, signedInAs('client'), '/tenant/dashboard')
    expect(await screen.findByText('Your account is waiting to be linked')).toBeInTheDocument()
  })

  it('says nothing about linking once the account is linked', async () => {
    renderAt(<App />, signedInAs('client'), '/tenant/dashboard')
    await screen.findByText(/Help & support/)
    expect(screen.queryByText('Your account is waiting to be linked')).not.toBeInTheDocument()
  })
})
