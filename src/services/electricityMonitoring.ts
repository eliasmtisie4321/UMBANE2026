import type { Result } from '@/types/api'
import type {
  AlertThresholds,
  AlertTaskCategory,
  ElectricityOverview,
  TenantElectricity,
} from '@/types/electricityMonitoring'
import { err, ok } from '@/utils/result'
import { guarded, mapReadError, mapWriteError, type DbClient, type DbError } from './db'
import { camelize } from './reports'

/**
 * Electricity dashboards, alerts and balances. Every figure comes from a database function that
 * checks who is asking (migration 20261203000023); nothing is totalled here.
 */

function mapAlertError(e: DbError, what: string) {
  const m = e.message ?? ''
  if (e.code === '42501')
    return { code: 'forbidden' as const, message: 'This is for managers and administrators.' }
  if (/alert_not_found/.test(m))
    return { code: 'not_found' as const, message: 'This alert no longer exists.' }
  if (/alert_note_required/.test(m))
    return { code: 'validation' as const, message: 'Say what was done before resolving the alert.' }
  if (/alert_task_exists/.test(m))
    return { code: 'conflict' as const, message: 'This alert already has an open follow-up task.' }
  if (/alert_thresholds_in_order/.test(m))
    return {
      code: 'validation' as const,
      message:
        'Warning days must be at least the urgent days, and urgent at least the critical days.',
    }
  if (/alert_check_busy/.test(m))
    return {
      code: 'conflict' as const,
      message: 'The check is already running. Try again in a minute.',
    }
  if (/telemetry_too_old/.test(m))
    return { code: 'validation' as const, message: 'The date must be within the last 30 days.' }
  if (/telemetry_in_future/.test(m))
    return { code: 'validation' as const, message: 'The date cannot be in the future.' }
  return mapWriteError(e, what)
}

function rpc<T>(fn: string, what: string, args: Record<string, unknown>, client?: DbClient) {
  return guarded<T>(
    what,
    client,
    async (c): Promise<Result<T>> => {
      const { data, error } = await c.rpc(fn, args)
      if (error) return err(mapAlertError(error, what))
      return ok(camelize(data) as T)
    },
    mapAlertError,
  )
}

export const getElectricityOverview = (client?: DbClient) =>
  guarded<ElectricityOverview>('Electricity dashboard', client, async (c) => {
    const { data, error } = await c.rpc('electricity_overview', {})
    if (error) {
      return err(
        error.code === '42501'
          ? {
              code: 'forbidden',
              message: 'The electricity dashboard is for managers and administrators.',
            }
          : mapReadError(error, 'Electricity dashboard'),
      )
    }
    if (!data || typeof data !== 'object') return err(mapReadError({}, 'Electricity dashboard'))
    return ok(camelize(data) as ElectricityOverview)
  })

export const getTenantElectricity = (client?: DbClient) =>
  guarded<TenantElectricity>('Electricity usage', client, async (c) => {
    const { data, error } = await c.rpc('tenant_electricity_overview', {})
    if (error) return err(mapReadError(error, 'Electricity usage'))
    if (!data || typeof data !== 'object') return err(mapReadError({}, 'Electricity usage'))
    return ok(camelize(data) as TenantElectricity)
  })

export const acknowledgeAlert = (id: string, client?: DbClient) =>
  rpc<null>('acknowledge_electricity_alert', 'Alert', { p_id: id }, client)

export const resolveAlert = (id: string, note: string, client?: DbClient) =>
  rpc<null>('resolve_electricity_alert', 'Alert', { p_id: id, p_note: note }, client)

export interface AlertTaskInput {
  assignedTo: string | null
  category: AlertTaskCategory
  dueDate: string | null
  notes: string
}

/** Creates a follow-up task for the alert and returns the task's id. */
export const createAlertTask = (id: string, input: AlertTaskInput, client?: DbClient) =>
  rpc<string>(
    'create_alert_task',
    'Follow-up task',
    {
      p_id: id,
      p_assigned_to: input.assignedTo,
      p_category: input.category,
      p_due_date: input.dueDate,
      p_notes: input.notes,
    },
    client,
  )

/** Records the balance a meter shows (kWh). The database decides the source and whether it is verified. */
export const submitBalance = (meterId: string, remainingKwh: number, client?: DbClient) =>
  guarded<null>(
    'Balance',
    client,
    async (c) => {
      const { error } = await c
        .from('meter_telemetry')
        .insert({ meter_id: meterId, remaining_kwh: remainingKwh })
      if (error) return err(mapAlertError(error, 'Balance'))
      return ok(null)
    },
    mapAlertError,
  )

/** Saves the alert thresholds (managers). */
export const saveAlertSettings = (t: AlertThresholds, client?: DbClient) =>
  guarded<null>(
    'Alert settings',
    client,
    async (c) => {
      const { error } = await c
        .from('electricity_alert_settings')
        .update({
          enabled: t.enabled,
          warning_days: t.warningDays,
          urgent_days: t.urgentDays,
          critical_days: t.criticalDays,
          unusual_percent: t.unusualPercent,
          no_purchase_days: t.noPurchaseDays,
          expiry_days: t.expiryDays,
        })
        .not('business_id', 'is', null)
      if (error) return err(mapAlertError(error, 'Alert settings'))
      return ok(null)
    },
    mapAlertError,
  )

/** Runs the electricity check for the manager's business now. */
export const runAlertCheck = (client?: DbClient) =>
  rpc<{ checked: number; done: number; skipped: number; failed: number; resolved: number }>(
    'run_my_electricity_alerts',
    'Electricity check',
    {},
    client,
  )
