import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as meterService from '@/services/meters'
import * as maintenanceService from '@/services/maintenance'
import { ok } from '@/utils/result'
import MeterDetailScreen from './MeterDetailScreen'

vi.mock('@/services/meters')
vi.mock('@/services/maintenance')
vi.mock('@/components/meters/ConsumptionPanel', () => ({
  ConsumptionPanel: () => <div>Consumption chart</div>,
}))
vi.mock('@/components/meters/MaintenanceDialog', () => ({
  MaintenanceDialog: () => null,
}))
vi.mock('@/components/meters/RetireDialog', () => ({
  RetireDialog: () => null,
}))

const meters = vi.mocked(meterService)
const maintenance = vi.mocked(maintenanceService)

const meter = {
  id: 'meter-1',
  serialNumber: 'MTR-0001',
  meterType: 'smart_prepaid' as const,
  category: 'residential_sub' as const,
  status: 'active' as const,
  installedOn: '2026-01-01',
  location: 'Kitchen cupboard',
  installerName: 'Internal Technician',
  notes: 'Internal meter inspection note',
  retiredOn: null,
  retiredReason: null,
  replacedById: null,
  propertyId: 'property-1',
  propertyName: 'Tenant home',
  propertyAddress: '12 Example Street, Pretoria',
  propertyReference: 'PROP-001',
  customerId: 'customer-1',
  customerName: 'Tenant User',
}

const reading = {
  id: 'reading-1',
  readingDate: '2026-11-30',
  readingValue: 1200,
  isEstimate: false,
  method: 'manual' as const,
  notes: 'Internal reading note',
  flag: null,
  recordedByName: 'Internal Reader',
  previousDate: '2026-10-30',
  previousValue: 1100,
  consumption: 100,
  days: 31,
  consumptionIsEstimate: false,
}

const open = (role: 'client' | 'administrator') =>
  renderAt(
    <Routes>
      <Route path="/electricity-meters/:id" element={<MeterDetailScreen />} />
    </Routes>,
    signedInAs(role),
    '/electricity-meters/meter-1',
  )

beforeEach(() => {
  vi.clearAllMocks()
  meters.getMeter.mockResolvedValue(ok(meter))
  meters.getReadings.mockResolvedValue(ok({ rows: [reading], total: 1 }))
  maintenance.getMeterMaintenance.mockResolvedValue(ok([]))
  meters.getMeterConsumption.mockResolvedValue(ok([]))
  meters.deleteReading.mockResolvedValue(ok(undefined))
})

describe('tenant meter detail privacy', () => {
  it('shows meter and consumption information without internal staff details', async () => {
    open('client')
    expect(await screen.findByRole('heading', { name: 'MTR-0001' })).toBeInTheDocument()
    expect(screen.getByText('Kitchen cupboard')).toBeInTheDocument()
    expect(await screen.findByText('1,200 kWh')).toBeInTheDocument()
    expect(screen.queryByText('Internal Technician')).not.toBeInTheDocument()
    expect(screen.queryByText('Internal meter inspection note')).not.toBeInTheDocument()
    expect(screen.queryByText('Internal Reader')).not.toBeInTheDocument()
    expect(screen.queryByText('Internal reading note')).not.toBeInTheDocument()
    expect(screen.queryByText('Manual field capture')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Maintenance history' })).not.toBeInTheDocument()
  })

  it('keeps operational details visible to administrators', async () => {
    open('administrator')
    expect(await screen.findByText('Internal Technician')).toBeInTheDocument()
    expect(screen.getByText('Internal meter inspection note')).toBeInTheDocument()
    expect(await screen.findByText('Internal Reader')).toBeInTheDocument()
    expect(screen.getByText('Internal reading note')).toBeInTheDocument()
    expect(screen.getByText('Manual field capture')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Maintenance history' })).toBeInTheDocument()
  })
})
