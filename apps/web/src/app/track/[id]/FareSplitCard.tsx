'use client';

// Web port of apps/client/src/components/FareSplitSheet.tsx — requester-side
// fare-split management for an active tricicoin ride. Lists participants,
// invites by phone (findUserByPhone → createSplitInvite), and removes invites.

import { useState } from 'react';
import { rideService, walletService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatCUP, getErrorMessage, equalSplitSharePct, isChargedSplit, requesterShareTrc, splitAmountTrc, canWithdrawSplit, formatPhoneForDisplay } from '@tricigo/utils';
import type { RideSplit } from '@tricigo/types';

interface Props {
  rideId: string;
  rideStatus: string;
  userId: string;
  estimatedFareTrc: number;
  canInvite: boolean;
  splits: readonly RideSplit[];
  reload: () => void;
}

export function FareSplitCard({ rideId, rideStatus, userId, estimatedFareTrc, canInvite, splits, reload }: Props) {
  const { t } = useTranslation('rider');
  const [phone, setPhone] = useState('');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The fare minus every invitee's part, with the shares the server set (00613). TG-109: only
  // the invites the server charges (accepted), as the app says it; a pending one is paid by the
  // requester if nobody accepts it (00616).
  const yourShare = requesterShareTrc(estimatedFareTrc, splits.filter(isChargedSplit));
  const somePending = splits.some((split) => !isChargedSplit(split));

  const handleInvite = async () => {
    if (!canInvite || !phone.trim()) return;
    setInviting(true);
    setError(null);
    try {
      const found = await walletService.findUserByPhone(phone.trim());
      if (!found) { setError(t('ride.split_user_not_found', { defaultValue: 'Usuario no encontrado' })); return; }
      if (found.id === userId) { setError(t('ride.split_cant_invite_self', { defaultValue: 'No puedes invitarte a ti mismo' })); return; }
      if (splits.some((s) => s.user_id === found.id)) { setError(t('web:split.already_invited', { defaultValue: 'Ese usuario ya está invitado' })); return; }
      // The server gives everyone an equal part and lowers the earlier
      // invites to it (00613); this is the share it will pick.
      const newPct = equalSplitSharePct(splits.length + 2);
      await rideService.createSplitInvite(rideId, found.id, userId, newPct);
      setPhone('');
      reload();
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg === 'SPLIT_ONLY_TRICICOIN'
        ? t('web:split.only_tricicoin', { defaultValue: 'Dividir tarifa solo está disponible con TriciCoin' })
        : msg);
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (split: RideSplit) => {
    try {
      await rideService.removeSplitInvite(rideId, split.id);
      reload();
    } catch (err) {
      setError((err as { code?: string } | null)?.code === 'SPLIT_WITHDRAW_TOO_LATE'
        ? t('ride.split_withdraw_too_late', { defaultValue: 'El viaje ya empezó: ya no puedes quitar a nadie de la división.' })
        : t('ride.split_withdraw_failed', { defaultValue: 'No se pudo quitar la invitación. Inténtalo de nuevo.' }));
    }
  };

  const inputStyle: React.CSSProperties = {
    flex: 1, padding: '0.6rem 0.75rem', border: '1px solid var(--border-light)',
    borderRadius: '0.5rem', fontSize: '0.9rem', background: 'var(--bg-card)', color: 'var(--text-primary)',
  };

  return (
    <div className="track-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t('ride.split_fare', { defaultValue: 'Dividir tarifa' })}</span>
        {splits.length > 0 && <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
          {t('ride.split_estimated_share')} {formatCUP(yourShare)}
        </span>}
      </div>
      {somePending && (
        <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--text-tertiary)' }}>
          {t('ride.split_pending_note', { defaultValue: 'Lo que no se acepte antes de que termine el viaje lo pagas tú.' })}
        </p>
      )}

      {/* Participants */}
      {splits.map((split) => (
        <div key={split.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.4rem 0', borderTop: '1px solid var(--border-light)' }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
              {split.user_name || formatPhoneForDisplay(split.user_phone) || '…'}
            </p>
            <p style={{ margin: '0.1rem 0 0', fontSize: '0.76rem', color: 'var(--text-tertiary)' }}>
              {split.accepted_at
                ? t('ride.split_accepted', { defaultValue: 'Aceptado' })
                : t('ride.split_pending', { defaultValue: 'Pendiente' })}
            </p>
          </div>
          <span>~{formatCUP(splitAmountTrc(estimatedFareTrc, split.share_pct))}</span>
          {canWithdrawSplit(rideStatus, split) && <button
            onClick={() => handleRemove(split)}
            style={{ background: 'none', border: '1px solid var(--border-light)', borderRadius: '0.4rem', padding: '0.3rem 0.6rem', fontSize: '0.78rem', color: 'var(--text-secondary)', cursor: 'pointer' }}
          >
            {t('ride.split_remove', { defaultValue: 'Quitar' })}
          </button>}
        </div>
      ))}

      {canInvite && <>
      <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
        {t('ride.split_explanation')}
      </p>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.3rem' }}>
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={t('web:split.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
          style={inputStyle}
        />
        <button
          onClick={handleInvite}
          disabled={inviting || !phone.trim()}
          style={{
            padding: '0.6rem 1rem', background: 'var(--primary)', color: 'var(--on-primary)', border: 'none',
            borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600,
            cursor: inviting || !phone.trim() ? 'not-allowed' : 'pointer', opacity: inviting || !phone.trim() ? 0.6 : 1, whiteSpace: 'nowrap',
          }}
        >
          {inviting
            ? t('web:split.inviting', { defaultValue: 'Invitando…' })
            : t('ride.split_invite', { defaultValue: 'Invitar' })}
        </button>
      </div>
      </>}
      {error && <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--ride-canceled-text)' }}>{error}</p>}
    </div>
  );
}
