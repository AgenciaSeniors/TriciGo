# TG-443 (TG-32): Switching support tickets without losing drafts

## Goal

Update the panel support note and the nine contact guides under
`docs/help/panel/{admin,operador,marketing}/ayuda/`. Remove instructions
to discard a draft before changing tickets. Keep requester checks and
role-specific steps. No change to ticket status handling or permissions.

## Acceptance and risks

Describe how to recover a draft within the same open page and the limits
of that memory. Distinguish an incomplete history from a failed send.
Retrying the read must never be described as resending a reply.
Do not promise draft recovery after a reload or status ordering for
concurrent operations (TG-224).

## Verification commands for the reviewer

- Compare `docs/features/panel-support.md` with `drafts`, `loadHistory`
  and `handleReply` in `apps/admin/src/app/support/page.tsx`.
- Run `pnpm --filter @tricigo/admin exec vitest run src/screens/__tests__/supportSwitch.screen.test.tsx`.
  With synthetic tickets test A to B to A, a failed read, a late successful
  send, a failed send and a new edit while sending.
- Verify the displayed Spanish labels against the admin catalog for every
  language and role. Run `node scripts/check-docs.mjs --base origin/master`.
