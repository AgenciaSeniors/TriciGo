'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { MapThemeStyle } from './MapThemeStyle';
import '@/lib/map/map.css';

/**
 * What takes the place of a map that cannot be drawn: the browser has no WebGL,
 * or NEXT_PUBLIC_MAPBOX_TOKEN is missing (ride-flow audit #13; prod ships it).
 * It fills its container, so it works both as an early return and inside a map
 * slot of a fixed size.
 */
export function MapUnavailable({ message }: { message?: string }) {
  const { t } = useTranslation('web');
  return (
    <div className="map-frame map-unavailable">
      <MapThemeStyle />
      <div className="map-status">
        <svg className="map-status-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9 4.5 3.5 7v12.5L9 17l6 2.5 5.5-2.5V4.5L15 7 9 4.5ZM9 4.5V17M15 7v12.5" />
        </svg>
        <p className="map-status-title">{t('rider:map.unavailable', { defaultValue: 'Mapa no disponible' })}</p>
        <p className="map-status-text">
          {message ?? t('map_unavailable.missing_config', { defaultValue: 'Falta la configuración del mapa. Intenta de nuevo más tarde.' })}
        </p>
      </div>
    </div>
  );
}
