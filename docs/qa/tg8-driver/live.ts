// The live map of the review sheet: the driver's map as the app draws it (webMap.ts, mapLayers.ts,
// mapCamera.ts and mapBrand.ts) on Mapbox's own streets. Built into index.html by build.mjs.

import { mapStyleFor, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import type { NearbyVehicle } from '@tricigo/types';
import { PAGE_MAP_PADDING, boundsStop, followStop } from '../../../apps/driver/src/components/map/mapCamera';
import { headingAlong, measureRoute, pointAlong } from '../../../apps/driver/src/components/map/routeGeometry';
import { drawDriverMap, webCamera, type DriverPicture } from '../../../apps/driver/src/components/map/webMap';
import dropoff from '../../../apps/driver/assets/markers/map-dropoff@3x.png';
import auto from '../../../apps/driver/assets/vehicles/markers/auto_clasico@3x.png';
import confort from '../../../apps/driver/assets/vehicles/markers/confort@3x.png';
import moto from '../../../apps/driver/assets/vehicles/markers/moto@3x.png';
import triciclo from '../../../apps/driver/assets/vehicles/markers/triciclo@3x.png';

declare const mapboxgl: any;
declare const MAPBOX_TOKEN: string;

const IMAGES = { 'map-dropoff': dropoff, 'marker-auto': auto, 'marker-confort': confort, 'marker-moto': moto, 'marker-triciclo': triciclo };
const line = (pairs: string): GeoPoint[] => pairs.split(' ').map((pair) => {
  const [longitude, latitude] = pair.split(',').map(Number);
  return { longitude: longitude!, latitude: latitude! };
});
// Corners of real streets: Neptuno and San Nicolás to the pickup, then Ánimas, Industria and Trocadero.
const APPROACH = line('-82.36664,23.137646 -82.36625,23.13767 -82.36553,23.13771 -82.36493,23.13776 -82.36419,23.13783 -82.36422,23.13851 -82.36423,23.13875 -82.36429,23.13942 -82.3644,23.14011 -82.36388,23.140169');
const RIDE = line('-82.36388,23.140169 -82.3636,23.1402 -82.36304,23.14013 -82.36222,23.14003 -82.36147,23.13994 -82.36113,23.1399 -82.36066,23.13984 -82.36059,23.14033 -82.36053,23.14089 -82.360266,23.140866');
const HOME = { longitude: -82.364685, latitude: 23.139385 };
const near = (id: string, longitude: number, latitude: number, heading: number, vehicle_type: string) =>
  ({ driver_profile_id: id, longitude, latitude, heading, vehicle_type, custom_per_km_rate_cup: null }) as NearbyVehicle;
const NEARBY = [
  near('1', -82.36735, 23.1383, 274, 'triciclo'), near('2', -82.36625, 23.1369, 276, 'auto'), near('3', -82.36354, 23.1391, 3, 'moto'),
  near('4', -82.36554, 23.1415, 95, 'confort'), near('5', -82.3676, 23.1398, 275, 'triciclo'), near('6', -82.36535, 23.1364, 265, 'moto'),
];
const zone = (id: string, lng: number, lat: number, intensity: number) => ({ id, lat, lng, intensity, live_rides_count: 0, historical_rides_count: 5 });
const DEMAND = [zone('a', -82.36659, 23.1406, 0.9), zone('b', -82.36356, 23.1395, 0.55), zone('c', -82.3669, 23.1369, 0.3)];

type Scene = 'home' | 'pickup' | 'navigate' | 'detail';
const STATUS = { home: null, pickup: 'driver_en_route', navigate: 'in_progress', detail: null } as const;
const METRES_PER_SECOND = 11;

const state = { scene: 'navigate' as Scene, theme: 'light' as MapThemeName, moving: !matchMedia('(prefers-reduced-motion: reduce)').matches, alongM: 0 };
const box = document.querySelector<HTMLElement>('#live-map')!;
const note = document.querySelector<HTMLElement>('#live-note')!;
let map: any = null;
let drawable = false; // the style and the pictures are in

const routes = { pickup: measureRoute(APPROACH, 'approach')!, navigate: measureRoute(RIDE, 'navigation')!, detail: measureRoute(RIDE, 'detail')! };
const lerpAngle = (from: number, to: number, share: number) => from + ((((to - from) % 360) + 540) % 360 - 180) * share;
let heading = 90;

function picture(): DriverPicture {
  const { scene, theme, alongM } = state;
  const trip = scene === 'home' ? null : routes[scene];
  const driving = scene === 'pickup' || scene === 'navigate';
  if (driving) heading = lerpAngle(heading, headingAlong(trip!, alongM), 0.2);
  return {
    theme,
    route: trip,
    drivenM: driving ? alongM : 0,
    pickup: scene === 'home' ? null : RIDE[0]!,
    dropoff: scene === 'navigate' || scene === 'detail' ? RIDE.at(-1)! : null,
    vehicle: scene === 'home' ? { coordinate: HOME, heading: 95 } : driving ? { coordinate: pointAlong(trip!, alongM), heading } : null,
    vehicleType: 'triciclo',
    nearby: scene === 'home' ? NEARBY : [],
    demand: scene === 'home' ? DEMAND : [],
  };
}

function look(next: DriverPicture) {
  const { scene } = state;
  if (scene === 'detail') {
    const { ne, sw } = boundsStop(RIDE, PAGE_MAP_PADDING)!.bounds!;
    const { paddingTop: top, paddingRight: right, paddingBottom: bottom, paddingLeft: left } = PAGE_MAP_PADDING;
    map.fitBounds([sw, ne], { padding: { top, right, bottom, left }, bearing: 0, pitch: 0, duration: 0 });
  } else if (scene === 'home') {
    map.jumpTo({ center: [HOME.longitude, HOME.latitude], zoom: 15, bearing: 0, pitch: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
  } else {
    const stop = followStop({
      status: STATUS[scene], vehicle: next.vehicle as never, glideMs: 0, changing: false, height: box.clientHeight,
      padding: { paddingTop: 24, paddingRight: 24, paddingBottom: 24, paddingLeft: 24 },
    });
    map.jumpTo(webCamera(stop));
  }
}

function draw(withCamera: boolean) {
  if (!drawable) return;
  const next = picture();
  drawDriverMap(map, next);
  if (withCamera) look(next);
}

async function loadImages() {
  await Promise.all(Object.entries(IMAGES).map(([name, url]) => new Promise<void>((resolve) => {
    const image = new Image();
    image.onload = () => { if (!map.hasImage(name)) map.addImage(name, image, { pixelRatio: 3 }); resolve(); };
    image.src = url;
  })));
}

function start() {
  drawable = false;
  map?.remove();
  box.dataset.scene = state.scene;
  mapboxgl.accessToken = MAPBOX_TOKEN;
  map = new mapboxgl.Map({ container: box, style: mapStyleFor(state.theme), center: [HOME.longitude, HOME.latitude], zoom: 15, language: 'es', projection: 'mercator', fadeDuration: 0 });
  const mine = map;
  map.on('style.load', async () => {
    note.textContent = '';
    await loadImages();
    if (mine !== map) return;
    drawable = true;
    draw(true);
  });
  setTimeout(() => { if (mine === map && !drawable) note.textContent = 'Mapbox no respondió. Las comparaciones de abajo se ven sin internet.'; }, 8000);
}

let last = 0;
function frame(now: number) {
  const passed = Math.min(0.1, (now - last) / 1000);
  last = now;
  const driving = state.scene === 'pickup' || state.scene === 'navigate';
  if (driving && state.moving) {
    const { totalM } = routes[state.scene as 'pickup' | 'navigate'];
    state.alongM = state.alongM + METRES_PER_SECOND * passed;
    if (state.alongM > totalM) state.alongM = 0;
    draw(true);
  }
  requestAnimationFrame(frame);
}

function press(group: string, value: string) {
  document.querySelectorAll<HTMLButtonElement>(`[data-${group}]`).forEach((button) => button.setAttribute('aria-pressed', String(button.dataset[group] === value)));
}

document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('#live button');
  if (!button) return;
  const { scene, theme, toggle } = button.dataset;
  if (scene) { Object.assign(state, { scene, alongM: 0 }); press('scene', scene); start(); }
  if (theme) { state.theme = theme as MapThemeName; press('theme', theme); start(); }
  if (toggle === 'sun') { const on = box.classList.toggle('sun'); button.setAttribute('aria-pressed', String(on)); }
  if (toggle === 'move') { state.moving = !state.moving; button.textContent = state.moving ? 'Detener' : 'Manejar'; }
});

if (typeof mapboxgl === 'undefined') note.textContent = 'Este mapa necesita internet. Las comparaciones de abajo se ven sin él.';
else {
  document.querySelector<HTMLElement>('[data-toggle="move"]')!.textContent = state.moving ? 'Detener' : 'Manejar';
  start();
  requestAnimationFrame(frame);
}
