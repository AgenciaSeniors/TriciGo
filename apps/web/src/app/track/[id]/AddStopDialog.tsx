'use client';

// What a stop adds to the ride, before adding it.

import { useId, useRef } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { useShownAddress } from '@/lib/useShownAddress';
import { useDialog } from './useDialog';

interface AddStopDialogProps {
  address: string;
  /** Null when the cost could not be read: the server still charges the real detour. */
  extra: { distanceKm: number; durationMin: number; fare: string } | null;
  busy: boolean;
  failed: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function AddStopDialog({ address, extra, busy, failed, onConfirm, onClose }: AddStopDialogProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useDialog(panelRef, onClose, busy);
  return (
    <div className="track-dialog-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="track-dialog" onClick={(e) => e.stopPropagation()}>
        <h2 id={titleId} className="track-dialog-title">{t('track.confirm_stop_title', { defaultValue: '¿Agregar esta parada?' })}</h2>
        <p className="track-dialog-text">{shownAddress(address)}</p>
        {extra ? (
          <>
            <dl className="track-dialog-list">
              <div><dt>{t('track.extra_distance', { defaultValue: 'Distancia adicional' })}</dt><dd>+{extra.distanceKm.toFixed(1)} km</dd></div>
              <div><dt>{t('track.extra_time', { defaultValue: 'Tiempo adicional' })}</dt><dd>+{extra.durationMin} min</dd></div>
              <div><dt>{t('track.extra_fare', { defaultValue: 'Tarifa adicional estimada' })}</dt><dd>+{extra.fare}</dd></div>
            </dl>
            {/* The note speaks of the amount above: only when there is one (QA R8-09 review). */}
            <p className="track-dialog-text">{t('track.confirm_stop_note', { defaultValue: 'Este monto se suma a la tarifa del viaje.' })}</p>
          </>
        ) : (
          <p className="track-dialog-note">
            {t('track.stop_estimate_unavailable', { defaultValue: 'No pudimos calcular ahora cuánto cuesta la parada. Si la agregas, su costo se suma a la tarifa del viaje.' })}
          </p>
        )}
        {failed && <p role="alert" className="track-dialog-error">{t('track.add_stop_failed', { defaultValue: 'No se pudo agregar la parada. Intenta de nuevo.' })}</p>}
        <button type="button" className="track-dialog-btn track-dialog-btn--primary" onClick={onConfirm} disabled={busy}>
          {busy ? t('track.adding_stop', { defaultValue: 'Agregando...' }) : t('track.confirm_add_stop', { defaultValue: 'Confirmar parada' })}
        </button>
        <button type="button" className="track-dialog-btn" onClick={onClose} disabled={busy}>
          {t('common.cancel', { defaultValue: 'Cancelar' })}
        </button>
      </div>
    </div>
  );
}
