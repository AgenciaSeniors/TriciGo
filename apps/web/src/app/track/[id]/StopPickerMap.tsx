'use client';

// Map picker for the "add a stop mid-ride" flow: tap the map (or move it and
// press Enter) to place the stop, and confirm. A self-contained dialog that
// returns a single { address, latitude, longitude }, fed into the same
// handleSelectStop the address-search path uses.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { CUBA_CENTER, cubaZoomFor, MIN_PICK_ZOOM, reverseGeocode, usablePosition } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { MapStatus } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { MapUnavailable } from '@/components/MapUnavailable';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { stopMarker } from '@/lib/map/markers';
import { usePickPoint } from '@/lib/map/usePickPoint';
import { useWebMap } from '@/lib/map/useWebMap';
import { useShownAddress } from '@/lib/useShownAddress';
import '@/lib/map/map.css';
import './track.css';

mapboxgl.accessToken = MAPBOX_TOKEN;

interface StopPickerMapProps {
  /** Initial map center (usually the ride's pickup). */
  center: { latitude: number; longitude: number };
  /** The number the stop will have on the map of the ride. */
  number?: number;
  onConfirm: (stop: { address: string; latitude: number; longitude: number }) => void;
  onClose: () => void;
}

export function StopPickerMap({ center, number = 1, onConfirm, onClose }: StopPickerMapProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const titleId = useId();
  const hintId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ address: string; latitude: number; longitude: number } | null>(null);
  const [resolving, setResolving] = useState(false);
  const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  // The address that counts is the one of the last point tapped.
  const lookup = useRef(0);

  const { containerRef, map, state, unavailable, retry } = useWebMap({
    name: t('map.stop_picker', { defaultValue: 'Mapa para elegir la parada' }),
    camera: () => {
      const at = center.latitude !== 0 ? usablePosition(center.latitude, center.longitude) : null;
      const { latitude, longitude } = at ?? CUBA_CENTER;
      // Without the pickup, the whole island (TG-33).
      return { center: [longitude, latitude], zoom: at ? 14 : cubaZoomFor(containerRef.current?.clientWidth ?? 0) };
    },
  });

  const placeAt = useCallback(async (latitude: number, longitude: number) => {
    const id = ++lookup.current;
    setPoint({ latitude, longitude });
    setSelected(null);
    setResolving(true);
    const address = (await reverseGeocode(latitude, longitude).catch(() => null))
      || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
    if (lookup.current !== id) return;
    setSelected({ address, latitude, longitude });
    setResolving(false);
  }, []);
  // From far away a tap covers several blocks: it brings the map closer, and the next one chooses (TG-33).
  usePickPoint(map, (latitude, longitude) => {
    if (map && map.getZoom() < MIN_PICK_ZOOM) map.flyTo({ center: [longitude, latitude], zoom: 14 });
    else void placeAt(latitude, longitude);
  });

  const stopName = t('rider:map.stop_marker', { n: number, defaultValue: 'Parada {{n}}' });
  useEffect(() => {
    if (!map || !point) return;
    const marker = new mapboxgl.Marker({ element: stopMarker(number, stopName), anchor: 'center' })
      .setLngLat([point.longitude, point.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, point, number, stopName]);
  useEffect(() => { map?.getCanvas().setAttribute('aria-describedby', hintId); }, [map, hintId]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const noMap = !HAS_MAPBOX_TOKEN || unavailable;
  return (
    <div className="track-dialog-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="track-dialog track-dialog--map"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="track-dialog-title">{t('track.stop_picker_title', { defaultValue: 'Marcar parada en el mapa' })}</h2>
        {!noMap && (
          <p id={hintId} className="track-dialog-text">
            {t('track.stop_picker_hint', { defaultValue: 'Toca el mapa para elegir el punto.' })}
            <span className="sr-only">{' '}{t('map.pick_with_keys', { defaultValue: 'Con el teclado, mueve el mapa con las flechas y pulsa Enter.' })}</span>
          </p>
        )}
        {noMap
          ? <div className="track-dialog-map"><MapUnavailable message={unavailable ? t('map_unavailable.browser_stop_picker') : undefined} /></div>
          : (
            <div className="map-frame map-frame--pick track-dialog-map">
              <MapThemeStyle />
              <div ref={containerRef} className="map-canvas" />
              <MapStatus state={state} onRetry={retry} />
            </div>
          )}
        <p className="track-dialog-picked" role="status">
          {resolving
            ? t('track.stop_picker_resolving', { defaultValue: 'Buscando dirección…' })
            : selected
              ? shownAddress(selected.address)
              : t('track.stop_picker_none', { defaultValue: 'Sin punto seleccionado' })}
        </p>
        <div className="track-dialog-row">
          <button type="button" className="track-dialog-btn" onClick={onClose}>
            {t('common:cancel', { defaultValue: 'Cancelar' })}
          </button>
          <button
            type="button"
            className="track-dialog-btn track-dialog-btn--primary"
            disabled={noMap || !selected || resolving}
            onClick={() => { if (selected) onConfirm(selected); }}
          >
            {t('track.confirm_add_stop', { defaultValue: 'Confirmar parada' })}
          </button>
        </div>
      </div>
    </div>
  );
}
