/** Supply group codes, tariffs, meter STS details and tenant occupancy (docs/ELECTRICITY.md). */

export type SupplyGroupOwnership = 'own' | 'client' | 'council'
export type SupplyGroupStatus = 'pending' | 'active' | 'suspended' | 'inactive'

export interface SupplyGroup {
  id: string
  sgc: string
  utilityName: string
  ownership: SupplyGroupOwnership
  stsEdition: string | null
  keyRevision: number | null
  tariffIndex: string | null
  keyExpiresOn: string | null
  authorisationReference: string | null
  authorisationDocumentPath: string | null
  isDefault: boolean
  status: SupplyGroupStatus
  notes: string | null
}

export type SupplyGroupInput = Omit<SupplyGroup, 'id'>

export type TariffStructure = 'flat' | 'inclining_block'
export type VatTreatment = 'inclusive' | 'exclusive' | 'zero_rated' | 'exempt'
export type TariffStatus = 'draft' | 'active' | 'retired'

export interface TariffBlock {
  /** Monthly kWh at which the block ends; null for the open-ended last block. */
  unitsUpTo: number | null
  /** Rand per kWh charged. */
  rate: number
  /** Rand per kWh approved; null when not yet recorded. */
  approvedRate: number | null
}

export interface TariffCompliance {
  isExpired: boolean
  expiresWithin30Days: boolean
  missingApproval: boolean
  exceedsApproved: boolean
  approvedRatesMissing: boolean
}

export interface Tariff {
  id: string
  name: string
  provider: string
  supplyGroupId: string | null
  supplyGroupSgc: string | null
  tariffIndex: string | null
  structure: TariffStructure
  energyRate: number | null
  approvedEnergyRate: number | null
  fixedChargeMonthly: number
  approvedFixedChargeMonthly: number | null
  vatTreatment: VatTreatment
  effectiveFrom: string
  effectiveTo: string | null
  approvalReference: string | null
  approvalDocumentPath: string | null
  status: TariffStatus
  notes: string | null
  blocks: TariffBlock[]
  compliance: TariffCompliance | null
}

export type TariffInput = Omit<Tariff, 'id' | 'supplyGroupSgc' | 'compliance'>

export type PaymentMode = 'prepaid' | 'credit'
export type CommunicationStatus = 'online' | 'offline' | 'unknown' | 'not_applicable'

/** What decides how a meter is vended and billed. Only managers and administrators change it. */
export interface MeterSupply {
  paymentMode: PaymentMode | null
  stsMeterNumber: string | null
  supplyGroupId: string | null
  tariffId: string | null
  keyRevision: number | null
  tariffIndex: string | null
  communicationStatus: CommunicationStatus
  lastRemoteReadingAt: string | null
}

export type OccupancyStatus = 'active' | 'ended'

export interface Occupancy {
  id: string
  meterId: string
  propertyId: string
  customerId: string
  customerName: string
  startsOn: string
  endsOn: string | null
  status: OccupancyStatus
  notes: string | null
}

export interface OccupancyInput {
  meterId: string
  propertyId: string
  customerId: string
  startsOn: string
  notes: string | null
}
