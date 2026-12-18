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
  resolve and close, omitting the current choice. A stale status clears
  the selection and refreshes the list. Successful actions patch the
  selected ticket and matching row in place until the next list fetch.

## Checking the conversation

Use two synthetic tickets and mocked reads. Check a direct link outside
the filter, a failed message load and a delayed response after changing
selection. The page stores a single draft and message list. Selecting a
ticket changes the header before the messages arrive. A failed read can
leave the previous messages visible. Switching tickets also preserves
unsent text. Check the recipient, clear drafts before switching and
reload if the conversation is uncertain. Use mocked writes only.
