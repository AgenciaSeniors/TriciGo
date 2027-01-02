'use client';

// "Viaje compartido · Dejar de compartir" under the ride's actions (TG-18, point 7), as in the
// app's RideActiveView. Stopping clears the ride's tracking link, so the link the rider sent (and
// the one the trusted contacts got by SMS) no longer opens.

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';

interface Props {
  shared: boolean;
  guestRide?: boolean;
  revoking: boolean;
  /** Resolves true when the link was cleared. */
  onRevoke: () => Promise<boolean>;
}

export function TripShareStatus({ shared, guestRide = false, revoking, onRevoke }: Props) {
  const { t } = useTranslation('web');
  const [notice, setNotice] = useState<'revoked' | 'failed' | null>(null);

  useEffect(() => {
    if (notice !== 'revoked') return;
    const id = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  const handleRevoke = async () => {
    if (revoking) return;
    setNotice(null);
    setNotice((await onRevoke()) ? 'revoked' : 'failed');
  };

  if (!shared && notice !== 'revoked') return null;

  return (
    <div className="track-text">
      {shared ? (
        <div className="track-row" style={{ alignItems: 'center' }}>
          {/* The passenger already got the link by SMS: nobody has to share it first. */}
          <span style={{ flex: '1 1 8rem' }}>{guestRide ? t('track.shared_guest') : t('track.trip_shared')}</span>
          <button type="button" className="track-btn" onClick={() => { void handleRevoke(); }} disabled={revoking}>
            {revoking ? t('track.stopping_sharing') : t('track.stop_sharing')}
          </button>
        </div>
      ) : (
        <p role="status">{t('track.share_revoked')}</p>
      )}
      {notice === 'failed' && shared && <p role="alert" className="track-error">{t('track.share_revoke_failed')}</p>}
    </div>
  );
}
