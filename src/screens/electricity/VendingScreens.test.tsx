import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as vending from '@/services/vending'
import { err, ok } from '@/utils/result'

vi.mock('@/services/vending', async (orig) => {
  const actual = await orig<typeof import('@/services/vending')>()
  return {
    ...actual,
    getVendingConfig: vi.fn(),
    listBuyableMeters: vi.fn(),
    getQuote: vi.fn(),
    startPurchase: vi.fn(),
    listPurchases: vi.fn(),
    getPurchaseStatus: vi.fn(),
    reprintToken: vi.fn(),
    checkPendingVends: vi.fn(),
  }
})

const v = vi.mocked(vending)
const TOKEN = '12345678901234567890'

const purchase = (over: Partial<vending.PurchaseRow> = {}): vending.PurchaseRow => ({
  id: 'p1',
  reference: 'VND-0000000001',
  createdAt: '2026-12-01T10:00:00Z',
  amount: 100,
  units: 40,
  paymentStatus: 'paid',
  vendStatus: 'issued',
  failureReason: null,
  meterNumber: '01234567890',
  customerName: 'Thandi M',
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  v.getVendingConfig.mockResolvedValue(ok({ available: true, missing: [], min: 10, max: 5000 }))
  v.listBuyableMeters.mockResolvedValue(ok([{ id: 'm1', label: '01234567890 · Flat 2' }]))
  v.listPurchases.mockResolvedValue(ok([purchase()]))
})

describe('Buy Electricity', () => {
  it('says plainly when no provider is connected, and offers no way to pay', async () => {
    v.getVendingConfig.mockResolvedValue(
      ok({
        available: false,
        missing: ['a certified electricity vending provider'],
        min: 10,
        max: 5000,
      }),
    )
    renderAt(<App />, signedInAs('client'), '/tenant/buy-electricity')
    expect(await screen.findByRole('heading', { name: 'Not available yet' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pay|quote/i })).not.toBeInTheDocument()
  })

  it('quotes, then sends the tenant to the payment page with one request key', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    v.getQuote.mockResolvedValue(
      ok({
        quote: {
          amount: 100,
          units: 40,
          energyCharge: 86.96,
          fixedCharges: 0,
          debtRecovery: 0,
          vat: 13.04,
        },
      }),
    )
    v.startPurchase.mockResolvedValue(
      ok({ purchaseId: 'p1', reference: 'VND-1', checkoutUrl: 'https://pay.example/c/1' }),
    )
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('client'), '/tenant/buy-electricity')
    await user.selectOptions(await screen.findByLabelText('Meter'), 'm1')
    await user.type(screen.getByLabelText(/Amount/), '100')
    await user.click(screen.getByRole('button', { name: 'Get quote' }))
    expect(await screen.findByText('40 kWh')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Pay/ }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example/c/1'))
    const key = v.startPurchase.mock.calls[0][2]
    expect(key.length).toBeGreaterThanOrEqual(16)
    vi.unstubAllGlobals()
  })

  it('refuses amounts outside the limits before asking for a quote', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('client'), '/tenant/buy-electricity')
    await user.selectOptions(await screen.findByLabelText('Meter'), 'm1')
    await user.type(screen.getByLabelText(/Amount/), '5')
    expect(screen.getByRole('button', { name: 'Get quote' })).toBeDisabled()
    expect(v.getQuote).not.toHaveBeenCalled()
  })
})

describe('My Tokens and Prepaid Transactions', () => {
  it('shows the tenant their token once the provider has issued it', async () => {
    v.getPurchaseStatus.mockResolvedValue(
      ok({
        id: 'p1',
        reference: 'VND-0000000001',
        amount: 100,
        units: 40,
        paymentStatus: 'paid',
        vendStatus: 'issued',
        failureReason: null,
        token: TOKEN,
      }),
    )
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('client'), '/tenant/tokens')
    await user.click(await screen.findByRole('button', { name: 'View token' }))
    expect(await screen.findByText('1234 5678 9012 3456 7890')).toBeInTheDocument()
  })

  it('tells the tenant a paid purchase is still waiting, without a token', async () => {
    v.listPurchases.mockResolvedValue(ok([purchase({ vendStatus: 'unknown', units: null })]))
    v.getPurchaseStatus.mockResolvedValue(
      ok({
        id: 'p1',
        reference: 'VND-0000000001',
        amount: 100,
        units: null,
        paymentStatus: 'paid',
        vendStatus: 'unknown',
        failureReason: null,
        token: null,
      }),
    )
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('client'), '/tenant/tokens')
    expect(await screen.findByText('Paid, checking with provider')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(await screen.findByText(/will not be charged twice/)).toBeInTheDocument()
  })

  it('lets managers see the business purchases and check pending vends, never tokens', async () => {
    v.checkPendingVends.mockResolvedValue(ok({ checked: 2, settled: 1 }))
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/purchases')
    expect(await screen.findByRole('heading', { name: 'Prepaid Transactions' })).toBeInTheDocument()
    expect(screen.getByText('Thandi M')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View token' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check pending vends' }))
    expect(await screen.findByText(/Checked 2 purchase/)).toBeInTheDocument()
    expect(v.getPurchaseStatus).not.toHaveBeenCalled()
  })

  it('shows an error when purchases cannot load', async () => {
    v.listPurchases.mockResolvedValue(err({ code: 'network', message: 'Cannot reach the server.' }))
    renderAt(<App />, signedInAs('manager'), '/electricity/purchases')
    expect(await screen.findByText(/Cannot reach the server/)).toBeInTheDocument()
  })
})
