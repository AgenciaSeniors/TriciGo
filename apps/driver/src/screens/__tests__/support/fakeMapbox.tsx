// ============================================================
// Test support: what @rnmapbox/maps 10.3 does with what the driver's map gives it.
//
// It draws nothing. It keeps the props of every part and does the things of the real one
// that have broken this map before, read in its installed sources:
// - A layer goes on top of the ones that are already there when it MOUNTS, whatever its place
//   in the tree, unless `belowLayerID` says under which one.
// - An `existing` layer that unmounts is deleted from the style.
// - A new shape reaches the map some frames after a new layer style.
// - A ShapeSource writes its whole shape as text (JSON) every time it renders, changed or not.
// - A camera that is given a box (`bounds`) works it out with the size of the map. On Android the
//   map does not know its size until it draws: a box in the first props of the camera, the only
//   ones a finished ride gives it, comes to nothing and is not asked for again.
// - A PointAnnotation is a picture of ONE native view, taken once: Android keeps the last view
//   React Native gives it and iOS the first. A box with only a colour and a border lifts its
//   text out, so there are two. `collapsable={false}` holds them together.
//
// Use from a test:
//   vi.mock('@/lib/nativeMapbox', async () => ({
//     loadNativeMapbox: (await import('./support/fakeMapbox')).loadFakeMapbox }));
// ============================================================

import {
  act,
  createContext,
  createElement,
  forwardRef,
  isValidElement,
  memo,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { vi } from 'vitest';

/** Milliseconds a new shape takes to be on screen: 1 to 3 frames on a phone. */
const SHAPE_LAG_MS = 40;

type Style = Record<string, unknown>;

export interface FakeLayer {
  id: string;
  type: string;
  source: string | undefined;
  existing: boolean;
  belowLayerID: string | undefined;
  minZoomLevel: number | undefined;
  filter: unknown;
  style: Style;
}

export interface FakeFeature {
  type: 'Feature';
  geometry: { type: string; coordinates: never };
  properties: Record<string, unknown>;
}
export type FakeShape = FakeFeature | { type: 'FeatureCollection'; features: FakeFeature[] };

export interface FakeAnnotation {
  at: [number, number];
  /** Whether the phone gets one view to take the picture of. */
  oneView: boolean;
}

interface Size { width: number; height: number }
interface FakeView { center: [number, number]; zoom: number; heading: number; pitch: number; padding: Record<string, number> }

type MapProps = Record<string, unknown> & { styleURL?: string; localizeLabels?: { locale: string } };

const layers = new Map<string, FakeLayer>();
const shapes = new Map<string, { at: number; shape: FakeShape }[]>();
const annotations = new Map<string, FakeAnnotation>();
/** What the camera of the map on screen was told, and whether the map knew its size then. */
let told: { stop: Style; sized: boolean }[] = [];
let sized = false;

/** Points from the left and the top of the whole world, on the flat map of Mapbox. */
const onWorld = ([longitude, latitude]: [number, number], zoom: number): [number, number] => {
  const world = 512 * 2 ** zoom;
  const north = Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
  return [((longitude + 180) / 360) * world, ((1 - north / Math.PI) / 2) * world];
};

function follows(view: FakeView, stop: Style, knowsSize: boolean, size: Size): FakeView {
  const box = stop.bounds as { ne: [number, number]; sw: [number, number] } | undefined;
  const padding = { ...view.padding, ...(stop.padding as object) };
  if (stop.centerCoordinate || !box) {
    return {
      center: (stop.centerCoordinate as [number, number] | undefined) ?? view.center,
      zoom: (stop.zoomLevel as number | undefined) ?? view.zoom,
      heading: (stop.heading as number | undefined) ?? view.heading,
      pitch: (stop.pitch as number | undefined) ?? view.pitch,
      padding,
    };
  }
  if (!knowsSize) return view;
  const [[left, bottom], [right, top]] = [onWorld(box.sw, 0), onWorld(box.ne, 0)];
  const free = [size.width - padding.paddingLeft! - padding.paddingRight!, size.height - padding.paddingTop! - padding.paddingBottom!];
  const zoom = Math.log2(Math.min(free[0]! / (right - left), free[1]! / (bottom - top)));
  return { ...view, center: [(box.sw[0] + box.ne[0]) / 2, (box.sw[1] + box.ne[1]) / 2], zoom, padding };
}

export const fakeMap = {
  /** The app's own layers, from the bottom up. */
  stack: [] as string[],
  /** Layers of the style that are gone because the app stopped rendering them. */
  deletedFromStyle: [] as string[],
  images: {} as Record<string, { uri: string }>,
  /** Characters every source has written, by its id. */
  written: {} as Record<string, number>,
  /** Props of the MapView on screen, null while there is none. */
  props: null as MapProps | null,
  /** How many maps were started. */
  starts: 0,
  /** Every set of props the camera was given, the last one included. */
  cameras: [] as Style[],
  /** Imperative orders to the camera. */
  orders: [] as { method: string; args: unknown[] }[],

  reset() {
    layers.clear();
    shapes.clear();
    annotations.clear();
    told = [];
    Object.assign(fakeMap, { stack: [], deletedFromStyle: [], images: {}, written: {}, props: null, starts: 0, cameras: [], orders: [] });
  },
  layer(id: string): FakeLayer {
    const layer = layers.get(id);
    if (!layer) throw new Error(`The map has no layer "${id}". It has: ${[...layers.keys()].join(', ') || 'none'}`);
    return layer;
  },
  /** The app's own layers of a type, from the bottom up. */
  layersOf(type: string): FakeLayer[] {
    return fakeMap.stack.map((id) => layers.get(id)!).filter((layer) => layer.type === type);
  },
  shape(source: string): FakeShape {
    const known = shapes.get(source);
    if (!known?.length) throw new Error(`The map has no source "${source}". It has: ${[...shapes.keys()].join(', ') || 'none'}`);
    return known.at(-1)!.shape;
  },
  /** What a source has on screen now, a few frames behind. */
  shapeOnScreen(source: string): FakeShape | undefined {
    const now = Date.now();
    return shapes.get(source)?.filter(({ at }) => at <= now - SHAPE_LAG_MS).at(-1)?.shape;
  },
  annotations: () => new Map(annotations),
  annotation(id: string): HTMLElement {
    const found = document.querySelector<HTMLElement>(`[data-annotation="${id}"]`);
    if (!found) throw new Error(`The map has no annotation "${id}". It has: ${[...annotations.keys()].join(', ') || 'none'}`);
    return found;
  },
  camera: (): Style => fakeMap.cameras.at(-1) ?? {},
  /** What the map shows after every order and every finger. */
  view(size: Size = { width: 360, height: 800 }): FakeView {
    const nowhere: FakeView = { center: [0, 0], zoom: 0, heading: 0, pitch: 0, padding: { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 } };
    const first = (told[0]?.stop.defaultSettings as Style | undefined) ?? {};
    return told.reduce((view, order) => follows(view, order.stop, order.sized, size), follows(nowhere, first, false, size));
  },
  /** Where the camera leaves a place, in points from the top left corner of a map of this size seen from above. */
  onScreen(place: { latitude: number; longitude: number }, size: Size): { x: number; y: number } {
    const { center, zoom, padding } = fakeMap.view(size);
    const [[x, y], [middleX, middleY]] = [onWorld([place.longitude, place.latitude], zoom), onWorld(center, zoom)];
    return {
      x: x - middleX + (padding.paddingLeft! + size.width - padding.paddingRight!) / 2,
      y: y - middleY + (padding.paddingTop! + size.height - padding.paddingBottom!) / 2,
    };
  },

  // What the phone tells the app.
  async tell(event: string, payload?: unknown) {
    const handler = fakeMap.props?.[event] as ((payload?: unknown) => void) | undefined;
    if (!fakeMap.props) throw new Error(`There is no map to say ${event}`);
    await act(async () => handler?.(payload));
  },
  async styleLoads() {
    sized = true;
    await fakeMap.tell('onDidFinishLoadingStyle');
  },
  async loads() {
    await fakeMap.styleLoads();
    await fakeMap.tell('onDidFinishRenderingMapFully');
  },
  touch: () => fakeMap.tell('onTouchStart'),
  /** A finger leaves the map somewhere else, and the map says so if it is asked. */
  async drags(to: { center: [number, number]; zoom: number; heading: number; pitch: number }) {
    await fakeMap.touch();
    told.push({ stop: { centerCoordinate: to.center, zoomLevel: to.zoom, heading: to.heading, pitch: to.pitch }, sized });
    await fakeMap.tell('onCameraChanged', { properties: to, gestures: { isGestureActive: true } });
  },
};

/** The map a part is in. It stops being `alive` before its parts go. */
const MapInstance = createContext({ alive: false });
const SourceId = createContext<string | undefined>(undefined);

function MapView({ children, ...props }: MapProps & { children?: ReactNode }) {
  const [instance] = useState(() => {
    told = [];
    sized = false;
    return { alive: true };
  });
  useLayoutEffect(() => {
    instance.alive = true;
    fakeMap.starts += 1;
    return () => {
      instance.alive = false;
      fakeMap.props = null;
    };
  }, [instance]);
  useLayoutEffect(() => { fakeMap.props = props; });
  return createElement(MapInstance.Provider, { value: instance }, createElement('div', { 'data-testid': 'map' }, children));
}

// The real one is memo too: with the same props there is no new order.
const Camera = memo(forwardRef<unknown, Style>(function Camera(props, ref) {
  fakeMap.cameras.push(props);
  told.push({ stop: props, sized });
  useImperativeHandle(ref, () => new Proxy({}, {
    get: (_target, method: string) => (...args: unknown[]) => { fakeMap.orders.push({ method, args }); },
  }));
  return null;
}));

function layerOf(type: string) {
  return function FakeLayerPart(props: { id: string; existing?: boolean; belowLayerID?: string; filter?: unknown; minZoomLevel?: number; sourceID?: string; style?: Style }) {
    const { id, existing = false, belowLayerID } = props;
    const map = useContext(MapInstance);
    const source = useContext(SourceId);
    useLayoutEffect(() => {
      layers.set(id, { id, type, source: source ?? props.sourceID, existing, belowLayerID, minZoomLevel: props.minZoomLevel, filter: props.filter, style: props.style ?? {} });
    });
    useLayoutEffect(() => {
      if (!existing) {
        // `belowLayerID` puts it right under that layer, over the ones that were put there before.
        const under = belowLayerID ? fakeMap.stack.filter((other) => layers.get(other)?.belowLayerID).length : fakeMap.stack.length;
        fakeMap.stack.splice(under, 0, id);
      }
      return () => {
        layers.delete(id);
        if (!existing) fakeMap.stack.splice(fakeMap.stack.indexOf(id), 1);
        else if (map.alive) fakeMap.deletedFromStyle.push(id);
      };
    }, [id, existing, belowLayerID, map]);
    return null;
  };
}

const ShapeSource = memo(function ShapeSource({ id, shape, children }: { id: string; shape: FakeShape; children?: ReactNode }) {
  fakeMap.written[id] = (fakeMap.written[id] ?? 0) + JSON.stringify(shape).length;
  useLayoutEffect(() => {
    shapes.set(id, [...(shapes.get(id) ?? []), { at: Date.now(), shape }]);
  }, [id, shape]);
  useLayoutEffect(() => () => void shapes.delete(id), [id]);
  return createElement(SourceId.Provider, { value: id }, children);
});

function PointAnnotation({ id, coordinate, children }: { id: string; coordinate: [number, number]; children?: ReactNode }) {
  const [picture] = useState(() => children);
  const oneView = isValidElement<{ collapsable?: boolean }>(children) && children.props.collapsable === false;
  useLayoutEffect(() => void annotations.set(id, { at: coordinate, oneView }));
  useLayoutEffect(() => () => void annotations.delete(id), [id]);
  return createElement('div', { 'data-annotation': id }, picture);
}

function MarkerView({ id = 'marker', coordinate, children }: { id?: string; coordinate: [number, number]; children?: ReactNode }) {
  useLayoutEffect(() => void annotations.set(id, { at: coordinate, oneView: true }));
  useLayoutEffect(() => () => void annotations.delete(id), [id]);
  return createElement('div', { 'data-annotation': id }, children);
}

function Images({ images }: { images: Record<string, { uri: string }> }) {
  useLayoutEffect(() => { Object.assign(fakeMap.images, images); }, [images]);
  return null;
}

const Nothing = () => null;
const parts: Record<string, unknown> = {
  setAccessToken: vi.fn(),
  setTelemetryEnabled: vi.fn(),
  MapView,
  Camera,
  ShapeSource,
  PointAnnotation,
  MarkerView,
  Images,
  ...Object.fromEntries(
    ['BackgroundLayer', 'FillLayer', 'LineLayer', 'CircleLayer', 'SymbolLayer', 'FillExtrusionLayer'].map((type) => [type, layerOf(type)]),
  ),
};
const fakeMapbox = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });

export const loadFakeMapbox = () => fakeMapbox;
