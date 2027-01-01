// ============================================================
// @rnmapbox/maps over mapbox-gl, so the app's own map components can be seen in a browser.
//
// Only what the rider's app uses. The style, the paint of every layer and the order of the layers
// go to Mapbox untouched: both engines read the same style specification. What is approximate is
// what the phone draws outside the map: annotations and markers are HTML here.
// ============================================================

import {
  Children, cloneElement, createContext, isValidElement, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type ReactElement, type ReactNode, type Ref,
} from 'react';
import { createPortal } from 'react-dom';

declare const mapboxgl: typeof import('mapbox-gl').default;
type GlMap = import('mapbox-gl').Map;
type Props = Record<string, any>;

interface Engine {
  map: GlMap;
  /** Layers in the order the native side gets them; one that names a missing anchor waits for it. */
  waiting: Map<string, () => boolean>;
}
const EngineContext = createContext<Engine | null>(null);

/** Every map on the page, for the capture script to wait on. */
export const liveMaps = new Set<GlMap>();

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const LAYOUT = /^(visibility|(icon|text|line|symbol)-(allow-overlap|ignore-placement|image|size|rotate|rotation-alignment|pitch-alignment|anchor|offset|padding|keep-upright|field|font|max-width|letter-spacing|justify|transform|optional|cap|join|miter-limit|round-limit|placement|spacing|sort-key|avoid-edges|z-order|text-fit|text-fit-padding|variable-anchor|radial-offset|line-height|max-angle|writing-mode))$/;

function split(style: Props = {}) {
  const paint: Props = {};
  const layout: Props = {};
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined) continue;
    const name = kebab(key);
    (LAYOUT.test(name) ? layout : paint)[name] = value;
  }
  return { paint, layout };
}

function settle(engine: Engine) {
  let placed = true;
  while (placed) {
    placed = false;
    for (const [id, add] of engine.waiting) {
      if (add()) { engine.waiting.delete(id); placed = true; }
    }
  }
}

function layerOf(type: string) {
  return function Layer({ id, style, sourceID, sourceLayerID, belowLayerID, aboveLayerID, existing, filter, minZoomLevel, maxZoomLevel }: Props) {
    const engine = useContext(EngineContext);
    const sent = useRef<Props>({});
    useLayoutEffect(() => {
      if (!engine) return;
      const { map } = engine;
      if (existing) return;
      const { paint, layout } = split(style);
      sent.current = { ...paint, ...layout };
      const add = () => {
        const anchor = belowLayerID ?? aboveLayerID;
        if (anchor && !map.getLayer(anchor)) return false;
        if (sourceID && !map.getSource(sourceID)) return false;
        const layers = map.getStyle()!.layers;
        const before = belowLayerID ?? (aboveLayerID ? layers[layers.findIndex((l) => l.id === aboveLayerID) + 1]?.id : undefined);
        map.addLayer({
          id, type, paint, layout,
          ...(sourceID ? { source: sourceID } : null),
          ...(sourceLayerID ? { 'source-layer': sourceLayerID } : null),
          ...(filter ? { filter } : null),
          ...(minZoomLevel !== undefined ? { minzoom: minZoomLevel } : null),
          ...(maxZoomLevel !== undefined ? { maxzoom: maxZoomLevel } : null),
        } as never, before);
        return true;
      };
      engine.waiting.set(id, add);
      settle(engine);
      return () => {
        engine.waiting.delete(id);
        if (map.style && map.getLayer(id)) map.removeLayer(id);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [engine, id, sourceID, belowLayerID, aboveLayerID]);

    useLayoutEffect(() => {
      const map = engine?.map;
      if (!map || !map.getLayer(id)) return;
      const { paint, layout } = split(style);
      const next = { ...paint, ...layout };
      for (const [name, value] of Object.entries(next)) {
        if (JSON.stringify(sent.current[name]) === JSON.stringify(value)) continue;
        if (name in layout) map.setLayoutProperty(id, name as never, value);
        else map.setPaintProperty(id, name as never, value);
      }
      sent.current = next;
    });
    return null;
  };
}

function ShapeSource({ id, shape, lineMetrics, children }: Props) {
  const engine = useContext(EngineContext);
  const [there, setThere] = useState(false);
  useLayoutEffect(() => {
    if (!engine) return;
    const { map } = engine;
    map.addSource(id, { type: 'geojson', data: shape, ...(lineMetrics ? { lineMetrics: true } : null) } as never);
    setThere(true);
    settle(engine);
    return () => {
      if (!map.style) return;
      for (const layer of map.getStyle()?.layers ?? []) if ('source' in layer && layer.source === id) map.removeLayer(layer.id);
      if (map.getSource(id)) map.removeSource(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, id]);
  useEffect(() => {
    (engine?.map.getSource(id) as unknown as { setData: (d: unknown) => void } | undefined)?.setData(shape);
  }, [engine, id, shape]);
  if (!there) return null;
  return Children.map(children as ReactNode, (child) => (isValidElement(child) ? cloneElement(child as ReactElement<Props>, { sourceID: id }) : child));
}

function VectorSource({ id, url, children }: Props) {
  const engine = useContext(EngineContext);
  const [there, setThere] = useState(false);
  useLayoutEffect(() => {
    if (!engine) return;
    if (!engine.map.getSource(id)) engine.map.addSource(id, { type: 'vector', url });
    setThere(true);
    settle(engine);
  }, [engine, id, url]);
  if (!there) return null;
  return Children.map(children as ReactNode, (child) => (isValidElement(child) ? cloneElement(child as ReactElement<Props>, { sourceID: id }) : child));
}

/** Pictures come as @3x data URIs (see vite.config.mjs). */
function Images({ images }: Props) {
  const engine = useContext(EngineContext);
  useEffect(() => {
    if (!engine) return;
    for (const [name, asset] of Object.entries(images as Record<string, { uri: string; scale: number }>)) {
      const img = new Image();
      img.onload = () => { if (engine.map.style && !engine.map.hasImage(name)) engine.map.addImage(name, img, { pixelRatio: asset.scale }); };
      img.src = asset.uri;
    }
  }, [engine, images]);
  return null;
}

function Camera({ ref, defaultSettings, bounds, padding, centerCoordinate, zoomLevel, pitch, heading, animationDuration = 0, animationMode }: Props & { ref?: Ref<unknown> }) {
  const engine = useContext(EngineContext);
  const move = (stop: Props, instant = false) => {
    const map = engine?.map;
    if (!map) return;
    const duration = instant ? 0 : stop.animationDuration ?? 0;
    if (stop.bounds) {
      const { ne, sw, paddingTop = 0, paddingRight = 0, paddingBottom = 0, paddingLeft = 0 } = stop.bounds;
      map.fitBounds([sw, ne], { padding: { top: paddingTop, right: paddingRight, bottom: paddingBottom, left: paddingLeft }, duration, pitch: stop.pitch ?? 0, bearing: stop.heading ?? 0 } as never);
      return;
    }
    const to: Props = {
      ...(stop.centerCoordinate ? { center: stop.centerCoordinate } : null),
      ...(stop.zoomLevel !== undefined ? { zoom: stop.zoomLevel } : null),
      ...(stop.pitch !== undefined ? { pitch: stop.pitch } : null),
      ...(stop.heading !== undefined ? { bearing: stop.heading } : null),
      ...(stop.padding ? { padding: { top: stop.padding.paddingTop ?? 0, right: stop.padding.paddingRight ?? 0, bottom: stop.padding.paddingBottom ?? 0, left: stop.padding.paddingLeft ?? 0 } } : null),
    };
    if (Object.keys(to).length === 0) return;
    if (duration === 0) map.jumpTo(to as never);
    else map.easeTo({ ...to, duration } as never);
  };
  useImperativeHandle(ref as Ref<{ setCamera: (stop: Props) => void }>, () => ({ setCamera: (stop: Props) => move(stop) }));
  const first = useRef(true);
  const stop = { bounds, padding, centerCoordinate, zoomLevel, pitch, heading, animationDuration, animationMode };
  const key = JSON.stringify(stop);
  useLayoutEffect(() => {
    if (!engine) return;
    if (first.current && defaultSettings) move(defaultSettings, true);
    // The sheet shows where the camera arrives, not the way there.
    move(stop, first.current);
    first.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, key]);
  return null;
}

/** A picture or view of the app over the map. */
function Overlay({ coordinate, anchor, children }: Props) {
  const engine = useContext(EngineContext);
  const [host] = useState(() => document.createElement('div'));
  const marker = useRef<import('mapbox-gl').Marker | null>(null);
  const at = anchor ?? { x: 0.5, y: 0.5 };
  useLayoutEffect(() => {
    if (!engine) return;
    // Mapbox GL knows nine anchors; the native one takes any point of the view.
    const inner = document.createElement('div');
    inner.style.cssText = `position:absolute;transform:translate(${-at.x * 100}%,${-at.y * 100}%)`;
    const point = document.createElement('div');
    point.style.cssText = 'width:0;height:0';
    inner.appendChild(host);
    point.appendChild(inner);
    host.style.width = 'max-content';
    marker.current = new mapboxgl.Marker({ element: point, anchor: 'top-left' }).setLngLat(coordinate).addTo(engine.map);
    return () => { marker.current?.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, at.x, at.y]);
  // React Native draws no shadow under a view without a background; the browser frames it.
  useEffect(() => {
    for (const el of host.querySelectorAll<HTMLElement>('*')) {
      const { boxShadow, backgroundColor } = getComputedStyle(el);
      if (boxShadow !== 'none' && backgroundColor === 'rgba(0, 0, 0, 0)') el.style.boxShadow = 'none';
    }
  });
  useLayoutEffect(() => { marker.current?.setLngLat(coordinate); }, [coordinate[0], coordinate[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(children, host);
}

function PointAnnotation({ ref, ...props }: Props & { ref?: Ref<unknown> }) {
  useImperativeHandle(ref as Ref<{ refresh: () => void }>, () => ({ refresh: () => undefined }));
  return <Overlay {...props} />;
}

/** The rider's own position: `window.__self` is where the phone says it is. */
function LocationPuck({ topImage, bearingImage, shadowImage, visible = true }: Props) {
  const engine = useContext(EngineContext);
  useEffect(() => {
    const at = (window as unknown as { __self?: [number, number] }).__self;
    if (!engine || !at || !visible) return;
    const { map } = engine;
    map.addSource('puck', { type: 'geojson', data: { type: 'Point', coordinates: at } as never });
    const names = [shadowImage, bearingImage, topImage].filter(Boolean) as string[];
    if (names.length === 0) {
      // The default puck of the SDK: blue with a white ring.
      map.addLayer({ id: 'puck-0', type: 'circle', source: 'puck', paint: { 'circle-radius': 7, 'circle-color': '#4A90E2', 'circle-stroke-width': 3, 'circle-stroke-color': '#FFFFFF' } });
    }
    names.forEach((name, i) => map.addLayer({
      id: `puck-${i}`, type: 'symbol', source: 'puck',
      layout: { 'icon-image': name, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    }));
    return () => {
      if (!map.style) return;
      for (const i of [0, 1, 2]) if (map.getLayer(`puck-${i}`)) map.removeLayer(`puck-${i}`);
      if (map.getSource('puck')) map.removeSource('puck');
    };
  }, [engine, topImage, bearingImage, shadowImage, visible]);
  return null;
}

/** The logo and the "i" where the phone draws them: `bottom` and `left` in points, from the corner of the map. */
function placeOrnaments(map: GlMap, { logoEnabled = true, attributionEnabled = true, logoPosition, attributionPosition }: Props) {
  const box = map.getContainer();
  for (const [selector, shown, at] of [['bottom-left', logoEnabled, logoPosition ?? { bottom: 8, left: 8 }], ['bottom-right', attributionEnabled, attributionPosition ?? { bottom: 8, left: 96 }]] as const) {
    const corner = box.querySelector<HTMLElement>(`.mapboxgl-ctrl-${selector}`)!;
    Object.assign(corner.style, { display: shown ? 'block' : 'none', left: `${at.left}px`, right: 'auto', bottom: `${at.bottom}px`, zIndex: 'auto' });
    corner.querySelectorAll<HTMLElement>('.mapboxgl-ctrl').forEach((control) => { control.style.margin = '0'; });
  }
}

function MapView({ ref, styleURL, style, children, localizeLabels, onDidFinishLoadingStyle, onDidFinishLoadingMap, onCameraChanged, ...ornaments }: Props & { ref?: Ref<unknown> }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const callbacks = useRef<Props>({});
  callbacks.current = { onDidFinishLoadingStyle, onDidFinishLoadingMap, onCameraChanged };
  useImperativeHandle(ref as Ref<object>, () => ({
    getPointInView: async (at: [number, number]) => { const p = engine?.map.project(at); return p ? [p.x, p.y] : [0, 0]; },
    queryRenderedFeaturesInRect: async () => ({ features: [] }),
  }));
  useEffect(() => {
    const map = new mapboxgl.Map({
      container: box.current!, style: styleURL, center: [-82.366, 23.136], zoom: 13, attributionControl: false, fadeDuration: 0,
      language: localizeLabels?.locale, preserveDrawingBuffer: true, projection: 'mercator' as never,
    });
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
    liveMaps.add(map);
    map.on('error', (e) => console.error('[mapbox]', e.error?.message ?? e));
    map.once('style.load', () => {
      setEngine({ map, waiting: new Map() });
      callbacks.current.onDidFinishLoadingStyle?.();
    });
    map.once('load', () => callbacks.current.onDidFinishLoadingMap?.());
    map.on('move', () => callbacks.current.onCameraChanged?.({ properties: { zoom: map.getZoom(), heading: map.getBearing(), pitch: map.getPitch(), center: map.getCenter().toArray() }, gestures: { isGestureActive: false } }));
    return () => {
      liveMaps.delete(map);
      map.remove();
    };
    // A new style is a new map: the sheet remounts for each theme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleURL]);
  useEffect(() => { for (const map of liveMaps) if (map.getContainer() === box.current) placeOrnaments(map, ornaments); });
  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, ...(Array.isArray(style) ? Object.assign({}, ...style) : style) }}>
      <div ref={box} style={{ position: 'absolute', inset: 0 }} />
      {engine && <EngineContext.Provider value={engine}>{children as ReactNode}</EngineContext.Provider>}
    </div>
  );
}

const MapboxGL = {
  MapView, Camera, ShapeSource, VectorSource, Images, PointAnnotation, MarkerView: Overlay, LocationPuck, StyleURL: {},
  SymbolLayer: layerOf('symbol'), CircleLayer: layerOf('circle'), LineLayer: layerOf('line'), FillLayer: layerOf('fill'),
  BackgroundLayer: layerOf('background'), FillExtrusionLayer: layerOf('fill-extrusion'), RasterLayer: layerOf('raster'),
  setAccessToken: (token: string) => { mapboxgl.accessToken = token; },
  setTelemetryEnabled: () => undefined,
};
export default MapboxGL;
