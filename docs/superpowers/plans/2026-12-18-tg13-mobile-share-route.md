# TG-13 · Shared ride link on the rider app

1. Separate the current public link from the older mobile handler. Check
   the generated path, the root navigator and the registration of the
   mobile route. Leave the web tracking page and TG-246 alone.
2. Mount the mobile handler in isolation with fake HTTP responses and a
   router spy. Check loading, missing and empty results, the destination
   on success, going home, a replacement link and unmount during a read.
3. Reproduce transport errors separately from an empty successful read.
   Verify controls against disposable mutations. Record the difference
   between a simulated route and an actual OS link opening.

## Boundaries

The current sharing action in `apps/client/app/profile/safety.tsx` builds a
public `/track/share` URL. This check exercises only the older Expo screen
`apps/client/app/ride/share/[token].tsx`, registered by the ride stack.
The root layout exempts referral and promotion routes from the login
redirect. The mobile ride share route is outside those exemptions.

No account was signed in for this isolated screen test. The fake HTTP
handler can supply a synthetic row to exercise navigation. This does not
establish access to real data or test what opens on a signed-out phone.
The test does not open a URL, mount the root navigator or exercise the
web page. The mobile route requires dispatch review before a code change.

## Automated results

Rider 1.8.1, base `fa0d993e`, 2026-12-18 20:24 UTC. Two local runs with
the probes below each produced five passes and two failures.

| Scenario | Observation |
|---|---|
| No parameter | Home replaces the current route. No request is made. |
| Empty lookup | Loading gives way to the missing ride state. No detail read follows. |
| Successful lookup | The detail replaces the current route once. |
| Older result after a link change | The newer missing state survives. |
| Older result after unmount | The old handler requests no navigation. |
| TG-260, HTTP 503 | A temporary outage is reported as an invalid or expired link. |
| TG-261, same screen reused | The previous failure remains visible during the new read. |

The first five controls detected all four disposable changes to the
handler. Sending Home back, dropping the empty result, pushing the detail
and ignoring cleanup produced six failing assertions across the copies.

![Selected Vitest diagnostics](2026-12-18-tg13-mobile-share-route.png)

## Reproduction

Append both probes to a temporary copy of
`apps/client/src/screens/__tests__/sharedRideLink.screen.test.tsx`.
Run `pnpm --filter @tricigo/client exec vitest run --project screens sharedRideLink --maxWorkers=1`.

```tsx
it('keeps a server outage distinct from an invalid link', async () => {
  backend.onPath('/rest/v1/rides', () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(Host);
  await flush();
  expect(queryAllByText(tr('deeplink.ride_not_found_desc', { ns: 'rider' }))).toHaveLength(0);
});

it('replaces a missing result with loading while checking another link', async () => {
  const settle = holdFirstRead();
  setSearchParams({ token: 'example-b' });
  await renderScreen(Host);
  await flush();
  expect(getByText(missing())).toBeTruthy();
  setSearchParams({ token: 'example-a' });
  await act(async () => { refresh(); });
  await flush();
  try {
    expect(getByText(loading())).toBeTruthy();
    expect(queryAllByText(missing())).toHaveLength(0);
  } finally {
    await settle([]);
  }
});
```

## Device follow-up

Confirm whether the product still supports the older mobile route.
Check the installed app's handling of a test link on Android and iOS
with the app cold and already open. For TG-261 check whether the same
screen instance is reused. If supported, distinguish a temporary failure
from an absent ride and clear the previous error when loading a new link.
A public link opened in the browser is a separate check.
