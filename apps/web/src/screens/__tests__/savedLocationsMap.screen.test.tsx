// ============================================================
// The popup of a saved place shows its name and address as text (TG-125).
//
// The address can come from a reverse geocode, with the name of a place from
// OSM, Overture or Foursquare. The popup is HTML built by hand, on the origin
// where the web keeps the session.
// ============================================================

import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

const drawn = vi.hoisted(() => ({ popups: [] as string[], markers: [] as string[] }));

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    private canvas = document.createElement('canvas');
    getCanvas() { return this.canvas; }
    addControl() {}
    on() {}
    off() {}
    remove() {}
    flyTo() {}
    fitBounds() {}
  }
  class Popup {
    setHTML(html: string) { drawn.popups.push(html); return this; }
    addTo() { return this; }
    remove() {}
  }
  class Marker {
    constructor({ element }: { element: HTMLElement }) { drawn.markers.push(element.innerHTML); }
    setLngLat() { return this; }
    setPopup() { return this; }
    addTo() { return this; }
    remove() {}
  }
  class NavigationControl {}
  class LngLatBounds { extend() { return this; } }
  return { default: { supported: () => true, accessToken: '', Map: FakeMap, Popup, Marker, NavigationControl, LngLatBounds } };
});

import SavedLocationsMap from '@/app/profile/saved-locations/SavedLocationsMap';

beforeEach(() => {
  drawn.popups.length = 0;
  drawn.markers.length = 0;
});

it('a name or an address with HTML shows as text', async () => {
  const label = '<b>Casa</b>';
  const address = 'Bar <img src=x onerror="alert(1)"> & Grill, Vedado';
  const Page = () => <SavedLocationsMap locations={[{ label, address, latitude: 23.13, longitude: -82.38 }]} />;
  await renderScreen(Page);

  expect(drawn.popups.length).toBeGreaterThan(0);
  const box = document.createElement('div');
  box.innerHTML = drawn.popups[0]!;
  expect(box.querySelector('img, b')).toBeNull();
  expect(box.textContent).toBe(label + address);
  expect(drawn.markers[0]).toContain('&lt;</div>');
});
