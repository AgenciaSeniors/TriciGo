'use client';

// "Compartir enlace y código" on a delivery (TG-18, point 3): one message with the tracking link
// and the 4-digit code, so the recipient can follow the package and give the code to the driver.
// The same message the app sends from RideActiveView (handleShareDeliveryOtp), with the browser's
// share sheet when there is one and the clipboard when there is not.

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { shareOrCopy, type ShareOutcome } from '@/lib/rideShare';

interface Props {
  shareToken: string;
  otp: string;
  /** The message carries the tracking link, so the ride counts as shared (as in the app). */
  onShared: () => void;
}

export function DeliveryShareButton({ shareToken, otp, onShared }: Props) {
  const { t } = useTranslation('web');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null);

  useEffect(() => {
    if (outcome !== 'copied') return;
    const id = setTimeout(() => setOutcome(null), 3000);
    return () => clearTimeout(id);
  }, [outcome]);

  const handleShare = async () => {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      const text = t('track.delivery_share_message', { url: buildShareUrl(shareToken), otp });
      const result = await shareOrCopy({ title: 'TriciGo', text });
      if (result === 'shared' || result === 'copied') onShared();
      setOutcome(result);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ margin: '0 0 12px' }}>
      <button
        type="button"
        onClick={handleShare}
        disabled={busy}
        style={{
          width: '100%', minHeight: 44, padding: '0.7rem', borderRadius: 'var(--radius-md)',
          border: '1.5px solid var(--primary)', background: 'var(--bg-card)', color: 'var(--text-primary)',
          fontSize: 'var(--text-sm)', fontWeight: 700, cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit',
          opacity: busy ? 0.7 : 1,
        }}
      >
        {outcome === 'copied'
          ? t('track.delivery_share_copied')
          : t('track.delivery_share_link_and_code')}
      </button>
      {outcome === 'failed' && (
        <p role="alert" style={{ margin: '6px 0 0', fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', textAlign: 'center' }}>
          {t('track.delivery_share_failed')}
        </p>
      )}
    </div>
  );
}
