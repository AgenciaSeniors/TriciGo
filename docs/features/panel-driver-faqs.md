# Questions of the driver's Help

`/content/driver-faqs` edits `support_faqs` (00800). The whole team of the
panel opens it and writes: admins, operators and marketing (`help.write`,
Eduardo, 2026-12-23). The legal pages of `/content` stay with admins.

A question has a fixed key, its text in Spanish, English and Portuguese, up to
eight other ways to ask it (Spanish, for the assistant), an order and a
published mark. Publishing needs the three languages. The driver app reads the
published rows, and the [assistant](driver-assistant.md) answers with them, so a
save reaches every driver at once, without a new version of the app.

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
the other ways to ask it. Whether it is published and its order stay. It
reaches the drivers with Guardar, as one more save. Pruning `admin_actions`
would erase this history.

For an offline check, run the following commands from the repository root. The
first one needs Postgres.

```sh
supabase/tests/00800/run.sh supabase/migrations/00800_support_faqs.sql
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 driverFaqs.screen)
```
