import { err, ok } from '@/utils/result'
import { guarded, mapWriteError, type DbClient } from './db'

/** Link an existing, active client login to a customer by matching business and email. */
export const linkCustomerPortalAccount = (customerId: string, client?: DbClient) =>
  guarded<{ profileId: string }>('tenant account', client, async (c) => {
    const { data, error } = await c.rpc('link_customer_portal_account', {
      p_customer_id: customerId,
    })
    if (error) {
      if (error.message?.includes('tenant_profile_not_found')) {
        return err({ code: 'not_found', message: 'No active tenant login matches this customer email yet. The tenant account must be created first.' })
      }
      if (error.message?.includes('tenant_profile_ambiguous')) {
        return err({ code: 'conflict', message: 'More than one tenant login uses this email. Resolve the duplicate accounts before linking.' })
      }
      if (error.message?.includes('tenant_profile_already_linked')) {
        return err({ code: 'conflict', message: 'This tenant login is already linked to another customer.' })
      }
      if (error.message?.includes('customer_email_required')) {
        return err({ code: 'validation', message: 'Add an email address to this customer before linking a tenant login.' })
      }
      return err(mapWriteError(error, 'tenant account'))
    }
    return ok({ profileId: String(data) })
  }, mapWriteError)
