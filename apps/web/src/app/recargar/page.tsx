'use client';

import Image from 'next/image';
import { ChapterArt } from '@/components/ChapterArt';
import { useState, useRef, useCallback, useEffect, type CSSProperties } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { getSupabaseClient, isElToqueSource, useFeatureFlagState } from '@tricigo/api';
import {
  checkRechargeAmount,
  computeRechargeFeeUsd,
  computeRechargeChargeUsd,
  RECHARGE_FEE_MIN_USD,
  RECHARGE_FEE_PCT,
  RECHARGE_LIMITS,
} from '@tricigo/utils';
import { typedPhone } from '@tricigo/utils/cardCountry';
import { RateSource } from '@/components/RateSource';
import { RechargePending } from '@/components/RechargePending';
import { CardCountrySelect } from '@/components/CardCountrySelect';
import { useRechargeResult } from '@/hooks/useRechargeResult';

type Recipient = { found: boolean; fullName?: string };
type ReturnStatus = 'ok' | 'cancel' | 'processing' | null;
type Field = 'phone' | 'amount' | 'name' | 'email' | 'tel' | 'country';
type Provider = 'netopia' | 'stripe';

const LIMITS = RECHARGE_LIMITS.customer;

/** Rate age past which we warn. The Edge Functions hard-reject at 24h, so this
 *  leaves the user a real heads-up window rather than a surprise failure. */
const RATE_STALE_WARN_H = 12;

/** Why a payment did not start, in words of this page. Any other reason is `recharge.error`. */
const REFUSALS: Record<string, string> = {
  region_unsupported: 'recharge.error_region',
  recipient_not_found: 'recharge.recipient_not_found',
  recipient_unavailable: 'recharge.error_recipient_unavailable',
  recipient_wallet_frozen: 'recharge.error_recipient_frozen',
  fx_unavailable: 'common:errors.recharge_rate_unavailable',
  billing_country_required: 'common:wallet.card_country_required',
  invalid_billing_country: 'common:wallet.card_country_required',
};

type EfErrorBody = { ok?: boolean; error?: string; detail?: string; redirectUrl?: string };

/**
 * Pull the server's answer out of a failed functions.invoke(), for its code: with it the page says what
 * happened (the dollar rate is out of date, the wallet is suspended) and not only that it did not work.
 *
 * supabase-js wraps a non-2xx in a FunctionsHttpError whose `context` is the raw Response: the JSON body is
 * NOT on the error object itself.
 */
async function efErrorBody(err: unknown): Promise<EfErrorBody | null> {
  const ctx = (err as { context?: unknown })?.context;
  if (!ctx || typeof (ctx as Response).json !== 'function') return null;
  try {
    return (await (ctx as Response).json()) as EfErrorBody;
  } catch {
    return null; // non-JSON body (gateway HTML, empty 502, ...)
  }
}

export default function RechargePage() {
  const { t } = useTranslation('web');
  const { value: enabled, loading: flagLoading } = useFeatureFlagState('diaspora_recharge_enabled');

  const [phone, setPhone] = useState('');
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [resolving, setResolving] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [amount, setAmount] = useState('');
  const [payerName, setPayerName] = useState('');
  const [email, setEmail] = useState('');
  // The payer's. With none, NETOPIA's own page stops to ask for it, in Romanian (sandbox, 2027-01-02).
  const [payerPhone, setPayerPhone] = useState('');
  // The payer's too: `phone` is of the person who receives (TG-491).
  const [cardCountry, setCardCountry] = useState<string | null>(null);
  // The rate, whose it is and its age: always the three of the same answer.
  const [quote, setQuote] = useState<{ rate: number; fromElToque: boolean; ageH: number | null } | null>(null);
  const rate = quote?.rate ?? null;
  const rateAgeH = quote?.ageH ?? null;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState<Field | null>(null);
  // Fields the person already left (or all, after trying to pay): only those show their error.
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [btnHover, setBtnHover] = useState(false);
  const [returnStatus, setReturnStatus] = useState<ReturnStatus>(null);
  const [returnIntent, setReturnIntent] = useState('');
  const recharge = useRechargeResult(returnIntent);
  const { result } = recharge;
  const [provider, setProvider] = useState<Provider>('netopia');

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Current FX rate for the live "will receive" preview.
  //
  // fetched_at is read alongside the rate on purpose. This page used to quote
  // with identical confidence whether the rate was 5 minutes or 5 days old: during
  // the 2026-07-15 feed outage it showed a frozen 660 as if live, and the pay
  // button then failed with a generic error. The recharge Edge Functions reject a
  // rate older than 24h, so the age is not cosmetic — it predicts whether paying
  // will work at all.
  useEffect(() => {
    let canceled = false;
    (async () => {
      const { data } = await getSupabaseClient()
        .from('exchange_rates').select('usd_cup_rate, fetched_at, source').eq('is_current', true).single();
      if (canceled || !data?.usd_cup_rate) return;
      setQuote({
        rate: Number(data.usd_cup_rate),
        fromElToque: isElToqueSource(data.source),
        // Math.abs: a clock-skewed future timestamp reads as stale, never as fresh.
        ageH: data.fetched_at ? Math.abs(Date.now() - new Date(data.fetched_at as string).getTime()) / 3_600_000 : null,
      });
    })();
    return () => { canceled = true; };
  }, []);

  // Active payment provider — admin switch (platform_config is anon-readable via
  // its RLS pc_select USING(true)). NETOPIA is the default; the page invokes
  // create-<provider>-recharge-intent accordingly.
  useEffect(() => {
    (async () => {
      const { data } = await getSupabaseClient()
        .from('platform_config').select('value').eq('key', 'active_payment_provider').single();
      const v = data?.value;
      const p = typeof v === 'string' ? v.replace(/^"|"$/g, '') : v;
      if (p === 'stripe' || p === 'netopia') setProvider(p);
    })();
  }, []);

  // Back from the provider: ?status=ok|cancel|processing&intent=<id>. The status
  // only says which way the browser came back (NETOPIA always uses processing),
  // so the banner shows the real result of the intent, read from the server.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('status');
    if (s === 'ok' || s === 'cancel' || s === 'processing') {
      setReturnStatus(s);
      setReturnIntent(params.get('intent') ?? '');
    }
  }, []);

  // Normalize the typed phone to +535XXXXXXX for the lookup.
  const canonicalPhone = useCallback(
    (v: string) => `+53${v.replace(/\D/g, '').replace(/^53/, '')}`,
    [],
  );

  const resolve = useCallback((value: string) => {
    if (abortRef.current) abortRef.current.abort();
    setLookupFailed(false);
    if (value.replace(/\D/g, '').length < 8) { setRecipient(null); setResolving(false); return; }
    const controller = new AbortController();
    abortRef.current = controller;
    setResolving(true);
    getSupabaseClient().functions
      .invoke('resolve-recharge-recipient', { body: { phone: canonicalPhone(value) } })
      .then(({ data, error: lookupError }) => {
        if (controller.signal.aborted) return;
        // A lookup that did not answer is not "this number is not a user".
        if (lookupError || !data) setLookupFailed(true);
        else setRecipient(data as Recipient);
      })
      .catch(() => { if (!controller.signal.aborted) setLookupFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setResolving(false); });
  }, [canonicalPhone]);

  function onPhoneChange(v: string) {
    setPhone(v);
    setRecipient(null);
    setLookupFailed(false);
    // An answer for the number before this edit must not land on this one.
    if (abortRef.current) abortRef.current.abort();
    setResolving(v.replace(/\D/g, '').length >= 8);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => resolve(v), 400);
  }

  // null while the amount cannot be paid: the summary then shows no numbers. It
  // used to quote a total for 1,000,000 USD that the server refused at the end.
  const { amountUsd, problem: amountProblem } = checkRechargeAmount(amount, LIMITS);
  // Single source of truth for the recharge fee — the SAME helper the mobile app
  // uses (@tricigo/utils: 3% with a $0.50 floor, additive), so the displayed
  // commission is guaranteed identical to the in-app recharge.
  const usd = (value: number) => `$${value.toFixed(2)}`;
  const fee = amountUsd === null ? '—' : usd(computeRechargeFeeUsd(amountUsd));
  const total = amountUsd === null ? '—' : usd(computeRechargeChargeUsd(amountUsd));
  const willReceive = rate && amountUsd !== null ? `${Math.round(amountUsd * rate).toLocaleString('es-CU')} TriciCoin` : '—';

  // Human age of the quoted rate. Coarse on purpose — the useful signal is the
  // order of magnitude ("a few minutes" vs "3 days"), not the exact minute.
  const rateAge = rateAgeH === null ? null
    : rateAgeH < 1 ? t('recharge.rate_ago_minutes')
    : rateAgeH < 24 ? t('recharge.rate_ago_hours', { count: Math.round(rateAgeH) })
    : t('recharge.rate_ago_days', { count: Math.round(rateAgeH / 24) });
  const rateStale = rateAgeH !== null && rateAgeH >= RATE_STALE_WARN_H;

  const asksPhone = provider === 'netopia';
  const problems: Record<Field, string | null> = {
    phone: phone.replace(/\D/g, '').length < 8 ? t('recharge.error_phone')
      : lookupFailed ? t('recharge.error_phone_check')
      : recipient && !recipient.found ? t('recharge.recipient_not_found')
      : null,
    amount: amountProblem ? t(`recharge.error_amount_${amountProblem}`, { ...LIMITS }) : null,
    name: payerName.trim().length >= 2 ? null : t('recharge.error_name'),
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? null : t('recharge.error_email'),
    tel: asksPhone && !typedPhone(payerPhone) ? t('recharge.error_payer_phone') : null,
    country: cardCountry ? null : t('common:wallet.card_country_required'),
  };
  // Leaving an empty field says nothing; trying to pay says everything.
  const leave = (field: Field, value: string) => {
    setFocused(null);
    if (value.trim()) setTouched((prev) => ({ ...prev, [field]: true }));
  };
  const shown = (field: Field) => (touched[field] ? problems[field] : null);
  // The lookup's own answer does not wait for the field to lose focus.
  const phoneError = lookupFailed || recipient?.found === false ? problems.phone : shown('phone');

  async function handlePay() {
    setError(null);
    const firstWrong = (['phone', 'amount', 'name', 'email', 'tel', 'country'] as const).find((f) => problems[f]);
    if (firstWrong || amountUsd === null || !recipient?.found) {
      setTouched({ phone: true, amount: true, name: true, email: true, tel: true, country: true });
      if (lookupFailed) resolve(phone);
      if (firstWrong) document.getElementById(`rec-${firstWrong}`)?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const { data, error: efErr } = await getSupabaseClient().functions.invoke(`create-${provider}-recharge-intent`, {
        body: {
          phone: canonicalPhone(phone), amount_usd: amountUsd, payer_email: email, payer_name: payerName.trim(), billing_country: cardCountry,
          ...(asksPhone && { payer_phone: typedPhone(payerPhone) }),
        },
      });
      // Prefer the server's own message. On a non-2xx it lives in the Response
      // body behind efErr.context; on a 200-with-ok:false it is already in data.
      const body: EfErrorBody | null = efErr ? await efErrorBody(efErr) : (data as EfErrorBody);
      if (efErr || !body?.ok || !body.redirectUrl) {
        // In the language of who pays. What the server says stays out: it is Spanish, or what NETOPIA or the
        // database answered, in English. The log goes to Sentry, so it has only the code.
        console.error('Recharge not started:', body?.error);
        const msg = body?.error === 'amount_too_low' || body?.error === 'amount_too_high'
          ? t(`recharge.error_${body.error}`, { ...LIMITS })
          : t(REFUSALS[body?.error ?? ''] ?? 'recharge.error');
        setError(msg);
        setSubmitting(false);
        return;
      }
      window.location.href = body.redirectUrl; // → provider hosted page (NETOPIA / Stripe)
    } catch {
      setError(t('recharge.error'));
      setSubmitting(false);
    }
  }

  // ── styles ──
  const fieldWrap = (key: Field, invalid = false): CSSProperties => ({
    display: 'flex', alignItems: 'center',
    borderRadius: 12,
    border: `1.5px solid ${invalid ? 'var(--error, #d14343)' : focused === key ? 'var(--primary)' : 'var(--border)'}`,
    background: 'var(--bg-card)',
    boxShadow: focused === key && !invalid ? '0 0 0 3px var(--primary-alpha-10, rgba(255,77,0,0.12))' : 'none',
    transition: 'border-color 160ms, box-shadow 160ms',
    overflow: 'hidden',
  });
  const prefix: CSSProperties = {
    padding: '0 0.85rem', height: 50, display: 'flex', alignItems: 'center',
    color: 'var(--text-secondary)', fontWeight: 600, fontSize: '0.95rem',
    borderRight: '1px solid var(--border-light)', background: 'var(--bg-hover, transparent)',
    fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
  };
  const inputBare: CSSProperties = {
    flex: 1, height: 50, border: 'none', outline: 'none', background: 'transparent',
    color: 'var(--text-primary)', fontSize: '1rem', padding: '0 0.9rem', minWidth: 0,
    fontFamily: 'inherit',
  };
  const label: CSSProperties = {
    fontWeight: 600, fontSize: '0.82rem', color: 'var(--text-secondary)',
    marginBottom: '0.4rem', display: 'block', letterSpacing: '0.01em',
  };
  const helper: CSSProperties = { fontSize: '0.76rem', color: 'var(--text-tertiary)', marginTop: '0.4rem' };

  // In every state: the server's HTML is the loading one, and without it the page
  // Google reads had no text at all (TG-127).
  const identity = (
    <div className="recharge-intro" style={{ textAlign: 'center', marginBottom: '1.75rem' }}>
      <div style={{ fontSize: '1.35rem', fontWeight: 800, letterSpacing: '-0.02em', marginBottom: '0.85rem' }}>
        <Image src="/images/coins/tricoin-stack.png" width={40} height={40} unoptimized alt="" style={{ verticalAlign: 'middle', marginRight: '0.55rem' }} />
        Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
      </div>
      <h1 style={{ fontSize: '1.7rem', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15, margin: 0 }}>
        {t('recharge.title')}
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', margin: '0.5rem 0 0', lineHeight: 1.5 }}>
        {t('recharge.subtitle')}
      </p>
      {/* First thing on the page: the server refuses a payment from Cuba, and
          that was only said after filling in every field. */}
      <p style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-primary)', margin: '0.85rem 0 0' }}>
        {t('recharge.from_abroad')}
      </p>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.2rem 0 0', lineHeight: 1.45 }}>
        {t('recharge.from_abroad_note')}
      </p>
    </div>
  );

  // Coming back from "cancel" with no answer yet, the payer did cancel.
  const resultText = result === 'credited' ? t('recharge.success')
    : result === 'processing' ? t(returnStatus === 'cancel' ? 'recharge.cancelled' : 'recharge.processing')
    : t(`recharge.${result}`);
  // NETOPIA always comes back with "processing": "cancel" is Stripe's, where the payer did cancel.
  const pending = recharge.pending && !(returnStatus === 'cancel' && result === 'processing');
  const resultBanner = returnStatus && (
    <div role="status" style={{
      display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.85rem 1rem', marginBottom: '1.25rem',
      borderRadius: 12, fontSize: '0.9rem', fontWeight: 600, maxWidth: 460,
      border: `1px solid ${result === 'credited' ? 'var(--success, #1a7f55)' : result === 'declined' ? 'var(--error, #d14343)' : 'var(--border)'}`,
      background: result === 'credited' ? 'var(--success-alpha-10, rgba(26,127,85,0.1))' : 'var(--bg-card)',
      color: 'var(--text-primary)',
    }}>
      <span style={{ flexShrink: 0, display: 'flex' }}>
        {result === 'credited' ? <IconCheck color="var(--success, #1a7f55)" /> : result === 'declined' ? <IconX /> : <IconInfo />}
      </span>
      <span>
        {resultText}
        {recharge.unprocessed && <> {t('recharge_check.not_started')}</>}
      </span>
    </div>
  );
  const pendingBlock = pending && <RechargePending intentId={returnIntent} recharge={recharge} />;

  // While the flag is still resolving, show a spinner — NOT "no disponible".
  // (The flag's false default would otherwise flash the unavailable message for
  // a frame before the real value arrives.)
  if (flagLoading) {
    return (
      <main style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
        {identity}
        <span
          className="tg-flag-spin"
          aria-label={t('recharge.loading', { defaultValue: 'Cargando' })}
          style={{ width: 30, height: 30, border: '3px solid var(--border)', borderTopColor: 'var(--primary)', borderRadius: '50%', display: 'inline-block' }}
        />
        <style>{'.tg-flag-spin{animation:tg-flag-spin 0.8s linear infinite}@keyframes tg-flag-spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.tg-flag-spin{animation:none}}'}</style>
      </main>
    );
  }

  if (!enabled) {
    return (
      <main style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
        {identity}
        {resultBanner}
        {pendingBlock}
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.95rem' }}>
          {t('recharge.unavailable', { defaultValue: 'No disponible por el momento.' })}
        </p>
      </main>
    );
  }

  // No form to pay again while the payment can still be charged. Credited, the form goes too:
  // another recharge takes one more tap.
  if (returnStatus && (pending || result === 'credited')) {
    return (
      <main style={{ maxWidth: 460, margin: '0 auto', padding: '2.5rem 1.25rem 3.5rem' }}>
        {identity}
        {resultBanner}
        {pendingBlock}
        {result === 'credited' && (
          <button
            type="button"
            className="btn-base btn-secondary-outline"
            style={{ width: '100%', minHeight: 48 }}
            onClick={() => {
              setReturnStatus(null);
              setReturnIntent('');
            }}
          >
            {t('recharge.another')}
          </button>
        )}
      </main>
    );
  }

  return (
    <main className="family-topup">
      <div className="family-topup__story">
        {identity}
        <ChapterArt topic="money" />
        <p>{t('explore.topupStep')}</p>
      </div>

      <div>
      {resultBanner}
      {/* Card */}
      <div style={{
        background: 'var(--bg-card)', border: '1px solid var(--border-light)', borderRadius: 18,
        padding: '1.5rem 1.35rem', boxShadow: '0 6px 24px rgba(0,0,0,0.06)',
      }}>
        {/* 1 — recipient phone */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label htmlFor="rec-phone" style={label}>{t('recharge.recipient_phone')}</label>
          <div style={fieldWrap('phone', !!phoneError)}>
            <span style={prefix}>+53</span>
            <input
              id="rec-phone" value={phone} onChange={(e) => onPhoneChange(e.target.value)}
              onFocus={() => setFocused('phone')} onBlur={() => leave('phone', phone)}
              inputMode="numeric" autoComplete="off" placeholder={t('recharge.phone_placeholder')}
              aria-label={t('recharge.recipient_phone')} aria-invalid={!!phoneError} aria-describedby="rec-phone-error" style={inputBare}
            />
          </div>
          {resolving && <p style={helper}>{t('recharge.resolving', { defaultValue: 'Buscando…' })}</p>}
          {!resolving && recipient?.found && (
            <p style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.5rem',
              fontSize: '0.86rem', fontWeight: 600, color: 'var(--success, #1a7f55)',
            }}>
              <IconCheck color="var(--success, #1a7f55)" />
              {t('recharge.recipient_found', { name: recipient.fullName })}
            </p>
          )}
          <FieldError id="rec-phone-error" text={resolving ? null : phoneError} />
        </div>

        {/* 2 — amount */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label htmlFor="rec-amount" style={label}>{t('recharge.amount')}</label>
          <div style={fieldWrap('amount', !!shown('amount'))}>
            <span style={prefix}>$</span>
            <input
              id="rec-amount" value={amount} onChange={(e) => setAmount(e.target.value)}
              onFocus={() => setFocused('amount')} onBlur={() => leave('amount', amount)}
              inputMode="decimal" autoComplete="off" placeholder={t('recharge.amount_placeholder')}
              aria-label={t('recharge.amount')} aria-invalid={!!shown('amount')} aria-describedby="rec-amount-range rec-amount-error" style={{ ...inputBare, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}
            />
            <span style={{ ...prefix, borderRight: 'none', borderLeft: '1px solid var(--border-light)', fontSize: '0.85rem' }}>USD</span>
          </div>
          <p id="rec-amount-range" style={{ ...helper, lineHeight: 1.45 }}>
            {t('recharge.amount_range', { ...LIMITS, pct: RECHARGE_FEE_PCT * 100, feeMin: RECHARGE_FEE_MIN_USD.toFixed(2) })}
          </p>
          <FieldError id="rec-amount-error" text={shown('amount')} />
        </div>

        {/* 3 — summary (the trust centerpiece: clear fees) */}
        <div style={{
          background: 'var(--bg-hover, rgba(0,0,0,0.03))', borderRadius: 14, padding: '0.9rem 1rem', marginBottom: '1.25rem',
        }}>
          <SummaryRow
            label={t('recharge.rate')}
            value={rate ? `${rate.toLocaleString('es-CU')} CUP / USD` : '—'}
            hint={rate && rateAge ? t('recharge.rate_updated', { ago: rateAge }) : undefined}
          />
          {quote?.fromElToque && <RateSource style={{ marginBottom: '0.3rem' }} />}
          <SummaryRow label={t('recharge.fee')} value={fee} />
          <SummaryRow label={t('recharge.total')} value={total} bold />
          <div style={{ height: 1, background: 'var(--border-light)', margin: '0.65rem 0' }} />
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', fontWeight: 600 }}>{t('recharge.will_receive')}</span>
            <span style={{ color: 'var(--primary-text)', fontWeight: 800, fontSize: '1.15rem', fontVariantNumeric: 'tabular-nums' }}>
              {willReceive}
            </span>
          </div>

          {/* Stale-rate notice. Advisory, never blocking: the Edge Function still
              accepts the payment under 24h, so refusing here would cost a real
              recharge to prevent a small quote drift. Uses an icon + wording (not
              colour alone) so it survives colour-blindness and greyscale. */}
          {rateStale && rateAgeH !== null && (
            <div
              role="status"
              style={{
                display: 'flex', alignItems: 'flex-start', gap: '0.45rem',
                marginTop: '0.7rem', padding: '0.55rem 0.65rem',
                borderRadius: 10,
                border: '1px solid var(--warning-border, rgba(180,120,0,0.35))',
                background: 'var(--warning-bg, rgba(255,176,32,0.10))',
                color: 'var(--warning-text, #8a5a00)',
                fontSize: '0.78rem', lineHeight: 1.45,
              }}
            >
              <span style={{ flexShrink: 0, marginTop: 1 }}><IconInfo /></span>
              <span>
                {rateAgeH! < 24
                  ? t('recharge.rate_stale_hours', { count: Math.round(rateAgeH!) })
                  : t('recharge.rate_stale_days', { count: Math.round(rateAgeH! / 24) })}
              </span>
            </div>
          )}
        </div>

        {/* 4 — payer name */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label htmlFor="rec-name" style={label}>{t('recharge.payer_name')}</label>
          <div style={fieldWrap('name', !!shown('name'))}>
            <input
              id="rec-name" value={payerName} onChange={(e) => setPayerName(e.target.value)}
              onFocus={() => setFocused('name')} onBlur={() => leave('name', payerName)}
              type="text" autoComplete="name" maxLength={60} placeholder={t('recharge.name_placeholder')}
              aria-label={t('recharge.payer_name')} aria-invalid={!!shown('name')} aria-describedby="rec-name-error" style={inputBare}
            />
          </div>
          <FieldError id="rec-name-error" text={shown('name')} />
        </div>

        {/* 5 — payer email */}
        <div style={{ marginBottom: '1.4rem' }}>
          <label htmlFor="rec-email" style={label}>{t('recharge.payer_email')}</label>
          <div style={fieldWrap('email', !!shown('email'))}>
            <input
              id="rec-email" value={email} onChange={(e) => setEmail(e.target.value)}
              onFocus={() => setFocused('email')} onBlur={() => leave('email', email)}
              type="email" inputMode="email" autoComplete="email" placeholder={t('recharge.payer_email_placeholder', { defaultValue: 'correo@ejemplo.com' })}
              aria-label={t('recharge.payer_email')} aria-invalid={!!shown('email')} aria-describedby="rec-email-error" style={inputBare}
            />
          </div>
          <FieldError id="rec-email-error" text={shown('email')} />
        </div>

        {/* 6 — payer phone, only for NETOPIA */}
        {asksPhone && (
          <div style={{ marginBottom: '1.4rem' }}>
            <label htmlFor="rec-tel" style={label}>{t('recharge.payer_phone')}</label>
            <div style={fieldWrap('tel', !!shown('tel'))}>
              <input
                id="rec-tel" value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)}
                onFocus={() => setFocused('tel')} onBlur={() => leave('tel', payerPhone)}
                type="tel" inputMode="tel" autoComplete="tel" maxLength={24} placeholder={t('recharge.payer_phone_placeholder')}
                aria-label={t('recharge.payer_phone')} aria-invalid={!!shown('tel')} aria-describedby="rec-tel-hint rec-tel-error" style={inputBare}
              />
            </div>
            <p id="rec-tel-hint" style={{ ...helper, lineHeight: 1.45 }}>{t('recharge.payer_phone_hint')}</p>
            <FieldError id="rec-tel-error" text={shown('tel')} />
          </div>
        )}

        {/* 7 — the country of the payer's card */}
        <div style={{ marginBottom: '1.4rem' }}>
          <label htmlFor="rec-country" style={label}>{t('common:wallet.card_country')}</label>
          <div style={fieldWrap('country', !!shown('country'))}>
            <CardCountrySelect
              id="rec-country" value={cardCountry} onChange={setCardCountry} disabled={submitting}
              onFocus={() => setFocused('country')} onBlur={() => setFocused(null)}
              aria-invalid={!!shown('country')} aria-describedby="rec-country-hint rec-country-error" style={inputBare}
            />
          </div>
          <p id="rec-country-hint" style={{ ...helper, lineHeight: 1.45 }}>{t('common:wallet.card_country_hint')}</p>
          <FieldError id="rec-country-error" text={shown('country')} />
        </div>

        {error && (
          <p role="alert" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--error, #d14343)', fontSize: '0.86rem', marginBottom: '0.85rem', fontWeight: 600 }}>
            <IconX /> {error}
          </p>
        )}

        {/* 8 — pay */}
        <button
          onClick={handlePay} disabled={submitting || resolving}
          onMouseEnter={() => setBtnHover(true)} onMouseLeave={() => setBtnHover(false)}
          style={{
            width: '100%', height: 52, borderRadius: 13, border: 'none',
            background: 'var(--primary)', color: 'var(--on-primary)', fontWeight: 800, fontSize: '1.02rem',
            cursor: submitting || resolving ? 'default' : 'pointer',
            opacity: submitting || resolving ? 0.55 : 1,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
            transition: 'transform 160ms, filter 160ms, opacity 160ms',
            transform: btnHover && !resolving && !submitting ? 'translateY(-1px)' : 'none',
            filter: btnHover && !resolving && !submitting ? 'brightness(1.05)' : 'none',
          }}
        >
          {submitting && <Spinner />}
          {submitting ? `${t('recharge.pay')}…` : t('recharge.pay')}
        </button>

        {/* 9 — who takes the payment and with which cards */}
        <p style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', color: 'var(--text-tertiary)', fontSize: '0.78rem', margin: '1rem 0 0' }}>
          <span style={{ flexShrink: 0, display: 'flex' }}><IconLock /></span> {t(`recharge.paid_with_${provider}`)}
        </p>
      </div>
      </div>
    </main>
  );
}

function FieldError({ id, text }: { id: string; text: string | null }) {
  return (
    <p id={id} role="alert" style={{ margin: text ? '0.4rem 0 0' : 0, fontSize: '0.82rem', fontWeight: 600, color: 'var(--error, #d14343)' }}>
      {text}
    </p>
  );
}

function SummaryRow({ label, value, bold, hint }: { label: string; value: string; bold?: boolean; hint?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '0.22rem 0' }}>
      <span style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: '0.4rem' }}>
        {/* Age sits beside the rate, not on its own row: it qualifies this number
            specifically, and a separate row would read as another cost line. */}
        {hint && <span style={{ color: 'var(--text-tertiary, var(--text-secondary))', fontSize: '0.76rem' }}>{hint}</span>}
        <span style={{ color: 'var(--text-primary)', fontSize: '0.92rem', fontWeight: bold ? 700 : 500, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
      </span>
    </div>
  );
}

function IconCheck({ color = 'currentColor' }: { color?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
function IconX() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--error, #d14343)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
function IconInfo() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}
function IconLock() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}
function Spinner() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="tg-spin">
      <style>{'.tg-spin{animation:tg-spin .8s linear infinite}@keyframes tg-spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.tg-spin{animation:none}}'}</style>
      <circle cx="12" cy="12" r="9" stroke="rgba(255,255,255,0.35)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
