// The parts of @rnmapbox/maps the apps use, drawn with mapbox-gl: same styles, same layers, same data.
import React, { createContext, forwardRef, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Image, View } from 'react-native';

const MapContext = createContext(null);
const SourceContext = createContext(null);
const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
// Every other property of a style is paint.
const LAYOUT = /^(visibility|line-(cap|join|miter-limit|round-limit|sort-key)|(circle|fill|symbol)-sort-key|symbol-(?!z-elevate$).*|icon-(?!color|halo|opacity|translate|emissive|occlusion|image-cross-fade).*|text-(?!color|halo|opacity|translate|emissive|occlusion).*)$/;

function attempt(what, run) {
  try { run(); } catch (error) { console.log(`[map] ${what}: ${error.message}`); }
}

/** Runs once the style of this map is in, and again never: another style is another map here. */
function useStyle(map, run, deps) {
  useEffect(() => {
    if (!map) return undefined;
    let undo;
    const go = () => { undo = run(map); };
    if (map.captureReady) go(); else map.once('capture-ready', go);
    return () => { map.off('capture-ready', go); if (typeof undo === 'function' && !map.captureGone) attempt('undo', undo); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, ...deps]);
}

export const MapView = forwardRef(function MapView(props, ref) {
  const box = useRef(null);
  const [map, setMap] = useState(null);
  const latest = useRef(props);
  latest.current = props;
  useImperativeHandle(ref, () => ({
    getPointInView: async (at) => { const p = map.project(at); return [p.x, p.y]; },
    queryRenderedFeaturesInRect: async () => ({ type: 'FeatureCollection', features: [] }),
    getZoom: async () => map.getZoom(),
    getCenter: async () => map.getCenter().toArray(),
  }), [map]);
  useLayoutEffect(() => {
    const made = new mapboxgl.Map({
      container: box.current,
      style: props.styleURL,
      center: [-82.3666, 23.1136],
      zoom: 12,
      attributionControl: false,
      logoPosition: 'top-left',
      fadeDuration: 0,
      preserveDrawingBuffer: true,
      language: 'es',
    });
    (window.captureMaps ??= []).push(made);
    made.once('style.load', () => {
      made.captureReady = true;
      made.fire('capture-ready');
      latest.current.onDidFinishLoadingStyle?.();
    });
    made.once('idle', () => latest.current.onDidFinishRenderingMapFully?.());
    made.on('error', (e) => console.log('[map]', e.error?.message));
    const size = new ResizeObserver(() => made.resize());
    size.observe(box.current);
    setMap(made);
    return () => { made.captureGone = true; size.disconnect(); made.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.styleURL]);
  return (
    <View style={props.style}>
      <div ref={box} style={{ position: 'absolute', inset: 0 }} />
      {map ? <MapContext.Provider value={map}>{props.children}</MapContext.Provider> : null}
    </View>
  );
});

const padOf = (p) => (p ? { top: p.paddingTop ?? 0, bottom: p.paddingBottom ?? 0, left: p.paddingLeft ?? 0, right: p.paddingRight ?? 0 } : undefined);

function move(map, stop, jump) {
  if (!stop) return;
  const { bounds, centerCoordinate, zoomLevel, heading, pitch, padding } = stop;
  // The phone counts zoom for tiles of 512, as mapbox-gl does.
  const to = {};
  if (centerCoordinate) to.center = centerCoordinate;
  if (zoomLevel !== undefined) to.zoom = zoomLevel;
  if (heading !== undefined) to.bearing = heading;
  if (pitch !== undefined) to.pitch = pitch;
  if (padding) to.padding = padOf(padding);
  if (bounds?.ne && bounds?.sw) {
    const margins = padding ? padOf(padding) : padOf(bounds) ?? {};
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    const seen = map.cameraForBounds([bounds.sw, bounds.ne], { padding: margins, bearing: heading ?? 0, pitch: pitch ?? 0 });
    if (seen) map.jumpTo(seen);
    return;
  }
  if (Object.keys(to).length) map[jump ? 'jumpTo' : 'easeTo']({ ...to, duration: 0 });
}

export const Camera = forwardRef(function Camera({ defaultSettings, children, ...stop }, ref) {
  const map = useContext(MapContext);
  useImperativeHandle(ref, () => ({
    setCamera: (next) => move(map, next),
    flyTo: (centerCoordinate) => move(map, { centerCoordinate }),
    fitBounds: (ne, sw, padding = 0) => {
      const [t, r, b, l] = Array.isArray(padding) ? (padding.length === 4 ? padding : [padding[0], padding[1], padding[0], padding[1]]) : [padding, padding, padding, padding];
      move(map, { bounds: { ne, sw }, padding: { paddingTop: t, paddingRight: r, paddingBottom: b, paddingLeft: l } });
    },
  }), [map]);
  useLayoutEffect(() => { move(map, defaultSettings, true); }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = JSON.stringify(stop);
  useEffect(() => { move(map, stop); }, [map, order]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
});

export function ShapeSource({ id, shape, lineMetrics, children }) {
  const map = useContext(MapContext);
  const [ready, setReady] = useState(false);
  const data = useMemo(() => shape ?? { type: 'FeatureCollection', features: [] }, [shape]);
  const now = useRef(data);
  now.current = data;
  useStyle(map, (m) => {
    if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data: now.current, lineMetrics: !!lineMetrics });
    setReady(true);
    return () => { for (const layer of m.getStyle().layers) if (layer.source === id) m.removeLayer(layer.id); m.removeSource(id); };
  }, [id]);
  useEffect(() => { if (ready && map.getSource(id)) attempt(id, () => map.getSource(id).setData(data)); }, [map, ready, id, data]);
  return ready ? <SourceContext.Provider value={id}>{children}</SourceContext.Provider> : null;
}

function layerOf(type) {
  return function Layer({ id, sourceID, sourceLayerID, style, filter, minZoomLevel, maxZoomLevel, belowLayerID, aboveLayerID, slot }) {
    const map = useContext(MapContext);
    const around = useContext(SourceContext);
    const order = JSON.stringify(style ?? {});
    useStyle(map, (m) => {
      const existing = m.getLayer(id);
      const { layout, paint } = sort(style);
      if (existing) { // a layer of the style itself, repainted
        attempt(id, () => { for (const [k, v] of Object.entries(paint)) m.setPaintProperty(id, k, v); for (const [k, v] of Object.entries(layout)) m.setLayoutProperty(id, k, v); });
        return undefined;
      }
      const layer = { id, type, source: sourceID ?? around, layout, paint };
      if (sourceLayerID) layer['source-layer'] = sourceLayerID;
      if (filter) layer.filter = filter;
      if (minZoomLevel !== undefined) layer.minzoom = minZoomLevel;
      if (maxZoomLevel !== undefined) layer.maxzoom = maxZoomLevel;
      if (slot) layer.slot = slot;
      const layers = m.getStyle().layers.map((l) => l.id);
      const before = belowLayerID ?? (aboveLayerID ? layers[layers.indexOf(aboveLayerID) + 1] : undefined);
      attempt(id, () => m.addLayer(layer, before && m.getLayer(before) ? before : undefined));
      return () => { if (m.getLayer(id)) m.removeLayer(id); };
    }, [id]);
    useEffect(() => {
      if (!map?.captureReady || !map.getLayer(id)) return;
      const { layout, paint } = sort(style);
      attempt(id, () => { for (const [k, v] of Object.entries(paint)) map.setPaintProperty(id, k, v); for (const [k, v] of Object.entries(layout)) map.setLayoutProperty(id, k, v); });
    }, [map, id, order]); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  };
}

function sort(style) {
  const layout = {};
  const paint = {};
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === undefined || value === null) continue;
    const key = kebab(name);
    if (key.endsWith('-transition')) continue;
    (LAYOUT.test(key) ? layout : paint)[key] = value;
  }
  return { layout, paint };
}

export const LineLayer = layerOf('line');
export const CircleLayer = layerOf('circle');
export const SymbolLayer = layerOf('symbol');
export const FillLayer = layerOf('fill');
export const BackgroundLayer = layerOf('background');
export const FillExtrusionLayer = layerOf('fill-extrusion');

/** Marker images at the density of the picture. */
export function Images({ images }) {
  const map = useContext(MapContext);
  const names = Object.keys(images ?? {}).join();
  useStyle(map, (m) => {
    for (const [name, source] of Object.entries(images ?? {})) {
      const asset = Image.resolveAssetSource?.(source) ?? source;
      const url = typeof asset === 'string' ? asset : asset.uri;
      const image = new window.Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        if (m.captureGone || m.hasImage(name)) return;
        const width = asset.width || image.naturalWidth;
        attempt(name, () => m.addImage(name, image, { pixelRatio: image.naturalWidth / width }));
      };
      image.src = url;
    }
  }, [names]);
  return null;
}

export function MarkerView({ coordinate, anchor = { x: 0.5, y: 0.5 }, children }) {
  const map = useContext(MapContext);
  const [holder] = useState(() => { const d = document.createElement('div'); d.style.display = 'flex'; return d; });
  const marker = useRef(null);
  useLayoutEffect(() => {
    marker.current = new mapboxgl.Marker({ element: holder, anchor: 'top-left' }).setLngLat(coordinate).addTo(map);
    const place = () => marker.current?.setOffset([-holder.offsetWidth * anchor.x, -holder.offsetHeight * anchor.y]);
    const size = new ResizeObserver(place);
    size.observe(holder);
    place();
    return () => { size.disconnect(); marker.current.remove(); marker.current = null; };
  }, [map, holder]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { marker.current?.setLngLat(coordinate); }, [coordinate]);
  return createPortal(children, holder);
}
export const PointAnnotation = MarkerView;

/** The person's own dot: where the browser says they are. */
export function LocationPuck({ visible = true, pulsing }) {
  const map = useContext(MapContext);
  const [at, setAt] = useState(null);
  const id = useId();
  useEffect(() => { navigator.geolocation?.getCurrentPosition(({ coords }) => setAt([coords.longitude, coords.latitude]), () => {}); }, []);
  if (!visible || !at || !map) return null;
  return (
    <MarkerView id={id} coordinate={at}>
      <div style={{ width: 22, height: 22, borderRadius: 11, background: '#fff', boxShadow: `0 1px 4px rgba(0,0,0,.35), 0 0 0 14px ${(pulsing?.color ?? '#4882c5')}26`, display: 'grid', placeItems: 'center' }}>
        <div style={{ width: 15, height: 15, borderRadius: 8, background: '#4882c5' }} />
      </div>
    </MarkerView>
  );
}
export const UserLocation = () => null;
export const VectorSource = ({ children }) => children ?? null;
export const setAccessToken = (token) => { mapboxgl.accessToken = token; };
export const setTelemetryEnabled = () => {};
export const offlineManager = {
  getPacks: async () => [], getPack: async () => null, createPack: async () => {}, deletePack: async () => {},
  subscribe: async () => {}, unsubscribe: () => {}, setTileCountLimit: () => {}, setProgressEventThrottle: () => {}, invalidateAmbientCache: async () => {},
};
export const StyleURL = { Street: 'mapbox://styles/mapbox/streets-v11', Light: 'mapbox://styles/mapbox/light-v11', Dark: 'mapbox://styles/mapbox/dark-v11' };

export default {
  MapView, Camera, ShapeSource, VectorSource, LineLayer, CircleLayer, SymbolLayer, FillLayer, BackgroundLayer, FillExtrusionLayer,
  Images, MarkerView, PointAnnotation, LocationPuck, UserLocation, setAccessToken, setTelemetryEnabled, offlineManager, StyleURL,
};
