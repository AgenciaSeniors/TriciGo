'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { MapThemeStyle } from '@/components/MapThemeStyle';

interface RouteCardProps {
  /** The addresses come already written for reading (useShownAddress). */
  from: string;
  to: string;
  /** What the driver was told about each place. */
  fromNote?: string | null;
  toNote?: string | null;
  /** Inside another card: no frame of its own. */
  plain?: boolean;
}

/** From where to where. */
export function RouteCard({ from, to, fromNote, toNote, plain = false }: RouteCardProps) {
  const { t } = useTranslation('web');
  return (
    <div className={plain ? 'track-route' : 'track-card track-route'}>
      <MapThemeStyle />
      <div className="track-route-dots" aria-hidden="true">
        <span className="track-route-dot track-route-dot--pickup" />
        <span className="track-route-line" />
        <span className="track-route-dot track-route-dot--dropoff" />
      </div>
      <dl className="track-route-addresses">
        <div>
          <dt className="track-label">{t('track.from', { defaultValue: 'Desde' })}</dt>
          <dd>{from}</dd>
          {fromNote && <dd className="track-route-note">{fromNote}</dd>}
        </div>
        <div>
          <dt className="track-label">{t('track.to', { defaultValue: 'Hasta' })}</dt>
          <dd>{to}</dd>
          {toNote && <dd className="track-route-note">{toNote}</dd>}
        </div>
      </dl>
    </div>
  );
}
