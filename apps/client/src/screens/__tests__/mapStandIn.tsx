// ============================================================
// A stand-in for @rnmapbox/maps that keeps what the phone would draw (TG-8).
//
// The real map is native, so jsdom cannot run it. This one draws nothing: every
// layer, source, pin and marker becomes a DOM node with its props, and it copies
// the four things of the library that decided what a rider saw. They were read
// in node_modules/@rnmapbox/maps 10.3.0:
//
// 1. A layer that joins the map while its style is loading keeps its place and
//    loses its paint, and React Native only sends a style that changed, so it
//    stays without paint until its style differs (RideMapView's old comment, and
//    `deepDiffer` in ReactNativeAttributePayload.js). `paintOf` is what is drawn.
// 2. The layers are a stack: a new one goes on top, or right under the layer it
//    names with `belowLayerID`, and waits for ever if that layer never comes.
//    `stack()` is that order, bottom to top.
// 3. An `existing` layer is the style's own. Unmounting it takes it out of the
//    style.
// 4. Android draws the child of a PointAnnotation into a bitmap once, and only
//    the last child it was handed: a plain `View` that React Native flattens
//    hands over its own children instead of itself. iOS draws the first one and logs
//    "PointAnnotation supports max 1 subview": here a second one is an error.
// 5. A ShapeSource gives its id to its direct children only. A layer inside
//    another component has to name its source, or it draws nothing.
//
// The phone's "reduce motion" is off here (`reduceMotion(true)` turns it on):
// react-native-web says it is on when there is no `matchMedia`, as in jsdom.
//
// Usage: vi.mock('@/lib/mapbox', async (original) =>
//   (await import('./mapStandIn')).mapboxModule(await original()));
// ============================================================

import {
  act, Children, cloneElement, createContext, createElement, isValidElement, useContext, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode,
  type Ref,
} from 'react';
import { AccessibilityInfo } from 'react-native';
import { mapBasePaint } from '@tricigo/utils';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

export type Paint = Record<string, unknown>;

/** The layers light-v11 and dark-v11 bring, in the order of `mapBasePaint`. */
const STYLE_LAYERS = mapBasePaint('light').map((layer) => layer.id);

interface Mounted {
  below?: string;
  above?: string;
  existing?: boolean;
}

interface StyleState {
  url: string;
  loaded: boolean;
  /** Grows each time a style starts to load. */
  load: number;
}

const StyleContext = createContext<StyleState>({ url: '', loaded: false, load: 0 });

export const mapStandIn = {
  cameras: [] as Record<string, unknown>[],
  /** Camera moves asked through the ref (`setCamera`). */
  setCamera: [] as Record<string, unknown>[],
  mapProps: {} as Record<string, unknown>,
  /** What the map says is in its middle, when it is asked. */
  center: null as null | [number, number],
  /** A build without the native module of the map. */
  missing: false,
  /** When set, how the map answers `getCenter` instead of `center` (an answer that takes its time, an error). */
  answerCenter: null as null | (() => Promise<[number, number] | null>),
  puck: null as Record<string, unknown> | null,
  images: new Set<string>(),
  drag: {} as Record<string, (payload: unknown) => void>,
  dragStart: {} as Record<string, () => void>,
  /** Bitmaps an annotation was asked to draw again (Android's `refresh()`). */
  refreshed: [] as string[],
  styleURL: '',
  loads: 0,
  finish: undefined as undefined | (() => void),
};

let reducedMotion = false;
AccessibilityInfo.isReduceMotionEnabled = async () => reducedMotion;
const told = new Set<(on: boolean) => void>();
AccessibilityInfo.addEventListener = ((_name: string, tell: (on: boolean) => void) => {
  told.add(tell);
  return { remove: () => { told.delete(tell); } };
}) as never;
/** The phone's setting, before the screen is drawn: a good Android, that would move everything. */
export function reduceMotion(on: boolean) {
  reducedMotion = on;
  resetMotionForTests();
  configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
  startMotion();
}

/** The setting changes with the map on screen. */
export async function turnReduceMotion(on: boolean) {
  reducedMotion = on;
  await act(async () => { for (const tell of [...told]) tell(on); });
}

let stackIds: string[] = [];
let mounted = new Map<string, Mounted>();
let waiting = new Set<string>();

function place(id: string, layer: Mounted) {
  if (layer.existing) return;
  const anchor = layer.below ?? layer.above;
  if (anchor && !stackIds.includes(anchor)) {
    waiting.add(id);
    return;
  }
  waiting.delete(id);
  if (layer.below) stackIds.splice(stackIds.indexOf(layer.below), 0, id);
  else if (layer.above) stackIds.splice(stackIds.indexOf(layer.above) + 1, 0, id);
  else stackIds.push(id);
  for (const other of [...waiting]) {
    const pending = mounted.get(other);
    if (pending && (pending.below === id || pending.above === id)) place(other, pending);
  }
}

function resetStyle() {
  stackIds = [...STYLE_LAYERS];
  waiting = new Set();
}

export function resetMapStandIn() {
  mapStandIn.cameras.length = 0;
  mapStandIn.setCamera.length = 0;
  mapStandIn.mapProps = {};
  mapStandIn.center = null;
  mapStandIn.missing = false;
  mapStandIn.answerCenter = null;
  mapStandIn.puck = null;
  mapStandIn.images = new Set();
  mapStandIn.drag = {};
  mapStandIn.dragStart = {};
  mapStandIn.refreshed.length = 0;
  mapStandIn.styleURL = '';
  mapStandIn.loads = 0;
  mapStandIn.finish = undefined;
  mounted = new Map();
  reduceMotion(false);
  resetStyle();
}

function MapView(props: Record<string, unknown> & { children?: ReactNode }) {
  const styleURL = String(props.styleURL ?? '');
  const [style, setStyle] = useState<StyleState>({ url: styleURL, loaded: false, load: 1 });
  // The native view starts on the new style in the same commit as the prop.
  const current = style.url === styleURL ? style : { url: styleURL, loaded: false, load: style.load + 1 };
  if (current !== style) setStyle(current);
  mapStandIn.mapProps = props;
  mapStandIn.styleURL = styleURL;
  useImperativeHandle(props.ref as Ref<unknown>, () => ({
    getCenter: async () => (mapStandIn.answerCenter ? mapStandIn.answerCenter() : mapStandIn.center),
    getPointInView: async () => null,
    queryRenderedFeaturesInRect: async () => null,
  }), []);
  const onLoaded = useRef<(() => void) | undefined>(undefined);
  onLoaded.current = props.onDidFinishLoadingStyle as (() => void) | undefined;
  useLayoutEffect(() => {
    mapStandIn.loads += 1;
    resetStyle();
    // What stayed mounted through the change joins the new style again, in order.
    for (const [id, layer] of mounted) place(id, layer);
    mapStandIn.finish = () => {
      setStyle({ url: styleURL, loaded: true, load: current.load });
      onLoaded.current?.();
    };
  }, [styleURL]); // eslint-disable-line react-hooks/exhaustive-deps
  return createElement(StyleContext.Provider, { value: current }, createElement('div', { 'data-map': styleURL }, props.children));
}

interface LayerProps {
  id: string;
  style?: Paint;
  belowLayerID?: string;
  aboveLayerID?: string;
  sourceID?: string;
  existing?: boolean;
  filter?: unknown;
  minZoomLevel?: number;
}

const layerOf = (kind: string) => function Layer(props: LayerProps) {
  const style = useContext(StyleContext);
  const content = JSON.stringify(props.style ?? {});
  const native = useRef({ load: -1, sent: '', lost: false });
  if (native.current.load !== style.load) {
    native.current = { load: style.load, sent: content, lost: !style.loaded };
  } else if (native.current.sent !== content) {
    native.current = { load: style.load, sent: content, lost: native.current.lost && !style.loaded };
  }
  const { id, belowLayerID, aboveLayerID, existing } = props;
  if (!existing && kind !== 'background' && !props.sourceID) throw new Error(`layer ${id} has no source`);
  useLayoutEffect(() => {
    const layer: Mounted = { below: belowLayerID, above: aboveLayerID, existing };
    if (mounted.has(id)) throw new Error(`two layers named ${id}`);
    mounted.set(id, layer);
    place(id, layer);
    return () => {
      mounted.delete(id);
      waiting.delete(id);
      stackIds = stackIds.filter((other) => other !== id);
    };
  }, [id, belowLayerID, aboveLayerID, existing]);
  return createElement('i', {
    'data-layer': id,
    'data-kind': kind,
    'data-below': belowLayerID ?? '',
    'data-existing': existing ? 'yes' : undefined,
    'data-source-id': props.sourceID,
    'data-style': content,
    'data-paint': native.current.lost ? 'lost' : 'ok',
  });
};

/** The first native view under a component: what React Native would or would not flatten. */
function firstViewProps(node: Element | null): Record<string, unknown> | null {
  if (!node) return null;
  const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
  type Fiber = { type: unknown; memoizedProps: Record<string, unknown>; return: Fiber | null };
  let fiber = key ? (node as unknown as Record<string, Fiber>)[key]! : null;
  // From the first DOM node up to the `View` that rendered it.
  while (fiber && !(typeof fiber.type === 'object' && fiber.type && (fiber.type as { displayName?: string }).displayName === 'View')) {
    fiber = fiber.return;
  }
  return fiber?.memoizedProps ?? null;
}

interface AnnotationProps {
  id: string;
  coordinate: number[];
  children?: ReactNode;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragEnd?: (payload: unknown) => void;
  ref?: { current: unknown };
}

function PointAnnotation(props: AnnotationProps) {
  const { id, coordinate, children, onDragEnd, onDragStart, draggable, ref } = props;
  if (onDragEnd) mapStandIn.drag[id] = onDragEnd;
  if (onDragStart) mapStandIn.dragStart[id] = onDragStart;
  const [bitmap, setBitmap] = useState(() => children);
  const latest = useRef(children);
  latest.current = children;
  const node = useRef<HTMLDivElement | null>(null);
  const [flattened, setFlattened] = useState(false);
  useLayoutEffect(() => {
    if ((node.current?.childElementCount ?? 0) > 1) throw new Error(`PointAnnotation "${id}" supports max 1 subview`);
  });
  useLayoutEffect(() => {
    if (ref) {
      ref.current = {
        refresh: () => {
          mapStandIn.refreshed.push(id);
          setBitmap(latest.current);
        },
      };
    }
    const view = firstViewProps(node.current?.firstElementChild ?? null);
    setFlattened(!!view && view.collapsable !== false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return createElement('div', {
    ref: node,
    'data-annotation': id,
    'data-coordinate': coordinate.join(','),
    'data-draggable': draggable ? 'yes' : undefined,
    'data-flattened': flattened ? 'yes' : undefined,
  }, bitmap);
}

function MarkerView({ id, coordinate, anchor, children }: { id?: string; coordinate: number[]; anchor?: { x: number; y: number }; children?: ReactNode }) {
  return createElement('div', {
    'data-marker': id ?? '',
    'data-coordinate': coordinate.join(','),
    'data-anchor': anchor ? `${anchor.x},${anchor.y}` : '',
  }, children);
}

const parts: Record<string, unknown> = {
  MapView,
  Camera: (props: Record<string, unknown> & { ref?: { current: unknown } }) => {
    const { ref, ...rest } = props;
    mapStandIn.cameras.push(rest);
    if (ref) ref.current = { setCamera: (stop: Record<string, unknown>) => mapStandIn.setCamera.push(stop) };
    return null;
  },
  ShapeSource: ({ id, shape, lineMetrics, children }: { id: string; shape?: unknown; lineMetrics?: boolean; children?: ReactNode }) =>
    createElement('div', {
      'data-source': id,
      'data-shape': JSON.stringify(shape ?? null),
      'data-line-metrics': lineMetrics ? 'yes' : undefined,
    }, Children.map(children, (child) => (isValidElement(child) ? cloneElement(child as ReactElement<{ sourceID?: string }>, { sourceID: id }) : child))),
  Images: ({ images }: { images?: Record<string, unknown> }) => {
    for (const name of Object.keys(images ?? {})) mapStandIn.images.add(name);
    return null;
  },
  LocationPuck: (props: Record<string, unknown>) => {
    mapStandIn.puck = props;
    useLayoutEffect(() => () => { mapStandIn.puck = null; }, []);
    return null;
  },
  PointAnnotation,
  MarkerView,
  StyleURL: {},
  // Asked while the files of the maps load: no packs here, and nothing to keep out of the log.
  offlineManager: null,
  Logger: { setLogCallback: () => undefined },
};
for (const kind of ['Symbol', 'Circle', 'Line', 'Fill', 'Background', 'FillExtrusion', 'Raster']) {
  parts[`${kind}Layer`] = layerOf(kind.toLowerCase());
}

const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : () => null) });

/** What `@/lib/mapbox` exports, with the stand-in as the native module. */
export function mapboxModule(original: Record<string, unknown>): Record<string, unknown> {
  // A build has the token; the case without one sets it aside itself.
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN ??= 'pk.stand-in';
  return { ...original, getMapboxGL: () => (mapStandIn.missing ? null : MapboxGL), ensureMapboxToken: () => undefined };
}

// ── Reading the map ──────────────────────────────────────────

const node = (id: string) => document.querySelector<HTMLElement>(`[data-layer="${id}"]`);

export const hasLayer = (id: string) => node(id) !== null;

/** The style a layer was given. Throws when the layer is not on the map. */
export function styleOf(id: string): Paint {
  const layer = node(id);
  if (!layer) throw new Error(`layer ${id} is not on the map`);
  return JSON.parse(layer.dataset.style ?? '{}') as Paint;
}

/** The paint the phone draws the layer with: null when it was lost, or there is no layer. */
export function paintOf(id: string): Paint | null {
  const layer = node(id);
  return layer && layer.dataset.paint === 'ok' ? styleOf(id) : null;
}

/** Layers of the map, bottom to top. */
export const stack = (): string[] => [...stackIds];

/** Position in the stack; -1 when the layer is missing or still waits for its anchor. */
export const height = (id: string) => stackIds.indexOf(id);

export interface GeoShape {
  type: string;
  geometry?: { type: string; coordinates: unknown };
  properties?: Record<string, unknown>;
  features?: Array<{ geometry: { coordinates: number[] }; properties: Record<string, unknown> }>;
}

export function shapeOf(sourceId: string): GeoShape {
  const source = document.querySelector<HTMLElement>(`[data-source="${sourceId}"]`);
  if (!source) throw new Error(`source ${sourceId} is not on the map`);
  return JSON.parse(source.dataset.shape ?? 'null') as GeoShape;
}

/** Everything that is on the map and where, with the way its paint changes. */
export const drawing = () => Array.from(document.querySelectorAll<HTMLElement>('[data-layer], [data-source], [data-marker], [data-annotation]'))
  .map(({ dataset, style }) => JSON.stringify([dataset, style.cssText]))
  .concat(Array.from(document.querySelectorAll<HTMLElement>('[data-marker] [style], [data-testid="map-veil"]')).map((el) => el.style.cssText));

export const hasSource = (id: string) => document.querySelector(`[data-source="${id}"]`) !== null;

export const annotations = (prefix = '') =>
  Array.from(document.querySelectorAll<HTMLElement>(prefix ? `[data-annotation^="${prefix}"]` : '[data-annotation]')).map((el) => ({
    id: el.dataset.annotation!,
    coordinate: el.dataset.coordinate!,
    label: el.textContent ?? '',
    flattened: el.dataset.flattened === 'yes',
    draggable: el.dataset.draggable === 'yes',
    element: el,
  }));

export const markerView = (id: string) => document.querySelector<HTMLElement>(`[data-marker="${id}"]`);

export const camera = () => (mapStandIn.cameras.at(-1) ?? {}) as Record<string, unknown> & {
  bounds?: { ne: [number, number]; sw: [number, number]; paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number };
  centerCoordinate?: [number, number];
  zoomLevel?: number;
  pitch?: number;
  heading?: number;
  padding?: Record<string, number>;
  animationDuration?: number;
  animationMode?: string;
};

// ── Moving it ────────────────────────────────────────────────

/** Mapbox finished loading the style. */
export async function finishStyle() {
  if (!mapStandIn.finish) throw new Error('there is no map');
  await act(async () => mapStandIn.finish?.());
}

/** The camera moved: what `onCameraChanged` brings. */
export async function moveCamera(properties: { zoom: number; heading?: number; pitch?: number; center?: [number, number] }) {
  const handler = mapStandIn.mapProps.onCameraChanged as ((state: unknown) => void) | undefined;
  await act(async () => handler?.({
    properties: { heading: 0, pitch: 0, center: [0, 0], bounds: { ne: [0, 0], sw: [0, 0] }, ...properties },
    gestures: { isGestureActive: true },
    timestamp: 0,
  }));
}

export async function touchMap() {
  await act(async () => (mapStandIn.mapProps.onTouchStart as (() => void) | undefined)?.());
}

/**
 * jsdom lays nothing out: gives the view a size, as `onLayout` does on the phone
 * (react-native-web keeps the handler on the node). False when the view does not ask for it.
 */
export async function layOut(element: Element | null, layout: { width: number; height: number; x?: number; y?: number }): Promise<boolean> {
  if (!element) throw new Error('there is no view to lay out');
  const handler = (element as unknown as { __reactLayoutHandler?: (e: unknown) => void }).__reactLayoutHandler;
  if (!handler) return false;
  await act(async () => handler({ nativeEvent: { layout: { x: 0, y: 0, ...layout }, target: element }, timeStamp: Date.now() }));
  return true;
}

// ── Looking at it ────────────────────────────────────────────

const WORLD = 512;
const mercator = (latitude: number) => Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));

/** The last camera that pointed somewhere: an empty one leaves the map where it was. */
export function shownCamera() {
  const last = mapStandIn.cameras.filter((c) => c.bounds || c.centerCoordinate).at(-1);
  return (last ?? mapStandIn.cameras.at(-1)?.defaultSettings ?? {}) as ReturnType<typeof camera>;
}

/**
 * Where a coordinate lands on a map of this size, in points: what Mapbox does with the camera it was
 * given, written here on its own so the app's arithmetic is not checked against itself.
 */
export function project([lng, lat]: readonly [number, number] | number[], size: { width: number; height: number }) {
  const c = shownCamera();
  let zoom = c.zoomLevel ?? 14;
  let centre = c.centerCoordinate ?? [0, 0];
  let shift = { x: 0, y: 0 };
  if (c.bounds) {
    const { ne, sw, paddingTop, paddingRight, paddingBottom, paddingLeft } = c.bounds;
    const wide = Math.max(1, size.width - paddingLeft - paddingRight);
    const tall = Math.max(1, size.height - paddingTop - paddingBottom);
    const lngSpan = (ne[0] - sw[0]) / 360;
    const latSpan = (mercator(ne[1]) - mercator(sw[1])) / (2 * Math.PI);
    zoom = Math.log2(Math.min(wide / lngSpan, tall / latSpan) / WORLD);
    const middle = (mercator(ne[1]) + mercator(sw[1])) / 2;
    centre = [(ne[0] + sw[0]) / 2, (Math.atan(Math.sinh(middle)) * 180) / Math.PI];
    shift = { x: (paddingLeft - paddingRight) / 2, y: (paddingTop - paddingBottom) / 2 };
  }
  const world = WORLD * 2 ** zoom;
  const dx = ((lng! - centre[0]!) / 360) * world;
  const dy = (-(mercator(lat!) - mercator(centre[1]!)) / (2 * Math.PI)) * world;
  const heading = ((c.heading ?? 0) * Math.PI) / 180;
  const x = dx * Math.cos(heading) + dy * Math.sin(heading);
  const y = -dx * Math.sin(heading) + dy * Math.cos(heading);
  // Mapbox looks at the map from 1.5 heights away.
  const pitch = ((c.pitch ?? 0) * Math.PI) / 180;
  const away = 1.5 * size.height;
  const near = away / (away - y * Math.sin(pitch));
  return { x: size.width / 2 + shift.x + x * near, y: size.height / 2 + shift.y + y * Math.cos(pitch) * near, zoom };
}

resetMapStandIn();
