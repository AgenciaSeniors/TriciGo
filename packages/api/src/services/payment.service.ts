// ============================================================
// TriciGo — Payment Service
// Client-side service for payment operations.
// Tracks payment intents and initiates wallet recharges through a
// payment provider. The recharge flow is provider-agnostic; see
// docs/payment-processor/PAYMENT_PROVIDER_CONTRACT.md.
//
// NETOPIA is the primary live provider after the 2026-05-20 cutover.
// EuPlatesc is reserved for Phase D3. Stripe is wired back in as the
// in-app recharge FALLBACK (NETOPIA is geo-blocked from Cuba): the
// recharge WebView re-creates the intent with provider='stripe' on a
// NETOPIA load failure. See create-stripe-payment-intent (authenticated
// self-recharge) and docs/superpowers/specs/2026-06-27-netopia-stripe-
// fallback-design.md. Callers use createRechargeIntent directly.
// ============================================================

import type {
  PaymentIntent,
  PaymentProvider,
  RechargeIntentRequest,
  RechargeIntentResult,
  PaymentProviderConfig,
} from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { logger } from '@tricigo/utils';

/**
 * Providers that have (or will have) a real recharge integration.
 * 'stripe' is the in-app fallback for NETOPIA; it stays OFF in
 * getEnabledPaymentProviders until platform_config.stripe_enabled='true'
 * (KYC + live keys), so listing it here doesn't expose it prematurely.
 */
const KNOWN_PROVIDERS: PaymentProvider[] = ['netopia', 'euplatesc', 'stripe'];

// ── Recharge create-intent timeout (PASS #3 resilience) ──
// createRechargeIntent runs behind the non-dismissable "Redirigiendo a pago
// seguro…" overlay (PR #699). On a stalled/half-open Cuban connection a bare
// fetch (no default timeout on React Native) can hang for the OS socket
// timeout — tens of seconds to minutes — trapping the user on that overlay
// with no escape (Android back is a no-op). The Supabase client's own fetch is
// already timeout-wrapped (see client.ts makeTimeoutFetch), but this path uses
// a BARE globalThis.fetch for the edge function call, so we bound it here.
// 30s matches client.ts READ_TIMEOUT_MS; tighter than the 120s upload backstop
// because creating an intent is a quick metadata op and the user is trapped.
const RECHARGE_INTENT_TIMEOUT_MS = 30_000;

/**
 * Why a payment did not start, in our words: the functions answer with a code, in English or with what the database or
 * NETOPIA said, and that reached the screen. `getErrorMessage(err, t)` says each code in the language of the app.
 */
const RECHARGE_REFUSALS = {
  RECHARGE_TIMEOUT: 'La conexión tardó demasiado. Verifica tu red e intenta de nuevo.',
  RECHARGE_LIMIT: 'Pasaste el límite de recargas. Inténtalo más tarde.',
  RECHARGE_RATE_UNAVAILABLE: 'Ahora no tenemos el cambio del dólar al día. Inténtalo más tarde.',
  RECHARGE_COMPANY_NOT_ALLOWED: 'No puedes recargar esta empresa. Habla con quien la administra o escribe a soporte.',
  RECHARGE_NOT_STARTED: 'No pudimos abrir el pago. Inténtalo de nuevo en unos minutos.',
} as const;
type RechargeRefusal = keyof typeof RECHARGE_REFUSALS;

function rechargeRefused(code: RechargeRefusal): Error {
  return Object.assign(new Error(RECHARGE_REFUSALS[code]), { code });
}

const REFUSAL_OF: Record<string, RechargeRefusal> = {
  velocity_limit: 'RECHARGE_LIMIT',
  fx_unavailable: 'RECHARGE_RATE_UNAVAILABLE',
  corporate_account_not_allowed: 'RECHARGE_COMPANY_NOT_ALLOWED',
};

/**
 * Reject `promise` with a friendly timeout error if it doesn't settle within
 * `ms`. Used to bound `supabase.auth.getSession()` — its network refresh is
 * already timeout-wrapped at the client fetch layer, but this also guards the
 * GoTrue lock/initialize step, which can stall before any network call.
 */
function withRechargeTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(rechargeRefused('RECHARGE_TIMEOUT')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

/**
 * Thrown by createRechargeIntent when the payment function refuses a card paid from Cuba or
 * another sanctioned country: HTTP 451 with `error: 'region_unsupported'`, from the
 * `cf-ipcountry` check in create-netopia-payment-intent and create-stripe-payment-intent. Its
 * `detail` is English, so the message here is Spanish, and the wallet screens show their own
 * translated text (isCardRegionRefusal). If the functions rename the code, the screens fall back
 * to the generic error.
 */
export interface CardRegionRefusal extends Error {
  code: 'region_unsupported';
}

const CARD_REGION_MESSAGE =
  'No se puede pagar con tarjeta desde tu país. Pídele a alguien fuera de Cuba que haga el pago.';

export function isCardRegionRefusal(err: unknown): err is CardRegionRefusal {
  return err instanceof Error && (err as CardRegionRefusal).code === 'region_unsupported';
}

/**
 * Thrown by createRechargeIntent when the person owes something from a recharge that was returned after they
 * spent it, and the screen did not say what comes out of this one, or the exchange rate changed since (HTTP 409,
 * TG-493). The screen works it out again with `owedCup` and `exchangeRate`, and lets them press again.
 */
export interface RechargeShortfallNotShown extends Error {
  code: 'recharge_shortfall';
  owedCup: number;
  exchangeRate: number;
}

export function isRechargeShortfallNotShown(err: unknown): err is RechargeShortfallNotShown {
  return err instanceof Error && (err as RechargeShortfallNotShown).code === 'recharge_shortfall';
}

/**
 * Thrown by createRechargeIntent when the payment did not start for the country of the card (TG-491): the
 * account has no confirmed phone that says one, or it is not the one the screen had. `country` is the one
 * the server has now, or null: the screen shows it (`refused` of useCardCountry) and the person decides.
 */
export interface BillingCountryNeeded extends Error {
  code: 'billing_country_required';
  country: string | null;
}

export function isBillingCountryNeeded(err: unknown): err is BillingCountryNeeded {
  return err instanceof Error && (err as BillingCountryNeeded).code === 'billing_country_required';
}

/**
 * The words of get_recharge_result (00736). 'canceled' (the payer canceled), 'declined' and 'closed'
 * mean that NETOPIA said the payment ended without a charge, and only after them may a page offer to
 * pay again. After
 * 'confirming' (a decline), 'processing' and 'unconfirmed' the paid notice can still come.
 */
const RECHARGE_RESULTS = ['processing', 'credited', 'confirming', 'canceled', 'declined', 'closed', 'unconfirmed', 'refunded'] as const;
export type RechargeResult = (typeof RECHARGE_RESULTS)[number];

/**
 * What check-netopia-payment answered, or 'unavailable' when there was no answer (NETOPIA, the
 * network, too many tries): that says nothing about the payment. 'not_started': no card was
 * processed. 'unknown': there is no such payment.
 */
const RECHARGE_CHECKS = [...RECHARGE_RESULTS, 'not_started', 'unknown'] as const;
export type RechargeCheck = (typeof RECHARGE_CHECKS)[number] | 'unavailable';

/** The function takes 24 s at worst. */
const CHECK_TIMEOUT_MS = 30_000;

export const paymentService = {
  /**
   * Get a single payment intent by ID (to check status after payment).
   */
  async getPaymentIntent(intentId: string): Promise<PaymentIntent | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('payment_intents')
      .select('*')
      .eq('id', intentId)
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    return data as PaymentIntent | null;
  },

  /**
   * What happened with one wallet recharge, for the page the provider sends the
   * payer back to, which often has no session (get_recharge_result, 00736).
   * Never throws. `null` means it could not be read (offline, unknown id):
   * say "in process", never "credited".
   */
  async getRechargeResult(intentId: string): Promise<RechargeResult | null> {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(intentId)) return null;
    try {
      const { data, error } = await getSupabaseClient().rpc('get_recharge_result', { p_intent_id: intentId });
      if (!error) return RECHARGE_RESULTS.find((r) => r === data) ?? null;
      if (error.code !== 'PGRST202') return null;
      // 00736 is not applied yet: the owner, signed in, can still read the row.
      // A decline is never final here: whether NETOPIA ended it is in a column that 00736 adds.
      const status = (await this.getPaymentIntent(intentId))?.status;
      if (status === 'completed') return 'credited';
      if (status === 'failed') return 'confirming';
      if (status === 'expired') return 'unconfirmed';
      if (status === 'refunded') return 'refunded';
      return status ? 'processing' : null;
    } catch {
      return null;
    }
  },

  /**
   * Ask the server to ask NETOPIA whether the payer may pay again (check-netopia-payment, TG-133).
   * Never throws.
   */
  async checkRecharge(intentId: string): Promise<RechargeCheck> {
    try {
      const { data, error } = await withRechargeTimeout(
        getSupabaseClient().functions.invoke('check-netopia-payment', { body: { intent_id: intentId } }),
        CHECK_TIMEOUT_MS,
      );
      if (error) return 'unavailable';
      return RECHARGE_CHECKS.find((r) => r === (data as { result?: unknown } | null)?.result) ?? 'unavailable';
    } catch {
      return 'unavailable';
    }
  },

  /** Whether the server may ask NETOPIA to close a declined payment. Off when it cannot be read. */
  async canCloseDeclinedRecharge(): Promise<boolean> {
    try {
      const { data } = await getSupabaseClient()
        .from('platform_config').select('value').eq('key', 'netopia_close_enabled').maybeSingle();
      return data?.value === true || data?.value === 'true';
    } catch {
      return false;
    }
  },

  /**
   * Get payment history for a user (paginated, newest first).
   */
  async getPaymentHistory(
    userId: string,
    page = 0,
    pageSize = 20,
  ): Promise<PaymentIntent[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('payment_intents')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data as PaymentIntent[];
  },

  /**
   * Get pending/created intents for a user.
   */
  async getPendingIntents(userId: string): Promise<PaymentIntent[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('payment_intents')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['created', 'pending'])
      .order('created_at', { ascending: false })
      .limit(5);
    if (error) throw error;
    return data as PaymentIntent[];
  },

  // ==================== RECHARGE INTENTS ====================

  /**
   * TriciCoin that will come out of the caller's next recharge, to cover one that was returned after its
   * balance was spent (00860, TG-493). Never throws. `null`: it could not be read, and the screen keeps what it
   * says. If there was something, createRechargeIntent says it before opening the payment.
   */
  async getRechargeShortfall(): Promise<number | null> {
    try {
      const { data, error } = await getSupabaseClient().rpc('get_my_recharge_shortfall');
      return !error && typeof data === 'number' ? data : null;
    } catch {
      return null;
    }
  },

  /**
   * Create a wallet recharge intent through a payment provider.
   * Provider-agnostic: routes to the `create-<provider>-payment-intent`
   * edge function. See docs/payment-processor/PAYMENT_PROVIDER_CONTRACT.md.
   */
  async createRechargeIntent(req: RechargeIntentRequest): Promise<RechargeIntentResult> {
    const supabase = getSupabaseClient();
    const { data: { session } } = await withRechargeTimeout(
      supabase.auth.getSession(),
      RECHARGE_INTENT_TIMEOUT_MS,
    );

    const supabaseUrl = (supabase as unknown as { supabaseUrl: string }).supabaseUrl
      ?? process.env.NEXT_PUBLIC_SUPABASE_URL
      ?? process.env.EXPO_PUBLIC_SUPABASE_URL
      ?? '';

    // Bound the bare fetch with an AbortController so a stalled connection
    // surfaces as an error (caught upstream → overlay cleared) instead of
    // hanging behind the non-dismissable "Redirigiendo a pago seguro…" overlay.
    // The single timer covers both the request AND res.json() so the worst-case
    // trap time is the timeout, not 2× it.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, RECHARGE_INTENT_TIMEOUT_MS);

    let json: { ok?: boolean; detail?: string; error?: string; intentId?: string } & Record<string, unknown>;
    let res: Response;
    try {
      res = await fetch(`${supabaseUrl}/functions/v1/create-${req.provider}-payment-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token ?? ''}`,
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
            ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
            ?? '',
        },
        body: JSON.stringify({
          user_id: req.userId,
          // RECARGA V2: send the NET USD the user picked; the edge function
          // computes the additive fee and tells NETOPIA the total charge.
          amount_usd: req.amountUsd,
          billing_country: req.billingCountry,
          billing_country_shown: req.billingCountryShown,
          recharge_type: req.rechargeType ?? 'customer',
          corporate_account_id: req.corporateAccountId,
          shortfall: req.shortfall && {
            owed_cup: req.shortfall.owedCup, covers_cup: req.shortfall.coversCup, arrives_cup: req.shortfall.arrivesCup,
          },
          device_fingerprint: req.deviceFingerprint,
          return_url_base: req.returnUrl,
          language: req.language,
        }),
        signal: controller.signal,
      });
      json = await res.json().catch((err: unknown) => {
        // A page of the gateway instead of our answer: it says nothing that helps, and the error of reading it is English.
        if ((err as Error | null)?.name === 'SyntaxError') return {};
        throw err;
      });
    } catch (err) {
      // An aborted fetch throws a terse AbortError ("Aborted"); translate our
      // own timeout into the friendly Spanish message instead of leaking it.
      if (timedOut) throw rechargeRefused('RECHARGE_TIMEOUT');
      throw err;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok || !json.ok) {
      const errorMsg = json.detail ?? json.error ?? `HTTP ${res.status}`;
      const owedCup = (json.shortfall as { owed_cup?: unknown } | undefined)?.owed_cup;
      if (json.error === 'recharge_shortfall' && typeof owedCup === 'number' && typeof json.exchange_rate === 'number') {
        const notShown = new Error(errorMsg) as RechargeShortfallNotShown;
        notShown.code = 'recharge_shortfall';
        notShown.owedCup = owedCup;
        notShown.exchangeRate = json.exchange_rate;
        throw notShown;
      }
      logger.error('recharge_intent_failed', {
        provider: req.provider,
        userId: req.userId,
        amountUsd: req.amountUsd,
        error: errorMsg,
      });
      if (json.error === 'region_unsupported') {
        const refusal = new Error(CARD_REGION_MESSAGE) as CardRegionRefusal;
        refusal.code = 'region_unsupported';
        throw refusal;
      }
      if (json.error === 'billing_country_required') {
        throw Object.assign(new Error(errorMsg), {
          code: 'billing_country_required' as const,
          country: typeof json.country === 'string' ? json.country : null,
        }) satisfies BillingCountryNeeded;
      }
      const refusal = rechargeRefused(REFUSAL_OF[json.error ?? ''] ?? 'RECHARGE_NOT_STARTED');
      // An ended session, or too many tries in a minute: getErrorMessage has its words for them.
      if (!REFUSAL_OF[json.error ?? ''] && (res.status === 401 || res.status === 429)) Object.assign(refusal, { status: res.status });
      throw refusal;
    }

    logger.info('recharge_intent_created', {
      provider: req.provider,
      userId: req.userId,
      amountUsd: req.amountUsd,
      intentId: json.intentId,
    });
    return { ...json, provider: req.provider } as RechargeIntentResult;
  },

  /**
   * Poll a payment intent status until completed or failed.
   * Useful after the checkout UI confirms — wait for the webhook.
   */
  async pollIntentStatus(
    intentId: string,
    maxAttempts = 15,
    intervalMs = 2000,
  ): Promise<PaymentIntent> {
    for (let i = 0; i < maxAttempts; i++) {
      const intent = await this.getPaymentIntent(intentId);
      if (!intent) throw new Error('Payment intent not found');

      if (intent.status === 'completed' || intent.status === 'failed' || intent.status === 'refunded') {
        return intent;
      }

      // Wait before next poll
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }

    // Return last known state
    const intent = await this.getPaymentIntent(intentId);
    if (!intent) throw new Error('Payment intent not found');
    return intent;
  },

  /**
   * NETOPIA in-app checkout proxy config (from platform_config). When enabled,
   * the mobile recharge WebView routes through the VPS CONNECT proxy so
   * NETOPIA's edge sees the clean VPS IP instead of a reputation-flagged user
   * IP (Cuban ETECSA otherwise gets a Google Cloud Armor 403 on the hosted
   * card page). Defaults: flag OFF — the caller then falls back to the
   * WebBrowser flow (exact pre-existing behavior) — and host/port = the
   * TriciGo VPS squid. See project_netopia_cuba_ip_block_tunnel.
   */
  async getNetopiaProxyConfig(): Promise<{
    enabled: boolean;
    host: string;
    port: number;
    /** Track 4b: optional 2nd CONNECT proxy the app retries once before the
     * browser fallback. Empty/0 = none (dormant until a 2nd proxy is provisioned
     * with the SAME hmac_secret, so the ephemeral token authenticates to both). */
    hostFallback: string;
    portFallback: number;
  }> {
    const DEFAULT_HOST = '187.77.214.236';
    const DEFAULT_PORT = 13128;
    // NOTE: proxy auth creds are intentionally NOT read from platform_config.
    // platform_config has a public SELECT RLS (any authed user can read every
    // row), so a static proxy password stored there would be client-readable —
    // an open-tunnel risk. Auth uses ONLY the short-lived ephemeral token from
    // mintNetopiaProxyCredential(). The squid still keeps a static htpasswd for
    // curl/dev smoke only; the app never sends it.
    try {
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('platform_config')
        .select('key, value')
        .in('key', [
          'netopia_proxy_enabled',
          'netopia_proxy_host',
          'netopia_proxy_port',
          'netopia_proxy_host_fallback',
          'netopia_proxy_port_fallback',
        ]);
      const m: Record<string, string> = {};
      (data ?? []).forEach((c: { key: string; value: string }) => {
        const raw = c.value;
        m[c.key] = typeof raw === 'string' && raw.startsWith('"') ? JSON.parse(raw) : String(raw);
      });
      return {
        enabled: m['netopia_proxy_enabled'] === 'true',
        host: m['netopia_proxy_host'] || DEFAULT_HOST,
        port: parseInt(m['netopia_proxy_port'] ?? '', 10) || DEFAULT_PORT,
        hostFallback: m['netopia_proxy_host_fallback'] || '',
        portFallback: parseInt(m['netopia_proxy_port_fallback'] ?? '', 10) || 0,
      };
    } catch {
      return { enabled: false, host: DEFAULT_HOST, port: DEFAULT_PORT, hostFallback: '', portFallback: 0 };
    }
  },

  /**
   * Mint a SHORT-LIVED proxy credential for the in-app NETOPIA checkout WebView
   * (the `mint-netopia-proxy-credential` EF). This is the ONLY source of proxy
   * auth creds for the app (the static platform_config cred was removed — it was
   * client-readable). The squid validates this ephemeral HMAC token statelessly
   * and it expires (~10 min), so a leak isn't a standing tunnel. Returns null on
   * ANY failure (not logged in, EF absent/disabled, network) → the caller then
   * proceeds without proxy auth and the WebView's onError recovers to the browser.
   */
  async mintNetopiaProxyCredential(): Promise<{
    host: string;
    port: number;
    username: string;
    password: string;
    expiresAt: number;
  } | null> {
    try {
      const supabase = getSupabaseClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return null;
      const supabaseUrl = (supabase as unknown as { supabaseUrl: string }).supabaseUrl
        ?? process.env.NEXT_PUBLIC_SUPABASE_URL
        ?? process.env.EXPO_PUBLIC_SUPABASE_URL
        ?? '';
      const res = await fetch(`${supabaseUrl}/functions/v1/mint-netopia-proxy-credential`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
            ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
            ?? '',
        },
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.username || !json.password) return null;
      return {
        host: String(json.host),
        port: Number(json.port),
        username: String(json.username),
        password: String(json.password),
        expiresAt: Number(json.expiresAt),
      };
    } catch {
      return null;
    }
  },

  // ==================== PROVIDER CONFIG ====================

  /**
   * Get recharge configuration for a payment provider from platform_config.
   * Reads the provider-namespaced keys `<provider>_enabled`,
   * `<provider>_publishable_key`, `<provider>_min_recharge_cup`, etc.
   *
   * Throws when they cannot be read (TG-464): the defaults below are for a key
   * that is not there, and one of them is `enabled: true`.
   */
  async getPaymentProviderConfig(provider: PaymentProvider): Promise<PaymentProviderConfig> {
    const supabase = getSupabaseClient();
    const { data: configs, error } = await supabase
      .from('platform_config')
      .select('key, value')
      .in('key', [
        `${provider}_enabled`,
        `${provider}_publishable_key`,
        `${provider}_min_recharge_cup`,
        `${provider}_max_recharge_cup`,
        `${provider}_fee_usd`,
        `${provider}_fee_type`,
      ]);
    if (error) throw error;

    const configMap: Record<string, string> = {};
    (configs ?? []).forEach((c: { key: string; value: string }) => {
      const raw = c.value;
      configMap[c.key] = typeof raw === 'string' && raw.startsWith('"')
        ? JSON.parse(raw)
        : String(raw);
    });

    return {
      provider,
      enabled: configMap[`${provider}_enabled`] !== 'false',
      publishableKey: configMap[`${provider}_publishable_key`] ?? '',
      minRechargeCup: parseInt(configMap[`${provider}_min_recharge_cup`] ?? '500', 10),
      maxRechargeCup: parseInt(configMap[`${provider}_max_recharge_cup`] ?? '50000', 10),
      feeUsd: parseFloat(configMap[`${provider}_fee_usd`] ?? '2.00'),
      feeType: (configMap[`${provider}_fee_type`] as 'fixed' | 'percentage') ?? 'fixed',
    };
  },

  /**
   * The payment provider currently selected for new recharges
   * (platform_config.active_payment_provider; 'netopia' when the key is not
   * there). Throws when it cannot be read.
   */
  async getActivePaymentProvider(): Promise<PaymentProvider> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('platform_config')
      .select('value')
      .eq('key', 'active_payment_provider')
      .maybeSingle();
    if (error) throw error;
    const raw = (data as { value?: unknown } | null)?.value;
    const parsed = typeof raw === 'string' && raw.startsWith('"') ? JSON.parse(raw) : raw;
    return (typeof parsed === 'string' ? parsed : 'netopia') as PaymentProvider;
  },

  /**
   * Payment providers currently enabled for recharges. Throws when one of them
   * cannot be read.
   */
  async getEnabledPaymentProviders(): Promise<PaymentProvider[]> {
    const configs = await Promise.all(
      KNOWN_PROVIDERS.map((p) => this.getPaymentProviderConfig(p)),
    );
    return configs.filter((c) => c.enabled).map((c) => c.provider);
  },
};
