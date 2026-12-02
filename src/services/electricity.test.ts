import { describe, expect, it, vi } from 'vitest'
import {
  blockProblems,
  daysUntil,
  isSgc,
  isStsMeterNumber,
  isTariffIndex,
  saveTariff,
  uploadElectricityDocument,
} from './electricity'
import type { DbClient } from './db'
import type { StorageApi } from './storageFiles'
import type { TariffInput } from '@/types/electricity'

describe('electricity validation', () => {
  it('accepts six-digit SGCs, two-digit tariff indexes and 11- or 13-digit STS numbers', () => {
    expect(isSgc('600123')).toBe(true)
    expect(isSgc('60012')).toBe(false)
    expect(isSgc('60012a')).toBe(false)
    expect(isTariffIndex('01')).toBe(true)
    expect(isTariffIndex('1')).toBe(false)
    expect(isStsMeterNumber('04123456789')).toBe(true)
    expect(isStsMeterNumber('0412345678901')).toBe(true)
    expect(isStsMeterNumber('041234567890')).toBe(false)
  })

  it('explains block problems in plain words', () => {
    expect(blockProblems([])).toEqual(['Add at least one block.'])
    expect(
      blockProblems([
        { unitsUpTo: 350, rate: 2, approvedRate: null },
        { unitsUpTo: null, rate: 3, approvedRate: null },
      ]),
    ).toEqual([])
    expect(
      blockProblems([
        { unitsUpTo: 350, rate: 2, approvedRate: null },
        { unitsUpTo: 200, rate: 3, approvedRate: null },
      ]),
    ).toEqual([
      'Block 2: must end above 350 kWh.',
      'The last block must be open-ended (leave "Up to" empty).',
    ])
    expect(
      blockProblems([
        { unitsUpTo: null, rate: 2, approvedRate: null },
        { unitsUpTo: null, rate: 3, approvedRate: null },
      ]),
    ).toEqual(['Block 1: only the last block is open-ended.'])
  })

  it('counts days to a key expiry, negative once passed', () => {
    expect(daysUntil('2026-12-31', '2026-12-01')).toBe(30)
    expect(daysUntil('2026-11-30', '2026-12-01')).toBe(-1)
    expect(daysUntil(null, '2026-12-01')).toBeNull()
  })
})

const tariff: TariffInput = {
  name: 'Residential',
  provider: 'City Power',
  supplyGroupId: null,
  tariffIndex: null,
  structure: 'inclining_block',
  energyRate: 9,
  approvedEnergyRate: 9,
  fixedChargeMonthly: 0,
  approvedFixedChargeMonthly: null,
  vatTreatment: 'inclusive',
  effectiveFrom: '2026-07-01',
  effectiveTo: null,
  approvalReference: null,
  approvalDocumentPath: null,
  status: 'active',
  notes: null,
  blocks: [
    { unitsUpTo: 350, rate: 2.1, approvedRate: 2.2 },
    { unitsUpTo: null, rate: 3.4, approvedRate: null },
  ],
}

describe('saving a tariff', () => {
  it('sends the tariff and its blocks in one call, without a flat rate on a block tariff', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 't1', error: null })
    const result = await saveTariff(null, tariff, { rpc } as unknown as DbClient)
    expect(result).toEqual({ ok: true, data: { id: 't1' } })
    const [, args] = rpc.mock.calls[0]
    expect(rpc).toHaveBeenCalledWith('save_tariff', expect.anything())
    expect(args.p_tariff).toMatchObject({ structure: 'inclining_block', energy_rate: null })
    expect(args.p_blocks).toEqual([
      { units_up_to: 350, rate: 2.1, approved_rate: 2.2 },
      { units_up_to: null, rate: 3.4, approved_rate: null },
    ])
  })

  it('explains the database refusing incomplete blocks', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23514', message: 'tariff_blocks_incomplete' },
    })
    const result = await saveTariff(null, tariff, { rpc } as unknown as DbClient)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.field).toBe('blocks')
      expect(result.error.message).toMatch(/open-ended block/)
    }
  })
})

describe('authorisation documents', () => {
  it('stores documents privately under the business and refuses other file types', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const storage = { from: vi.fn(() => ({ upload })) } as unknown as StorageApi
    const pdf = new File(['x'], 'NRS approval.pdf', { type: 'application/pdf' })
    const r = await uploadElectricityDocument('supply-groups', 'b1', pdf, storage)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data).toMatch(/^b1\/supply-groups\/.+-NRS_approval\.pdf$/)
    expect(storage.from).toHaveBeenCalledWith('electricity-documents')

    const exe = new File(['x'], 'run.exe')
    const bad = await uploadElectricityDocument('tariffs', 'b1', exe, storage)
    expect(bad.ok).toBe(false)
  })
})
