// The privacy hooks in instrumentation-client.ts and instrumentation.ts rely on parts of the Sentry
// SDK that are not covered by sentryPrivacy.test.ts: the 'createDsc' and 'spanEnd' client hooks, a
// mutable DSC object, and the route name in spanToJSON(span).data.transaction. This test runs the
// installed SDK, so an upgrade that changes any of them fails here instead of leaking a share token.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  Client,
  createTransport,
  getDynamicSamplingContextFromSpan,
  getCurrentScope,
  setCurrentClient,
  spanToJSON,
  startInactiveSpan,
} from '@sentry/core';
import type { ClientOptions, Event } from '@sentry/core';
import { stripUrlSecrets } from '@tricigo/utils/sentryPrivacy';

const require = createRequire(import.meta.url);
// A made-up share token (24 hex digits), repeated so the secret scan does not take it for a real key.
const TOKEN = 'a1b2c3d4'.repeat(3);

function parse(v: string): number[] {
  return v.split('.').map((n) => Number.parseInt(n, 10));
}

function atLeast(v: string, min: string): boolean {
  const a = parse(v);
  const b = parse(min);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

class TestClient extends Client<ClientOptions> {
  constructor(options: ClientOptions) {
    super(options);
  }
  eventFromException(): PromiseLike<Event> {
    return Promise.resolve({});
  }
  eventFromMessage(): PromiseLike<Event> {
    return Promise.resolve({});
  }
}

function makeClient(): TestClient {
  const client = new TestClient({
    dsn: 'http://public@127.0.0.1:1/1',
    tracesSampleRate: 1,
    integrations: [],
    stackParser: () => [],
    transport: () => createTransport({ recordDroppedEvent: () => undefined }, () => Promise.resolve({})),
  });
  setCurrentClient(client);
  client.init();
  return client;
}

describe('@sentry/nextjs version', () => {
  it('has the fix for the tunnel route middleware bypass (>= 10.75.2) and stays on 10.x', () => {
    for (const app of ['web', 'admin']) {
      const pkg = require(
        require.resolve('@sentry/nextjs/package.json', { paths: [`${process.cwd()}/../${app}`] }),
      ) as { version: string };
      expect(atLeast(pkg.version, '10.75.2'), `${app}: ${pkg.version}`).toBe(true);
      expect(parse(pkg.version)[0]).toBe(10);
    }
  });
});

describe('SDK hooks the privacy filters depend on', () => {
  it("'createDsc' receives the DSC before it is used, and a change to its transaction sticks", () => {
    const client = makeClient();
    client.on('createDsc', (dsc) => {
      if (dsc.transaction) dsc.transaction = stripUrlSecrets(dsc.transaction);
    });
    const span = startInactiveSpan({
      name: `/track/share/${TOKEN}`,
      forceTransaction: true,
      attributes: { 'sentry.source': 'url' },
    });
    // A route source puts the name in the DSC; force it so the test does not depend on sampling rules.
    span.setAttribute('sentry.source', 'route');
    const dsc = getDynamicSamplingContextFromSpan(span);
    span.end();
    expect(JSON.stringify(dsc)).not.toContain(TOKEN);
    expect(dsc.transaction).toBe('/track/share/[token]');
    getCurrentScope().setClient(undefined);
  });

  it("'spanEnd' fires before the span is serialized, with the route name in data.transaction", () => {
    const client = makeClient();
    const seen: string[] = [];
    client.on('spanEnd', (span) => {
      const name = spanToJSON(span).data.transaction;
      if (typeof name !== 'string') return;
      seen.push(name);
      const clean = stripUrlSecrets(name);
      if (clean !== name) span.setAttribute('transaction', clean);
    });
    const span = startInactiveSpan({
      name: 'inp',
      attributes: { transaction: `/track/share/${TOKEN}` },
    });
    span.end();
    expect(seen).toEqual([`/track/share/${TOKEN}`]);
    expect(spanToJSON(span).data.transaction).toBe('/track/share/[token]');
    getCurrentScope().setClient(undefined);
  });
});
