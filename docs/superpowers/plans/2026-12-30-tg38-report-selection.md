# TG-38 · Keep incident suggestions tied to the requested ride

## Plan review

The composer belongs to one Edge Function. Independent code review is
pending. No verdict for #2185 applies here. Use only synthetic inputs.

## Scope

Only decide which confirmation the driver sees. An explicit unknown or
malformed ride must lead to human support, even if a different ride appears
in the facts. Infer only from this turn's readings when a target is absent.
Preserve the latest-ride default for an explicit incident without hints.
Respect refusals in Spanish, English and Portuguese. A complaint combined
with the account boundary phrase should offer a person. A question about
the boundary alone stays informational. Keep emergency help and confirmation.

No new reads, API calls, actions, permissions, spend or activation. Test on
master and separately with #2185 (0637768ab). Resolve overlapping composer
changes only in an isolated copy. Review both versions before integration.

## Verification commands for the reviewer

```sh
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache ../../supabase/functions/driver-assistant)
node --test scripts/qa/driver-assistant*.test.mjs
node scripts/check-ef-pinned-imports.mjs
node_modules/.bin/tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck supabase/functions/driver-assistant/{engine,prompt,phrases,provider,facts}.ts
```

Test unresolved targets, conflicting hints, explicit refusals, affirmative
controls and emergency help. Keep the separate Qwen evaluation unchanged.

## Rehearsal and integration

The first 16 regression cases failed on 21da320ab and 13 failed on
0637768ab. A follow-up check also caught the implicit latest-ride fallback
when the only displayed ride reference was unknown. An emergency control
remained green. All 568 tests on the branch and 33 QA checks now pass.

The other PR edits the same composer. Do not apply both changes blindly.
On top of #2185 retain its answer selection, including the lost-item and
off-topic ticket handling. Replace the earlier trip lookup with the
explicit-first selection here and apply the refusal check alongside the
lost-item and other-account checks. Preserve the three languages and the
existing driver confirmation. The isolated combined version passed 587
tests and all 19 additional preflight cases from Jira 15485. The branch
alone passes 18 of those 19. Only #2185 supplies the lost-item phrase.

Review the combined diff and run the tests on its actual head before any
deployment of driver-assistant. No formal round or live model call ran here.

## Follow-up · Six selection errors from the December 28 evaluation

Exercise the generated tool request before changing it. Distinguish asking
for review from editing an account, opening a screen from changing a photo,
known local demand from unsupported coverage or expansion forecasts, and
referral credit from account approval. For licensing and referral credit
point to a visible sentence or an available guide in this turn only.
Keep access, eligibility, model budget, reviewed answers and scoring unchanged.
Run synthetic replies and request inspections in all locales, then repeat in
a disposable copy with #2185. These checks cannot predict a new model score.

Nine new request checks failed before the change. With the guidance in
place, 577 tests passed here and 596 passed in a temporary reconciliation
with 0637768ab, plus 19 independent incident scenarios on that copy.
No live inference or evaluation was performed. An instruction cannot
guarantee that the model will request the reading. The existing server
check still refuses a review action without a positive eligibility result.

## Independent review by Claude, 2026-12-31

On 1f18f72fe. Two things were fixed, each with cases that fail there:

- `viaje` is optional and the model may send it empty or null. It was taken as a
  ride that does not exist, so a driver who wanted to report the ride of the
  answer was sent to a person. Empty is omitted again, as on master.
- One refusal hid a request for another thing: "no quiero denunciarlo a la
  policía, quiero reportarlo con ustedes" had no button. The refusals are taken
  out of the question and what is left can still ask. The usual ways to refuse
  that were missing are there too: "no lo quiero reportar", "no voy a
  reportarlo", "I won't report", "não vou denunciar", and a second half with
  "ni", "nem" or "or": "no quiero reportarlo ni denunciarlo".

## Cross-review by Codex, round 1, 2026-12-31

tg38-report-selection, on 20a7b696f: blocked, five P1 and one P2 of this
branch. All were reproduced and are fixed, with 21 cases that fail there.
Two causes: the code asked whether the question named a report, not whether
it asked for one, and the button of a ride won over danger.

- **Once they said no, naming it is not asking (P1-C, P1-D).** The refusals
  are taken out, and what is left has to say that they want to: "quiero
  reportarlo", "pero sí reportarlo", or another ride in the same sentence,
  "sino el de ayer". Without a refusal it is as before: any mention.
- **In danger it is always a person (P1-A).** Also over a report that the
  model chose, which master kept: the ride may not even be this one.
- **Somebody else's ride goes to a person (P1-B, P2-A),** also when the model
  did not choose solo_tu_cuenta, and without rides or data of this driver.
- **The first ride that exists (P1-E)** among the ones of the answer. If none
  does, a person. An explicit one is still never replaced.

These rules guard the choice of the model, they do not understand Spanish: a
phrase that they miss leaves what the model chose, and the button opens a form
that the driver has to send. P2-B (a test that fails with CRLF) is not of
this branch.

## Round 2, 2026-12-31: not confirmed

On 380e151f9. P1-A and P1-E are fixed. P1-B, P1-C and P1-D were not: other
phrases were misread, and some were right before ("por favor reporta el de
ayer", "mi primer pasajero"). All the phrases that it named are fixed and
tested in the next commit, which **nobody has reviewed**. There is no verdict,
so the gate stays red until Eduardo decides.

Both rounds failed for the same reason: a list of expressions reads what the
driver wants again, after the model already read it, and there is always one
phrase more. Before a third round, consider the other way: the tool responder
asks the model to say it (a field with "asks to report", "does not want to" or
"it is about somebody else"), and the code only keeps what does not depend on
the words: danger, an explicit ride, a ride that exists. It needs an evaluation
with the real model, and #2185 changes the same composer: it is best done when
the two are joined.

## Joined with #2185, 2027-01-01 (Claude, asked for by Eduardo)

The other way, described above, is what was done. **What the driver wants about a
report is said by the model**, in a new required field of `responder`: `reporte`
is `quiere`, `rechaza`, `ajeno` (somebody else's) or `no`. The lists of words of
both branches are gone, `REPORTS` of #2185 too.

The code keeps what does not depend on the words:

- In danger it is a person, never the form of a ride.
- The ride that the model chose is never replaced. One that does not exist goes to
  a person. Without one, the first of the answer that exists; if the answer names
  none and the model chose the button, the last ride.
- `ajeno`, or `solo_tu_cuenta` with a report, goes to a person with nothing of this
  account. `rechaza` takes away the form of a ride, and a ticket can stay.
- Without the field, or with another word, only what the model chose.

The tests that passed a phrase now pass what the model says. The eight new ones
check that the words of the question decide nothing.

Of the six hints for the evaluation, one contradicted #2185: without a sentence
about demand it asked for a ticket and for none. It is `no_se` without a ticket.

**Not checked: how well the model fills the field.** It needs the evaluation with
the real model before the assistant is turned on, also for the test accounts.

