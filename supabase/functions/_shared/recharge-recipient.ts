// The wallet that a recharge paid by somebody else goes to (create-netopia-recharge-intent and
// create-stripe-recharge-intent). A driver receives it in the work balance, anybody else as a passenger.

interface Answer { data: Record<string, unknown> | null; error: unknown }
export interface RechargeRecipient {
  rechargeType: 'tricicoin' | 'customer';
  frozen: boolean;
}

export const RECIPIENT_UNAVAILABLE_DETAIL =
  'No pudimos comprobar la billetera de esa persona, así que no se cobró nada. Vuelve a intentarlo en unos minutos.';

/**
 * Null when the role or the wallet could not be read. Then nothing can be charged: the money of a driver would
 * land as a passenger, or in a wallet that is frozen. A wallet that does not exist yet is not frozen: the credit
 * creates it.
 */
// deno-lint-ignore no-explicit-any
export async function rechargeRecipient(supabase: any, userId: string): Promise<RechargeRecipient | null> {
  const user: Answer = await supabase.from('users').select('role').eq('id', userId).maybeSingle();
  if (user.error || typeof user.data?.role !== 'string') return null;
  const driver = user.data.role === 'driver';
  const wallet: Answer = await supabase
    .from('wallet_accounts').select('is_frozen')
    .eq('user_id', userId).eq('account_type', driver ? 'tricicoin' : 'customer_cash').maybeSingle();
  if (wallet.error) return null;
  return { rechargeType: driver ? 'tricicoin' : 'customer', frozen: wallet.data?.is_frozen === true };
}
