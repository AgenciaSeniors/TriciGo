// ============================================================
// The share card of a code link, from the link to the picture, TG-16.
//
// WhatsApp opens tricigo.com/promo/<code>, reads the description and asks for
// the image at the address the page names. Next writes that address, with the
// code encoded once more than in the link, so a card could say the code in the
// text and not in the picture (cross-review pr1338-r3, CR-01).
//
// Next's router and its metadata resolver run here, with the real layouts and
// the real image routes, which draw the real PNG.
// ============================================================

import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
import * as giftLayout from '../app/gift/[code]/layout';
import * as giftOpenGraph from '../app/gift/[code]/opengraph-image';
import * as giftTwitter from '../app/gift/[code]/twitter-image';
import * as promoLayout from '../app/promo/[code]/layout';
import * as promoOpenGraph from '../app/promo/[code]/opengraph-image';
import * as promoTwitter from '../app/promo/[code]/twitter-image';
import * as referLayout from '../app/refer/[code]/layout';
import * as referOpenGraph from '../app/refer/[code]/opengraph-image';
import * as referTwitter from '../app/refer/[code]/twitter-image';
import { siteMetadata } from '../lib/siteMetadata';

// Drawing is the slow part: half a second, and up to seven on a loaded CI runner, where the ten
// pictures of a test passed its minute. Several links ask for the same card: every route still runs
// for every link, and the ones that ask for the same drawing share its PNG.
vi.mock('next/og', async (importOriginal) => {
  const { ImageResponse } = await importOriginal<typeof import('next/og')>();
  const drawn = new Map<string, Response>();
  return {
    ImageResponse: class {
      constructor(...[card, options]: ConstructorParameters<typeof ImageResponse>) {
        const fonts = options?.fonts?.map(({ name, weight, style, data }) => [name, weight, style, data.byteLength]);
        const asked = JSON.stringify([card, { ...options, fonts }]);
        if (!drawn.has(asked)) drawn.set(asked, new ImageResponse(card, options));
        return drawn.get(asked)!.clone();
      }
    },
  };
});

const require = createRequire(import.meta.url);
// Next's server code imports it, and outside the server build it throws.
const serverOnly = require.resolve('server-only');
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as unknown as NodeJS.Module;

// The server loads this first: it makes AsyncLocalStorage global.
require('next/dist/server/node-environment-baseline.js');
const { resolveMetadata } = require('next/dist/lib/metadata/resolve-metadata.js');
const { fillMetadataSegment } = require('next/dist/lib/metadata/get-metadata-route.js');
const { workUnitAsyncStorage } = require('next/dist/server/app-render/work-unit-async-storage.external.js');
const { getDynamicParam } = require('next/dist/shared/lib/router/utils/get-dynamic-param.js');
const { getRouteMatcher } = require('next/dist/shared/lib/router/utils/route-matcher.js');
const { getRouteRegex } = require('next/dist/shared/lib/router/utils/route-regex.js');

type ImageRoute = typeof promoOpenGraph;
type Kind = 'promo' | 'refer' | 'gift';
const ROUTES = {
  promo: { layout: promoLayout, 'opengraph-image': promoOpenGraph, 'twitter-image': promoTwitter },
  refer: { layout: referLayout, 'opengraph-image': referOpenGraph, 'twitter-image': referTwitter },
  gift: { layout: giftLayout, 'opengraph-image': giftOpenGraph, 'twitter-image': giftTwitter },
};
type ImageName = 'opengraph-image' | 'twitter-image';

/** The params that the router gives the route for that path. */
function match(route: string, path: string): { code: string } {
  const params = getRouteMatcher(getRouteRegex(route))(path);
  expect(params, `${path} is of ${route}`).not.toBe(false);
  return params;
}

/** What next-metadata-image-loader makes of an image file of the folder. */
const imageOf = (kind: Kind, name: ImageName) => async (props: { params: Promise<object> }) => {
  const { alt, contentType, size } = ROUTES[kind][name] as ImageRoute;
  return [{ alt, type: contentType, ...size, url: `${fillMetadataSegment(`/${kind}/[code]`, await props.params, name)}?hash` }];
};

/** The page of the link, as Next resolves its metadata. */
async function open(kind: Kind, link: string) {
  const route = `/${kind}/[code]`;
  const path = `/${kind}/${link}`;
  const params = match(route, path);
  // The tree that next-app-loader builds: the image files of a folder go with its page, not with its layout.
  const page = ['__PAGE__', {}, {
    page: [async () => ({}), 'page.tsx'],
    metadata: { openGraph: [imageOf(kind, 'opengraph-image')], twitter: [imageOf(kind, 'twitter-image')] },
  }];
  const code = [['code', 'code', 'd'], { children: page }, { layout: [async () => ROUTES[kind].layout, 'layout.tsx'] }];
  const root = ['', { children: [kind, { children: code }, {}] }, { layout: [async () => ({ metadata: siteMetadata }), 'layout.tsx'] }];
  const ofSegment = (segment: string | string[]) =>
    Array.isArray(segment) ? { param: segment[0], value: getDynamicParam(params, segment[0], 'd', route, null).value } : null;
  return workUnitAsyncStorage.run({ type: 'request' }, () =>
    resolveMetadata(root, Promise.resolve(path), Promise.resolve({}), undefined, ofSegment, { route }, {
      trailingSlash: false,
      isStaticMetadataRouteFile: false,
    }));
}

/** The PNG at the address, drawn by that image route. */
async function draw(kind: Kind, name: ImageName, address: URL | string): Promise<string> {
  const { pathname } = new URL(address);
  const response = await ROUTES[kind][name].default({ params: Promise.resolve(match(`/${kind}/[code]/${name}`, pathname)) });
  expect(response.headers.get('content-type')).toBe('image/png');
  return Buffer.from(await response.arrayBuffer()).toString('base64');
}

async function card(kind: Kind, link: string) {
  const { description, openGraph, twitter } = await open(kind, link);
  expect([openGraph.description, twitter.description]).toEqual([description, description]);
  expect([openGraph.images.length, twitter.images.length]).toEqual([1, 1]);
  return {
    description: description as string,
    pictures: [
      await draw(kind, 'opengraph-image', openGraph.images[0].url),
      await draw(kind, 'twitter-image', twitter.images[0].url),
    ],
  };
}

// More links in codeLinkShare.test.ts, without the pictures.
it.each([
  ['promo', 'VERANO-20', 'VERANO%2D20', 'VERANO%252D20'],
  ['refer', 'BOLSAS-VEDADO', 'BOLSAS%2DVEDADO', 'BOLSAS%252DVEDADO'],
] as const)('the card of /%s/%s has the code in the description and in both pictures, or in none', async (kind, code, encoded, encodedTwice) => {
  const withCode = await card(kind, code);
  expect(withCode.description).toContain(code);
  expect(withCode.pictures[1]).toBe(withCode.pictures[0]);
  for (const link of [`%20${code}%20`, encoded]) expect(await card(kind, link), link).toEqual(withCode);

  const without = await card(kind, 'evil.example');
  expect(without.description).not.toMatch(/evil/i);
  expect(without.pictures[1]).toBe(without.pictures[0]);
  expect(without.pictures[0]).not.toBe(withCode.pictures[0]);
  expect(await card(kind, encodedTwice), encodedTwice).toEqual(without);
}, 60_000);

// The description of a gift never has the code: it is of the person who gets it.
it('the pictures of /gift/ZX9021 have the code, with spaces around it too', async () => {
  const withCode = await card('gift', 'ZX9021');
  expect(await card('gift', '%20ZX9021%20')).toEqual(withCode);

  const without = await card('gift', '%2520ZX9021%2520');
  expect(without.description).toBe(withCode.description);
  expect(without.pictures[1]).toBe(without.pictures[0]);
  expect(without.pictures[0]).not.toBe(withCode.pictures[0]);
}, 60_000);
