# TG-32 — Top up a rider wallet from abroad

1. Verify the public form against its feature switch, limits, fee, recipient
   lookup and payment result. Check both languages offered in addition to
   Spanish. Avoid live payment and recipient requests.
2. In a disposable copy of the [inventory](https://github.com/AgenciaSeniors/TriciGo/pull/1560)
   at `3464d859`, remove only `international-top-up` from pending. Require
   the missing note and missing Spanish article errors. Check the three
   localized articles independently against the inventory and page labels.
3. Add the actual rider articles to `docs/help/pasajero/saldo`. Stage the
   [technical note](2026-12-18-tg32-international-top-up-note.md) here until
   the registry exists on master. The registry rejects a complete feature
   that is still listed in `docs/features/pending.json`. Check both the
   article-only state and the completed inventory in disposable copies.

## Inventory handoff

After this delivery and the registry are both present, the inventory owner
can finish this topic in one commit. Move the note to its final path, remove
only the corresponding ID and run the checker. Leave any other pending topics
unchanged. Skip the move if another owner has already integrated the note.

```sh
git mv docs/superpowers/plans/2026-12-18-tg32-international-top-up-note.md docs/features/international-top-up.md
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const path = 'docs/features/pending.json';
const pending = JSON.parse(readFileSync(path, 'utf8'));
const next = pending.filter(id => id !== 'international-top-up');
if (next.length !== pending.length - 1) throw new Error('Check inventory status first');
writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
JS
node scripts/check-docs.mjs
node --test --test-concurrency=1 scripts/check-docs.test.mjs
```

Before moving the note, update the relative note link above to
`../../features/international-top-up.md`. No CMS publication, feature flag
change or payment operation is part of this documentation work.
