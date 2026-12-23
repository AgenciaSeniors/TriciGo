'use client';

import { useTranslation } from '@tricigo/i18n/web';

/** From where to where. The addresses come already written for reading (useShownAddress). */
export function RouteCard({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation('web');
  return (
    <section className="track-card track-route">
      <div className="track-route-dots" aria-hidden="true">
        <span className="track-route-dot track-route-dot--pickup" />
        <span className="track-route-line" />
        <span className="track-route-dot track-route-dot--dropoff" />
      </div>
      <dl className="track-route-addresses">
        <div>
          <dt className="track-label">{t('track.from', { defaultValue: 'Desde' })}</dt>
          <dd>{from}</dd>
        </div>
        <div>
          <dt className="track-label">{t('track.to', { defaultValue: 'Hasta' })}</dt>
          <dd>{to}</dd>
        </div>
      </dl>
    </section>
  );
}
