import type { TenantList } from '@/types/tenants'
import { err, ok } from '@/utils/result'
import { guarded, mapReadError, type DbClient } from './db'
import { camelize } from './reports'

/** Every tenant of the business, with their home, meter and portal status (managers). */
export const listTenants = (search: string, client?: DbClient) =>
  guarded<TenantList>('Tenants', client, async (c) => {
    const { data, error } = await c.rpc('list_tenants', { p_search: search.trim() || null })
    if (error) {
      return err(
        error.code === '42501'
          ? { code: 'forbidden', message: 'The tenant list is for managers and administrators.' }
          : mapReadError(error, 'Tenants'),
      )
    }
    if (!data || typeof data !== 'object') return err(mapReadError({}, 'Tenants'))
    return ok(camelize(data) as TenantList)
  })
