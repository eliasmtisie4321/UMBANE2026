import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as monitoring from '@/services/electricityMonitoring'
import * as reports from '@/services/reports'
import * as team from '@/services/team'
import {
  balanceLabel,
  balanceLevel,
  type ElectricityOverview,
  type TenantElectricity,
  type VendingReport,
} from '@/types/electricityMonitoring'
import { err, ok } from '@/utils/result'

vi.mock('@/services/electricityMonitoring')
vi.mock('@/services/reports', async (orig) => ({
  ...(await orig<typeof import('@/services/reports')>()),
  getVendingReport: vi.fn(),
}))
vi.mock('@/services/team', async (orig) => ({
  ...(await orig<typeof import('@/services/team')>()),
  listTeam: vi.fn(),
}))

const m = vi.mocked(monitoring)
const months = Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, '0')}-01`,
  sales: i === 11 ? 557 : 0,
  units: i === 11 ? 169 : 0,
  kwh: 300,
  failed: i === 11 ? 1 : 0,
}))

const overview: ElectricityOverview = {
  meters: 12,
  prepaidActive: 8,
  creditActive: 3,
  modeNotSet: 1,
  salesMonth: 557,
  unitsMonth: 169,
  sales12Months: 557,
  units12Months: 169,
  lowBalance: 2,
  balancesKnown: 5,
  failedVends: 1,
  pendingVends: 0,
  pendingMaintenance: 4,
  expiringKeys: 1,
  tariffsActive: 3,
  tariffIssues: 1,
  communication: { online: 2, offline: 1, unknown: 6, notApplicable: 3 },
  alertsOpen: 2,
  months,
  byProperty: [{ name: 'Sunrise Apartments', sales: 557, units: 169 }],
  alerts: [
    {
      id: 'al1',
      kind: 'unusual_usage',
      severity: 'warning',
      status: 'open',
      title: 'Unusual electricity use on meter MTR-0002',
      detail:
        'Recent use is 3.1× the usual daily amount. Worth checking; it may have an ordinary explanation.',
      meterId: 'e2',
      propertyName: 'Karoo Office',
      customerName: 'Thabo Mokoena',
      taskId: null,
      taskStatus: null,
      taskReference: null,
      firstSeenAt: '2026-12-01T06:00:00Z',
      lastSeenAt: '2026-12-03T06:00:00Z',
    },
    {
      id: 'al2',
      kind: 'low_balance',
      severity: 'critical',
      status: 'acknowledged',
      title: 'Low electricity balance on meter 01234567890',
      detail: 'About 2 kWh left (estimate).',
      meterId: 'e1',
      propertyName: 'Sunrise Apartments',
      customerName: 'Cleo Client',
      taskId: 't1',
      taskStatus: 'todo',
      taskReference: 'TSK-00042',
      firstSeenAt: '2026-12-02T06:00:00Z',
      lastSeenAt: '2026-12-03T06:00:00Z',
    },
  ],
  settings: {
    enabled: true,
    warningDays: 7,
    urgentDays: 3,
    criticalDays: 1,
    unusualPercent: 200,
    noPurchaseDays: 0,
    expiryDays: 30,
    lastRunAt: '2026-12-03T04:00:00Z',
    lastResult: { checked: 4, done: 2, skipped: 2, failed: 0, resolved: 1 },
  },
}

const tenant: TenantElectricity = {
  settings: { warningDays: 7, urgentDays: 3, criticalDays: 1 },
  meters: [
    {
      meterId: 'e1',
      serialNumber: 'MTR-0001',
      stsMeterNumber: '01234567890',
      paymentMode: 'prepaid',
      status: 'active',
      communicationStatus: 'unknown',
      propertyName: 'Sunrise Apartments',
      propertyAddress: '12 Long Street',
      propertyCity: 'Cape Town',
      isCurrent: true,
      latestReadingDate: '2026-10-01',
      latestReadingKwh: 1385.25,
      latestReadingIsEstimate: false,
      latestReadingMethod: 'manual',
      balanceKwh: 10,
      balanceRecordedAt: '2026-12-03T07:00:00Z',
      balanceSource: 'tenant',
      balanceVerified: false,
      avgDailyKwh: 3.711,
      avgMethod: 'purchases',
      estRemainingKwh: 10,
      estDaysRemaining: 2.7,
      lastPurchaseAt: '2026-12-03T05:00:00Z',
      lastPurchaseKwh: 10,
    },
  ],
  purchases: [
    {
      id: 'p1',
      reference: 'VND-AL0004',
      createdAt: '2026-12-03T05:00:00Z',
      amount: 30,
      units: 10,
      paymentStatus: 'paid',
      vendStatus: 'issued',
    },
  ],
  alerts: [
    {
      id: 'a1',
      kind: 'low_balance',
      severity: 'urgent',
      title: 'Low electricity balance on meter 01234567890',
      detail: 'About 10 kWh left (estimate).',
      firstSeenAt: '2026-12-03T06:00:00Z',
    },
  ],
  tickets: [],
}

const vending: VendingReport = {
  sales: 557,
  salesPrior: 0,
  units: 169,
  purchases: 5,
  averagePurchase: 111.4,
  issued: 4,
  failed: 1,
  pending: 0,
  refunded: 0,
  refundedAmount: 0,
  paymentFailed: 0,
  months: [{ month: '2026-12-01', sales: 557, units: 169, failed: 1 }],
  byProperty: [{ id: 'd1', name: 'Sunrise Apartments', sales: 557, units: 169, purchases: 5 }],
  noPurchaseMeters: [],
  lowBalance: [],
  tariffIssues: [
    {
      id: 't1',
      name: 'Residential IBT',
      isExpired: false,
      expiresWithin30Days: true,
      missingApproval: false,
      exceedsApproved: false,
      approvedRatesMissing: false,
    },
  ],
  revenueProtection: [
    {
      id: 'al1',
      kind: 'unusual_usage',
      severity: 'warning',
      title: 'Unusual electricity use on meter MTR-0002',
      detail: 'Worth checking; it may have an ordinary explanation.',
      status: 'open',
      firstSeenAt: '2026-12-01T06:00:00Z',
      meterId: 'e2',
    },
  ],
  properties: [{ id: 'd1', name: 'Sunrise Apartments' }],
  rowCount: 1,
  rows: [
    {
      id: 'p5',
      day: '2026-12-02',
      reference: 'VND-AL0005',
      customerName: 'Cleo Client',
      serialNumber: 'MTR-0001',
      stsMeterNumber: '01234567890',
      propertyName: 'Sunrise Apartments',
      amount: 50,
      units: null,
      paymentStatus: 'paid',
      vendStatus: 'failed',
      failureReason: 'Meter blocked',
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  m.getElectricityOverview.mockResolvedValue(ok(overview))
  m.getTenantElectricity.mockResolvedValue(ok(tenant))
  m.acknowledgeAlert.mockResolvedValue(ok(null))
  m.resolveAlert.mockResolvedValue(ok(null))
  m.createAlertTask.mockResolvedValue(ok('t9'))
  m.submitBalance.mockResolvedValue(ok(null))
  m.saveAlertSettings.mockResolvedValue(ok(null))
  m.runAlertCheck.mockResolvedValue(ok({ checked: 4, done: 1, skipped: 3, failed: 0, resolved: 2 }))
  vi.mocked(reports.getVendingReport).mockResolvedValue(ok(vending))
  vi.mocked(team.listTeam).mockResolvedValue(
    ok([
      {
        id: 'a3',
        employeeCode: null,
        fullName: 'Sam Staff',
        email: null,
        phone: null,
        role: 'staff',
        department: null,
        jobTitle: null,
        employmentStatus: 'active',
        isActive: true,
        startDate: null,
        reportsTo: null,
        reportsToName: null,
        activeTasks: 0,
      },
    ] as never),
  )
})

describe('estimates and labels', () => {
  it('rates the days left by the business thresholds', () => {
    const s = { warningDays: 7, urgentDays: 3, criticalDays: 1 }
    expect(balanceLevel(null, s)).toBe('unknown')
    expect(balanceLevel(0.5, s)).toBe('critical')
    expect(balanceLevel(2.7, s)).toBe('urgent')
    expect(balanceLevel(6, s)).toBe('warning')
    expect(balanceLevel(20, s)).toBe('ok')
  })

  it('says whether a balance is live, delayed, read by staff or submitted by the tenant', () => {
    const now = Date.parse('2026-12-03T08:00:00Z')
    expect(
      balanceLabel({ balanceSource: 'remote', balanceRecordedAt: '2026-12-03T07:30:00Z' }, now),
    ).toMatch(/^Live/)
    expect(
      balanceLabel({ balanceSource: 'remote', balanceRecordedAt: '2026-12-02T07:30:00Z' }, now),
    ).toMatch(/delayed/)
    expect(
      balanceLabel({ balanceSource: 'employee', balanceRecordedAt: '2026-12-02T07:30:00Z' }, now),
    ).toMatch(/our team/)
    expect(
      balanceLabel({ balanceSource: 'tenant', balanceRecordedAt: '2026-12-02T07:30:00Z' }, now),
    ).toMatch(/not yet checked/)
    expect(balanceLabel({ balanceSource: null, balanceRecordedAt: null }, now)).toBeNull()
  })
})

describe('Electricity Dashboard', () => {
  it('shows real figures and open alerts to managers', async () => {
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    expect(
      await screen.findByRole('heading', { name: 'Electricity Dashboard' }),
    ).toBeInTheDocument()
    const summary = screen.getByRole('region', { name: 'Electricity summary' })
    expect(within(summary).getByText(/8 prepaid and 3 credit in service/)).toBeInTheDocument()
    expect(within(summary).getByText('Low balance (estimated)')).toBeInTheDocument()
    expect(within(summary).getByText('2 of 3')).toBeInTheDocument()
    expect(screen.getByText('Unusual electricity use on meter MTR-0002')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'TSK-00042' })).toHaveAttribute('href', '/tasks/t1')
  })

  it('acknowledges an alert', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    await user.click(await screen.findByRole('button', { name: 'Acknowledge' }))
    expect(m.acknowledgeAlert).toHaveBeenCalledWith('al1')
    expect(await screen.findByText(/Acknowledged: Unusual/)).toBeInTheDocument()
  })

  it('creates a follow-up task, suggesting the kind of work', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    await user.click((await screen.findAllByRole('button', { name: 'Create task' }))[0])
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Type of work')).toHaveValue('meter_inspection')
    await user.selectOptions(await within(dialog).findByLabelText('Assign to'), 'a3')
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }))
    await waitFor(() =>
      expect(m.createAlertTask).toHaveBeenCalledWith('al1', {
        assignedTo: 'a3',
        category: 'meter_inspection',
        dueDate: null,
        notes: '',
      }),
    )
  })

  it('needs a note to resolve an alert', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    await user.click((await screen.findAllByRole('button', { name: 'Resolve' }))[0])
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Resolve' }))
    expect(
      within(dialog).getByText('Say what was done before resolving the alert.'),
    ).toBeInTheDocument()
    expect(m.resolveAlert).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText('What was done'), 'Meter replaced')
    await user.click(within(dialog).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(m.resolveAlert).toHaveBeenCalledWith('al1', 'Meter replaced'))
  })

  it('runs the check now and reports what it found', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    await user.click(await screen.findByRole('button', { name: 'Run check now' }))
    expect(
      await screen.findByText('Check finished: 1 new or worse, 2 cleared.'),
    ).toBeInTheDocument()
    expect(m.getElectricityOverview).toHaveBeenCalledTimes(2)
  })

  it('saves the alert thresholds, checking them first', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    expect(
      await screen.findByText(/Last check .*4 conditions found, 1 cleared/),
    ).toBeInTheDocument()
    const warn = screen.getByLabelText('Warn when days left')
    await user.clear(warn)
    await user.type(warn, '40')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(
      screen.getByText(/Warn when days left: enter a whole number from 1 to 30/),
    ).toBeInTheDocument()
    expect(m.saveAlertSettings).not.toHaveBeenCalled()
    await user.clear(warn)
    await user.type(warn, '10')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() =>
      expect(m.saveAlertSettings).toHaveBeenCalledWith({
        enabled: true,
        warningDays: 10,
        urgentDays: 3,
        criticalDays: 1,
        unusualPercent: 200,
        noPurchaseDays: 0,
        expiryDays: 30,
      }),
    )
  })

  it('keeps staff out', () => {
    renderAt(<App />, signedInAs('staff'), '/electricity/overview')
    expect(screen.queryByRole('heading', { name: 'Electricity Dashboard' })).not.toBeInTheDocument()
    expect(m.getElectricityOverview).not.toHaveBeenCalled()
  })

  it('shows an error when the dashboard cannot load', async () => {
    m.getElectricityOverview.mockResolvedValue(
      err({ code: 'network', message: 'Cannot reach the server.' }),
    )
    renderAt(<App />, signedInAs('manager'), '/electricity/overview')
    expect(await screen.findByText(/Cannot reach the server/)).toBeInTheDocument()
  })
})

describe('Tenant electricity usage', () => {
  it('labels the balance and estimates and warns before it runs out', async () => {
    renderAt(<App />, signedInAs('client'), '/tenant/consumption')
    expect(await screen.findByRole('heading', { name: 'Electricity Usage' })).toBeInTheDocument()
    expect(screen.getByText(/Submitted by you on .*not yet checked/)).toBeInTheDocument()
    expect(screen.getAllByText('Estimate')).toHaveLength(2)
    expect(screen.getByText('From your purchases over the last 90 days')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      /run out in about 2.7 days.*This is an estimate/,
    )
    expect(screen.getByText(/actual reading/)).toBeInTheDocument()
    expect(screen.getByText('Low electricity balance on meter 01234567890')).toBeInTheDocument()
  })

  it('lets the tenant submit what their meter shows', async () => {
    const user = userEvent.setup()
    renderAt(<App />, signedInAs('client'), '/tenant/consumption')
    await user.type(await screen.findByLabelText('Units left (kWh)'), '85.4')
    await user.click(screen.getByRole('button', { name: 'Save reading' }))
    await waitFor(() => expect(m.submitBalance).toHaveBeenCalledWith('e1', 85.4))
    expect(await screen.findByText(/Your reading has been saved/)).toBeInTheDocument()
  })

  it('says so when no meter is linked yet', async () => {
    m.getTenantElectricity.mockResolvedValue(ok({ ...tenant, meters: [], alerts: [] }))
    renderAt(<App />, signedInAs('client'), '/tenant/consumption')
    expect(await screen.findByText(/No electricity meter is linked/)).toBeInTheDocument()
  })
})

describe('Prepaid electricity report', () => {
  it('adds up sales and token delivery, with patterns to investigate', async () => {
    renderAt(<App />, signedInAs('manager'), '/reports/vending')
    expect(
      await screen.findByRole('heading', { name: 'Prepaid electricity report' }),
    ).toBeInTheDocument()
    expect(screen.getByText('80%')).toBeInTheDocument()
    expect(screen.getByText(/None of these is proof of wrongdoing/)).toBeInTheDocument()
    expect(screen.getByText(/Ends within 30 days/)).toBeInTheDocument()
    expect(screen.getByText(/Paid, token not issued \(Meter blocked\)/)).toBeInTheDocument()
  })
})
