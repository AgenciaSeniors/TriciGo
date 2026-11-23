'use client';

import { useEffect, useState } from 'react';
import { adminService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';

interface MoveDriverPhoneDialogProps {
  open: boolean;
  /** users.id of the driver (driver_profiles.user_id). */
  driverUserId: string;
  driverName: string;
  currentPhone: string | null;
  onClose: () => void;
  onMoved: () => void;
}

/**
 * "Pasar a otro número" (00699 move-driver-phone, mode staff). For a driver who
 * changed number: support checks the carnet over WhatsApp, then moves the account
 * to the new number. TriciCoin, rides and documents stay where they are, on the
 * account. If the new number already has an account, it must be empty (no rides, no
 * money); it is deleted. The server does every check; this is just the form.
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ code: string; blockers: string[] } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhone('');
    setReason('');
    setError(null);
  }, [open]);

  if (!open) return null;

  const digits = phone.replace(/\D/g, '');
  const looksValid = /^[56]\d{7}$/.test(digits) || /^53[56]\d{7}$/.test(digits);
  const canSave = looksValid && reason.trim().length >= 5 && !saving;

  const handleMove = async () => {
    setSaving(true);
    setError(null);
    try {
      const { deletedHolder } = await adminService.moveDriverToPhone(driverUserId, phone, reason.trim());
      showToast(
        'success',
        deletedHolder
          ? t('drivers.move_phone_done_deleted', { defaultValue: 'Listo. La cuenta vacía que tenía ese número se borró y el conductor ya entra con su número nuevo.' })
          : t('drivers.move_phone_done', { defaultValue: 'Listo. El conductor ya entra con su número nuevo.' }),
      );
      onMoved();
    } catch (err) {
      const e = err as { code?: string; details?: { blockers?: string[] } };
      setError({ code: e.code ?? 'move_failed', blockers: e.details?.blockers ?? [] });
    } finally {
      setSaving(false);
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
            defaultValue: 'Úsalo cuando el conductor cambió de número. Antes, comprueba por WhatsApp que el carnet coincide con el de la cuenta. El saldo, los viajes y los documentos no se mueven: siguen en la cuenta.',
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
        <input
          id="move-phone-input"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="5XXXXXXX"
          className="w-full border border-line bg-surface text-ink rounded-lg px-3 py-2 text-sm mb-3 focus:outline-none focus:border-primary-500"
        />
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
        <p className="text-xs text-ink-subtle mb-4">
          {t('drivers.move_phone_note', {
            defaultValue: 'Si el número nuevo ya tiene una cuenta, se borra, pero solo si está vacía: sin viajes y sin saldo.',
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
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium text-ink-muted hover:bg-surface-sunken transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handleMove}
            disabled={!canSave}
            className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-600 text-white hover:bg-primary-700 transition-colors disabled:opacity-50"
          >
            {saving
              ? t('drivers.move_phone_saving', { defaultValue: 'Pasando…' })
              : t('drivers.move_phone_confirm', { defaultValue: 'Pasar al número nuevo' })}
          </button>
        </div>
      </div>
    </div>
  );
}
