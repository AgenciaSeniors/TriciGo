import React from 'react';
import { useTranslation } from '@tricigo/i18n';
import { getMapboxGL } from '@/lib/mapbox';
import { MAP_THEME, POI_LAYER_ID, POI_SOURCE_ID, POI_SOURCE_LAYER, poiFilter, poiIconImage, mapLabelLocale, type MapThemeName } from '@tricigo/utils';

/**
 * Places drawn over the style's own vector source — maki icon + name.
 *
 * Mount ONLY after the map's style finishes loading (`useMapStyle().ready`): a
 * style layer mounted during the load attaches but loses its paint to a race
 * and draws with Mapbox DEFAULTS — i.e. invisibly. That race cost a whole night
 * to find; the gate is load-bearing, not defensive decoration.
 *
 * The style's own `poi-label` layer writes names for the famous handful and
 * would double-label them: hide it with `<MapBase places />`, which owns the
 * layers of the style.
 */
export function PlacesLayer({ theme }: { theme: MapThemeName }) {
  const { i18n } = useTranslation();
  const locale = mapLabelLocale(i18n.language);
  const MapboxGL = getMapboxGL();
  if (!MapboxGL) return null;
  const { label, labelHalo } = MAP_THEME[theme].base;
  return (
    <MapboxGL.SymbolLayer
      id={POI_LAYER_ID}
      sourceID={POI_SOURCE_ID}
      sourceLayerID={POI_SOURCE_LAYER}
      aboveLayerID="poi-label"
      minZoomLevel={13}
      filter={poiFilter as never}
      style={{
        iconImage: poiIconImage as never,
        iconSize: 1,
        iconAllowOverlap: false,
        iconOpacity: 0.9,
        iconAnchor: 'bottom',
        // Name under the icon, localized where the tile carries it.
        // textOptional keeps the icon when the label loses a collision,
        // so dense blocks degrade to icons instead of vanishing.
        textField: ['coalesce', ['get', `name_${locale}`], ['get', 'name']] as never,
        textSize: 11,
        textFont: ['DIN Pro Medium', 'Arial Unicode MS Regular'] as never,
        textColor: label,
        textHaloColor: labelHalo,
        textHaloWidth: 1,
        textAnchor: 'top',
        textOffset: [0, 0.2] as never,
        textOptional: true,
        textMaxWidth: 8,
      }}
    />
  );
}
