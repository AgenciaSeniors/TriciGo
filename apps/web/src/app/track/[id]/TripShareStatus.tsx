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
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, margin: 'var(--space-sm) 0 0' }}>
      {shared ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
          {!guestRide && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            🔗 {t('track.trip_shared')}
          </span>}
          <button
            type="button"
            onClick={handleRevoke}
            disabled={revoking}
            style={{
              minHeight: 44, padding: '0 14px', borderRadius: 'var(--radius-full)',
              border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)',
              fontSize: 'var(--text-xs)', fontWeight: 600, cursor: revoking ? 'default' : 'pointer', fontFamily: 'inherit',
              opacity: revoking ? 0.7 : 1,
            }}
          >
            {revoking ? t('track.stopping_sharing') : t('track.stop_sharing')}
          </button>
        </div>
      ) : (
        <p role="status" style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', textAlign: 'center' }}>
          {t('track.share_revoked')}
        </p>
      )}
      {notice === 'failed' && shared && (
        <p role="alert" style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', textAlign: 'center' }}>
          {t('track.share_revoke_failed')}
        </p>
      )}
    </div>
  );
}
