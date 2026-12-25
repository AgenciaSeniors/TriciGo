// What a person still owes from a recharge that was returned after they spent it (00860, TG-493).

interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

/** In TriciCoin. 0 when it cannot be read: the recharge goes on whole, and it is owed for the next one. */
export async function rechargeShortfall(supabase: RpcClient, userId: string): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('_recharge_shortfall', { p_user_id: userId });
    if (!error) return typeof data === 'number' && Number.isInteger(data) && data > 0 ? data : 0;
    // PGRST202: 00860 is not applied yet.
    if (error.code !== 'PGRST202') console.error('[recharge] could not read what is owed:', error.message);
  } catch (err) {
    console.error('[recharge] could not read what is owed:', err);
  }
  return 0;
}

/**
 * The answer to an app that did not say `cup` before paying: it shows it and asks again. The `detail` is what
 * an app from before TG-493 puts on screen.
 */
export function shortfallNotShown(cup: number) {
  return {
    ok: false,
    error: 'recharge_shortfall',
    shortfall_cup: cup,
    detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.',
  };
}
