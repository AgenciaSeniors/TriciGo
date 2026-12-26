// The review sheet of docs/qa/tg8-driver draws the driver's map with the app's own code. Nothing else
// builds it: when a function it uses changed its name, nobody found out until someone opened it.
import { expect, it } from 'vitest';

const SHEET = new URL('../../../../../../docs/qa/tg8-driver/build.mjs', import.meta.url).href;

it('the review sheet still builds with the map of the app', { timeout: 60_000 }, async () => {
  const { liveMap } = (await import(/* @vite-ignore */ SHEET)) as { liveMap: () => Promise<string> };
  expect(await liveMap()).toContain('mapbox://styles/');
});
