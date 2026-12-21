# TG-32: Explain how to recover a ticket reply

## Goal and scope

The existing help pages cover creating a ticket and finding a conversation.
They do not tell a reader whether to send again when a reply or the following
refresh fails. Repeating a saved reply can duplicate it. Document the behavior
already covered by TG-328 (#1795) in the six contacto pages under
docs/help/conductor/ayuda and docs/help/pasajero/ayuda. No runtime changes.

## Acceptance and risks

- Quote the start of the localized send error. On a failed send, explain
  that the text remains in the field, check the conversation and retry only
  if the reply is missing.
- If refreshing the thread failed, refresh again instead of resending.
  Do not promise a draft survives leaving the page or switching tickets.
- Keep the existing instructions about closed tickets and creating tickets.
  The rider instructions cover both app and web. Use Spanish, English and
  Brazilian Portuguese with matching guidance.

## Verification commands for the reviewer

- From each of apps/client, apps/driver and apps/web, run
  `pnpm exec vitest run src/screens/__tests__/ticketReply.screen.test.tsx`.
- Compare the six guides against `profile.ticket_send_failed` in the three
  common.json locales and the saved-reply and offline cases in those suites.
- At the repository root run `node scripts/check-docs.mjs --base origin/master`
  and `git diff --check origin/master`.

## Evidence

On base `757db753eb238a9b4182af479222f184b8bc2e11`, all six guides
lacked the two recovery instructions. After the edit all six include the
first sentence from their locale, a check before retrying and a separate
refresh instruction. The focused reply tests passed in client (16),
driver (16) and web (12). No live ticket or message was created.
