// TG-8 sweep: on the web (Expo-web) the rider's map draws the Mapbox logo and the "i"
// top-left. The booking screen's address card covers that corner: RideMapView passes the
// measured top cover to WebMapView, which moves the corner under it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { createElement } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';

const seen = vi.hoisted(() => ({ topCover: [] as unknown[] }));
vi.mock('@/lib/mapbox', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getMapboxGL: () => null,
  ensureMapboxToken: () => undefined,
}));
vi.mock('@/components/WebMapView', () => ({
  WebMapView: (props: { topCover?: number }) => { seen.topCover.push(props.topCover); return createElement('div', { 'data-testid': 'web-map' }); },
}));

import { RideMapView } from '@/components/RideMapView';

const os = Platform.OS;
afterEach(() => { (Platform as { OS: string }).OS = os; seen.topCover.length = 0; });

describe('the rider map on the web', () => {
  it('moves the logo corner under the measured top cover', async () => {
    (Platform as { OS: string }).OS = 'web';
    await renderScreen(() => <RideMapView fullscreen ornamentsBottom={{ mapHeight: 640, top: 120, bottom: 300 }} />);
    expect(seen.topCover.at(-1)).toBe(120);
  });

  it('with only a bottom cover, the corner stays at the top edge', async () => {
    (Platform as { OS: string }).OS = 'web';
    await renderScreen(() => <RideMapView height={180} bottomOverlay={90} />);
    expect(seen.topCover.at(-1)).toBe(0);
  });
});
