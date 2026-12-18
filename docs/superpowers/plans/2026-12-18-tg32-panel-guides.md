# TG-32 — Four panel features for the help registry

## Scope

The [documentation patch](2026-12-18-tg32-panel-guides.patch) targets the
[help inventory in #1560](https://github.com/AgenciaSeniors/TriciGo/pull/1560)
at `77014da0`. Apply it once in a checkout containing that inventory.
The patch adds 18 articles in Spanish, English and Portuguese and four
technical notes. It removes only these four IDs from `docs/features/pending.json`.

| Feature | Audience | What the articles explain |
| --- | --- | --- |
| `panel-audit` | Admin | Find a recorded event, distinguish attribution from target, handle unavailable movement details |
| `panel-cancellations` | Admin and operator | Review repeated cancellations, read the reasons, confirm a decision or reverse a sanction |
| `panel-earnings` | Admin | Distinguish the current balance, overlapping commission periods and lifetime gross fares |
| `panel-weather` | Admin and operator | Check readings, declare or clear rain, distinguish a manual declaration from the super-admin control |

## Integration and verification

1. Work in a disposable checkout containing the inventory. The snapshot on
   master at `fa0d993e` lacks both the registry and its checker. Adding the
   articles alone would fail the checker once the registry lands, as it
   rejects complete features that are still pending.
2. Compare the four pending entries, route lists, role permissions and
   headings with the target checkout. If any topic is already covered, stop
   and reconcile that topic with its owner before applying the patch.
3. Run the commands below from the inventory checkout. Set `PATCH` to
   the absolute path of the adjacent patch in the delivery checkout.
   The default base below is the inventory revision used for validation.

```sh
node scripts/check-docs.mjs --base 77014da0
git apply --check "$PATCH"
git apply --index "$PATCH"
git diff --cached --check
node scripts/check-docs.mjs --base 77014da0
node --test --test-concurrency=1 scripts/check-docs.test.mjs
```

On the pinned inventory, expect 228 screens, 87 features, 9 exceptions and a
drop from 40 to 36 pending features. Only documentation should be staged.
Do not apply the separate weather, audit and cancellations, or earnings
patches alongside this combined patch. The delivery branch is a review
vehicle. Integrate the resulting documentation changes once on the branch
that owns the inventory. No panel actions or production changes are needed.
