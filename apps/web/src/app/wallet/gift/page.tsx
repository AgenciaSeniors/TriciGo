'use client';

/**
 * Send gift (web) — parity con apps/client/app/wallet/gift.tsx. Closed-loop
 * TriciCoin gift: look up an active user by gift code or phone, then send.
 * Recipient lookup + anti-self guard + amount validation mirror the native
 * screen; the server `send_gift` RPC enforces the rest. "Escanear QR" opens
 * /wallet/gift/scan, which reads a friend's QR with the camera and comes back
 * here with ?code=, like the app's GiftQrScanner (TG-18, point 5).
 */
import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GIFT_MAX_TRC, walletService, referralService } from '@tricigo/api';
import { formatTRC, getErrorMessage, isValidContactPhone } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../providers';
import { redirectToLogin } from '@/lib/loginReturn';
import { copyText, shareOrCopy } from '@/lib/rideShare';
import { useShareAction, wasShared } from '@/lib/useShareAction';
import { forgetGift, startGift } from '@/lib/giftAttempt';
import { serverRefused } from '@/lib/serverVerdict';
import { ChoiceMark } from '@/components/ui/ChoiceMark';
import { FormButton, FormField, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import './gift.css';

type LookupMode = 'code' | 'phone';
type Recipient = { id: string; full_name: string };
// A failed balance request is not a balance of 0 (TG-111).
type BalanceState = 'loading' | 'ready' | 'error';

/** What send_gift says when it refuses, in English or as a DETAIL, and what the person reads. */
const SEND_REFUSALS: readonly (readonly [string, string])[] = [
  ['Insufficient balance', 'web:gift.refused_balance'],
  ['Your wallet is frozen', 'web:gift.refused_frozen'],
  ['Recipient wallet is frozen', 'web:gift.refused_recipient'],
  ['Recipient not found or inactive', 'web:gift.refused_recipient'],
  ['Cannot gift to yourself', 'common:gift.cannot_self'],
  ['gift_rate_limited', 'web:gift.refused_limit'],
];

/**
 * Another account starts from an empty page. The recipient, the amount and the key of the gift used to
 * stay: a gift of the first account whose answer was lost would count as sent by the second.
 */
export default function GiftPage() {
  const { user } = useAuth();
  return <GiftForm key={user?.id ?? 'signed-out'} />;
}

function GiftForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useTranslation('common');
  const { user, isLoading: authLoading, isAuthenticated } = useAuth();

  const [balance, setBalance] = useState(0);
  const [balanceState, setBalanceState] = useState<BalanceState>('loading');
  const [myCode, setMyCode] = useState('');
  const [mode, setMode] = useState<LookupMode>('code');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Each problem is said where it is: the search at its field, the gift at its button.
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) redirectToLogin(router);
  }, [authLoading, isAuthenticated, router]);

  // Only the latest load may write the balance, and a refresh that fails after
  // the balance was known keeps it: the error is only for "never loaded".
  const balanceStateRef = useRef<BalanceState>('loading');
  const balanceLoadRef = useRef(0);
  const loadBalance = useCallback(async () => {
    if (!user?.id) return;
    const load = ++balanceLoadRef.current;
    const hadBalance = balanceStateRef.current === 'ready';
    const setState = (next: BalanceState) => {
      balanceStateRef.current = next;
      setBalanceState(next);
    };
    if (!hadBalance) setState('loading');
    try {
      const bal = await walletService.getBalance(user.id, 'customer_cash');
      if (load !== balanceLoadRef.current) return;
      setBalance(bal.available);
      setState('ready');
    } catch {
      if (load !== balanceLoadRef.current) return;
      if (!hadBalance) setState('error');
    }
  }, [user?.id]);

  useEffect(() => {
    balanceStateRef.current = 'loading';
    setBalanceState('loading');
    setBalance(0);
    void loadBalance();
  }, [loadBalance]);

  // "Escanear QR" only where the browser can open a camera at all (it cannot
  // on plain http or in very old browsers). Read after mount: the server
  // render has no navigator.
  const [canScan, setCanScan] = useState(false);
  useEffect(() => {
    setCanScan(typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function');
  }, []);

  // The code to receive gifts loads on its own, so a failed balance request
  // does not hide it. It has its own failure too: "…" used to stay for ever.
  const [codeFailed, setCodeFailed] = useState(false);
  const [codeAttempt, setCodeAttempt] = useState(0);
  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    setMyCode('');
    setCodeFailed(false);
    referralService.getOrCreateReferralCode(user.id)
      .then((code) => { if (alive) { setMyCode(code); setCodeFailed(!code); } })
      .catch(() => { if (alive) setCodeFailed(true); });
    return () => { alive = false; };
  }, [user?.id, codeAttempt]);

  // Only the last search counts: changing the mode or the text, or searching again, drops the answer
  // of the one before. A late one used to put another person as the recipient.
  const lookupRef = useRef(0);
  const dropLookup = useCallback(() => {
    lookupRef.current += 1;
    setSearching(false);
    setSearchError(null);
  }, []);
  const lookUp = useCallback(async (find: () => Promise<Recipient | null>) => {
    const lookup = ++lookupRef.current;
    setSearching(true);
    setSearchError(null);
    setSent(null);
    setRecipient(null);
    try {
      const found = await find();
      if (lookup !== lookupRef.current) return;
      if (!found) setSearchError(t('gift.recipient_not_found', { defaultValue: 'Usuario no encontrado' }));
      else if (found.id === user?.id) setSearchError(t('gift.cannot_self', { defaultValue: 'No puedes regalarte a ti mismo' }));
      else setRecipient({ id: found.id, full_name: found.full_name });
    } catch (err) {
      if (lookup === lookupRef.current) setSearchError(getErrorMessage(err, t));
    } finally {
      if (lookup === lookupRef.current) setSearching(false);
    }
  }, [user?.id, t]);

  function handleSearch(e?: FormEvent) {
    e?.preventDefault();
    const q = query.trim();
    if (!q || searching) return;
    if (mode === 'phone' && !isValidContactPhone(q)) { setSearchError(t('errors.contact_phone_invalid')); return; }
    void lookUp(() => (mode === 'code' ? walletService.findUserByGiftCode(q) : walletService.findUserByPhone(q)));
  }

  // Deep link: /gift/<code> redirects here with ?code=, auto-resolving. Only
  // with a session: the lookup refuses anyone else (401).
  const openedCodeRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated) return;
    const codeParam = searchParams.get('code');
    // Once per link: a change of language used to look it up again and drop the gift being written.
    if (codeParam?.trim() && openedCodeRef.current !== codeParam) {
      openedCodeRef.current = codeParam;
      setMode('code');
      setQuery(codeParam);
      void lookUp(() => walletService.findUserByGiftCode(codeParam.trim()));
    }
  }, [isAuthenticated, searchParams, lookUp]);

  // The send flow only with a known balance above 0. With a real 0 the page
  // says so at the start and links to the recharge (TG-111), like the app.
  const canGive = balanceState === 'ready' && balance > 0;
  const noBalance = balanceState === 'ready' && balance <= 0;

  const numericAmount = parseInt(amount, 10);
  const amountValid = Number.isFinite(numericAmount) && numericAmount > 0 && numericAmount <= Math.min(balance, GIFT_MAX_TRC);
  const amountError = !amount || amountValid ? null
    : numericAmount > Math.min(balance, GIFT_MAX_TRC) ? (balance > GIFT_MAX_TRC
      ? t('web:gift.amount_over_max', { max: formatTRC(GIFT_MAX_TRC) }) : t('web:gift.amount_over', { balance: formatTRC(balance) }))
    : t('web:gift.amount_min');

  /** Why the gift did not go out, or that nobody knows whether it did. */
  const sendProblem = (err: unknown, again: boolean): string => {
    // The same gift again keeps its key (lib/giftAttempt.ts), so it is not charged twice.
    if (!serverRefused(err)) return t('web:gift.send_unknown');
    // It says no to this try, and nobody knows about the one before: never that nothing was charged.
    if (again) return t('web:gift.refused_again');
    const { message = '', details } = err as { message?: string; details?: unknown };
    const known = SEND_REFUSALS.find(([said]) => said === details || message.startsWith(said));
    return known ? t(known[1]) : t('web:gift.send_failed');
  };

  const sendingRef = useRef(false);
  async function handleSend(e?: FormEvent) {
    e?.preventDefault();
    if (!user?.id || !recipient || !amountValid || sendingRef.current) return;
    sendingRef.current = true;
    setSendError(null);
    const gift = { from: user.id, to: recipient.id, amount: numericAmount };
    const { key, again } = startGift(gift);
    setSubmitting(true);
    try {
      // Web "Regalar" is the passenger surface → gift from customer_cash.
      await walletService.sendGift(
        user.id,
        recipient.id,
        numericAmount,
        note.trim() || undefined,
        'customer_cash',
        key,
      );
      forgetGift(gift);
      // The key exists since the round 8 fixes: its {{amount}} and {{name}} need the values
      // (a defaultValue with the text already built is no longer used).
      setSent(again
        ? t('web:gift.sent_once', { amount: formatTRC(numericAmount), name: recipient.full_name })
        : t('gift.success_msg', {
          defaultValue: 'Le enviaste {{amount}} a {{name}}',
          amount: formatTRC(numericAmount),
          name: recipient.full_name,
        }));
      setRecipient(null);
      setAmount('');
      setNote('');
      setQuery('');
      // Refresh balance. A failed refresh keeps the balance already shown.
      void loadBalance();
    } catch (err) {
      if (!again && serverRefused(err)) forgetGift(gift);
      setSendError(sendProblem(err, again));
    } finally {
      sendingRef.current = false;
      setSubmitting(false);
    }
  }

  // The button that was pressed is gone with the form: the confirmation takes the focus, so it is on
  // screen and read out loud.
  const sentRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sent) sentRef.current?.focus(); }, [sent]);

  const copy = useShareAction(`copy:${myCode}`);
  const share = useShareAction(`share:${myCode}`);
  const shareMessage = t('gift.share_code_message', {
    defaultValue: 'Envíame un regalo en TriciGo con mi código: {{code}}',
    code: myCode,
  });
  const codeFailedToLeave = copy.outcome === 'failed' || share.outcome === 'failed';

  return (
    <main className="page-main gift-page">
      <div className="page-container">
        <Link href="/wallet" className="gift-back">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
          {t('back', { defaultValue: 'Volver' })}
        </Link>
        <h1 className="gift-title">{t('gift.title', { defaultValue: 'Enviar regalo' })}</h1>

        {/* Balance */}
        {balanceState === 'error' ? (
          <section className="gift-card" role="alert">
            <p>{t('gift.balance_load_error', { defaultValue: 'No pudimos cargar tu saldo. Inténtalo de nuevo.' })}</p>
            <FormButton onClick={() => { void loadBalance(); }}>{t('retry', { defaultValue: 'Reintentar' })}</FormButton>
          </section>
        ) : (
          <section className="gift-card gift-balance">
            <span>{t('gift.your_balance', { defaultValue: 'Tu saldo' })}</span>
            <strong>{balanceState === 'ready' ? formatTRC(balance) : '…'}</strong>
          </section>
        )}

        {sent && (
          <div ref={sentRef} tabIndex={-1} className="gift-sent">
            <FormMessage tone="success">{sent}</FormMessage>
          </div>
        )}

        {/* Nothing to give: say so before the lookup, and point to the recharge. */}
        {noBalance && (
          <section className="gift-card">
            <h2>{t('gift.no_balance_title', { defaultValue: 'No tienes saldo para regalar' })}</h2>
            <p>{t('gift.no_balance_desc', { defaultValue: 'Recarga TriciCoin para enviar un regalo. Puedes seguir recibiendo regalos con tu código.' })}</p>
            <Link href="/wallet#wallet-recharge" className="gift-link gift-link--primary">
              {t('wallet.recharge_cta', { defaultValue: 'Recargar saldo' })}
            </Link>
          </section>
        )}

        {/* Recipient lookup — only with a known balance to give, so an amount
            is never checked against a balance that did not load or is 0. */}
        {canGive && !recipient && (
          <form className="gift-card" onSubmit={handleSearch} noValidate>
            <h2 id="gift-find">{t('gift.find_recipient', { defaultValue: '¿A quién le regalas?' })}</h2>
            <div className="gift-modes" role="group" aria-labelledby="gift-find">
              {(['code', 'phone'] as LookupMode[]).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => { if (m === mode) return; dropLookup(); setMode(m); setQuery(''); }}>
                  {mode === m && <ChoiceMark />}
                  {m === 'code' ? t('gift.by_code', { defaultValue: 'Código' }) : t('gift.by_phone', { defaultValue: 'Teléfono' })}
                </button>
              ))}
            </div>
            <FormField
              key={mode}
              id="gift-query"
              label={mode === 'code' ? t('gift.code_placeholder', { defaultValue: 'Código del amigo' }) : t('web:gift.phone_label')}
              hint={mode === 'phone' ? t('trusted_contacts.phone_abroad_hint') : undefined}
              error={searchError}
            >
              {(control) => (
                <input
                  {...control}
                  type={mode === 'phone' ? 'tel' : 'text'}
                  autoComplete="off"
                  value={query}
                  onChange={(e) => { dropLookup(); setQuery(mode === 'code' ? e.target.value.toUpperCase() : e.target.value); }}
                  placeholder={mode === 'code' ? undefined : '+53XXXXXXXX'}
                  className="input-base"
                />
              )}
            </FormField>
            <FormButton type="submit" disabled={!query.trim() || searching} busy={searching}>
              {searching ? t('gift.searching', { defaultValue: 'Buscando…' }) : t('gift.search', { defaultValue: 'Buscar' })}
            </FormButton>
            {canScan ? (
              // A plain <a>, not next/link: the camera is allowed only in a
              // document loaded at /wallet/gift/scan (Permissions-Policy in
              // next.config.ts), and a client-side navigation would keep this
              // page's camera=().
              <a href="/wallet/gift/scan" className="gift-link">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" /></svg>
                {t('gift.scan_qr', { defaultValue: 'Escanear QR' })}
              </a>
            ) : null}
          </form>
        )}

        {/* To whom, how much and the message: the button says it all again before the money goes. */}
        {canGive && recipient && (
          <form className="gift-card" onSubmit={handleSend} noValidate>
            <div className="gift-recipient">
              <p>
                {t('gift.sending_to', { defaultValue: 'Le regalas a' })}
                <strong>{recipient.full_name}</strong>
              </p>
              <button type="button" disabled={submitting} onClick={() => { dropLookup(); setSendError(null); setRecipient(null); setQuery(''); }}>
                {t('gift.change', { defaultValue: 'Cambiar' })}
              </button>
            </div>
            <FormField
              id="gift-amount"
              label={t('gift.amount', { defaultValue: 'Monto del regalo' })}
              hint={t('web:gift.amount_hint')}
              error={amountError}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={9}
                  value={amount}
                  disabled={submitting}
                  onChange={(e) => { setSendError(null); setAmount(e.target.value.replace(/[^0-9]/g, '')); }}
                  placeholder="0"
                  className="input-base"
                />
              )}
            </FormField>
            <FormField id="gift-note" label={t('gift.message_optional', { defaultValue: 'Mensaje (opcional)' })}>
              {(control) => (
                <input {...control} type="text" value={note} disabled={submitting} onChange={(e) => { setSendError(null); setNote(e.target.value); }} maxLength={200} placeholder={t('gift.message_placeholder', { defaultValue: '¡Feliz cumple!' })} className="input-base" />
              )}
            </FormField>
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              {sendError && <FormMessage tone="error">{sendError}</FormMessage>}
              <FormButton id="gift-send" type="submit" disabled={!amountValid || submitting} busy={submitting} missing={amount ? null : t('web:gift.missing_amount')}>
                {submitting ? t('gift.sending', { defaultValue: 'Enviando…' })
                  : amountValid ? t('web:gift.send_to', { amount: formatTRC(numericAmount), name: recipient.full_name })
                  : t('gift.send', { defaultValue: 'Enviar regalo' })}
              </FormButton>
            </div>
          </form>
        )}

        {/* My code to receive */}
        <section className="gift-card gift-mine">
          <h2>{t('gift.my_code', { defaultValue: 'Tu código para recibir regalos' })}</h2>
          {codeFailed ? (
            <>
              <p role="alert">{t('gift.code_load_error', { defaultValue: 'No pudimos cargar tu código. Inténtalo de nuevo.' })}</p>
              <Button wide onClick={() => setCodeAttempt((n) => n + 1)}>{t('retry', { defaultValue: 'Reintentar' })}</Button>
            </>
          ) : (
            <>
              <p className="gift-code">{myCode || '…'}</p>
              {/* QR escaneable del código — un amigo lo escanea con la cámara del
                  teléfono y abre /gift/<code> (landing → pantalla de regalo precargada).
                  Parity con el QR nativo, que en el client sólo existe en mobile. */}
              {myCode ? (
                <div className="gift-qr">
                  <QRCodeSVG value={`https://tricigo.com/gift/${myCode}`} size={150} />
                </div>
              ) : null}
              <div className="gift-code-actions">
                <Button wide disabled={!myCode || copy.busy} onClick={() => { share.clear(); void copy.share(() => copyText(myCode)); }}>
                  {copy.outcome === 'copied' ? t('web:track.code_copied') : t('copy_code', { defaultValue: 'Copiar mi código' })}
                </Button>
                <Button wide disabled={!myCode || share.busy} onClick={() => { copy.clear(); void share.share(() => shareOrCopy({ text: shareMessage })); }}>
                  {share.outcome === 'copied' ? t('web:gift.message_copied') : t('gift.share_my_code', { defaultValue: 'Compartir mi código' })}
                </Button>
              </div>
              <p className="sr-only" role="status">
                {wasShared(copy.outcome) ? t('web:track.code_copied') : share.outcome === 'copied' ? t('web:gift.message_copied') : ''}
              </p>
              {codeFailedToLeave && <FormMessage tone="error">{t('web:gift.share_failed')}</FormMessage>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
