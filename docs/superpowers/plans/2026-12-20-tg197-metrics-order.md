# TG-197 · Keep Moto Deportiva totals with their selected request

[Panel handoff](https://edua56621636.atlassian.net/browse/TG-197?focusedCommentId=11538) · [Continuation](https://edua56621636.atlassian.net/browse/TG-197?focusedCommentId=13789)

**Pending independent dispatch plan review.** The original [TG-15 report](2026-12-18-tg15-moto-deportiva-qa.md) checks two different periods resolving in reverse order. The additional checks below cover the time while a response is pending and a repeated selection of the same period. Keep the passenger work in TG-198 separate.

Keep the **new TG-155 redesign** and its current period controls, loading treatment and metric tiles. The older screen is a behavioral reference only. If the redesigned labels change, adapt the test selectors while keeping the request and data assertions. Do not reinstate an earlier layout.

## Proposed change and acceptance

1. In `apps/admin/src/app/moto-deportiva/page.tsx`, tie the metric tiles to the current request. On a period change remove the old figures immediately and indicate loading within the metrics section. Use an existing localized loading string. Preserve the selected button, overview, pilot and subscriber data.
2. Start a separate request for each selection. In the effect cleanup invalidate the previous request on each change or unmount. Allow only the current request to settle the data, load state and unavailable message. A comparison of `days` alone fails on 30 → 7 → 30. A previous success cannot satisfy the new 30-day request. A previous failure must not remove its totals. A failed current request cannot leave previous revenue visible.
3. Add the regression in a separate admin screen test with the existing HTTP fixtures. Keep the initial 30-day view, 7/90-day selection, recovery after the latest error and 30-day pilot-hours retention checks. Check pending, success, failure, cleanup and same-period re-entry. Require no extra RPC on a response.
4. Preserve `motoDeportivaService.metrics`, request bodies and existing permissions. Do not change visibility, activation, notifications, pilots, waitlist, dispatch rules, fares or database objects. The probe intercepts all requests in memory. No real accounts or service operations are required.

## Verification commands for the reviewer

Run with dependencies installed in a disposable checkout. The first run verifies the current admin suite for this page. The script reuses only the imports and fixture builder from the original report, then appends the new cases below. It refuses to replace an existing test.

```bash
set -eu
plan=docs/superpowers/plans/2026-12-20-tg197-metrics-order.md
original=docs/superpowers/plans/2026-12-18-tg15-moto-deportiva-qa.md
probe=apps/admin/src/screens/__tests__/tg197Order.screen.test.tsx
test ! -e "$probe"
(set -C; awk '/^```tsx$/{p=1;next} /^it.each/{exit} p' "$original" >"$probe")
trap 'rm -f "$probe"' EXIT
awk '/^```tsx$/{p=1;next} /^```$/{p=0} p' "$plan" >>"$probe"
cd apps/admin
trap 'rm -f src/screens/__tests__/tg197Order.screen.test.tsx' EXIT
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 motoDeportiva.screen
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 tg197Order
```

```tsx
it.each(['ordered', 'pending', 'same-success', 'same-error', 'current-error'] as const)(
  'keeps requests with the current selection: %s', async mode => {
    const backend = installFakeSupabase();
    const path = '/rest/v1/rpc/admin_moto_deportiva_';
    backend.onPath(path + 'overview', () => json({
      active: false, status: 'off', visible: true, waitlist_count: 0, last_notice_at: null, pilots: [],
    }));
    backend.onPath(path + 'subscribers', () => json({ subscribers: [] }));
    const first = deferred(), middle = deferred(), last = deferred();
    const queue = [first, middle, last];
    backend.onPath(path + 'metrics', () => queue.shift()!.promise);
    await renderScreen(() => <AdminToastProvider><Moto /></AdminToastProvider>);
    const read = () => Array.from(getByText('Métricas').closest('section')!.querySelectorAll('p'))
      .find(p => p.textContent === 'Pedidos')?.nextElementSibling?.textContent;
    const initial = async () => {
      first.release(mode === 'same-error' ? reply(30, true)
        : json({ ...await reply(30).json(), requests: 58 }));
      await flush();
    };
    if (mode === 'ordered' || mode === 'pending') await initial();
    await press(getButton('7 días'));
    if (mode === 'pending') expect.soft(read()).toBeUndefined();
    middle.release(reply(7));
    await flush();
    expect(read()).toBe('14');
    await press(getButton('30 días'));
    if (mode === 'pending') expect.soft(read()).toBeUndefined();
    last.release(reply(30, mode === 'current-error'));
    await flush();
    const expected = mode === 'current-error' ? undefined : '60';
    expect(read()).toBe(expected);
    if (mode !== 'ordered' && mode !== 'pending') await initial();
    expect(getButton('30 días').getAttribute('aria-pressed')).toBe('true');
    expect(backend.requests.filter(r => r.path === path + 'metrics').map(r => r.body))
      .toEqual([{ p_days: 30 }, { p_days: 7 }, { p_days: 30 }]);
    expect(read()).toBe(expected);
  },
);
```

## Local result on `757db753`

All 14 existing Moto Deportiva cases passed. The ordered control passed. The other four probes failed on the original page.

| Probe | Original page | Required behavior |
|---|---|---|
| Pending selection | 58 requests remained under 7 days, then 14 remained under 30 days | Withhold the previous totals while the selected period loads |
| Earlier 30-day success arrives last | 60 became 58 | Keep 60 |
| Earlier 30-day failure arrives last | 60 disappeared | Keep 60 |
| Latest 30-day request failed | An old success displayed 58 | Keep the current unavailable state |

The 30-day button remained selected at the end. The test verifies the requested sequence separately. Only the current screen and read RPC fixtures were exercised. No production account or live dispatch data was used.
