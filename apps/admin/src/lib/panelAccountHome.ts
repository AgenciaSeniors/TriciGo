import type { SupabaseClient } from '@supabase/supabase-js';
import { isPanelRole, panelHome } from '@tricigo/utils/adminPanelAccess';

/**
 * The panel home of the signed-in account, or null (TG-121).
 *
 * For the public entry pages the middleware does not look at (/sin-acceso,
 * /forgot-password, /invitacion): an account that does have a panel role goes to
 * its home instead of reading that it has no access or filling a form it does not need.
 *
 * Reads the account's own `users` row (role, is_active), like the middleware. The
 * `tricigo_panel_role` cookie only shapes the menus and is never used to decide. A
 * blocked account, no session, or any failure answers null: the page stays as it is.
 */
export async function signedInPanelHome(client: Pick<SupabaseClient, 'auth' | 'from'>): Promise<string | null> {
  try {
    const { data } = await client.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return null;
    const { data: row, error } = await client.from('users').select('role, is_active').eq('id', userId).single();
    if (error || !row) return null;
    const { role, is_active: active } = row as { role: unknown; is_active: boolean | null };
    if (active === false || !isPanelRole(role)) return null;
    return panelHome(role);
  } catch {
    return null;
  }
}
