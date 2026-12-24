'use client';

// What a map shows while it is not there (TG-8): it is loading, it takes too
// long, or it could not load and can be asked for again. In the colours of the
// map, at the size of the map, so nothing jumps when it comes.

import { useTranslation } from '@tricigo/i18n/web';
import { MapThemeStyle } from './MapThemeStyle';
import '@/lib/map/map.css';

export type MapLoadState = 'loading' | 'slow' | 'failed' | 'ready';

export function MapStatus({ state, onRetry }: { state: MapLoadState; onRetry?: () => void }) {
  const { t } = useTranslation('web');
  if (state === 'ready') return null;
  const text = state === 'loading' ? t('web.loading_map', { defaultValue: 'Cargando mapa...' })
    : state === 'slow' ? t('map.slow', { defaultValue: 'El mapa tarda en cargar. Revisa tu conexión.' })
    : t('map.failed', { defaultValue: 'No pudimos cargar el mapa. Revisa tu conexión.' });
  return (
    <div className="map-status" role="status">
      {state !== 'failed' && <span className="map-status-spinner" aria-hidden="true" />}
      <p className="map-status-text">{text}</p>
      {state !== 'loading' && onRetry && (
        <button type="button" className="map-status-btn" onClick={onRetry}>
          {t('common:retry', { defaultValue: 'Reintentar' })}
        </button>
      )}
    </div>
  );
}

/** The place of a map whose code is still downloading. */
export function MapLoading({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div className={`map-frame ${className}`} style={{ height: '100%', ...style }}>
      <MapThemeStyle />
      <MapStatus state="loading" />
    </div>
  );
}
