'use client';

// Web port of apps/client/src/components/SplitInviteCard.tsx.
// Polls the current user's pending fare-split invites and lets them
// accept / decline. Mount it where a rider lands (e.g. /book) so incoming
// invites surface, mirroring the native home screen.

import { useEffect, useRef, useState, useCallback } from 'react';
import { rideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatCUP, inviteeShareTrc } from '@tricigo/utils';
import { useAcceptedSplitInvites } from '@tricigo/api/hooks/useAcceptedSplitInvites';
import type { SplitInvite } from '@tricigo/types';
import { useShownAddress } from '@/lib/useShownAddress';
import './part-card.css';

const POLL_MS = 20_000;
const NOTICE_MS = 8_000;

export function SplitInviteBanner({ userId }: { userId: string | null | undefined }) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const { accepted, track } = useAcceptedSplitInvites(userId);
  const [invites, setInvites] = useState<SplitInvite[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  // A second tap before the buttons are drawn as busy sends nothing.
  const answering = useRef(new Set<string>());
  // Which action did not go through, per invite (the invite is still there).
  const [failed, setFailed] = useState<Record<string, 'accept' | 'decline' | undefined>>({});
  // An accepted invite that no longer existed: the ride ended or it was withdrawn.
  const [goneNotice, setGoneNotice] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setInvites(await rideService.getMySplitInvites(userId));
    } catch {
      /* silent — no pending invites */
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [userId, load]);

  useEffect(() => {
    if (!goneNotice) return;
    const id = setTimeout(() => setGoneNotice(false), NOTICE_MS);
    return () => clearTimeout(id);
  }, [goneNotice]);

  const handleAccept = async (invite: SplitInvite) => {
    if (!userId || answering.current.has(invite.id)) return;
    answering.current.add(invite.id);
    setBusy((p) => ({ ...p, [invite.id]: true }));
    setFailed((p) => ({ ...p, [invite.id]: undefined }));
    try {
      await rideService.acceptSplitInvite(invite.id, userId);
      track(invite);
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'SPLIT_INVITE_GONE') {
        // Nothing left to accept: drop the card and say why.
        setInvites((prev) => prev.filter((i) => i.id !== invite.id));
        setGoneNotice(true);
      } else {
        // The invite is still there: keep it and say the accept did not go through.
        setFailed((p) => ({ ...p, [invite.id]: 'accept' }));
      }
    } finally {
      answering.current.delete(invite.id);
      setBusy((p) => ({ ...p, [invite.id]: false }));
    }
  };

  const handleDecline = async (invite: SplitInvite) => {
    if (!userId || answering.current.has(invite.id)) return;
    answering.current.add(invite.id);
    setBusy((p) => ({ ...p, [invite.id]: true }));
    setFailed((p) => ({ ...p, [invite.id]: undefined }));
    try {
      await rideService.declineSplitInvite(invite.id, userId);
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'SPLIT_ALREADY_ACCEPTED') {
        track(invite);
        // Accepted from another device: it is no longer a pending invite.
        setInvites((prev) => prev.filter((i) => i.id !== invite.id));
      } else {
        // The invite is still there: keep it and say the decline did not go through.
        setFailed((p) => ({ ...p, [invite.id]: 'decline' }));
      }
    } finally {
      answering.current.delete(invite.id);
      setBusy((p) => ({ ...p, [invite.id]: false }));
    }
  };

  if (invites.length === 0 && accepted.length === 0 && !goneNotice) return null;

  return (
    <div className="part-group" style={{ display: 'grid', gap: '0.75rem', marginBottom: '1rem' }}>
      {accepted.map(({ invite, sharePct, debited }) => {
        const estimated = inviteeShareTrc(invite.rides, sharePct);
        return (
          <div key={invite.id} className="part-card">
            <p className="part-title">{t('rider:ride.split_invite_accepted_title')}</p>
            {invite.rides?.pickup_address && <p className="part-text">{shownAddress(invite.rides.pickup_address)}</p>}
            <p style={{ marginTop: '0.375rem' }}>
              {debited != null
                ? `${t('rider:ride.split_wallet_charge')}: ${formatCUP(debited)}`
                : estimated != null
                  ? `${t('rider:ride.split_estimated_share')}: ${formatCUP(estimated)}`
                  : `${t('split.your_share', { pct: sharePct })}. ${t('rider:ride.split_invite_amount_at_end')}`}
            </p>
          </div>
        );
      })}
      {goneNotice && (
        <p role="status" className="part-text">
          {t('split.invite_gone', {
            defaultValue: 'Esa invitación ya no está disponible: el viaje terminó o quien te invitó la retiró.',
          })}
        </p>
      )}
      {invites.map((invite) => {
        const isBusy = busy[invite.id] ?? false;
        // Only from a net estimate (00537 splits the fare after the discount);
        // get_my_split_invites (00616) sends the gross one, so today: null.
        const estimatedShare = inviteeShareTrc(invite.rides, invite.share_pct);
        return (
          <div key={invite.id} className="part-card">
            <p className="part-title">{t('split.title', { defaultValue: 'Te invitaron a dividir una tarifa' })}</p>
            {invite.inviter_name && <p className="part-text">{t('rider:ride.split_invited_by', { name: invite.inviter_name })}</p>}
            {invite.rides?.pickup_address && <p className="part-text">{shownAddress(invite.rides.pickup_address)}</p>}
            {/* The share only while no net amount is known (TG-84); with one, the CUP amount says it (TG-111). */}
            <p style={{ marginTop: '0.5rem', fontWeight: 700 }}>
              {estimatedShare != null
                ? `${t('rider:ride.split_estimated_share')}: ${formatCUP(estimatedShare)}`
                : t('split.your_share', { pct: invite.share_pct })}
            </p>
            {estimatedShare == null && <p className="part-text">{t('rider:ride.split_invite_amount_at_end')}</p>}

            <div className="part-buttons">
              <button type="button" className="part-btn" onClick={() => handleDecline(invite)} disabled={isBusy}>
                {t('split.decline', { defaultValue: 'Rechazar' })}
              </button>
              <button type="button" className="part-btn part-btn--primary" onClick={() => handleAccept(invite)} disabled={isBusy}>
                {t('split.accept', { defaultValue: 'Aceptar' })}
              </button>
            </div>
            {failed[invite.id] && (
              <p role="alert" className="part-error">
                {failed[invite.id] === 'accept'
                  ? t('split.accept_failed', { defaultValue: 'No se pudo aceptar la invitación. Inténtalo de nuevo.' })
                  : t('split.decline_failed', { defaultValue: 'No se pudo rechazar la invitación. Inténtalo de nuevo.' })}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
