'use client';

// Web port of apps/client/src/components/FareSplitSheet.tsx — requester-side
// fare-split management for an active tricicoin ride. Lists participants,
// invites by phone (findUserByPhone → createSplitInvite), and removes invites.
// The card stays on the page during the trip to show the parts; inviting and
// "Quitar" show only where the server allows them (TG-84).

import { useState, useEffect, useCallback } from 'react';
import { rideService, walletService } from '@tricigo/api';
import {
  formatTRC,
  getErrorMessage,
  equalSplitSharePct,
  requesterShareTrc,
  splitAmountTrc,
  canInviteToSplit,
  canWithdrawSplit,
  riderExpectedFareTrc,
  riderExpectedFareCup,
} from '@tricigo/utils';
import type { Ride, RideSplit } from '@tricigo/types';

const SPLITS_POLL_MS = 20_000;

interface Props {
  ride: Pick<
    Ride,
    | 'id'
    | 'status'
    | 'payment_method'
    | 'estimated_fare_trc'
    | 'estimated_fare_cup'
    | 'discount_amount_cup'
    | 'final_fare_trc'
    | 'final_fare_cup'
  >;
  userId: string;
}

export function FareSplitCard({ ride, userId }: Props) {
  const rideId = ride.id;
  // The fare the rider pays, promo taken off: complete_ride_and_pay charges
  // each part on it (same figure as the app's FareSplitSheet).
  const fareTrc = riderExpectedFareTrc(ride) ?? riderExpectedFareCup(ride);
  // split_insert (00031) refuses an invite once the trip starts.
  const canInvite = canInviteToSplit(ride);
  const [splits, setSplits] = useState<RideSplit[]>([]);
  const [phone, setPhone] = useState('');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSplits = useCallback(() => {
    // On a failed read keep the last list: blanking it would show the whole fare as yours.
    rideService.getSplitsForRide(rideId).then(setSplits).catch(() => {});
  }, [rideId]);

  // Poll like SplitInviteBanner: an invitee who accepts or declines changes the
  // list (a decline deletes their row) and this page has no realtime channel.
  useEffect(() => {
    loadSplits();
    const id = setInterval(loadSplits, SPLITS_POLL_MS);
    return () => clearInterval(id);
  }, [loadSplits]);

  // The fare minus every invitee's part, with the shares the server set (00613).
  const yourShare = requesterShareTrc(fareTrc, splits);

  const handleInvite = async () => {
    if (!phone.trim()) return;
    setInviting(true);
    setError(null);
    try {
      const found = await walletService.findUserByPhone(phone.trim());
      if (!found) { setError('Usuario no encontrado'); return; }
      if (found.id === userId) { setError('No puedes invitarte a ti mismo'); return; }
      if (splits.some((s) => s.user_id === found.id)) { setError('Ese usuario ya está invitado'); return; }
      // The server gives everyone an equal part and lowers the earlier
      // invites to it (00613); this is the share it will pick.
      const newPct = equalSplitSharePct(splits.length + 2);
      await rideService.createSplitInvite(rideId, found.id, userId, newPct);
      setPhone('');
      loadSplits();
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg === 'SPLIT_ONLY_TRICICOIN'
        ? 'Dividir tarifa solo está disponible con TriciCoin'
        : msg);
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (split: RideSplit) => {
    try {
      await rideService.removeSplitInvite(rideId, split.id);
      loadSplits();
    } catch (err) {
      setError((err as { code?: string } | null)?.code === 'SPLIT_WITHDRAW_TOO_LATE'
        ? 'El viaje ya empezó: ya no puedes quitar a nadie de la división.'
        : 'No se pudo quitar la invitación. Inténtalo de nuevo.');
    }
  };

  const inputStyle: React.CSSProperties = {
    flex: 1, padding: '0.6rem 0.75rem', border: '1px solid var(--border-light)',
    borderRadius: '0.5rem', fontSize: '0.9rem', background: 'var(--bg-card)', color: 'var(--text-primary)',
  };

  return (
    <div className="track-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>Dividir tarifa</span>
        <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
          Tu parte ~{formatTRC(yourShare)}
        </span>
      </div>

      {/* Participants */}
      {splits.map((split) => (
        <div key={split.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.4rem 0', borderTop: '1px solid var(--border-light)' }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
              {split.user_name || split.user_phone || '…'}
            </p>
            <p style={{ margin: '0.1rem 0 0', fontSize: '0.76rem', color: 'var(--text-tertiary)' }}>
              {split.accepted_at ? 'Aceptado' : 'Pendiente'} — {split.share_pct}% · ~{formatTRC(splitAmountTrc(fareTrc, split.share_pct))}
            </p>
          </div>
          {/* withdraw_split_invite (00620) refuses it once the trip starts or the part is paid. */}
          {canWithdrawSplit(ride.status, split) && (
            <button
              onClick={() => handleRemove(split)}
              style={{ background: 'none', border: '1px solid var(--border-light)', borderRadius: '0.4rem', padding: '0.3rem 0.6rem', fontSize: '0.78rem', color: 'var(--text-secondary)', cursor: 'pointer' }}
            >
              Quitar
            </button>
          )}
        </div>
      ))}

      {/* Invite by phone */}
      {canInvite && (
        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.3rem' }}>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+53 5XXXXXXX o 6XXXXXXX"
            style={inputStyle}
          />
          <button
            onClick={handleInvite}
            disabled={inviting || !phone.trim()}
            style={{
              padding: '0.6rem 1rem', background: 'var(--primary)', color: '#fff', border: 'none',
              borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600,
              cursor: inviting || !phone.trim() ? 'not-allowed' : 'pointer', opacity: inviting || !phone.trim() ? 0.6 : 1, whiteSpace: 'nowrap',
            }}
          >
            {inviting ? 'Invitando…' : 'Invitar'}
          </button>
        </div>
      )}
      {error && <p style={{ margin: 0, fontSize: '0.78rem', color: '#dc2626' }}>{error}</p>}
    </div>
  );
}
