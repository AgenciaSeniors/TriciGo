# Questions of the driver's Help

`/content/driver-faqs` edits `support_faqs` (00800). The whole team of the
panel opens it and writes: admins, operators and marketing (`help.write`,
Eduardo, 2026-12-23). The legal pages of `/content` stay with admins.

A question has a fixed key, its text in Spanish, English and Portuguese, up to
eight other ways to ask it (Spanish, for the assistant), an order, a
published mark and another one, "También para quien no está aprobado". Publishing needs the three languages. The driver app reads the
published rows, and the [assistant](driver-assistant.md) answers with them, so a
save reaches every driver at once, without a new version of the app.

Since 00886 the questions of the passenger app are in their own tab.
`admin_support_faqs()` lists the ones of the drivers and
`admin_support_faqs_of('rider')` the ones of the passengers. A panel that was
open before 00886 only calls the first one, and saves whatever it lists as a
question of the drivers.

The passenger app has ten questions of its own, for when it cannot read these.
It reads them with `get_rider_support_faqs(locale)`: null is that there never
were any, and the ten of the app stay; an empty list is that the team withdrew
them all, and then Help shows none. The table alone cannot say which one it is,
because it hides a withdrawn question. The driver app has none of its own, and
reads the table.

Who is registering or suspended cannot open Help, but does ask the assistant.
It only uses with them the questions that carry the second mark
(`before_approval`). It is next to the text because only who writes it knows
what it says.

## Two people, one question

`supportFaqService.save` sends the revision that the editor opened. If
somebody saved in between, `admin_save_support_faq` changes nothing and
answers `faq_changed`. The page shows both texts and the editor chooses.

## Who wrote each text, and going back

Every save leaves a `save_support_faq` row in `admin_actions` with who, before
and after. `admin_support_faq_history` reads those rows for the page. It lists
every text the question has had, the newest first. The one of the migration has
no author. The page shows each text once, under who wrote it first, and leaves
out the current one. "Volver a este texto" only fills the form: the six texts and
the other ways to ask it. Its two marks and its order stay. It
reaches the drivers with Guardar, as one more save. Pruning `admin_actions`
would erase this history.

For an offline check, run the following commands from the repository root. The
first one needs Postgres.

```sh
supabase/tests/00800/run.sh supabase/migrations/00800_support_faqs.sql
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 driverFaqs.screen)
```
