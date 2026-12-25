'use client';

// Web port of apps/client/src/components/FareSplitSheet.tsx — requester-side
// fare-split management for an active tricicoin ride. Lists participants,
// invites by phone (findUserByPhone → createSplitInvite), and removes invites.

import { useState } from 'react';
import { rideService, walletService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatCUP, equalSplitSharePct, isChargedSplit, requesterShareTrc, splitAmountTrc, canWithdrawSplit, formatPhoneForDisplay, isValidContactPhone } from '@tricigo/utils';
import type { RideSplit } from '@tricigo/types';
import { FormField } from '@/components/FormField';

interface Props {
  rideId: string;
  rideStatus: string;
  userId: string;
  estimatedFareTrc: number;
  canInvite: boolean;
  splits: readonly RideSplit[];
  reload: () => void;
}

type InviteError = 'missing' | 'invalid' | 'not_found' | 'self' | 'already' | 'only_tricicoin' | 'too_late' | 'failed';

/** Why the server refused the invite (as splitInviteErrorKind in the app). */
function inviteErrorOf(err: unknown): InviteError {
  const e = err as { message?: unknown; code?: unknown } | null;
  if (e?.message === 'SPLIT_ONLY_TRICICOIN') return 'only_tricicoin';
  if (e?.code === '42501') return 'too_late';
  return 'failed';
}

export function FareSplitCard({ rideId, rideStatus, userId, estimatedFareTrc, canInvite, splits, reload }: Props) {
  const { t } = useTranslation('rider');
  const [phone, setPhone] = useState('');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<InviteError | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<'too_late' | 'failed' | null>(null);

  // The fare minus every invitee's part, with the shares the server set (00613). TG-109: only
  // the invites the server charges (accepted), as the app says it; a pending one is paid by the
  // requester if nobody accepts it (00616).
  const yourShare = requesterShareTrc(estimatedFareTrc, splits.filter(isChargedSplit));
  const somePending = splits.some((split) => !isChargedSplit(split));

  const inviteErrorText = inviteError && {
    missing: t('ride.split_phone_missing', { defaultValue: 'Escribe el teléfono de la persona que quieres invitar.' }),
    invalid: t('ride.split_phone_invalid', { defaultValue: 'Ese número no es válido. Escribe un móvil cubano o, si es de otro país, + y el código del país.' }),
    not_found: t('ride.split_user_not_found', { defaultValue: 'Usuario no encontrado' }),
    self: t('ride.split_cant_invite_self', { defaultValue: 'No puedes invitarte a ti mismo' }),
    already: t('web:split.already_invited', { defaultValue: 'Ese usuario ya está invitado' }),
    only_tricicoin: t('web:split.only_tricicoin', { defaultValue: 'Dividir tarifa solo está disponible con TriciCoin' }),
    too_late: t('ride.split_invite_too_late', { defaultValue: 'El viaje ya empezó: ya no puedes invitar a nadie a dividir.' }),
    failed: t('web:split.invite_failed'),
  }[inviteError];

  const handleInvite = async () => {
    if (!canInvite || inviting) return;
    const number = phone.trim();
    if (!number || !isValidContactPhone(number)) { setInviteError(number ? 'invalid' : 'missing'); return; }
    setInviting(true);
    setInviteError(null);
    try {
      const found = await walletService.findUserByPhone(number);
      const problem = !found ? 'not_found' : found.id === userId ? 'self' : splits.some((s) => s.user_id === found.id) ? 'already' : null;
      if (!found || problem) { setInviteError(problem); return; }
      // The server gives everyone an equal part and lowers the earlier
      // invites to it (00613); this is the share it will pick.
      await rideService.createSplitInvite(rideId, found.id, userId, equalSplitSharePct(splits.length + 2));
      setPhone('');
      reload();
    } catch (err) {
      console.error('[FareSplitCard] invite failed:', err);
      setInviteError(inviteErrorOf(err));
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (split: RideSplit) => {
    if (removingId) return;
    setRemovingId(split.id);
    setRemoveError(null);
    try {
      await rideService.removeSplitInvite(rideId, split.id);
      reload();
    } catch (err) {
      setRemoveError((err as { code?: string } | null)?.code === 'SPLIT_WITHDRAW_TOO_LATE' ? 'too_late' : 'failed');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section className="track-card">
      <h2 className="track-card-title">{t('ride.split_fare', { defaultValue: 'Dividir tarifa' })}</h2>

      {splits.length > 0 && (
        <>
          <p className="track-text" style={{ marginTop: '0.25rem' }}>
            {t('ride.split_estimated_share')} <strong>{formatCUP(yourShare)}</strong>
          </p>
          {somePending && (
            <p className="track-label" style={{ fontWeight: 400 }}>
              {t('ride.split_pending_note', { defaultValue: 'Lo que no se acepte antes de que termine el viaje lo pagas tú.' })}
            </p>
          )}
          <ul className="track-split">
            {splits.map((split) => (
              <li key={split.id}>
                <div>
                  <p id={`split-${split.id}`} className="track-split-name">
                    {split.user_name || formatPhoneForDisplay(split.user_phone) || '…'}
                  </p>
                  <p className="track-label">
                    {split.accepted_at
                      ? t('ride.split_accepted', { defaultValue: 'Aceptado' })
                      : t('ride.split_pending', { defaultValue: 'Pendiente' })}
                  </p>
                </div>
                <span className="track-split-amount">~{formatCUP(splitAmountTrc(estimatedFareTrc, split.share_pct))}</span>
                {canWithdrawSplit(rideStatus, split) && (
                  <button
                    type="button"
                    className="track-btn"
                    aria-describedby={`split-${split.id}`}
                    disabled={removingId !== null}
                    aria-busy={removingId === split.id || undefined}
                    onClick={() => { void handleRemove(split); }}
                  >
                    {t('ride.split_remove', { defaultValue: 'Quitar' })}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {removeError && (
            <p role="alert" className="track-error">
              {removeError === 'too_late'
                ? t('ride.split_withdraw_too_late', { defaultValue: 'El viaje ya empezó: ya no puedes quitar a nadie de la división.' })
                : t('ride.split_withdraw_failed', { defaultValue: 'No se pudo quitar la invitación. Inténtalo de nuevo.' })}
            </p>
          )}
        </>
      )}

      {canInvite && (
        <form noValidate onSubmit={(e) => { e.preventDefault(); void handleInvite(); }} style={{ marginTop: '0.5rem' }}>
          <p className="track-text">{t('ride.split_explanation')}</p>
          <FormField
            id="split-phone"
            label={t('ride.split_search_user', { defaultValue: 'Buscar por teléfono' })}
            error={inviteErrorText}
            style={{ marginTop: '0.75rem' }}
          >
            {(control) => (
              <div className="track-split-invite">
                <input
                  {...control}
                  className="input-base"
                  type="tel"
                  autoComplete="off"
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); setInviteError(null); }}
                  placeholder={t('web:split.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                />
                <button type="submit" className="track-btn" disabled={inviting} aria-busy={inviting || undefined}>
                  {inviting
                    ? t('web:split.inviting', { defaultValue: 'Invitando…' })
                    : t('ride.split_invite', { defaultValue: 'Invitar' })}
                </button>
              </div>
            )}
          </FormField>
        </form>
      )}
    </section>
  );
}
