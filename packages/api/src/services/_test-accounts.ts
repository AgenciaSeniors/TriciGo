// TG-143: test accounts (users.is_test) out of the panel's numbers, and marked in its lists.
// Migration 00777 adds the boolean columns to panel_rides / panel_driver_profiles and the new RPC
// bodies in one transaction, so the presence of panel_rides.customer_is_test tells whether the
// panel numbers already exclude test accounts. Until then the panel says they include them.

import { getSupabaseClient } from '../client';

/** True when PostgREST says a test-account column of the panel views does not exist (00777 not applied). */
export function missingTestAccountColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return (error?.code === '42703' || error?.code === 'PGRST204')
    && /customer_is_test|driver_is_test|is_test/.test(error.message ?? '');
}

/** The answer of the probe, once known for the session (null while unknown). */
let probed: boolean | null = null;

/** For tests: forget the probe. */
export function resetTestAccountsProbe(): void {
  probed = null;
}

/**
 * Whether 00777 is applied: true (panel numbers exclude test accounts), false (old schema: they
 * include them) or null (could not tell: any other error or an abort). Asked once per session.
 */
export async function testAccountsExcluded(signal?: AbortSignal): Promise<boolean | null> {
  if (probed !== null) return probed;
  try {
    const query = getSupabaseClient().from('panel_rides').select('customer_is_test').limit(0);
    const { error } = await (signal ? query.abortSignal(signal) : query);
    if (signal?.aborted) return null;
    if (!error) probed = true;
    else if (missingTestAccountColumn(error as { code?: string; message?: string })) probed = false;
    else return null;
    return probed;
  } catch {
    return null;
  }
}
