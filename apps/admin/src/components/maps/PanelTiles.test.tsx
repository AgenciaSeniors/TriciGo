import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { act } from 'react';
import L from 'leaflet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import PartnerPlacePicker from '@/components/PartnerPlacePicker';
import { ThemeProvider, useTheme } from '@/components/layout/ThemeProvider';

// The real Leaflet, in a box with a size: jsdom gives every element 0 × 0 and
// Leaflet asks for no tile there. The tiles are the <img> it creates.
const TOKEN = 'pk.panel-test';
const onChange = vi.fn();
let map!: L.Map;
L.Map.addInitHook(function (this: L.Map) { map = this; });

function Toggle() {
  const { toggle } = useTheme();
  return <button type="button" onClick={toggle}>theme</button>;
}
function Picker() {
  return (
    <ThemeProvider>
      <Toggle />
      <PartnerPlacePicker latitude={23.1136} longitude={-82.3666} radiusM={80} onChange={onChange} />
    </ThemeProvider>
  );
}
const tiles = () => [...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')];
const settle = (outcome: (index: number) => 'load' | 'error') =>
  act(async () => { tiles().forEach((tile, index) => tile.dispatchEvent(new Event(outcome(index)))); });
const clickAt = (element: Element) => act(async () => {
  for (const type of ['mousedown', 'mouseup', 'click']) {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 200, clientY: 100 }));
  }
});

function expectOpenStreetMap() {
  expect(tiles().length).toBeGreaterThan(0);
  for (const tile of tiles()) {
    expect(tile.src).toMatch(/^https:\/\/[abc]\.tile\.openstreetmap\.org\/16\/\d+\/\d+\.png$/);
    expect(tile.style.width).toBe('256px');
  }
  const credits = [...document.querySelectorAll<HTMLAnchorElement>('.leaflet-control-attribution a')].map((a) => a.href);
  expect(credits).toEqual(['https://www.openstreetmap.org/copyright']);
  expect(document.querySelector('.panel-map-logo')).toBeNull();
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', TOKEN);
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_PANEL_STYLE_LIGHT', '');
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_PANEL_STYLE_DARK', '');
  localStorage.setItem('admin-theme', 'light');
  onChange.mockClear();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(960);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); localStorage.removeItem('admin-theme'); });

describe('the ground of the maps of the panel', () => {
  it('asks Mapbox for the light style in tiles of 512 px, one zoom below', async () => {
    await renderScreen(Picker);
    expect(tiles().length).toBeGreaterThan(0);
    for (const tile of tiles()) {
      expect(tile.src).toMatch(new RegExp(`^https://api\\.mapbox\\.com/styles/v1/mapbox/light-v11/tiles/512/15/\\d+/\\d+(@2x)?\\?access_token=${TOKEN.replace('.', '\\.')}$`));
      expect(tile.style.width).toBe('512px');
    }
  });

  it('changes to the dark style when the panel turns dark with the map open', async () => {
    await renderScreen(Picker);
    await press(getButton('theme'));
    expect(tiles().length).toBeGreaterThan(0);
    for (const tile of tiles()) expect(tile.src).toContain('/mapbox/dark-v11/');
  });

  it("draws the brand's own styles once their names are set", async () => {
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_PANEL_STYLE_LIGHT', ' mapbox://styles/tricigo/cm-claro01 ');
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_PANEL_STYLE_DARK', 'tricigo/cm-oscuro01');
    await renderScreen(Picker);
    expect(tiles().length).toBeGreaterThan(0);
    for (const tile of tiles()) expect(tile.src).toContain('/styles/v1/tricigo/cm-claro01/tiles/512/');
    await press(getButton('theme'));
    expect(tiles().length).toBeGreaterThan(0);
    for (const tile of tiles()) expect(tile.src).toContain('/styles/v1/tricigo/cm-oscuro01/tiles/512/');
  });

  it.each(['cm-claro01', 'https://studio.mapbox.com/styles/tricigo/cm-claro01/edit', 'tricigo/cm?x=1'])(
    "a style written wrong (%s) leaves Mapbox's own",
    async (name) => {
      vi.stubEnv('NEXT_PUBLIC_MAPBOX_PANEL_STYLE_LIGHT', name);
      await renderScreen(Picker);
      expect(tiles().length).toBeGreaterThan(0);
      for (const tile of tiles()) expect(tile.src).toContain('/styles/v1/mapbox/light-v11/tiles/');
    },
  );

  it('shows the Mapbox logo and the credits of Mapbox and OpenStreetMap', async () => {
    await renderScreen(Picker);
    const credits = [...document.querySelectorAll<HTMLAnchorElement>('.leaflet-control-attribution a')].map((a) => a.href);
    expect(credits).toEqual(expect.arrayContaining([
      'https://www.mapbox.com/about/maps/', 'https://www.openstreetmap.org/copyright', 'https://apps.mapbox.com/feedback/',
    ]));
    expect(document.querySelector('.leaflet-control-attribution')?.textContent).not.toContain('Leaflet');
    expect(document.querySelector('.leaflet-bottom.leaflet-left a')?.getAttribute('aria-label')).toBe(tr('admin:panel_map.logo'));
  });

  it('without a token draws OpenStreetMap with its credit, as before Mapbox', async () => {
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', '  ');
    await renderScreen(Picker);
    expectOpenStreetMap();
    await press(getButton('theme'));
    expectOpenStreetMap();
    await clickAt(document.querySelector('.leaflet-container')!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('draws OpenStreetMap when Mapbox gives no tile at all: a token it rejects, a style that is not there', async () => {
    await renderScreen(Picker);
    await settle(() => 'error');
    expectOpenStreetMap();
    expect(screenText()).not.toContain(tr('admin:panel_map.incomplete'));
    await settle(() => 'load');
    expect(screenText()).not.toContain(tr('admin:panel_map.incomplete'));
  });

  it('without signal says so, and the button starts again with Mapbox', async () => {
    await renderScreen(Picker);
    await settle(() => 'error');
    await settle(() => 'error');
    expect(screenText()).toContain(tr('admin:panel_map.incomplete'));
    await press(getButton(tr('admin:records.retry')));
    expect(tiles().length).toBeGreaterThan(0);
    for (const tile of tiles()) expect(tile.src).toContain('https://api.mapbox.com/');
    await settle(() => 'load');
    expect(screenText()).not.toContain(tr('admin:panel_map.incomplete'));
  });

  it('a Mapbox that stops answering with the map open gives way when it is asked again', async () => {
    await renderScreen(Picker);
    await settle((index) => (index === 0 ? 'error' : 'load'));
    expect(screenText()).toContain(tr('admin:panel_map.incomplete'));
    await press(getButton(tr('admin:records.retry')));
    await settle(() => 'error');
    expectOpenStreetMap();
  });

  it('says when part of the ground did not load, and asks again', async () => {
    await renderScreen(Picker);
    await settle(() => 'load');
    expect(screenText()).not.toContain(tr('admin:panel_map.incomplete'));
    await press(getButton('theme'));
    await settle((index) => (index === 0 ? 'error' : 'load'));
    expect(screenText()).toContain(tr('admin:panel_map.incomplete'));

    const before = tiles();
    await press(getButton(tr('admin:records.retry')));
    expect(tiles().some((tile) => !before.includes(tile))).toBe(true);
    await settle(() => 'load');
    expect(screenText()).not.toContain(tr('admin:panel_map.incomplete'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('the notice stays while a tile that failed is on screen, wherever the map is moved', async () => {
    await renderScreen(Picker);
    const pan = (x: number) => act(async () => { map.panBy([x, 0], { animate: false }); });
    const answered = new Set<HTMLImageElement>();
    const answer = (outcome: (tile: HTMLImageElement) => 'load' | 'error') => act(async () => {
      for (const tile of tiles()) if (!answered.has(tile)) { answered.add(tile); tile.dispatchEvent(new Event(outcome(tile))); }
    });
    const incomplete = () => screenText().includes(tr('admin:panel_map.incomplete'));
    const left = () => Math.min(...tiles().map((tile) => L.DomUtil.getPosition(tile).x));

    // The tiles of the first column fail.
    const column = left();
    await answer((tile) => (L.DomUtil.getPosition(tile).x === column ? 'error' : 'load'));
    expect(incomplete()).toBe(true);
    const missing = tiles().filter((tile) => L.DomUtil.getPosition(tile).x === column);
    // Moved, with the new ones well loaded, and some of that column still on screen.
    await pan(-40);
    await answer(() => 'load');
    expect(missing.some((tile) => tile.isConnected)).toBe(true);
    expect(incomplete()).toBe(true);
    // Out of the screen, though Leaflet keeps it at hand: nothing is missing here.
    await pan(560);
    await answer(() => 'load');
    expect(missing.some((tile) => tile.isConnected)).toBe(true);
    expect(incomplete()).toBe(false);
    // And back over it, without a new tile to wait for.
    await pan(-560);
    expect(incomplete()).toBe(true);
    await press(getButton(tr('admin:records.retry')));
    await settle(() => 'load');
    expect(incomplete()).toBe(false);
  });

  it('a click on the logo or on the notice does not move the pin of the picker', async () => {
    await renderScreen(Picker);
    await settle((index) => (index === 0 ? 'error' : 'load'));
    const logo = document.querySelector('.panel-map-logo')!;
    logo.addEventListener('click', (event) => event.preventDefault());
    await clickAt(logo);
    await clickAt(document.querySelector('.panel-map-notice')!);
    expect(onChange).not.toHaveBeenCalled();
    await clickAt(document.querySelector('.leaflet-container')!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

// TG-33: the form of a new business opened on La Habana, with a pin already there.
describe('a business without a point yet', () => {
  // Codex on #2244: a fixed zoom cut both ends of the island in a narrow form. 256 is the height of the box.
  it.each([320, 390, 960])('opens on all of Cuba without a pin in %i px, and the first tap says where it is', async (width) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(256);
    await renderScreen(() => (
      <ThemeProvider><PartnerPlacePicker latitude={null} longitude={null} radiusM={80} onChange={onChange} /></ThemeProvider>
    ));
    expect(map.getSize()).toMatchObject({ x: width, y: 256 });
    for (const [place, at] of [
      ['Cabo de San Antonio', [21.87, -84.95]], ['Punta de Maisí', [20.24, -74.13]],
      ['Cayo Cruz del Padre', [23.28, -80.9]], ['Cabo Cruz', [19.83, -77.73]],
    ] as [string, [number, number]][]) expect(map.getBounds().contains(at), place).toBe(true);
    // And as close as that allows, not the whole world.
    expect(map.getZoom()).toBe(width === 960 ? 6 : 5);
    expect(document.querySelectorAll('path.leaflet-interactive')).toHaveLength(0);
    await clickAt(document.querySelector('.leaflet-container')!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('guards', () => {
  const src = resolve(import.meta.dirname, '../..');
  // Windows lists `components\\maps`; the names below are written with `/`.
  const all = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((name) => name.split(sep).join('/'));
  const files = all.filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));

  it('no two modules have names that differ only in the case', () => {
    // Windows and macOS open the same file for both: the build breaks there and
    // stays green in CI.
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const name of all.filter((file) => /\.tsx?$/.test(file))) {
      const key = name.replace(/\.tsx?$/, '').toLowerCase();
      const other = seen.get(key);
      if (other) clashes.push(`${other} / ${name}`);
      seen.set(key, name);
    }
    expect(clashes).toEqual([]);
  });

  it('no map of the panel brings its own tiles', () => {
    const own = files.filter((name) => /\bTileLayer\b|tile\.openstreetmap|tiles\/(256|512)/.test(readFileSync(join(src, name), 'utf8')));
    expect(own.sort()).toEqual(['components/maps/PanelTiles.tsx', 'components/maps/panelTileConfig.ts']);
  });

  it('every page with a map draws the common ground', () => {
    const maps = files.filter((name) => /<\/MapContainer>/.test(readFileSync(join(src, name), 'utf8')));
    expect(maps.length).toBeGreaterThan(0);
    for (const name of maps) expect(readFileSync(join(src, name), 'utf8'), name).toMatch(/<PanelTiles(Dynamic)? \/>/);
  });

  it('the deploy of the panel passes the token and the two styles to the build', () => {
    const deploy = readFileSync(join(src, '../../../.github/workflows/deploy-admin.yml'), 'utf8');
    expect(deploy).toContain('NEXT_PUBLIC_MAPBOX_TOKEN: ${{ secrets.NEXT_PUBLIC_MAPBOX_TOKEN }}');
    for (const name of ['NEXT_PUBLIC_MAPBOX_PANEL_STYLE_LIGHT', 'NEXT_PUBLIC_MAPBOX_PANEL_STYLE_DARK']) {
      expect(deploy).toContain(`${name}: \${{ vars.${name} }}`);
    }
  });
});
