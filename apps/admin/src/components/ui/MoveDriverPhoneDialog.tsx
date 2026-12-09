'use client';

import { useEffect, useState } from 'react';
import { adminService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { formatAdminDate } from '@/lib/formatDate';

interface MoveDriverPhoneDialogProps {
  open: boolean;
  /** users.id of the driver (driver_profiles.user_id). */
  driverUserId: string;
  driverName: string;
  currentPhone: string | null;
  onClose: () => void;
  onMoved: () => void;
}

type Holder = { userId: string; fullName: string; createdAt: string | null; blockers: string[] };

/**
 * "Pasar a otro número" (00706 move-driver-phone), in two steps. For a driver who
 * changed number: the driver signs in once with the new number, which creates an
 * empty account holding it, and messages support from it. Step 1 shows that account;
 * step 2 deletes exactly that account (only if it is still empty) and moves the
 * driver to the number. TriciCoin, rides and documents stay on the driver's account.
 * The server does every check; this is just the form.
 */
export function MoveDriverPhoneDialog({
  open,
  driverUserId,
  driverName,
  currentPhone,
  onClose,
  onMoved,
}: MoveDriverPhoneDialogProps) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [holder, setHolder] = useState<Holder | null>(null);
  const [error, setError] = useState<{ code: string; blockers: string[] } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhone('');
    setReason('');
    setHolder(null);
    setError(null);
  }, [open]);

  if (!open) return null;

  const digits = phone.replace(/\D/g, '');
  const looksValid = /^[56]\d{7}$/.test(digits) || /^53[56]\d{7}$/.test(digits);
  const canPreview = looksValid && !busy;
  const canMove = !!holder && holder.blockers.length === 0 && reason.trim().length >= 5 && !busy;

  const fail = (err: unknown) => {
    const e = err as { code?: string; details?: { blockers?: string[] } };
    setError({ code: e.code ?? 'move_failed', blockers: e.details?.blockers ?? [] });
  };

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    setHolder(null);
    try {
      setHolder(await adminService.previewDriverPhoneMove(driverUserId, phone));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async () => {
    if (!holder) return;
    setBusy(true);
    setError(null);
    try {
      await adminService.moveDriverToPhone(driverUserId, phone, reason.trim(), holder.userId);
      showToast('success', t('drivers.move_phone_done_deleted', {
        defaultValue: 'Listo. La cuenta vacía que tenía ese número se borró y el conductor ya entra con su número nuevo.',
      }));
      onMoved();
    } catch (err) {
      fail(err);
      // The previewed account is gone or no longer the one holding the number: start over
      // from "Revisar número" (after phone_move_failed the driver signs in again first).
      const code = (err as { code?: string }).code;
      if (['holder_changed', 'phone_move_failed', 'revoke_failed', 'driver_on_trip'].includes(code ?? '')) setHolder(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 overflow-y-auto p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="move-phone-title" className="bg-surface-elevated rounded-xl p-6 w-full max-w-md my-auto max-h-[90dvh] overflow-y-auto">
        <h3 id="move-phone-title" className="text-lg font-bold mb-2">
          {t('drivers.move_phone_title', { defaultValue: 'Pasar a otro número' })}
        </h3>
        <p className="text-sm text-ink-muted mb-4">
          {t('drivers.move_phone_desc', {
            defaultValue: 'Úsalo cuando el conductor cambió de número. Pídele que entre una vez a la app con el número nuevo (le llega un código por SMS) y que te escriba desde ese número; comprueba también que el carnet coincide con el de la cuenta. El saldo, los viajes y los documentos no se mueven: siguen en la cuenta.',
          })}
        </p>

        <div className="bg-surface-sunken rounded-lg p-3 mb-4 space-y-1">
          <p className="text-sm font-medium">{driverName}</p>
          <p className="text-xs text-ink-muted">
            {t('drivers.move_phone_current', { phone: currentPhone ?? '—', defaultValue: 'Número actual: {{phone}}' })}
          </p>
        </div>

        <label className="block text-xs font-medium text-ink-muted mb-1" htmlFor="move-phone-input">
          {t('drivers.move_phone_new', { defaultValue: 'Número nuevo' })}
        </label>
        <div className="flex gap-2 mb-3">
          <input
            id="move-phone-input"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setHolder(null); setError(null); }}
            placeholder="5XXXXXXX"
            className="flex-1 border border-line bg-surface text-ink rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary-500"
          />
          <button
            onClick={handlePreview}
            disabled={!canPreview}
            className="px-3 py-2 rounded-lg text-sm font-medium border border-line text-ink hover:bg-surface-sunken transition-colors disabled:opacity-50"
          >
            {t('drivers.move_phone_preview', { defaultValue: 'Revisar número' })}
          </button>
        </div>

        {holder && (
          <div className={`rounded-lg px-3 py-2 mb-3 text-sm ${holder.blockers.length > 0 ? 'bg-red-50 text-red-700' : 'bg-surface-sunken text-ink'}`}>
            <p className="font-medium">
              {holder.blockers.length > 0
                ? t('drivers.move_phone_holder_blocked', { defaultValue: 'No se puede borrar porque:' })
                : t('drivers.move_phone_holder_title', { defaultValue: 'Esta cuenta tiene ese número y se va a borrar:' })}
            </p>
            <p className="text-xs mt-0.5">
              {t('drivers.move_phone_holder_detail', {
                name: holder.fullName || '—',
                date: holder.createdAt ? formatAdminDate(holder.createdAt) : '—',
                defaultValue: '{{name}} · creada el {{date}}',
              })}
            </p>
            {holder.blockers.length > 0 && (
              <ul className="list-disc list-inside space-y-0.5 mt-1">
                {holder.blockers.map((b) => (
                  <li key={b}>{t(`users.delete_blocker_${b}`, { defaultValue: b })}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {holder && holder.blockers.length === 0 && (
          <>
            <label className="block text-xs font-medium text-ink-muted mb-1" htmlFor="move-phone-reason">
              {t('drivers.move_phone_reason', { defaultValue: 'Motivo' })}
            </label>
            <input
              id="move-phone-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('drivers.move_phone_reason_ph', { defaultValue: 'Ej.: cambió de número, comprobado por WhatsApp' })}
              className="w-full border border-line bg-surface text-ink rounded-lg px-3 py-2 text-sm mb-2 focus:outline-none focus:border-primary-500"
            />
          </>
        )}
        <p className="text-xs text-ink-subtle mb-4">
          {t('drivers.move_phone_note', {
            defaultValue: 'La cuenta que se creó con el número nuevo se borra, pero solo si está vacía: sin viajes, sin saldo y sin movimientos.',
          })}{' '}
          {t('drivers.move_phone_after', {
            defaultValue: 'Al pasarla se cierran todas sus sesiones, se le manda un SMS al número viejo y la cuenta no puede enviar regalos durante 72 horas.',
          })}
        </p>

        {error && (
          <div className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 mb-4">
            <p className="font-medium">
              {t(`drivers.move_phone_error_${error.code}`, {
                defaultValue: t('drivers.move_phone_error_generic', { defaultValue: 'No se pudo pasar la cuenta al número nuevo.' }),
              })}
            </p>
            {error.blockers.length > 0 && (
              <ul className="list-disc list-inside space-y-0.5 mt-1">
                {error.blockers.map((b) => (
                  <li key={b}>{t(`users.delete_blocker_${b}`, { defaultValue: b })}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex gap-3 justify-end">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 rounded-lg text-sm font-medium text-ink-muted hover:bg-surface-sunken transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handleMove}
            disabled={!canMove}
            className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-600 text-white hover:bg-primary-700 transition-colors disabled:opacity-50"
          >
            {busy && holder
              ? t('drivers.move_phone_saving', { defaultValue: 'Pasando…' })
              : t('drivers.move_phone_confirm', { defaultValue: 'Pasar al número nuevo' })}
          </button>
        </div>
      </div>
    </div>
  );
}
