# Revoke Sign in with Apple when an account is deleted

**Goal:** tell Apple to drop TriciGo's permission when an account that signs in
with Apple is deleted ([TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)).

**Decisions**

1. **No Apple token is stored.** A stored refresh token would be one more secret
   per person, only to be used once. Apple's sheet gives a new code at deletion
   time, valid for five minutes and for one use.
2. **After the deletion, best effort.** The account is deleted first; whatever
   Apple answers, the account is gone. One 4 s limit for both calls, because the
   phone is still waiting.
3. **Only the account's own Apple ID.** The server compares the `sub` of the
   id_token with the account's identity before revoking: another person's
   Apple ID on the same phone is left alone.
4. **Without a code, the person is told what to do** and decides: Android, a
   closed sheet or an error never lock anyone out of deleting the account. When
   the server had the code and could not revoke, the app says it afterwards.
5. **The app's bundle ID is the client id**, from a fixed list on the server.
   The body can only say `client` or `driver`.

**Order:** secrets, then `delete-account`, then the apps. No other order breaks
anything: an older app sends `{}` and the new function behaves as before;
the older function ignores the body of a new app, and the person is told to
remove TriciGo by hand. An OTA is enough for the apps: the Apple module is
already in both binaries.

**On the web,** `/account/delete` cannot open Apple's sheet: it tells the person,
before deleting, to remove TriciGo by hand.

**Left out:** `admin-delete-pending-account`, which has no person in front. If somebody used Apple in both apps, only the
permission of the app they delete from is revoked.
