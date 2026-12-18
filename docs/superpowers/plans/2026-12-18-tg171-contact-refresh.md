# TG-171 — rider contact refresh ordering

## Goal and scope

A successful refresh of Profile → Trusted contacts must replace an old error,
even when it returns no rows. A response from an earlier read must never
replace a later result. #1562 covers the normal focus path and documents a
sequential recovery failure. This investigation covers returning from the
background and a focus read still in flight when the app becomes active.

Use the current screen and service in jsdom with synthetic HTTP. No device,
account, contact changes, sharing, SOS or notifications. Limit this branch to
the plan and screen tests. The application change below needs an independent
access review before implementation.

## Investigation

1. In a new screen suite, dispatch background and active through the real
   refresh hook. Check a replacement, an empty result and a failed refresh.
   Remove the active event temporarily. Each check must fail.
2. Return an error, then recover on active. Separately hold a focus request,
   settle the newer active request, then release the old response. Check both
   stale data and stale failures. Use controlled promises instead of sleeps.
3. Report failing cases separately with runnable steps. Keep the green
   controls in CI. Check the related safety suite, types and lint.

## Proposed application change for independent review

In `apps/client/app/profile/trusted-contacts.tsx`, give each read a monotonically
increasing identifier. Only the current read may set rows, error or loading.
Clear the previous error on current success, including an empty list. Invalidate
pending reads on cleanup and clear previous rows and error on account change.
Keep the refresh trigger in `apps/client/src/hooks/useRefreshOnFocus.ts`
and preserve manual retry. Do not change the contact service, filters or RLS.
Check pull-to-refresh termination independently of the initial loading state.

Risks include exposing a prior user's rows, concealing a current error and
leaving the spinner active. Review add, toggle and delete while a read is in
flight before choosing how those writes invalidate pending reads. A two-account
device check is still needed. These screen tests cannot verify authorization.

## Verification commands for the reviewer

```sh
sed -n '29,103p' apps/client/app/profile/trusted-contacts.tsx
cat apps/client/src/hooks/useRefreshOnFocus.ts
sed -n '18,36p' packages/api/src/services/trusted-contact.service.ts
pnpm --filter @tricigo/client exec vitest run safetyContacts.screen
```

## Evidence on 97b084b7

The four controls in `contactRefresh.screen.test.tsx` pass with the real
screen, store, refresh hook and HTTP service. The backend and AppState events
are synthetic. Replacing active with another background event in a disposable
copy fails all four. There is no extra request on background. Returning to
active starts one read. The controls cover changed rows, removal of the last
row, a new read failure and a late success after that failure.

The opposite orders below fail on the same code. At lines 40–50 of
`apps/client/app/profile/trusted-contacts.tsx`, success replaces rows without
clearing the previous error. Line 100 renders the error first. A focus read
that finishes after a newer foreground read can also replace the newer rows
or restore an error. Clearing the error unconditionally on every success
would break the fourth control, where the newest read failed.

| Sequence | Expected | Observed |
| --- | --- | --- |
| Initial failure, then one row on active | Recovered fixture | Retry |
| Initial failure, then no rows on active | Empty list message | Retry |
| Older focus rows after successful active read | Latest fixture | Stale fixture |
| Older focus failure after successful active read | Latest fixture | Retry |

### Reproduce the four failures

Run in a disposable worktree at the PR head with dependencies installed.
The new file contains the four controls and the four failing assertions.
Keep it out of the ordinary suite until the implementation is reviewed.
After the fix, move the additional cases into the committed suite and check
all eight in CI. The command below creates a temporary test and only removes
that copy when it exits.

```sh
(
  set -eu
  dir=apps/client/src/screens/__tests__
  probe=$(mktemp "$dir/tg171XXXXXX.screen.test.tsx")
  trap 'rm -f "$probe"' EXIT
  cat "$dir/contactRefresh.screen.test.tsx" > "$probe"
  sed -n '/^```tsx$/,/^```$/p' docs/superpowers/plans/2026-12-18-tg171-contact-refresh.md |
    sed '1d;$d' >> "$probe"
  pnpm --filter @tricigo/client exec vitest run "$(basename "$probe")"
)
```

```tsx
it.each(['one', 'none'])('recovers on active with %s contact(s)', async (count) => {
  backend.onPath(path, failed);
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => getButton(tr('retry')));
  backend.onPath(path, () => count === 'one' ? rows('Recovered fixture') : json([]));
  await resume();
  expect(screenText()).toContain(count === 'one' ? 'Recovered fixture' : tr('trusted_contacts.no_contacts_desc'));
});

it.each(['rows', 'failure'])('ignores stale %s after a newer success', async (result) => {
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => expect(screenText()).toContain('Initial fixture'));
  const finishOlderRead = await holdFocusRead();
  backend.onPath(path, () => rows('Latest fixture'));
  await resume();
  expect(screenText()).toContain('Latest fixture');
  await finishOlderRead(result === 'rows' ? rows('Stale fixture') : failed());
  expect(screenText()).toContain('Latest fixture');
  expect(screenText()).not.toContain('Stale fixture');
});
```
