'use client';

/**
 * Send gift (web) — parity con apps/client/app/wallet/gift.tsx. Closed-loop
 * TriciCoin gift: look up an active user by gift code or phone, then send.
 * Recipient lookup + anti-self guard + amount validation mirror the native
 * screen; the server `send_gift` RPC enforces the rest. "Escanear QR" opens
 * /wallet/gift/scan, which reads a friend's QR with the camera and comes back
 * here with ?code=, like the app's GiftQrScanner (TG-18, point 5).
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { walletService, referralService } from '@tricigo/api';
import { formatTRC, getErrorMessage, isValidContactPhone, newGiftIdempotencyKey } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../providers';
import { redirectToLogin } from '@/lib/loginReturn';

type LookupMode = 'code' | 'phone';
type Recipient = { id: string; full_name: string };
// A failed balance request is not a balance of 0 (TG-111).
type BalanceState = 'loading' | 'ready' | 'error';

export default function GiftPage() {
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
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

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
    void loadBalance();
  }, [loadBalance]);

  // The code to receive gifts loads on its own, so a failed balance request
  // does not hide it.

  // "Escanear QR" only where the browser can open a camera at all (it cannot
  // on plain http or in very old browsers). Read after mount: the server
  // render has no navigator.
  const [canScan, setCanScan] = useState(false);
  useEffect(() => {
    setCanScan(typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function');
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    referralService.getOrCreateReferralCode(user.id)
      .catch(() => '')
      .then((code) => { if (alive) setMyCode(code); });
    return () => { alive = false; };
  }, [user?.id]);

  const applyFound = useCallback((found: Recipient | null) => {
    if (!found) { setFeedback({ kind: 'error', text: t('gift.recipient_not_found', { defaultValue: 'Usuario no encontrado' }) }); return; }
    if (found.id === user?.id) { setFeedback({ kind: 'error', text: t('gift.cannot_self', { defaultValue: 'No puedes regalarte a ti mismo' }) }); return; }
    setRecipient({ id: found.id, full_name: found.full_name });
    setFeedback(null);
  }, [user?.id, t]);

  const resolveByCode = useCallback(async (code: string) => {
    const c = code.trim();
    if (!c) return;
    setSearching(true);
    setRecipient(null);
    try {
      applyFound(await walletService.findUserByGiftCode(c));
    } catch (err) {
      setFeedback({ kind: 'error', text: getErrorMessage(err) });
    } finally {
      setSearching(false);
    }
  }, [applyFound]);

  async function handleSearch() {
    const q = query.trim();
    if (!q) return;
    if (mode === 'code') { void resolveByCode(q); return; }
    if (!isValidContactPhone(q)) { setFeedback({ kind: 'error', text: t('errors.contact_phone_invalid') }); return; }
    setSearching(true);
    setRecipient(null);
    try {
      applyFound(await walletService.findUserByPhone(q));
    } catch (err) {
      setFeedback({ kind: 'error', text: getErrorMessage(err) });
    } finally {
      setSearching(false);
    }
  }

  // Deep link: /gift/<code> redirects here with ?code=, auto-resolving. Only
  // with a session: the lookup refuses anyone else (401).
  useEffect(() => {
    if (!isAuthenticated) return;
    const codeParam = searchParams.get('code');
    if (codeParam) {
      setMode('code');
      setQuery(codeParam);
      void resolveByCode(codeParam);
    }
  }, [isAuthenticated, searchParams, resolveByCode]);

  // The send flow only with a known balance above 0. With a real 0 the page
  // says so at the start and links to the recharge (TG-111), like the app.
  const canGive = balanceState === 'ready' && balance > 0;
  const noBalance = balanceState === 'ready' && balance <= 0;

  const numericAmount = parseInt(amount, 10);
  const amountValid = Number.isFinite(numericAmount) && numericAmount > 0 && numericAmount <= balance;

  // One key per attempt (00518). It survives a retry — this send has no
  // timeout, so an error can surface long after the RPC already committed,
  // and replaying with the same key returns the original transfer instead of
  // debiting twice. It is discarded whenever the recipient, amount or note
  // changes, because replaying a key after an edit would resend the OLD gift
  // and silently drop the correction.
  const idempotencyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [recipient?.id, amount, note]);

  async function handleSend() {
    if (!user?.id || !recipient || !amountValid) return;
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newGiftIdempotencyKey();
    setSubmitting(true);
    try {
      // Web "Regalar" is the passenger surface → gift from customer_cash.
      await walletService.sendGift(
        user.id,
        recipient.id,
        numericAmount,
        note.trim() || undefined,
        'customer_cash',
        idempotencyKeyRef.current,
      );
      // The key exists since the round 8 fixes: its {{amount}} and {{name}} need the values
      // (a defaultValue with the text already built is no longer used).
      setFeedback({
        kind: 'success',
        text: t('gift.success_msg', {
          defaultValue: 'Le enviaste {{amount}} a {{name}}',
          amount: formatTRC(numericAmount),
          name: recipient.full_name,
        }),
      });
      setRecipient(null);
      setAmount('');
      setNote('');
      setQuery('');
      // Refresh balance. A failed refresh keeps the balance already shown.
      void loadBalance();
    } catch (err) {
      setFeedback({ kind: 'error', text: getErrorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCode() {
    if (!myCode) return;
    try {
      await navigator.clipboard.writeText(myCode);
      setFeedback({ kind: 'success', text: t('copied', { defaultValue: 'Copiado' }) });
    } catch {
      void handleShareCode();
    }
  }

  async function handleShareCode() {
    if (!myCode) return;
    const message = t('gift.share_code_message', {
      defaultValue: 'Envíame un regalo en TriciGo con mi código: {{code}}',
      code: myCode,
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ text: message });
      } else {
        await navigator.clipboard.writeText(message);
        setFeedback({ kind: 'success', text: t('copied', { defaultValue: 'Copiado' }) });
      }
    } catch { /* user cancelled */ }
  }

  const card: React.CSSProperties = { padding: '1rem', borderRadius: '0.85rem', border: '1px solid var(--border)', background: 'var(--bg-card)' };

  return (
    <main className="page-main">
      <div className="page-container" style={{ maxWidth: 520 }}>
        <Link href="/wallet" style={{ color: 'var(--primary-text)', textDecoration: 'none', fontSize: '0.875rem' }}>&larr; {t('back', { defaultValue: 'Volver' })}</Link>
        <h1 style={{ fontSize: 'clamp(1.4rem,4vw,1.9rem)', fontWeight: 800, margin: '1rem 0 1rem' }}>
          {t('gift.title', { defaultValue: 'Enviar regalo' })}
        </h1>

        {feedback && (
          <p role={feedback.kind === 'error' ? 'alert' : undefined} aria-live="polite" style={{ fontSize: '0.85rem', marginBottom: '0.75rem', color: feedback.kind === 'error' ? 'var(--error, #dc2626)' : '#16a34a' }}>{feedback.text}</p>
        )}

        {/* Balance */}
        {balanceState === 'error' ? (
          <div role="alert" style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '1rem' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('gift.balance_load_error', { defaultValue: 'No pudimos cargar tu saldo. Inténtalo de nuevo.' })}</span>
            <button type="button" onClick={() => { void loadBalance(); }}
              style={{ flexShrink: 0, padding: '0.45rem 0.9rem', borderRadius: '0.6rem', border: '1px solid var(--primary)', background: 'var(--bg-page)', color: 'var(--primary-text)', fontWeight: 600, cursor: 'pointer' }}>
              {t('retry', { defaultValue: 'Reintentar' })}
            </button>
          </div>
        ) : (
          <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', background: 'rgba(255,77,0,0.06)' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('gift.your_balance', { defaultValue: 'Tu saldo' })}</span>
            <span style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--primary-text)' }}>{balanceState === 'ready' ? formatTRC(balance) : '…'}</span>
          </div>
        )}

        {/* Nothing to give: say so before the lookup, and point to the recharge. */}
        {noBalance && (
          <div style={{ ...card, marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.35rem' }}>{t('gift.no_balance_title', { defaultValue: 'No tienes saldo para regalar' })}</div>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
              {t('gift.no_balance_desc', { defaultValue: 'Recarga TriciCoin para enviar un regalo. Puedes seguir recibiendo regalos con tu código.' })}
            </p>
            <Link href="/wallet#wallet-recharge"
              style={{ display: 'block', textAlign: 'center', padding: '0.75rem', borderRadius: '0.7rem', background: 'var(--primary)', color: 'var(--on-primary)', fontWeight: 700, textDecoration: 'none' }}>
              {t('wallet.recharge_cta', { defaultValue: 'Recargar saldo' })}
            </Link>
          </div>
        )}

        {/* Recipient lookup — only with a known balance to give, so an amount
            is never checked against a balance that did not load or is 0. */}
        {!canGive ? null : !recipient ? (
          <div style={{ ...card, marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem' }}>{t('gift.find_recipient', { defaultValue: '¿A quién le regalas?' })}</div>
            <div style={{ display: 'flex', marginBottom: '0.75rem' }}>
              {(['code', 'phone'] as LookupMode[]).map((m) => (
                <button key={m} type="button" onClick={() => { setMode(m); setQuery(''); }}
                  style={{ flex: 1, padding: '0.5rem', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', border: '1px solid var(--border)',
                    borderRadius: m === 'code' ? '0.5rem 0 0 0.5rem' : '0 0.5rem 0.5rem 0',
                    background: mode === m ? 'var(--primary)' : 'var(--bg-page)', color: mode === m ? 'var(--on-primary)' : 'var(--text-secondary)' }}>
                  {m === 'code' ? t('gift.by_code', { defaultValue: 'Código' }) : t('gift.by_phone', { defaultValue: 'Teléfono' })}
                </button>
              ))}
            </div>
            <input
              type={mode === 'phone' ? 'tel' : 'text'}
              value={query}
              onChange={(e) => setQuery(mode === 'code' ? e.target.value.toUpperCase() : e.target.value)}
              placeholder={mode === 'code' ? t('gift.code_placeholder', { defaultValue: 'Código del amigo' }) : '+53XXXXXXXX'}
              aria-label={mode === 'code' ? t('gift.by_code', { defaultValue: 'Código' }) : t('gift.by_phone', { defaultValue: 'Teléfono' })}
              aria-describedby={mode === 'phone' ? 'gift-phone-hint' : undefined}
              className="input-base"
              style={{ width: '100%' }}
            />
            {mode === 'phone' && (
              <p id="gift-phone-hint" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0', lineHeight: 1.4 }}>
                {t('trusted_contacts.phone_abroad_hint')}
              </p>
            )}
            <button type="button" onClick={handleSearch} disabled={!query.trim() || searching}
              style={{ width: '100%', marginTop: '0.6rem', padding: '0.7rem', borderRadius: '0.6rem', border: '1px solid var(--primary)', background: 'var(--bg-page)', color: 'var(--primary-text)', fontWeight: 600, cursor: !query.trim() || searching ? 'not-allowed' : 'pointer', opacity: !query.trim() || searching ? 0.6 : 1 }}>
              {searching ? t('gift.searching', { defaultValue: 'Buscando…' }) : t('gift.search', { defaultValue: 'Buscar' })}
            </button>
            {canScan ? (
              // A plain <a>, not next/link: the camera is allowed only in a
              // document loaded at /wallet/gift/scan (Permissions-Policy in
              // next.config.ts), and a client-side navigation would keep this
              // page's camera=().
              <a href="/wallet/gift/scan"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', marginTop: '0.75rem', padding: '0.4rem', color: 'var(--primary-text, var(--primary))', fontSize: '0.85rem', fontWeight: 600, textDecoration: 'none' }}>
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" /></svg>
                {t('gift.scan_qr', { defaultValue: 'Escanear QR' })}
              </a>
            ) : null}
          </div>
        ) : (
          <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-tertiary)' }}>{t('gift.sending_to', { defaultValue: 'Le regalas a' })}</div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700 }}>{recipient.full_name}</div>
            </div>
            <button type="button" onClick={() => { setRecipient(null); setQuery(''); }} style={{ background: 'none', border: 'none', color: 'var(--primary-text)', cursor: 'pointer', fontSize: '0.85rem' }}>
              {t('gift.change', { defaultValue: 'Cambiar' })}
            </button>
          </div>
        )}

        {/* Amount + note */}
        {canGive && recipient && (
          <div style={{ ...card, marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('gift.amount', { defaultValue: 'Monto del regalo' })}</div>
            <input
              type="text"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              aria-label={t('gift.amount', { defaultValue: 'Monto del regalo' })}
              className="input-base"
              style={{ width: '100%' }}
            />
            {amount.length > 0 && !amountValid && (
              <p style={{ fontSize: '0.72rem', color: 'var(--error, #dc2626)', margin: '0.25rem 0 0' }}>
                {numericAmount > balance ? t('gift.insufficient', { defaultValue: 'Saldo insuficiente' }) : t('gift.invalid_amount', { defaultValue: 'Monto inválido' })}
              </p>
            )}
            <div style={{ fontSize: '0.95rem', fontWeight: 600, margin: '1rem 0 0.5rem' }}>{t('gift.message_optional', { defaultValue: 'Mensaje (opcional)' })}</div>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={t('gift.message_placeholder', { defaultValue: '¡Feliz cumple!' })} aria-label={t('gift.message_optional', { defaultValue: 'Mensaje (opcional)' })} className="input-base" style={{ width: '100%' }} />
            <button type="button" onClick={handleSend} disabled={!amountValid || submitting}
              style={{ width: '100%', marginTop: '1rem', padding: '0.85rem', borderRadius: '0.7rem', border: 'none', color: !amountValid || submitting ? 'var(--text-tertiary)' : 'var(--on-primary)', fontWeight: 700, cursor: !amountValid || submitting ? 'not-allowed' : 'pointer', background: !amountValid || submitting ? 'var(--border)' : 'var(--primary)' }}>
              {submitting ? t('gift.sending', { defaultValue: 'Enviando…' }) : t('gift.send', { defaultValue: 'Enviar regalo' })}
            </button>
          </div>
        )}

        {/* My code to receive */}
        <div style={{ ...card, textAlign: 'center', background: 'rgba(255,77,0,0.06)' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>{t('gift.my_code', { defaultValue: 'Tu código para recibir regalos' })}</div>
          <button type="button" onClick={handleCopyCode} disabled={!myCode}
            aria-label={t('copy_code', { defaultValue: 'Copiar mi código' })}
            style={{ background: 'none', border: 'none', cursor: myCode ? 'pointer' : 'default', fontSize: '1.6rem', fontWeight: 800, color: 'var(--primary-text)', letterSpacing: '0.15em' }}>
            {myCode || '…'} {myCode ? <span aria-hidden="true">⧉</span> : ''}
          </button>
          {/* QR escaneable del código — un amigo lo escanea con la cámara del
              teléfono y abre /gift/<code> (landing → pantalla de regalo precargada).
              Parity con el QR nativo, que en el client sólo existe en mobile. */}
          {myCode ? (
            <div style={{ display: 'flex', justifyContent: 'center', margin: '0.75rem 0' }}>
              <div style={{ padding: 12, background: '#fff', borderRadius: 12, lineHeight: 0 }}>
                <QRCodeSVG value={`https://tricigo.com/gift/${myCode}`} size={150} />
              </div>
            </div>
          ) : null}
          <div>
            <button type="button" onClick={handleShareCode} disabled={!myCode}
              style={{ marginTop: '0.75rem', padding: '0.55rem 1rem', borderRadius: '0.6rem', border: '1px solid var(--primary)', background: 'var(--bg-page)', color: 'var(--primary-text)', fontWeight: 600, cursor: myCode ? 'pointer' : 'not-allowed', opacity: myCode ? 1 : 0.6 }}>
              {t('gift.share_my_code', { defaultValue: 'Compartir mi código' })}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
