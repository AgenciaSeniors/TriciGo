# TG-138 · Follow-up to the settings cleanup

[Product decisions D05–D08](https://edua56621636.atlassian.net/browse/TG-138?focusedCommentId=13316)
settle the questions explicitly left out of #1641. This plan supplements the
[original inventory](2026-12-18-tg138-part-b-settings-proposal.md).
It does not modify the settings, deploy or remove a function, publish a
configuration change or authorize an operation in production.

## Validation approach

Trace exact endpoint references and provider-specific identifiers separately.
Exercise the current automation handler against a synthetic resolved incident,
and the panel settings hub against synthetic HTTP. Keep these probes in a
disposable copy. Review the digest control rendering and the no-recipient
condition without accessing any account. Treat each rollout as independently
reversible. Keep the separate health page, other payment paths and TG-155
redesign out of scope.

## Findings and implementation sequence

Baseline `f563086cc9f74494af658b79e30db0de43e27190`. Seek independent
review before changing the protected routes, handlers or database. Review
each change against the latest master and current reservations separately.

### D06 · Keep resolved incidents resolved

The handler in `supabase/functions/auto-admin/index.ts:124-140` selects
resolved cases older than the configured threshold. When enabled, it
updates each row to `dismissed` by ID and records `auto_close_incident`.
The update does not recheck status. Changing the default cannot protect a
database that still has the old switch on. The synthetic test below records
both writes with the old setting on, and neither with it off.

1. Remove only this task from the handler, its parallel invocation and
   its error aggregation. Keep `incidents_closed: 0` in both the run record
   and the response for compatibility. Retain driver, fraud and stale
   TropiPay jobs and test their counts and failures independently.
2. Remove the rule and threshold in `apps/admin/src/app/settings/automation/page.tsx`.
   Update the hub description, translations and `settingsCleanup.screen.test.tsx`.
   The old screen test expects two thresholds. Assert that the fraud
   threshold still works, role restrictions still hold, and neither
   incident setting is editable, including through generic settings.
3. Exercise absent, boolean and string forms of the legacy switch. Even
   when enabled there must be no incident update or new closure audit
   entry. Keep historical actions, manual status transitions and past runs.
   Do not infer which historical cases to reopen. If the handler must be
   rolled back, keep the old switch disabled before restoring that version.

### D07 · Hide the price experiment card

`apps/admin/src/app/settings/page.tsx:51-52` still links to both feature
flags and experiments. Remove only the latter card and unused icon. Keep
flags discoverable under an accurate heading in ES, EN and PT. Update
`docs/help/panel/admin/ajustes/configuracion.{es,en,pt}.md` accordingly.
Keep the experiments route and its permission checks, stored history,
navigation metadata, pricing and ride selection unchanged. Test the hub
with the probe below, retain the history test in `panelLabels.screen.test.tsx`
and check direct access under each role. Restore the card by a reviewed
change when there is an approved experiment.

### D05 · Retire the ride payment link alone

The product owner reports no users. These searches find no direct caller in
the checked-in apps or shared services.

```sh
git grep -ilE 'create[-_]?ride[-_]?payment[-_]?link' HEAD
git grep -ilE 'tropipay_client_|tropipay_server_mode' HEAD -- ':!*.md'
git grep -inE 'payment.link|creating_link' HEAD -- apps packages
```

* The handler and test are in `supabase/functions/create-ride-payment-link`.
  Registration is in `supabase/config.toml`, with test discovery in
  `packages/api/vitest.config.ts`. The generic payment link text in the
  locale files does not identify a caller. Review the API inventory in
  `README.md` and QA references in `docs/qa/plan-2.0.0.md`.
* Provider configuration names also appear in migration 00020 and the
  00790 migration and fixtures. The latter intentionally preserve them.
  Keep migration history, tests, review protections, previous intents,
  receipts, settlement and the stale-payment task intact. Removing this
  endpoint does not authorize key management or changes to other payments,
  commissions or recharge limits.
* Before retirement, check supported released clients, dynamically composed
  requests and external integrations with their owners. Where authorized,
  use only aggregate invocation counts over a representative release window.
  Repository searches cannot rule out external traffic. Stop on a caller
  or unresolved dependency. Otherwise propose removal of the function,
  registration and associated test discovery together. Verify the remaining
  payment and reconciliation suites. Remote retirement requires separate
  operational authorization. A Git deletion alone does not disable a
  deployed function. Keep the prior release available for rollback.

### D08 · Keep the daily team digest off

Migration 00656 seeds `team_digest_enabled` false and
`team_digest_preview_to` empty. An empty preview **does not mean no
recipients**. It removes the single-account restriction from the eligible
staff list. See `team_digest_recipients`, the role update in 00668 and
the scheduled dispatch guard in 00656. The sender reads the recipient list
and claims the day separately. Hiding controls cannot turn off a running job.

Confirm the intended team's existence with its owner and verify the actual
off state through an authorized aggregate check before rollout. Defaults
do not establish current state. If the team exists keep the controls and
leave delivery off. If there is no designated team, remove the controls.
Preserve historical runs, opt-outs, team information and narrow preview
semantics. Test disabled dispatch, empty recipients and a restricted preview
with stubs only. Restoring controls must never enable delivery.

For both D06 and D08 inspect the read and save paths in
`apps/admin/src/app/settings/platform-config/page.tsx`. Lines 469–470 iterate
over the returned rows before looking up metadata. Deleting entries from
`KNOWN_KEYS` alone leaves a generic editor. Filter retired keys before
rendering and guard saves, including stale state. Test unknown unrelated
keys, the filtered empty state and a non-admin. Review any necessary data
cleanup as a separate forward migration, with rollback and coexistence
tests against older clients. Never edit shipped migrations.

## Reproduction on the baseline

Use a disposable checkout with workspace dependencies installed and
outbound traffic blocked. These tests use the existing fake Supabase
client and panel mocks. The incident stub supplies a qualifying row. It
does not test database time filtering, production data or real delivery.

```sh
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 auto-admin/index.test create-ride-payment-link/index.test send-team-digest/index.test)
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 settingsCleanup.screen teamDigestSettingCopy.test panelLabels.screen)
python3 - <<'PY'
from pathlib import Path
base = Path('supabase/functions/auto-admin')
s = (base / 'index.test.ts').read_text().split("describe('auto-admin approves")[0]
s = s.replace("  pushes: 0,", "  pushes: 0, enabled: false,")
config = next(line for line in s.splitlines() if "if (table === 'platform_config')" in line)
s = s.replace(config, """
        if (table === 'incident_reports') return { data: [{id:'resolved-example'}], error:null };
        if (table === 'platform_config') return { data: [
          {key:'auto_close_incidents_enabled', value:db.enabled ? 'true' : 'false'}
        ], error:null };
""")
s = s.replace("q.update = () => {", """q.update = (payload: {status?: string}) => {
        if (table === 'incident_reports') db.writes.push('incident ' + payload.status);
""")
s += """
it.each([false,true])('keeps resolved cases final, legacy setting %s', async enabled => {
  db.enabled = enabled;
  const result = await run();
  console.log('D06', enabled, db.writes.join(' / '));
  expect(result).toMatchObject({success:true, errors:0});
  expect(db.writes).not.toContain('incident dismissed');
  expect(db.writes).not.toContain('update incident_reports');
  expect(result).toMatchObject({incidents_closed:0});
});
"""
with (base / 'tg138.test.ts').open('x') as f: f.write(s)
pages = Path('apps/admin/src/screens/__tests__')
source = (pages / 'settingsCleanup.screen.test.tsx').read_text()
source += """
it('D07 keeps feature flags and drops the experiments card', async () => {
  await open(SettingsPage);
  expect(document.querySelector('a[href="/settings/feature-flags"]')).not.toBeNull();
  expect(document.querySelector('a[href="/settings/experiments"]')).toBeNull();
});
"""
with (pages / 'tg138.screen.test.tsx').open('x') as f: f.write(source)
PY
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 auto-admin/tg138.test)
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 tg138.screen)
```

The baseline suites passed 46 API and 57 panel tests. The first probe
passed with the setting off and failed with it on, recording an incident
dismissal. The second passed all 12 original checks and failed the new
assertion because the experiments card was still present. Feature flags
remained visible. Carry these two cases into the permanent suites when
implementing the reviewed changes. Both new assertions must then pass.
