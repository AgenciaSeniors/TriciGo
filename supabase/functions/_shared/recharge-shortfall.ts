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

interface RowClient {
  from(table: string): {
    select(columns: string): { eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown }> } };
  };
}

/**
 * What this recharge covered of an earlier one, or what it left owing if it was returned. Its own read, after
 * the RPC that writes them: before 00860 the columns do not exist, and then there is nothing to say.
 */
export async function shortfallOf(
  supabase: unknown,
  intentId: string,
): Promise<{ recovers_cup?: number | null; shortfall_cup?: number | null }> {
  const { data } = await (supabase as RowClient)
    .from('payment_intents').select('recovers_cup, shortfall_cup').eq('id', intentId).maybeSingle();
  return data ?? {};
}

/** The end of the notice of a recharge that covered an earlier one, or nothing. */
export function recoveredNotice(cup: number | null | undefined, unit: 'CUP' | 'TriciCoin'): string {
  return cup ? ` Se descontaron ${cup.toLocaleString('es-CU')} ${unit} de una recarga anterior que se devolvió.` : '';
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
