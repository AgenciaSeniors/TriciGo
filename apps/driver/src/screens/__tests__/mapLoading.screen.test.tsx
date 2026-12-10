// ============================================================
// While the trip map's style loads, the map says so (TG-108).
//
// Accepting a trip mounts a new map, which loads its style again: on a slow line about 28 s of
// an almost blank grey grid with a giant "LA HABANA" cut at the edges, with no "Aceptado" and no
// sign of loading. RideMapView now puts this chip over the grid until the style is in.
// (The native MapView does not run in jsdom; the wiring needs a try on a phone.)
// ============================================================
import { describe, expect, it } from 'vitest';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { MapLoadingOverlay } from '@/components/MapLoadingOverlay';

describe('the map loading chip', () => {
  it('on an accepted trip, says the trip was accepted and that the map is loading', async () => {
    await renderScreen(MapLoadingOverlay, { rideStatus: 'accepted' });
    expect(screenText()).toContain('Viaje aceptado · cargando el mapa');
    expect(document.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it('elsewhere, says the map is loading', async () => {
    await renderScreen(MapLoadingOverlay, { rideStatus: null });
    expect(screenText()).toContain('Cargando el mapa…');
  });
});
