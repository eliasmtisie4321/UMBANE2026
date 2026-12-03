import { formatDateTime } from '@/utils/format'

/** Electricity dashboards, alerts and balances (docs/ELECTRICITY.md, migration 20261203000023). */

export type AlertKind =
  | 'low_balance'
  | 'unusual_usage'
  | 'no_purchases'
  | 'vend_failed'
  | 'vend_uncertain'
  | 'sgc_key_expiring'
  | 'tariff_expiring'
  | 'meter_offline'
export type AlertSeverity = 'warning' | 'urgent' | 'critical'
export type AlertStatus = 'open' | 'acknowledged' | 'resolved'

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  low_balance: 'Low balance',
  unusual_usage: 'Unusual use',
  no_purchases: 'No purchases',
  vend_failed: 'Token not issued',
  vend_uncertain: 'Waiting on provider',
  sgc_key_expiring: 'SGC key expiring',
  tariff_expiring: 'Tariff ending',
  meter_offline: 'Meter offline',
}

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  warning: 'Warning',
  urgent: 'Urgent',
  critical: 'Critical',
}

export const SEVERITY_TONE: Record<AlertSeverity, 'warning' | 'error'> = {
  warning: 'warning',
  urgent: 'error',
  critical: 'error',
}

/** Task categories a follow-up can use (the electricity ones, plus general field maintenance). */
export const ALERT_TASK_CATEGORIES = [
  { value: 'meter_inspection', label: 'Meter inspection' },
  { value: 'meter_fault', label: 'Meter fault investigation' },
  { value: 'meter_reading', label: 'Meter reading collection' },
  { value: 'meter_replacement', label: 'Meter replacement' },
  { value: 'meter_communication', label: 'Meter communication investigation' },
  { value: 'key_change', label: 'Key change' },
  { value: 'electricity_complaint', label: 'Tenant electricity complaint' },
  { value: 'field_maintenance', label: 'Maintenance' },
] as const
export type AlertTaskCategory = (typeof ALERT_TASK_CATEGORIES)[number]['value']

/** Suggests a task category for an alert (a manager can change it). */
export const suggestedTaskCategory = (kind: AlertKind): AlertTaskCategory =>
  kind === 'meter_offline'
    ? 'meter_communication'
    : kind === 'sgc_key_expiring'
      ? 'key_change'
      : kind === 'low_balance' || kind === 'no_purchases'
        ? 'meter_reading'
        : 'meter_inspection'

export interface AlertRow {
  id: string
  kind: AlertKind
  severity: AlertSeverity
  status: AlertStatus
  title: string
  detail: string | null
  meterId: string | null
  propertyName: string | null
  customerName: string | null
  taskId: string | null
  taskStatus: string | null
  taskReference: string | null
  firstSeenAt: string
  lastSeenAt: string
}

export interface AlertSettings {
  enabled: boolean
  warningDays: number
  urgentDays: number
  criticalDays: number
  unusualPercent: number
  noPurchaseDays: number
  expiryDays: number
  lastRunAt?: string | null
  lastResult?: {
    checked?: number
    done?: number
    skipped?: number
    failed?: number
    resolved?: number
    error?: string
  } | null
}

export type AlertThresholds = Omit<AlertSettings, 'lastRunAt' | 'lastResult'>

export interface ElectricityOverview {
  meters: number
  prepaidActive: number
  creditActive: number
  modeNotSet: number
  salesMonth: number
  unitsMonth: number
  sales12Months: number
  units12Months: number
  lowBalance: number
  balancesKnown: number
  failedVends: number
  pendingVends: number
  pendingMaintenance: number
  expiringKeys: number
  tariffsActive: number
  tariffIssues: number
  communication: { online: number; offline: number; unknown: number; notApplicable: number }
  alertsOpen: number
  months: Array<{ month: string; sales: number; units: number; kwh: number; failed: number }>
  byProperty: Array<{ name: string; sales: number; units: number | null }>
  alerts: AlertRow[]
  settings: AlertSettings
}

export type BalanceSource = 'remote' | 'employee' | 'tenant'

/** Where a balance came from, in words a tenant understands. */
export const BALANCE_SOURCE_LABEL: Record<BalanceSource, string> = {
  remote: 'Reported by the meter',
  employee: 'Read at the meter by our team',
  tenant: 'Submitted by you (not yet checked)',
}

export interface TenantMeter {
  meterId: string
  serialNumber: string
  stsMeterNumber: string | null
  paymentMode: 'prepaid' | 'credit' | null
  status: string
  communicationStatus: string | null
  propertyName: string | null
  propertyAddress: string | null
  propertyCity: string | null
  isCurrent: boolean
  latestReadingDate: string | null
  latestReadingKwh: number | null
  latestReadingIsEstimate: boolean | null
  latestReadingMethod: string | null
  balanceKwh: number | null
  balanceRecordedAt: string | null
  balanceSource: BalanceSource | null
  balanceVerified: boolean | null
  avgDailyKwh: number | null
  avgMethod: 'readings' | 'purchases' | null
  estRemainingKwh: number | null
  estDaysRemaining: number | null
  lastPurchaseAt: string | null
  lastPurchaseKwh: number | null
}

export interface TenantElectricity {
  settings: { warningDays: number; urgentDays: number; criticalDays: number }
  meters: TenantMeter[]
  purchases: Array<{
    id: string
    reference: string
    createdAt: string
    amount: number
    units: number | null
    paymentStatus: 'awaiting_payment' | 'paid' | 'failed' | 'cancelled' | 'refunded'
    vendStatus: 'not_started' | 'requested' | 'issued' | 'failed' | 'unknown'
  }>
  alerts: Array<{
    id: string
    kind: AlertKind
    severity: AlertSeverity
    title: string
    detail: string | null
    firstSeenAt: string
  }>
  tickets: Array<{
    id: string
    reference: string
    subject: string
    status: string
    createdAt: string
  }>
}

/** How worried to be about the days left, by the business's thresholds. */
export function balanceLevel(
  days: number | null,
  s: { warningDays: number; urgentDays: number; criticalDays: number },
): AlertSeverity | 'ok' | 'unknown' {
  if (days === null) return 'unknown'
  if (days <= s.criticalDays) return 'critical'
  if (days <= s.urgentDays) return 'urgent'
  if (days <= s.warningDays) return 'warning'
  return 'ok'
}

export interface VendingReportRow {
  id: string
  day: string
  reference: string
  customerName: string | null
  serialNumber: string
  stsMeterNumber: string | null
  propertyName: string
  amount: number
  units: number | null
  paymentStatus: string
  vendStatus: string
  failureReason: string | null
}

export interface VendingReport {
  sales: number
  salesPrior: number
  units: number
  purchases: number
  averagePurchase: number
  issued: number
  failed: number
  pending: number
  refunded: number
  refundedAmount: number
  paymentFailed: number
  months: Array<{ month: string; sales: number; units: number; failed: number }>
  byProperty: Array<{
    id: string
    name: string
    sales: number
    units: number | null
    purchases: number
  }>
  noPurchaseMeters: Array<{
    id: string
    serialNumber: string
    stsMeterNumber: string | null
    propertyName: string
    lastPurchaseAt: string | null
  }>
  lowBalance: Array<{
    id: string
    serialNumber: string
    stsMeterNumber: string | null
    propertyName: string
    estRemainingKwh: number | null
    estDaysRemaining: number | null
    avgDailyKwh: number | null
    balanceRecordedAt: string | null
    balanceSource: BalanceSource | null
  }>
  tariffIssues: Array<{
    id: string
    name: string
    isExpired: boolean
    expiresWithin30Days: boolean
    missingApproval: boolean
    exceedsApproved: boolean
    approvedRatesMissing: boolean
  }>
  revenueProtection: Array<{
    id: string
    kind: AlertKind
    severity: AlertSeverity
    title: string
    detail: string | null
    status: AlertStatus
    firstSeenAt: string
    meterId: string | null
  }>
  properties: Array<{ id: string; name: string }>
  rowCount: number
  rows: VendingReportRow[]
}

/** How fresh a balance is, said plainly: live, delayed, read by staff, or submitted by the tenant. */
export function balanceLabel(
  m: Pick<TenantMeter, 'balanceSource' | 'balanceRecordedAt'>,
  now = Date.now(),
) {
  if (!m.balanceSource || !m.balanceRecordedAt) return null
  const at = formatDateTime(m.balanceRecordedAt)
  if (m.balanceSource === 'remote') {
    const fresh = now - new Date(m.balanceRecordedAt).getTime() < 60 * 60 * 1000
    return fresh ? `Live from the meter (${at})` : `From the meter, delayed: last received ${at}`
  }
  if (m.balanceSource === 'employee') return `Read at the meter by our team on ${at}`
  return `Submitted by you on ${at}, not yet checked by our team`
}
