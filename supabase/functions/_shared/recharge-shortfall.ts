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
    select(columns: string): { eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> } };
  };
}

/** What a recharge covered or left owing; 'unknown' when it could not be read. */
export type ShortfallLeft = { recovers_cup?: number | null; shortfall_cup?: number | null; shortfall_recovered_cup?: number | null } | 'unknown';

/**
 * What this recharge covered of an earlier one, or what it left owing if it was returned. Its own read, after
 * the RPC that writes them: before 00860 the columns do not exist (42703), and then there is nothing to say.
 * Nor for a driver or a company: their wallets go below zero, and no recharge of theirs covers another one.
 */
export async function shortfallOf(
  supabase: unknown,
  intentId: string,
  intent: { recharge_type?: string | null; corporate_account_id?: string | null },
): Promise<ShortfallLeft> {
  // The wallets that process_recharge_payment does not credit as customer_cash.
  if (intent.corporate_account_id || intent.recharge_type === 'tricicoin' || intent.recharge_type === 'driver_quota') return {};
  const { data, error } = await (supabase as RowClient)
    .from('payment_intents').select('recovers_cup, shortfall_cup, shortfall_recovered_cup').eq('id', intentId).maybeSingle();
  if (!error) return data ?? {};
  if (error.code === '42703') return {};
  console.error(`[recharge] could not read what is left of an earlier recharge (intent ${intentId}):`, error.message);
  return 'unknown';
}

/** The end of the notice of a recharge that covered an earlier one, or nothing. */
export function recoveredNotice(left: ShortfallLeft, unit: 'CUP' | 'TriciCoin'): string {
  if (left === 'unknown') return ' Si se descontó algo por una recarga anterior que se devolvió, lo ves en tu historial.';
  return left.recovers_cup ? ` Se descontaron ${left.recovers_cup.toLocaleString('es-CU')} ${unit} de una recarga anterior que se devolvió.` : '';
}

/** What the notice of a returned recharge says of the part that was already spent and no other recharge covered, or nothing. */
export function owedNotice(left: ShortfallLeft): string {
  if (left === 'unknown') return ' Si ya habías usado parte, se descuenta de tu próxima recarga.';
  const owed = (left.shortfall_cup ?? 0) - (left.shortfall_recovered_cup ?? 0);
  return owed > 0 ? ` Ya habías usado ${owed.toLocaleString('es-CU')} CUP: se descuentan de tu próxima recarga.` : '';
}

/** What the person reads before paying, in TriciCoin. */
export interface ShortfallShown {
  /** All that is left to cover. */
  owed_cup: number;
  /** What comes out of this recharge. */
  covers_cup: number;
  /** What reaches the wallet. */
  arrives_cup: number;
}

/** What this recharge does with what is owed, at the rate it is created with. The screens do the same (splitRechargeCup). */
export function shortfallToShow(owedCup: number, creditedCup: number): ShortfallShown {
  const covers = Math.min(owedCup, creditedCup);
  return { owed_cup: owedCup, covers_cup: covers, arrives_cup: creditedCup - covers };
}

/**
 * Whether the payment can open with what the screen said. While something is owed, it has to be exactly that: with
 * another rate the numbers are others, and the person has not read them. When nothing is owed any more (another recharge
 * covered it meanwhile), nothing comes out of this one, but less than what they read cannot arrive either.
 */
export function wasShown(shown: unknown, now: ShortfallShown): boolean {
  const said = (typeof shown === 'object' && shown !== null ? shown : {}) as Partial<Record<keyof ShortfallShown, unknown>>;
  if (now.owed_cup === 0) return typeof said.arrives_cup !== 'number' || said.arrives_cup <= now.arrives_cup;
  return said.owed_cup === now.owed_cup && said.covers_cup === now.covers_cup && said.arrives_cup === now.arrives_cup;
}

/**
 * The answer to an app that did not say `now` before paying: it shows it, with the rate it comes from, and asks
 * again. The `detail` is what an app from before TG-493 puts on screen.
 */
export function shortfallNotShown(now: ShortfallShown, exchangeRate: number) {
  return {
    ok: false,
    error: 'recharge_shortfall',
    shortfall: now,
    exchange_rate: exchangeRate,
    detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.',
  };
}
