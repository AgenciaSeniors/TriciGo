'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { walletService } from '@tricigo/api/services/wallet';
import { formatTRC, getErrorMessage } from '@tricigo/utils';
import { isReasonValid } from '@/lib/actionReason';
import { AdminDialog, DialogButton } from './AdminDialog';

type Mode = 'code' | 'phone';

interface SendGiftModalProps {
  open: boolean;
  loading: boolean;
  /** Resolves to { toUserId, amount, note } once a recipient is found + form valid. */
  onConfirm: (args: { toUserId: string; amount: number; note: string }) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Admin "send manual gift" modal. Resolves the recipient by shareable
 * code (referral_codes) or phone via the same lookups the apps use,
 * then sends a one-sided promotional gift credit (admin_send_gift).
 * Modeled on AdjustWalletModal.
 */
export function SendGiftModal({ open, loading, onConfirm, onCancel }: SendGiftModalProps) {
  const { t } = useTranslation('admin');

  const [mode, setMode] = useState<Mode>('code');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<{ id: string; full_name: string } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [amountStr, setAmountStr] = useState('');
  const [note, setNote] = useState('');
  const queryRef = useRef<HTMLInputElement>(null);
  // Only the search for what the field says now may name the recipient: an answer that arrives
  // after the code changed would send the gift to somebody else.
  const latestSearch = useRef(0);

  /** Another code, another mode or a new opening: whoever was found is not the recipient anymore. */
  const forgetRecipient = () => {
    latestSearch.current++;
    setSearching(false);
    setRecipient(null);
    setLookupError(null);
  };

  useEffect(() => {
    if (open) {
      setMode('code');
      setQuery('');
      forgetRecipient();
      setAmountStr('');
      setNote('');
    }
  }, [open]);

  // Round rather than parseInt: parseInt('15.9') silently truncates to 15.
  // Inputs are step=1 so decimals are rare, but this is money — be exact.
  const amount = Math.round(parseFloat(amountStr));
  const valid =
    !!recipient && !isNaN(amount) && amount > 0 && amount <= 10_000_000 && isReasonValid(note);

  const handleSearch = async () => {
    const q = query.trim();
    if (!q || searching || loading) return;
    forgetRecipient();
    const search = latestSearch.current;
    setSearching(true);
    try {
      const found =
        mode === 'code'
          ? await walletService.findUserByGiftCode(q)
          : await walletService.findUserByPhone(q);
      if (search !== latestSearch.current) return;
      if (!found) {
        setLookupError(t('gifts.recipient_not_found', { defaultValue: 'Usuario no encontrado' }));
        return;
      }
      setRecipient({ id: found.id, full_name: found.full_name });
    } catch (err) {
      if (search === latestSearch.current) setLookupError(getErrorMessage(err));
    } finally {
      if (search === latestSearch.current) setSearching(false);
    }
  };

  const handleConfirm = () => {
    if (!valid || loading || !recipient) return;
    void onConfirm({ toUserId: recipient.id, amount, note: note.trim() });
  };

  const label = 'font-mono text-2xs uppercase tracking-[0.12em] text-ink-subtle';
  const field = 'rounded-lg border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-ink-subtle disabled:opacity-50 sm:text-sm';
  const modeButton = (value: Mode, text: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      disabled={loading}
      onClick={() => { setMode(value); setQuery(''); forgetRecipient(); }}
      className={`min-h-10 flex-[1_1_7rem] rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${mode === value ? 'bg-ink text-surface' : 'text-ink-muted hover:text-ink'}`}
    >
      {text}
    </button>
  );
  const queryLabel = mode === 'code' ? t('gifts.code_placeholder', { defaultValue: 'Código del usuario' }) : '+53XXXXXXXX';

  return (
    <AdminDialog
      open={open}
      eyebrow={t('gifts.send_eyebrow', { defaultValue: 'Regalo manual' })}
      title={t('gifts.send_title', { defaultValue: 'Enviar regalo a un usuario' })}
      description={t('gifts.send_help', { defaultValue: 'Crédito promocional. Queda en el historial de auditoría.' })}
      onClose={onCancel}
      busy={loading}
      initialFocus={queryRef}
      actions={
        <>
          <DialogButton onClick={onCancel} disabled={loading}>
            {t('gifts.cancel', { defaultValue: 'Cancelar' })}
          </DialogButton>
          <DialogButton tone="primary" onClick={handleConfirm} disabled={!valid || loading}>
            {loading ? t('gifts.sending', { defaultValue: 'Enviando…' }) : t('gifts.send_confirm', { defaultValue: 'Enviar regalo' })}
          </DialogButton>
        </>
      }
    >
      {/* Recipient lookup */}
      <div role="group" aria-label={t('gifts.recipient_label', { defaultValue: 'Destinatario' })}>
        <span className={label} aria-hidden="true">
          {t('gifts.recipient_label', { defaultValue: 'Destinatario' })}
        </span>
        <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line p-0.5">
          {modeButton('code', t('gifts.by_code', { defaultValue: 'Código' }))}
          {modeButton('phone', t('gifts.by_phone', { defaultValue: 'Teléfono' }))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            ref={queryRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); forgetRecipient(); }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              void handleSearch();
            }}
            placeholder={queryLabel}
            aria-label={mode === 'code' ? queryLabel : t('gifts.by_phone', { defaultValue: 'Teléfono' })}
            disabled={loading}
            className={`min-h-11 min-w-0 flex-[1_1_10rem] ${field}`}
          />
          <DialogButton onClick={handleSearch} disabled={!query.trim() || searching || loading}>
            {searching ? t('gifts.searching', { defaultValue: 'Buscando…' }) : t('gifts.search', { defaultValue: 'Buscar' })}
          </DialogButton>
        </div>
        {/* Live: whom the search found, or why it found nobody. */}
        <div aria-live="polite" className="text-sm">
          {lookupError && <p className="mt-1.5 text-red-700 dark:text-red-400">{lookupError}</p>}
          {recipient && (
            <p className="mt-1.5 text-ink">
              {t('gifts.resolved_to', { defaultValue: 'Destinatario:' })}{' '}
              <span className="font-semibold">{recipient.full_name}</span>
            </p>
          )}
        </div>
      </div>

      <label className="mt-4 flex flex-col gap-1">
        <span className={label}>{t('admin_ops.amount_label', { defaultValue: 'Monto (TriciCoin)' })}</span>
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={10_000_000}
          step={1}
          value={amountStr}
          onChange={(e) => setAmountStr(e.target.value)}
          placeholder="0"
          disabled={loading || !recipient}
          className={`min-h-11 ${field}`}
        />
      </label>

      <label className="mt-3 flex flex-col gap-1">
        <span className={label}>{t('gifts.note_label', { defaultValue: 'Motivo (obligatorio)' })}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('gifts.note_placeholder', { defaultValue: 'Ej: compensación por incidencia…' })}
          rows={3}
          disabled={loading}
          className={`resize-none py-2 ${field}`}
        />
        {/* The person reads it in the history of their wallet (00820). */}
        <span className="text-xs text-ink-subtle">
          {t('gifts.note_hint', {
            defaultValue: 'La persona lee este texto con su regalo: no escribas datos de otras personas ni notas internas.',
          })}
        </span>
      </label>

      {/* What is sent, as it is sent: a whole amount, in the wallet's unit. */}
      {valid && recipient && (
        <p className="mt-3 rounded-lg border border-line bg-surface-sunken/50 p-3 text-sm text-ink">
          <span className={`mb-1 block font-semibold ${label}`}>{t('admin_ops.preview', { defaultValue: 'Vista previa' })}</span>
          <span className="font-mono">+{formatTRC(amount)}</span> → {recipient.full_name}
        </p>
      )}
    </AdminDialog>
  );
}
