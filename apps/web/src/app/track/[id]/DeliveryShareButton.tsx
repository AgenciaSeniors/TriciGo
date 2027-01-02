'use client';

// "Compartir enlace y código" on a delivery (TG-18, point 3): one message with the tracking link
// and the 4-digit code, so the recipient can follow the package and give the code to the driver.
// The same message the app sends from RideActiveView (handleShareDeliveryOtp), with the browser's
// share sheet when there is one and the clipboard when there is not.

import { useTranslation } from '@tricigo/i18n/web';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { shareOrCopy } from '@/lib/rideShare';
import { useShareAction, wasShared } from '@/lib/useShareAction';

interface Props {
  shareToken: string;
  otp: string;
  /**
   * The link the ride has now, asked at each tap: for a page that does not read the ride all the time.
   * It can have been revoked or replaced since, and a link that nobody can confirm is not sent.
   */
  currentLink?: () => Promise<string | null>;
  /** The message carries the tracking link, so the ride counts as shared (as in the app). */
  onShared: (token: string) => void;
}

export function DeliveryShareButton({ shareToken, otp, currentLink, onShared }: Props) {
  const { t } = useTranslation('web');
  const { busy, outcome, share } = useShareAction(`${shareToken}/${otp}`);

  const handleShare = async () => {
    let link: string | null = shareToken;
    const sent = await share(async () => {
      if (currentLink) link = await currentLink();
      if (!link) return 'failed';
      return shareOrCopy({ title: 'TriciGo', text: t('track.delivery_share_message', { url: buildShareUrl(link), otp }) });
    });
    if (link && wasShared(sent)) onShared(link);
  };

  return (
    <div style={{ marginTop: '0.75rem' }}>
      <button type="button" className="track-btn track-btn--block" onClick={() => { void handleShare(); }} disabled={busy}>
        {outcome === 'copied'
          ? t('track.delivery_share_copied')
          : t('track.delivery_share_link_and_code')}
      </button>
      <p role="status" className="sr-only">{outcome === 'copied' ? t('track.delivery_share_copied') : ''}</p>
      {outcome === 'failed' && (
        <p role="alert" className="track-error" style={{ marginTop: '0.375rem' }}>
          {t('track.delivery_share_failed')}
        </p>
      )}
    </div>
  );
}
