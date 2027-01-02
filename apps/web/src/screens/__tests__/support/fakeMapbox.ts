// ============================================================
// A stand-in for mapbox-gl, for the tests of the web maps (TG-8).
//
// jsdom has no WebGL. This keeps what a map would draw (its sources, its layers
// in order, their paint, its images, its markers) and moves a real Mercator
// camera, so a test can ask what is on the map and where. It behaves like
// mapbox-gl 3.20 where the maps depend on it:
//  - 'style.load' comes with each style and 'load' once, after the first;
//  - a new style takes the sources, the layers and the images away, and while it
//    downloads nothing can be added;
//  - painting a layer that is not there is an error;
//  - it draws in the size it had when it was made or told to resize(), whatever its
//    box measures now, and follows the window only with `trackResize`;
//  - the padding of a move stays on the map for the ones after it, and getCenter() is
//    the middle of what the padding leaves, not of the box. With `retainPadding: false`
//    the move frames the same and the map keeps the padding it had;
//  - with `maxBounds` it never shows more than them: a box taller or wider than they are
//    brings the map closer, whatever zoom was asked for;
//  - once removed, asking it for a source, a layer or an image throws;
//  - a gesture, a key or a zoom button bring `originalEvent`; our moves do not.
//
//   vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
//   vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
//   vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
//   beforeEach(resetMapbox);
// ============================================================

import { act } from 'react';
import { vi } from 'vitest';
import v11Layers from '../../../../../../packages/utils/src/__tests__/mapbox-v11-layers.json';

export type LngLat = { lng: number; lat: number };
type LngLatLike = [number, number] | LngLat;
type Bounds = [[number, number], [number, number]];
interface Padding { top: number; bottom: number; left: number; right: number }
type PaddingOptions = { padding?: Partial<Padding>; retainPadding?: boolean };
export interface LineData {
  type: string;
  features?: unknown[];
  geometry?: { type: string; coordinates: number[][] };
}
export interface FakeSource { type: string; data: LineData & Record<string, unknown> }
export interface FakeLayer {
  id: string;
  type: string;
  source?: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}
type Handler = (event: Record<string, unknown>) => void;

/** Names of the styles: enough of a real text-field for the labels to be translated. */
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']];

const lngLat = (at: LngLatLike): LngLat => (Array.isArray(at) ? { lng: at[0], lat: at[1] } : at);
const mercatorX = (lng: number) => (lng + 180) / 360;
const mercatorY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const latOfMercatorY = (y: number) => (Math.atan(Math.exp((1 - 2 * y) * Math.PI)) * 360) / Math.PI - 90;
const TILE = 512;
const NO_PADDING: Padding = { top: 0, bottom: 0, left: 0, right: 0 };

/** What the tests read and steer. */
export const gl = {
  supported: true,
  /** The constructor throws, as when the browser has no context left. */
  constructorError: null as Error | null,
  maps: [] as FakeMap[],
  /** A move stays in the air until finishMove(). */
  holdMoves: false,
  /** The moves the page asks for go nowhere: for a test about the page, not about the camera. */
  frozen: false,
  /** Downloads of images, that end when the test says so. */
  imageLoads: [] as { url: string; finish: (error?: Error) => void }[],
};

/** The map on screen. */
export function theMap(): FakeMap {
  const map = [...gl.maps].reverse().find((m) => !m.removed);
  if (!map) throw new Error('There is no map');
  return map;
}

export class FakeMap {
  readonly container: HTMLElement;
  readonly canvas = document.createElement('canvas');
  readonly canvasBox = document.createElement('div');
  /** Every style asked for, the first one included. */
  readonly styles: string[] = [];
  /** The cameras the page asked for. */
  readonly moves: { kind: string; to: unknown; options: Record<string, unknown> }[] = [];
  readonly markers: FakeMarker[] = [];
  readonly controls: { control: unknown; position?: string }[] = [];
  readonly images = new Map<string, { image: unknown; pixelRatio: number }>();
  sources: Record<string, FakeSource> = {};
  layers: FakeLayer[] = [];
  removed = false;
  resizes = 0;
  /** Two fingers to move it, Ctrl and the wheel to zoom it. */
  cooperative: boolean;
  private styleReady = false;
  private opened = false;
  private moving = false;
  private handlers: { type: string; fn: Handler; once: boolean }[] = [];
  private center: LngLat;
  private zoom: number;
  private padding = NO_PADDING;
  maxBounds: Bounds | null = null;
  private size: { width: number; height: number };
  private readonly onWindow = (event: Event) => this.resize({ originalEvent: event });
  bearing = 0;
  pitch = 0;

  constructor(readonly options: { container: HTMLElement; style: string; center: LngLatLike; zoom: number } & Record<string, unknown>) {
    if (gl.constructorError) throw gl.constructorError;
    this.container = options.container;
    this.center = lngLat(options.center);
    this.zoom = options.zoom;
    this.size = this.boxSize();
    this.setMaxBounds((options.maxBounds as Bounds | undefined) ?? null);
    if (options.trackResize !== false) window.addEventListener('resize', this.onWindow);
    this.styles.push(options.style);
    this.container.classList.add('mapboxgl-map');
    this.canvas.className = 'mapboxgl-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'region');
    this.canvas.setAttribute('aria-label', 'Map');
    this.canvasBox.className = 'mapboxgl-canvas-container';
    this.canvasBox.appendChild(this.canvas);
    this.container.appendChild(this.canvasBox);
    // Its notices are made only now, and in English.
    this.cooperative = options.cooperativeGestures === true;
    if (this.cooperative) {
      for (const [notice, text] of [['touch-pan', 'Use two fingers to move the map'], ['scroll-zoom', 'Use ctrl + scroll to zoom the map']]) {
        const el = document.createElement('div');
        el.className = `mapboxgl-${notice}-blocker`;
        el.textContent = text!;
        this.container.appendChild(el);
      }
    }
    gl.maps.push(this);
  }

  // ── Events ──
  on(type: string, fn: Handler) { this.handlers.push({ type, fn, once: false }); return this; }
  once(type: string, fn: Handler) { this.handlers.push({ type, fn, once: true }); return this; }
  off(type: string, fn: Handler) { this.handlers = this.handlers.filter((h) => h.type !== type || h.fn !== fn); return this; }
  listeners(type?: string) { return this.handlers.filter((h) => !type || h.type === type).length; }
  fire(type: string, event: Record<string, unknown> = {}) {
    for (const handler of [...this.handlers]) {
      if (handler.type !== type) continue;
      if (handler.once) this.off(type, handler.fn);
      handler.fn({ type, target: this, ...event });
    }
  }

  // ── Style ──
  /** The style that was asked for arrives, with the layers of light-v11 and dark-v11. */
  finishStyle() {
    this.sources = { composite: { type: 'vector', data: { type: '' } } };
    this.layers = (v11Layers as [string, string][]).map(([id, type]) => ({
      id,
      type,
      ...(type === 'background' ? {} : { source: 'composite' }),
      ...(type === 'symbol' ? { layout: { 'text-field': NAME } } : {}),
      paint: {},
    }));
    this.styleReady = true;
    this.fire('style.load');
    if (this.opened) return;
    this.opened = true;
    this.fire('load');
  }
  private needsMap() { if (this.removed) throw new TypeError("Cannot read properties of undefined (reading 'getOwnSource')"); }
  private needsStyle() { if (!this.styleReady) throw new Error('Style is not done loading'); }
  setStyle(style: string, options?: unknown) {
    this.styles.push(style);
    this.moves.push({ kind: 'setStyle', to: style, options: { options } });
    this.sources = {};
    this.layers = [];
    this.images.clear();
    this.styleReady = false;
  }
  getStyle() { return structuredClone({ sources: this.sources, layers: this.layers }); }
  addSource(id: string, source: FakeSource) {
    this.needsStyle();
    if (this.sources[id]) throw new Error(`There is already a source with ID "${id}"`);
    this.sources[id] = { ...source };
  }
  removeSource(id: string) { delete this.sources[id]; }
  getSource(id: string) {
    this.needsMap();
    const source = this.sources[id];
    return source && { setData: (data: FakeSource['data']) => { source.data = data; } };
  }
  addLayer(layer: FakeLayer, beforeId?: string) {
    this.needsStyle();
    if (this.getLayer(layer.id)) throw new Error(`Layer with id "${layer.id}" already exists`);
    if (layer.source && !this.sources[layer.source]) throw new Error(`Source "${layer.source}" cannot be found`);
    const at = beforeId ? this.layers.findIndex((l) => l.id === beforeId) : this.layers.length;
    // A layer before one that is not there is reported and skipped.
    if (at < 0) this.fire('error', { error: new Error(`Layer with id "${beforeId}" does not exist on this map`) });
    else this.layers.splice(at, 0, structuredClone(layer));
  }
  removeLayer(id: string) { this.needsMap(); this.layers = this.layers.filter((l) => l.id !== id); }
  getLayer(id: string) { this.needsMap(); return this.layers.find((l) => l.id === id); }
  private layer(id: string) {
    const layer = this.getLayer(id);
    if (!layer) throw new Error(`The layer "${id}" does not exist in the map's style`);
    return layer;
  }
  setPaintProperty(id: string, name: string, value: unknown) {
    this.needsStyle();
    const layer = this.layer(id);
    layer.paint = { ...layer.paint, [name]: value };
  }
  setLayoutProperty(id: string, name: string, value: unknown) {
    this.needsStyle();
    const layer = this.layer(id);
    layer.layout = { ...layer.layout, [name]: value };
  }
  hasImage(id: string) { this.needsMap(); return this.images.has(id); }
  addImage(id: string, image: unknown, { pixelRatio = 1 }: { pixelRatio?: number } = {}) {
    this.needsStyle();
    this.images.set(id, { image, pixelRatio });
  }
  loadImage(url: string, done: (error: Error | null, image?: object) => void) {
    gl.imageLoads.push({ url, finish: (error) => (error ? done(error) : done(null, { width: 140, height: 140 })) });
  }

  // ── Camera ──
  getContainer() { return this.container; }
  getCanvas() { return this.canvas; }
  getCanvasContainer() { return this.canvasBox; }
  setCooperativeGestures(on: boolean) { this.cooperative = on; return this; }
  getCenter() { return { ...this.center }; }
  getZoom() { return this.zoom; }
  getPadding() { return { ...this.padding }; }
  getBearing() { return this.bearing; }
  getPitch() { return this.pitch; }
  isMoving() { return this.moving; }
  resize(event: Record<string, unknown> = {}) {
    const { width, height } = this.boxSize();
    if (width === this.size.width && height === this.size.height) return this;
    this.resizes++;
    this.size = { width, height };
    this.constrain();
    const starts = !this.moving;
    if (starts) this.fire('movestart', event);
    this.fire('move', event);
    this.fire('resize', event);
    if (starts) this.fire('moveend', event);
    return this;
  }
  private boxSize() { return { width: this.container.clientWidth, height: this.container.clientHeight }; }
  setMaxBounds(bounds: Bounds | null) {
    this.maxBounds = bounds;
    this.constrain();
    return this;
  }
  /** `_constrain` of Mapbox's Transform. */
  private constrain() {
    const { width, height } = this.size;
    if (!this.maxBounds || !width || !height) return;
    const [[w, s], [e, n]] = this.maxBounds;
    const [left, right, top, bottom] = [mercatorX(w), mercatorX(e), mercatorY(n), mercatorY(s)];
    const short = Math.max(width / ((right - left) * this.scale()), height / ((bottom - top) * this.scale()));
    if (short > 1) this.zoom += Math.log2(short);
    const inside = (at: number, from: number, to: number, half: number) =>
      (to - from <= 2 * half ? (from + to) / 2 : Math.min(Math.max(at, from + half), to - half));
    const [x, y] = [mercatorX(this.center.lng), mercatorY(this.center.lat)];
    const [inX, inY] = [inside(x, left, right, width / 2 / this.scale()), inside(y, top, bottom, height / 2 / this.scale())];
    if (inX !== x) this.center = { ...this.center, lng: inX * 360 - 180 };
    if (inY !== y) this.center = { ...this.center, lat: latOfMercatorY(inY) };
  }
  private scale(zoom = this.zoom) { return TILE * 2 ** zoom; }
  /** Where the center of the camera is on the screen: the middle of what the padding leaves. */
  private centerPoint({ top, bottom, left, right } = this.padding) {
    const { width, height } = this.size;
    return { x: (left + width - right) / 2, y: (top + height - bottom) / 2 };
  }
  /** The place some pixels away from another one. */
  private awayFrom({ lng, lat }: LngLat, dx: number, dy: number, zoom = this.zoom): LngLat {
    if (dx === 0 && dy === 0) return { lng, lat };
    const scale = this.scale(zoom);
    return { lng: (mercatorX(lng) + dx / scale) * 360 - 180, lat: latOfMercatorY(mercatorY(lat) + dy / scale) };
  }
  project(at: LngLatLike) {
    const { lng, lat } = lngLat(at);
    const middle = this.centerPoint();
    return {
      x: (mercatorX(lng) - mercatorX(this.center.lng)) * this.scale() + middle.x,
      y: (mercatorY(lat) - mercatorY(this.center.lat)) * this.scale() + middle.y,
    };
  }
  unproject([x, y]: [number, number]): LngLat {
    const middle = this.centerPoint();
    return this.awayFrom(this.center, x - middle.x, y - middle.y);
  }
  /** The middle of the bounds, wherever the padding is: who moves there puts it in the middle of what the padding leaves. */
  cameraForBounds([[w, s], [e, n]]: Bounds, { padding, maxZoom = 22 }: PaddingOptions & { maxZoom?: number } = {}) {
    const room = { ...NO_PADDING, ...(padding ?? this.padding) };
    const width = this.size.width - room.left - room.right;
    const height = this.size.height - room.top - room.bottom;
    const wide = mercatorX(e) - mercatorX(w);
    const tall = mercatorY(s) - mercatorY(n);
    const zoom = Math.min(
      maxZoom,
      wide > 0 ? Math.log2(width / (wide * TILE)) : Infinity,
      tall > 0 ? Math.log2(height / (tall * TILE)) : Infinity,
    );
    return { center: { lng: (w + e) / 2, lat: latOfMercatorY((mercatorY(s) + mercatorY(n)) / 2) }, zoom };
  }
  private goTo(
    { center, zoom = this.zoom, offset: [dx, dy] = [0, 0], padding, retainPadding = true }:
    PaddingOptions & { center?: LngLatLike; zoom?: number; offset?: [number, number] },
    event: Record<string, unknown> = {},
  ) {
    if (gl.frozen && !event.originalEvent) return;
    this.moving = true;
    this.fire('movestart', event);
    const room = { ...NO_PADDING, ...(padding ?? this.padding) };
    const aim = this.centerPoint(room);
    if (retainPadding) this.padding = room;
    const middle = this.centerPoint();
    if (center) this.center = this.awayFrom(lngLat(center), middle.x - aim.x - dx, middle.y - aim.y - dy, zoom);
    this.zoom = zoom;
    this.constrain();
    this.fire('move', event);
    if (!gl.holdMoves) this.finishMove(event);
  }
  /** The move in the air lands. */
  finishMove(event: Record<string, unknown> = {}) {
    this.moving = false;
    this.fire('moveend', event);
  }
  fitBounds(bounds: Bounds, options: PaddingOptions & { maxZoom?: number; duration?: number } = {}) {
    this.moves.push({ kind: 'fitBounds', to: bounds, options });
    const { padding, retainPadding } = options;
    this.goTo({ ...this.cameraForBounds(bounds, options), padding, retainPadding });
  }
  flyTo(options: PaddingOptions & { center: LngLatLike; zoom?: number; duration?: number; offset?: [number, number] }) {
    this.moves.push({ kind: 'flyTo', to: options.center, options });
    this.goTo(options);
  }
  /** The camera is somewhere else and no event said so. */
  drift(center: LngLatLike) { this.center = lngLat(center); }
  /** The person moves the map: with a finger, a key or a button. */
  moveByHand(to: { center?: LngLatLike; zoom?: number }) {
    this.goTo(to, { originalEvent: new Event('mousedown') });
  }

  // ── What goes on it ──
  addControl(control: { onAdd?: (map: FakeMap) => HTMLElement }, position = 'top-right') {
    this.controls.push({ control, position });
    let corner = this.container.querySelector(`.mapboxgl-ctrl-${position}`);
    if (!corner) {
      corner = document.createElement('div');
      corner.className = `mapboxgl-ctrl-${position}`;
      this.container.appendChild(corner);
    }
    const el = control.onAdd?.(this);
    if (el) corner.appendChild(el);
    return this;
  }
  remove() {
    this.removed = true;
    window.removeEventListener('resize', this.onWindow);
    this.handlers = [];
    for (const marker of [...this.markers]) marker.remove();
    this.container.innerHTML = '';
  }
}

export class FakeMarker {
  readonly anchor: string;
  readonly rotationAlignment: string;
  readonly pitchAlignment: string;
  popup: FakePopup | null = null;
  private readonly element: HTMLElement;
  private at: LngLat = { lng: Number.NaN, lat: Number.NaN };
  private turn: number;
  private map: FakeMap | null = null;

  constructor(options: { element?: HTMLElement; anchor?: string; rotation?: number; rotationAlignment?: string; pitchAlignment?: string } = {}) {
    this.element = options.element ?? document.createElement('div');
    this.anchor = options.anchor ?? 'center';
    this.turn = options.rotation ?? 0;
    this.rotationAlignment = options.rotationAlignment ?? 'auto';
    this.pitchAlignment = options.pitchAlignment ?? 'auto';
    this.element.classList.add('mapboxgl-marker', `mapboxgl-marker-anchor-${this.anchor}`);
  }
  setLngLat(at: LngLatLike) { this.at = lngLat(at); return this; }
  getLngLat() { return this.at; }
  setRotation(turn: number) { this.turn = turn; return this; }
  getRotation() { return this.turn; }
  getElement() { return this.element; }
  setPopup(popup: FakePopup) {
    this.popup = popup;
    this.element.setAttribute('role', 'button');
    if (!this.element.hasAttribute('tabindex')) this.element.setAttribute('tabindex', '0');
    return this;
  }
  addTo(map: FakeMap) {
    this.remove();
    this.map = map;
    map.markers.push(this);
    // The real one names a marker without a name in English.
    if (!this.element.hasAttribute('aria-label')) this.element.setAttribute('aria-label', 'Map marker');
    map.container.appendChild(this.element);
    return this;
  }
  remove() {
    if (this.map) this.map.markers.splice(this.map.markers.indexOf(this), 1);
    this.map = null;
    this.element.remove();
    return this;
  }
}

export class FakePopup {
  readonly element = document.createElement('div');
  constructor(readonly options: Record<string, unknown> = {}) { this.element.className = 'mapboxgl-popup'; }
  setHTML(html: string) { this.element.innerHTML = html; return this; }
  addTo(map: FakeMap) { map.container.appendChild(this.element); return this; }
  remove() { this.element.remove(); return this; }
}

/** Its buttons, with the classes and the English names the real one gives them. */
class NavigationControl {
  constructor(readonly options: { showCompass?: boolean } = {}) {}
  onAdd(map: FakeMap) {
    const el = document.createElement('div');
    el.className = 'mapboxgl-ctrl mapboxgl-ctrl-group';
    for (const [name, label, step] of [['zoom-in', 'Zoom in', 1], ['zoom-out', 'Zoom out', -1]] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `mapboxgl-ctrl-${name}`;
      button.setAttribute('aria-label', label);
      const icon = document.createElement('span');
      icon.className = 'mapboxgl-ctrl-icon';
      icon.title = label;
      button.appendChild(icon);
      button.addEventListener('click', () => map.moveByHand({ zoom: map.getZoom() + step }));
      el.appendChild(button);
    }
    return el;
  }
}

/** The credit: folded, it is a button with its English name. */
class AttributionControl {
  constructor(readonly options: { compact?: boolean } = {}) {}
  onAdd() {
    const el = document.createElement('div');
    el.className = `mapboxgl-ctrl mapboxgl-ctrl-attrib${this.options.compact ? ' mapboxgl-compact' : ''}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mapboxgl-ctrl-attrib-button';
    button.setAttribute('aria-label', 'Toggle attribution');
    const icon = document.createElement('span');
    icon.className = 'mapboxgl-ctrl-icon';
    icon.title = 'Toggle attribution';
    button.appendChild(icon);
    el.appendChild(button);
    return el;
  }
}

/** What `import mapboxgl from 'mapbox-gl'` gets. */
export const mapboxModule = {
  default: {
    accessToken: '',
    supported: () => gl.supported,
    Map: FakeMap,
    Marker: FakeMarker,
    Popup: FakePopup,
    NavigationControl,
    AttributionControl,
  },
};

/** The box of the map: jsdom has no layout. */
export const mapSize = { width: 390, height: 600 };

/** Who hears that an element changed size: jsdom tells nobody. */
let observers: (() => void)[] = [];
class FakeResizeObserver {
  constructor(private readonly run: () => void) { observers.push(run); }
  observe() {}
  unobserve() {}
  disconnect() { observers = observers.filter((run) => run !== this.run); }
}
/** The page changed the size of something: the map's box, or what covers it. */
export const layoutChanged = (size: Partial<typeof mapSize> = {}) => act(async () => {
  Object.assign(mapSize, size);
  for (const run of [...observers]) run();
});

/** Before each test. Gives every element the size of the map. */
export function resetMapbox(): void {
  gl.supported = true;
  gl.constructorError = null;
  gl.maps = [];
  gl.holdMoves = false;
  gl.frozen = false;
  gl.imageLoads = [];
  Object.assign(mapSize, { width: 390, height: 600 });
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => mapSize.width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => mapSize.height);
}

/** The style that was asked for arrives. */
export const finishStyle = () => act(async () => theMap().finishStyle());
/** Something happens on the map. */
export const onMap = (type: string, event?: Record<string, unknown>) => act(async () => theMap().fire(type, event));
/** The images the map asked for arrive, or do not. */
export const finishImages = (error?: Error) => act(async () => { for (const { finish } of gl.imageLoads.splice(0)) finish(error); });

/** The points of a line on the map, as [lng, lat]; [] when nothing is drawn. */
export const lineOn = (source: string): number[][] => theMap().sources[source]?.data.geometry?.coordinates ?? [];
/** The markers of a class (`map-pickup`), in the order they were added. */
export const markersOf = (className: string) =>
  theMap().markers.filter((marker) => marker.getElement().classList.contains(className));
/** Where a marker is, as [lng, lat]. */
export const placeOf = (marker: FakeMarker): [number, number] => [marker.getLngLat().lng, marker.getLngLat().lat];
