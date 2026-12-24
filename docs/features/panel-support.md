# Handling tickets in the panel

The `/support` inbox starts on open tickets. Each filter requests up to
100 matching tickets, newest first. The count covers the loaded list.
A valid `?ticket=<uuid>` link (00732) fetches a single ticket separately,
even if it falls outside that list. No feature switch gates the inbox.

## Replying and changing status

Admins, super admins, operators and marketing all have `tickets.act`.
Migration 00673 allows these roles to work another user's ticket and
rejects actions on their own. Both operations record an audit entry.

- `ops_reply_ticket` accepts a nonblank message of up to 4,000 characters
  after trimming spaces. It writes a support message and moves an open
  ticket to `in_progress` in one transaction. Other statuses stay as they
  are, including resolved and closed. Enter without Shift submits.
- `ops_update_ticket` checks the displayed status. The panel offers
  resolve and close, omitting the current choice. A stale status closes
  that ticket, if it is still on screen, and refreshes the list. Successful
  actions patch the selected ticket and matching row in place until the
  next list fetch. A late reply never undoes a status change confirmed
  after it was sent (#2023).
- Both push a notice to the person (00732). A resolved or closed ticket
  hides the reply field in the apps and on the web. The panel cannot reopen
  a ticket or set `waiting_user`, which only the automatic apology (00681)
  writes.
- `ops_reply_ticket` is not idempotent. After a lost answer, read the
  history before sending again.

## Drafts and message history

The page holds unsent text in memory by ticket ID. Switching tickets and
returning restores the draft while the page stays mounted. Reloading the
page discards it. Enter and the send button share a per-ticket guard.
A failed send keeps the draft. A successful send clears only the submitted
text, preserving a newer edit.

Selecting a ticket immediately replaces the conversation with a loading
state. A late read cannot overwrite a newer selection, even after returning
to the original ticket. If the read fails, the panel can still show replies
confirmed for that ticket during this visit. Retry reads the history again
without resending a reply.

Run `supportSwitch.screen.test.tsx` with synthetic tickets and mocked writes.
Check A to B to A, a manual selection during a direct link lookup, a failed
history read with a confirmed reply, an edit during a pending send, and a
status change confirmed while a reply is pending.
