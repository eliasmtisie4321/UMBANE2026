import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as electricity from '@/services/electricity'
import * as maintenanceService from '@/services/maintenance'
import * as meterService from '@/services/meters'
import { meterFixture, readingFixture } from '@/test/fixtures'
import type { SupplyGroup, Tariff } from '@/types/electricity'
import type { UserRole } from '@/types/auth'
import { err, ok } from '@/utils/result'

vi.mock('@/services/electricity', async (orig) => {
  const actual = await orig<typeof import('@/services/electricity')>()
  return {
    ...actual,
    listSupplyGroups: vi.fn(),
    saveSupplyGroup: vi.fn(),
    listTariffs: vi.fn(),
    getTariff: vi.fn(),
    saveTariff: vi.fn(),
    getMeterSupply: vi.fn(),
    updateMeterSupply: vi.fn(),
    listOccupancies: vi.fn(),
    addOccupancy: vi.fn(),
    endOccupancy: vi.fn(),
    uploadElectricityDocument: vi.fn(),
  }
})
vi.mock('@/services/meters')
vi.mock('@/services/maintenance')

const e = vi.mocked(electricity)
const m = vi.mocked(meterService)

const group = (over: Partial<SupplyGroup> = {}): SupplyGroup => ({
  id: 'sg1',
  sgc: '600123',
  utilityName: 'City Power',
  ownership: 'own',
  stsEdition: null,
  keyRevision: 1,
  tariffIndex: '01',
  keyExpiresOn: null,
  authorisationReference: 'NRS-1',
  authorisationDocumentPath: 'b1/supply-groups/x.pdf',
  isDefault: true,
  status: 'active',
  notes: null,
  ...over,
})

const tariff = (over: Partial<Tariff> = {}): Tariff => ({
  id: 't1',
  name: 'Residential IBT',
  provider: 'City Power',
  supplyGroupId: 'sg1',
  supplyGroupSgc: '600123',
  tariffIndex: '01',
  structure: 'inclining_block',
  energyRate: null,
  approvedEnergyRate: null,
  fixedChargeMonthly: 0,
  approvedFixedChargeMonthly: 0,
  vatTreatment: 'inclusive',
  effectiveFrom: '2026-07-01',
  effectiveTo: null,
  approvalReference: null,
  approvalDocumentPath: null,
  status: 'active',
  notes: null,
  blocks: [
    { unitsUpTo: 350, rate: 2.1, approvedRate: 2.2 },
    { unitsUpTo: null, rate: 3.4, approvedRate: 3.3 },
  ],
  compliance: {
    isExpired: false,
    expiresWithin30Days: false,
    missingApproval: true,
    exceedsApproved: true,
    approvedRatesMissing: false,
  },
  ...over,
})

const open = (route: string, role: UserRole = 'manager') =>
  renderAt(<App />, signedInAs(role), route)

beforeEach(() => {
  vi.resetAllMocks()
  e.listSupplyGroups.mockResolvedValue(ok([group()]))
  e.listTariffs.mockResolvedValue(ok([tariff()]))
  e.getTariff.mockResolvedValue(ok(tariff()))
  e.getMeterSupply.mockResolvedValue(
    ok({
      paymentMode: 'prepaid',
      stsMeterNumber: '04123456789',
      supplyGroupId: 'sg1',
      tariffId: 't1',
      keyRevision: 1,
      tariffIndex: '01',
      communicationStatus: 'online',
      lastRemoteReadingAt: null,
    }),
  )
  e.listOccupancies.mockResolvedValue(ok([]))
  m.getMeter.mockResolvedValue(ok(meterFixture()))
  m.getReadings.mockResolvedValue(ok({ rows: [readingFixture()], total: 1 }))
  m.getMeterConsumption.mockResolvedValue(ok([]))
  vi.mocked(maintenanceService.getMeterMaintenance).mockResolvedValue(ok([]))
})

describe('supply groups', () => {
  it('lists SGCs with their authorisation and status', async () => {
    open('/electricity/supply-groups')
    const row = (await screen.findByText('600123')).closest('tr')!
    expect(within(row).getByText('City Power')).toBeInTheDocument()
    expect(within(row).getByText('Default')).toBeInTheDocument()
    expect(within(row).getByText('Active')).toBeInTheDocument()
    expect(screen.getByText(/never stores STS key material/)).toBeInTheDocument()
  })

  it('will not activate a supply group without its authorisation', async () => {
    e.listSupplyGroups.mockResolvedValue(ok([]))
    open('/electricity/supply-groups')
    await userEvent.click(await screen.findByRole('button', { name: /Register Supply Group/ }))
    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Supply group code'), '600999')
    await userEvent.type(within(dialog).getByLabelText('Utility or provider'), 'Council')
    await userEvent.selectOptions(within(dialog).getByLabelText('Status'), 'active')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText(/before activating/)).toBeInTheDocument()
    expect(e.saveSupplyGroup).not.toHaveBeenCalled()
  })

  it('registers a pending supply group', async () => {
    e.listSupplyGroups.mockResolvedValue(ok([]))
    e.saveSupplyGroup.mockResolvedValue(ok({ id: 'sg2' }))
    open('/electricity/supply-groups')
    await userEvent.click(await screen.findByRole('button', { name: /Register Supply Group/ }))
    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Supply group code'), '12345')
    await userEvent.type(within(dialog).getByLabelText('Utility or provider'), 'Council')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('An SGC is six digits.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Supply group code'), '6')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(e.saveSupplyGroup).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ sgc: '123456', utilityName: 'Council', status: 'pending' }),
      ),
    )
    expect(await screen.findByText('Supply group 123456 saved.')).toBeInTheDocument()
  })

  it('is for managers and administrators only', async () => {
    open('/electricity/supply-groups', 'staff')
    expect(await screen.findByRole('heading', { name: /do not have access/i })).toBeInTheDocument()
  })
})

describe('tariffs', () => {
  it('shows each tariff with its compliance flags', async () => {
    open('/electricity/tariffs')
    const row = (await screen.findByRole('link', { name: 'Residential IBT' })).closest('tr')!
    expect(within(row).getByText('Charged above approved')).toBeInTheDocument()
    expect(within(row).getByText('Approval missing')).toBeInTheDocument()
  })

  it('needs the VAT treatment stated, never assumed', async () => {
    open('/electricity/tariffs/new')
    await userEvent.type(await screen.findByLabelText('Name'), 'Business flat')
    await userEvent.type(screen.getByLabelText('Electricity provider'), 'Eskom')
    await userEvent.type(screen.getByLabelText('Effective from'), '2026-07-01')
    await userEvent.type(screen.getByLabelText('Charged energy rate (R per kWh)'), '2.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save Tariff' }))
    expect(screen.getByText(/Choose how VAT applies, as stated/)).toBeInTheDocument()
    expect(e.saveTariff).not.toHaveBeenCalled()
  })

  it('checks the blocks before saving an inclining-block tariff', async () => {
    e.saveTariff.mockResolvedValue(ok({ id: 't9' }))
    open('/electricity/tariffs/new')
    await userEvent.type(await screen.findByLabelText('Name'), 'Homes')
    await userEvent.type(screen.getByLabelText('Electricity provider'), 'Eskom')
    await userEvent.type(screen.getByLabelText('Effective from'), '2026-07-01')
    await userEvent.selectOptions(screen.getByLabelText('VAT treatment'), 'inclusive')
    await userEvent.selectOptions(screen.getByLabelText('Structure'), 'inclining_block')
    await userEvent.type(screen.getByLabelText('Block 1: up to (kWh)'), '350')
    await userEvent.type(screen.getByLabelText('Charged (R/kWh)'), '2.1')
    await userEvent.click(screen.getByRole('button', { name: 'Save Tariff' }))
    expect(screen.getByText(/The last block must be open-ended/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Add block/ }))
    await userEvent.type(screen.getAllByLabelText('Charged (R/kWh)')[1], '3.4')
    await userEvent.click(screen.getByRole('button', { name: 'Save Tariff' }))
    await waitFor(() =>
      expect(e.saveTariff).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          structure: 'inclining_block',
          vatTreatment: 'inclusive',
          blocks: [
            { unitsUpTo: 350, rate: 2.1, approvedRate: null },
            { unitsUpTo: null, rate: 3.4, approvedRate: null },
          ],
        }),
      ),
    )
    expect(await screen.findByText('Tariff saved.')).toBeInTheDocument()
  })

  it('shows the database’s reason when it refuses', async () => {
    e.saveTariff.mockResolvedValue(
      err({
        code: 'conflict',
        field: 'name',
        message: 'A tariff with this name already starts on this date.',
      }),
    )
    open('/electricity/tariffs/t1')
    await userEvent.click(await screen.findByRole('button', { name: 'Save Tariff' }))
    expect(
      await screen.findByText('A tariff with this name already starts on this date.'),
    ).toBeInTheDocument()
  })
})

describe('a meter’s supply details and occupancy', () => {
  it('shows staff the STS details without letting them change them', async () => {
    open('/electricity-meters/m1', 'staff')
    expect(await screen.findByText('04123456789')).toBeInTheDocument()
    expect(await screen.findByText('600123 · City Power')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit supply details/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Record move-in/ })).toBeNull()
  })

  it('never shows tenants the supply or occupancy panels', async () => {
    open('/electricity-meters/m1', 'client')
    expect(await screen.findByRole('heading', { name: 'MTR-0001' })).toBeInTheDocument()
    expect(screen.queryByText('Supply and STS')).toBeNull()
    expect(screen.queryByText('Tenant occupancy')).toBeNull()
    expect(e.getMeterSupply).not.toHaveBeenCalled()
  })

  it('lets a manager check an STS number before saving', async () => {
    e.updateMeterSupply.mockResolvedValue(ok({ id: 'm1' }))
    open('/electricity-meters/m1')
    await userEvent.click(await screen.findByRole('button', { name: /Edit supply details/ }))
    const dialog = screen.getByRole('dialog')
    const sts = within(dialog).getByLabelText('STS meter number')
    await userEvent.clear(sts)
    await userEvent.type(sts, '123')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('An STS meter number is 11 or 13 digits.')).toBeInTheDocument()
    await userEvent.clear(sts)
    await userEvent.type(sts, '04123456780')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(e.updateMeterSupply).toHaveBeenCalledWith(
        'm1',
        expect.objectContaining({ stsMeterNumber: '04123456780', tariffId: 't1' }),
      ),
    )
  })

  it('records move-outs and keeps the history', async () => {
    e.listOccupancies.mockResolvedValue(
      ok([
        {
          id: 'o1',
          meterId: 'm1',
          propertyId: 'p1',
          customerId: 'c9',
          customerName: 'Tina Tenant',
          startsOn: '2026-10-15',
          endsOn: null,
          status: 'active',
          notes: null,
        },
      ]),
    )
    e.endOccupancy.mockResolvedValue(ok({ id: 'o1' }))
    open('/electricity-meters/m1')
    const row = (await screen.findByText('Tina Tenant')).closest('tr')!
    expect(within(row).getByText('Current')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Record move-in/ })).toBeNull()
    await userEvent.click(within(row).getByRole('button', { name: /Record move-out/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/history are kept/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(e.endOccupancy).toHaveBeenCalledWith('o1', expect.any(String)))
  })
})
